import test from 'node:test';
import assert from 'node:assert/strict';
import { withRouteRequirements } from '../src/map-route-requirements.js';

const map = {name:'Ground Zero',extracts:[{id:'one',faction:'pmc'},{id:'scav',faction:'scav'}]};
const office = {id:'6575a64d3fc09bdfb38b713d',type:'visit',description:'Access the science office',maps:['Ground Zero']};
const drive = {id:'65817fbbb454159976c91917',type:'findQuestItem',description:'Collect the hard drive'};
const extract = {id:'ex',type:'extract',description:'Survive'};
const quest = {id:'657315e4a6af4ab4b50f3459',objectives:[office,drive,extract]};
const key = o => quest.id+'/'+o.id;
const stop = o => ({key:key(o),id:key(o)+'/0',name:o.description,x:22,y:30});
const entries = new Map(quest.objectives.map(objective => [key(objective),{quest,objective}]));

test('route respects the reviewed office visit before the hard drive and records generic extraction at the exit',() => {
  const [pickup,visit,exit] = withRouteRequirements([stop(drive),stop(office),stop(extract)],entries,{},map);
  assert.deepEqual(pickup.afterIds,[visit.id]);
  assert.deepEqual(exit.requiredExitIds,['one']);
  const [unplaced] = withRouteRequirements([stop(drive)],entries,{},map);
  assert.match(unplaced.reason,/Complete first.*science office/);
  assert.equal(unplaced.x,null);
  const [ready] = withRouteRequirements([stop(drive)],entries,{completedObjectives:{[quest.id]:[office.id]}},map);
  assert.equal(ready.x,22);
});

test('a same-raid extraction waits for its reviewed visit',() => {
  const visit = {id:'6740b64f024f0e44fbed2c48',type:'visit',description:'Locate the missing courier crew'};
  const exit = {id:'6740b66079ff8ea717dad584',type:'extract'};
  const q = {id:'6740b60c60a98cad1b0e0aa0',objectives:[visit,exit]};
  const rows = new Map([[q.id+'/'+exit.id,{quest:q,objective:exit}]]);
  const choice = {id:'exit',key:q.id+'/'+exit.id};
  const [unplaced] = withRouteRequirements([choice],rows,{},map);
  assert.deepEqual(unplaced.requiredExitIds,[]);
  assert.match(unplaced.reason,/Complete first.*courier crew/);
  const [ready] = withRouteRequirements([choice],rows,{completedObjectives:{[q.id]:[visit.id]}},map);
  assert.deepEqual(ready.requiredExitIds,['one']);
});

test('an unpublished transit target cannot count at an ordinary exit',() => {
  const transit = {id:'transit',type:'extract',description:'Use the transit from The Lab to Streets of Tarkov',
    raid:{exitName:null,exitStatuses:[],unverified:true}};
  const choice = stop(transit);
  const rows = new Map([[choice.key,{quest,objective:transit}]]);
  const [unplaced] = withRouteRequirements([choice],rows,{},map);
  assert.deepEqual(unplaced.requiredExitIds,[]);
  assert.match(unplaced.reason,/requires a transit/);
});
