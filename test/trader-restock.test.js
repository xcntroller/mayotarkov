import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { normalizeTraderRestocks } from '../src/trader-data.js';
import { fetchTraderRestocks, restockClock, traderRestockGroups, RESTOCK_FRESHNESS } from '../src/trader-restock.js';
import { bindTraderRestockWatch, renderTraderRestockWatch, refreshTraderRestockClocks } from '../src/trader-restock-view.js';
import { marketState, stonksAnalysis } from '../src/stonks-strategies.js';

const now = Date.parse('2026-12-05T20:00:00Z');
const minute = 60_000;
const iso = value=>new Date(value).toISOString();
const season = {id:'another-season',start:now-720*minute,end:now+720*minute};
const evidence = (mode='regular',observed=now-10*minute,reset=now+45*minute) =>
  normalizeTraderRestocks({trader:{id:'trader',resetTime:iso(reset)}},mode,mode==='seasonal'?season.id:null,iso(observed));

test('only same-mode, dated, fresh future provider reset clocks show countdowns',()=>{
  const market = {source:{mode:'regular'},now,closed:false,modeMismatch:false};
  assert.deepEqual(restockClock(market,evidence(),'trader'),{kind:'upcoming',time:now+45*minute});
  assert.equal(restockClock(market,evidence('pve'),'trader').kind,'unknown');
  assert.equal(restockClock(market,evidence('regular',now-RESTOCK_FRESHNESS-1),'trader').kind,'stale');
  assert.equal(restockClock(market,evidence('regular',now-10*minute,now-minute),'trader').kind,'passed');
  assert.equal(restockClock(market,evidence('regular',now+minute),'trader').kind,'unknown');
  assert.equal(restockClock({...market,closed:true},evidence(),'trader').kind,'unknown');
  const seasonal = {...market,source:{mode:'seasonal',season}};
  assert.equal(restockClock(seasonal,evidence('seasonal'),'trader').kind,'upcoming');
  assert.equal(restockClock(seasonal,evidence('seasonal',season.start-minute),'trader').kind,'unknown');
  assert.equal(restockClock(seasonal,evidence('seasonal',now-minute,season.end),'trader').kind,'unknown');
  assert.equal(restockClock({...seasonal,source:{mode:'seasonal',season:{...season,id:'other'}}},evidence('seasonal'),'trader').kind,'unknown');
  assert.equal(normalizeTraderRestocks({trader:{id:'trader',resetTime:'unknown'}},'regular',null,'invalid'),null);
});

test('refresh uses mode-native feed and refuses a seasonal revision race or undated feed',async()=>{
  const calls = [];
  const fetcher = async (url,opts)=>{
    calls.push(url);
    assert.equal(opts.credentials,'omit');
    const name=url.split('/').at(-1);
    return new Response(JSON.stringify({data:name==='season'?season:{trader:{id:'trader',resetTime:iso(now+minute)}}}),
      {headers:{'last-modified':new Date(now-minute).toUTCString()}});
  };
  assert.equal((await fetchTraderRestocks({source:{mode:'pve'}},fetcher,now)).mode,'pve');
  assert.deepEqual(calls,['https://json.tarkov.dev/pve/traders']);
  calls.length=0;
  assert.equal((await fetchTraderRestocks({source:{mode:'seasonal',season}},fetcher,now)).seasonId,season.id);
  assert.deepEqual(calls,['https://json.tarkov.dev/pvp-season/season','https://json.tarkov.dev/pvp-season/traders','https://json.tarkov.dev/pvp-season/season']);
  let read=0;
  await assert.rejects(()=>fetchTraderRestocks({source:{mode:'seasonal',season}},async(url,opts)=>{
    if (url.endsWith('/season') && ++read===2) return new Response(JSON.stringify({data:{...season,id:'changed'}}));
    return fetcher(url,opts);
  },now),/Season changed/);
  await assert.rejects(()=>fetchTraderRestocks({source:{mode:'regular'}},async()=>new Response(JSON.stringify({data:{trader:{id:'trader',resetTime:iso(now+minute)}}})),now),/date unavailable/);
});

const buy = (id,vendor,overrides={})=>({traderId:id,vendor,price:1000,nativePrice:1000,currency:'RUB',level:1,buyLimit:4,restockAmount:100,...overrides});
function character() {
  const item = (id,name,offers)=>({id,name,category:'Supply',types:[],fleaEligible:true,conditionSensitive:false,
    price:20000,basePrice:8000,averagePrice:20000,updatedAt:iso(now-5*minute),lastOfferCount:10,minFleaLevel:15,buyOffers:offers,sellOffers:[]});
  const items = [
    item('marker','Marker',[buy('trader','Trader'),buy('locked','Locked'),buy('trader','Trader',{price:1,nativePrice:1,level:4})]),
    item('fir','FiR Item',[buy('trader','Trader')]),
    item('later','Later item',[buy('trader','Trader')]),
  ];
  const quest = (id,name,itemId,fir)=>({id,name,kind:'side',objectives:[{id:id+'obj',description:'Hand over',type:'giveItem',
    itemNeeds:[{role:'handover',itemIds:[itemId],count:2,consumed:true,foundInRaid:fir}]}]});
  const quests=[quest('active','Active quest','marker',false),quest('fir-q','FiR quest','fir',true),quest('later-q','Locked quest','later',false)];
  return {mode:'regular',state:{level:30,activeQuests:['active','fir-q'],materialStock:{marker:{total:1,fir:0}}},
    data:{source:{mode:'regular',status:'live',updatedAt:iso(now-minute),fetchedAt:iso(now-minute)},items,quests,
      hideoutStations:[],fleaMarket:{enabled:true,minPlayerLevel:15,foundInRaidRequired:false,sellOfferFeeRate:.05,sellRequirementFeeRate:.05},
      traderLoyalty:{trader:{name:'Trader'},locked:{name:'Locked'}},traderRestocks:evidence()},
    availability:new Map([['active',{status:'active'}],['fir-q',{status:'active'}],['later-q',{status:'blocked'}]]),
    traderProgress:new Map([['trader',{level:1,accessible:true}],['locked',{level:1,accessible:false}]])};
}
test('watch groups only eligible profitable offers and uncovered ordinary active or available quest supplies',()=>{
  const ctx=character();
  const groups=traderRestockGroups(ctx,stonksAnalysis(ctx,now),now);
  assert.deepEqual(groups.map(group=>group.id),['trader']);
  assert.equal(groups[0].profits.get('marker').offer.price,1000);
  assert.deepEqual([...groups[0].supplies.keys()],['marker']);
  assert.equal(groups[0].supplies.get('marker').count,1);
  assert.equal(groups[0].supplies.get('marker').offer.price,1000);
  assert.equal(groups[0].supplies.get('marker').label,'Active quest');
  assert.equal(traderRestockGroups({...ctx,readOnly:true},{rows:[]},now).length,0);
});

test('strict FiR demand reserves recorded FiR items before ordinary purchase shortfalls',()=>{
  const ctx=character();
  ctx.data.quests[1].objectives[0].itemNeeds[0].itemIds=['marker'];
  ctx.state.materialStock.marker={total:2,fir:2};
  const group = traderRestockGroups(ctx,stonksAnalysis(ctx,now),now)[0];
  assert.equal(group.supplies.get('marker').count,2);
  assert.equal(group.supplies.get('marker').label,'Active quest');
});

test('expanded watch updates its countdown in place and does not extrapolate elapsed cycles',async t=>{
  t.mock.method(Date,'now',()=>now);
  const win=new Window(),root=win.document.body;
  t.after(()=>win.happyDOM.abort());
  const ctx=character();
  root.innerHTML=renderTraderRestockWatch();
  bindTraderRestockWatch(ctx,root,stonksAnalysis(ctx,now));
  const panel=root.querySelector('details');
  panel.open=true;
  panel.dispatchEvent(new win.Event('toggle'));
  const clock=root.querySelector('[data-restock-clock]');
  assert.equal(clock.textContent,'45m 00s');
  assert.match(root.textContent,/Active quest/);
  assert.match(root.textContent,/1 uncovered in journal/);
  const controls=root.querySelector('[data-restock-refresh]');
  controls.focus();
  refreshTraderRestockClocks(win.document,now+minute);
  assert.equal(clock.textContent,'44m 00s');
  assert.equal(win.document.activeElement,controls);
  // Suppress remote refresh on this test transition: closed details no longer
  // receive the shared clock tick. The pure clock proves no extrapolation.
  assert.equal(restockClock(marketState(ctx,now+45*minute),ctx.data.traderRestocks,'trader').kind,'passed');
  assert.match(root.textContent,/Stock and your remaining purchase limit are unknown/);
});

test('passed clock requests a new dated observation only while the watch is open',async t=>{
  let time=now, requests=[];
  t.mock.method(Date,'now',()=>time);
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url);
    return new Response(JSON.stringify({data:{trader:{id:'trader',resetTime:iso(time+20*minute)}}}),
      {headers:{'last-modified':new Date(time).toUTCString()}});
  });
  const win=new Window(),root=win.document.body;
  t.after(()=>win.happyDOM.abort());
  const ctx=character();
  ctx.data.traderRestocks=evidence('regular',now-minute,now+minute);
  root.innerHTML=renderTraderRestockWatch();
  bindTraderRestockWatch(ctx,root,stonksAnalysis(ctx,time));
  const panel=root.querySelector('details');
  panel.open=true; panel.dispatchEvent(new win.Event('toggle'));
  assert.equal(root.querySelector('[data-restock-clock]').textContent,'01m 00s');
  time+=minute; refreshTraderRestockClocks(win.document,time);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,['https://json.tarkov.dev/regular/traders']);
  assert.equal(root.querySelector('[data-restock-clock]').textContent,'20m 00s');
  panel.open=false;
  time+=21*minute; refreshTraderRestockClocks(win.document,time);
  assert.equal(requests.length,1);
});

test('rebound watches share the mode refresh and do not reset the automatic retry interval',async t=>{
  let time=now, requests=0, finish;
  t.mock.method(Date,'now',()=>time);
  t.mock.method(globalThis,'fetch',url=>{
    assert.equal(url,'https://json.tarkov.dev/pve/traders');
    requests++;
    return new Promise(resolve=>{finish=()=>resolve(new Response(JSON.stringify({data:{trader:{id:'trader',resetTime:iso(now+minute)}}}),
      {headers:{'last-modified':new Date(now-30*minute).toUTCString()}}));});
  });
  const win=new Window(),root=win.document.body;
  t.after(()=>win.happyDOM.abort());
  const ctx=character();
  ctx.mode='pve';
  ctx.data.source.mode='pve';
  ctx.data.traderRestocks=evidence('pve',now-30*minute,now-minute);
  function mount() {
    root.innerHTML=renderTraderRestockWatch();
    bindTraderRestockWatch(ctx,root,stonksAnalysis(ctx,time));
    const panel=root.querySelector('details');
    panel.open=true; panel.dispatchEvent(new win.Event('toggle'));
    return panel;
  }
  mount();
  assert.equal(requests,1);
  const replacement=mount();
  assert.equal(requests,1,'the replacement observes the existing request');
  assert.equal(replacement.querySelector('[data-restock-refresh]').disabled,true);
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(replacement.querySelector('[data-restock-clock]').textContent,'Clock update needed');
  time+=minute; mount();
  assert.equal(requests,1,'the shared retry interval survives rebinding');
  time+=minute; refreshTraderRestockClocks(win.document,time);
  assert.equal(requests,2);
  finish();
  await new Promise(resolve=>setImmediate(resolve));
});

test('a pre-season clock observation prompts a refresh immediately even when recently dated',async t=>{
  const active={...season,start:now-minute};
  t.mock.method(Date,'now',()=>now);
  let requests=[];
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(url);
    const data=url.endsWith('/season') ? active : {trader:{id:'trader',resetTime:iso(now+30*minute)}};
    return new Response(JSON.stringify({data}),{headers:{'last-modified':new Date(now).toUTCString()}});
  });
  const win=new Window(),root=win.document.body;
  t.after(()=>win.happyDOM.abort());
  const ctx=character();
  ctx.mode='seasonal';
  Object.assign(ctx.data.source,{mode:'seasonal',season:active});
  ctx.data.traderRestocks=evidence('seasonal',now-2*minute);
  root.innerHTML=renderTraderRestockWatch();
  bindTraderRestockWatch(ctx,root,stonksAnalysis(ctx,now));
  const panel=root.querySelector('details');
  panel.open=true; panel.dispatchEvent(new win.Event('toggle'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(requests,['https://json.tarkov.dev/pvp-season/season','https://json.tarkov.dev/pvp-season/traders','https://json.tarkov.dev/pvp-season/season']);
  assert.equal(root.querySelector('[data-restock-clock]').textContent,'30m 00s');
});
