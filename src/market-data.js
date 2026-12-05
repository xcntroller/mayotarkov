import { retiredQuestIds } from './quest-retirements.js';

export function retiredUnlockNotice(questId, mode, seasonId) {
  return questId && retiredQuestIds(mode,seasonId).has(questId) ? 'Current unlock unverified. The source lists a retired quest.' : '';
}

const positive = value => Number.isFinite(value) && value > 0;
const amount = value => positive(value) ? value : null;
const quantity = value => Number.isInteger(value) && value >= 0 ? value : null;

export function marketRules(raw = {}) {
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : null,
    minPlayerLevel: quantity(raw.minPlayerLevel),
    foundInRaidRequired: typeof raw.foundInRaidRequired === 'boolean' ? raw.foundInRaidRequired : null,
    sellOfferFeeRate: Number.isFinite(raw.sellOfferFeeRate) && raw.sellOfferFeeRate >= 0 ? raw.sellOfferFeeRate : null,
    sellRequirementFeeRate: Number.isFinite(raw.sellRequirementFeeRate) && raw.sellRequirementFeeRate >= 0 ? raw.sellRequirementFeeRate : null,
  };
}

const rewardPhases = [['start','startRewards'],['finish','finishRewards'],['failure','failureOutcome']];

// A buy quote names the quest but doesn't say whether to accept, complete or
// fail it. Join only to the same mode's exact item, trader and loyalty tier.
export function offerRewardStages(task,itemId,traderId,level) {
  if (!task || !itemId || !traderId || !Number.isInteger(level)) return [];
  return rewardPhases.filter(([,field]) => Array.isArray(task[field]?.offerUnlock) && task[field].offerUnlock.some(row =>
    row?.item === itemId && row.trader === traderId && row.level === level)).map(([stage]) => stage);
}

export function offerQuestRule(offer) {
  const stages = new Set(Array.isArray(offer.unlockStages) ? offer.unlockStages : []);
  const states = [];
  if (stages.has('start')) states.push('active');
  if (stages.has('start') || stages.has('finish')) states.push('completed');
  if (stages.has('failure')) states.push('failed');
  const positive = stages.has('start') ? 'Accept' : stages.has('finish') ? 'Complete' : '';
  const action = stages.has('failure') ? positive ? positive + ' or fail' : 'Fail' : positive;
  return {states,action};
}

const offerKey = (itemId, traderId, level) => [itemId, traderId, level].join('/');

// A quest reward names an item/trader/tier, but carries no ID for the shop
// assortment. It can describe a barter or a different configured item.
export function cashRewardIndex(tasks, barters, mode, seasonId) {
  const rewards = new Map();
  for (const [id, task] of Object.entries(tasks || {})) {
    for (const [stage, field] of rewardPhases) {
      for (const reward of Array.isArray(task[field]?.offerUnlock) ? task[field].offerUnlock : []) {
        if (!reward?.item || !reward.trader || !Number.isInteger(reward.level)) continue;
        const key = offerKey(reward.item,reward.trader,reward.level);
        if (!rewards.has(key)) rewards.set(key,[]);
        rewards.get(key).push({id, stage, standard:reward.count === 1 && Array.isArray(reward.contains)
          && !reward.contains.length && Array.isArray(reward.attributes) && !reward.attributes.length});
      }
    }
  }
  const barterKeys = Array.isArray(barters)
    ? new Set(barters.map(b => offerKey(b.offeredItem?.item,b.trader,b.minTraderLevel))) : null;
  return {rewards,barterKeys,mode,seasonId};
}

export function purchasePaths(offer) {
  return offer.taskUnlock ? [offer, ...(offer.unlockAlternatives || []).map(path => ({...offer,...path}))] : [];
}

function purchaseRule(offer, itemId, siblings, tasks, index) {
  const primary = offer.taskUnlock;
  const key = offerKey(itemId,offer.trader,offer.minTraderLevel);
  const candidates = index?.rewards.get(key) || [];
  const paths = new Map();
  const distinct = index?.barterKeys && !index.barterKeys.has(key)
    && siblings.filter(o => o.trader === offer.trader && o.minTraderLevel === offer.minTraderLevel).length === 1;
  if (primary) {
    const stages = offerRewardStages(tasks?.[primary],itemId,offer.trader,offer.minTraderLevel);
    // When another assortment has this same identity, different reward phases
    // cannot be assigned to this particular cash quote with confidence.
    paths.set(primary,index && !distinct && stages.length > 1 ? [] : stages);
  }
  if (distinct) {
    for (const {id,stage,standard} of candidates) {
      if (!standard || id === primary) continue;
      if (!paths.has(id)) paths.set(id,[]);
      if (!paths.get(id).includes(stage)) paths.get(id).push(stage);
    }
  }
  // With competing configurations/prices or barter offers, a reward alone
  // cannot identify which purchase it unlocks. Never promote that quote.
  if (!paths.size) return candidates.length || !Object.hasOwn(offer,'taskUnlock') ? {unlockUnverified:true} : {};
  const ranked = [...paths].sort(([a],[b]) => Number(Boolean(retiredUnlockNotice(a,index?.mode,index?.seasonId)))
    - Number(Boolean(retiredUnlockNotice(b,index?.mode,index?.seasonId))));
  const alternatives = ranked.map(([taskUnlock,unlockStages]) => {
    // PvE's Prapor LL3 cash listing explicitly names Part 3. Tracker assigns
    // Part 2 the magazine reward while the task feed assigns it PS ammunition.
    // Recheck this narrow discrepancy if the offer's explicit quest changes.
    const disputed = index?.mode === 'pve' && itemId === '5656d7c34bdc2d9d198b4587'
      && offer.trader === '54cb50c76803fa8b248b4571' && offer.minTraderLevel === 3
      && primary === '59c50c8886f7745fed3193bf' && taskUnlock === '59c50a9e86f7745fef66f4ff';
    return disputed ? {taskUnlock,unlockStages:[],verificationSource:'https://tarkovtracker.org/api/tarkov/tasks-rewards?gameMode=pve'}
      : {taskUnlock,unlockStages};
  });
  return {...alternatives[0], ...(alternatives.length > 1 && {unlockAlternatives:alternatives.slice(1)})};
}

function cashOffers(raw, traderNames, buying, itemId, tasks, index) {
  return (raw || []).filter(offer => offer.trader && positive(offer.priceRUB)).map(offer => ({
    traderId: offer.trader, vendor: traderNames[offer.trader] || 'Trader', price: offer.priceRUB,
    nativePrice: amount(offer.price), currency: offer.currency || null, level: buying ? quantity(offer.minTraderLevel) : 0,
    ...(buying ? {buyLimit: quantity(offer.buyLimit), restockAmount: quantity(offer.restockAmount)} : {}),
    ...(buying ? purchaseRule(offer,itemId,raw,tasks,index) : offer.taskUnlock ? {taskUnlock:offer.taskUnlock} : {}),
  })).sort((a,b) => buying ? a.price - b.price : b.price - a.price);
}

export function itemMarket(raw, traderNames, rules, tasks, index) {
  const blocked = raw.types?.includes('noFlea');
  const fleaEligible = blocked || rules.enabled === false ? false : Array.isArray(raw.types) && rules.enabled === true ? true : null;
  const minFleaLevel = Number.isInteger(rules.minPlayerLevel) && quantity(raw.minLevelForFlea) !== null
    ? Math.max(rules.minPlayerLevel, raw.minLevelForFlea) : null;
  const price = fleaEligible ? amount(raw.lastLowPrice) : null;
  const buyOffers = cashOffers(raw.buyFromTrader, traderNames, true, raw.id, tasks, index);
  if (price) {
    buyOffers.push({ vendor: 'Flea market', traderId: null, price, nativePrice: price, currency: 'RUB', level: minFleaLevel });
    buyOffers.sort((a,b) => a.price - b.price);
  }
  const props = raw.properties || {};
  const conditionSensitive = !!raw.types?.some(type => type === 'gun' || type === 'preset')
    || positive(raw.maxDurability) || positive(props.maxDurability) || positive(props.durability)
    || props.uses > 1 || props.units > 1 || props.hitpoints > 1
    || ['body-armor-repair-kit','weapon-repair-kit'].includes(raw.normalizedName);
  return { stackMaxSize:Number.isSafeInteger(raw.stackMaxSize) && raw.stackMaxSize > 0 ? raw.stackMaxSize : null,
    ...(props.propertiesType === 'ItemPropertiesKey' && Number.isSafeInteger(props.uses) && props.uses > 0 && {maxKeyUses:props.uses}),
    price, averagePrice: fleaEligible ? amount(raw.avg24hPrice) : null,
    low24hPrice: fleaEligible ? amount(raw.low24hPrice) : null, high24hPrice: fleaEligible ? amount(raw.high24hPrice) : null,
    lastOfferCount: fleaEligible ? quantity(raw.lastOfferCount) : null, fleaEligible, minFleaLevel, conditionSensitive,
    change: fleaEligible && Number.isFinite(raw.changeLast48hPercent) ? raw.changeLast48hPercent : null,
    updatedAt: Number.isFinite(Date.parse(raw.lastScan)) ? raw.lastScan : null,
    buyOffers, sellOffers: cashOffers(raw.sellToTrader, traderNames, false) };
}
