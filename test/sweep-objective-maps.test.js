import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { loadMaps } from '../src/maps.js';
import { planSweep, renderSweep, bindSweep } from '../src/sweep.js';
import { objectiveMapNames } from '../src/objective-maps.js';
import { questAvailability } from '../src/availability.js';
import { MODES, snapshotFile } from '../src/modes.js';
import { icon } from '../src/ui.js';

for (const mode of Object.keys(MODES)) {
  test(mode + ' assigns each surviving-raid task to its published objective maps', async () => {
    const input = JSON.parse(gunzipSync(await readFile(new URL('../public/data/' + snapshotFile(mode),import.meta.url))));
    const quests = input.quests.filter(q => ['escort','the-guide','the-huntsman-path-relentless'].includes(q.slug));
    assert.equal(quests.length,3);
    const data = {...input,quests}, state = {level:30,activeQuests:quests.map(q => q.id)};
    const ctx = {data,state,availability:questAvailability(data,state),icon};
    const plans = () => planSweep(ctx,false).plans;
    const woods = plans().find(p => p.map === 'Woods');
    assert.equal(woods.rows.length,3);
    const objectiveIds = woods.rows.map(r => r.o.id);
    assert.ok(woods.rows.every(row => row.o.maps.includes('Woods')));
    assert.ok(woods.rows.some(r => r.o.description.includes('Shturman')));
    assert.ok(!woods.rows.some(r => r.o.description.includes('Reshala')));
    assert.ok(plans().find(p => p.map === 'Customs').rows.some(r => r.o.description.includes('Reshala')));
    assert.match(renderSweep(ctx), /Survive and extract to preserve progress/);
    const escort = quests.find(q => q.slug === 'escort');
    state.completedObjectives = {[escort.id]:[woods.rows.find(r => r.q === escort).o.id]};
    const remaining = plans().find(p => p.map === 'Woods');
    assert.equal(remaining.rows.length,2);
    assert.ok(remaining.rows.every(r => objectiveIds.includes(r.o.id)));
  });
}

test('map evidence is attached to each individual step; a quest footprint never supplies unspecified steps', () => {
  const q = {map:'Various maps',maps:['Customs','Shoreline'], objectives:[]};
  const step = {id:'x',maps:[],raid:{zones:[{map:'Customs'}]}};
  assert.deepEqual(objectiveMapNames(q,step),['Customs']);
  assert.deepEqual(objectiveMapNames(q,{...step,maps:['Woods']},['Reserve']),['Woods']);
  assert.deepEqual(objectiveMapNames(q,{...step,raid:{},points:[{map:'Interchange'}]}),['Interchange']);
  assert.deepEqual(objectiveMapNames(q,{...step,raid:{}}),[]);
  assert.deepEqual(objectiveMapNames(q,{id:'67e6b531ca71d03c35350b31',description:"Locate and obtain the key at the smugglers' base on Shoreline"}),['Shoreline']);
  assert.deepEqual(objectiveMapNames(q,{id:'67e6b531ca71d03c35350b31',description:'Revised objective in the next patch'}),[]);
});

test('a sweep which starts empty can rank a side step from its own same-season atlas row', async t => {
  const mode = 'seasonal', season = 'atlas-fallback-test';
  const o = id => ({id,type:'visit',description:id,maps:[],raid:{}});
  const q = {id:'multi',name:'A multi-map quest',map:'Various maps',maps:['Woods','Customs'],
    objectives:['position','assignment','no-proof','missing-kind','invalid-point'].map(o)};
  const state = {activeQuests:[q.id], level:10};
  const ctx = {mode,state,icon,data:{items:[],quests:[q],source:{mode,season:{id:season}}},
    availability:new Map([[q.id,{status:'active'}]])};
  const index = {mode,seasonId:season,maps:[{name:'Customs',locations:[{kind:'zone',questId:q.id,objectiveId:'position',x:10,y:12},
    {kind:'zone',questId:q.id,objectiveId:'invalid-point',x:null,y:null}],
    unpositioned:[{kind:'quest-map',questId:q.id,objectiveId:'no-proof'},{questId:q.id,objectiveId:'missing-kind'}]},
    {name:'Woods',locations:[],unpositioned:[{kind:'objective-map',questId:q.id,objectiveId:'assignment'}]}]};
  t.mock.method(globalThis,'fetch',async url => {assert.equal(url,'/data/quest-maps-seasonal.json');return Response.json(index)});
  const window = new Window(), body = window.document.body;
  t.after(() => window.happyDOM.close());
  let renders = 0;
  ctx.rerender = () => {renders++; body.innerHTML = renderSweep(ctx);bindSweep(ctx,body);};
  assert.equal(planSweep(ctx).plans.length,0);
  ctx.rerender(); await loadMaps(mode,season);
  assert.equal(renders,2);
  assert.deepEqual(planSweep(ctx).plans.map(p => [p.map,p.rows.map(r => r.o.id)]),[['Customs',['position']],['Woods',['assignment']]]);
  assert.match(body.textContent,/Recommended map/);
});
