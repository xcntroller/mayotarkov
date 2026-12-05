import { retiredQuestIds } from './quest-retirements.js';

export function retiredUnlockNotice(questId, mode) {
  return questId && retiredQuestIds(mode).has(questId) ? 'Current unlock unverified. The source lists a retired quest.' : '';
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

function cashOffers(raw, traderNames, buying, itemId, tasks) {
  return (raw || []).filter(offer => offer.trader && positive(offer.priceRUB)).map(offer => ({
    traderId: offer.trader, vendor: traderNames[offer.trader] || 'Trader', price: offer.priceRUB,
    nativePrice: amount(offer.price), currency: offer.currency || null, level: buying ? quantity(offer.minTraderLevel) : 0,
    ...(buying ? {buyLimit: quantity(offer.buyLimit), restockAmount: quantity(offer.restockAmount)} : {}),
    ...(offer.taskUnlock ? { taskUnlock: offer.taskUnlock,
      ...(buying ? {unlockStages:offerRewardStages(tasks?.[offer.taskUnlock],itemId,offer.trader,offer.minTraderLevel)} : {}) } : {}),
  })).sort((a,b) => buying ? a.price - b.price : b.price - a.price);
}

export function itemMarket(raw, traderNames, rules, tasks) {
  const blocked = raw.types?.includes('noFlea');
  const fleaEligible = blocked || rules.enabled === false ? false : Array.isArray(raw.types) && rules.enabled === true ? true : null;
  const minFleaLevel = Number.isInteger(rules.minPlayerLevel) && quantity(raw.minLevelForFlea) !== null
    ? Math.max(rules.minPlayerLevel, raw.minLevelForFlea) : null;
  const price = fleaEligible ? amount(raw.lastLowPrice) : null;
  const buyOffers = cashOffers(raw.buyFromTrader, traderNames, true, raw.id, tasks);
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
    price, averagePrice: fleaEligible ? amount(raw.avg24hPrice) : null,
    low24hPrice: fleaEligible ? amount(raw.low24hPrice) : null, high24hPrice: fleaEligible ? amount(raw.high24hPrice) : null,
    lastOfferCount: fleaEligible ? quantity(raw.lastOfferCount) : null, fleaEligible, minFleaLevel, conditionSensitive,
    change: fleaEligible && Number.isFinite(raw.changeLast48hPercent) ? raw.changeLast48hPercent : null,
    updatedAt: Number.isFinite(Date.parse(raw.lastScan)) ? raw.lastScan : null,
    buyOffers, sellOffers: cashOffers(raw.sellToTrader, traderNames, false) };
}
