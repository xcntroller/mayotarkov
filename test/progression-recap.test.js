import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProgressRecap, progressionRecap, recordProgressRecap, renderProgressionRecap } from '../src/progression-recap.js';
import { traderProgress } from '../src/quest-milestones.js';

const day = 86400000;
const now = Date.parse('2026-12-05T12:00:00Z');
const therapist = '54cb57776803fa99248b456e';
const fence = '579dc571d53a0658a154fbec';
const task = (id,rep=0) => ({id,name:id,kind:'side',trader:'Therapist',traderId:therapist,objectives:[],
  traderStandingRewards:[{traderId:therapist,value:rep,stage:'finish'}]});
const tiers = max => Array.from({length:max},(_,i)=>({level:i+1}));
const data = {source:{mode:'regular'},quests:[task('first',.3),task('later'),task('legacy'),task('old')],
  skills:[{id:'Endurance',name:'Endurance'}],hideoutStations:[
    {id:'stash',slug:'stash',name:'Stash',levels:tiers(4)},
    {id:'bench',slug:'workbench',name:'Workbench',levels:tiers(3)}
  ],traderLevelFloors:{[therapist]:{1:1}}};
const blank = {edition:'standard',faction:'USEC',level:15,completedQuests:[],activeQuests:[],failedQuests:[],questCompletedAt:{},skillLevels:{},hideoutLevels:{}};
const recap = (state,at=now,ds=data) => progressionRecap({data:ds,state,traderProgress:traderProgress(ds,state)},at);
function edit(previous,patch,at=now,ds=data) {
  const next={...previous,...patch};
  next.progressRecap=recordProgressRecap(ds,previous,next,patch,at);
  return next;
}

test('older undated tasks are excluded; existing confirmed timestamps and observed task completions are counted once',()=>{
  const saved={...blank,completedQuests:['legacy','old','later'],questCompletedAt:{old:now-8*day,later:now-day}};
  assert.deepEqual(recap(saved).tasks.map(row=>row.id),['later']);
  const recorded=edit(saved,{completedQuests:[...saved.completedQuests,'first']});
  assert.deepEqual(recap(recorded).tasks.map(row=>[row.id,row.dated]),[['first',false],['later',true]]);
  assert.equal(recap(recorded).reputation[0].delta,.3);
  const repeated=edit(recorded,{completedQuests:[...recorded.completedQuests]});
  assert.deepEqual(repeated.progressRecap,recorded.progressRecap);
  // A newly confirmed date takes precedence over an observation date, even for delayed logs.
  const dated=edit(repeated,{questCompletedAt:{...saved.questCompletedAt,first:now-9*day}});
  assert.deepEqual(recap(dated).tasks.map(row=>row.id),['later']);
});

test('a reopened task removes its completion observation and reverses its reputation reward',()=>{
  const completed=edit(blank,{completedQuests:['first']},now-2*day);
  const reopened=edit(completed,{completedQuests:[],activeQuests:['first']},now-day);
  assert.equal(recap(reopened).tasks.length,0);
  assert.deepEqual(recap(reopened).reputation,[]);
  const again=edit(reopened,{completedQuests:['first'],activeQuests:[]});
  assert.equal(recap(again).tasks.length,1);
  assert.equal(recap(again).tasks[0].at,now);
  assert.equal(recap(again).reputation[0].delta,.3);
});

test('recorded skill and hideout changes are net edits, and automatic starting tiers are not counted',()=>{
  const initial=edit(blank,{skillLevels:{Endurance:4},hideoutLevels:{stash:2,bench:1}},now-2*day);
  const corrected=edit(initial,{skillLevels:{Endurance:2},hideoutLevels:{stash:2,bench:0}},now-day);
  const result=recap(corrected);
  assert.deepEqual(result.skill.map(({id,delta})=>[id,delta]),[['Endurance',2]]);
  assert.deepEqual(result.hideout.map(({id,delta})=>[id,delta]),[['stash',1]]);
  assert.deepEqual(recap(edit(blank,{edition:'unheard'})).hideout,[]);
  const old=edit(blank,{skillLevels:{Endurance:3}},now-8*day);
  assert.deepEqual(recap(old).skill,[]);
  const other={...data,source:{mode:'pve'}};
  assert.deepEqual(recap(blank,now,other).skill,[]);
});

test('archive history loads without generating events and normalizes unsafe, old or oversized data',()=>{
  const source=edit(blank,{skillLevels:{Endurance:2}},now-day);
  const restored=JSON.parse(JSON.stringify(source));
  assert.deepEqual(recap(restored),recap(source));
  assert.deepEqual(recap(restored,now+8*day).skill,[]);
  const row={at:now,metric:'skill',id:'Endurance',delta:1};
  assert.deepEqual(normalizeProgressRecap([row,{...row,at:now-15*day},{...row,at:now+1},{...row,id:'__proto__'},{...row,delta:52}],now),[row]);
  assert.equal(normalizeProgressRecap(Array(4100).fill(row),now).length,4096);
  const html=renderProgressionRecap({data,state:source,traderProgress:traderProgress(data,source)},now);
  assert.match(html,/Weekly recap/);
  assert.match(html,/Skill levels<\/dt><dd>\+2/);
  assert.match(html,/Undated earlier progress is excluded/);
});
