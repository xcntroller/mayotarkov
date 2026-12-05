import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeBarters } from '../src/barter-data.js';
import { purchaseComparison } from '../src/purchase-comparison.js';
import { renderPurchaseComparison } from '../src/purchase-comparison-view.js';
import { esc } from '../src/ui.js';

const now=Date.parse('2026-12-06T14:00Z'), day=86400000, stamp=new Date(now-60000).toISOString();
const offer=(price,extra={})=>({traderId:'t',vendor:'Therapist',level:1,price,nativePrice:price,currency:'RUB',buyLimit:10,restockAmount:100,...extra});
const item=(id,price,buyOffers=[],extra={})=>({id,name:id,price,buyOffers,updatedAt:stamp,fleaEligible:true,minFleaLevel:15,conditionSensitive:false,lastOfferCount:30,...extra});
const recipe=(inputs,extra={})=>({id:'b',itemId:'Product',count:2,traderId:'t',vendor:'Therapist',level:1,buyLimit:1,restockAmount:100,outputAttributes:{},unlockStages:[],inputs:inputs.map(([itemId,count,attributes={}])=>({itemId,count,attributes})),...extra});
const character=({mode='regular',season,state={},barter,items=[item('Product',200,[offer(150)]),item('Component',100,[offer(80)])],source={}}={})=>({
  mode,state:{level:30,completedQuests:[],...state},
  data:{source:{mode,updatedAt:stamp,fetchedAt:stamp,status:'live',...(season&&{season}),...source},
    items,quests:[{id:'q',name:'Gate'}],barters:[barter||recipe([['Component',2]])],
    barterSource:{mode,updatedAt:stamp,...(season&&{seasonId:season.id})},fleaMarket:{enabled:true,minPlayerLevel:15}},
  traderProgress:new Map([['t',{accessible:true,level:4}]]),availability:new Map(),esc
});
const run=ctx=>purchaseComparison(ctx,ctx.data.items[0],now);

test('native recipes retain exact output id, batch, gates and fractional currency metadata',()=>{
  const raw={id:'b',trader:'t',taskUnlock:null,minTraderLevel:1,restockAmount:100,buyLimit:3,requiredItems:[{item:'GP',count:2.15,attributes:{}}],offeredItem:{item:'preset1',baseId:'base',count:25,attributes:{}}};
  const [b]=normalizeBarters({tasks:{tasks:{}},barters:[raw]},{t:'Ref'});
  assert.equal(b.itemId,'preset1');assert.equal(b.count,25);assert.equal(b.inputs[0].count,2.15);
  assert.equal(b.unlockUnverified,false);
  assert.equal(normalizeBarters({}),null);
  const tasks={q:{finishRewards:{offerUnlock:[{item:'preset1',trader:'t',level:1,count:25,contains:[],attributes:[]}]}}};
  const run=raw=>normalizeBarters({tasks:{tasks},barters:[raw]})[0];
  assert.ok(run(raw).unlockUnverified,'unassigned reward cannot justify an unlocked barter');
  assert.deepEqual(run({...raw,taskUnlock:'q'}).unlockStages,['finish']);
  assert.ok(run({...raw,taskUnlock:'missing'}).unlockUnverified);
});

test('direct and barter routes compare equal batches and include ingredient source limits without recursion',()=>{
  const ctx=character();
  const model=run(ctx);
  assert.equal(model.best.id,'b');assert.equal(model.best.total,160);assert.equal(model.best.unit,80);
  assert.equal(model.best.savings,140);
  assert.equal(model.best.inputs[0].label,'Therapist LL1');
  ctx.data.barters[0]=recipe([['Component',1],['Component',2]]);
  ctx.data.items[1].buyOffers[0].buyLimit=2;
  const limited=run(ctx);
  assert.equal(limited.barters[0].inputs[0].count,3);
  assert.equal(limited.barters[0].total,300,'same ingredient quantities consume the same offer cap');
  ctx.data.items[1].lastOfferCount=0;
  assert.equal(run(ctx).barters[0].unit,null);
  ctx.data.barters[0]=recipe([['Product',1]]);
  assert.equal(run(ctx).barters[0].total,null);
});

test('quest reward stages, recorded completion, access and edition are checked before a barter can lead',()=>{
  const ctx=character({barter:recipe([['Component',1]],{taskUnlock:'q',unlockStages:['finish'],level:3})});
  assert.match(run(ctx).barters[0].gates.join(' '),/Complete Gate/);
  ctx.state.completedQuests=['q'];
  assert.equal(run(ctx).best.id,'b');
  ctx.availability.set('q',{status:'unavailable'});
  assert.equal(run(ctx).best.label,'Therapist LL1');
  ctx.availability.clear();
  ctx.data.barters[0].gameEditions=['edge_of_darkness','eod_tue_edition'];
  ctx.state.edition='standard';
  assert.match(run(ctx).barters[0].gates.join(' '),/Edge of Darkness/);
  ctx.state.edition='edge-of-darkness';
  assert.equal(run(ctx).best.id,'b');
  ctx.traderProgress.get('t').level=1;
  assert.match(run(ctx).barters[0].gates.join(' '),/LL3/);
});

test('no flea, future and stale-season data cannot silently provide usable purchase quotes',()=>{
  const season={id:'new2',name:'UNTAR Control',start:now-day,end:now+day};
  const ctx=character({mode:'seasonal',season,state:{seasonModifiers:['no-flea-market']}});
  assert.equal(run(ctx).direct.find(row=>row.label==='Flea market').gates[0],'No Flea Market modifier');
  ctx.data.barterSource.seasonId='different';
  assert.equal(run(ctx).barters.length,0);
  ctx.data.barterSource.seasonId=season.id;ctx.data.barterSource.updatedAt=new Date(now+1).toISOString();
  assert.equal(run(ctx).known,false);
  ctx.data.barterSource.updatedAt=stamp;ctx.state.seasonModifiers=['third-leg'];
  assert.match(run(ctx).barters[0].gates.join(' '),/Seasonal barter requirements unverified/);
  assert.equal(run(ctx).direct.find(row=>row.label.startsWith('Therapist')).total,143);
  ctx.readOnly=true;
  assert.equal(run(ctx).best,null);
});

test('special-condition and unknown ingredients remain visible as unpriced, including old snapshots',()=>{
  const ctx=character({barter:recipe([['Component',1,{minLevel:20}],['unlisted',1]])});
  const row=run(ctx).barters[0];
  assert.equal(row.total,null);assert.ok(row.gates.length);assert.match(row.inputs[0].gates[0],/Minimum dogtag level 20/);
  ctx.data.barters[0]=recipe([['Component',2.15]]);
  assert.equal(run(ctx).barters[0].unit,null);
  delete ctx.data.barters; assert.equal(run(ctx).known,false);
  assert.equal(run(ctx).best.label,'Therapist LL1');
  assert.match(renderPurchaseComparison(ctx,ctx.data.items[0]),/Barter data unavailable/);
  ctx.data.items[0].conditionSensitive=true;
  assert.match(run(ctx).direct.find(o=>o.label==='Flea market').gates.join(' '),/remaining uses/);
});
