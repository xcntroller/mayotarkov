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
  const story=quest('Story',[objective('trip',{}, {raidAction:'visit'}),objective('later',{}, {raidAction:'visit'})],{kind:'story'});
  const branch=quest('Branch',[objective('branch',{}, {raidAction:'visit'}),objective('scoped',{}, {raidAction:'visit',raidPrerequisiteIds:['opening']})],{kind:'story',branching:true});
  const unknown=quest('Indeterminate',[objective('uncert',{unverified:true})]);
  const fail=quest('Avoid failure',[objective('conflicting')],{hasRaidFailureConditions:true});
  const ctx=profile([transport,choice,story,branch,unknown,fail]);
  const result=planSweep(ctx);assert.deepEqual(ids(result.plans[0]), ['get','put','trip']);
  assert.ok(result.activeFailures.includes(fail));assert.ok(result.held.some(r=>r.q===fail));
  assert.ok(!result.plans.some(p=>p.map==='Customs'));assert.ok(result.held.some(r=>r.o.id==='later'));
  ctx.state.completedObjectives={Courier:['get'],Branch:['opening']};
  assert.deepEqual(ids(planSweep(ctx).plans.find(p=>p.map==='Customs')),['put']);
  assert.ok(planSweep(ctx).plans[0].rows.some(r=>r.o.id==='scoped'));
  ctx.availability.set('Story',{status:'available'});assert.ok(!planSweep(ctx).plans[0].rows.some(r=>r.q.id==='Story'));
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

test('new profiles in all bundled modes receive an eligible Ground Zero sweep with no trader hand-ins', async () => {
  const reference=JSON.parse(await readFile(new URL('../src/story-chapters.json',import.meta.url)));
  for(const suffix of ['', '-pve', '-seasonal']) {
    const bytes=await readFile(new URL(`../public/data/snapshot${suffix}.json.gz`,import.meta.url));
    const data=withTaskCatalog(JSON.parse(gunzipSync(bytes)),reference), state={level:1};
    const {plans}=planSweep({data,state,availability:questAvailability(data,state)});
    assert.equal(plans[0].map,'Ground Zero');assert.ok(plans[0].rows.every(r=>['available','active'].includes(r.status)));
    assert.ok(plans[0].rows.some(r=>r.q.name==='Shooting Cans'));assert.ok(plans[0].rows.every(r=>!r.o.type.startsWith('give')));
  }
});
