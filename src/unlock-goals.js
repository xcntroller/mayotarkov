import { cashShopReward } from './shop-rewards.js';
import { offerQuestRule, purchasePaths, retiredUnlockNotice } from './market-data.js';
import { questLink } from './quest-workspace.js';
import { traderUnlockRewards } from './quest-milestones.js';
import { eventStatus } from './event-catalog.js';
import { KORD_SEASON_ID, KORD_FINALE_START, KORD_FINALE_END } from './modes.js';

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(id);
const validLevel = level => Number.isInteger(level) && level >= 1 && level <= 4;
const readyStates = ['available','active','completed'];
const statusName = {complete:'completed',active:'active',failed:'failed'};
const stageStatus = {start:['active','completed'], finish:['completed'], failure:['failed']};
const lightkeeper = '638f541a29ffd1183d187f57';

export function normalizeUnlockGoal(raw) {
  if (!raw || !validId(raw.id)) return null;
  if (raw.kind === 'quest') return {kind:'quest',id:raw.id};
  if (raw.kind === 'trader' && validLevel(raw.level)) return {kind:'trader',id:raw.id,level:raw.level};
  if (raw.kind === 'purchase' && validLevel(raw.level) && validId(raw.traderId) && validId(raw.questId)) {
    return {kind:'purchase',id:raw.id,traderId:raw.traderId,level:raw.level,questId:raw.questId};
  }
  return null;
}

export function unlockLink(goal) {
  if (goal.kind === 'quest') return questLink('unlock',{quest:goal.id});
  if (goal.kind === 'trader') return questLink('unlock',{trader:goal.id,level:goal.level});
  return questLink('unlock',{item:goal.id,trader:goal.traderId,level:goal.level,quest:goal.questId});
}

function purchaseOffers(item) {
  const found = new Map();
  for (const offer of (item?.buyOffers || []).flatMap(purchasePaths)) {
    const goal = normalizeUnlockGoal({kind:'purchase',id:item.id,traderId:offer.traderId,level:offer.level,questId:offer.taskUnlock});
    if (goal && !found.has(unlockLink(goal))) found.set(unlockLink(goal),{goal,offer});
  }
  return [...found.values()];
}

const catalogues = new WeakMap();
export function unlockCatalogue(data) {
  if (catalogues.has(data)) return catalogues.get(data);
  const quests = new Map((data.quests || []).map(q => [q.id,q]));
  const targets = [];
  for (const q of quests.values()) targets.push({goal:{kind:'quest',id:q.id},title:q.name,detail:q.eventName || q.trader || 'Story chapter'});
  const earnedAccess = new Map();
  for (const q of quests.values()) {
    if (q.kind === 'event') continue;
    for (const reward of traderUnlockRewards(q,data)) {
      if (!earnedAccess.has(reward.traderId)) earnedAccess.set(reward.traderId,[]);
      earnedAccess.get(reward.traderId).push({quest:q,stage:reward.stage});
    }
  }
  const purchases = new Map();
  for (const item of data.items || []) {
    const offers = purchaseOffers(item);
    if (!offers.length) continue;
    purchases.set(item.id,{item,offers});
    for (const pair of offers) targets.push({...pair,title:item.name,detail:pair.offer.vendor + ' LL' + pair.offer.level});
  }
  const catalogue = {quests,targets,purchases,earnedAccess};
  catalogues.set(data,catalogue);
  return catalogue;
}

export function tradeGoals(ctx) {
  const goals = [];
  for (const [id,row] of ctx.traderProgress || []) {
    for (const tier of ctx.data.traderLoyalty?.[id]?.levels || []) {
      if (!validLevel(tier.level)) continue;
      goals.push({goal:{kind:'trader',id,level:tier.level},title:row.name + (tier.level === 1 ? ' access' : ' LL' + tier.level),
        detail:tier.level === 1 ? 'Permanent access' : 'Trader loyalty'});
    }
  }
  return goals.sort((a,b) => Number(b.goal.id === lightkeeper) - Number(a.goal.id === lightkeeper) || a.title.localeCompare(b.title));
}

export function planUnlock(ctx, raw, now = Date.now()) {
  const goal = normalizeUnlockGoal(raw);
  if (!goal) return null;
  const {data,state,availability} = ctx;
  const catalog = unlockCatalogue(data);
  const seen = new Set(), exploring = new Set(), steps = new Map(), checks = new Map();
  const sweepTargets = new Map();
  const result = {goal,title:goal.id,targetKnown:true,status:'in-progress',requirements:[],steps:[],notices:[],sweepTargets};
  let impossible = false, unknown = false;
  const barriers = [];

  function check(label, state, detail = '', questId) {
    const key = [label,detail,questId].join('|');
    if (!checks.has(key)) checks.set(key,{label,state,detail,questId});
  }
  function step(label, detail, action = {}) {
    const key = [label,detail,action.questId,action.traderId].join('|');
    if (!steps.has(key)) steps.set(key,{label,detail,...action});
  }
  function focus(id, objectiveId) {
    if (sweepTargets.get(id) === null) return;
    if (!objectiveId) sweepTargets.set(id,null);
    else {
      if (!sweepTargets.has(id)) sweepTargets.set(id,new Set());
      sweepTargets.get(id).add(objectiveId);
    }
  }
  function questResult(id) { return availability?.get(id); }
  function blockedEvent(q) {
    if (q.kind !== 'event') return false;
    const run = (data.events || []).find(e => e.id === q.eventId);
    const status = questResult(q.id)?.eventStatus || eventStatus(run,now);
    if (status === 'active') {
      if (run?.endsAt) {
        const note = (run.name || q.eventName || 'Event') + ' · published end ' + run.endsAt + '.';
        if (!result.notices.includes(note)) result.notices.push(note);
      }
      return false;
    }
    const label = {archived:'This event has ended.',upcoming:'This event has not started.',unknown:'The event window is unconfirmed.'}[status];
    const notice = label || 'Check the event window.';
    if (status === 'unknown') {
      unknown = true;
      step(notice,q.name,{questId:q.id});
    } else {
      impossible = true;
      barriers.push({label:notice,detail:q.name,questId:q.id});
    }
    check(notice,status === 'unknown' ? 'unknown' : 'unmet',q.name,q.id);
    return true;
  }
  function gainsFor(id) {
    return [...catalog.quests.values()].flatMap(q => {
      const current = questResult(q.id);
      if (!['active','available'].includes(current?.status) || q.kind === 'event' && current.eventStatus !== 'active') return [];
      const value = (q.traderStandingRewards || []).filter(r => r.traderId === id && (r.stage === 'finish' || r.stage === 'start' && current.status === 'available'))
        .reduce((sum,r) => sum + r.value,0);
      return value > 0 ? [{q,value,current:current.status}] : [];
    }).sort((a,b) => Number(b.current === 'active') - Number(a.current === 'active') || b.value-a.value || a.q.name.localeCompare(b.q.name));
  }
  function standingSteps(id, name, rep, threshold, parent) {
    if (rep == null) {
      unknown = true;
      step('Record your standing with ' + name,'Use the value shown in game.',{traderId:id,metric:'reputation'});
    }
    const options = gainsFor(id).slice(0,5);
    for (const {q,value,current} of options) {
      step('Standing option · ' + q.name,'+' + value.toFixed(2) + ' ' + name + ' · ' + (current === 'active' ? 'active' : 'accept first'),{questId:q.id});
      focus(q.id);
    }
    if (!options.length && rep != null) step('Gain ' + (threshold-rep).toFixed(2) + ' standing with ' + name,
      'For ' + parent + ' · no available quest in this journal lists a positive reward.',{traderId:id,metric:'reputation'});
  }
  function objectiveStep(qid, oid, label, parent) {
    const target = catalog.quests.get(qid);
    const objective = target?.objectives?.find(o => o.id === oid);
    if (!objective) { step(label,parent,{questId:qid}); return; }
    step(label, target.name + ' · ' + objective.description,{questId:qid,objectiveId:oid});
    const status = questResult(qid)?.status;
    if (status === 'active' || status === 'available') focus(qid,oid);
    else if (!['completed','failed'].includes(status)) walk(qid,readyStates,parent);
  }
  function trader(id, rank, parent) {
    const key = 'trader|' + id + '|' + rank;
    const row = ctx.traderProgress?.get(id);
    if (!row) { unknown = true; check('Verify trader access in game','unknown',parent); return false; }
    const isMet = row.accessible && row.level >= rank;
    check(row.name + (rank === 1 ? ' access' : ' LL' + rank),isMet ? 'met' : 'unmet','Recorded LL' + row.level);
    if (isMet || seen.has(key)) return isMet;
    seen.add(key);
    if (!row.accessible) {
      const routes = catalog.earnedAccess.get(id) || [];
      if (row.manualLevel === 0 || !routes.length && !row.automaticQuestId) {
        step('Check ' + row.name + ' access',row.evidenceLabel,{traderId:id,metric:'level'});
      }
      if (routes.length === 1) walk(routes[0].quest.id,stageStatus[routes[0].stage],row.name + ' access');
      else if (routes.length > 1) {
        for (const path of routes) {
          step('Access option · ' + path.quest.name,'Reward on ' + path.stage + ' · ' + row.name,{questId:path.quest.id});
          if (path.stage === 'finish' && ['available','active'].includes(questResult(path.quest.id)?.status)) focus(path.quest.id);
        }
      } else if (row.automaticQuestId && row.automaticObjectiveId) {
        objectiveStep(row.automaticQuestId,row.automaticObjectiveId,row.automaticEvidenceLabel,row.name + ' access');
      } else if (row.automaticQuestId) step(row.automaticEvidenceLabel,row.name + ' access',{questId:row.automaticQuestId});
    }
    if (rank === 1) return false;
    const levels = data.traderLoyalty?.[id]?.levels || [];
    const tiers = [];
    // Show every threshold between the player's recorded rank and the target.
    for (let next = Math.max(row.level,1)+1; next <= rank; next++) tiers.push(levels.find(t => t.level === next));
    if (tiers.some(t => !t || !Number.isFinite(t.requiredPlayerLevel) || !Number.isFinite(t.requiredReputation) || t.requiredCommerce !== 0)) {
      unknown = true; step('Verify the tier requirements in game',row.name + ' LL' + rank,{traderId:id,metric:'level'}); return false;
    }
    const needLevel = Math.max(...tiers.map(t => t.requiredPlayerLevel));
    const needRep = Math.max(...tiers.map(t => t.requiredReputation));
    const rep = row.standing?.value;
    check('PMC level ' + needLevel, state.level >= needLevel ? 'met' : 'unmet','Current level ' + (state.level ?? 'unknown'));
    check(row.name + ' standing ' + needRep.toFixed(2),rep == null ? 'unknown' : rep >= needRep ? 'met' : 'unmet',
      rep == null ? 'Current standing unknown' : 'Recorded ' + rep.toFixed(2));
    if (state.level < needLevel) step('Reach PMC level ' + needLevel,row.name + ' LL' + rank,{traderId:id,metric:'level'});
    if (rep == null || rep < needRep) standingSteps(id,row.name,rep,needRep,row.name + ' LL' + rank);
    else if (row.accessible && state.level >= needLevel) step('Verify your recorded loyalty level',row.name + ' meets the listed thresholds.',{traderId:id,metric:'level'});
    return false;
  }
  function poolOptions(reason, q) {
    if (reason.anyOfTasks?.length) {
      for (const option of reason.anyOfTasks) {
        const member = catalog.quests.get(option.id), status = questResult(option.id)?.status;
        if (!member || ['failed','unavailable'].includes(status)) continue;
        step(member.name,'Complete either prerequisite for ' + q.name,{questId:option.id});
        if (['active','available'].includes(status)) focus(option.id);
      }
      return;
    }
    const ids = reason.qualifyingGroups ? reason.qualifyingGroups.filter(g => !g.complete).flatMap(g => g.questIds) : reason.qualifyingQuestIds;
    for (const id of new Set(ids || [])) {
      const member = catalog.quests.get(id);
      if (!member || !['available','active'].includes(questResult(id)?.status)) continue;
      step('Group option · ' + member.name,'For ' + q.name + ' · ' + reason.label,{questId:id});
      focus(id);
    }
    step('Review qualifying quest groups',reason.label + ' · ' + reason.completedCount + ' / ' + reason.requiredCount + ' credits',{questId:q.id});
  }
  function walk(id, desired, parent) {
    const q = catalog.quests.get(id), res = questResult(id), status = res?.status;
    if (!q || !res) { unknown = true; check('Referenced quest is unlisted','unknown',parent); return false; }
    if (desired.includes(status)) {
      // An already recorded prerequisite retains its historical reward. A
      // request to open the event quest itself still needs an active event.
      return !(goal.kind === 'quest' && goal.id === id && blockedEvent(q));
    }
    const key = id + '|' + desired.join(',');
    if (exploring.has(key)) { unknown = true; check('Circular prerequisite needs verification','unknown',q.name,q.id); return false; }
    if (seen.has(key)) return false;
    seen.add(key);
    if (blockedEvent(q)) return false;
    if (status === 'unavailable') {
      impossible = true;
      for (const reason of res.reasons.filter(r => r.permanent && r.state === 'unmet')) {
        check(reason.label,'unmet',q.name,reason.questId || q.id);
        barriers.push({label:reason.label,detail:q.name,questId:reason.questId || q.id});
      }
      return false;
    }
    if (status === 'failed' || status === 'completed') {
      impossible = true; check('Recorded ' + status,'unmet',q.name,q.id);
      barriers.push({label:'Verify the recorded outcome',detail:q.name + ' requires a different state for ' + parent + '.',questId:id}); return false;
    }
    const expected = desired.includes('available') ? 'unlock' : desired.includes('active') ? 'accept' : desired.includes('completed') ? 'complete' : 'fail';
    if (expected === 'fail') {
      check('Requires a failed quest outcome','unmet',q.name,q.id);
      step('Review the required branch outcome',parent + ' requires ' + q.name + ' to be failed.',{questId:id});
      return false;
    }
    if (status === 'available' || status === 'active') {
      const label = expected === 'accept' ? 'Accept ' : status === 'active' ? 'Complete ' : 'Accept and complete ';
      step(label + q.name,'For ' + parent,{questId:id});
      if (expected === 'complete') focus(id);
      return false;
    }
    exploring.add(key);
    for (const reason of res.reasons || []) {
      if (reason.state === 'met') {
        check(reason.label,'met',q.name,q.id);
        continue;
      }
      const wait = reason.nextCheckAt ? ' · Recheck ' + new Date(reason.nextCheckAt).toLocaleString() : '';
      check(reason.label,reason.state,q.name + (reason.evidenceLabel ? ' · ' + reason.evidenceLabel : '') + wait,q.id);
      if (reason.state === 'unknown') unknown = true;
      if (reason.storyPath) {
        const action = {label:reason.evidenceLabel,detail:q.name,questId:reason.questId};
        if (reason.storyPath === 'conflict') step(action.label,action.detail,{questId:action.questId});
        else { impossible = true; barriers.push(action); }
        continue;
      }
      if (reason.excludedQuest && reason.state === 'unmet') {
        impossible = true; barriers.push({label:reason.label,detail:q.name,questId:q.id}); continue;
      }
      if (reason.traderId) {
        if (reason.accessRequirement) trader(reason.traderId,1,q.name);
        else if (reason.traderMetric === 'level' && ['>=','>'].includes(reason.comparison) && Number.isInteger(reason.threshold)) {
          trader(reason.traderId,reason.threshold + Number(reason.comparison === '>'),q.name);
        } else if (reason.traderMetric === 'reputation' && reason.comparison === '>=' && Number.isFinite(reason.threshold)) {
          const row = ctx.traderProgress?.get(reason.traderId);
          if (row) standingSteps(row.id,row.name,row.standing?.value,reason.threshold,q.name);
          else step(reason.label,q.name,{traderId:reason.traderId,metric:reason.traderMetric});
        } else step(reason.label,q.name,{traderId:reason.traderId,metric:reason.traderMetric});
      } else if (reason.objectiveId && reason.questId) objectiveStep(reason.questId,reason.objectiveId,reason.label,q.name);
      else if (reason.qualifyingQuestIds) poolOptions(reason,q);
      else if (reason.questId && !reason.excludedQuest && reason.allowedStatuses?.length && reason.unknownKind !== 'source') {
        walk(reason.questId,reason.allowedStatuses.map(s => statusName[s]).filter(Boolean),q.name);
      } else step(reason.label + wait,q.name,{questId:id});
    }
    if (['USEC','BEAR'].includes(q.faction) && state.faction && q.faction !== state.faction) {
      impossible = true; barriers.push({label:q.faction + ' operatives only',detail:q.name,questId:q.id});
    }
    exploring.delete(key);
    return false;
  }
  let ready = false;
  if (goal.kind === 'quest') {
    const q = catalog.quests.get(goal.id);
    result.title = q?.name || 'Quest outside the current catalogue';
    ready = walk(goal.id,readyStates,'this quest');
    if (!q) { result.targetKnown = false; impossible = true; }
  } else if (goal.kind === 'trader') {
    const row = ctx.traderProgress?.get(goal.id);
    result.title = (row?.name || 'Unlisted trader') + (goal.level === 1 ? ' access' : ' LL' + goal.level);
    if (!row || !data.traderLoyalty?.[goal.id]?.levels?.some(level => level.level === goal.level)) {
      result.targetKnown = false; impossible = true;
      check('This trader tier is absent from the current catalogue.','unknown');
    }
    else ready = trader(goal.id,goal.level,result.title);
  } else {
    const entry = catalog.purchases.get(goal.id);
    const item = entry?.item || data.items?.find(i => i.id === goal.id);
    const pair = entry?.offers.find(p => unlockLink(p.goal) === unlockLink(goal));
    result.title = item?.name || 'Item outside the current catalogue';
    if (!pair) {
      result.targetKnown = false; impossible = true; check('This specific offer is absent from the current trader catalogue.','unknown');
    } else {
      result.offer = pair.offer;
      const otherPaths = entry.offers.filter(p => p !== pair).map(p => p.offer);
      const tierOffers = (item.buyOffers || []).filter(o => o.traderId && Number.isInteger(o.level) && !o.taskUnlock && !o.unlockUnverified && !cashShopReward(item.id,o,data.source?.mode));
      result.alternatives = [...otherPaths,...tierOffers]
        .map(o => ({vendor:o.vendor,level:o.level,notice:retiredUnlockNotice(o.taskUnlock,data.source?.mode,data.source?.season?.id),questName:o.taskUnlock && (catalog.quests.get(o.taskUnlock)?.name || 'Unlisted quest'),action:offerQuestRule(o).action,
          goal:o.taskUnlock ? normalizeUnlockGoal({kind:'purchase',id:item.id,traderId:o.traderId,level:o.level,questId:o.taskUnlock})
            : normalizeUnlockGoal({kind:'trader',id:o.traderId,level:o.level})}));
      const prior = catalog.quests.get(goal.questId) || [...catalog.quests.values()].find(q => q.providerId === goal.questId);
      const rule = offerQuestRule(pair.offer);
      let questMet = false;
      const name = prior?.name || 'the published unlock quest';
      const retired = retiredUnlockNotice(goal.questId,data.source?.mode,data.source?.season?.id);
      if (retired) {
        unknown = true;
        check(retired,'unknown',pair.offer.vendor);
        step('Verify the current offer with ' + pair.offer.vendor,retired);
      } else if (rule.states.length) {
        questMet = walk(prior?.id || goal.questId,rule.states,pair.offer.vendor + ' purchase');
        check(rule.action + ' ' + name,questMet ? 'met' : 'unmet',pair.offer.vendor,prior?.id);
      } else {
        unknown = true;
        check('Quest reward stage unlisted','unknown',name,prior?.id);
        step('Verify the offer with ' + pair.offer.vendor,'The source links ' + name + ' to this purchase without identifying the required quest state.',{questId:prior?.id});
      }
      const accountReward = cashShopReward(item.id,pair.offer,data.source?.mode);
      const accountMet = !accountReward || Boolean(ctx.shopRewards?.has(accountReward.id));
      if (accountReward) {
        check(accountReward.label,accountMet ? 'met' : 'unmet','Account shop reward');
        if (!accountMet) step(accountReward.label,'Record this in-game reward under Account shop rewards in Stonks.');
      }
      ready = trader(goal.traderId,goal.level,result.title) && questMet && accountMet;
      if (!retired) result.notices.push('These are the published permanent requirements for this offer. Check stock, purchase limits and funds in game.');
      if (data.source?.season?.id === KORD_SEASON_ID && now >= KORD_FINALE_START && now < KORD_FINALE_END) {
        result.notices.push('The Kord Breach finale temporarily opens shops until December 7 at 12:00 UTC.');
      }
    }
  }
  const season = data.source?.season;
  if (data.source?.mode === 'seasonal' && Number.isFinite(season?.end)) {
    const end = new Date(season.end).toLocaleString('en-GB',{timeZone:'UTC',dateStyle:'medium',timeStyle:'short'});
    result.notices.push((season.name || 'This season') + (now >= season.end ? ' ended ' : ' is scheduled to end ') + end + ' UTC.');
  }
  result.requirements = [...checks.values()];
  function priority(row) {
    const status = questResult(row.questId)?.status;
    if (status === 'active') return 0;
    if (status === 'available' || row.objectiveId) return 1;
    return row.traderId ? 3 : 2;
  }
  result.steps = impossible ? barriers : [...steps.values()].sort((a,b) => priority(a)-priority(b));
  result.status = impossible ? 'unavailable' : ready ? 'ready' : unknown ? 'needs-confirmation' : 'in-progress';
  if (impossible || ready || ctx.readOnly) sweepTargets.clear();
  return result;
}
