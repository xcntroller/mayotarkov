const itemActions = {
  findItem:'find', giveItem:'handover', sellItem:'sell', plantItem:'plant', useItem:'use', mark:'marker', buildWeapon:'build',
  findQuestItem:'quest-find', giveQuestItem:'quest-handover', plantQuestItem:'quest-plant',
};
const itemRoles = new Set([...Object.values(itemActions),'quest-use']);
const countedActions = new Set(['shoot','kill','hit','extract','visit','disable',...Object.keys(itemActions),...itemRoles]);
const validTarget = value => Number.isSafeInteger(value) && value > 1;

export function includedOnCompletion(kind,objective) {
  return (kind ?? 'side') === 'side' || (kind !== 'story' && !objective.optional && !objective.route);
}

export function objectiveDone(state,questId,objective,kind = 'side') {
  return Boolean(state.completedObjectives?.[questId]?.includes(objective.id)
    || includedOnCompletion(kind,objective) && state.completedQuests?.includes(questId));
}

function targetCount(objective) {
  if (objective.type) return countedActions.has(objective.type) && validTarget(objective.count) ? objective.count : null;
  if (validTarget(objective.count) && countedActions.has(objective.progressType || objective.raidAction)) return objective.count;
  // Story references can publish the item quantity independently of the checklist's
  // default count of one. Separate ingredients do not share one progress counter.
  const needs = objective.itemNeeds;
  if (needs?.length === 1 && itemRoles.has(needs[0].role) && validTarget(needs[0].count)) return needs[0].count;
  return null;
}

export function objectiveProgress(state,quest,objective) {
  const target = targetCount(objective);
  if (!target) return null;
  const partial = state.objectiveCounts?.[quest.id]?.[objective.id];
  const checked = objectiveDone(state,quest.id,objective,quest.kind);
  // A changed target or malformed stored count alone isn't a completed game step.
  const current = checked ? target : Number.isSafeInteger(partial) ? Math.min(target-1,Math.max(0,partial)) : 0;
  return {target,current,remaining:target-current};
}

export function remainingItemCount(state,quest,objective,need) {
  if (!itemRoles.has(need.role) || need.consumed === false || need.reusable) return need.count;
  if (objective.type && itemActions[objective.type] !== need.role) return need.count;
  if (!objective.type && (objective.itemNeeds?.length !== 1 || objective.itemNeeds[0].role !== need.role)) return need.count;
  const progress = objectiveProgress(state,quest,objective);
  return progress && progress.target === need.count ? progress.remaining : need.count;
}

const validId = id => id && !Object.hasOwn(Object.prototype,id) && id !== 'prototype';
const dictionary = value => value && typeof value === 'object' && !Array.isArray(value);

export function normalizeObjectiveCounts(input) {
  const normalized = {};
  if (!dictionary(input)) return normalized;
  for (const [questId,counts] of Object.entries(input)) {
    if (!validId(questId) || !dictionary(counts)) continue;
    const valid = Object.entries(counts).filter(([id,value]) => validId(id) && Number.isSafeInteger(value) && value > 0);
    if (valid.length) normalized[questId] = Object.fromEntries(valid);
  }
  return normalized;
}

// Only partial quantities need storage. Zero is implicit, and full progress is an
// existing completedObjectives check so legacy consumers see the same completion.
export function patchCounts(state,questId,values) {
  const before = state.objectiveCounts?.[questId] || {};
  let counts;
  for (const [id,value] of values) {
    if ((before[id] || 0) === value) continue;
    counts ??= {...before};
    if (value) counts[id] = value;
    else delete counts[id];
  }
  if (!counts) return {};
  const objectiveCounts = {...state.objectiveCounts};
  if (Object.keys(counts).length) objectiveCounts[questId] = counts;
  else delete objectiveCounts[questId];
  return {objectiveCounts};
}

export function mergeObjectiveCounts(latest,previous,patch) {
  let result = latest.objectiveCounts || {};
  if (!patch.objectiveCounts) return result;
  const before = previous.objectiveCounts || {}, after = patch.objectiveCounts;
  for (const questId of new Set([...Object.keys(before),...Object.keys(after)])) {
    if (before[questId] === after[questId]) continue;
    const old = before[questId] || {}, next = after[questId] || {};
    const deltas = [];
    for (const id of new Set([...Object.keys(old),...Object.keys(next)])) {
      if (old[id] !== next[id]) deltas.push([id,next[id] || 0]);
    }
    result = patchCounts({objectiveCounts:result},questId,deltas).objectiveCounts ?? result;
  }
  return result;
}
