import { providerMode } from './modes.js';
import kord from './kord-trader-loyalty.json' with { type: 'json' };

const stages = [['start','startRewards'],['finish','finishRewards'],['failure','failureOutcome']];

export function questStanding(task) {
  const traderStandingRewards = [];
  const missingStandingStages = [];
  for (const [stage, key] of stages) {
    const rows = task[key]?.traderStanding;
    if (!Array.isArray(rows) || rows.some(row => typeof row?.trader !== 'string' || !row.trader || !Number.isFinite(row.standing))) {
      missingStandingStages.push(stage);
    }
    for (const row of Array.isArray(rows) ? rows : []) {
      if (typeof row?.trader === 'string' && row.trader && Number.isFinite(row.standing)) {
        traderStandingRewards.push({ stage, traderId: row.trader, value: row.standing });
      }
    }
  }
  return { traderStandingRewards, ...(missingStandingStages.length ? { missingStandingStages } : {}) };
}

export function loyaltyRows(traders, traderNames) {
  return Object.fromEntries(Object.values(traders).filter(row => row?.id).map(row => [row.id, {
    name: traderNames[row.id] || row.normalizedName || row.id, slug: row.normalizedName || null, currency: row.currency || null,
    levels: (row.levels || []).filter(tier => Number.isInteger(tier.level) && tier.level >= 0).map(tier => ({
      level: tier.level, requiredPlayerLevel: Number.isInteger(tier.requiredPlayerLevel) ? tier.requiredPlayerLevel : null,
      requiredReputation: Number.isFinite(tier.requiredReputation) ? tier.requiredReputation : null,
      requiredCommerce: Number.isFinite(tier.requiredCommerce) && tier.requiredCommerce >= 0 ? tier.requiredCommerce : null,
    })),
  }]));
}

export function traderProgressionData(traders, traderNames, mode, seasonId, updatedAt) {
  const traderLoyalty = loyaltyRows(traders, traderNames);
  const tiers = Object.values(traderLoyalty).flatMap(trader => trader.levels.filter(tier => tier.level > 1));
  // Kord Breach's last-days event opens shops temporarily. Its all-zero player-level
  // floors cannot establish which prerequisites the seasonal character actually earned.
  if (mode === 'seasonal' && seasonId === kord.source.seasonId && tiers.length && tiers.every(tier => tier.requiredPlayerLevel === 0)) {
    return { traderLoyalty: kord.traders, traderLoyaltySource: kord.source };
  }
  return { traderLoyalty, traderLoyaltySource: { mode, url: 'https://json.tarkov.dev/' + providerMode(mode) + '/traders', updatedAt,
    ...(mode === 'seasonal' && seasonId ? { seasonId } : {}) } };
}

// Reset clocks are separate from loyalty requirements: the latter may use a
// historical supplement, especially during the Kord finale.
export function normalizeTraderRestocks(traders, mode, seasonId, updatedAt) {
  const observedAt = Date.parse(updatedAt);
  if (!Number.isFinite(observedAt) || (mode === 'seasonal' && !seasonId)) return null;
  const times = Object.fromEntries(Object.values(traders || {}).flatMap(trader => {
    const reset = Date.parse(trader?.resetTime);
    return typeof trader?.id === 'string' && trader.id.length && Number.isFinite(reset) && reset > 0
      ? [[trader.id,reset]] : [];
  }));
  return {mode,seasonId:mode === 'seasonal' ? seasonId : null,observedAt,times};
}
