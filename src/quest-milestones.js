import { choiceSiblings, choiceOutcome, opposingFactionQuestIds } from './quest-outcomes.js';
import { roundStanding, traderStanding } from './editions.js';
import { confirmedTourContact, directStoryGrant } from './quest-gates.js';
import { MODES, providerMode } from './modes.js';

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

export function countedMilestone(quest, req, { byId, recorded, confirmed = new Set() }, compare, operator) {
  const pool = req.taskPool;
  if (req.knownCreditIds?.length) {
    const qualifyingQuestIds = req.knownCreditIds.filter(id => byId.has(id));
    const completed = qualifyingQuestIds.filter(id => recorded.get(id) === 'complete').length;
    const keyFor = n => 'll-credits:' + pool.traderId + ':' + pool.loyaltyLevel + ':' + n;
    // Older profiles could attest that this exact task was offered. Keep that
    // evidence local to the task it named; it did not identify specific hand-ins.
    const formerKey = [quest.id,req.type,req.id,req.variableId,req.compare,req.value].join(':');
    const formerOffer = confirmed.has(formerKey);
    const sharedCount = [2,1].find(n => confirmed.has(keyFor(n))) || 0;
    const confirmedCount = Math.max(sharedCount, formerOffer ? req.value : 0);
    const completedCount = Math.max(completed, confirmedCount);
    const met = completedCount >= req.value;
    return { label:'Complete ' + req.value + ' ' + quest.trader + ' LL' + pool.loyaltyLevel + (req.value === 1 ? ' quest' : ' quests'),
      state: met ? 'met' : 'unmet', requiredCount:req.value, completedCount, qualifyingQuestIds, source:req.source,
      evidenceLabel: completed >= req.value ? 'Recorded in your quest journal.'
        : 'Known qualifying tasks count automatically. You can confirm this total from your in-game journal.',
      ...(completed < req.value && confirmedCount <= req.value ? {key:formerOffer ? formerKey : keyFor(req.value)} : {}) };
  }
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
const startSource = 'https://tarkov.aquapado.com/guide/en/start/';
const lightkeeperSource = 'https://steamcommunity.com/games/3932890/announcements/detail/712285688032135503';
const traders = {
  Therapist: { id:'54cb57776803fa99248b456e', starter:true },
  Ragman: { id:'5ac3b934156ae10c4430e83c', starter:true },
  Fence: { id:'579dc571d53a0658a154fbec', starter:true, accessAtZero:true },
  Skier: {
    id:'58330581ace78e27b8b10cee', action:'Report the Interchange reconnaissance to Ragman',
    steps:[['68cc123af7f4373ce2365213']], contacts:['68c2c0907a45d1fc06b150a2','68c427c12529fc8fe8d2ded6','6895c4a6b9a96237b73e15a1'],
  },
  Mechanic: {
    id:'5a7c2eca46aef81a7ca2145d', action:'Extract from Customs or visit it three times, and hand five found-in-raid building supplies to Skier',
    steps:[['69bd7ff06c31a244742b1775','69bd80ade532cba53e0ae707'],['6895c4a6b9a96237b73e15a1']],
    contacts:['68c41dde2ddd4581cfc7531c','6895d2d18f186d19d54d102c','6895daa6f935f3dbe1de0a9d'],
  },
  Prapor: {
    id:'54cb50c76803fa8b248b4571', action:'Extract from Factory or visit it three times, and hand two found-in-raid weapons to Mechanic',
    steps:[['69bd8255791d79ab057be056','69bd8290da9b3f505b1baac9'],['6895daa6f935f3dbe1de0a9d']],
    contacts:['6896020e3af3adc94b263d60'],
  },
  Peacekeeper: { id:'5935c25fb3acc3127c3d8cd9', steps:[['68c42742aba9a345346af424'],['69bd84d0e08ef0a8d3a85950','69bd84e421fa07eadaa652b5']], action:'Eliminate three targets on Woods and either extract or visit Woods three times' },
  Jaeger: { id:'5c0647fdd443bc2504c2d371', task:'5d2495a886f77425cd51e403' },
  Ref: { id:'6617beeaa9cfa777ca915b7c', tasks:{ regular:'66058cb22cee99303f1ba067', pve:'6834145ebc1f443d7603c8a7' } },
  Lightkeeper: { id:'638f541a29ffd1183d187f57', task:'625d700cc48e6c62a440fab5' },
};
const byTraderId = new Map(Object.entries(traders).map(([name, entry]) => [entry.id, { ...entry, name }]));
const compiledCatalogs = new WeakMap();
const supportedStory = data => ['regular','pve'].includes(data.source?.mode) || data.storySeasonVerified === true;
const grantStages = ['start','finish','failure'];

export function traderUnlockRewards(quest, data) {
  const mode = data.source?.mode;
  const source = Object.hasOwn(MODES, mode) ? 'https://json.tarkov.dev/' + providerMode(mode) + '/tasks' : quest.url;
  const native = quest.traderUnlockRewards;
  const grants = (Array.isArray(native) ? native : []).filter(r => typeof r.traderId === 'string' && r.traderId && grantStages.includes(r.stage))
    .map(r => ({ ...r, source: r.source || source }));
  // Older caches predate traderUnlockRewards. An explicitly empty current reward
  // list supersedes this fallback. Ref's unlock quest has different IDs per mode.
  if (!Array.isArray(native) && supportedStory(data)) {
    for (const entry of [traders.Jaeger,traders.Ref]) {
      if ((entry.tasks?.[mode] || entry.task) === quest.id) grants.push({ traderId:entry.id, stage:'finish', source });
    }
  }
  if (quest.id === traders.Lightkeeper.task && supportedStory(data)
    && !grants.some(r => r.traderId === traders.Lightkeeper.id && r.stage === 'finish')) {
    grants.push({ traderId:traders.Lightkeeper.id, stage:'finish', source:lightkeeperSource });
  }
  return grants;
}

function catalogFor(data) {
  if (compiledCatalogs.has(data)) return compiledCatalogs.get(data);
  const roster = new Map();
  const byId = new Map();
  const rewards = new Map();
  const standingRewards = new Map(Object.entries(data.retiredQuestHistory || {})
    .map(([id, entry]) => [id, entry.traderStandingRewards || []]));
  const routes = new Map();
  const names = new Map();
  function include(id, name) {
    if (!id) return;
    const existing = roster.get(id);
    if (existing && (!name || existing.name !== id)) return;
    const trader = byTraderId.get(id) || { id, name:name || id };
    roster.set(id, trader);
    if (name || trader.name !== id) names.set(trader.name, id);
  }
  for (const id of new Set([...Object.keys(data.traderLevelFloors || {}), ...Object.keys(data.traderLoyalty || {})])) {
    if (byTraderId.has(id)) include(id);
  }
  for (const quest of data.quests) {
    // A documented standing reward is earned by this journal entry even after
    // an event closes. It is separate from continuing access to its quest giver.
    standingRewards.set(quest.id, quest.traderStandingRewards || []);
    // An event invitation can come from a trader this character has never unlocked.
    // Preserve the event journal without treating it as permanent access evidence.
    if (quest.kind === 'event') continue;
    byId.set(quest.id, quest);
    if (quest.kind !== 'story') {
      if (Object.hasOwn(traders, quest.trader)) include(traders[quest.trader].id);
      for (const gate of quest.gates?.traders || []) {
        if (gate.type === 'level' || gate.type === 'reputation') include(gate.traderId, gate.trader);
      }
    }
    const grants = traderUnlockRewards(quest, data);
    if (!grants.length) continue;
    rewards.set(quest.id, grants);
    for (const grant of grants) {
      include(grant.traderId, grant.trader);
      if (!routes.has(grant.traderId)) routes.set(grant.traderId, []);
      routes.get(grant.traderId).push({ quest, ...grant });
    }
  }
  const catalog = { byId, roster, routes, rewards, standingRewards, names };
  compiledCatalogs.set(data, catalog);
  return catalog;
}

// A unique finish grant can be a named Kappa prerequisite. Alternative or
// failure-stage grants don't imply that a specific quest has to be completed.
export function traderUnlockQuest(trader, data) {
  const { names, routes } = catalogFor(data);
  const paths = routes.get(names.get(trader) || trader);
  return paths?.length === 1 && paths[0].stage === 'finish' ? paths[0].quest.id : null;
}

function questGiverId(quest, catalog) {
  return quest.traderId || traders[quest.trader]?.id || catalog.names.get(quest.trader);
}

export function questGiverAccess(quest, data, progress) {
  const catalog = catalogFor(data);
  const id = questGiverId(quest, catalog);
  const row = progress.get(id);
  if (!row) return null;
  const direct = directStoryGrant(quest) || catalog.rewards.get(quest.id)?.some(reward => reward.traderId === id);
  return { row, direct:Boolean(direct) };
}

const rewardEarned = (stage, state, accepted = false) => stage === 'finish' ? state === 'complete'
  : stage === 'failure' ? state === 'failed' : accepted || state === 'active' || state === 'complete';
const stageAction = { finish:'Complete', start:'Accept', failure:'Fail' };

function automaticProgress(trader, routes, contact, context) {
  const { data, confirmed, recorded, chapter, checked } = context;
  const { name, id } = trader;
  if (trader.starter && supportedStory(data)) return { level:1, evidenceLabel:'Accessible at the start of the campaign', source:startSource };
  const earned = routes.find(path => rewardEarned(path.stage, recorded.get(path.quest.id),context.active.has(path.quest.id)));
  if (earned) return { level:1, evidenceLabel:earned.quest.name + ' · ' + recordedLabel[recorded.get(earned.quest.id)], questId:earned.quest.id, source:earned.source };
  if (trader.steps && chapter?.kind === 'story' && supportedStory(data)) {
    const conversation = trader.contacts?.find(id => checked.has(id));
    if (conversation) {
      return { level:1, evidenceLabel:'Tour · ' + checked.get(conversation).description, questId:tour, objectiveId:conversation, source:startSource };
    }
    const matched = trader.steps.map(group => group.find(id => checked.has(id)));
    if (matched.every(Boolean)) {
      const first = matched[0];
      return { level:1, evidenceLabel:'Tour · ' + (matched.length > 1 ? trader.action : checked.get(first).description), questId:tour, objectiveId:first, source:startSource };
    }
    if (recorded.get(tour) === 'complete') return { level:1, evidenceLabel:'Tour completed', questId:tour, source:startSource };
  }
  if (supportedStory(data) && confirmedTourContact(name, confirmed)) {
    return { level:1, evidenceLabel:'Confirmed conversation with ' + name + ' during Tour', source:startSource, ...(chapter ? { questId:tour } : {}) };
  }
  if (contact) return { level:1, evidenceLabel:contact.name + ' · ' + recordedLabel[recorded.get(contact.id)], questId:contact.id, source:contact.wikiUrl || contact.url };
  if (context.retiredContacts.has(id)) return { level:1, evidenceLabel:'Previously recorded side quest from ' + name };
  if (confirmed.has('trader-access:' + id)) return { level:1, evidenceLabel:'Trader access previously confirmed on this character' };
  const route = routes[0];
  if (route) {
    const active = recorded.get(route.quest.id) === 'active' && route.stage === 'finish';
    return { level:0, evidenceLabel:active ? route.quest.name + ' is still active' : stageAction[route.stage] + ' ' + route.quest.name + ' to unlock ' + name,
      source:route.source, questId:route.quest.id };
  }
  if (trader.steps && chapter?.kind === 'story' && supportedStory(data)) {
    const next = trader.steps.find(group => !group.some(id => checked.has(id)))?.[0];
    return { level:0, evidenceLabel:'Tour · ' + trader.action, source:startSource, questId:tour, objectiveId:next };
  }
  return { level:0, evidenceLabel:'No permanent access recorded for this character' };
}

const recordedLabel = { active:'active', complete:'completed', failed:'failed' };

export function recordedQuestStates(profile, quests) {
  const states = new Map();
  const opposing = opposingFactionQuestIds(quests,profile.faction);
  for (const [ids, value] of [[profile.activeQuests,'active'],[profile.failedQuests,'failed'],[profile.completedQuests,'complete']]) {
    for (const id of ids || []) if (!opposing?.has(id)) states.set(id, value);
  }
  for (const winner of profile.completedQuests || []) {
    if (!states.has(winner)) continue;
    for (const sibling of choiceSiblings(quests,winner)) {
      if (choiceOutcome(profile,quests,sibling.id)?.winner) states.set(sibling.id,'failed');
    }
  }
  return states;
}

export function questStandingTotals(data, profile, recorded = recordedQuestStates(profile,data.quests)) {
  const totals = new Map();
  const active = new Set(profile.activeQuests);
  const catalog = catalogFor(data);
  for (const [id, state] of recorded) {
    for (const reward of catalog.standingRewards.get(id) || []) {
      if (!reward.traderId || !Number.isFinite(reward.value) || !grantStages.includes(reward.stage) || !rewardEarned(reward.stage,state,active.has(id))) continue;
      totals.set(reward.traderId, roundStanding((totals.get(reward.traderId) || 0) + reward.value));
    }
  }
  return totals;
}

// Published ranks are consecutive. Absent threshold fields cannot justify a
// promotion. Patch 1.1.0 removed trader sales volume in all three game modes.
function eligibleRank(levels, pmc, standing) {
  let rank = 1;
  for (const tier of levels) {
    if (tier.level <= 1) continue;
    if (tier.level !== rank + 1 || !Number.isFinite(tier.requiredPlayerLevel) || pmc < tier.requiredPlayerLevel
      || !Number.isFinite(tier.requiredReputation) || standing === null || standing < tier.requiredReputation
      || tier.requiredCommerce !== 0) break;
    rank = tier.level;
  }
  return rank;
}

export function traderProgress(data, profile = {}) {
  const catalog = catalogFor(data);
  const recorded = recordedQuestStates(profile,data.quests);
  const standings = questStandingTotals(data,profile,recorded);
  const contacts = new Map();
  const opposing = opposingFactionQuestIds(data.quests,profile.faction);
  const active = new Set((profile.activeQuests || []).filter(id => recorded.has(id)));
  const retiredContacts = new Set();
  for (const [id, state] of recorded) {
    if (state === 'failed' && !active.has(id)) continue;
    const quest = catalog.byId.get(id);
    if (!quest) {
      const giver = data.retiredQuestHistory?.[id]?.traderId;
      if (giver) retiredContacts.add(giver);
      continue;
    }
    if (quest.kind === 'story' || directStoryGrant(quest)) continue;
    const giver = questGiverId(quest, catalog);
    // Taking an exceptional quest that unlocks its own giver can't award its finish reward early.
    if (!catalog.rewards.get(id)?.some(r => r.traderId === giver)) contacts.set(giver, quest);
  }
  const chapter = catalog.byId.get(tour);
  const savedSteps = new Set(profile.completedObjectives?.[tour] || []);
  const checked = new Map((chapter?.objectives || []).filter(step => savedSteps.has(step.id)).map(step => [step.id, step]));
  const context = { data, recorded, active, chapter, checked, retiredContacts, confirmed:new Set(profile.confirmedGates || []) };
  const result = new Map();
  for (const [id, trader] of catalog.roster) {
    const routes = (catalog.routes.get(id) || []).filter(route => !opposing?.has(route.quest.id));
    const automatic = automaticProgress(trader, routes, contacts.get(id), context);
    const value = profile.traderLevels?.[id];
    const manualLevel = Number.isInteger(value) && value >= 0 && value <= 4 ? value : null;
    const standing = traderStanding(profile,id,data.source?.mode,standings.get(id) || 0,data);
    const tiers = [...(data.traderLoyalty?.[id]?.levels || [])].sort((a,b) => a.level - b.level);
    const qualifiedRank = eligibleRank(tiers,Number.isInteger(profile.level) ? profile.level : 1,standing.value);
    const automaticLevel = automatic.level ? qualifiedRank : 0;
    const previousQualification = profile.traderLoyaltyAtCalibration?.[id] ?? qualifiedRank;
    let level = manualLevel ?? automaticLevel;
    if (manualLevel > 0 && qualifiedRank > previousQualification) level = Math.max(manualLevel,qualifiedRank);
    const accessAtZero = trader.accessAtZero === true;
    const accessible = level > 0 || (accessAtZero && (manualLevel !== null || automatic.level > 0));
    let effective = automatic;
    if (manualLevel !== null && manualLevel === level) {
      effective = { evidenceLabel:level === 0 && !accessible
        ? 'Recorded as locked on this character' : 'Recorded ' + trader.name + ' loyalty level ' + level };
    } else if (level > 1) {
      effective = {
        evidenceLabel:'PMC level ' + (profile.level || 1) + ' and ' + standing.value.toFixed(2) + ' standing qualify for LL' + level,
        source:data.traderLoyaltySource?.url || 'https://json.tarkov.dev/' + providerMode(data.source.mode) + '/traders',
      };
    }
    result.set(id, { id, name:trader.name, manualLevel, ...effective, level, accessible, accessAtZero,
      standing, qualifiedRank, nextTier:tiers.find(t => t.level === level + 1 && t.level > 1),
      automaticLevel, automaticEvidenceLabel:automatic.evidenceLabel, automaticSource:automatic.source,
      automaticQuestId:automatic.questId, automaticObjectiveId:automatic.objectiveId });
  }
  return result;
}

// Calibrate against the merged journal so an open character form cannot count
// another tab's recently recorded completion a second time.
export function calibrateTraderMeasurements(data, profile, {standingIds, rankIds}) {
  if (!standingIds.length && !rankIds.length) return profile;
  const standings = {...profile.traderStandingAtQuestDelta};
  const totals = standingIds.length ? questStandingTotals(data,profile) : null;
  for (const id of standingIds) {
    if (Number.isFinite(profile.traderStanding?.[id])) standings[id] = totals.get(id) || 0;
    else delete standings[id];
  }
  const calibrated = {...profile,traderStandingAtQuestDelta:standings};
  if (!rankIds.length) return calibrated;
  const ranks = {...profile.traderLoyaltyAtCalibration};
  const progress = traderProgress(data,calibrated);
  for (const id of rankIds) {
    if (Number.isInteger(profile.traderLevels?.[id])) ranks[id] = progress.get(id)?.qualifiedRank ?? 1;
    else delete ranks[id];
  }
  return {...calibrated,traderLoyaltyAtCalibration:ranks};
}

// Older profiles contain absolute in-game readings without the accompanying
// journal baseline. Capture their existing progress before the next mutation.
export function initializeTraderCalibrations(data, profile) {
  const rankIds = Object.keys(profile.traderLevels || {}).filter(id => !Number.isInteger(profile.traderLoyaltyAtCalibration?.[id]));
  const standingIds = Object.keys(profile.traderStanding || {}).filter(id => !Number.isFinite(profile.traderStandingAtQuestDelta?.[id]));
  return calibrateTraderMeasurements(data,profile,{standingIds,rankIds});
}
