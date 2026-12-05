import { eodQuestEntitlement } from './editions.js';
import { recordedQuestStates } from './quest-milestones.js';
import { fleaGates, marketState, quoteStatus, traderGates, validOffer } from './stonks-strategies.js';
import { seasonalTraderOffer } from './season-market.js';
import { KORD_FINALE_START, KORD_FINALE_END } from './modes.js';

const positiveInt = number => Number.isSafeInteger(number) && number > 0;
const hasAttributes = attributes => !attributes || typeof attributes !== 'object' || Object.keys(attributes).length > 0;
const cap = (offer,count) => [offer.buyLimit,offer.restockAmount].every(limit => limit == null || limit >= count);
const emptyOffer = (label,reason) => ({label,total:null,gates:[reason]});

function validDate(market, stamp) {
  const date = Date.parse(stamp);
  const season = market.source.season;
  return date > 0 && date <= market.now && (!season || date >= season.start && date < season.end) &&
    (!market.kord || (date >= KORD_FINALE_START) === market.finaleFeed && date < KORD_FINALE_END);
}

export function directQuotes(ctx, item, quantity, env) {
  const market = env.market, options = [];
  if (market.modeMismatch || market.closed) return [];
  if (market.kord && market.finaleActive !== market.finaleFeed) return [];
  if (item.fleaEligible === true && !item.types?.includes('noFlea') && positiveInt(item.price) && market.rules.enabled === true) {
    const gates = fleaGates(ctx,market,item);
    if (!validDate(market,item.updatedAt)) gates.push('Flea scan date unverified');
    if (item.lastOfferCount === 0) gates.push('No listings at last scan');
    if (item.conditionSensitive !== false) gates.push('Condition or remaining uses vary');
    options.push({label:'Flea market',total:item.price * quantity,gates,observedAt:Date.parse(item.updatedAt),
      evidence:quoteStatus(market,Date.parse(item.updatedAt),item.lastOfferCount)});
  }
  for (const original of item.buyOffers || []) {
    const offer = seasonalTraderOffer(market.untar,original);
    if (!validOffer(offer,false)) continue;
    const gates = traderGates(offer,false,env,item.id);
    if (!validDate(market,market.source.updatedAt)) gates.push('Trader price date unverified');
    if (!cap(offer,quantity) && !market.finaleFeed) gates.push('Listed purchase cap or stock below quantity');
    options.push({label:offer.vendor + ' LL' + (offer.level ?? '—'),total:offer.price * quantity,gates,observedAt:market.feedTime,
      evidence:(offer.currency === 'RUB' ? 'Trader quote' : offer.nativePrice.toLocaleString('en-US') + ' ' + offer.currency + ' each') + ' · ' + quoteStatus(market,market.feedTime,2)});
  }
  return options.filter(quote=>positiveInt(quote.total)).sort((a,b)=>Number(Boolean(a.gates.length))-Number(Boolean(b.gates.length)) || a.total-b.total);
}

export function purchaseEnvironment(ctx, now = Date.now()) {
  const mode = ctx.mode || ctx.data.source?.mode;
  const market = marketState({mode,data:ctx.data,state:ctx.state,readOnly:ctx.readOnly},now);
  return {market,traders:ctx.traderProgress,shopRewards:ctx.shopRewards,availability:ctx.availability,
    recorded:recordedQuestStates(ctx.state,ctx.data.quests || []),
    quests:new Map((ctx.data.quests || []).map(q=>[q.id,q.name]))};
}

// Catalogue views can reuse the same character access environment for several
// rows, avoiding the more expensive full material and barter comparison.
export function compareDirectPurchases(ctx,items,now = Date.now()) {
  const env = purchaseEnvironment(ctx,now);
  return new Map(items.map(item=>[item.id,directQuotes(ctx,item,1,env)]));
}

// This compares acquisition costs for the complete purchase. Ingredients use
// only accessible direct quotes; no recursive barter, stock inference or sale
// of leftovers is assumed. Repeated ingredients share a single quantity cap.
export function purchaseComparison(ctx,item,now = Date.now()) {
  const env = purchaseEnvironment(ctx,now);
  const {market} = env;
  const mode = ctx.mode || ctx.data.source?.mode;
  const direct = directQuotes(ctx,item,1,env);
  const source = ctx.data.barterSource;
  const known = Array.isArray(ctx.data.barters) && source?.mode === mode && validDate(market,source.updatedAt) &&
    (mode !== 'seasonal' || source.seasonId === market.source.season?.id);
  const catalog = new Map((ctx.data.items || []).map(row=>[row.id,row]));
  const barters = known ? ctx.data.barters.filter(b=>b.itemId === item.id).map(b=>{
    const gates = traderGates(b,false,env,item.id).map(gate=>gate.replace('for this cash offer','for this barter'));
    if (market.closed || market.modeMismatch) gates.push('Market unavailable for this character');
    if (market.finaleActive !== market.finaleFeed) gates.push('Different event period');
    if (!cap(b,1)) gates.push('Barter out of stock');
    if (hasAttributes(b.outputAttributes)) gates.push('Output configuration unverified');
    // The public feed currently supplies no standalone edition restriction
    // field. If one appears, avoid assuming undocumented combinations.
    if (Object.hasOwn(b,'gameEditions') && (!Array.isArray(b.gameEditions) || b.gameEditions.length)) {
      const eod = b.gameEditions?.length === 2 && b.gameEditions.includes('edge_of_darkness') && b.gameEditions.includes('eod_tue_edition');
      if (!eod) gates.push('Barter edition requirement unverified');
      else if (eodQuestEntitlement(ctx.state,new Map(ctx.data.quests.map(q=>[q.id,q])),env.recorded,mode).value !== true) gates.push('Requires Edge of Darkness ownership');
    }
    if (market.untar?.has('personality-vacuum') || market.untar?.has('third-leg') && b.vendor === 'Therapist') {
      gates.push('Seasonal barter requirements unverified');
    }
    const counts = new Map();
    for (const input of b.inputs) {
      const group = counts.get(input.itemId) || {itemId:input.itemId,count:0,attributes:[]};
      group.count += input.count;
      if (hasAttributes(input.attributes)) group.attributes.push(input.attributes);
      counts.set(input.itemId,group);
    }
    const inputs = [...counts.values()].map(group=>{
      const material = catalog.get(group.itemId);
      const requirement = group.attributes.length ? group.attributes.map(attrs=>attrs?.minLevel ? 'Minimum dogtag level ' + attrs.minLevel : 'Special item requirement').join(' · ') : '';
      const quotes = material && !requirement && positiveInt(group.count) && group.itemId !== item.id ? directQuotes(ctx,material,group.count,env) : [];
      const quote = quotes.find(q=>!q.gates.length);
      return {...group,name:material?.name || 'Unlisted item',...(quote || emptyOffer('No usable quote',requirement || (!positiveInt(group.count) ? 'Zero or fractional ingredient quantity; verify in game' : 'Ingredient purchase unavailable')))};
    });
    const complete = inputs.every(part=>positiveInt(part.total));
    const total = complete ? inputs.reduce((sum,part)=>sum+part.total,0) : null;
    if (!positiveInt(total)) gates.push('Incomplete ingredient estimate');
    const usable = !gates.length && positiveInt(total);
    const comparison = usable && directQuotes(ctx,item,b.count,env).find(q=>!q.gates.length);
    return {...b,total:positiveInt(total) ? total : null, unit:usable ? total/b.count : null,gates,inputs,
      observedAt:usable ? Math.min(Date.parse(source.updatedAt),...inputs.map(part=>part.observedAt)) : null,
      savings:comparison ? comparison.total-total : null};
  }) : [];
  barters.sort((a,b)=>Number(Boolean(a.gates.length))-Number(Boolean(b.gates.length)) || (a.total ?? Infinity)-(b.total ?? Infinity));
  const choices = [
    ...direct.filter(q=>!q.gates.length).map(q=>({...q,unit:q.total,count:1})),
    ...barters.filter(q=>!q.gates.length && q.unit != null).map(q=>({...q,label:q.vendor+' LL'+q.level+' barter'})),
  ].sort((a,b)=>a.unit-b.unit);
  const best = choices[0] || null;
  const anotherDirect = direct.filter(q=>!q.gates.length)[1];
  const saving = best?.id ? best.savings > 0 ? {amount:best.savings,label:'vs direct purchase'+(best.count > 1 ? ' per batch' : '')} : null :
    best && anotherDirect && anotherDirect.total > best.total ? {amount:anotherDirect.total-best.total,label:'vs '+anotherDirect.label} : null;
  return {direct,barters,known,source,best,saving,archived:market.closed,priceDate:best?.observedAt ?? null,
    priceStatus:quoteStatus(market,best?.observedAt ?? market.feedTime,best?.label === 'Flea market' ? item.lastOfferCount : 2)};
}
