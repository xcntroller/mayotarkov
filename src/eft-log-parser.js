// EFT writes local timestamps, sometimes with a UTC offset or a numeric thread ID.
const headerPrefix = /^\uFEFF?(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,7}))?(?:[ \t]*(Z|[+-]\d{2}:?\d{2}))?(?:[ \t]+\d+)?\|/;
const headerFields = /^(?:[\d.]+\|)?(?:Trace|Debug|Info|Warning|Warn|Error|Critical|Fatal)\|(?:output\|)?(application|backend|(?:push-)?notifications)\|(.*)$/i;
const sessionModes = new Map([
  ['regular', 'regular'], ['pvp', 'regular'], ['pve', 'pve'], ['pvpseason', 'seasonal'], ['seasonal', 'seasonal'], ['szn', 'seasonal'],
]);
const profileSelection = /^(Select(?:ed)?Profile|PrepareSelectedProfileLocally|CompleteSelectedProfile)\s+ProfileId:\s*([0-9a-f]{24})\s+AccountId:\s*\d+\s*$/i;
const chatHeader = /^Got notification\s*\|\s*(?:ChatMessageReceived|new_message)\s*(?:[|:]\s*)?([[{].*)?$/i;
const backendHeader = /^WebSocketSharp - message received:\s+NOTIFICATION\s+[0-9a-f]{24}\s+new_message\s+(\[.*)$/i;
const directNotification = /^NOTIFICATION\|[0-9a-f]{24}\|ChatMessageReceived\|\s*(\[.*)$/i;
const eventTypes = new Map([[10, 'active'], [11, 'failed'], [12, 'completed']]);
const templateTypes = new Map([['description', 10], ['failMessageText', 11], ['0', 11], ['successMessageText', 12]]);
// Daily/weekly hand-ins append a trader ID and zero; their first ID is a shared message template.
const questTemplate = /^([0-9a-f]{24})\s+(\S+)$/;
const eventIdPattern = /^(?:[0-9a-f]{24,64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;

export function isEftLogHeader(line) {
  return headerPrefix.test(line);
}

function headerTime(match) {
  const [, date, clock, fraction = '', offset = ''] = match;
  const stamp = date + 'T' + clock + '.' + fraction.slice(0, 3).padEnd(3, '0');
  // Date.parse normalizes some invalid dates and hour 24 into the next day.
  const utc = Date.parse(stamp + 'Z');
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 23) !== stamp) return null;
  const time = Date.parse(stamp + offset);
  return Number.isFinite(time) ? time : null;
}

// An active file can end with half of the *next* header after a complete notification.
// Stop at the closing brace of the envelope, taking quoted braces and escapes into account.
function readEnvelope(text) {
  const start = text.search(/\S/);
  if (text[start] !== '{' && text[start] !== '[') return null;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted && c === '\\') i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '{' || c === '[')) depth++;
    else if (!quoted && (c === '}' || c === ']') && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

function readEvent(envelope, headerAt, requireType) {
  // Some older push notifications omit the outer type. Backend batches require it.
  if (!envelope || ((requireType || envelope.type !== undefined) && envelope.type !== 'new_message')) return null;
  const message = envelope.message;
  const status = eventTypes.get(message?.type);
  if (!status || typeof message.templateId !== 'string') return null;
  const template = questTemplate.exec(message.templateId);
  if (!template || templateTypes.get(template[2]) !== message.type) return null;
  const messageTime = Number.isSafeInteger(message.dt) && message.dt > 0 && message.dt < 253402300800;
  const time = messageTime ? message.dt * 1000 : headerAt;
  const event = { time, questId: template[1], status, timeSource: messageTime ? 'message' : 'log' };
  if (messageTime && time !== headerAt) event.observedAt = headerAt;
  const id = [message._id, envelope.eventId].find(id => typeof id === 'string' && eventIdPattern.test(id));
  if (id) event.eventId = id.toLowerCase();
  return event;
}

// Parse only self-selection and typed trader notifications. Account IDs, mail text,
// rewards, lobby participants and addresses never enter the returned records.
export function parseEftLog(text) {
  const markers = [];
  const events = [];
  const seen = new Set();
  let lastProfileMarker;
  let notification = null;
  let observedAt = null;

  function finishNotification() {
    if (!notification) return;
    const body = readEnvelope(notification.join('\n'));
    notification = null;
    const batch = Array.isArray(body);
    for (const envelope of batch ? body : [body]) {
      const event = readEvent(envelope, observedAt, batch);
      if (!event) continue;
      const key = [event.questId, event.status, event.eventId || [event.time, event.observedAt].join('/')].join(':');
      if (!seen.has(key)) {
        events.push(event);
        seen.add(key);
      }
    }
  }

  for (const line of text.split(/\r?\n/)) {
    const header = headerPrefix.exec(line);
    if (!header) {
      if (notification) notification.push(line);
      continue;
    }
    finishNotification();
    const record = line.slice(header[0].length);
    observedAt = headerTime(header);
    if (observedAt === null) continue;
    const direct = directNotification.exec(record);
    if (direct) {
      notification = [direct[1]];
      continue;
    }
    const fields = headerFields.exec(record);
    if (!fields) continue;
    const [, channel, body] = fields;
    if (channel.toLowerCase() === 'application') {
      if (/^Session mode:/i.test(body)) {
        const token = body.slice(body.indexOf(':') + 1).trim().toLowerCase();
        markers.push({ time: observedAt, mode: sessionModes.get(token) ?? null });
      } else {
        const selected = profileSelection.exec(body);
        if (selected) {
          // Preparing a profile switch does not establish that it succeeded. Prepare
          // and Complete frequently share a timestamp in the same application log.
          const candidate = selected[2].toLowerCase();
          const profile = selected[1].toLowerCase() === 'prepareselectedprofilelocally' ? null : candidate;
          if (profile && lastProfileMarker?.time === observedAt && lastProfileMarker.preparing === profile) {
            lastProfileMarker.profile = profile;
            delete lastProfileMarker.preparing;
          } else {
            lastProfileMarker = profile ? { time: observedAt, profile } : { time: observedAt, profile: null, preparing: candidate };
            markers.push(lastProfileMarker);
          }
        }
      }
    } else {
      const chat = (channel.toLowerCase() === 'backend' ? backendHeader : chatHeader).exec(body);
      if (chat) notification = chat[1] ? [chat[1]] : [];
    }
  }
  finishNotification();
  return { markers, events };
}
