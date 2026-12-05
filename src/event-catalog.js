import reference from './event-reference.json' with { type: 'json' };

const dayMs = 86_400_000;

function bounds(value) {
  if (!value) return null;
  if (typeof value !== 'string') return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!dateOnly && !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  if (dateOnly && new Date(time).toISOString().slice(0, 10) !== value) return null;
  return { first: time, last: dateOnly ? time + dayMs : time };
}

// A source that gives only a calendar date cannot establish the hour of a switch.
// Unknown ends are not perpetual availability. Exact end timestamps are exclusive.
export function eventStatus(event, now = Date.now()) {
  if (!event || !Number.isFinite(Number(now))) return 'unknown';
  const start = bounds(event.startsAt);
  const end = bounds(event.endsAt);
  const closed = bounds(event.verifiedEndedAt);
  if (closed && now >= closed.last) return 'archived';
  if ((event.startsAt && !start) || (event.endsAt && !end) || (start && end && start.first >= end.last)) return 'unknown';
  if (end && now >= end.last) return 'archived';
  if (start && now < start.first) return 'upcoming';
  if (start && end && now >= start.last && now < end.first) return 'active';
  return 'unknown';
}

export function nextEventBoundary(event, now = Date.now()) {
  if (!event || !Number.isFinite(Number(now)) || eventStatus(event, now) === 'archived') return null;
  const candidates = [event.startsAt, event.endsAt, event.verifiedEndedAt].flatMap(value => {
    const interval = bounds(value);
    return interval ? [interval.first, interval.last].filter(time => time > now) : [];
  });
  return candidates.length ? Math.min(...candidates) : null;
}

export function currentQuest(quest, data, now = Date.now()) {
  if (quest?.kind !== 'event') return true;
  return (data.events || []).some(event => event.id === quest.eventId
    && (!event.modes || event.modes.includes(data.source?.mode)) && eventStatus(event, now) === 'active');
}

function mergeRules(providerRules, archivedRules, journalId) {
  const rules = new Map();
  for (const rule of [...(archivedRules || []), ...(providerRules || [])]) {
    const id = journalId(rule.id);
    rules.set(id, id === rule.id ? rule : { ...rule, id });
  }
  return [...rules.values()];
}

export function withEventCatalog(data, records = reference) {
  const relevant = records.filter(event => event.modes.includes(data.source.mode)
    && (data.source.mode !== 'seasonal' || !event.seasonIds || event.seasonIds.includes(data.source.season?.id)));
  const native = new Map(data.quests.filter(q => q.kind !== 'event').map(q => [q.id, q]));
  const pictures = new Map(data.quests.filter(q => q.traderImage).map(q => [q.trader, q.traderImage]));
  const occurrences = new Map();
  const separateSideOffers = new Set();
  const uniqueIds = new Set();
  const groups = relevant.map(({ tasks, ...event }) => {
    const rows = tasks.filter(task => !task.modes || task.modes.includes(data.source.mode));
    for (const task of rows) {
      // A returning event must have its own stable journal ID. A reused game ID can
      // still be linked using providerQuestId, without transferring a past completion.
      if (uniqueIds.has(task.id)) throw new Error('Duplicate event journal ID ' + task.id);
      uniqueIds.add(task.id);
      const providerId = task.providerQuestId || task.id;
      if (task.separateSideOffer) {
        if (providerId === task.id) throw new Error('Shared event and side journal ID ' + task.id);
        separateSideOffers.add(providerId);
      }
      if (!occurrences.has(providerId)) occurrences.set(providerId, []);
      occurrences.get(providerId).push(event);
    }
    return { event, rows };
  });
  const providerRows = new Map(native);
  for (const quest of data.quests) {
    if (quest.eventNative) providerRows.set(quest.providerQuestId || quest.id, quest);
  }
  for (const id of occurrences.keys()) {
    if (!separateSideOffers.has(id) && native.get(id)?.kind !== 'story') native.delete(id);
  }
  const timestamp = Date.parse(data.source.questUpdatedAt || data.source.updatedAt);
  const eventQuests = [];
  const events = groups.map(({ event, rows }) => {
    const taskIds = [];
    const journalIds = new Map(rows.map(task => [task.providerQuestId || task.id, task.id]));
    const journalId = id => journalIds.get(id) || id;
    for (const archived of rows) {
      const providerId = archived.providerQuestId || archived.id;
      const row = providerRows.get(providerId);
      if (row?.kind === 'story' || native.has(archived.id)) continue;
      const runs = occurrences.get(providerId);
      const active = runs.filter(run => eventStatus(run, timestamp) === 'active');
      const currentRun = runs.length === 1 || (active.length === 1 && active[0].id === event.id);
      const provider = !separateSideOffers.has(providerId) && currentRun && (!row?.eventNative || row.eventId === event.id) ? row : null;
      const q = { ...archived, ...provider, id: archived.id, kind: 'event', eventId: event.id, eventName: event.name,
        ...(provider ? { eventNative: true } : {}) };
      q.traderImage ||= pictures.get(q.trader) || '';
      q.maps ||= [];
      q.map ||= q.maps.length === 1 ? q.maps[0] : 'Various maps';
      q.requirements = mergeRules(provider?.requirements, archived.requirements, journalId);
      q.prerequisites = [...new Set([...(provider?.prerequisites || []), ...(archived.prerequisites || []),
        ...q.requirements.map(rule => rule.id)].map(journalId))];
      q.gates = { incomplete: true, ...archived.gates, ...provider?.gates };
      q.gates.excludes = mergeRules(provider?.gates?.excludes, archived.gates?.excludes, journalId);
      eventQuests.push(q);
      taskIds.push(q.id);
    }
    return { ...event, taskIds };
  });
  return { ...data, events, quests: [...native.values(), ...eventQuests] };
}
