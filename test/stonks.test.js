import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { priceBenchmark, selectStonks, stonksAnalysis } from '../src/stonks-strategies.js';
import { renderStonks, bindStonks } from '../src/stonks.js';

const day = 86_400_000, now = Date.parse('2026-12-05T16:00:00Z');
const iso = time => new Date(time).toISOString();
function offer(traderId,price,extras = {}) {
  return {vendor:traderId,traderId,price,nativePrice:price,currency:'RUB',level:1,...extras};
}
function character({item = {}, rules = {}, source = {}, state = {}, mode = 'regular'} = {}) {
  return {mode,state:{level:35,completedQuests:[],...state},data:{
    fleaMarket:{enabled:true,foundInRaidRequired:false,minPlayerLevel:15,sellOfferFeeRate:.05,sellRequirementFeeRate:.05,...rules},
    source:{status:'live',mode,fetchedAt:iso(now),updatedAt:iso(now-1000),...source},
    items:[{id:'sample',name:'Sample',shortName:'S',category:'Electronics',types:['barter'],fleaEligible:true,minFleaLevel:15,conditionSensitive:false,
      price:80000,averagePrice:100000,basePrice:100000,updatedAt:iso(now-60_000),lastOfferCount:4,
      buyOffers:[offer('Skier',50000)],sellOffers:[offer('Prapor',90000)],...item}],
    quests:[{id:'intro',name:'Introduction'}],priceHistory:{sample:[1,2,3,4].map(ago=>({time:now-ago*day,low:100000}))}},
    traderProgress:new Map([['Skier',{level:2,accessible:true}],['Prapor',{level:1,accessible:true}]])};
}
const find = (result,strategy) => result.rows.find(row=>row.strategy === strategy);
test('equal daily weights resist a dense outlier; only preceding recent dates with lowest asks count',()=>{
  const noisy = Array.from({length:50},(_,i)=>({time:now-day-i,low:900000}));
  const dates = [2,3,4].map(ago=>({time:now-ago*day,low:100000}));
  const points = [...dates,...noisy,...noisy, {time:now, low:1}, {time:now-10*day,low:1}, {time:now-6*day,price:2000}];
  assert.deepEqual(priceBenchmark(points,now),{target:100000,days:4,scans:53});
  assert.equal(priceBenchmark(dates.slice(0,2),now),null);
  assert.equal(priceBenchmark([4,5,6].map(ago=>({time:now-ago*day,low:1})),now),null);
  assert.equal(priceBenchmark(points,now,now - 2*day),null);
});
test('positive unit returns include front-loaded listing taxes and historical evidence',()=>{
  const ctx=character(), analysis=stonksAnalysis(ctx,now);
  const discount=find(analysis,'discount');
  assert.equal(discount.buy,80000); assert.equal(discount.sell,100000); assert.equal(discount.fee,10000);
  assert.equal(discount.margin,10000); assert.equal(discount.roi,10000/90000); assert.equal(discount.actionable,true);
  assert.equal(find(analysis,'trader').sell,80000); assert.equal(find(analysis,'vendor').fee,0);
  assert.equal(find(analysis,'vendor').margin,10000);
  ctx.data.hideoutStations=[{id:'intel',slug:'intelligence-center'}]; ctx.hideoutProgress=new Map([['intel',{level:3}]]);
  assert.equal(find(stonksAnalysis(ctx,now),'discount').fee,7000);
  ctx.state.skillLevels={HideoutManagement:10}; assert.equal(find(stonksAnalysis(ctx,now),'discount').fee,6700);
  ctx.state.skillLevels={HideoutManagement:51}; assert.equal(find(stonksAnalysis(ctx,now),'discount').fee,5500);
  ctx.data.priceHistory={}; assert.equal(find(stonksAnalysis(ctx,now),'discount'),undefined);
  ctx.data.items[0].averagePrice=40000; assert.equal(find(stonksAnalysis(ctx,now),'trader'),undefined);
});
test('mode rules keep FiR-only flips, missing fees, incomparable items and listings without buyers out',()=>{
  for(const rules of [{foundInRaidRequired:true},{foundInRaidRequired:null},{sellOfferFeeRate:null}]) {
    assert.deepEqual(stonksAnalysis(character({rules}),now).rows.map(r=>r.strategy),['vendor']);
  }
  for(const args of [{rules:{enabled:false}},{source:{mode:'pve'}},{item:{fleaEligible:false}},{item:{types:['preset']}},
    {item:{types:['noFlea']}},{item:{conditionSensitive:true}},{item:{price:0}},{item:{lastOfferCount:0}}]) {
    assert.equal(stonksAnalysis(character(args),now).rows.length,0);
  }
  const ctx=character({item:{sellOffers:[offer('Skier',100000,{currency:'USD'})],buyOffers:[offer('Skier',0),offer('Skier',50000,{currency:'GP'})]}});
  assert.deepEqual(stonksAnalysis(ctx,now).rows.map(r=>r.strategy),['discount']);
});
test('prefers an eligible profitable trader, keeps quest and PMC requirements visible for planning',()=>{
  const ctx=character({state:{level:1},item:{buyOffers:[offer('Skier',1000,{taskUnlock:'intro',unlockStages:['finish']}),offer('Prapor',2000,{level:3}),offer('Skier',20000)]}});
  let row=find(stonksAnalysis(ctx,now),'trader');
  assert.equal(row.buy,20000); assert.deepEqual(row.gates,['PMC level 15']);
  ctx.data.items[0].buyOffers.splice(2,1);
  row=find(stonksAnalysis(ctx,now),'trader');
  assert.deepEqual(row.gates,['Complete Introduction','PMC level 15']); assert.equal(row.actionable,false);
  ctx.state.level=15; ctx.state.completedQuests=['intro'];
  assert.equal(find(stonksAnalysis(ctx,now),'trader').actionable,true);
  ctx.data.items[0].minFleaLevel=40;
  assert.deepEqual(find(stonksAnalysis(ctx,now),'trader').gates,['PMC level 40']);
});
test('recent browser cache, thin and stale scans qualify differently; undated and offline data stay research-only',()=>{
  for(const [args,quality] of [
    [{source:{status:'cached',fetchedAt:iso(now-14*60000)}},'Recent scan'],
    [{source:{status:'cached',fetchedAt:iso(now-16*60000)}},'Saved copy'],
    [{source:{status:'snapshot'}},'Saved copy'],[{source:{status:'offline'}},'Offline copy'],
    [{item:{updatedAt:iso(now-7*3600_000)}},'Older scan'],[{item:{updatedAt:'unknown'}},'Date unverified'],
    [{item:{lastOfferCount:null}},'Thin scan'],[{source:{updatedAt:iso(now-2*day)}},'Older scan']]) {
    const row=find(stonksAnalysis(character(args),now),'trader'); assert.equal(row.quality,quality);
    assert.equal(row.actionable,quality==='Recent scan');
  }
});
test('Kord finale has temporary shop and flea access, retains item bans and the character modifier and closes at published time',()=>{
  const season={id:'69e232a764dfe95549003f0f',name:'Kord Breach',start:now-200*day,end:Date.parse('2026-12-07T12:00Z')};
  const ctx=character({mode:'seasonal',source:{season},state:{level:1},item:{minFleaLevel:40,buyOffers:[offer('Skier',10000,{taskUnlock:'intro',level:4})]}});
  const run=()=>stonksAnalysis(ctx,now);
  assert.deepEqual(find(run(),'trader').gates,['Confirm seasonal flea access']);
  ctx.state.seasonalNoFlea=true; assert.equal(find(run(),'trader').actionable,false);
  ctx.state.seasonalNoFlea=false;
  assert.equal(find(run(),'trader').speculative,true);
  assert.deepEqual(find(run(),'trader').gates,[]);
  assert.equal(find(run(),'trader').actionable,false,'unlimited shared shop supply undercuts even a very large posted spread');
  assert.equal(find(run(),'vendor').actionable,true);
  assert.deepEqual(selectStonks(run().rows,{strategy:'all',search:'',access:'all',sort:'rank'}).map(r=>r.strategy),['vendor','trader']);
  assert.equal(find(run(),'discount'),undefined,'pre-finale prices must not set a sale target');
  assert.equal(stonksAnalysis(ctx,season.end).rows.some(row=>row.actionable),false);
  assert.deepEqual(ctx.state.completedQuests,[]); assert.equal(ctx.traderProgress.get('Skier').level,2);
  ctx.data.items[0].updatedAt=iso(now-3*day); assert.equal(run().rows.length,0,'no crossing market regimes');
  ctx.data.source.season={...season,id:'new-season'}; assert.ok(find(run(),'trader').gates.includes('PMC level 40'));
});
test('budget includes the upfront fee, and text, accessible, strategy and ROI filters compose',()=>{
  const all=stonksAnalysis(character(),now).rows;
  const filters={strategy:'discount',search:'sample',budget:'89999',sort:'roi',access:'actionable'};
  assert.deepEqual(selectStonks(all,filters),[]);
  filters.budget='90000'; assert.equal(selectStonks(all,filters)[0].strategy,'discount');
  filters.search='another'; assert.equal(selectStonks(all,filters).length,0);
  assert.equal(selectStonks(stonksAnalysis(character({state:{level:1}}),now).rows,{...filters,search:''}).length,0);
});
test('listing sorts order observed offers in both directions and retain unreported rows last',()=>{
  const base=stonksAnalysis(character(),now).rows.find(row=>row.strategy==='trader');
  const offers=[null,12,2].map(n=>({...base,item:{...base.item,lastOfferCount:n}}));
  const order=sort=>selectStonks(offers,{strategy:'all',search:'',access:'all',sort}).map(row=>row.item.lastOfferCount);
  assert.deepEqual(order('listingsHigh'),[12,2,null]);
  assert.deepEqual(order('listingsLow'),[2,12,null]);
});
test('all bundled mode snapshots support a useful level-one desk with real item references',()=>{
  for(const mode of ['regular','pve','seasonal']) {
    const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/snapshot'+(mode==='regular'?'':'-'+mode)+'.json.gz',import.meta.url))));
    const a=stonksAnalysis({mode,data,state:{level:1}},Date.parse(data.source.updatedAt)+60_000);
    assert.ok(a.totals.trader>0 && a.totals.vendor>0);
    if(mode!=='seasonal') assert.ok(a.totals.discount>0);
    assert.ok(a.rows.every(row=>!row.actionable && row.margin>0 && row.item.id));
  }
});
test('desk search, strategy selection, details, cash budget and item actions work without live network',async()=>{
  const win=new Window(),root=win.document.body; let opened='',refresh=0;
  const ctx={...character({source:{status:'snapshot'}}),openItem:id=>{opened=id;},refreshMarket:async()=>{refresh++;}};
  root.innerHTML=renderStonks(ctx); bindStonks(ctx,root);
  root.querySelector('[data-st-strategy=discount]').click();
  assert.equal(root.querySelectorAll('.st-signal').length,1);
  const expand=root.querySelector('[data-st-expand]'); expand.click(); assert.equal(expand.getAttribute('aria-expanded'),'true');
  assert.match(root.querySelector('.st-details').textContent,/4 days · 4 scans/);
  assert.equal(root.querySelector('.st-details a[href$="/prices/sample"]').textContent.trim(),'Price history');
  assert.equal(root.querySelector('.st-details a[href$="/regular/items"]'),null);

  root.querySelector('[data-st-item]').click();assert.equal(opened,'sample');
  const budget=root.querySelector('[data-st-budget]');budget.value='85000';budget.dispatchEvent(new win.Event('input',{bubbles:true}));
  assert.match(root.textContent,/No matching opportunities/);
  budget.value='';budget.dispatchEvent(new win.Event('input',{bubbles:true}));
  const input=root.querySelector('[data-st-search]');input.value='bad';input.dispatchEvent(new win.Event('input',{bubbles:true}));
  assert.equal(root.querySelectorAll('.st-signal').length,0);root.querySelector('[data-st-refresh]').click();assert.equal(refresh,1);
  await win.happyDOM.abort();
});
test('the Kord snapshot AN/PEQ-15 spread remains discoverable without leading accessible cash-outs',()=>{
  const id='68bedc0365e7dcf94f0cb0fc';
  // Recreate the dated Dec 4 observation independently of future snapshot refreshes.
  const moment=Date.parse('2026-12-04T22:42:00Z');
  const ctx=character({mode:'seasonal',state:{seasonalNoFlea:false},source:{updatedAt:iso(moment-60_000),fetchedAt:iso(moment),season:{
    id:'69e232a764dfe95549003f0f',name:'Kord Breach',start:now-200*day,end:Date.parse('2026-12-07T12:00Z')}},
    item:{id,name:'L3Harris AN/PEQ-15 tactical device (Black)',price:999999,averagePrice:1000000,basePrice:19137,
      lastOfferCount:2,updatedAt:iso(moment-14*60_000),buyOffers:[offer('Peacekeeper',36,{currency:'USD',nativePrice:2,level:3})],sellOffers:[]}});
  const result=stonksAnalysis(ctx,moment);
  const row=find(result,'trader');
  assert.equal(row.margin,398484); assert.ok(row.speculative && !row.actionable);
  assert.deepEqual(selectStonks(result.rows,{strategy:'all',access:'actionable',sort:'rank',search:''}),[]);
});
test('seasonal modifier can be confirmed, blocked and cleared; archives keep the control read-only',async t=>{
  t.mock.method(Date,'now',()=>now);
  const win=new Window(),root=win.document.body;
  const season={id:'69e232a764dfe95549003f0f',name:'Kord Breach',start:now-20*day,end:now+2*day};
  const ctx=character({mode:'seasonal',source:{season,status:'snapshot'}});
  ctx.update=patch=>Object.assign(ctx.state,patch);
  const mount=()=>{root.innerHTML=renderStonks(ctx);bindStonks(ctx,root);return root.querySelector('[data-st-modifier]');};
  for(const [option,value] of [['off',false],['on',true],['unknown',null]]) {
    let select=mount();select.value=option;select.dispatchEvent(new win.Event('change',{bubbles:true}));
    assert.equal(ctx.state.seasonalNoFlea,value);
    select=mount();assert.equal(select.value,option);
  }
  ctx.readOnly=true;assert.ok(mount().disabled);
  await win.happyDOM.abort();
});
test('Stonks remembers the seasonal notice display separately from character and market rules',async t=>{
  t.mock.method(Date,'now',()=>now);
  const win=new Window(),root=win.document.body;
  t.after(()=>win.happyDOM.abort());
  const season={id:'69e232a764dfe95549003f0f',name:'Kord Breach',start:now-day,end:now+day};
  const ctx=character({mode:'seasonal',source:{season,status:'snapshot'},state:{seasonalNoFlea:true}});
  const profile=structuredClone(ctx.state);
  function mount(character) {
    root.innerHTML=renderStonks(character);
    bindStonks(character,root);
    return root.querySelector('[data-st-toggle-notice]');
  }
  let toggle=mount(ctx);
  const notice=()=>root.querySelector('#st-season-notice');
  assert.equal(toggle.getAttribute('aria-controls'),notice().id);
  assert.equal(notice().hidden,false);
  toggle.click();
  assert.equal(notice().hidden,true);
  assert.equal(toggle.textContent,'Show seasonal notice');
  assert.equal(toggle.getAttribute('aria-expanded'),'false');
  assert.deepEqual(ctx.state,profile);
  assert.equal(mount(character()),null);
  assert.equal(mount(character({mode:'pve'})),null);
  ctx.readOnly=true;
  toggle=mount(ctx);
  assert.equal(notice().hidden,true);
  toggle.click();
  assert.equal(root.querySelector('[data-st-modifier]').value,'on');
  assert.equal(root.querySelector('[data-st-modifier]').disabled,true);
  assert.equal(toggle.getAttribute('aria-expanded'),'true');
  ctx.data.source.season={...season,id:'next',name:'UNTAR Control'};
  toggle=mount(ctx);
  assert.equal(notice().hidden,false);
  assert.ok(notice().querySelector('a[href="#modifiers"]'));
  toggle.click();
  mount(ctx);
  assert.equal(notice().hidden,true);
  assert.match(root.textContent,/Season archive/);
});
test('candidate history enriches an open desk without blocking initial results or mutating the source dataset',async t=>{
  t.mock.method(Date,'now',()=>now);
  const win=new Window(),root=win.document.body, id='123456789012345678901234';
  const ctx=character({item:{id}});ctx.characterKey=t.name;ctx.data.priceHistory={};
  let settle;
  t.mock.method(globalThis,'fetch',async()=>{await new Promise(resolve=>{settle=resolve;});return new Response(JSON.stringify({
    data:[1,2,3,4].map(ago=>({timestamp:now-ago*day,priceMin:100000,price:105000}))
  }));});
  root.innerHTML=renderStonks(ctx);bindStonks(ctx,root);
  const count=()=>root.querySelector('[data-st-strategy=discount] b').textContent;
  assert.equal(count(),'0');settle();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(count(),'1');assert.deepEqual(ctx.data.priceHistory,{});
  await win.happyDOM.abort();
});
test('Kord M67 preserves the temporary shop rules while its pre-finale quest gate remains unverified',async t=>{
  const start = Date.parse('2026-12-04T12:04:48Z'), end = Date.parse('2026-12-07T12:00:00Z');
  const season = {id:'69e232a764dfe95549003f0f',name:'Kord Breach',start:start-200*day,end};
  const task = '5a03173786f77451cb427172', trader = '5935c25fb3acc3127c3d8cd9';
  const captured = Date.parse('2026-12-04T21:48:07Z');
  const ctx=character({mode:'seasonal',source:{season,updatedAt:'2026-12-04T22:41:09Z'},state:{level:1,seasonalNoFlea:false},item:{
    id:'58d3db5386f77426186285a0',name:'M67 hand grenade',minFleaLevel:25,updatedAt:iso(captured),
    price:4444,averagePrice:62620,basePrice:8020,lastOfferCount:41,
    buyOffers:[offer(trader,15,{vendor:'Peacekeeper',nativePrice:1,currency:'USD',level:3,taskUnlock:task,unlockStages:['finish']})],sellOffers:[]}});
  ctx.data.quests=[];
  ctx.traderProgress = new Map([[trader,{level:1,accessible:true}]]);
  const filter={access:'unlocked',sort:'rank',search:'M67',strategy:'trader'};

  for(const time of [Date.parse(ctx.data.source.updatedAt),end-1,end,end+day]) {
    const analysis=stonksAnalysis(ctx,time);
    const [row]=selectStonks(analysis.rows,filter);
    assert.ok(row.finaleQuote);assert.deepEqual(row.gates,[]);assert.equal(row.actionable,false);
    if(time>=end) assert.equal(row.quality,'Season archive');
  }
  let viewedAt=end;
  t.mock.method(Date,'now',()=>viewedAt);
  const win=new Window(),root=win.document.body;
  root.innerHTML=renderStonks(ctx);
  assert.match(root.textContent,/No purchase cap during the finale/);
  assert.doesNotMatch(root.textContent,/Peacekeeper LL3|Spa Tour|Check trader stock at purchase/);

  // The same listing shape captured just before the sale belongs to the old shop rules.
  ctx.data.source.updatedAt=iso(start-1);
  ctx.data.items[0].updatedAt=iso(start-1);
  ctx.data.items[0].buyOffers[0].buyLimit=3;
  for (const time of [start-1,start,start+60_000,end]) {
    const analysis=stonksAnalysis(ctx,time),row=find(analysis,'trader');
    assert.deepEqual(row.gates,['Peacekeeper LL3','Current unlock unverified. The source lists a retired quest.','PMC level 25']);
    assert.equal(row.finaleQuote,false);assert.equal(row.actionable,false);
    assert.equal(selectStonks(analysis.rows,filter).length,0);
    if(time>=start && time<end) assert.equal(row.quality,'Before finale');
  }
  viewedAt=start;
  root.innerHTML=renderStonks(ctx); bindStonks(ctx,root);
  assert.equal(root.querySelector('.st-signal'),null);
  root.querySelector('[data-st-locked]').click();
  assert.match(root.textContent,/Personal cap 3 per restock/);assert.match(root.textContent,/Peacekeeper LL3/);
  assert.doesNotMatch(root.textContent,/No purchase cap during the finale/);
  // A historical Spa Tour completion cannot establish the current permanent unlock.
  ctx.state.level=25;ctx.state.completedQuests=[task];ctx.traderProgress.get(trader).level=3;
  assert.equal(find(stonksAnalysis(ctx,start-1),'trader').actionable,false);
  // A quote with no quest gate still switches regimes at the exact finale boundary.
  delete ctx.data.items[0].buyOffers[0].taskUnlock;
  assert.equal(find(stonksAnalysis(ctx,start-1),'trader').actionable,true);
  assert.equal(find(stonksAnalysis(ctx,start),'trader').actionable,false);
  ctx.data.source.updatedAt=iso(start);
  assert.equal(stonksAnalysis(ctx,start).rows.length,0,'scan and trader feed must agree on the regime');
  ctx.data.items[0].updatedAt=iso(start);
  assert.equal(find(stonksAnalysis(ctx,start),'trader').finaleQuote,true);
  ctx.data.source.updatedAt=iso(end);ctx.data.items[0].updatedAt=iso(end);
  assert.equal(stonksAnalysis(ctx,end).rows.length,0,'closure itself is not a valid trading time');
  await win.happyDOM.abort();
});
test('unsolicited history updates preserve the focused quote action or toolbar, and focus the heading when a row disappears',async t=>{
  t.mock.method(Date,'now',()=>now);
  const win=new Window(),root=win.document.body;
  for (const focus of ['expand','tier','toolbar','removed']) {
    const id='123456789012345678901234', ctx=character({mode:'pve',item:{id}});
    ctx.data.priceHistory={};
    const low=focus==='removed' ? 30000 : 100000;
    let settle;
    const fetcher=t.mock.method(globalThis,'fetch',async()=>{
      await new Promise(resolve=>{settle=resolve;});
      return new Response(JSON.stringify({data:[1,2,3].map(ago=>({timestamp:now-ago*day,priceMin:low,price:low}))}));
    });
    root.innerHTML=renderStonks(ctx);
    bindStonks(ctx,root);
    const toggle=win.document.getElementById('st-expand-trader-'+id);
    toggle.click();
    const previous=focus==='toolbar' ? root.querySelector('[data-st-search]') : focus==='tier' ? win.document.getElementById('st-tier-'+id) : toggle;
    previous.focus();assert.equal(win.document.activeElement,previous);
    settle();await new Promise(resolve=>setImmediate(resolve));
    const active=win.document.activeElement;
    if(focus==='toolbar') assert.equal(active,previous);
    else if(focus==='removed') {
      assert.equal(win.document.getElementById(toggle.id),null);
      assert.equal(active.id,'st-results-title');
    } else {
      assert.equal(active.id,previous.id);assert.notEqual(active,previous);
      assert.equal(win.document.getElementById(toggle.id).getAttribute('aria-expanded'),'true');
    }
    fetcher.mock.restore();
  }
  await win.happyDOM.abort();
});

test('active quests open start-stage purchases while unpublished reward stages still need verification',()=>{
  const ctx=character({state:{activeQuests:['intro']},item:{buyOffers:[offer('Skier',1000,{taskUnlock:'intro',unlockStages:['start']})]}});
  assert.deepEqual(find(stonksAnalysis(ctx,now),'trader').gates,[]);
  ctx.data.items[0].buyOffers[0].unlockStages = [];
  ctx.state.completedQuests=['intro'];
  assert.match(find(stonksAnalysis(ctx,now),'trader').gates[0],/Verify the in-game offer linked to Introduction/);
});

test('locked and trader-specific browsing retains profitable alternatives to an eligible cash quote',()=>{
  const ctx=character({item:{buyOffers:[offer('Skier',5000,{level:4}),offer('Prapor',20000),offer('Skier',100,{restockAmount:0}),offer('Skier',200,{buyLimit:0})]}});
  const base={strategy:'trader',sort:'rank',search:''};
  const rows=stonksAnalysis(ctx,now).rows;
  assert.equal(selectStonks(rows,{...base,access:'character'})[0].buy,20000);
  assert.equal(selectStonks(rows,{...base,access:'locked'})[0].buy,5000);
  assert.deepEqual(selectStonks(rows,{...base,access:'all',search:'Skier'})[0].gates,['Skier LL4']);
  assert.deepEqual(selectStonks(rows,{...base,access:'unlocked',search:'Skier'}),[]);
  assert.equal(selectStonks(rows,{...base,access:'all',budget:'10000'}).length,0);
});
