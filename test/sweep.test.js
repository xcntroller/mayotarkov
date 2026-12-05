import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { questAvailability } from '../src/availability.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { planSweep, sweepTime, renderSweep, bindSweep } from '../src/sweep.js';
import { icon } from '../src/ui.js';

const objective = (id, raid = {}, fields = {}) => ({id,description:id,type:'visit',maps:['Woods'],raid,...fields});
const quest = (id,objectives,fields={}) => ({id,name:id,objectives,trader:'Prapor',kind:'side',...fields});
function profile(quests, statuses = {}, state = {}) {
  return {data:{quests,items:[]},state:{level:10, ...state},icon,
    availability:new Map(quests.map(q => [q.id,{status:statuses[q.id] || 'active'}]))};
}
const ids = plan => plan.rows.map(row => row.o.id).sort();

test('ranking counts unique verified, unfinished raid objectives on published maps for the character', () => {
  const eligible = quest('Starter', [objective('pin'),objective('pin'),objective('found'),objective('hand', {}, {type:'giveItem'}),
    objective('extra',{}, {optional:true}),objective('high',{}, {maps:['Ground Zero 21+']}),objective('unplaced',{}, {maps:[]}),
    objective('same',{}, {maps:['Woods','Woods']}),objective('transit',{unverified:true})]);
  const other = ['available','blocked','completed','failed','needs-confirmation'].map(s => quest(s,[objective(s)]));
  const ctx=profile([eligible,...other],Object.fromEntries(other.map(q=>[q.id,q.id])),{completedObjectives:{Starter:['found']}});
  const plan=planSweep(ctx); assert.deepEqual(ids(plan.plans[0]), ['available','pin','same']);
  assert.equal(plan.plans[0].active,2); assert.equal(plan.held[0].o.id,'transit');assert.equal(plan.unmapped,2);
  assert.deepEqual(ids(planSweep(ctx,false).plans[0]),['pin','same']);
});

test('one common loadout, time and extract wins even when pairwise compatible choices do not intersect', () => {
  const row=(id,config)=>quest(id,[objective(id,config)]);
  const ctx=profile([row('a',{weaponIds:['w1','w2'],time:{from:22,to:6}, wearingGroups:[['armor']]}),
    row('b',{weaponIds:['w2','w3'],time:{from:23,to:5}, exitName:'veh'}),
    row('c',{weaponIds:['w1','w3'],time:{from:23,to:5}}),row('day',{time:{from:7,to:19}}),
    row('weapon',{weaponIds:['w2']}),row('drop',{time:{from:21,to:4},exitName:'veh'}),row('avoid',{notWearingIds:['armor'],exitName:'train'}),
    row('hat',{wearingGroups:[['other-outfit']],exitName:'train'}),row('gear',{wearingGroups:[['armor']]}),row('any',{})]);
  const plan=planSweep(ctx).plans[0]; assert.deepEqual(ids(plan),['a','any','b','drop','gear','weapon']);
  assert.equal(plan.choices.weapon,'w2');assert.equal(plan.choices.exit,'veh');assert.equal(plan.choices.outfit,'armor');
  assert.equal(sweepTime(plan.rows),'23:00–04:00');
  assert.equal(sweepTime([{time:{from:0,to:7}},{time:{from:3,to:6}}]),'03:00–06:00');
  assert.equal(sweepTime([{time:null}]),'Any raid time');
});

test('dependent quest items, exclusive tasks and story sequence stay feasible', () => {
  const pickup=objective('get',{}, {type:'findQuestItem',questItemId:'package'});
  const stash=objective('put',{}, {type:'plantQuestItem',questItemId:'package',maps:['Customs','Woods']});
  const transport=quest('Courier',[pickup,stash]);
  const choice=quest('Choose',[objective('choose')],{gates:{excludes:[{id:'Courier',statuses:['complete']}]}});
  const story=quest('Story',[objective('trip',{}, {raidAction:'visit',storyStepRequirements:[]}),objective('later',{}, {raidAction:'visit',storyStepRequirements:[['trip']]})],{kind:'story'});
  const branch=quest('Branch',[objective('branch',{}, {raidAction:'visit'}),objective('scoped',{}, {raidAction:'visit',storyStepRequirements:[['opening']]}),{id:'opening',description:'Open the chapter',storyStepRequirements:[]}],{kind:'story',branching:true});
  const unknown=quest('Indeterminate',[objective('uncert',{unverified:true})]);
  const fail=quest('Avoid failure',[objective('conflicting')],{hasRaidFailureConditions:true,raidFailureRules:[{type:'shoot',maps:['Woods'],raid:{shotType:'kill',targetIds:['bossSanitar'],targets:['Sanitar']}}]});
  const ctx=profile([transport,choice,story,branch,unknown,fail]);
  const result=planSweep(ctx);assert.deepEqual(ids(result.plans[0]), ['conflicting','get','put','trip']);
  assert.ok(result.activeFailures.includes(fail));assert.ok(!result.held.some(r=>r.q===fail),'The unrelated visit does not trigger a named shooting condition');
  assert.ok(!result.plans.some(p=>p.map==='Customs'));assert.ok(!result.held.some(r=>r.o.id==='later'));
  ctx.state.completedObjectives={Courier:['get'],Branch:['opening']};
  assert.deepEqual(ids(planSweep(ctx).plans.find(p=>p.map==='Customs')),['put']);
  assert.ok(planSweep(ctx).plans[0].rows.some(r=>r.o.id==='scoped'));
  ctx.availability.set('Story',{status:'available'});assert.ok(planSweep(ctx).plans[0].rows.some(r=>r.q.id==='Story'));
  assert.ok(!planSweep(ctx,false).plans[0].rows.some(r=>r.q.id==='Story'));
});

test('sweep explains sources and supplies and opens alternative maps and quest dossiers', async t => {
  const window=new Window();t.after(()=>window.happyDOM.close());
  const container=window.document.createElement('main');window.document.body.append(container);
  const need={role:'marker',itemIds:['marker'],count:1};
  const ctx=profile([quest('Signals',[objective('mark 1',{}, {itemNeeds:[need]}),objective('mark 2',{}, {itemNeeds:[need]})]),
    quest('Transit',[objective('reach',{}, {maps:['Customs']})])],{Transit:'available'});
  ctx.data.items=[{id:'marker',name:'MS2000 marker'}]; const visits=[];ctx.openMap=map=>visits.push(map);ctx.openQuest=id=>visits.push(id);
  ctx.rerender=()=>{container.innerHTML=renderSweep(ctx);bindSweep(ctx,container)};ctx.rerender();
  assert.match(container.textContent,/2 × MS2000 marker/);
  container.querySelector('[data-sweep-map]').click();container.querySelector('[data-sweep-quest="Signals"]').click();
  container.querySelector('[data-sweep-alternative="Customs"]').click();assert.match(container.textContent,/Accept from Prapor before the raid/);
  container.querySelector('[data-sweep-map]').click();const check=container.querySelector('[data-sweep-available]'); check.checked=false;check.dispatchEvent(new window.Event('change'));
  assert.equal(container.querySelector('#sw-map').textContent,'Woods');assert.deepEqual(visits,['Woods','Signals','Customs']);
  ctx.readOnly=true;assert.match(renderSweep(ctx),/Seasonal raids are unavailable/);
});

test('level-one profiles with Shooting Cans accepted receive a Ground Zero sweep with no trader hand-ins in all modes', async () => {
  const reference=JSON.parse(await readFile(new URL('../src/story-chapters.json',import.meta.url)));
  for(const suffix of ['', '-pve', '-seasonal']) {
    const bytes=await readFile(new URL(`../public/data/snapshot${suffix}.json.gz`,import.meta.url));
    const data=withTaskCatalog(JSON.parse(gunzipSync(bytes)),reference);
    const state={level:1,activeQuests:[data.quests.find(q=>q.name==='Shooting Cans').id]};
    const {plans}=planSweep({data,state,availability:questAvailability(data,state)});
    assert.equal(plans[0].map,'Ground Zero');assert.ok(plans[0].rows.every(r=>['available','active'].includes(r.status)));
    assert.ok(plans[0].rows.some(r=>r.q.name==='Shooting Cans'));assert.ok(plans[0].rows.every(r=>!r.o.type.startsWith('give')));
  }
});

test('active Sanitar failure rule protects A Difficult Choice in every mode and explains the excluded Sadist objective', async () => {
  for (const suffix of ['', '-pve', '-seasonal']) {
    const bytes=await readFile(new URL(`../public/data/snapshot${suffix}.json.gz`,import.meta.url));
    const data=JSON.parse(gunzipSync(bytes));
    const choice=data.quests.find(q=>q.slug==='a-difficult-choice');
    const sadist=data.quests.find(q=>q.slug==='the-huntsman-path-sadist');
    const state={activeQuests:[choice.id,sadist.id],level:45};
    const ctx={data,state,availability:questAvailability(data,state),icon};
    const model=planSweep(ctx,false);
    assert.ok(!model.plans.some(p=>p.rows.some(row=>row.q.id===sadist.id)));
    const held=model.held.find(r=>r.q.id===sadist.id && r.conflict);
    assert.equal(held.conflict.protectedQuest.id,choice.id);
    assert.deepEqual(held.maps,['Shoreline']);assert.match(held.reason,/Eliminating Sanitar on Shoreline may fail A Difficult Choice/);
    assert.match(renderSweep(ctx),/Eliminating Sanitar on Shoreline may fail/);
    state.activeQuests=[sadist.id];ctx.availability=questAvailability(data,state);
    assert.ok(planSweep(ctx,false).plans.some(p=>p.rows.some(row=>row.q.id===sadist.id)));
  }
});

test('failure guards distinguish maps, typed target, consumable, placement area and successful extraction', () => {
  const fail=(type,raid={},itemIds=[])=>({type,maps:['Woods'],raid,itemNeeds:[{itemIds}]});
  const guard=quest('Protect',[],{hasRaidFailureConditions:true,raidFailureRules:[
    fail('shoot',{targetIds:['bossSanitar'],targets:['Sanitar'],shotType:'kill'}),
    fail('useItem',{},['med']),fail('plantItem',{zones:[{map:'Woods',id:'wrong'}]},['beacon']),
    fail('extract',{exitStatusIds:['ExpBonusKilled'],exitStatuses:['Killed']}),
  ]});
  const source=quest('Work',[
    objective('known target',{targetIds:['bossSanitar']},{type:'shoot',maps:['Woods','Customs']}),
    objective('other target',{targetIds:['bossKilla']},{type:'shoot'}),objective('any target',{targetIds:['Any']},{type:'shoot'}),
    objective('med',{}, {type:'useItem',itemNeeds:[{itemIds:['med']}]}), objective('food',{}, {type:'useItem',itemNeeds:[{itemIds:['food']}]}),
    objective('good zone',{zones:[{map:'Woods',id:'good'}]},{type:'mark',itemNeeds:[{itemIds:['beacon']}]}),
    objective('wrong zone',{zones:[{map:'Woods',id:'wrong'}]},{type:'mark',itemNeeds:[{itemIds:['beacon']}]}),
    objective('extract',{exitStatusIds:['ExpBonusSurvived']},{type:'extract'}),
  ]);
  const result=planSweep(profile([guard,source]));
  assert.deepEqual(ids(result.plans.find(p=>p.map==='Woods')),['any target','extract','food','good zone','other target']);
  assert.deepEqual(ids(result.plans.find(p=>p.map==='Customs')),['known target']);
  guard.raidFailureRules=null;
  const unknown=profile([guard,source]);
  assert.ok(planSweep(unknown).plans.some(p => p.rows.some(r => r.o.id === 'med')));
  assert.match(renderSweep(unknown),/Failure conditions unpublished/);
});

test('an unrecorded Tour access milestone adds a journal link and preserves the map as a candidate', async () => {
  const tour=JSON.parse(await readFile(new URL('../src/story-chapters.json',import.meta.url))).chapters.find(q=>q.slug==='tour');
  const step=tour.objectives.find(o=>o.description==='Ensure access to Reserve');
  const work=quest('Work',[objective('scout',{}, {maps:['Reserve']})]);
  const ctx=profile([work,{...tour,kind:'story'}],{[tour.id]:'needs-confirmation'});
  assert.equal(planSweep(ctx).plans[0].map,'Reserve');
  const markup=renderSweep(ctx);assert.match(markup,/Map access is unconfirmed/);assert.match(markup,/Ensure access to Reserve/);
  assert.ok(markup.includes(`data-sweep-quest="${tour.id}"`));
  ctx.state.completedObjectives={[tour.id]:[step.id]};assert.doesNotMatch(renderSweep(ctx),/Map access is unconfirmed/);
});

test('the optional keyring filter honors each required lock, accepts an alternate entrance and keeps other objectives in the ranking', () => {
  const shorelineKey = '5a13eebd86f7746fd639aa93', balcony = '5a0ee37f86f774023657a86f';
  const rooms = quest('rooms',[
    objective('office',{keyGroups:[['a','b'],['security']]}),
    objective('outside'),
    objective('resort',{keyGroups:[[shorelineKey]]},{maps:['Shoreline']}),
  ]);
  const ctx=profile([rooms],{},{ownedKeys:['b',balcony]});
  ctx.data.items=[{id:'a',name:'A'},{id:'b',name:'B'},{id:'security',name:'Security key'}];
  assert.deepEqual(ids(planSweep(ctx).plans[0]),['office','outside']);
  const filtered=planSweep(ctx,true,{useKeyring:true});
  assert.deepEqual(filtered.keyBlocked.map(r=>[r.o.id,r.map,r.missing]),[['office','Woods',['Security key']]]);
  assert.deepEqual(filtered.plans.flatMap(p=>ids(p)).sort(),['outside','resort']);
  ctx.state.ownedKeys.push('security');
  assert.deepEqual(planSweep(ctx,true,{useKeyring:true}).keyBlocked,[]);
});

test('the keyring filter preserves documented outdoor loot alternatives and does not substitute balcony access for explicit key use', () => {
  const q = quest('64f5e20652fc01298e2c61e3',[objective('64f6a9e6dd44b6417729b535',{keyGroups:[['64ccc1fe088064307e14a6f7']]},
    {maps:['Streets of Tarkov'],description:'Locate and obtain information on culinary secrets at the Beluga restaurant on Streets of Tarkov'})]);
  const exact = quest('exact',[objective('use',{keyGroups:[['5a13eebd86f7746fd639aa93']]},{type:'useItem',maps:['Shoreline']})]);
  const ctx=profile([q,exact],{},{ownedKeys:['5a0ee37f86f774023657a86f']});
  const result=planSweep(ctx,true,{useKeyring:true});
  assert.deepEqual(result.keyBlocked.map(r=>r.o.id),['use']);
  assert.deepEqual(result.plans.map(p=>p.map),['Streets of Tarkov']);
});

test('copy uses the displayed map, outstanding quantities, compatible gear and door alternatives; clipboard denial leaves selectable text', async t => {
  const placing = objective('plant',{time:{from:22,to:6},wearingGroups:[['rig','hat'],['vest']],notWearingIds:['badge']},
    {type:'plantItem',description:'Place the beacons',count:3,itemNeeds:[
      {role:'plant',itemIds:['beacon'],count:3,foundInRaid:true},
      {role:'bring',itemIds:['east','no-data-a','no-data-b','no-data-c'],questItemName:'Unlisted pass',count:1},
    ]});
  const q = quest('Survey',[placing,objective('inspect',{keyGroups:[['east','west']]}, {description:'Inspect the bunkhouse'})]);
  const other = quest('Cargo',[objective('parcel',{}, {maps:['Customs'],description:'Retrieve the parcel'})]);
  const ctx=profile([q,other],{Survey:'available'},{name:'Private name',objectiveCounts:{Survey:{plant:1}}});
  ctx.mode='seasonal';
  ctx.data.source={mode:'seasonal',season:{id:'copy-fixture'}};
  ctx.data.items=Object.entries({rig:'Rig',hat:'Hat',vest:'Vest',badge:'Badge',beacon:'Beacon',east:'East key',west:'West key'}).map(([id,name])=>({id,name}));
  const win=new Window(),root=win.document.body;
  t.after(()=>win.happyDOM.close());
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  let copied,blocked=false;
  t.mock.method(win.navigator.clipboard,'writeText',async value=>{if (blocked) throw Error('Permission denied'); copied=value;});
  ctx.rerender=()=>{root.innerHTML=renderSweep(ctx);bindSweep(ctx,root);};
  ctx.rerender();
  const copy=async()=>{root.querySelector('[data-copy-raid-checklist]').click();await Promise.resolve();};
  await copy();
  assert.match(copied,/^Woods · PMC sweep/);
  assert.match(copied,/22:00–06:00/);
  assert.match(copied,/2 × Beacon — Found in raid required/);
  assert.match(copied,/East key or West key/);
  assert.match(copied,/1 × East key or Unlisted pass/);
  assert.match(copied,/Hat \+ Rig or Vest|Vest or Hat \+ Rig/);
  assert.match(copied,/Equipment exclusions[\s\S]*Badge/);
  assert.match(copied,/Accept from Prapor before the raid/);
  assert.match(copied,/Place the beacons — 2 remaining/);
  assert.doesNotMatch(copied,/Private name|Cargo|Retrieve the parcel|Access guide/);
  assert.match(root.querySelector('[data-sweep-copy-status]').textContent,/copied/);
  root.querySelector('[data-sweep-alternative="Customs"]').click();
  blocked=true;
  await copy();
  const field=root.querySelector('[data-sweep-manual-copy] textarea');
  assert.equal(field.closest('label').hidden,false);
  assert.equal(win.document.activeElement,field);
  assert.equal(field.selectionEnd,field.value.length);
  assert.match(field.value,/^Customs · PMC sweep[\s\S]*Retrieve the parcel/);
  assert.doesNotMatch(field.value,/Beacon|Survey|Private name/);
  const manual=field.value;
  blocked=false;
  await copy();
  assert.equal(copied,manual);
  assert.equal(field.closest('label').hidden,true);
  ctx.readOnly=true;
  ctx.rerender();
  assert.equal(root.querySelector('[data-copy-raid-checklist]'),null);
});
