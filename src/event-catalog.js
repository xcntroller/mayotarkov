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
  if ((event.startsAt && !start) || (event.endsAt && !end) || (start && end && start.first >= end.last)) return 'unknown';
  const closed = bounds(event.verifiedEndedAt);
  if ((end && now >= end.last) || (closed && now >= closed.last)) return 'archived';
  if (start && now < start.first) return 'upcoming';
  if (start && end && now >= start.last && now < end.first) return 'active';
  return 'unknown';
}

export function nextEventBoundary(event, now = Date.now()) {
  if (!event || !Number.isFinite(Number(now))) return null;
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

export function withEventCatalog(data, records = reference) {
  const relevant = records.filter(event => event.modes.includes(data.source.mode));
  const native = new Map(data.quests.filter(q => q.kind !== 'event').map(q => [q.id, q]));
  const pictures = new Map(data.quests.filter(q => q.traderImage).map(q => [q.trader, q.traderImage]));
  const occurrences = new Map();
  const uniqueIds = new Set();
  const groups = relevant.map(({ tasks, ...event }) => {
    const rows = tasks.filter(task => !task.modes || task.modes.includes(data.source.mode));
    for (const task of rows) {
      // A returning event must have its own stable journal ID. A reused game ID can
      // still be linked using providerQuestId, without transferring a past completion.
      if (uniqueIds.has(task.id)) throw new Error('Duplicate event journal ID ' + task.id);
      uniqueIds.add(task.id);
      const providerId = task.providerQuestId || task.id;
      if (!occurrences.has(providerId)) occurrences.set(providerId, []);
      occurrences.get(providerId).push(event);
    }
    return { event, rows };
  });
  const providerRows = new Map(native);
  for (const id of occurrences.keys()) {
    if (native.get(id)?.kind !== 'story') native.delete(id);
  }
  const timestamp = Date.parse(data.source.questUpdatedAt || data.source.updatedAt);
  const eventQuests = [];
  const events = groups.map(({ event, rows }) => {
    const taskIds = [];
    for (const archived of rows) {
      const providerId = archived.providerQuestId || archived.id;
      const row = providerRows.get(providerId);
      if (row?.kind === 'story' || native.has(archived.id)) continue;
      const runs = occurrences.get(providerId);
      const active = runs.filter(run => eventStatus(run, timestamp) === 'active');
      const provider = runs.length === 1 || (active.length === 1 && active[0].id === event.id) ? row : null;
      const q = { ...archived, ...provider, id: archived.id, kind: 'event', eventId: event.id, eventName: event.name };
      q.traderImage ||= pictures.get(q.trader) || '';
      q.maps ||= [];
      q.map ||= q.maps.length === 1 ? q.maps[0] : 'Various maps';
      q.requirements ||= [];
      q.prerequisites ||= q.requirements.map(rule => rule.id);
      q.gates = { incomplete: true, ...archived.gates, ...provider?.gates };
      eventQuests.push(q);
      taskIds.push(q.id);
    }
    return { ...event, taskIds };
  });
  return { ...data, events, quests: [...native.values(), ...eventQuests] };
}
