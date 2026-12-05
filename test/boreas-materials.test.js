import test from 'node:test';
import assert from 'node:assert/strict';
import story from '../src/story-chapters.json' with {type:'json'};
import { boreasMaterialObjectives } from '../src/boreas-materials.js';
import { collectNeededItems } from '../src/needed-items.js';
import { createKeepSellPlanner } from '../src/keep-sell.js';
import { KORD_SEASON_ID } from '../src/modes.js';
import { withTaskCatalog } from '../src/task-catalog.js';

const chapter = story.chapters.find(q => q.slug === 'boreas');
const ram = '69bb424e99f3fda8f107247d', cpu = '69bb4203f94327bc0f0230cd';
const canonical = item => 'mayotarkov:boreas:handover:' + item;

test('Boreas reserves only the outstanding FiR electronics in the journal and companion planner', () => {
  for (const mode of ['regular','pve','seasonal']) {
    const data = withTaskCatalog({source:{mode,season:{id:KORD_SEASON_ID}},quests:[],
      items:[{id:ram,name:'Memento'},{id:cpu,name:'Gigachad'}]},story);
    const q = data.quests.find(q => q.slug === 'boreas');
    assert.deepEqual(q.objectives.filter(o => o.id.startsWith('mayotarkov:')).map(o => [o.count,o.itemNeeds[0].foundInRaid]),[[4,true],[2,true]]);
    const state = {activeQuests:[q.id], objectiveCounts:{[q.id]:{[canonical(ram)]:1}}};
    const demands = collectNeededItems(data,state).filter(r => r.ids.includes(ram) || r.ids.includes(cpu));
    assert.deepEqual(demands.map(r => [r.ids[0],r.count,r.fir]),[[ram,3,'required'],[cpu,2,'required']]);
    let planner = createKeepSellPlanner({data,state,mode,traderProgress:new Map()});
    assert.equal(planner.advice(ram).all.foundInRaid,3);
    assert.equal(planner.advice(cpu).all.foundInRaid,2);
    state.completedObjectives = {[q.id]:[canonical(cpu)]};
    planner = createKeepSellPlanner({data,state,mode,traderProgress:new Map()});
    assert.equal(planner.advice(cpu).all.total,0);
    assert.equal(collectNeededItems(data,{completedQuests:[q.id]}).some(r => r.quest.id === q.id),false);
  }
  assert.deepEqual(boreasMaterialObjectives(chapter,[],'seasonal','future-season'),[]);
});

test('future published finds and hand-ins share a batch and preserve the original journal receipt', () => {
  const hand = {id:'new-hand',type:'giveItem',description:'Give the RAM',maps:[],
    itemNeeds:[{role:'handover',itemIds:[ram],count:5,foundInRaid:false}]};
  const find = {id:'new-find',description:'Find the Memento RAM modules', maps:[]};
  const after = {id:'report',description:'Report to Mechanic',storyStepRequirements:[['new-hand']]};
  const result = boreasMaterialObjectives(chapter,[hand,find,after],'pve');
  assert.equal(result.filter(o => o.itemNeeds?.[0].itemIds[0] === ram).length,2);
  const merged = result.find(o => o.id === canonical(ram));
  assert.equal(merged.providerId,'new-hand');
  assert.equal(merged.count,5);
  assert.equal(merged.itemNeeds[0].foundInRaid,false);
  assert.equal(result.find(o => o.id === find.id).itemNeeds[0].batchId,merged.itemNeeds[0].batchId);
  assert.deepEqual(result.find(o => o.id === after.id).storyStepRequirements,[[canonical(ram)]]);
  const duplicate = boreasMaterialObjectives(chapter,[hand,{...hand,id:'repeat'}],'pve');
  assert.equal(duplicate.some(o => o.id === canonical(ram)),false);
});
