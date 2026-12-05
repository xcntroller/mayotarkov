import { seasonalTraderOffer } from './season-market.js';
import { normalizeMaterialStock } from './material-stock.js';
import { hideoutProgress } from './hideout-progress.js';
import { KORD_FINALE_START, KORD_FINALE_END } from './modes.js';
import { fleaGates, marketState, traderGates, validOffer } from './stonks-strategies.js';
import { recordedQuestStates } from './quest-milestones.js';

const roubles = '5449016a4bdc2d6f028b456f';
const integer = n => Number.isSafeInteger(n) && n >= 0;
const validId = id => typeof id === 'string' && /^[a-z\d][a-z\d._:-]*$/i.test(id) && !Object.hasOwn(Object.prototype,id);
export const upgradeKey = (stationId,level) => stationId + '/' + level;

export function normalizeHideoutShopping(raw = {}) {
  const pins = new Set();
  if (Array.isArray(raw?.hideoutPins)) for (const key of raw.hideoutPins) {
    if (typeof key !== 'string') continue;
    const [id,level,...extra] = key.split('/');
    if (validId(id) && /^[1-9]\d*$/.test(level) && Number.isSafeInteger(Number(level)) && !extra.length) pins.add(key);
  }
  const materialStock = normalizeMaterialStock(raw?.materialStock);
  return { hideoutPins:[...pins], materialStock, hideoutBudget:integer(raw?.hideoutBudget) ? raw.hideoutBudget : null };
}

function purchaseOffers(ctx,item,env) {
  const market = env.market;
  if (market.modeMismatch || market.closed) return {reason:'No open market for this character'};
  if (item?.id === roubles) return {price:1, vendor:'Construction cash'};
  if (!item) return {reason:'Item price unavailable'};
  if (market.kord && market.finaleActive !== market.finaleFeed) return {reason:'Quotes from a different event period'};
  const choices = [], gated = [];
  const listed = item.buyOffers || [];
  const offers = market.untar && item.price > 0 && !listed.some(offer => offer.vendor === 'Flea market')
    ? [...listed,{vendor:'Flea market',price:item.price}] : listed;
  for (const listedOffer of offers) {
    const offer = seasonalTraderOffer(market.untar,listedOffer);
    if (!Number.isSafeInteger(offer.price) || offer.price < 1) continue;
    let gates;
    if (offer.vendor === 'Flea market') {
      if (market.rules.enabled !== true || item.fleaEligible !== true || item.conditionSensitive !== false || item.lastOfferCount === 0) continue;
      const scan = Date.parse(item.updatedAt);
      if (!Number.isFinite(scan) || (market.kord && ((scan >= KORD_FINALE_START) !== market.finaleFeed || scan >= KORD_FINALE_END))) continue;
      gates = fleaGates(ctx,market,item);
    } else {
      if (!validOffer(offer,false) || offer.restockAmount === 0 || offer.buyLimit === 0) continue;
      gates = traderGates(offer,false,env,item.id);
    }
    (gates.length ? gated : choices).push({...offer,gates});
  }
  choices.sort((a,b) => a.price - b.price);
  gated.sort((a,b) => a.price - b.price);
  return choices[0] || {reason:gated[0]?.gates.join(' · ') || 'No accessible purchase quote'};
}

function allocate(lines) {
  // Reserve raid-tagged copies for strict requirements across the whole plan.
  // Within each group, earlier pins have first claim. Each copy is spent once.
  const ordered = [...lines.filter(line => line.fir === true),...lines.filter(line => line.fir === false),...lines.filter(line => line.fir == null)];
  for (const line of ordered) {
    const item = line.stock;
    line.ordinaryUsed = line.fir === false ? Math.min(line.count,item.ordinaryLeft) : 0;
    line.firUsed = Math.min(line.count - line.ordinaryUsed,item.firLeft);
    item.ordinaryLeft -= line.ordinaryUsed;
    item.firLeft -= line.firUsed;
    line.missing = line.count - line.ordinaryUsed - line.firUsed;
    item.allocated += line.count - line.missing;
    item.missing += line.missing;
    if (line.fir === true) item.missingFir += line.missing;
    else if (line.fir == null) item.missingUnknown += line.missing;
  }
}

export function shoppingQuoteFor(ctx, now = Date.now(), progress = ctx.hideoutProgress) {
  const env = { shopRewards:ctx.shopRewards, market:marketState({data:ctx.data,state:ctx.state,mode:ctx.mode || ctx.data.source?.mode,readOnly:ctx.readOnly,hideoutProgress:progress},now), traders:ctx.traderProgress,
    recorded:recordedQuestStates(ctx.state,ctx.data.quests),
    quests:new Map((ctx.data.quests || []).map(q => [q.id,q.name])) };
  return item => purchaseOffers(ctx,item,env);
}

export function hideoutShopping(ctx, now = Date.now()) {
  const {hideoutPins,materialStock,hideoutBudget} = normalizeHideoutShopping(ctx.state);
  const progress = ctx.hideoutProgress || hideoutProgress(ctx.data,ctx.state,ctx.traderProgress);
  const catalog = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const source = ctx.data.hideoutSource;
  const mode = ctx.mode || ctx.data.source?.mode;
  const matchingMode = !ctx.data.source?.mode || ctx.data.source.mode === mode;
  const usable = matchingMode && (!source || (source.status !== 'unavailable' && (!source.mode || source.mode === mode)
    && (!source.seasonId || source.seasonId === ctx.data.source?.season?.id)));
  const quoteFor = shoppingQuoteFor(ctx,now,progress);
  const items = new Map(), targets = [], lines = [];
  let quoted = 0, budgetLeft = hideoutBudget;
  for (const key of hideoutPins) {
    const [id,level] = key.split('/');
    const row = usable && progress.get(id);
    const tier = row?.levels?.find(t => t.level === Number(level));
    const target = {key,row,tier,level:Number(level),lines:[],cost:0,missing:0,unknown:!tier || !Array.isArray(tier.upgrade.itemRequirements) || Boolean(tier.upgrade.incomplete),
      prerequisites:tier?.requirements.filter(req => req.state !== 'met') || [], status:tier ? tier.status : 'unavailable'};
    targets.push(target);
    if (!tier || tier.status === 'built') continue;
    for (const material of tier.materials) {
      if (!material.itemId || !integer(material.count) || material.count < 1) { target.unknown = true; continue; }
      const id = material.itemId;
      if (!items.has(id)) {
        const recorded = materialStock[id] || {total:0,fir:0};
        const item = catalog.get(id);
        items.set(id,{id,item,name:item?.name || 'Unlisted item',recorded, targets:[], required:0,requiredFir:0,allocated:0,
          ordinaryLeft:recorded.total-recorded.fir,firLeft:recorded.fir,missing:0,missingFir:0,missingUnknown:0, cost:0,
          quote:quoteFor(item)});
      }
      const stock = items.get(id), fir = material.foundInRaid;
      const line = {stock, count:material.count, fir:typeof fir === 'boolean' ? fir : null, consumed:material.consumed !== false};
      stock.required += line.count;
      if (line.fir === true) stock.requiredFir += line.count;
      if (!stock.targets.includes(key)) stock.targets.push(key);
      target.lines.push(line);
      lines.push(line);
    }
  }
  allocate(lines);
  for (const target of targets) {
    if (!target.tier || target.tier.status === 'built') continue;
    let unpriced = false;
    for (const line of target.lines) {
      target.missing += line.missing;
      if (!line.missing) continue;
      if (line.fir !== false || !line.stock.quote.price) { unpriced = true; continue; }
      const amount = line.missing * line.stock.quote.price;
      if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(target.cost + amount)) { unpriced = true; continue; }
      target.cost += amount;
      line.stock.cost += amount;
    }
    quoted += target.cost;
    target.fullyQuoted = !unpriced && !target.unknown;
    target.readyNow = !target.unknown && !target.missing && target.status === 'eligible' && !ctx.readOnly;
    target.budgetBefore = budgetLeft;
    target.fitsBudget = !target.readyNow && target.status === 'eligible' && target.fullyQuoted && budgetLeft !== null && target.cost <= budgetLeft && !ctx.readOnly;
    if (target.fitsBudget) budgetLeft -= target.cost;
  }
  return {targets,items,quoted,budget:hideoutBudget,budgetLeft,progress,usable};
}

// The caller commits this patch against the same character state used here.
export function shoppingBuildPatch(ctx,key) {
  if (ctx.readOnly) return null;
  const target = hideoutShopping(ctx).targets.find(t => t.key === key);
  if (!target?.readyNow || target.row.next?.level !== target.level) return null;
  const materialStock = {...ctx.state.materialStock};
  for (const line of target.lines) {
    if (!line.consumed) continue;
    const id = line.stock.id, before = materialStock[id];
    if (!before) continue;
    const total = before.total - line.ordinaryUsed - line.firUsed;
    if (total) materialStock[id] = {total,fir:before.fir-line.firUsed};
    else delete materialStock[id];
  }
  return { materialStock,hideoutPins:ctx.state.hideoutPins.filter(id => id !== key),
    hideoutLevels:{...ctx.state.hideoutLevels,[target.row.station.id]:target.level} };
}
