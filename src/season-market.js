import { fleaFee } from './data.js';

const positive = value => Number.isFinite(value) && value > 0;
const therapistId = '54cb57776803fa99248b456e';

export function peaceMarketNote(modifiers, rules) {
  if (!modifiers) return '';
  if (modifiers.has('no-flea-market')) return 'No Flea Market disables player trading for this character. Listed prices are for reference.';
  if (rules?.enabled === true) return 'Peace Market opens the flea for everyone after the global task. The seasonal feed reports it open.';
  return rules?.enabled === false ? 'Peace Market is closed until the global task is complete.' : 'Peace Market unlocks after the global task. The feed has not confirmed access.';
}

export function seasonalTraderOffer(modifiers, offer) {
  const surcharge = modifiers?.has('personality-vacuum');
  const discount = modifiers?.has('third-leg') && (offer.traderId === therapistId || offer.vendor === 'Therapist');
  if ((!surcharge && !discount) || !offer.traderId) return offer;
  if (surcharge && discount) return {...offer,price:null,nativePrice:null, adjustment:'Combined Therapist price unverified'};
  const multiplier = surcharge ? 1.5 : .95;
  // The provider converts a whole native-currency offer to roubles. Round in
  // the shop currency once so the budget and displayed native amount agree.
  const nativePrice = positive(offer.nativePrice) ? Math.max(1,Math.round(offer.nativePrice * multiplier)) : null;
  const price = !positive(offer.price) ? null : offer.currency === 'RUB' ? Math.max(1,Math.round(offer.price * multiplier))
    : nativePrice == null ? null : Math.max(1,Math.round(nativePrice * offer.price / offer.nativePrice));
  return {...offer,price,nativePrice,adjustment:surcharge ? 'Personality Vacuum +50%' : 'Third Leg −5%'};
}

export function characterBuyPrice(item, modifiers, rules) {
  if (!item) return null;
  const flea = (!modifiers || rules?.enabled === true && !modifiers.has('no-flea-market')) && !item.types?.includes('noFlea') && item.fleaEligible !== false;
  const prices = (item.buyOffers || []).filter(offer => offer.traderId || !/flea/i.test(offer.vendor))
    .map(offer => seasonalTraderOffer(modifiers,offer).price);
  if (flea) prices.push(item.price);
  const known = prices.filter(positive);
  return known.length ? Math.min(...known) : null;
}

export function seasonCraftQuotes(data, modifiers) {
  if (!modifiers) return data.crafts;
  const rules = data.fleaMarket;
  const items = new Map(data.items.map(item => [item.id,item]));
  return data.crafts.map(craft => {
    const inputs = craft.inputs.map(input => ({...input,price:characterBuyPrice(items.get(input.itemId),modifiers,rules)}));
    const materials = inputs.filter(input => !input.tool);
    // A provider recipe may require an unpriced quest-inventory component.
    const cost = Number.isFinite(craft.cost) && materials.every(input => positive(input.price))
      ? materials.reduce((sum,input) => sum + input.count*input.price,0) : null;
    const output = items.get(craft.itemId);
    const canList = rules?.enabled === true && !modifiers.has('no-flea-market') && output?.fleaEligible === true;
    const fee = canList ? fleaFee(output.basePrice,output.price,rules,craft.count) : null;
    const flea = fee != null ? output.price*craft.count - fee : 0;
    const trader = (output?.sellOffers || []).filter(o => o.traderId && positive(o.price)).reduce((best,o) => !best || o.price>best.price ? o : best,null);
    const payout = trader ? trader.price*craft.count : 0;
    const revenue = Math.max(flea,payout) || null;
    const profit = cost != null && revenue != null ? Math.round(revenue-cost) : null;
    return {...craft,inputs,cost,revenue,profit,saleVendor:flea>payout ? 'Flea market' : trader?.vendor || null,
      profitPerHour:profit != null && positive(craft.duration) ? Math.round(profit*3600/craft.duration) : null};
  });
}
