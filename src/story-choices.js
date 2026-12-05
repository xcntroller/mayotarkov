import { patchCounts } from './objective-progress.js';
import reference from './story-choices.json' with {type:'json'};

// Carries the mode through immutable profile updates without storing a second mode setting.
export const storyProfileMode = Symbol('story character mode');
const groups = reference.groups;
const byId = new Map(groups.map(group => [group.id,group]));
const byChapter = new Map();
const byObjective = new Map();
const endingGroup = byId.get(reference.endingGroupId);
const commonEndingSteps = new Set(endingGroup?.sharedObjectiveIds);
const externalObjectiveBlocks = new Map();
const keyFor = (chapterId,objectiveId) => chapterId + '/' + objectiveId;
const references = ids => (ids || []).map(id => reference.sources[id]).filter(Boolean);

for (const group of groups) {
  if (!byChapter.has(group.chapterId)) byChapter.set(group.chapterId,[]);
  byChapter.get(group.chapterId).push(group);
  for (const option of group.options) {
    for (const rule of option.blockedByCompletedQuests || []) {
      for (const id of rule.objectiveIds || []) externalObjectiveBlocks.set(keyFor(group.chapterId,id),rule);
    }
    for (const section of [{chapterId:group.chapterId,objectiveIds:option.objectiveIds}, ...(option.dependentObjectives || [])]) {
      for (const id of section.objectiveIds || []) {
        const key = keyFor(section.chapterId,id);
        if (!byObjective.has(key)) byObjective.set(key,[]);
        const requiredOnPath = section.requiredOnPath === true || Boolean(section.requiredOnPathIds?.includes(id));
        byObjective.get(key).push({group,option,requiredOnPath});
      }
    }
  }
}

export function chaptersForChoice(groupId) {
  const group = byId.get(groupId);
  return group ? [...new Set([group.chapterId,...group.options.flatMap(option=>(option.dependentObjectives || []).map(section=>section.chapterId))])] : [];
}

export function normalizeStoryChoices(saved) {
  const valid = {};
  for (const group of groups) {
    const id = saved?.[group.id];
    if (group.options.some(option => option.id === id)) valid[group.id] = id;
  }
  return valid;
}

function localChoice(state,group) {
  const checked = state.completedObjectives?.[group.chapterId] || [];
  const explicit = state.storyChoices?.[group.id];
  const evidence = group.options.filter(option => option.id === explicit
    || (option.evidenceIds ?? option.objectiveIds ?? []).some(id => checked.includes(id)));
  const selected = evidence.length === 1 ? evidence[0] : null;
  const recorded = group.options.filter(option => evidence.includes(option)
    || option.objectiveIds?.some(id => checked.includes(id) || state.objectiveCounts?.[group.chapterId]?.[id] > 0));
  // A downstream route row can predate choice tracking. Reading a profile never changes it
  // or infers the earlier decision from it; a contradiction can be corrected explicitly.
  for (const option of group.options) {
    if (!recorded.includes(option) && option.dependentObjectives?.some(section =>
      section.objectiveIds.some(id => state.completedObjectives?.[section.chapterId]?.includes(id)
        || state.objectiveCounts?.[section.chapterId]?.[id] > 0))) recorded.push(option);
  }
  return {selected,recordedOptionIds:recorded.map(option => option.id),conflict:recorded.length > 1};
}

function permittedEndings(group,option) {
  return group === endingGroup ? [option.id] : option.endingIds;
}

function questBlocks(state,rule,chapterId) {
  const mode = state[storyProfileMode] || state.mode || 'regular';
  if ((rule.modes && !rule.modes.includes(mode)) || !state.completedQuests?.includes(rule.questId)) return false;
  const chapterTime = state.questCompletedAt?.[chapterId], blockerTime = state.questCompletedAt?.[rule.questId];
  // A later side quest cannot change an ending that had already happened. A log's
  // file/observation time does not date a hand-in; only recorded completion dates do.
  const earlier = state.completedQuests.includes(chapterId) && Number.isSafeInteger(chapterTime) && chapterTime > 0
    && Number.isSafeInteger(blockerTime) && chapterTime < blockerTime;
  return !earlier;
}

function incompatibleEnding(state,group,option) {
  const excluded = option.blockedByCompletedQuests?.find(rule => questBlocks(state,rule,group.chapterId));
  if (excluded) return excluded.label;
  for (const required of group.requiresChoices || []) {
    const parent = byId.get(required.groupId);
    if (!parent) continue;
    const earlier = localChoice(state,parent);
    if (earlier.conflict) return `Resolve the conflicting records for “${parent.label}”.`;
    if (earlier.selected && earlier.selected.id !== required.optionId) return `Your earlier choice was “${earlier.selected.label}”.`;
  }
  for (const later of groups) {
    const required = later.requiresChoices?.find(req => req.groupId === group.id);
    if (!required || option.id === required.optionId) continue;
    const recorded = localChoice(state,later);
    if (recorded.selected && !recorded.conflict) return `The recorded choice “${recorded.selected.label}” requires another path.`;
  }
  const allowed = permittedEndings(group,option);
  if (!allowed?.length) return '';
  let possible = new Set(allowed);
  for (const other of groups) {
    if (other === group) continue;
    const {selected,conflict} = localChoice(state,other);
    if (!selected || conflict) continue;
    const allowedByOther = permittedEndings(other,selected);
    if (!allowedByOther?.length) continue;
    possible = new Set([...possible].filter(id => allowedByOther.includes(id)));
    if (!possible.size) return `Your recorded choice “${selected.label}” rules out this path.`;
  }
  return '';
}

export function chapterChoices(state,chapterId) {
  return (byChapter.get(chapterId) || []).map(group => {
    const {selected,recordedOptionIds,conflict} = localChoice(state,group);
    const options = group.options.map(option => {
      const reason = incompatibleEnding(state,group,option);
      return {...option,locked:Boolean(reason),reason};
    });
    const inconsistent = conflict || Boolean(selected && options.find(option => option.id === selected.id)?.locked);
    return {...group,selected:inconsistent ? null : selected?.id || null,conflict:inconsistent,recordedOptionIds,
      sourceUrls:references(group.sourceIds),options};
  });
}

export function storyChapterNotes(chapterId) {
  const chapter = reference.chapters.find(chapter => chapter.chapterId === chapterId);
  return {notes:chapter?.notes || [],sourceUrls:references(chapter?.sourceIds)};
}

export function storyCompletionBlock(state,chapterId,completedAt) {
  if (Number.isSafeInteger(completedAt) && completedAt > 0) {
    state = {...state,completedQuests:[...(state.completedQuests || []),chapterId],
      questCompletedAt:{...state.questCompletedAt,[chapterId]:completedAt}};
  }
  const conflict = chapterChoices(state,chapterId).find(group => group.conflict);
  if (conflict) return `Resolve the conflicting records for “${conflict.label}” before completing this chapter.`;
  for (const objectiveId of state.completedObjectives?.[chapterId] || []) {
    const route = storyObjectiveRoute(state,chapterId,objectiveId);
    if (route.conflict) return route.reason;
  }
  return '';
}

export function storyObjectiveRoute(state,chapterId,objective) {
  const id = objective?.id || objective;
  const key = keyFor(chapterId,id);
  const external = externalObjectiveBlocks.get(key);
  if (external && questBlocks(state,external,chapterId)) {
    const historical = Boolean(state.completedObjectives?.[chapterId]?.includes(objective?.id || objective));
    return {locked:true,reason:external.label,conflict:false,historical};
  }
  const memberships = byObjective.get(key) || [];
  let route = {locked:false,reason:'',conflict:false,sharedEnding:chapterId === endingGroup?.chapterId && commonEndingSteps.has(id)};
  for (const {group,option,requiredOnPath} of memberships) {
    const local = localChoice(state,group);
    const shared = {groupId:group.id,optionId:option.id,choiceChapterId:group.chapterId};
    if (local.conflict) return {...shared,locked:true,conflict:true,reason:`Resolve the conflicting records for “${group.label}”.`};
    if (local.selected) {
      const conflict = incompatibleEnding(state,group,local.selected);
      if (conflict) return {...shared,locked:true,conflict:true,reason:conflict};
      if (local.selected !== option) return {...shared,locked:true,conflict:false,reason:`Your recorded choice is “${local.selected.label}”.`};
    }
    if (!local.selected && local.recordedOptionIds.length && !local.recordedOptionIds.includes(option.id)) {
      const other = group.options.find(o => o.id === local.recordedOptionIds[0]);
      return {...shared,locked:true,conflict:false,reason:`You already recorded progress for “${other.label}”.`};
    }
    const reason = incompatibleEnding(state,group,option);
    if (reason) return {...shared,locked:true,conflict:false,reason};
    if (!route.pendingPath) {
      route = {...route,...shared,...(local.selected ? {activePath:option.label} : {pendingPath:option.label})};
    }
    if (requiredOnPath && local.selected === option) route.requiredOnPath = true;
  }
  if (route.pendingPath) route.requiredOnPath = false;
  return route;
}

export function storyChoiceImpact(state,groupId,optionId) {
  const group = byId.get(groupId);
  if (!group || (optionId && !group.options.some(option => option.id === optionId))) return [];
  const removed = new Map();
  for (const option of group.options) {
    if (option.id === optionId) continue;
    for (const section of [{chapterId:group.chapterId,objectiveIds:option.objectiveIds}, ...(option.dependentObjectives || [])]) {
      for (const objectiveId of section.objectiveIds || []) {
        const checked = state.completedObjectives?.[section.chapterId]?.includes(objectiveId);
        const partialCount = state.objectiveCounts?.[section.chapterId]?.[objectiveId];
        if (checked || partialCount > 0) {
          removed.set(keyFor(section.chapterId,objectiveId),{chapterId:section.chapterId,objectiveId,
            ...(!checked && partialCount > 0 ? {partialCount} : {})});
        }
      }
    }
  }
  return [...removed.values()];
}

const intent = Symbol('story choice edit');
const undoReceipt = Symbol('story choice receipt removed');

export function unlinkStoryReceipt(state,chapterId,objectiveId,patch) {
  const links = (byObjective.get(keyFor(chapterId,objectiveId)) || []).filter(({group,option}) =>
    group.chapterId === chapterId && option.recordsObjectiveId === objectiveId && state.storyChoices?.[group.id] === option.id);
  if (!links.length) return patch;
  const storyChoices = {...state.storyChoices};
  for (const {group} of links) delete storyChoices[group.id];
  return {...patch,storyChoices,[undoReceipt]:links.map(({group,option}) => ({groupId:group.id,optionId:option.id}))};
}

export function storyChoicePatch(state,chapterId,groupId,optionId) {
  const group = byId.get(groupId);
  const option = group?.options.find(option => option.id === optionId);
  if (!group || group.chapterId !== chapterId || (optionId && (!option || incompatibleEnding(state,group,option)))) return null;
  const storyChoices = {...state.storyChoices};
  if (optionId) storyChoices[groupId] = optionId;
  else delete storyChoices[groupId];
  const current = localChoice(state,group);
  const removals = storyChoiceImpact(state,groupId,optionId);
  const patch = {storyChoices,[intent]:{groupId,optionId,expected:current.selected?.id,conflict:current.conflict,
    disclosed:removals.map(row => [keyFor(row.chapterId,row.objectiveId),row.partialCount ?? Infinity])}};
  for (const {chapterId,objectiveId} of removals) {
    if (state.completedObjectives?.[chapterId]?.includes(objectiveId)) {
      patch.completedObjectives ??= {...state.completedObjectives};
      patch.completedObjectives[chapterId] = patch.completedObjectives[chapterId].filter(id => id !== objectiveId);
    }
    Object.assign(patch,patchCounts({...state,...patch},chapterId,[[objectiveId,0]]));
  }
  if (option?.recordsObjectiveId) {
    Object.assign(patch,patchCounts({...state,...patch},chapterId,[[option.recordsObjectiveId,0]]));
    patch.completedObjectives ??= {...state.completedObjectives};
    const recorded = new Set(patch.completedObjectives[chapterId] || []);
    recorded.add(option.recordsObjectiveId);
    patch.completedObjectives[chapterId] = [...recorded];
  }
  return patch;
}

export function recordStoryChoice(ctx,chapterId,groupId,optionId) {
  if (ctx.readOnly) return;
  const patch = storyChoicePatch(ctx.state,chapterId,groupId,optionId);
  if (patch) return ctx.update(patch);
}

// The journal's ordinary set merge preserves independent edits from other tabs. Exclusive
// steps require a fresh route check before committing that merge to this character.
export function mergeStoryProgress(latest,previous,patch,merged) {
  const edit = patch[intent];
  delete merged[intent];
  delete merged[undoReceipt];
  merged.storyChoices = {...latest.storyChoices};
  if (edit) {
    const {groupId,optionId} = edit;
    const group = byId.get(groupId);
    const fresh = localChoice(latest,group);
    const disclosed = new Map(edit.disclosed);
    const newRemoval = storyChoiceImpact(latest,groupId,optionId).some(row =>
      (row.partialCount ?? Infinity) > (disclosed.get(keyFor(row.chapterId,row.objectiveId)) ?? 0));
    // A corrective click may clear only the route evidence the player was shown.
    const stillCurrent = fresh.selected?.id === edit.expected && fresh.conflict === edit.conflict;
    const next = stillCurrent && !newRemoval && storyChoicePatch(latest,group.chapterId,groupId,optionId);
    if (next) merged.storyChoices = next.storyChoices;
    // A branch switch changes only this group's choice and the specifically disclosed rows.
    merged.completedObjectives = next?.completedObjectives || latest.completedObjectives;
    merged.objectiveCounts = next?.objectiveCounts || latest.objectiveCounts || {};
  } else if (patch.completedObjectives) {
    merged.completedObjectives = {...merged.completedObjectives};
    for (const {groupId,optionId} of patch[undoReceipt] || []) {
      if (latest.storyChoices?.[groupId] === optionId) delete merged.storyChoices[groupId];
    }
    for (const [chapterId,added] of Object.entries(patch.completedObjectives)) {
      for (const id of added) {
        if (previous.completedObjectives?.[chapterId]?.includes(id) || latest.completedObjectives?.[chapterId]?.includes(id)) continue;
        if (!byObjective.has(keyFor(chapterId,id))) continue;
        if (storyObjectiveRoute(latest,chapterId,id).locked || storyObjectiveRoute(merged,chapterId,id).conflict) {
          merged.completedObjectives[chapterId] = merged.completedObjectives[chapterId].filter(value => value !== id);
        }
      }
    }
  }
  for (const id of patch.completedQuests || []) {
    if (!byChapter.has(id) || previous.completedQuests?.includes(id) || latest.completedQuests?.includes(id)) continue;
    if (!storyCompletionBlock(merged,id)) continue;
    for (const field of ['completedQuests','activeQuests','failedQuests','trackedQuests']) {
      const current = new Set(merged[field] || []);
      if (latest[field]?.includes(id)) current.add(id);
      else current.delete(id);
      merged[field] = [...current];
    }
    for (const field of ['questCompletedAt','questLogReceipts']) {
      if (!merged[field]) continue;
      merged[field] = {...merged[field]};
      if (Object.hasOwn(latest[field] || {},id)) merged[field][id] = latest[field][id];
      else delete merged[field][id];
    }
  }
  return merged;
}

export function editsStoryBranch(previous,patch) {
  if (patch[intent]) return true;
  if (patch.completedQuests?.some(id => byChapter.has(id) && !previous.completedQuests?.includes(id))) return true;
  if (!patch.completedObjectives) return false;
  return Object.entries(patch.completedObjectives).some(([chapter,ids]) => {
    const before = previous.completedObjectives?.[chapter] || [];
    return ids !== before && [...ids,...before].some(id => byObjective.has(keyFor(chapter,id)) && before.includes(id) !== ids.includes(id));
  });
}
