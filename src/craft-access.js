import { eodQuestEntitlement } from './editions.js';
import { hideoutProgress } from './hideout-progress.js';
import { recordedQuestStates } from './quest-milestones.js';
import { offerQuestRule, retiredUnlockNotice } from './market-data.js';

const phases = [['startRewards','start'],['finishRewards','finish'],['failureOutcome','failure']];
const recipeKey = (station, level, item, count) => [station,level,item,count].join('/');

// A task reward identifies the station, tier and output batch, but not the recipe ID.
export function recipeRequirements(crafts, tasks) {
  const rewards = new Map(), recipes = new Map();
  for (const [id, task] of Object.entries(tasks || {})) {
    for (const [field, stage] of phases) {
      for (const reward of task[field]?.craftUnlock || []) {
        const key = recipeKey(reward.station,reward.level,reward.item,reward.count);
        if (!rewards.has(key)) rewards.set(key,new Map());
        const paths = rewards.get(key);
        if (!paths.has(id)) paths.set(id,[]);
        paths.get(id).push(stage);
      }
    }
  }
  for (const c of crafts) {
    const key = recipeKey(c.station,c.level,c.productItem.item,c.productItem.count);
    recipes.set(key,(recipes.get(key) || 0) + 1);
  }
  return new Map(crafts.map(c => {
    const key = recipeKey(c.station,c.level,c.productItem.item,c.productItem.count);
    const paths = rewards.get(key) || new Map();
    const proven = recipes.get(key) === 1 ? new Map(paths) : new Map();
    if (c.taskUnlock) proven.set(c.taskUnlock, paths.get(c.taskUnlock) || []);
    return [c.id, {stationId:c.station, gameEditions:c.gameEditions ?? null,
      unlockPaths:[...proven].map(([taskUnlock,unlockStages]) => ({taskUnlock,unlockStages})),
      ...(!c.taskUnlock && recipes.get(key) > 1 && paths.size && {unlockUnverified:true})}];
  }));
}

export function craftAccess(ctx) {
  const data = ctx.data, state = ctx.state || {}, mode = data.source?.mode;
  const quests = new Map((data.quests || []).map(q => [q.id,q]));
  const recorded = recordedQuestStates(state,data.quests || []);
  const stations = ctx.hideoutProgress || hideoutProgress(data,state,ctx.traderProgress);
  const entitlement = eodQuestEntitlement(state,quests,recorded,mode);
  return new Map((data.crafts || []).map(recipe => {
    const gates = [];
    if (ctx.mode && ctx.mode !== mode) gates.push('Recipe data is unavailable for this mode');
    const station = stations.get(recipe.stationId);
    if (!station || !Number.isInteger(recipe.level) || recipe.level < 1) gates.push('Station requirement unverified');
    else if (station.level < recipe.level) gates.push('Build ' + recipe.station + ' to level ' + recipe.level + ' (currently ' + station.level + ')');
    if (!Array.isArray(recipe.gameEditions)) gates.push('Recipe edition requirements unverified');
    else if (recipe.gameEditions.length) {
      const knownEod = recipe.gameEditions.length === 2 && recipe.gameEditions.includes('edge_of_darkness') && recipe.gameEditions.includes('eod_tue_edition');
      if (!knownEod) gates.push('Verify your edition unlocks this recipe');
      else if (entitlement.value !== true) gates.push('Requires Edge of Darkness ownership, including an upgrade from that edition');
    }
    const allPaths = recipe.unlockPaths || (recipe.taskUnlock ? [{taskUnlock:recipe.taskUnlock}] : []);
    const paths = allPaths.filter(path => !retiredUnlockNotice(path.taskUnlock,mode));
    if (allPaths.length && !paths.length) gates.push('Current recipe unlock unverified. The source lists a retired quest.');
    if (!Array.isArray(recipe.unlockPaths) || recipe.unlockUnverified) gates.push('Quest requirement unverified for this recipe');
    const unmet = [];
    let satisfied = false;
    for (const path of paths) {
      const q = quests.get(path.taskUnlock);
      if (!q) { unmet.push('Quest unlock unavailable in this mode'); continue; }
      const rule = offerQuestRule(path), status = recorded.get(q.id);
      const eligibility = ctx.availability?.get(q.id);
      if (eligibility?.status === 'unavailable') unmet.push(q.name + ' is unavailable on this character');
      else if (eligibility?.choiceConflict) unmet.push('Resolve the recorded outcomes for ' + q.name);
      else if (rule.states.includes(status === 'complete' ? 'completed' : status)) satisfied = true;
      else unmet.push((rule.action || 'Verify the recipe unlock from') + ' ' + q.name);
    }
    if (!satisfied && unmet.length) gates.push(unmet.join(' or '));
    return [recipe.id,gates];
  }));
}
