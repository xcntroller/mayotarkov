import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {fleaFee, loadPriceHistory, enrichDiscountHistory} from '../src/data.js';
import {itemMarket, marketRules, offerQuestRule} from '../src/market-data.js';
import {dailyListingRanges, priceObservations} from '../src/market-history.js';
import {questStanding, loyaltyRows} from '../src/trader-data.js';
import {MODES, snapshotFile, seasonSchedule, KORD_FINALE_END, KORD_SEASON_ID, KORD_FINALE_URL} from '../src/modes.js';

const rules = marketRules({enabled:true, minPlayerLevel:15, foundInRaidRequired:false,
  sellOfferFeeRate:.05, sellRequirementFeeRate:.05});
const day = 86_400_000;

test('cash offers retain native price, published RUB exchange, shop unlocks and unknown stock separately', () => {
  const item = itemMarket({types:[], lastLowPrice:1000, avg24hPrice:900, low24hPrice:700,
    high24hPrice:1500, lastOfferCount:0, minLevelForFlea:25, properties:{uses:5},
    buyFromTrader:[{trader:'t',currency:'USD',price:7,priceRUB:850,minTraderLevel:2,taskUnlock:'q',buyLimit:3,restockAmount:0}],
    sellToTrader:[{trader:'t',currency:'USD',price:4,priceRUB:500}]}, {t:'Peacekeeper'}, rules);
  assert.deepEqual(item.buyOffers[0],{traderId:'t',vendor:'Peacekeeper',price:850,nativePrice:7,currency:'USD',
    level:2,buyLimit:3,restockAmount:0,taskUnlock:'q',unlockStages:[]});
  assert.equal(item.sellOffers[0].price,500);
  assert.equal(item.buyOffers[1].level,25);
  assert.equal(item.updatedAt,null);
  assert.equal(item.conditionSensitive,true);
  assert.deepEqual([item.low24hPrice,item.high24hPrice,item.lastOfferCount],[700,1500,0]);
  const unknown = itemMarket({buyFromTrader:[{trader:'t',priceRUB:123}]},{},marketRules());
  assert.equal(unknown.fleaEligible,null);
  assert.equal(unknown.buyOffers[0].buyLimit,null);
  assert.equal(unknown.buyOffers[0].nativePrice,null);
  for (const raw of [{types:['noFlea']},{types:[], otherRules:{...rules,enabled:false}}]) {
    const restricted = itemMarket({...raw,lastLowPrice:500,avg24hPrice:600}, {}, raw.otherRules || rules);
    assert.deepEqual([restricted.fleaEligible,restricted.price,restricted.averagePrice],[false,null,null]);
  }
});

test('listing fee rounds once after discount and does not invent a missing provider rate', () => {
  assert.equal(fleaFee(1003,1003,rules),100);
  assert.equal(fleaFee(1005,1005,rules,1,.7),70);
  assert.equal(fleaFee(1003,1003,rules,3),301);
  assert.equal(fleaFee(1000,1000,marketRules()),null);
});

test('observations keep priceMin distinct from price, skip future observations and exclude earlier seasons', () => {
  const end = 15 * day;
  const rows = [
    {timestamp:end,price:5},{timestamp:end-2,priceMin:7},
    {timestamp:end+1,price:1000},{timestamp:end-20,price:50},{timestamp:end,price:6},
    {timestamp:end-1,price:0,priceMin:null},
  ];
  assert.deepEqual(priceObservations(rows,end,end-5),[{time:end-2,low:7,price:null},{time:end,low:null,price:6}]);
});

test('listing history retains zero, days with counts only and independent daily ranges without counting sales', () => {
  const end = Date.UTC(2026,11,4,10);
  const rows = [
    {timestamp:end,offerCount:0}, {timestamp:end-60_000,price:200,offerCount:12},
    {timestamp:end-day,offerCount:'8',price:100}, {timestamp:end-2*day,offerCount:4},
    {timestamp:end-7*day,offerCount:111}, {timestamp:end+1,offerCount:198},
    {timestamp:end-3*day,price:150,offerCount:102,offerCountMin:3},
  ];
  const points=priceObservations(rows,end);
  assert.equal(points.find(point => point.time === end).offerCount,0);
  assert.deepEqual(points.find(point => point.time === end-3*day),{time:end-3*day,low:null,price:150});
  assert.deepEqual(dailyListingRanges(points,end),[
    {day:Date.UTC(2026,11,4),low:0,high:12}, {day:Date.UTC(2026,11,2),low:4,high:4},
  ]);
  assert.deepEqual(dailyListingRanges(priceObservations(rows,end,end-day),end),[
    {day:Date.UTC(2026,11,4),low:0,high:12},
  ]);
});

test('discount enrichment bounds concurrency, avoids same-data duplicate fetches and excludes future observations', async () => {
  const cap=Date.UTC(2026,11,4,22);
  const items = Array.from({length:28},(_,index) => ({
    id:index.toString(16).padStart(24,'0'),fleaEligible:true,conditionSensitive:false,
    price:10_000,averagePrice:12_000,lastOfferCount:20,updatedAt:new Date(cap).toISOString(),
  }));
  const points=[1,2,3].map(offset=>({time:cap-offset*day,price:13000,low:12500}));
  const data = {source:{mode:'pve'},items,priceHistory:{[items[0].id]:points}};
  let calls=0, active=0, max=0;
  const fetcher = async url => {
    assert.match(url,/^https:\/\/json\.tarkov\.dev\/pve\/prices\/[a-f0-9]{24}$/);
    calls++; max=Math.max(max,++active);
    await new Promise(resolve=>setTimeout(resolve,2)); active--;
    return Response.json({data:[{timestamp:cap,priceMin:11_000,price:12_000},{timestamp:cap+1,price:500}]});
  };
  const history=await enrichDiscountHistory(data,{fetcher,limit:8});
  assert.equal(calls,7);
  assert.equal(max,3);
  assert.equal(Object.keys(history).length,7);
  assert.deepEqual(history[items[1].id],[{time:cap,low:11000,price:12000}]);
  await enrichDiscountHistory(data,{fetcher,limit:8});
  assert.equal(calls,7);
  const controller=new AbortController(); controller.abort();
  assert.deepEqual(await enrichDiscountHistory(data,{fetcher,signal:controller.signal,limit:24}),{});
  assert.equal(calls,7);
  const isolated = {...data, source:{mode:'regular'}};
  const failed = async () => { throw new Error('Offline'); };
  assert.deepEqual((await loadPriceHistory(isolated,items[0].id,{fetcher:failed})).points,points);
  assert.equal((await loadPriceHistory(isolated,items[1].id,{fetcher:failed})).source,'unavailable');
});

test('a past seasonal profile gets only its own dated local observations', async () => {
  const id='1234567890abcdef00000000', stop=Date.UTC(2024,0,1);
  const data={source:{mode:'seasonal',season:{id:'ended',start:stop-day,end:stop}},
    items:[{id,fleaEligible:true,updatedAt:new Date(stop-1).toISOString()}],
    priceHistory:{[id]:[{time:stop-10,price:100,low:90},{time:stop-2*day,price:200,low:190}]}};
  let fetched=false;
  const history=await loadPriceHistory(data,id,{fetcher:async()=>{fetched=true;}});
  assert.equal(fetched,false);
  assert.deepEqual(history.points,[{time:stop-10,price:100,low:90}]);
});

test('signed grants are distinct by lifecycle stage, including negative values and absent arrays', () => {
  assert.deepEqual(questStanding({startRewards:{traderStanding:[{trader:'a',standing:.1}]},
    finishRewards:{traderStanding:[{trader:'a',standing:.2},{trader:'b',standing:-.2}]},
    failureOutcome:{traderStanding:[{trader:'b',standing:-.15}]}}).traderStandingRewards,[
    {stage:'start',traderId:'a',value:.1},{stage:'finish',traderId:'a',value:.2},
    {stage:'finish',traderId:'b',value:-.2},{stage:'failure',traderId:'b',value:-.15},
  ]);
  assert.deepEqual(questStanding({startRewards:{traderStanding:[]},failureOutcome:{traderStanding:[{trader:''}]}}),
    {traderStandingRewards:[],missingStandingStages:['finish','failure']});
  assert.deepEqual(loyaltyRows({t:{id:'t',levels:[{level:2,requiredReputation:0}]}},{t:'Trader'}).t.levels,
    [{level:2,requiredPlayerLevel:null,requiredReputation:0,requiredCommerce:null}]);
});

test('official Kord closure applies to the two observed feed revisions without changing other seasons', () => {
  for (const end of [1796634039000,1796644839000]) {
    const schedule = seasonSchedule({id:KORD_SEASON_ID,end});
    assert.equal(schedule.end,KORD_FINALE_END);
    assert.equal(schedule.endSource,KORD_FINALE_URL);
    assert.ok(Date.parse('2026-12-07T09:01Z') < schedule.end && Date.parse('2026-12-07T11:59:59Z') < schedule.end);
    assert.equal(Date.parse('2026-12-07T12:00Z'),schedule.end);
    assert.equal(seasonSchedule({id:'next',end}).end,end);
  }
  assert.equal(seasonSchedule({id:KORD_SEASON_ID,end:100}).end,100);
});

for (const mode of Object.keys(MODES)) {
  test(mode + ' bundled market, earning rules and signed reputation work without the network',async () => {
    const url=new URL('../public/data/'+snapshotFile(mode),import.meta.url);
    const data=JSON.parse(gunzipSync(await readFile(url)));
    const gpu=data.items.find(row=>row.slug==='graphics-card');
    const btc=data.items.find(row=>row.slug==='physical-bitcoin');
    assert.ok(Date.parse(data.source.fetchedAt) >= Date.parse(data.source.updatedAt),
      'the last market retrieval cannot predate the provider revision it contains');
    assert.equal(data.fleaMarket.foundInRaidRequired,false);
    assert.equal(gpu.minFleaLevel,40);
    assert.equal(btc.fleaEligible,false);
    assert.ok(gpu.price>0 && gpu.low24hPrice>0 && gpu.high24hPrice>=gpu.low24hPrice);
    assert.ok(Object.keys(data.priceHistory).length>=20);
    assert.ok(data.priceHistory[gpu.id].every(point=>point.time<=Date.parse(gpu.updatedAt)));
    assert.ok(data.items.some(row=>row.buyOffers.some(offer=>offer.traderId && offer.taskUnlock && offer.buyLimit>0)));
    const prapor=Object.values(data.traderLoyalty).find(t=>t.name==='Prapor');
    assert.deepEqual(prapor.levels.find(t=>t.level===2),{level:2,requiredPlayerLevel:6,requiredReputation:.7,requiredCommerce:0});
    assert.equal(Object.values(data.traderLoyalty).find(t=>t.name==='Peacekeeper').currency,'USD');
    assert.ok(data.quests.some(q=>q.traderStandingRewards.some(r=>r.value>0)));
    if (mode!=='seasonal') assert.ok(data.quests.some(q=>q.traderStandingRewards.some(r=>r.value<0)));
    assert.ok(data.quests.every(q=>Array.isArray(q.traderStandingRewards)));
    assert.equal(data.traderLoyaltySource.mode,mode);
    if (mode==='seasonal') {
      assert.equal(data.source.season.end,KORD_FINALE_END);
      assert.equal(data.traderLoyaltySource.seasonId,data.source.season.id);
      assert.equal(data.traderLoyaltySource.status,'pre-event');
      assert.equal(data.traderLevelFloors['54cb50c76803fa8b248b4571'][2],0);
    }
  });
}

test('native cash offers retain only the matching item, tier and trader reward stages',() => {
  const raw={id:'i',buyFromTrader:[{trader:'t',price:100,priceRUB:100,currency:'RUB',minTraderLevel:2,taskUnlock:'q'}]};
  const match={trader:'t',item:'i',level:2};
  const tasks={q:{startRewards:{offerUnlock:[{...match,level:3},{...match,trader:'other'},match]},
    finishRewards:{offerUnlock:[{...match,item:'different'}]},failureOutcome:{offerUnlock:[match]}}};
  const [offer]=itemMarket(raw,{t:'Trader'},rules,tasks).buyOffers;
  assert.deepEqual(offer.unlockStages,['start','failure']);
  assert.deepEqual(offerQuestRule(offer),{action:'Accept or fail',states:['active','completed','failed']});
  assert.deepEqual(itemMarket(raw,{},rules,{q:{startRewards:{offerUnlock:{}}}}).buyOffers[0].unlockStages,[]);
});

test('supplemental cash unlocks require exact, unique and comparable cash offers, with barter ambiguity preserved',async () => {
  const {cashRewardIndex,purchasePaths}=await import('../src/market-data.js');
  const offer={trader:'t',price:100,priceRUB:100,currency:'RUB',minTraderLevel:2,taskUnlock:null};
  const reward={trader:'t',level:2,item:'i',count:1,contains:[],attributes:[]};
  const tasks={a:{finishRewards:{offerUnlock:[reward]}},b:{startRewards:{offerUnlock:[reward]}}};
  const run=(rows,barters,table=tasks)=>itemMarket({id:'i',buyFromTrader:rows},{t:'Shop'},rules,table,cashRewardIndex(table,barters,'regular')).buyOffers[0];
  const proven=run([offer],[]);
  assert.deepEqual(purchasePaths(proven).map(p=>[p.taskUnlock,p.unlockStages]),[['a',['finish']],['b',['start']]]);
  for(const uncertain of [run([offer],null),run([offer],[{offeredItem:{item:'i'},trader:'t',minTraderLevel:2}]),
    run([offer,{...offer,price:50,priceRUB:50}],[]),run([offer],[],{a:{finishRewards:{offerUnlock:[{...reward,contains:[{item:'extra'}]}]}}})]) {
    assert.equal(uncertain.unlockUnverified,true);
    assert.deepEqual(purchasePaths(uncertain),[]);
  }
  const exact=run([{...offer,taskUnlock:'a'}],[{offeredItem:{item:'i'},trader:'t',minTraderLevel:2}]);
  assert.deepEqual(purchasePaths(exact).map(p=>p.taskUnlock),['a']);
  assert.deepEqual(run([{...offer,taskUnlock:'a'}],[],{a:{finishRewards:{offerUnlock:[{...reward,level:3}]}}}).unlockStages,[]);
});
