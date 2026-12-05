import { offerQuestRule, retiredUnlockNotice } from './market-data.js';
import { fleaFee } from './data.js';
import { KORD_SEASON_ID, KORD_FINALE_START, KORD_FINALE_END } from './modes.js';

const DAY = 86_400_000;
const HOUR = DAY / 24;
const positive = value => Number.isFinite(value) && value > 0;

export const strategies = {
  trader: {name:'Trader resale', route:'Trader → flea', icon:'shopping-cart'},
  discount: {name:'Flea discounts', route:'Flea → flea', icon:'trending-up'},
  vendor: {name:'Trader cash-out', route:'Flea → trader', icon:'coins'},
};

function quantile(values, q) {
  const sorted = [...values].sort((a,b) => a - b);
  const position = (sorted.length - 1) * q;
  const left = Math.floor(position);
  return sorted[left] + (sorted[Math.ceil(position)] - sorted[left]) * (position - left);
}

// One vote per UTC day prevents dense scanning periods from dominating a target.
// Use preceding completed days so an unusually cheap current scan cannot set its own target.
export function priceBenchmark(points, observedAt, since = 0) {
  if (!Array.isArray(points) || !Number.isFinite(observedAt)) return null;
  const end = Math.floor(observedAt / DAY) * DAY;
  const start = Math.max(end - 7 * DAY, since);
  const days = new Map(), seen = new Set();
  for (const point of points) {
    if (!Number.isFinite(point.time) || point.time < start || point.time >= end || seen.has(point.time) || !positive(point.low)) continue;
    seen.add(point.time);
    const day = Math.floor(point.time / DAY);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(point.low);
  }
  if (days.size < 3 || Math.max(...days.keys()) * DAY < end - 2 * DAY) return null;
  const medians = [...days.values()].map(lows => quantile(lows, .5));
  return { target:Math.floor(quantile(medians, .25)), days:days.size, scans:seen.size };
}

function feeReduction(ctx) {
  const station = ctx.data.hideoutStations?.find(row => row.slug === 'intelligence-center');
  const level = station && ctx.hideoutProgress?.get(station.id)?.level;
  if (!(level >= 3)) return 0;
  const recorded = ctx.state.skillLevels?.HideoutManagement;
  const skill = Number.isInteger(recorded) && recorded >= 0 && recorded <= 51 ? recorded : 0;
  return .3 * (1 + skill * .01);
}

function inKordFinale(time) {
  return time >= KORD_FINALE_START && time < KORD_FINALE_END;
}

export function marketState(ctx, now) {
  const source = ctx.data.source || {};
  const rules = ctx.data.fleaMarket || {};
  const season = source.season;
  const kord = ctx.mode === 'seasonal' && season?.id === KORD_SEASON_ID;
  const feedTime = Date.parse(source.updatedAt);
  const finaleActive = kord && inKordFinale(now);
  const finaleFeed = kord && inKordFinale(feedTime);
  const closed = Boolean(ctx.readOnly) || (ctx.mode === 'seasonal' && (!season ||
    now < season.start || now >= season.end || (kord && now >= KORD_FINALE_END)));
  return { source, rules, now, kord, finaleActive, finaleFeed, closed, feedTime, reduction:feeReduction(ctx),
    modeMismatch:source.mode !== ctx.mode, seasonalNoFlea:ctx.state.seasonalNoFlea };
}

export function recentlyRetrieved(source, now) {
  const age = now - Date.parse(source.fetchedAt);
  return source.status === 'live' || source.status === 'cached' && age >= 0 && age <= 15 * 60_000;
}

export function quoteStatus(market, scan, count) {
  if (market.closed) return 'Season archive';
  if (market.finaleActive && market.feedTime < KORD_FINALE_START) return 'Before finale';
  if (!recentlyRetrieved(market.source,market.now)) return market.source.status === 'offline' ? 'Offline copy' : 'Saved copy';
  const feedAge = market.now - market.feedTime, quoteAge = market.now - scan;
  if (!Number.isFinite(feedAge) || feedAge < 0 || !Number.isFinite(quoteAge) || quoteAge < 0) return 'Date unverified';
  if (quoteAge > 6 * HOUR || feedAge > DAY) return 'Older scan';
  if (!Number.isSafeInteger(count) || count < 2) return 'Thin scan';
  return 'Recent scan';
}

export function fleaGates(ctx, market, item) {
  const gates = [];
  if (market.kord && market.seasonalNoFlea !== false) {
    gates.push(market.seasonalNoFlea === true ? 'No Flea Market modifier' : 'Confirm seasonal flea access');
  }
  if (market.finaleFeed) return gates;
  const level = market.rules.minPlayerLevel, itemLevel = item.minFleaLevel;
  if (!Number.isInteger(level) || !Number.isInteger(itemLevel)) gates.push('Flea level unverified');
  else if ((ctx.state.level || 1) < Math.max(level,itemLevel)) gates.push('PMC level ' + Math.max(level,itemLevel));
  return gates;
}

export function traderGates(offer, selling, env) {
  const gates = [];
  if (env.market.finaleFeed) return gates; // Shop gates belong to the quoted offer, including in an archive.
  const trader = env.traders?.get(offer.traderId);
  if (!trader?.accessible) gates.push('Unlock ' + offer.vendor);
  if (!selling && !Number.isInteger(offer.level)) gates.push(offer.vendor + ' loyalty unverified');
  else if (!selling && offer.level > (trader?.level || 0)) gates.push(offer.vendor + ' LL' + offer.level);
  const retired = retiredUnlockNotice(offer.taskUnlock,env.market.source?.mode);
  if (retired) gates.push(retired);
  else if (!selling && offer.taskUnlock) {
    const rule = offerQuestRule(offer);
    const id = offer.taskUnlock;
    const status = env.completed.has(id) ? 'completed' : env.failed?.has(id) ? 'failed' : env.active?.has(id) ? 'active' : '';
    if (!rule.states.includes(status)) {
      const action = rule.action || 'Verify the in-game offer linked to';
      gates.push(action + ' ' + (env.quests.get(id) || 'trader unlock quest ' + id));
    }
  }
  return gates;
}

export function validOffer(offer, selling) {
  return offer.traderId && positive(offer.price) && positive(offer.nativePrice) &&
    (selling ? offer.currency === 'RUB' : ['RUB','USD','EUR'].includes(offer.currency));
}

function comparison(strategy, item, buy, sell, fee, gates, shared, offer) {
  if (!Number.isFinite(fee) || fee < 0) return null;
  const margin = sell - fee - buy;
  if (!(margin > 0) || !Number.isSafeInteger(margin)) return null;
  return {strategy, item, buy, sell, fee, margin, roi:margin / (buy + fee), gates, offer,
    actionable:!shared.speculative && shared.quality === 'Recent scan' && !gates.length, ...shared};
}

function bestOffer(offers, selling, env, create) {
  let best = null, bestUnlocked = false;
  for (const offer of offers || []) {
    if (!validOffer(offer,selling)) continue;
    const gates = traderGates(offer,selling,env);
    const unlocked = gates.length === 0;
    const candidate = create(offer,gates);
    if (!candidate) continue;
    // Keep an available, profitable alternative ahead of a better locked quote.
    if (!best || (unlocked && !bestUnlocked) || (unlocked === bestUnlocked && candidate.margin > best.margin)) {
      best = candidate;
      bestUnlocked = unlocked;
    }
  }
  return best;
}

export function stonksAnalysis(ctx, now = Date.now()) {
  const market = marketState(ctx,now);
  const rows = [], totals = {trader:0, discount:0, vendor:0};
  const analysis = {market, rows, totals, benchmarkCount:0};
  if (market.modeMismatch || market.rules.enabled !== true) return analysis;
  const env = { market, traders:ctx.traderProgress, completed:new Set(ctx.state.completedQuests),
    active:new Set(ctx.state.activeQuests), failed:new Set(ctx.state.failedQuests),
    quests:new Map((ctx.data.quests || []).map(q => [q.id,q.name])) };
  const rates = market.rules;
  // fleaFee validates both published coefficients and returns null for missing terms.
  const canList = rates.foundInRaidRequired === false;
  const add = row => { if (row) { rows.push(row); totals[row.strategy]++; } };
  for (const item of ctx.data.items || []) {
    if (item.fleaEligible !== true || item.conditionSensitive !== false || !positive(item.price) ||
        item.lastOfferCount === 0 || item.preset || item.types?.some(type => ['noFlea','gun','preset'].includes(type))) continue;
    const scan = Date.parse(item.updatedAt);
    // The finale changed both trader pricing and flea access. A pre-sale ask cannot be
    // paired with a post-sale trader quote, even when viewing the archived character.
    const finaleQuote = market.kord && inKordFinale(scan);
    if (market.kord && (finaleQuote !== market.finaleFeed || scan >= KORD_FINALE_END)) continue;
    const benchmark = priceBenchmark(ctx.data.priceHistory?.[item.id], scan, finaleQuote ? KORD_FINALE_START : market.source.season?.start || 0);
    if (benchmark) analysis.benchmarkCount++;
    const shared = {scan, benchmark, finaleQuote, quality:quoteStatus(market,scan,item.lastOfferCount)};
    const access = fleaGates(ctx,market,item);
    if (canList && positive(item.basePrice)) {
      // A trader resale competes with the current ask. Clip exaggerated asks to available market references.
      const ceiling = Math.min(positive(item.averagePrice) ? item.averagePrice : Infinity, benchmark?.target ?? Infinity);
      const traderSale = Math.floor(Math.min(item.price,ceiling));
      const tax = price => fleaFee(item.basePrice,price,rates,1,1 - market.reduction);
      const traderFee = tax(traderSale);
      const competition = {...shared,speculative:finaleQuote};
      add(bestOffer(item.buyOffers,false,env,(offer,gates) =>
        comparison('trader',item,offer.price,traderSale,traderFee,[...gates,...access],competition,offer)));
      if (benchmark && item.price <= .9 * ceiling) {
        const target = Math.floor(ceiling);
        add(comparison('discount',item,item.price,target,tax(target),access,shared,null));
      }
    }
    add(bestOffer(item.sellOffers,true,env,(offer,gates) =>
      comparison('vendor',item,item.price,offer.price,0,[...gates,...access],shared,offer)));
  }
  return analysis;
}

export function selectStonks(rows, filters) {
  const query = filters.search.trim().toLowerCase();
  const maxOutlay = filters.budget === '' || filters.budget == null ? Infinity : Number(filters.budget);
  const result = rows.filter(row => row.buy + row.fee <= maxOutlay && (filters.strategy === 'all' || filters.strategy === row.strategy) &&
    (filters.access !== 'actionable' || row.actionable) && (filters.access !== 'unlocked' || !row.gates.length) &&
    (!query || [row.item.name,row.item.shortName,row.item.category,row.offer?.vendor].some(s => s?.toLowerCase().includes(query))));
  // Fresh, sufficiently sampled, character-accessible quotes lead the default view.
  return result.sort((a,b) => {
    if (filters.sort === 'rank') {
      const eligible = Number(b.actionable) - Number(a.actionable);
      const recent = Number(b.quality === 'Recent scan') - Number(a.quality === 'Recent scan');
      const competition = Number(Boolean(a.speculative)) - Number(Boolean(b.speculative));
      if (eligible || competition || recent) return eligible || competition || recent;
    }
    const metric = filters.sort === 'roi' ? b.roi-a.roi : filters.sort === 'cost' ? a.buy-b.buy : b.margin-a.margin;
    return metric || a.item.name.localeCompare(b.item.name) || a.strategy.localeCompare(b.strategy);
  });
}
