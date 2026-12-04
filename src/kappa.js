import { counterGroups, traderUnlockQuest } from './quest-milestones.js';
import { providerMode } from './modes.js';

export const KAPPA_REWORK_SOURCE = 'https://t.me/escapefromtarkovEN/6680';
const collectorId = '5c51aac186f77432ea65c552';
const recordedStates = new Set(['active', 'complete', 'failed']);

function verifiedPool(requirement) {
  const { counter, taskPool, compare, value } = requirement;
  if (!counter || taskPool?.verification !== 'verified' || taskPool.coverage !== 'complete' || !Number.isFinite(value)) return null;
  let requiredCredits;
  if (compare === '>=') requiredCredits = Math.ceil(value);
  else if (compare === '>') requiredCredits = Math.floor(value) + 1;
  else if (['=', '=='].includes(compare) && Number.isInteger(value)) requiredCredits = value;
  else return null;
  const modeled = counterGroups(counter);
  if (!modeled?.length || requiredCredits < 1 || requiredCredits > modeled.length) return null;
  const groups = modeled.map(g => g.rule === 'all' ? { allOf: g.questIds } : { anyOf: g.questIds });
  return { groups, requiredCredits };
}

// Preserve each parent's OR-ed allowed states. Separate requirements on a task are all required.
// An automatically failed branch may never have been accepted; its start or finish gates aren't implied.
export function withKappaRoute(data) {
  const index = new Map(data.quests.filter(q => q.kind !== 'story').map(q => [q.id, q]));
  const source = 'https://json.tarkov.dev/' + providerMode(data.source.mode) + '/tasks';
  const collector = index.get(collectorId) || [...index.values()].find(q => q.slug === 'collector');
  const required = new Map();
  const options = new Map();
  const start = new Set(), finish = new Set(), queue = [];

  function include(id, via, role = 'prerequisite') {
    if (!index.has(id)) return;
    if (!required.has(id)) required.set(id, { role, via: [], source: via?.source || source });
    const path = required.get(id);
    if (via) {
      path.via.push(via);
      if (path.role === 'provider') path.role = 'prerequisite';
    }
    const states = via?.statuses;
    if (states?.includes('failed')) return;
    if (!start.has(id)) {
      start.add(id);
      queue.push({ id, stage: 'start' });
    }
    if ((role === 'collector' || states?.every(state => state === 'complete')) && !finish.has(id)) {
      finish.add(id);
      queue.push({ id, stage: 'objective' });
    }
  }

  function taskEdge(quest, rule, stage) {
    const states = [...new Set(rule.statuses || [])].sort();
    if (!states.length || !states.every(state => recordedStates.has(state))) return;
    include(rule.id, { questId: quest.id, stage, statuses: states, source: rule.source || source });
  }

  function accessEdges(q) {
    const traders = [{ ref: q.trader, name: q.trader }];
    for (const gate of q.gates?.traders || []) {
      if (gate.type !== 'level' || !Number.isFinite(gate.value)) continue;
      const positive = gate.compare === '>' ? gate.value >= 0 : ['>=', '=', '=='].includes(gate.compare) && gate.value >= 1;
      if (positive) traders.push({ ref: gate.traderId || gate.trader, name: gate.trader });
    }
    const seen = new Set();
    for (const trader of traders) {
      const id = traderUnlockQuest(trader.ref, data.source.mode);
      if (!id || id === q.id || seen.has(id)) continue;
      seen.add(id);
      // A trader offering the quest, or a required positive loyalty level with them,
      // implies access. A standing grind alone cannot prove any specific quest.
      include(id, { questId: q.id, stage: 'trader', trader: trader.name,
        statuses: ['complete'], source });
    }
  }

  function counterEdges(quest, rule) {
    const pool = verifiedPool(rule);
    if (!pool) return;
    const { groups, requiredCredits } = pool;
    const candidates = new Set(groups.flatMap(g => g.allOf || g.anyOf));
    for (const id of candidates) {
      if (!index.has(id)) continue;
      const memberGroups = groups.filter(g => (g.allOf || g.anyOf).includes(id));
      // Count the credits that could still be earned with this individual quest left unfinished.
      const possibleWithout = groups.filter(g => g.allOf ? !g.allOf.includes(id) : g.anyOf.some(member => member !== id)).length;
      const evidence = { questId: quest.id, stage: 'counter', statuses: ['complete'], conditionId: rule.id,
        threshold: rule.value, requiredCredits, groups: memberGroups, groupCount: groups.length, source: rule.source || source };
      if (possibleWithout < requiredCredits) include(id, evidence);
      else {
        if (!options.has(id)) options.set(id, []);
        options.get(id).push(evidence);
      }
    }
  }

  function traverse() {
    for (let i = 0; i < queue.length; i++) {
      const { id, stage } = queue[i];
      const q = index.get(id);
      if (stage === 'start') {
        accessEdges(q);
        const requirements = q.requirements ?? (q.prerequisites || []).map(prior => ({ id: prior, statuses: ['complete'] }));
        for (const rule of requirements) taskEdge(q, rule, stage);
        for (const rule of q.gates?.other || []) counterEdges(q, rule);
      } else {
        for (const o of q.objectives || []) {
          if (!o.optional && o.taskRequirement) taskEdge(q, o.taskRequirement, stage);
        }
      }
    }
    queue.length = 0;
  }

  if (collector) include(collector.id, null, 'collector');
  traverse();
  // Preserve explicit flags outside Collector's published graph and follow their own start requirements.
  for (const q of index.values()) {
    if (q.kappaRequired === true && !required.has(q.id)) include(q.id, null, 'provider');
  }
  traverse();
  const ordered = edges => edges.sort((a, b) => a.questId.localeCompare(b.questId) || a.stage.localeCompare(b.stage)
    || (a.conditionId || '').localeCompare(b.conditionId || '') || a.statuses.join(',').localeCompare(b.statuses.join(',')));
  const quests = data.quests.map(quest => {
    let q = quest;
    if (q.kappaPath || q.kappaOptions) {
      q = { ...quest };
      delete q.kappaPath;
      delete q.kappaOptions;
    }
    const path = required.get(q.id);
    if (path) return { ...q, kappaPath: { ...path, via: ordered(path.via) } };
    if (options.has(q.id)) return { ...q, kappaOptions: ordered(options.get(q.id)) };
    return q;
  });
  return { ...data, quests };
}
