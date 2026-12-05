import test from 'node:test';
import assert from 'node:assert/strict';
import story from '../src/story-chapters.json' with {type:'json'};
import { chapterChoices, mergeStoryProgress, normalizeStoryChoices, recordStoryChoice, storyChoiceImpact, storyChoicePatch, storyCompletionBlock, storyObjectiveRoute } from '../src/story-choices.js';
import { questStatusPatch, recordObjective, recordStatus } from '../src/quests.js';
import { planQuestLogImport } from '../src/quest-log-progress.js';

const falling = {...story.chapters.find(q => q.name === 'Falling Skies'),kind:'story'};
const given = '679cdee4ce3a208fee0ad65b', kept = '690177dcaaed5ef80cdcd1ef', retrieved = '679cdee4ce3a208fee0ad65a';
const id = falling.id, groupId = 'falling-skies-case';
const blank = () => ({storyChoices:{},completedObjectives:{},activeQuests:[],completedQuests:[],failedQuests:[],trackedQuests:[]});
function context(overrides) {
  const ctx = {state:{...blank(),...overrides},update(patch) { Object.assign(this.state,patch); }};
  return ctx;
}
const current = state => chapterChoices(state,id).find(g => g.id === groupId);

test('case handoff is one reversible choice; shared retrieval and other character progress survive corrections', () => {
  const ctx = context({completedObjectives:{other:['outside']}});
  recordObjective(ctx,falling,retrieved,true);
  assert.equal(current(ctx.state).selected,null);
  recordObjective(ctx,falling,kept,true);
  assert.equal(current(ctx.state).selected,'keep-case');
  assert.equal(storyObjectiveRoute(ctx.state,id,given).locked,true);
  recordObjective(ctx,falling,given,true);
  assert.deepEqual(ctx.state.completedObjectives[id],[retrieved,kept]);
  assert.deepEqual(storyChoiceImpact(ctx.state,groupId,'give-prapor'),[{chapterId:id,objectiveId:kept}]);
  recordStoryChoice(ctx,id,groupId,'give-prapor');
  assert.deepEqual(ctx.state.completedObjectives,{other:['outside'],[id]:[retrieved,given]});
  assert.equal(current(ctx.state).selected,'give-prapor');
  recordObjective(ctx,falling,given,true);
  recordObjective(ctx,falling,given,false);
  assert.equal(current(ctx.state).selected,null);
  recordStoryChoice(ctx,id,groupId,'');
  assert.equal(current(ctx.state).selected,null);
  ctx.readOnly = true;
  recordStoryChoice(ctx,id,groupId,'keep-case');
  recordObjective(ctx,falling,kept,true);
  assert.equal(current(ctx.state).selected,null);
});

test('legacy evidence is preserved, ambiguous paths cannot complete a chapter or feed both unlocks', () => {
  const original = {completedObjectives:{[id]:[kept,given,retrieved]}};
  const ctx = context(original);
  assert.equal(current(ctx.state).selected,null);
  assert.equal(current(ctx.state).conflict,true);
  for (const step of [given,kept]) assert.equal(storyObjectiveRoute(ctx.state,id,step).conflict,true);
  assert.ok(storyCompletionBlock(ctx.state,id));
  assert.deepEqual(questStatusPatch(ctx.state,falling,'completed'),{});
  recordStatus(ctx,falling,'completed');
  assert.deepEqual(ctx.state.completedQuests,[]);
  assert.deepEqual(original.completedObjectives[id],[kept,given,retrieved]);
  const data = {source:{mode:'regular'},quests:[falling]};
  const plan = planQuestLogImport(data,ctx.state,[{profile:'pmc',mode:'regular',time:1000,questId:id,status:'completed',timeSource:'message'}],
    {mode:'regular',profile:'pmc',now:2000,resolve:new Set([id])});
  assert.equal(plan.rows[0].action,'conflict');
  assert.equal(plan.rows[0].resolvable,false);
  assert.deepEqual(plan.patch,{});
  recordStoryChoice(ctx,id,groupId,'give-prapor');
  assert.deepEqual(ctx.state.completedObjectives[id],[given,retrieved]);
  recordStatus(ctx,falling,'completed');
  assert.ok(ctx.state.completedQuests.includes(id));
  const unknown = context();
  recordStatus(unknown,falling,'completed');
  assert.ok(unknown.state.completedQuests.includes(id));
  assert.equal(current(unknown.state).selected,null);
  assert.deepEqual(unknown.state.completedObjectives,{});
});

test('a stale objective edit cannot combine exclusive paths or undo a concurrent choice', () => {
  const previous = blank();
  const latest = {...previous,...storyChoicePatch(previous,id,groupId,'keep-case')};
  const patch = {completedObjectives:{[id]:[given,retrieved]}};
  const merged = mergeStoryProgress(latest,previous,patch,{...latest,...patch});
  assert.equal(current(merged).selected,'keep-case');
  assert.deepEqual(merged.completedObjectives[id],[retrieved]);
  const staleSwitch = storyChoicePatch(previous,id,groupId,'give-prapor');
  const protectedChoice = mergeStoryProgress(latest,previous,staleSwitch,{...latest,...staleSwitch});
  assert.equal(current(protectedChoice).selected,'keep-case');
});

test('only disclosed evidence is removed when correcting a route from another tab', () => {
  const initial = {...blank(),storyChoices:{[groupId]:'give-prapor'},completedObjectives:{[id]:[retrieved]}};
  const change = storyChoicePatch(initial,id,groupId,'keep-case');
  const latest = {...initial,completedObjectives:{[id]:[retrieved,given]}};
  const merged = mergeStoryProgress(latest,initial,change,{...latest,...change});
  assert.deepEqual(merged.completedObjectives,latest.completedObjectives);
  assert.equal(current(merged).selected,'give-prapor');
  const unrelated = {...initial,completedObjectives:{...initial.completedObjectives,other:['checked']}};
  const combined = mergeStoryProgress(unrelated,initial,change,{...unrelated,...change});
  assert.equal(current(combined).selected,'keep-case');
  assert.deepEqual(combined.completedObjectives.other,['checked']);
});

test('persisted route identities are checked against the catalogue and do not infer unknown outcomes', () => {
  assert.deepEqual(normalizeStoryChoices({[groupId]:'fake',other:'keep-case'}),{});
  assert.deepEqual(normalizeStoryChoices({[groupId]:'give-prapor',other:123}),{[groupId]:'give-prapor'});
  assert.equal(storyChoicePatch(blank(),id,groupId,'unverified'),null);
});

test('Kerman decisions constrain only proven endings; shared terminal steps stay available', () => {
  const ticket = story.chapters.find(q => q.name === 'The Ticket');
  const survivor = '68a6e8c834a37e244710d516', savior = '68a6e8f1a7455e5e23099ad8';
  const ctx = context();
  const group = id => chapterChoices(ctx.state,ticket.id).find(g => g.id === id);
  const accepted = '68e2e61ba1f1d0daa8d25101';
  recordStoryChoice(ctx,ticket.id,'ticket-offer','accept');
  assert.ok(ctx.state.completedObjectives[ticket.id].includes(accepted));
  assert.equal(group('ticket-ending').options.find(o => o.id === survivor).locked,true);
  assert.equal(group('ticket-ending').options.find(o => o.id === savior).locked,false);
  recordStoryChoice(ctx,ticket.id,'ticket-ending',survivor);
  assert.equal(group('ticket-ending').selected,null);
  recordStoryChoice(ctx,ticket.id,'ticket-evidence-offer','refuse');
  assert.equal(group('ticket-ending').options.filter(o => !o.locked).length,1);
  assert.equal(group('ticket-evidence-delivery').options.every(o => o.locked),true);
  recordStoryChoice(ctx,ticket.id,'ticket-evidence-offer','');
  recordStoryChoice(ctx,ticket.id,'ticket-ending',savior);
  assert.equal(group('ticket-ending').selected,savior);
  assert.equal(storyObjectiveRoute(ctx.state,ticket.id,group('ticket-ending').sharedObjectiveIds[0]).locked,false);
});

test('completing the BTR conflict closes Savior and the BTR receipt only in its documented modes', () => {
  const id = story.chapters.find(q => q.name === 'The Ticket').id;
  const friend = '67460662d0fbbc74ca0f7229', receipt = '68eadb1dd5f0fec15aecfa7d', savior = '68a6e8f1a7455e5e23099ad8';
  const option = state => chapterChoices(state,id).find(g => g.id === 'ticket-ending').options.find(o => o.id === savior);
  for (const mode of ['regular','pve','seasonal']) {
    const active = {...blank(),mode,activeQuests:[friend]};
    assert.equal(option(active).locked,false);
    const completed = {...active,activeQuests:[],completedQuests:[friend]};
    assert.equal(option(completed).locked,mode !== 'seasonal');
    assert.equal(storyObjectiveRoute(completed,id,receipt).locked,mode !== 'seasonal');
  }
});

test('choice corrections identify later chapter evidence and preserve unrelated steps there', () => {
  const ctx = context();
  recordStoryChoice(ctx,id,groupId,'give-prapor');
  const group = current(ctx.state);
  const downstream = group.options.find(o => o.id === 'give-prapor').dependentObjectives[0];
  const later = {...story.chapters.find(q => q.id === downstream.chapterId),kind:'story'};
  const linked = downstream.objectiveIds[0], shared = chapterChoices(ctx.state,later.id).find(g => g.id === 'ticket-ending').sharedObjectiveIds[0];
  recordObjective(ctx,later,linked,true);
  recordObjective(ctx,later,shared,true);
  assert.ok(storyChoiceImpact(ctx.state,groupId,'keep-case').some(row => row.chapterId === later.id && row.objectiveId === linked));
  recordStoryChoice(ctx,id,groupId,'keep-case');
  assert.deepEqual(ctx.state.completedObjectives[later.id],[shared]);
  assert.equal(storyObjectiveRoute(ctx.state,later.id,linked).locked,true);
});

test('concurrent contradictory evidence prevents a stale chapter completion and its timestamp from being saved', () => {
  const before = {...blank(),activeQuests:[id],trackedQuests:[id]};
  const latest = {...before,completedObjectives:{[id]:[given,kept]}};
  const patch = {...questStatusPatch(before,falling,'completed'),questCompletedAt:{[id]:100},questLogReceipts:{[id]:{time:100,status:'completed',owned:true}}};
  const merged = mergeStoryProgress(latest,before,patch,{...latest,...patch});
  assert.deepEqual(merged.completedQuests,[]);
  assert.deepEqual(merged.activeQuests,[id]);
  assert.deepEqual(merged.trackedQuests,[id]);
  assert.deepEqual(merged.questLogReceipts,{});
  assert.deepEqual(merged.questCompletedAt,{});
});

test('BTR standing entered before a side completion stays historical; a later stale edit cannot claim it', () => {
  const id = story.chapters.find(q => q.name === 'The Ticket').id;
  const friend = '67460662d0fbbc74ca0f7229', receipt = '68eadb1dd5f0fec15aecfa7d';
  const before = {...blank(),mode:'pve'};
  const latest = {...before,completedQuests:[friend]};
  const add = {completedObjectives:{[id]:[receipt]}};
  const guarded = mergeStoryProgress(latest,before,add,{...latest,...add});
  assert.deepEqual(guarded.completedObjectives[id],[]);
  const recorded = {...before,...add};
  const history = mergeStoryProgress(recorded,recorded,{completedQuests:[friend]},{...recorded,completedQuests:[friend]});
  assert.deepEqual(history.completedObjectives[id],[receipt]);
  assert.equal(storyObjectiveRoute(history,id,receipt).locked,true);
  assert.equal(storyObjectiveRoute(history,id,receipt).historical,true);
});

test('same-batch log completions cannot establish a chapter before observing a contradictory side completion', () => {
  const chapter = {...story.chapters.find(q => q.name === 'The Ticket'),kind:'story'};
  const friend = {id:'67460662d0fbbc74ca0f7229',name:'Choose Your Friends Wisely',kind:'side',objectives:[]};
  const state = {...blank(),storyChoices:{'ticket-ending':'68a6e8f1a7455e5e23099ad8'}};
  const data = {source:{mode:'regular'},quests:[chapter,friend]};
  const events = [chapter,friend].map(q => ({questId:q.id,status:'completed',profile:'pmc',mode:'regular',time:100,timeSource:'message'}));
  const plan = planQuestLogImport(data,state,events,{mode:'regular',profile:'pmc',now:200});
  assert.equal(plan.rows.find(row => row.questId === chapter.id).action,'conflict');
  assert.deepEqual(plan.patch.completedQuests,[friend.id]);
  assert.equal(plan.patch.questLogReceipts[chapter.id],undefined);
});

test('dated chapter endings survive later side lockouts across log order, import, and journal reload', () => {
  const chapter = {...story.chapters.find(q => q.name === 'The Ticket'),kind:'story'};
  const friend = {id:'67460662d0fbbc74ca0f7229',name:'Choose Your Friends Wisely',kind:'side',objectives:[]};
  const btr = '68eadb1dd5f0fec15aecfa7d', savior = '68a6e8f1a7455e5e23099ad8';
  const state = {...blank(),storyChoices:{'ticket-ending':savior},completedObjectives:{[chapter.id]:[btr]}};
  const data = {source:{mode:'pve'},quests:[chapter,friend]};
  const event = (quest,time,timeSource = 'message') => ({questId:quest.id,status:'completed',profile:'pmc',mode:'pve',time,timeSource});
  const options = {mode:'pve',profile:'pmc',now:1_000};
  for (const records of [[event(chapter,100),event(friend,400)], [event(friend,400),event(chapter,100)]]) {
    const plan = planQuestLogImport(data,state,records,options);
    assert.equal(plan.counts.apply,2);
    assert.deepEqual(plan.patch.questCompletedAt,{[friend.id]:400,[chapter.id]:100});
    const saved = mergeStoryProgress(state,state,plan.patch,{...state,...plan.patch});
    const read = JSON.parse(JSON.stringify(saved));
    assert.deepEqual(new Set(read.completedQuests),new Set([chapter.id,friend.id]));
    assert.equal(chapterChoices(read,chapter.id).find(group => group.id === 'ticket-ending').selected,savior);
    assert.equal(storyObjectiveRoute(read,chapter.id,btr).locked,false);
    assert.deepEqual(read.completedObjectives[chapter.id],[btr]);
    assert.deepEqual(planQuestLogImport(data,read,records,options).patch,{});
  }
  const olderBlocker = {...state,completedQuests:[friend.id],questCompletedAt:{[friend.id]:400}};
  const recovered = planQuestLogImport(data,olderBlocker,[event(chapter,100)],options);
  assert.deepEqual(recovered.patch.questCompletedAt,{[friend.id]:400,[chapter.id]:100});
  for (const [chapterTime,sideTime,chapterClock,sideClock] of [
    [400,100,'message','message'],[100,100,'message','message'],[100,400,'log','message'],[100,400,'message','log']
  ]) {
    const denied = planQuestLogImport(data,state,[event(chapter,chapterTime,chapterClock),event(friend,sideTime,sideClock)],options);
    assert.equal(denied.rows.find(row => row.questId === chapter.id).action,'conflict');
    assert.equal(denied.patch.questLogReceipts[chapter.id],undefined);
  }
});

test('route-dependent materials identify the prior chapter while shared Terminal objectives remain common', () => {
  const state = blank();
  const group = current(state);
  const option = group.options.find(o => o.id === 'give-prapor');
  const dependent = option.dependentObjectives[0];
  const pending = storyObjectiveRoute(state,dependent.chapterId,dependent.objectiveIds[0]);
  assert.equal(pending.pendingPath,option.label);
  assert.equal(pending.choiceChapterId,id);
  const selected = {...state,storyChoices:{[groupId]:option.id}};
  const active = storyObjectiveRoute(selected,dependent.chapterId,dependent.objectiveIds[0]);
  assert.equal(active.activePath,option.label);
  assert.equal(active.pendingPath,undefined);
  const required = dependent.requiredOnPathIds[0];
  assert.ok(required);
  assert.equal(storyObjectiveRoute(selected,dependent.chapterId,required).requiredOnPath,true);
  assert.equal(storyObjectiveRoute(state,dependent.chapterId,required).requiredOnPath,false);
  const ending = chapterChoices(state,dependent.chapterId).find(g => g.id === 'ticket-ending');
  assert.equal(storyObjectiveRoute(state,ending.chapterId,ending.sharedObjectiveIds[0]).sharedEnding,true);
});

test('a replay superseded by a manual correction remains ignored when a later choice is incompatible', () => {
  const state = {...blank(),activeQuests:[id],completedObjectives:{[id]:[given,kept]},
    questLogReceipts:{[id]:{status:'completed',time:100,owned:false}}};
  const data = {source:{mode:'pve'},quests:[falling]};
  const event = {questId:id,profile:'pmc',mode:'pve',status:'completed',time:100,timeSource:'message'};
  const replay = planQuestLogImport(data,state,[event],{mode:'pve',profile:'pmc',now:1_000});
  assert.equal(replay.rows[0].action,'unchanged');
  assert.deepEqual(replay.patch,{});
});
