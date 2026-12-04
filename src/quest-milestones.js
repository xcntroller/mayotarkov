import { confirmedTourContact } from './quest-gates.js';
import { MODES } from './modes.js';

// Some trader groups combine alternative quest lines. Count a published group once,
// whether the character has finished one alternative or every alternative.
function distinctIds(list) {
  return Array.isArray(list) && list.length > 0 && list.every(id => typeof id === 'string' && id)
    ? [...new Set(list)] : null;
}

export function counterGroups(counter) {
  if (counter?.type === 'distinctTaskCompletions') {
    return distinctIds(counter.taskIds)?.map(id => ({ rule: 'all', questIds: [id] }));
  }
  if (counter?.type !== 'taskGroupCompletions' || !Array.isArray(counter.groups) || !counter.groups.length) return null;
  const groups = [];
  for (const raw of counter.groups) {
    const all = Array.isArray(raw);
    const ids = distinctIds(all ? raw : raw?.anyOf);
    if (!ids) return null;
    groups.push({ rule: all ? 'all' : 'any', questIds: ids });
  }
  return groups;
}

export function countedMilestone(quest, req, { byId, recorded }, compare, operator) {
  const pool = req.taskPool;
  if (pool?.verification !== 'verified' || pool.coverage !== 'complete' || !compare || !Number.isInteger(req.value)) return null;
  const groups = counterGroups(req.counter);
  if (!groups) return null;

  let completedCount = 0;
  let unknownCount = 0;
  for (const group of groups) {
    const finished = group.questIds.filter(id => byId.has(id) && recorded.get(id) === 'complete').length;
    const unlisted = group.questIds.filter(id => !byId.has(id)).length;
    group.complete = group.rule === 'any' ? finished > 0 : finished === group.questIds.length;
    if (group.complete) completedCount++;
    else if (unlisted && (group.rule === 'any' || finished + unlisted === group.questIds.length)) unknownCount++;
  }
  const meets = compare(completedCount, req.value);
  let state = meets ? 'met' : 'unmet';
  for (let count = 1; count <= unknownCount; count++) {
    if (compare(completedCount + count, req.value) !== meets) { state = 'unknown'; break; }
  }
  const grouped = req.counter.type === 'taskGroupCompletions';
  const unit = grouped ? 'completed quest groups' : 'completed quests';
  const level = Number.isInteger(pool.loyaltyLevel) ? ' LL' + pool.loyaltyLevel : '';
  return { label: (quest.trader || 'Trader') + level + ' pool · ' + unit + ' ' + operator + ' ' + req.value,
    state, requiredCount: req.value, completedCount, source: req.source,
    qualifyingQuestIds: [...new Set(groups.flatMap(g => g.questIds))],
    ...(grouped ? { qualifyingGroups: groups } : {}),
    ...(state === 'unknown' ? { unknownKind: 'source', evidenceLabel: 'The current catalogue is missing a qualifying quest.' } : {}),
  };
}

const tour = '68cbd33676fe74b1e80bfd91';
const traderAccess = {
  Therapist: { id:'54cb57776803fa99248b456e', ordinary:true, objectives:['68c81d6e82b7593afaa638e0'] },
  Ragman: { id:'5ac3b934156ae10c4430e83c', ordinary:true, objectives:['68c15e129c0090b717977bd4'] },
  Fence: { id:'579dc571d53a0658a154fbec', ordinary:true },
  Skier: { id:'58330581ace78e27b8b10cee', objectives:['68cc123af7f4373ce2365213','68c2c0907a45d1fc06b150a2'], action:'Report the Interchange reconnaissance to Ragman' },
  Mechanic: { id:'5a7c2eca46aef81a7ca2145d', objectives:['6895c4a6b9a96237b73e15a1','68c41dde2ddd4581cfc7531c'], action:'Hand the found-in-raid building supplies to Skier' },
  Prapor: { id:'54cb50c76803fa8b248b4571', objectives:['6895daa6f935f3dbe1de0a9d','6896020e3af3adc94b263d60'], action:'Hand two found-in-raid weapons to Mechanic' },
  Peacekeeper: { id:'5935c25fb3acc3127c3d8cd9', objectives:['69bd84d0e08ef0a8d3a85950'], action:'Complete the Woods exploration stage' },
  Jaeger: { id:'5c0647fdd443bc2504c2d371', task:'5d2495a886f77425cd51e403' },
  Ref: { id:'6617beeaa9cfa777ca915b7c', tasks:{regular:'66058cb22cee99303f1ba067',pve:'6834145ebc1f443d7603c8a7'} },
  Lightkeeper: { id:'638f541a29ffd1183d187f57', task:'625d700cc48e6c62a440fab5' },
};
const tradersById = Object.fromEntries(Object.entries(traderAccess).map(([name, entry]) => [entry.id, name]));
// Introduction and each mode's Easy Money - Part 1 carry the published traderUnlock
// finish reward. The current Lightkeeper access chain ends with Getting Acquainted.
export function traderUnlockQuest(trader, mode) {
  if (!Object.hasOwn(MODES, mode)) return null;
  const entry = traderAccess[tradersById[trader] || trader];
  return entry?.tasks?.[mode] || entry?.task || null;
}

export function traderAccessReasons(context, accepted) {
  const { mode, storyRulesVerified, byId, checkedStory, confirmed, profile, recorded } = context;
  const reasons = new Map();
  const chapter = byId.get(tour);
  const verified = chapter?.kind === 'story' && storyRulesVerified;
  for (const [name, entry] of Object.entries(traderAccess)) {
    const value = profile.traderLevels?.[entry.id];
    if (value === 0) {
      const locked = { label: name + ' trader access', state:'unmet', evidenceLabel:'Recorded as locked on this character',
        traderId:entry.id, traderMetric:'level' };
      reasons.set(entry.id, locked);
      reasons.set(name, locked);
      continue;
    }
    if (!verified) continue;
    const prior = byId.get(traderUnlockQuest(name, mode));
    if (!entry.ordinary && !entry.objectives && !prior) continue;
    const source = prior?.wikiUrl || prior?.url || 'https://tarkov.aquapado.com/guide/en/start/';
    const label = name + ' is accessible to this character';
    const details = prior ? {questId:prior.id} : entry.objectives ? {questId:tour, objectiveId:entry.objectives[0]} : {};
    const reason = { label, source, ...details };
    const contact = accepted.find(q => q.trader === name);
    const objective = checkedStory.get(tour)?.find(o => entry.objectives?.includes(o.id));
    if (Number.isInteger(value) && value >= 1 && value <= 4) {
      Object.assign(reason, { state:'met', evidenceLabel:'Recorded ' + name + ' loyalty level ' + value });
    } else if (confirmedTourContact(name, confirmed)) {
      Object.assign(reason, { state:'met', evidenceLabel:'Confirmed conversation with ' + name + ' during Tour' });
    } else if (contact) {
      Object.assign(reason, { state:'met', evidenceLabel:contact.name + ' · ' + (recorded.get(contact.id) === 'active' ? 'active' : 'completed') });
    } else if (prior && recorded.get(prior.id) === 'complete') {
      Object.assign(reason, { state:'met', evidenceLabel:prior.name + ' completed' });
    } else if (objective || (entry.objectives && recorded.get(tour) === 'complete')) {
      Object.assign(reason, { state:'met', evidenceLabel:objective ? 'Tour · ' + objective.description : 'Tour completed' });
    } else if (entry.ordinary) continue;
    else {
      const key = 'trader-access:' + entry.id;
      if (prior && recorded.get(prior.id) === 'active' && !confirmed.has(key)) {
        Object.assign(reason, { state:'unmet', evidenceLabel:prior.name + ' is still active' });
      } else {
        // Pre-release PvE characters can already have trader access without ever
        // starting Tour. Keep that status open until they record character evidence.
        const usesTour = mode !== 'pve' || context.campaignStarted || confirmed.has('pve-story-unlocked');
        const listed = chapter.objectives?.some(objective => entry.objectives?.includes(objective.id));
        const unresolved = entry.action && usesTour && listed ? 'unmet' : 'unknown';
        Object.assign(reason, { key, state:confirmed.has(key) ? 'met' : unresolved,
          evidenceLabel:prior ? 'Access quest · ' + prior.name : 'Tour · ' + entry.action });
      }
    }
    reasons.set(entry.id, reason);
    if (!entry.ordinary) reasons.set(name, reason);
  }
  return reasons;
}
