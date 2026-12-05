import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeQuestLogReceipts, planQuestLogImport, protectManualQuestLogEdits } from '../src/quest-log-progress.js';

const side = {
  id:'first', name:'First task', kind:'side', objectives:[
    {id:'required'}, {id:'optional',optional:true}, {id:'one-route',route:'Mechanic'},
  ],
};
const story = { id:'chapter', name:'Chapter', kind:'story',objectives:[{id:'choice'},{id:'other',sourceQuestId:'internal-chapter-task'}] };
const data = { source:{mode:'regular'}, quests:[side,story,{id:'second',name:'Second task',kind:'side'}] };
const scope = { mode:'regular', profile:'pmc1', now:100_000 };
const initial = { trackedQuests:['first','second','chapter'],completedObjectives:{first:['optional'],chapter:['choice']} };
const event = (questId, status, time, extra = {}) => ({questId,status,time,mode:'regular',profile:'pmc1',timeSource:'message',...extra});
const plan = (state, events, options = {}) => planQuestLogImport(data,state,events,{...scope,...options});

test('applies each latest status once, completing all side objectives and preserving story choices', () => {
  const before = structuredClone(initial);
  const notifications = [event('first','completed',300),event('chapter','completed',400),event('first','active',100),event('second','failed',250)];
  const result = plan(initial,notifications);
  assert.deepEqual(initial,before);
  assert.deepEqual(result.counts,{apply:3,unchanged:0,conflict:0,ignored:0});
  assert.deepEqual(result.rows.map(row => row.questId),['chapter','first','second']);
  assert.deepEqual(result.patch.completedQuests,['first','chapter']);
  assert.deepEqual(result.patch.completedObjectives,{first:['optional','required','one-route'],chapter:['choice']});
  assert.deepEqual(result.patch.trackedQuests,['second']);
  assert.deepEqual(result.patch.activeQuests,[]);
  assert.deepEqual(result.patch.failedQuests,['second']);
  assert.deepEqual(result.patch.questCompletedAt,{first:300,chapter:400});
  const replay = plan({...initial,...result.patch},notifications);
  assert.deepEqual(replay.counts,{apply:0,unchanged:3,conflict:0,ignored:0});
  assert.deepEqual(replay.patch,{});
});

test('an accepted status owned by sync advances and a manual correction survives replays and new observations', () => {
  const accepted = {...initial,...plan(initial,[event('first','active',100)]).patch};
  const completed = plan(accepted,[event('first','completed',200)]);
  assert.equal(completed.rows[0].action,'apply');
  const done = {...accepted,...completed.patch};
  const backToActive = protectManualQuestLogEdits(done,{completedQuests:[],activeQuests:['first'],questCompletedAt:{}});
  assert.equal(backToActive.questLogReceipts.first.owned,false);
  const corrected = {...done,...backToActive};
  const seen = plan(corrected,[event('first','completed',200)],{resolve:new Set(['first'])});
  assert.deepEqual(seen.patch,{});
  const later = plan(corrected,[event('first','completed',300)]);
  assert.equal(later.rows[0].action,'conflict');
  assert.equal(later.rows[0].resolvable,true);
  const confirmed = plan(corrected,[event('first','completed',300)],{resolve:new Set(['first'])});
  assert.equal(confirmed.rows[0].previous,'active');
  assert.deepEqual(confirmed.patch.questCompletedAt,{first:300});
  assert.deepEqual(confirmed.patch.questLogReceipts.first,{time:300,status:'completed',owned:true});
});

test('matching existing manual states stay manual and verified completion times can backfill without replacing a recorded time', () => {
  const manual = {activeQuests:['first'],completedQuests:['second','chapter'],questCompletedAt:{chapter:21}};
  const matched = plan(manual,[event('first','active',40),event('second','completed',50),event('chapter','completed',60)]);
  assert.equal(matched.counts.apply,1);
  assert.deepEqual(matched.patch.questCompletedAt,{chapter:21,second:50});
  assert.ok(Object.values(matched.patch.questLogReceipts).every(receipt => !receipt.owned));
  const later = plan({...manual,...matched.patch},[event('first','failed',55)]);
  assert.equal(later.rows[0].action,'conflict');
  const withoutTime = plan({},[event('first','completed',50,{timeSource:'log'})]);
  assert.equal(withoutTime.patch.questCompletedAt,undefined);
  assert.deepEqual(withoutTime.patch.completedQuests,['first']);
});

test('only explicit review can replace a terminal status and previous completion times are cleared when reopening', () => {
  const initialDone = {completedQuests:['first'],questCompletedAt:{first:100,second:50}};
  const opened = event('first','active',150);
  const declined = plan(initialDone,[opened]);
  assert.equal(declined.rows[0].resolvable,true);
  assert.deepEqual(declined.patch,{});
  const replaced = plan(initialDone,[opened],{resolve:new Set(['first'])});
  assert.deepEqual(replaced.patch.questCompletedAt,{second:50});
  assert.deepEqual(replaced.patch.completedQuests,[]);
  assert.deepEqual(replaced.patch.activeQuests,['first']);
  assert.deepEqual(replaced.patch.trackedQuests,['first']);
  const reversedBatch = plan({},[opened,event('first','failed',110)]);
  assert.equal(reversedBatch.rows[0].action,'conflict');
});

test('opposing notifications at an equal time or from the same message cannot be forcibly resolved', () => {
  const options = {resolve:new Set(['first'])};
  for (const events of [
    [event('first','active',100),event('first','completed',100)],
    [event('first','active',100,{eventId:'message-1'}),event('first','failed',200,{eventId:'message-1'})],
  ]) {
    const res = plan({},events,options);
    assert.deepEqual(res.patch,{});
    assert.equal(res.rows[0].action,'conflict');
    assert.equal(res.rows[0].resolvable,false);
  }
  const done = { ...plan({},[event('first','completed',100)]).patch };
  const collision = plan(done,[event('first','failed',100)],options);
  assert.equal(collision.rows[0].resolvable,false);
  assert.deepEqual(collision.patch,{});
});

test('redelivered messages retain a verified hand-in time, older scans cannot roll back a later receipt', () => {
  const old = event('first','completed',100,{eventId:'message-1'});
  const delayed = event('first','completed',500,{timeSource:'log',eventId:'message-1'});
  const result = plan({},[delayed,old]);
  assert.equal(result.patch.questCompletedAt.first,100);
  assert.equal(result.patch.questLogReceipts.first.eventId,'message-1');
  for (const records of [[delayed],[event('first','active',50)]]) {
    const replay = plan(result.patch,records);
    assert.deepEqual(replay.patch,{});
    assert.equal(replay.rows[0].action,'unchanged');
  }
  const later = plan(result.patch,[event('first','completed',700,{eventId:'another'})]);
  assert.equal(later.patch.questCompletedAt,undefined);
});

test('selection excludes other characters, modes, unknown or repeatable quests, unscoped or invalid dates, and internal story task IDs', () => {
  const dataset = {...data,quests:[...data.quests,{id:'daily',kind:'side',repeatable:true},{id:'weekly',kind:'weekly'},
    {id:'restartable',kind:'side',restartable:true}]};
  const entries = [
    event('first','active',110,{mode:'pve'}),event('first','active',110,{profile:'pmc2'}),event('first','active',110,{profile:null}),
    event('first','active',99),event('first','active',scope.now+1),event('first','active',NaN),event('first',['active'],110),
    ...['unknown','daily','weekly','internal-chapter-task'].map(id => event(id,'completed',110)),
    event('restartable','active',120),
  ];
  const res = planQuestLogImport(dataset,{},entries,{...scope,since:100});
  assert.deepEqual(res.patch.activeQuests,['restartable']);
  assert.equal(res.counts.ignored,11);
  for (const options of [{mode:'pve'},{profile:''},{since:null},{since:-1}]) {
    assert.deepEqual(plan({},entries,options).patch,{});
  }
});

test('seasonal import requires the current open season and observation dates belonging to this character', () => {
  const season = {id:'season-two',start:100,end:500};
  const dataset = {...data,source:{mode:'seasonal',season}};
  const scoped = (time,extra) => event('first','active',time,{mode:'seasonal',...extra});
  const entries = [scoped(99),scoped(100,{seasonId:'season-one'}),scoped(100),scoped(500)];
  const options = {...scope,mode:'seasonal',now:400};
  const open = planQuestLogImport(dataset,{},entries,options);
  assert.deepEqual(open.patch.activeQuests,['first']);
  assert.equal(open.counts.ignored,3);
  assert.deepEqual(planQuestLogImport(dataset,{},entries,{...options,now:500}).patch,{});
  assert.deepEqual(planQuestLogImport({...dataset,source:{mode:'seasonal'}},{},entries,options).patch,{});
});

test('event log observations map to the correct active run and never leak historical progress to reissued permanent quests', () => {
  const stamp = date => Date.parse('2026-10-' + date + 'T12:00:00Z');
  const run = {id:'oct',modes:['regular'],startsAt:'2026-10-04T00:00:00Z',endsAt:'2026-10-08T00:00:00Z'};
  const dataset = {...data,events:[run],quests:[
    {id:'october-first',providerQuestId:'shared',kind:'event',eventId:'oct'},{id:'shared',kind:'side'},
  ]};
  const runPlan = (time,now,rows=dataset) => planQuestLogImport(rows,{},[event('shared','completed',time)],{...scope,now});
  assert.deepEqual(runPlan(stamp('06'),stamp('07')).patch.completedQuests,['october-first']);
  assert.deepEqual(runPlan(stamp('06'),stamp('09')).patch,{});
  assert.deepEqual(runPlan(stamp('09'),stamp('10')).patch.completedQuests,['shared']);
  assert.deepEqual(runPlan(stamp('03'),stamp('06')).patch,{});
  assert.deepEqual(runPlan(stamp('06'),stamp('07'),{...dataset,events:[{...run,endsAt:null}]}).patch,{});
  const duplicate = {...dataset,quests:[...dataset.quests,{id:'overlap',providerQuestId:'shared',kind:'event',eventId:'oct'}]};
  assert.deepEqual(runPlan(stamp('06'),stamp('07'),duplicate).patch,{});
});

test('receipt normalization accepts only known primitive values and strips unneeded metadata', () => {
  const raw = JSON.parse('{"__proto__":{"bad":true},"constructor":{"bad":true}}');
  Object.assign(raw,{first:{time:100,status:'completed',owned:true,eventId:'message',raw:'private'},second:{time:101,status:'failed',owned:false},
    wrong:{time:100,status:'done',owned:true}, malformed:{time:100,status:['active'],owned:true},missing:{status:'completed',owned:false},
    legacy:{time:100,status:'completed'},invalidId:{time:100,status:'active',owned:true,eventId:'arbitrary/path'}});
  assert.deepEqual(normalizeQuestLogReceipts(raw),{
    first:{time:100,status:'completed',owned:true,eventId:'message'},second:{time:101,status:'failed',owned:false},
    invalidId:{time:100,status:'active',owned:true},
  });
  assert.deepEqual(normalizeQuestLogReceipts(null),{});
  const unchanged = {trackedQuests:[]};
  const prior = {questLogReceipts:{first:raw.first},completedQuests:['first']};
  assert.strictEqual(protectManualQuestLogEdits(prior,unchanged),unchanged);
});

test('a later duplicate without a game timestamp does not discard an earlier dated notification from the same completion', () => {
  const events = [
    event('first','active',80),
    event('first','completed',100,{eventId:'message'}),
    event('first','completed',250,{timeSource:'log'}),
  ];
  const res = plan({},events);
  assert.equal(res.patch.questCompletedAt.first,100);
  assert.equal(res.patch.questLogReceipts.first.time,250);
  const reopened = plan({},[
    event('first','completed',100),event('first','active',200),event('first','completed',300,{timeSource:'log'}),
  ]);
  assert.equal(reopened.patch.questCompletedAt,undefined);
});
