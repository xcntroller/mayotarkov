import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { esc,icon } from '../src/ui.js';
import { emptyMapRoute,mapRouteModel } from '../src/map-route-view.js';
import { spawnPoints,raidRoute } from '../src/raid-route.js';

const file = (name) => readFile(new URL('../public/data/'+name,import.meta.url));
const atlas = JSON.parse(await file('quest-maps.json'));
const streets = atlas.maps.find(m => m.slug === 'streets-of-tarkov');
const data = JSON.parse(gunzipSync(await file('snapshot.json.gz')));
async function setup(t,map=streets,quests=data.quests,state={}) {
  const ui = await import('../src/maps.js?' + encodeURIComponent(t.name));
  t.mock.method(globalThis,'fetch',async () => ({ok:true,json:async () => ({maps:[map],mode:'regular'})}));
  await ui.loadMaps('regular');
  const win = new Window(), doc=win.document, browser=win;
  t.after(() => win.happyDOM.close());
  const root=doc.body;
  let url;
  const ctx={esc,icon,mode:'regular',data:{quests,items:[]},availability:new Map(quests.map(q => [q.id,{status:'available'}])),
    state:{level:35,trackedQuests:[],completedQuests:[],completedObjectives:{},...state},mapParams:new URLSearchParams({map:map.slug,scope:'all'}),mapEntry:1,
    setMapParams:params=>{url=params;}};
  const get=selector=>root.querySelector(selector);
  t.mock.method(win.HTMLElement.prototype,'getBoundingClientRect',function() {
    return this.classList?.contains('qm-canvas') || this.classList?.contains('qm-stage') ? {width:340,height:420,left:0,top:0,right:340,bottom:420} : {width:24,height:24,left:0,top:0,right:24,bottom:24};
  });
  const render=() => {root.innerHTML=ui.renderMaps(ctx);ui.bindMaps(ctx,root);};
  function change(selector,value) {const node=get(selector);node.value=value;node.dispatchEvent(new win.Event('change',{bubbles:true}));}
  render();
  return {root,ctx,get,browser,change,render,url:()=>url,all:selector=>[...root.querySelectorAll(selector)]};
}

test('Background Check marker exposes its Wiki and a pinned pickup guide',async t => {
  const map=atlas.maps.find(row=>row.slug==='customs');
  const quest=data.quests.find(row=>row.slug==='background-check');
  const app=await setup(t,map,[quest]);
  const marker=app.all('[data-qm-pin]').find(node=>node.getAttribute('aria-label').includes('bronze pocket watch'));
  assert.ok(marker);
  marker.dispatchEvent(new app.browser.PointerEvent('pointerover',{bubbles:true,pointerType:'mouse'}));
  const link=app.get('.qm-marker-preview .qm-guide-link');
  assert.equal(link.getAttribute('href'),quest.wikiUrl);
  const panel=app.get('.qm-marker-preview');
  marker.dispatchEvent(new app.browser.PointerEvent('pointerout',{bubbles:true,relatedTarget:link}));
  assert.equal(panel.hidden,false);
  marker.click();
  assert.equal(app.get('.qm-marker-preview').dataset.pinned,'true');
  assert.match(app.get('.qm-marker-preview .qm-location-guide').textContent,/Machinery key/);
  assert.ok(app.get('.qm-marker-preview .qm-guide-link'));
  assert.equal(app.get('.qm-marker-preview .qm-guide-map'),null);
  app.get('[data-qm-info]').click();
  assert.match(app.get('.qm-picked .qm-guide-map img').getAttribute('src'),/Customs\.svg$/);
});

test('Streets deconflicts actual locations by screen space, exposes every group member and expands on zoom',async t => {
  const app = await setup(t);
  const all=() => app.all('.qm-sheet button.qm-pin'), visible=() => all().filter(n=>!n.hidden);
  const firstCount=visible().length;
  assert.ok(firstCount < all().length*.8,'Dense physical locations should share hit targets');
  const group=app.all('[data-qm-stack]').find(n=>n.classList.contains('has-other-floors') && n.dataset.qmStack.split(' ').length>2);
  assert.ok(group);
  const members=group.dataset.qmStack.split(' ');
  group.click();
  const options=app.all('[data-qm-choose]');
  assert.deepEqual(options.map(n=>n.dataset.qmChoose),members);
  assert.equal(app.get('.qm-marker-preview').dataset.pinned,'true');
  const target=options.find(n=>!streets.locations[Number(n.dataset.qmChoose)].floorIds.includes('base'));
  assert.ok(target);
  target.click();
  const idx=Number(target.dataset.qmChoose);
  assert.ok(streets.locations[idx].floorIds.includes(app.get('[data-qm-select=floor]').value));
  assert.equal(app.get('.qm-picked').dataset.qmPickedQuest,streets.locations[idx].questId);
  app.change('[data-qm-select=floor]','base');
  for(let i=0;i<6;i++)app.get('[data-qm-camera=in]').click();
  assert.ok(visible().length>firstCount,'The stack should separate into more surveyed locations as the map is magnified');
  app.get('[data-qm-panel=filters]').click();
  app.get('[data-qm-floor-hints]').click();
  assert.equal(app.all('[data-qm-other-floor]').length,0);
});

test('actual PMC spawn maps the primary exit, reveals fallbacks by choice and promotes the next exit immediately',async t => {
  const app = await setup(t,streets,[]);
  const start = spawnPoints(streets,'regular').find(s=> {
    const plan=raidRoute(streets,{mode:'regular',spawnId:s.id});
    return plan.primary && plan.alternatives.length;
  });
  assert.ok(start);
  app.get('[data-qm-panel=route]').click();
  app.change('[data-qm-route-spawn]',start.id);
  assert.equal(app.url().spawn,start.id);
  const first=app.get('#qm-route [data-qm-route-block]').dataset.qmRouteBlock;
  assert.ok(app.get('.qm-waypoint-spawn'));
  assert.equal(app.all('#qm-fallbacks article').length,0);
  app.get('[data-qm-route-fallbacks]').click();
  assert.ok(app.all('#qm-fallbacks article').length);
  app.get('[data-qm-route-fallbacks]').click();
  app.get('#qm-route [data-qm-route-block]').click();
  const next=app.get('#qm-route [data-qm-route-block]').dataset.qmRouteBlock;
  assert.notEqual(next,first);
  assert.ok(app.get('[data-qm-route-restore]'));
  const labels=app.all('[data-qm-ref-pin]').map(n=>n.getAttribute('aria-label'));
  assert.ok(!labels.some(label=>label.includes(streets.extracts.find(e=>e.id===first).name)));
  app.change('[data-qm-route-listed]',first);
  assert.equal(app.get('#qm-route [data-qm-route-block]').dataset.qmRouteBlock,first);
  assert.match(app.get('#qm-route .qm-route-exit').textContent,/Listed on your PMC/);
  app.get('[data-qm-route-reset]').click();
  assert.equal(app.url().spawn,undefined);
  assert.equal(app.get('[data-qm-route-block]'),null);
  assert.ok(app.all('[data-qm-ref-pin]').length>1);
});

test('map spawn picker supports merged spawn positions and restores a bookmarked real spawn',async t => {
  const app = await setup(t,streets,[]);
  app.get('[data-qm-panel=route]').click();
  app.get('[data-qm-spawn-pick]').click();
  const group=app.get('[data-qm-spawn-group]');
  assert.ok(group && !group.hidden);
  const ids = group.dataset.qmSpawnGroup.split(' ');
  group.click();
  assert.deepEqual(new Set(app.all('.qm-spawn-options [data-qm-spawn]').map(b=>b.dataset.qmSpawn)),new Set(ids));
  app.get('.qm-spawn-options [data-qm-spawn]').click();
  assert.equal(app.url().spawn,ids[0]);
  app.ctx.mapEntry++;app.ctx.mapParams=new URLSearchParams({map:streets.slug,scope:'all',spawn:ids[1]});app.render();
  assert.equal(app.get('[data-qm-route-spawn]').value,ids[1]);
  app.ctx.mapEntry++;app.ctx.mapParams.set('spawn','unknown');app.render();
  assert.equal(app.url().spawn,undefined);
});

test('saved stops preserve ambiguous and unpositioned records until a precise location is chosen',async t => {
  const map={...streets,locations:[{questId:'q',objectiveId:'several',x:10,y:15,floorIds:['base']},{questId:'q',objectiveId:'several',x:20,y:25,floorIds:['base']},
    {questId:'q',objectiveId:'area',x:40,y:40,floorIds:['base'],vertices:[{x:38,y:36},{x:41,y:37},{x:44,y:39}]}],
    unpositioned:[]};
  const q={id:'q',name:'Stops',objectives:['several','area'].map(id=>({id,description:id,type:'visit',maps:[map.name]}))};
  const app=await setup(t,map,[q],{raidPlan:{map:map.name,rows:q.objectives.map(o=>({quest:q.id,objective:o.id}))}});
  app.get('[data-qm-panel=route]').click();
  app.change('[data-qm-route-spawn]',spawnPoints(map,'regular')[0].id);
  assert.equal(app.all('.qm-waypoint-objective').length,0);
  assert.match(app.get('#qm-route').textContent,/choose one published location/);
  app.change('[data-qm-route-add]','q/several/1');
  assert.equal(app.all('.qm-waypoint-objective').length,1);
  assert.equal(app.get('.qm-waypoint-objective').style.left,'20%');
  assert.match(app.get('#qm-route').textContent,/Stops outside the route/);
  app.get('[data-qm-route-reset-stops]').click();
  assert.equal(app.all('.qm-waypoint-objective').length,0);
});

test('Scav filter shows Scav exits while keeping the PMC route available to restore',async t => {
  const app = await setup(t,streets,[]);
  app.get('[data-qm-panel=route]').click();
  app.change('[data-qm-route-spawn]',spawnPoints(streets,'regular')[0].id);
  app.get('[data-qm-panel=filters]').click();
  app.change('[data-qm-select=faction]','scav');
  assert.equal(app.get('.qm-waypoint-spawn'),null);
  assert.ok(app.all('[data-qm-ref-pin]').length>1);
  app.get('[data-qm-route-pmc]').click();
  assert.ok(app.get('.qm-waypoint-spawn'));
});

test('Icebreaker records real off-plan spawns and the unplaced helicopter without synthetic map pins',async t => {
  const map=atlas.maps.find(m=>m.slug==='icebreaker'), app=await setup(t,map,[]);
  app.get('[data-qm-panel=route]').click();
  const options=app.all('[data-qm-route-spawn] option').filter(o=>o.value);
  assert.equal(options.length,2);
  assert.equal(app.get('[data-qm-spawn-pick]').disabled,true);
  app.change('[data-qm-route-spawn]',options[0].value);
  assert.match(app.get('.qm-route-stops').textContent,/Helicopter/i);
  assert.equal(app.all('.qm-route-stops [data-qm-route-focus]').length,0);
  assert.equal(app.all('.qm-sheet .qm-waypoint').length,0);
  assert.match(app.get('#qm-route').textContent,/Single.use helicopter/i);
});

for (const mode of ['regular','pve','seasonal']) {
  const suffix = mode === 'regular' ? '' : '-' + mode;
  const modeQuests = suffix ? JSON.parse(gunzipSync(await file('snapshot'+suffix+'.json.gz'))).quests : data.quests;
  const modeMaps = suffix ? JSON.parse(await file('quest-maps'+suffix+'.json')).maps : atlas.maps;
  function routeFixture(name,slug,status='active') {
    const quest=modeQuests.find(q=>q.name===name), map=modeMaps.find(m=>m.slug===slug);
    assert.ok(quest && map,name+' / '+slug);
    const ctx={mode,data:{quests:[quest]},availability:new Map([[quest.id,{status}]]),state:{completedObjectives:{}}};
    const model={map,groups:[{quest}]}, state=emptyMapRoute(spawnPoints(map,mode)[0].id);
    return {ctx,quest,map,state,run:()=>mapRouteModel(ctx,model,state)};
  }
  test(mode+' Hobby Club routes a matched pickup before its stash and holds back missing or off-map pickups',() => {
    const {ctx,quest,map,state,run}=routeFixture('Hobby Club','customs');
    const pickup=quest.objectives.find(o=>o.type==='findQuestItem' && /dust cover/i.test(o.description));
    const stash=quest.objectives.find(o=>o.type==='plantQuestItem' && o.questItemId===pickup.questItemId);
    const barrel=quest.objectives.find(o=>o.type==='plantQuestItem' && /barrel/i.test(o.description));
    const handguard=quest.objectives.find(o=>o.type==='plantQuestItem' && /handguard/i.test(o.description));
    const key=o=>quest.id+'/'+o.id;
    for(const s of spawnPoints(map,mode)) {
      state.spawnId=s.id;
      const {stops,unplaced}=run().result;
      const from=stops.findIndex(o=>o.key===key(pickup)), to=stops.findIndex(o=>o.key===key(stash));
      assert.ok(from>=1 && to>from,s.id);
      assert.match(unplaced.find(o=>o.key===key(barrel)).reason,/Collect first on Reserve/);
      assert.match(unplaced.find(o=>o.key===key(handguard)).reason,/pickup is unpublished/);
    }
    state.manualStops=run().objectives.filter(o=>o.key===key(stash));
    assert.match(run().result.unplaced.find(o=>o.key===key(stash)).reason,/Include a surveyed pickup/);
    ctx.state.completedObjectives[quest.id]=[pickup.id];
    assert.ok(run().result.stops.some(o=>o.key===key(stash)));
  });
  test(mode+' saved and manually selected Health Care Privacy stops drop after the quest becomes blocked',() => {
    const {ctx,quest,map,state,run}=routeFixture('Health Care Privacy - Part 1','shoreline','available');
    const refs=map.locations.filter(p=>p.questId===quest.id);
    ctx.state.raidPlan={map:map.name,rows:refs.map(p=>({quest:quest.id,objective:p.objectiveId}))};
    const original=run().objectives;
    assert.ok(original.length);
    ctx.availability.set(quest.id,{status:'blocked'});
    assert.deepEqual(run().objectives,[]);
    state.manualStops=original;
    assert.deepEqual(run().objectives,[]);
    assert.deepEqual([...run().options.values()],[]);
  });
  test(mode+' named extract goals match the internal map exit and defer when a different exit is chosen',() => {
    for(const [name,slug,key] of [['Burning Rubber','ground-zero','Sandbox_VExit'],['Cease Fire!','streets-of-tarkov','E9_sniper'],['Payback','reserve','Alpinist']]) {
      const {map,state,run}=routeFixture(name,slug);
      const target=map.extracts.find(e=>e.nameKey===key);
      assert.ok(target);
      state.confirmed.add(target.id);
      const route=run().result;
      assert.equal(route.primary.exit.id,target.id,name);
      assert.ok(route.primary.matchingExitObjectives.some(o=>o.quest===name));
      assert.ok(!route.unplaced.some(o=>o.namedExit));
      state.unavailable.add(target.id);
      assert.ok(run().result.deferredExitObjectives.some(o=>o.quest===name));
    }
  });
}

test('two actual Streets quest exits list the matching objective and explain the other destination',async t => {
  const relevant=data.quests.filter(q=>['Cease Fire!','Dangerous Road'].includes(q.name));
  const app=await setup(t,streets,relevant);
  for(const q of relevant) app.ctx.availability.set(q.id,{status:'active'});
  app.get('[data-qm-panel=route]').click();
  app.change('[data-qm-route-spawn]',spawnPoints(streets,'regular')[0].id);
  for(const [key,matched,deferred] of [['E9_sniper','Cease Fire!','Dangerous Road'],['E7_car','Dangerous Road','Cease Fire!']]) {
    app.change('[data-qm-route-listed]',streets.extracts.find(e=>e.nameKey===key).id);
    const card=app.get('.qm-route-exit');
    assert.match(card.textContent,/Quest exit for/);
    assert.ok(card.textContent.includes(matched));
    const section=app.all('#qm-route section').find(s=>s.querySelector('h3')?.textContent==='Exit objectives outside this route');
    assert.ok(section?.textContent.includes(deferred));
    assert.ok(!section.textContent.includes(matched));
  }
});

test('a Sweep handoff filters objective pins and route choices and can be cleared',async t => {
  const map=atlas.maps.find(row=>row.slug==='ground-zero');
  const quest=data.quests.find(row=>row.slug==='shooting-cans');
  const [picked,omitted]=quest.objectives;
  const app=await setup(t,map,[quest]);
  app.ctx.mapParams.set('raid',quest.id+'/'+picked.id);
  app.ctx.mapEntry++;
  app.render();
  assert.ok(app.get(`[data-qm-objective="${picked.id}"]`));
  assert.equal(app.get(`[data-qm-objective="${omitted.id}"]`),null);
  app.get('[data-qm-panel=route]').click();
  assert.match(app.get('.qm-route-origin').textContent,/Sweep selection/);
  assert.match(app.get('.qm-route-inputs').textContent,/Utyos/);
  assert.doesNotMatch(app.get('.qm-route-inputs').textContent,/AGS grenade launcher/);
  app.get('[data-qm-clear-raid]').click();
  assert.equal(app.url().raid,null);
  assert.ok(app.get(`[data-qm-objective="${omitted.id}"]`));
});
