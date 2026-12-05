import test from 'node:test';
import assert from 'node:assert/strict';
import story from '../src/story-chapters.json' with {type:'json'};
import events from '../src/event-reference.json' with {type:'json'};
import { mergeObjectiveCounts, normalizeObjectiveCounts, objectiveDone, objectiveProgress, remainingItemCount } from '../src/objective-progress.js';
import { questStatusPatch, recordObjective, recordObjectiveProgress, recordStatus } from '../src/quests.js';
import { chapterChoices, mergeStoryProgress, storyChoiceImpact, storyChoicePatch, storyObjectiveRoute } from '../src/story-choices.js';
import { planQuestLogImport } from '../src/quest-log-progress.js';

const kill = {id:'kills',type:'shoot',count:5};
const find = {id:'find',type:'findItem',count:3,itemNeeds:[{role:'find',itemIds:['pliers','toolset'],count:3}]};
const give = {id:'give',type:'giveItem',count:3,itemNeeds:[{role:'handover',itemIds:['pliers','toolset'],count:3}],optional:true};
const side = {id:'ordinary',kind:'side',name:'Tools',objectives:[kill,find,give]};
const storyChapter = name => ({...story.chapters.find(q => q.name === name),kind:'story'});
function context(state = {},quests = [side]) {
  const ctx = {state, data:{source:{mode:'regular'},quests}, update(patch) { this.state = {...this.state,...patch}; }};
  return ctx;
}

test('repeated game actions have counters while thresholds, timers and compound item lists remain checklist steps', () => {
  for (const type of ['shoot','extract','findItem','giveItem','sellItem','plantItem','mark','useItem','findQuestItem']) {
    assert.deepEqual(objectiveProgress({},side,{id:'id',type,count:5}),{target:5,current:0,remaining:5},type);
  }
  for (const type of ['skill','playerLevel','traderLevel','globalVariable','taskStatus','experience','timer','unknown']) {
    assert.equal(objectiveProgress({},side,{type,count:15}),null,type);
  }
  for (const count of [1,0,-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1,'3']) {
    assert.equal(objectiveProgress({},side,{type:'shoot',count}),null);
  }
  const tour = storyChapter('Tour');
  const woods = tour.objectives.find(o => o.id === '68c42742aba9a345346af424');
  assert.equal(objectiveProgress({},tour,woods).target,3);
  assert.equal(objectiveProgress({},tour,tour.objectives.find(o => o.id === '69bd84e421fa07eadaa652b5')).target,3);
  assert.equal(objectiveProgress({},tour,tour.objectives.find(o => o.id === '69bd84d0e08ef0a8d3a85950')),null);
  assert.equal(objectiveProgress({},tour,tour.objectives.find(o => o.description.includes('250,000 RUB'))).target,250000);
  assert.equal(objectiveProgress({},tour,{count:1,itemNeeds:[find.itemNeeds[0],give.itemNeeds[0]]}),null);
  for (const event of events) for (const q of event.tasks) for (const o of q.objectives || []) {
    if (o.count > 1) assert.equal(objectiveProgress({},q,o)?.target,o.count,o.description);
  }
});

test('each step retains its own partial count; a checkbox, bulk completion and reopening share the same progress', () => {
  const ctx = context({objectiveCounts:{unrelated:{step:4}}});
  const read = o => objectiveProgress(ctx.state,side,o);
  recordObjectiveProgress(ctx,side,find.id,1);
  recordObjectiveProgress(ctx,side,give.id,2);
  assert.deepEqual(read(find),{target:3,current:1,remaining:2});
  assert.equal(read(give).current,2);
  assert.equal(objectiveDone(ctx.state,side.id,find),false);
  for (const invalid of ['2',1.25,NaN,Infinity]) recordObjectiveProgress(ctx,side,find.id,invalid);
  assert.equal(read(find).current,1);
  recordObjectiveProgress(ctx,side,find.id,20,{relative:true});
  assert.equal(read(find).current,3);
  assert.ok(ctx.state.completedObjectives[side.id].includes(find.id));
  assert.deepEqual(ctx.state.objectiveCounts[side.id],{give:2});
  recordObjective(ctx,side,find.id,false);
  assert.equal(read(find).current,0);
  recordObjective(ctx,side,give.id,true);
  assert.deepEqual(ctx.state.objectiveCounts,{unrelated:{step:4}});
  recordObjectiveProgress(ctx,side,kill.id,3);
  recordStatus(ctx,side,'completed');
  assert.deepEqual(ctx.state.objectiveCounts,{unrelated:{step:4}});
  assert.equal(read(kill).current,5);
  recordObjectiveProgress(ctx,side,kill.id,-1,{relative:true});
  assert.deepEqual(ctx.state.completedQuests,[]);
  assert.deepEqual(ctx.state.activeQuests,[side.id]);
  assert.deepEqual(ctx.state.trackedQuests,[side.id]);
  assert.equal(read(kill).current,4);
  assert.equal(read(give).current,3);
  recordObjectiveProgress(ctx,side,kill.id,-100,{relative:true});
  assert.deepEqual(ctx.state.objectiveCounts,{unrelated:{step:4}});
  assert.equal(read(kill).current,0);
});

test('queued increments use the latest count and status; independent per-step edits merge across old snapshots', () => {
  const ctx = context(), updates = [];
  ctx.updateQuestProgress = edit => { updates.push(edit); };
  recordObjectiveProgress(ctx,side,kill.id,1,{relative:true});
  recordObjectiveProgress(ctx,side,kill.id,1,{relative:true});
  ctx.state = {objectiveCounts:{[side.id]:{kills:1}}};
  for (const edit of updates) ctx.update(edit(ctx.state));
  assert.equal(objectiveProgress(ctx.state,side,kill).current,3);
  const old = {objectiveCounts:{a:{one:1,two:3}}};
  const latest = {objectiveCounts:{a:{one:1,two:4},b:{three:6}}};
  const patch = {objectiveCounts:{a:{one:2,two:3}}};
  assert.deepEqual(mergeObjectiveCounts(latest,old,patch),{a:{one:2,two:4},b:{three:6}});
  assert.deepEqual(mergeObjectiveCounts(latest,old,{objectiveCounts:{a:{two:3}}}),{a:{two:4},b:{three:6}});
  assert.deepEqual(latest.objectiveCounts,{a:{one:1,two:4},b:{three:6}});
});

test('legacy full checklist records take precedence and untrusted stored quantities cannot grant a milestone', () => {
  const profile = {completedQuests:[side.id]};
  assert.equal(objectiveProgress(profile,side,find).current,3);
  const ctx = context(profile);
  recordObjectiveProgress(ctx,side,find.id,1);
  assert.equal(objectiveProgress(ctx.state,side,give).current,3);
  assert.equal(objectiveProgress(ctx.state,side,find).current,1);
  const bad = JSON.parse('{"a":{"valid":2,"zero":0,"negative":-3,"string":"5","constructor":20},"__proto__":{"bad":2},"empty":{},"list":[1,2],"x":null}');
  assert.deepEqual(normalizeObjectiveCounts(bad),{a:{valid:2}});
  const malformed = {objectiveCounts:{[side.id]:{find:99}}};
  assert.equal(objectiveProgress(malformed,side,find).current,2);
  assert.equal(objectiveDone(malformed,side.id,find),false);
});

test('remaining item demand counts compatible items once and preserves unknown or unrelated requirements', () => {
  const state = {objectiveCounts:{[side.id]:{find:2,kills:2}}};
  assert.equal(remainingItemCount(state,side,find,find.itemNeeds[0]),1);
  assert.equal(remainingItemCount(state,side,kill,{role:'use',count:5,consumed:false}),5);
  assert.equal(remainingItemCount(state,side,kill,{role:'handover',count:5}),5);
  assert.equal(remainingItemCount(state,side,find,{role:'use',count:3}),3);
  assert.equal(remainingItemCount(state,side,find,{role:'find',count:null}),null);
  assert.equal(remainingItemCount(state,side,{},{}),undefined);
});

test('log completion and reopen preserve side and event rules without inventing partial story progress', () => {
  const state = {objectiveCounts:{[side.id]:{kills:2,give:1},chapter:{find:1}}};
  const chapter = {...side,id:'chapter',kind:'story'};
  const data = {source:{mode:'regular'},quests:[side,chapter]};
  const records = data.quests.map(q => ({questId:q.id,status:'completed',mode:'regular',profile:'player',time:200,timeSource:'message'}));
  const result = planQuestLogImport(data,state,records,{mode:'regular',profile:'player',now:1_000});
  const next = {...state,...result.patch};
  assert.equal(result.counts.apply,2);
  assert.deepEqual(next.objectiveCounts,{chapter:{find:1}});
  assert.equal(objectiveProgress(next,chapter,find).current,1);
  assert.equal(objectiveProgress(next,side,find).current,3);
  assert.deepEqual(planQuestLogImport(data,next,records,{mode:'regular',profile:'player',now:1_000}).patch,{});
  const event = {...side,kind:'event'};
  assert.deepEqual(questStatusPatch(state,event,'completed').objectiveCounts,{[side.id]:{give:1},chapter:{find:1}});
});

test('read-only characters, archived events, edition waivers and failed sibling assignments reject writes', () => {
  const ctx = context();
  ctx.readOnly = true; recordObjectiveProgress(ctx,side,kill.id,3); assert.deepEqual(ctx.state,{});
  ctx.readOnly = false;
  const event = {...side,kind:'event',eventId:'closed'};
  ctx.data.events = [{id:'closed',startsAt:'2000-01-01',endsAt:'2000-02-01'}];
  recordObjectiveProgress(ctx,event,kill.id,3);
  assert.deepEqual(ctx.state,{});
  const waiver = {id:'68f3e4d558b556716299f8de',type:'shoot',count:2};
  const chapter = {...storyChapter('Falling Skies'),objectives:[waiver]};
  ctx.state = {edition:'prepare-for-escape'};
  recordObjectiveProgress(ctx,chapter,waiver.id,1); assert.deepEqual(ctx.state,{edition:'prepare-for-escape'});
  const lose = {...side,gates:{excludes:[{id:'win',statuses:['complete']}]}},
    win = {...side,id:'win',gates:{excludes:[{id:lose.id,statuses:['complete']}]}};
  ctx.data.quests = [lose,win]; ctx.state = {completedQuests:[win.id]};
  recordObjectiveProgress(ctx,lose,kill.id,3);
  assert.deepEqual(ctx.state,{completedQuests:[win.id]});
});

test('changing a story decision discloses partial supplies, preserves shared steps, and detects an intervening increase', () => {
  const falling = storyChapter('Falling Skies'), ticket = storyChapter('The Ticket');
  const group = chapterChoices({},falling.id).find(g => g.id === 'falling-skies-case');
  const route = group.options.find(o => o.id === 'give-prapor');
  const step = ticket.objectives.find(o => route.dependentObjectives[0].objectiveIds.includes(o.id) && objectiveProgress({},ticket,o)?.target === 3);
  assert.ok(step);
  const ctx = context({storyChoices:{[group.id]:route.id},objectiveCounts:{shared:{step:1}}},[falling,ticket]);
  recordObjectiveProgress(ctx,ticket,step.id,1);
  assert.equal(objectiveDone(ctx.state,ticket.id,step,'story'),false);
  const before = ctx.state;
  const change = storyChoicePatch(before,falling.id,group.id,'keep-case');
  assert.deepEqual(storyChoiceImpact(before,group.id,'keep-case'),[{chapterId:ticket.id,objectiveId:step.id,partialCount:1}]);
  recordObjectiveProgress(ctx,ticket,step.id,2);
  const latest = ctx.state;
  const guarded = mergeStoryProgress(latest,before,change,{...latest,...change});
  assert.equal(guarded.objectiveCounts[ticket.id][step.id],2);
  assert.equal(guarded.storyChoices[group.id],route.id);
  const confirmed = storyChoicePatch(latest,falling.id,group.id,'keep-case');
  ctx.state = mergeStoryProgress(latest,latest,confirmed,{...latest,...confirmed});
  assert.deepEqual(ctx.state.objectiveCounts,{shared:{step:1}});
  assert.ok(storyObjectiveRoute(ctx.state,ticket.id,step).locked);
  recordObjectiveProgress(ctx,ticket,step.id,2);
  assert.deepEqual(ctx.state.objectiveCounts,{shared:{step:1}});
});

test('all journal entry points reconsider direct and inherited faction locks against the latest character', () => {
  const parent = {...side,id:'faction-access',faction:'USEC'};
  const child = {...side,id:'child',faction:'Any',requirements:[{id:parent.id,statuses:['complete']}]};
  const ctx = context({faction:'USEC'},[parent,child]);
  const staleMap = new Map([parent,child].map(q => [q.id,{status:'available',reasons:[]}]));
  ctx.availability = staleMap;
  const fresh = {faction:'BEAR'};
  let attempts = 0;
  ctx.updateQuestProgress = edit => { ++attempts; assert.equal(edit(fresh),undefined); };
  for (const q of [parent,child]) {
    recordStatus(ctx,q,'completed');
    recordObjective(ctx,q,find.id,true);
    recordObjectiveProgress(ctx,q,kill.id,2);
  }
  assert.equal(attempts,6);
  assert.deepEqual(fresh,{faction:'BEAR'});
});
