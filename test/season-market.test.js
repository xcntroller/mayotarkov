import test from 'node:test';
import assert from 'node:assert/strict';
import { characterBuyPrice, peaceMarketNote, seasonCraftQuotes, seasonalTraderOffer } from '../src/season-market.js';
import { fleaGates, marketState, stonksAnalysis } from '../src/stonks-strategies.js';
import { fullKeyOpening } from '../src/locked-room-loot.js';

const now = Date.parse('2026-12-10T12:00Z');
const rules = {enabled:true, minPlayerLevel:15, foundInRaidRequired:false, sellOfferFeeRate:.05, sellRequirementFeeRate:.05};
const therapist = {traderId:'54cb57776803fa99248b456e', vendor:'Therapist', price:100, currency:'RUB', nativePrice:100, level:1};
const item = {id:'sample',name:'Sample', types:[], price:500, basePrice:400, fleaEligible:true, minFleaLevel:15, conditionSensitive:false,
  lastOfferCount:4, updatedAt:new Date(now-1000).toISOString(), buyOffers:[therapist], sellOffers:[{...therapist,price:80}]};
function character(ids) {
  return {mode:'seasonal',state:{level:1,seasonModifiers:ids},traderProgress:new Map([[therapist.traderId,{accessible:true,level:1}]]),
    data:{items:[item],quests:[],fleaMarket:rules,source:{mode:'seasonal',status:'live',updatedAt:item.updatedAt,
      season:{id:'observed-future-id',name:'UNTAR Control',start:now-86400000,end:now+86400000}}}};
}
test('Peace Market takes its open state from the seasonal feed; personal and item restrictions still apply',()=>{
  const ctx=character([]);
  assert.deepEqual(fleaGates(ctx,marketState(ctx,now),item),[]);
  assert.deepEqual(fleaGates(ctx,marketState(ctx,now),{...item,minFleaLevel:40}),['PMC level 40']);
  ctx.data.fleaMarket={...rules,enabled:null};
  assert.match(peaceMarketNote(new Set(),ctx.data.fleaMarket),/not confirmed/);
  assert.deepEqual(fleaGates(ctx,marketState(ctx,now),item),['Peace Market global unlock unconfirmed']);
  ctx.state.seasonModifiers=['no-flea-market'];
  ctx.data.fleaMarket=rules;
  assert.ok(stonksAnalysis(ctx,now).rows.every(row=>!row.actionable && row.gates.includes('No Flea Market modifier')));
});
test('Stonks applies known purchase prices before margin/ROI without adjusting trader payouts or changing the feed',()=>{
  const row=ids=>stonksAnalysis(character(ids),now).rows.find(row=>row.strategy==='trader');
  assert.equal(row([]).buy,100);
  assert.equal(row(['third-leg']).buy,95);
  assert.equal(row(['personality-vacuum']).buy,150);
  assert.equal(row(['personality-vacuum','third-leg']),undefined);
  assert.equal(therapist.price,100);
  const foreign=seasonalTraderOffer(new Set(['personality-vacuum']),{...therapist,price:120,currency:'USD',nativePrice:1});
  assert.equal(foreign.nativePrice,2);
  assert.equal(foreign.price,240);
  assert.equal(seasonalTraderOffer(null,therapist),therapist);
});
test('No Flea Market and personal vendor prices carry through craft margins and ingredient shopping',()=>{
  const selected=new Set(['third-leg','no-flea-market']);
  const input={...item,id:'input',price:5};
  const recipe={id:'craft',itemId:item.id,count:2,cost:10,inputs:[{itemId:'input',count:2}],duration:3600};
  const data={items:[input,item],crafts:[recipe],fleaMarket:rules};
  const [adjusted]=seasonCraftQuotes(data,selected);
  assert.equal(characterBuyPrice(input,selected,rules),95);
  assert.equal(adjusted.cost,190);
  assert.equal(adjusted.saleVendor,'Therapist');
  assert.equal(adjusted.revenue,160);
  assert.equal(adjusted.profitPerHour,-30);
  assert.equal(data.crafts[0].cost,10);
  assert.equal(seasonCraftQuotes(data,null),data.crafts);
  assert.equal(seasonCraftQuotes({...data,crafts:[{...recipe,cost:null}]},selected)[0].cost,null);
});
test('Safecracker changes expected key durability cost per opening',()=>{
  assert.equal(fullKeyOpening({price:20000},{maxKeyUses:10},true),1000);
  assert.equal(fullKeyOpening({price:20000},{maxKeyUses:10},false),2000);
  assert.equal(fullKeyOpening({price:20000},{},true),null);
});
