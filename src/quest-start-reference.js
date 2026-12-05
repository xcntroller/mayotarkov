import reference from './quest-start-reference.json' with { type: 'json' };
import { reviewedQuestStart } from './reviewed-quest-starts.js';
import { wikiQuestStart } from './wiki-quest-starts.js';

function applies(conflict, quest) {
  if (conflict.kind === 'alternateLevel') return quest.gates.minimumLevel === conflict.nativeLevel;
  return quest.requirements?.some(req => req.id === conflict.nativeQuestId
    && req.statuses?.length === conflict.nativeStatuses.length && req.statuses.every(s => conflict.nativeStatuses.includes(s)));
}

// A publisher pool lists every quest in a batch. For an individual offer,
// completing the quest itself can never be one of its previous hand-ins.
function precedingCounter(counter, questId) {
  if (counter.type === 'distinctTaskCompletions' && counter.taskIds?.includes(questId)) {
    return {...counter, taskIds:counter.taskIds.filter(id => id !== questId)};
  }
  if (counter.type !== 'taskGroupCompletions' || !Array.isArray(counter.groups)) return counter;
  const groups = [];
  for (const group of counter.groups) {
    if (Array.isArray(group)) {
      if (!group.includes(questId)) groups.push(group);
    } else {
      if (!Array.isArray(group?.anyOf)) return counter;
      const anyOf = group.anyOf.filter(id => id !== questId);
      if (anyOf.length) groups.push({...group, anyOf});
    }
  }
  return {...counter, groups};
}

function enrich(quest, patch, pools, source) {
  const gates = quest.gates;
  const quota = patch.completionQuota;
  const requirements = [...(gates.other || [])];
  if (quota && !requirements.some(req => req.type === 'globalVariable' && req.variableId === quota.variableId)) {
    requirements.push({id:'review.' + quest.id + '.quota', type:'globalVariable', variableId:quota.variableId, compare:'>=', value:quota.value});
  }
  const other = requirements.map(req => {
    if (req.type !== 'globalVariable') return req;
    const expected = patch.conditions?.[req.id];
    const nativeMatch = expected && req.variableId === expected.variableId && req.compare === expected.compare && req.value === expected.value;
    if (!nativeMatch && (!quota || quota.variableId !== req.variableId)) return req;
    const pool = pools[req.variableId];
    if (!pool) return req;
    const { counter, ...taskPool } = pool;
    const verified = taskPool.verification === 'verified' && taskPool.coverage === 'complete';
    return { ...req, taskPool, ...(verified && counter ? { counter:precedingCounter(counter,quest.id) } : {}), source: source.url };
  });
  const traders = [...(gates.traders || [])];
  for (const trader of patch.traders || []) {
    if (traders.some(req => req.traderId === trader.traderId && req.type === trader.type)) continue;
    traders.push({ ...trader, source: trader.source || source.url });
  }

  // Apply a documented addition to an empty field. A newer native value always wins.
  const minimum = gates.minimumLevel === 0 && patch.minimum ? patch.minimum.value : gates.minimumLevel;
  const required = patch.requiredTask && quest.requirements?.length === 0 && !quest.prerequisites?.length;
  const conflicts = (patch.conflicts || []).filter(conflict => applies(conflict, quest));
  const notes = (patch.notes || []).filter(note => (note.nativeLevel == null || note.nativeLevel === gates.minimumLevel)
    && (!note.conflictId || conflicts.some(conflict => conflict.id === note.conflictId)));
  const sources = [...new Set([source.primaryUrl, source.url, patch.reviewUrl, patch.minimum?.source, patch.observation?.url, patch.offerCheck?.source,
    patch.requiredTask?.source, ...(patch.traders || []).map(trader => trader.source),
    ...notes.map(note => note.source)].filter(Boolean))];

  return {
    ...quest, gates: { ...gates, minimumLevel: minimum, traders, other },
    ...(minimum !== gates.minimumLevel ? { level: minimum } : {}),
    ...(required ? { requirements: [patch.requiredTask], prerequisites: [patch.requiredTask.id] } : {}),
    startReference: { mode: source.mode, asOf: source.asOf, sources, notes, conflicts,
      ...(patch.observation ? { observation: patch.observation } : {}),
      ...(patch.offerCheck ? { offerCheck: patch.offerCheck } : {}) },
  };
}

// A verified counter explains exactly one quest's condition in exactly one mode. The
// trader grouping on the publisher's task-list screen is display metadata. It is never a gate.
export function withQuestStartReference(data, snapshot = reference) {
  const mode = data.source?.mode;
  const entry = snapshot.modes[mode];
  if (!entry || (mode === 'seasonal' && entry.seasonId !== data.source.season?.id)) return data;
  if (data.questStartSource === entry.source) return data;
  const pools = { ...snapshot.shared?.pools, ...entry.pools };
  const quests = data.quests.map(quest => {
    const patch = entry.tasks[quest.id] || snapshot.shared?.tasks?.[quest.id];
    const enriched = patch && quest.gates ? enrich(quest, patch, pools, entry.source) : quest;
    return wikiQuestStart(reviewedQuestStart(enriched, entry.source), entry.source);
  });
  return { ...data, quests, questStartSource: entry.source };
}
