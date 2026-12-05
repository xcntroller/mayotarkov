import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { allocateHoldings, createKeepSellPlanner } from '../src/keep-sell.js';
import { makeCompanionPack } from '../src/desktop-companion.js';
import { renderKeepSell, bindKeepSell } from '../src/keep-sell-view.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import story from '../src/story-chapters.json' with {type:'json'};
import { renderItem, bindEconomy } from '../src/economy.js';
import { esc, icon, formatMoney } from '../src/ui.js';
import { traderProgress } from '../src/quest-milestones.js';

const now=Date.parse('2026-12-05T16:00:00Z'), iso=new Date(now).toISOString();
const need=(role,qty,foundInRaid,extras={})=>({role,count:qty,foundInRaid,itemIds:['x'],...extras});
const objective=(id,rule,extras={})=>({id,description:id,itemNeeds:[rule],...extras});
const q=(id,objectives)=>({id,name:id,objectives});
function fixture() {
  const x={id:'x',slug:'bolts',name:'Bolts',shortName:'Bolts',category:'Materials',price:100000,basePrice:100000,lastOfferCount:2,
    updatedAt:iso,fleaEligible:true,minFleaLevel:15,types:[],conditionSensitive:false,
    buyOffers:[{vendor:'A',traderId:'a',price:25000,taskUnlock:'u'}],
    sellOffers:[{traderId:'b',vendor:'B',price:110000,nativePrice:110000,currency:'RUB'},{traderId:'a',vendor:'A',price:70000,nativePrice:70000,currency:'RUB'}]};
  const station={id:'s',name:'Workbench',slug:'workbench',levels:[1,2,3].map(n=>({level:n,itemRequirements:[{id:'m'+n,itemId:'x',count:n,foundInRaid:n===3}]}))};
  return {route:'items',mode:'regular',state:{level:16,activeQuests:['Shortage'],hideoutPins:['s/1','s/3'],watchlist:[]},
    data:{items:[x,{id:'y',name:'Alternative'}],quests:[q('Shortage',[objective('a',need('find',3,true)),objective('b',need('handover',3,true))]),
      q('Later',[objective('z',need('handover',4,false))])],hideoutStations:[station],
      source:{mode:'regular',status:'live',updatedAt:iso},fleaMarket:{enabled:true,foundInRaidRequired:false,minPlayerLevel:15,sellOfferFeeRate:.05,sellRequirementFeeRate:.05}},
    traderProgress:new Map([['a',{accessible:true,level:2}],['b',{accessible:false,level:0}]]),esc,icon,formatMoney};
}
test('active batches, installed stations, exact pins, and checked or completed objectives update the reservation',()=>{
  const ctx=fixture(), item=()=>createKeepSellPlanner(ctx,now).advice('x');
  assert.deepEqual(item().reserve,{foundInRaid:6,any:1,unverified:0,total:7});
  assert.equal(item().future.total,6);assert.equal(item().all.total,13);
  ctx.state.completedObjectives={Shortage:['a']};assert.equal(item().reserve.total,7);
  ctx.state.completedObjectives.Shortage.push('b');assert.equal(item().reserve.total,4);
  ctx.state.hideoutLevels={s:2};assert.equal(item().reserve.total,3);
  ctx.state.hideoutLevels.s=3;ctx.state.completedQuests=['Later'];assert.equal(item().all.total,0);
});

test('a partial quest handover releases exactly those copies from the stash reserve', () => {
  const ctx=fixture();
  ctx.data.hideoutStations=[];
  ctx.state.objectiveCounts={Shortage:{a:2,b:1}};
  const advice=createKeepSellPlanner(ctx,now).advice('x',{foundInRaid:3,ordinary:0});
  assert.equal(advice.reserve.foundInRaid,2);
  assert.equal(advice.reserve.total,2);
});
test('reusable needs take the highest concurrent count; matching option groups, unlisted quantities, and branches stay optional',()=>{
  const ctx=fixture();ctx.data.hideoutStations=[];ctx.state.activeQuests=['q','q2'];
  ctx.data.quests=[q('q',[objective('t1',need('use',3,true,{consumed:false})),objective('t2',need('use',4,false,{consumed:false})),
    objective('hand',need('handover',1,false)),objective('choice',need('handover',7,false,{itemIds:['x','y']})),
    objective('branch',need('handover',3,true),{endingId:'ending'}),objective('none',need('handover',null,false))]),
    q('q2',[objective('t3',need('use',2,true,{consumed:false}))])];
  const a=createKeepSellPlanner(ctx,now).advice('x');
  assert.deepEqual(a.reserve,{total:5,foundInRaid:3,any:2,unverified:0});assert.equal(a.reasonCounts.conditional,3);
  assert.match(a.reasons.find(r=>r.count===7).note,/2 eligible items/);assert.equal(a.stock,null);
});
test('unverified origin or FiR rules protect potential qualifying copies, and ordinary-only stacks remain separate',()=>{
  const reserve={total:6,foundInRaid:3,any:2,unverified:1};
  const known=allocateHoldings(reserve,{foundInRaid:1,ordinary:6,unknown:3});
  assert.deepEqual(known.keep,{foundInRaid:1,ordinary:2,unknown:3,total:6});
  assert.deepEqual(known.surplus,{foundInRaid:0,ordinary:4,unknown:0,total:4});
  assert.equal(known.verifyFiR,2);assert.equal(known.missing,0);
  const ordinary=allocateHoldings(reserve,{ordinary:10});assert.equal(ordinary.surplus.ordinary,7);assert.equal(ordinary.missing,3);
  assert.equal(allocateHoldings(reserve,{}),null);assert.equal(allocateHoldings(reserve,{ordinary:-1}),null);
  assert.equal(allocateHoldings(reserve,{foundInRaid:0}).missing,6);
});
test('chooses the accessible trader, uses true posting fee, handles archive, level, ban, FiR and unavailable quote',()=>{
  const ctx=fixture(), sale=()=>createKeepSellPlanner(ctx,now).summary('x').sale;
  assert.equal(sale().trader.vendor,'A');assert.equal(sale().flea.fee,10000);assert.equal(sale().flea.net,90000);
  assert.equal(sale().flea.quality,'Recent scan');assert.ok(sale().flea.access);
  ctx.state.level=1;assert.equal(sale().flea.access,false);assert.equal(sale().flea.reason,'PMC level 15');
  ctx.state.level=30;ctx.data.fleaMarket.foundInRaidRequired=true;assert.equal(sale().flea.reason,'FiR copies only');
  ctx.data.items[0].types=['noFlea'];assert.equal(sale().flea.access,false);ctx.data.items[0].types=[];
  ctx.data.fleaMarket.sellOfferFeeRate=null;assert.equal(sale().flea.access,false);assert.equal(sale().flea.net,null);
  ctx.readOnly=true;assert.equal(sale().trader,null);
});
test('a stale opposite-faction hand-in cannot unlock a quest-specific trader payment', () => {
  const ctx=fixture();
  ctx.data.quests.push({...q('offer',[]),faction:'USEC'});
  ctx.data.items[0].sellOffers.find(offer => offer.traderId === 'a').taskUnlock = 'offer';
  ctx.state.completedQuests=['offer'];
  ctx.state.faction='BEAR';
  assert.equal(createKeepSellPlanner(ctx,now).summary('x').sale.trader,null);
  ctx.state.faction='USEC';
  assert.equal(createKeepSellPlanner(ctx,now).summary('x').sale.trader.vendor,'A');
});
test('real Shortage reserves three FiR Salewas, accepts extra ordinary copies and clears after handover in every mode',()=>{
  for (const mode of ['regular','pve','seasonal']) {
    const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/snapshot'+(mode==='regular'?'':'-'+mode)+'.json.gz',import.meta.url))));
    const shortage=data.quests.find(q=>q.slug==='shortage'),salewa=data.items.find(i=>i.slug==='salewa-first-aid-kit');
    const state={activeQuests:[shortage.id],level:1};const ctx={data,state,mode,traderProgress:traderProgress(data,state)};
    let planner=createKeepSellPlanner(ctx,Date.parse(data.source.updatedAt)),result=planner.advice(salewa.id,{foundInRaid:3,ordinary:1});
    assert.ok(result.reserve.foundInRaid>=3);assert.ok(result.stock.keep.foundInRaid>=3);
    const reason=result.reasons.find(r=>r.id===shortage.id);assert.equal(reason.count,3);assert.equal(reason.fiR,'required');
    const summary=planner.summary(salewa.id);assert.ok(summary.reasons.length<=6);assert.equal(summary.stock,null);
    state.completedQuests=[shortage.id];planner=createKeepSellPlanner(ctx,Date.parse(data.source.updatedAt));
    assert.ok(!planner.advice(salewa.id).reasons.some(r=>r.id===shortage.id));
  }
});
test('item detail calculator uses recorded stock, toggles future plans and displays the actual unlock link',async()=>{
  const win=new Window(),root=win.document.body,ctx=fixture();ctx.state.materialStock={x:{total:9,fir:6}};
  root.innerHTML=renderItem(ctx,'x');bindEconomy(ctx,root);
  const text=()=>root.querySelector('[data-ks-result]').textContent;
  assert.match(text(),/Reserve 7/);assert.match(text(),/2 extra/);
  const input=root.querySelector('[data-ks-count=ordinary]');input.value='8';input.dispatchEvent(new win.Event('input',{bubbles:true}));
  assert.match(text(),/7 extra/);const select=root.querySelector('[data-ks-scope]');select.value='all';select.dispatchEvent(new win.Event('change',{bubbles:true}));
  assert.match(text(),/Reserve 13/);assert.match(text(),/1 extra/);
  assert.deepEqual(ctx.state.materialStock.x,{total:9,fir:6});
  assert.equal(root.querySelector('a[href^="#quests/unlock"]').getAttribute('href'),'#quests/unlock?item=x');
  await win.happyDOM.abort();
});
test('source-listed active access keys are optional reusable equipment and disappear with their objective',()=>{
  const ctx=fixture();ctx.data.hideoutStations=[];
  ctx.data.quests=[q('Shortage',[{id:'door',raid:{keyGroups:[['x','y']]}}])];
  let advice=createKeepSellPlanner(ctx,now).advice('x');assert.equal(advice.reserve.total,0);assert.equal(advice.reasonCounts.conditional,1);
  assert.match(advice.reasons[0].note,/keys for access/);ctx.state.completedObjectives={Shortage:['door']};
  advice=createKeepSellPlanner(ctx,now).advice('x');assert.equal(advice.reasonCounts.conditional,0);
});
test('seasonal market modifier, quote regime, sale cutoff and preset-specific uncertainty are visible to the scanner',()=>{
  const ctx=fixture();
  ctx.mode=ctx.data.source.mode='seasonal';ctx.data.source.season={id:'69e232a764dfe95549003f0f',name:'Kord Breach',start:now-86400000*20,end:Date.parse('2026-12-07T12:00Z')};
  ctx.state.level=1;ctx.state.seasonalNoFlea=true;const sale=(at=now)=>createKeepSellPlanner(ctx,at).summary('x').sale;
  assert.equal(sale().flea.access,false);assert.equal(sale().trader.vendor,'B');
  ctx.state.seasonalNoFlea=false;assert.equal(sale().flea.access,true);
  ctx.data.items[0].updatedAt='2026-12-04T11:00:00Z';assert.equal(sale().flea.access,false);
  assert.equal(sale(ctx.data.source.season.end).trader,null);
  ctx.data.items[0].types=['preset'];assert.match(sale().flea.reason,/exact preset/);
});

test('future access on all three bundled level-10 profiles reaches the export and the selected web plan',async()=>{
  for (const mode of ['regular','pve','seasonal']) {
    const data=withTaskCatalog(JSON.parse(gunzipSync(readFileSync(new URL('../public/data/snapshot'+(mode==='regular'?'':'-'+mode)+'.json.gz',import.meta.url)))),story);
    const state={level:10,faction:'USEC',edition:'standard',completedQuests:[],activeQuests:[]};
    const ctx={data,state,mode};
    const examples=[
      ['6761a6f90575f25e020816a4','675c047fa46173572a0bd878','675c04b3fc6b273a36ed294a'],
      ['679bab714e9ca6b3d80586b4','67a09761e720611a6a01f288','67a0e4e64cb065811d95c6d9'],
    ];
    const pack=makeCompanionPack(ctx,Date.parse(data.source.updatedAt));
    for (const [keyId,questId] of examples) {
      const row=pack.items.find(i=>i.id===keyId).advice;
      assert.deepEqual([row.reasonCounts.conditionalNow,row.reasonCounts.conditionalFuture,row.all.total],[0,1,0]);
      const use=row.reasons.find(r=>r.id===questId);
      assert.equal(use.nearTerm,false);
      assert.match(use.note,/Future quest/);
    }
    const [keyId,questId,objectiveId]=examples[0];
    const win=new Window(),root=win.document.body;
    root.innerHTML=renderKeepSell(ctx,keyId);bindKeepSell(ctx,root);
    const result=root.querySelector('[data-ks-result]'),scope=root.querySelector('[data-ks-scope]');
    assert.match(result.textContent,/No required reserve/);
    assert.doesNotMatch(root.querySelector('[data-ks-sources]').textContent,/Shipment Tracking/);
    scope.value='all';scope.dispatchEvent(new win.Event('change',{bubbles:true}));
    assert.match(result.textContent,/Review before selling/);
    assert.match(root.querySelector('[data-ks-sources]').textContent,/Future conditional uses[\s\S]*Shipment Tracking/);
    await win.happyDOM.abort();
    state.activeQuests=[questId];
    let row=createKeepSellPlanner(ctx,now).summary(keyId);
    assert.deepEqual([row.reasonCounts.conditionalNow,row.reasonCounts.conditionalFuture],[1,0]);
    state.completedObjectives={[questId]:[objectiveId]};
    row=createKeepSellPlanner(ctx,now).summary(keyId);
    assert.equal(row.reasonCounts.conditional,0);
  }
});

test('wrong faction, impossible outcomes, archived events and wrong modes cannot protect a future quest key',()=>{
  const ctx=fixture(),keyed=id=>q(id,[{id:id+'-obj',raid:{keyGroups:[['x']]}}]);
  ctx.data.hideoutStations=[];
  ctx.state={level:10,faction:'USEC',edition:'standard',failedQuests:['failed']};
  ctx.data.quests=[{...keyed('bear'),faction:'BEAR'},keyed('failed'),
    {...keyed('downstream'),requirements:[{id:'failed',statuses:['complete']}]},
    {...keyed('wrong-mode'),gates:{modes:['pve']}},
    {...keyed('archived'),kind:'event',eventId:'old'}];
  ctx.data.events=[{id:'old',startsAt:'2020-01-01',endsAt:'2020-02-01'}];
  assert.equal(createKeepSellPlanner(ctx,now).summary('x').reasonCounts.conditionalFuture,0);
});

test('item detail offers a specific active sale only from eligible extras after future hand-ins', async () => {
  const win=new Window(),root=win.document.body,ctx=fixture();
  ctx.data.hideoutStations=[];
  ctx.data.quests=[q('Order',[objective('a',need('sell',4,true),{description:'Sell Bolts to Mechanic'})]),
    q('Handover',[objective('b',need('handover',1,true))]),
    q('General',[objective('c',need('sell',50,false),{description:'Sell any items to Prapor'})])];
  ctx.state.activeQuests=['Order','General'];
  root.innerHTML=renderKeepSell(ctx,'x');bindKeepSell(ctx,root);
  const result=()=>root.querySelector('[data-ks-result]').textContent;
  function enter(kind,n) {const field=root.querySelector(`[data-ks-count=${kind}]`);field.value=String(n);field.dispatchEvent(new win.Event('input',{bubbles:true}));}
  enter('ordinary',5);enter('foundInRaid',1);
  assert.doesNotMatch(result(),/Sell Bolts|Prapor/);
  enter('foundInRaid',2);
  assert.match(result(),/Sell Bolts to Mechanic · Order · up to 1 surplus copy/);
  assert.doesNotMatch(root.querySelector('[data-ks-sources]').textContent,/Order|General/);
  await win.happyDOM.abort();
});
