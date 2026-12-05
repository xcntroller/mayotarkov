import { fleaGates, marketState, quoteStatus } from './stonks-strategies.js';

const validAmount = value => Number.isSafeInteger(value) && value > 0;
const validId = id => typeof id === 'string' && id.length > 0 && id !== 'prototype' && !Object.hasOwn(Object.prototype,id);

export function normalizeWatchTargets(targets, watchlist) {
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) return {};
  const watched = new Set(watchlist);
  return Object.fromEntries(Object.entries(targets).filter(([id,amount]) =>
    validId(id) && watched.has(id) && validAmount(amount)));
}

export function setWatchTarget(latest, id, amount) {
  if (!validId(id) || !latest.watchlist?.includes(id) || (amount !== null && !validAmount(amount))) return {};
  const current = latest.watchTargets || {};
  if ((current[id] ?? null) === amount) return {};
  const watchTargets = {...current};
  if (amount === null) delete watchTargets[id];
  else watchTargets[id] = amount;
  return {watchTargets};
}

export function setItemWatched(latest, id, watched) {
  if (!validId(id) || typeof watched !== 'boolean') return {};
  const current = latest.watchlist || [];
  if (current.includes(id) === watched) return {};
  if (watched) return {watchlist:[...current,id]};
  return {watchlist:current.filter(entry => entry !== id), ...setWatchTarget(latest,id,null)};
}

export function watchTargetObservation(item, ctx, now = Date.now()) {
  const scan = Date.parse(item?.updatedAt);
  const time = Number.isFinite(scan) && scan > 0 && scan <= now ? scan : null;
  const unavailable = status => ({met:null,status,time});
  const target = ctx.state.watchTargets?.[item?.id];
  if (!validAmount(target)) return unavailable('No target');
  const market = marketState(ctx,now);
  if (market.modeMismatch) return unavailable('Mode data unavailable');
  if (item.fleaEligible !== true || item.types?.includes('noFlea')) return unavailable('Flea unavailable');
  if (item.lastOfferCount === 0) return unavailable('No listings at scan');
  if (!Number.isFinite(item.price) || item.price <= 0) return unavailable('No observed ask');
  if (time === null) return unavailable('Scan date unverified');
  if (ctx.mode === 'seasonal') {
    const season = market.source.season;
    if (!season?.id || !Number.isFinite(season.start) || !Number.isFinite(season.end)) return unavailable('Season dates unverified');
    if (time < season.start || time >= season.end) return unavailable('Outside this season');
  }
  // An ask can be compared historically even when the character cannot trade.
  const source = quoteStatus(market,time,item.lastOfferCount);
  const requirements = market.closed ? [] : market.rules.enabled === true ? fleaGates(ctx,market,item)
    : [market.rules.enabled === false ? 'Flea closed' : 'Flea availability unverified'];
  return {met:item.price <= target,status:[source,...requirements].join(' · '),time};
}
