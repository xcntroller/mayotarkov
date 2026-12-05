import { providerMode, seasonSchedule } from './modes.js';
import { normalizeTraderRestocks } from './trader-data.js';
import { marketState, quoteStatus, traderGates, validOffer } from './stonks-strategies.js';
import { seasonalTraderOffer } from './season-market.js';
import { recordedQuestStates } from './quest-milestones.js';
import { collectNeededItems, groupNeededItems } from './needed-items.js';
import { neededStock } from './needed-stock.js';
import { materialStockFor } from './material-stock.js';
import { planSweep, sweepSupplies } from './sweep.js';

const MINUTE = 60_000;
export const RESTOCK_FRESHNESS = 15 * MINUTE;
const FEED = 'https://json.tarkov.dev/';

export function matchingRestockEvidence(market,evidence,now = market.now) {
  const mode = market.source.mode, season = market.source.season;
  return !market.modeMismatch && Number.isFinite(evidence?.observedAt) && evidence.observedAt <= now &&
    evidence.mode === mode && evidence.seasonId === (mode === 'seasonal' ? season?.id : null)
    && (mode !== 'seasonal' || Boolean(season?.id) && Number.isFinite(season.start) && Number.isFinite(season.end)
      && evidence.observedAt >= Math.floor(season.start / 1000) * 1000 && evidence.observedAt < season.end);
}

export function restockClock(market,evidence,id,now = market.now) {
  const unknown = {kind:'unknown',time:null};
  if (market.closed || !matchingRestockEvidence(market,evidence,now)) return unknown;
  const time = Object.hasOwn(evidence.times || {},id) ? evidence.times[id] : null;
  if (!Number.isFinite(time) ||
      (market.source.mode === 'seasonal' && (time < market.source.season.start || time >= market.source.season.end))) return unknown;
  if (time <= now) return {kind:'passed',time};
  if (now-evidence.observedAt > RESTOCK_FRESHNESS) return {kind:'stale',time};
  return {kind:'upcoming',time};
}

export async function fetchTraderRestocks(data, fetcher = fetch, now) {
  const {mode,season} = data.source;
  const prefix = FEED + providerMode(mode) + '/';
  const currentTime = () => now ?? Date.now();
  const get = async name => {
    const response = await fetcher(prefix + name,{cache:'no-cache',credentials:'omit',signal:AbortSignal.timeout(12_000)});
    if (!response.ok) throw new Error('Trader clock feed unavailable.');
    return {data:(await response.json()).data, modified:response.headers.get('last-modified')};
  };
  const sameSeason = value => {
    const active = seasonSchedule(value);
    return Boolean(active?.id && season?.id && active.id === season.id && active.start === season.start && active.end === season.end
      && active.start <= currentTime() && currentTime() < active.end);
  };
  if (mode === 'seasonal' && !sameSeason((await get('season')).data)) throw new Error('Waiting for this seasonal trader catalogue.');
  const {data:traders,modified} = await get('traders');
  if (mode === 'seasonal' && !sameSeason((await get('season')).data)) throw new Error('Season changed during the clock refresh.');
  const evidence = normalizeTraderRestocks(traders,mode,season?.id,modified);
  if (!evidence || !Object.keys(evidence.times).length || !matchingRestockEvidence({source:data.source},evidence,currentTime())) throw new Error('Trader clock date unavailable.');
  return evidence;
}

function accessibleSupplies(ctx,market,items) {
  const demands = collectNeededItems(ctx.data,ctx.state,market.now,ctx.availability).filter(row =>
    row.quest && ['active','available'].includes(ctx.availability?.get(row.quest.id)?.status) &&
    !row.conditional && ['required','unrestricted'].includes(row.fir) && !row.need.role.startsWith('quest-') &&
    !row.restrictions?.length && Number.isSafeInteger(row.count) && row.count > 0);
  const groups = groupNeededItems(demands);
  const stock = neededStock(groups,ctx.state);
  const result = new Map();
  const add = (item,label,count) => {
    if (!item || result.has(item.id)) return;
    result.set(item.id,{item,label,count});
  };
  for (const group of groups) {
    const summary = stock.get(group.id);
    const ordinary = group.rows.filter(row=>row.fir === 'unrestricted');
    const missing = (summary?.missing || 0)-(summary?.missingFir || 0);
    if (!(missing > 0) || !ordinary.length) continue;
    for (const item of group.options) add(items.get(item.id),
      (group.options.length > 1 ? 'Alternative · ' : '') + [...new Set(ordinary.map(r=>r.quest.name))].slice(0,2).join(' / '),missing);
  }
  const plan = ctx.availability && planSweep(ctx,true,{visibleRoutesOnly:true}).plans[0];
  if (plan) {
    const owned = new Set(ctx.state.ownedKeys || []);
    for (const group of sweepSupplies(plan,ctx.state,items).keys) {
      if (group.ids.some(id=>owned.has(id))) continue;
      for (const id of group.ids) add(items.get(id),'Sweep access · '+plan.map,null);
    }
    // Use the compatible kit chosen by the existing planner. The journal does
    // not know the live stash, so these are gear options, not a buy requirement.
    for (const axis of ['weapon','outfit','mods']) {
      for (const id of (plan.choices[axis] || '').split('|').filter(Boolean)) {
        if (!materialStockFor(ctx.state,id).total) add(items.get(id),'Sweep gear · '+plan.map,null);
      }
    }
  }
  return result;
}

export function traderRestockGroups(ctx,analysis, now = Date.now()) {
  const market = marketState(ctx,now);
  if (market.closed || market.modeMismatch) return [];
  const groups = new Map();
  const get = (id,name) => {
    if (!groups.has(id)) groups.set(id,{id,name,profits:new Map(),supplies:new Map()});
    return groups.get(id);
  };
  for (const [id,trader] of Object.entries(ctx.data.traderLoyalty || {})) {
    if (ctx.traderProgress?.get(id)?.accessible) get(id,trader.name);
  }
  const feedTime = market.feedTime;
  const validDate = time => Number.isFinite(time) && time > 0 && time <= now &&
    (market.source.mode !== 'seasonal' || time >= market.source.season.start && time < market.source.season.end);
  if (!validDate(feedTime) || market.finaleActive !== market.finaleFeed) return [...groups.values()];
  for (const row of analysis.rows || []) {
    if (row.strategy !== 'trader') continue;
    for (const quote of [row,...(row.otherQuotes || [])]) {
      if (quote.gates.length || quote.speculative || !validDate(quote.scan) || !quote.offer?.traderId || !(quote.margin > 0)) continue;
      const target = get(quote.offer.traderId,quote.offer.vendor);
      const previous = target.profits.get(quote.item.id);
      if (!previous || previous.margin < quote.margin) target.profits.set(quote.item.id,quote);
    }
  }
  const items = new Map((ctx.data.items || []).map(item=>[item.id,item]));
  const env = {market,traders:ctx.traderProgress,shopRewards:ctx.shopRewards,availability:ctx.availability,
    recorded:recordedQuestStates(ctx.state,ctx.data.quests || []),quests:new Map((ctx.data.quests || []).map(q=>[q.id,q.name]))};
  for (const {item,label,count} of accessibleSupplies(ctx,market,items).values()) {
    for (const original of item.buyOffers || []) {
      const offer = seasonalTraderOffer(market.untar,original);
      if (!validOffer(offer,false) || traderGates(offer,false,env,item.id).length) continue;
      const target = get(offer.traderId,offer.vendor);
      const previous = target.supplies.get(item.id);
      if (!previous || previous.offer.price > offer.price) target.supplies.set(item.id,{item,label,count,offer,quality:quoteStatus(market,feedTime,2)});
    }
  }
  return [...groups.values()];
}
