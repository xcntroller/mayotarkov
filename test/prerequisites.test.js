import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questAvailability } from '../src/availability.js';

const side = id => ({ id, name: id, faction: 'Any', trader: 'Therapist', gates: { minimumLevel: 1 }, level: 1 });
const evaluate = (quests, state = {}, data = {}) => questAvailability({ source: { mode: 'regular' }, quests, ...data }, state);
const source = 'https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=regular';
const pool = { traderId: 'trader', loyaltyLevel: 2, verification: 'verified', coverage: 'complete' };
function counterTask(counter, overrides) {
  return { ...side('target'), gates: { minimumLevel: 1, other: [
    { type: 'globalVariable', id: 'condition', variableId: 'counter', compare: '>=', value: 2, taskPool: pool, counter, source, ...overrides },
  ] } };
}
const contributors = ['a', 'b', 'c', 'd'].map(side);

test('verified distinct task counters require recorded completions and expose eligible quests', () => {
  const criteria = counterTask({ type: 'distinctTaskCompletions', taskIds: ['a','b','b','c'] });
  const result = state => evaluate([criteria, ...contributors], state).get(criteria.id);
  const oldCheck = ['target:globalVariable:condition:counter:>=:2'];
  assert.equal(result({ completedQuests: ['a', 'a', 'd'], activeQuests: ['b'], failedQuests: ['c'], confirmedGates: oldCheck }).status, 'blocked');
  const met = result({ completedQuests: ['b','c'] });
  assert.equal(met.status, 'available');
  const reason = met.reasons.find(r => r.qualifyingQuestIds);
  assert.deepEqual(reason.qualifyingQuestIds, ['a','b','c']);
  assert.deepEqual([reason.requiredCount, reason.completedCount, reason.source, reason.key], [2,2,source,undefined]);
});

test('verified groups distinguish all tasks from alternatives, with one count for each satisfied group', () => {
  const target = counterTask({ type: 'taskGroupCompletions', groups: [['a','b'], { anyOf: ['c','d'] }] });
  const result = completedQuests => evaluate([target,...contributors], { completedQuests }).get(target.id);
  assert.equal(result(['a','c','d']).status, 'blocked');
  const reason = result(['a','b','c','d']).reasons.find(r => r.qualifyingGroups);
  assert.equal(reason.state, 'met');
  assert.equal(reason.completedCount, 2);
  assert.deepEqual(reason.qualifyingGroups, [
    { rule:'all', questIds:['a','b'], complete:true }, { rule:'any', questIds:['c','d'], complete:true },
  ]);
});

test('unverified pools and missing members remain distinct from character records', () => {
  const partial = counterTask({ type:'distinctTaskCompletions', taskIds:['a','b'] }, { taskPool: {...pool, coverage:'partial'} });
  const missing = counterTask({ type:'distinctTaskCompletions', taskIds:['a','retired'] });
  const reason = (quest, state) => evaluate([quest, ...contributors],state).get(quest.id).reasons.at(-1);
  const unverified = reason(partial,{ completedQuests:['a','b'] });
  assert.equal(unverified.state, 'unknown');
  assert.equal(unverified.unknownKind, 'source');
  assert.equal(unverified.qualifyingQuestIds, undefined);
  assert.equal(unverified.source, source);
  assert.equal(reason(missing, {}).state, 'unmet', 'The missing record cannot reach the two-task threshold on its own');
  assert.equal(reason(missing, { completedQuests:['a','retired'] }).unknownKind, 'source', 'An ID missing from this mode cannot establish a completion');
  const faction = { ...side('faction'), faction:'USEC' };
  assert.equal(evaluate([faction]).get('faction').reasons.at(-1).unknownKind, 'character');
});

test('a verified trader PMC floor blocks low-level profiles but never grants unrecorded loyalty', () => {
  const quest = { ...side('ll'), gates: { minimumLevel:1, traders: [
    { id:'ll2', type:'level', trader:'Therapist', traderId:'t', compare:'>=', value:2, source },
  ] } };
  const criterion = state => evaluate([quest], state, { traderLevelFloors: { t: { 2: 6 } } }).get('ll').reasons.at(-1);
  assert.equal(criterion({ level:5 }).state, 'unmet');
  assert.match(criterion({ level:5 }).evidenceLabel, /PMC level 6/);
  assert.equal(criterion({ level:6 }).state, 'unknown');
  assert.equal(criterion({level:6, traderLevels:{ t:1 }}).state, 'unmet');
  assert.equal(criterion({level:1, traderLevels:{ t:2 }}).state, 'met', 'An actual recorded trader level takes precedence');
});

test('explicit edition and prestige values override legacy checks; accepted EOD quests prove account access', () => {
  const first = side('666314b4d7f171c4c20226c3');
  const second = side('666314bafd5ca9577902e03a');
  const rank = { ...side('rank'), gates: { minimumLevel:1, prestige:2 } };
  const records = [first, second, rank];
  const fields = state => {
    const results = evaluate(records,state);
    return [results.get(second.id).reasons.find(r=>r.profileField==='eodEntitlement'),
      results.get(rank.id).reasons.find(r=>r.profileField==='prestige')];
  };
  const legacy = { confirmedGates:['edge-of-darkness-entitlement','prestige:2'] };
  assert.deepEqual(fields(legacy).map(r=>r.state), ['met','met']);
  assert.deepEqual(fields({...legacy, eodEntitlement:false, prestige:0}).map(r=>r.state), ['unmet','unmet']);
  assert.deepEqual(fields({ eodEntitlement:true, prestige:3 }).map(r=>r.state), ['met','met']);
  const [proved] = fields({ activeQuests:[first.id] });
  assert.equal(proved.state, 'met');
  assert.match(proved.evidenceLabel, /active/);
  assert.equal(fields({ trackedQuests:[first.id], failedQuests:[first.id] })[0].state, 'unknown');
});

test('conflicting published starts require an offer only where the two sources would give different results', () => {
  const prior = { ...side('prior'), requirements: [{ id:'a',statuses:['complete'] }],
    startReference:{ conflicts:[{ kind:'alternatePrerequisite', id:'alternate', nativeQuestId:'a', nativeStatuses:['complete'], alternateQuestId:'b', alternateStatuses:['complete'], source }] } };
  const level = { ...side('level'), level:46, gates:{minimumLevel:46},
    startReference:{ conflicts:[{ kind:'alternateLevel', id:'alternate-level', nativeLevel:46, alternateLevel:36, source }] } };
  const quests = [prior,level,...contributors];
  const result = (quest,profile) => evaluate(quests,profile).get(quest.id);
  assert.equal(result(prior,{ completedQuests:[] }).status, 'blocked');
  assert.equal(result(prior,{ completedQuests:['a','b'] }).status, 'available');
  for (const completedQuests of [['a'],['b']]) {
    const pending = result(prior,{completedQuests});
    assert.equal(pending.status, 'needs-confirmation');
    const reason = pending.reasons.find(r => r.key);
    assert.equal(reason.unknownKind, 'source');
    assert.equal(result(prior,{completedQuests,confirmedGates:[reason.key]}).status,'available');
  }
  assert.equal(result(level,{level:35}).status,'blocked');
  assert.equal(result(level,{level:40}).status,'needs-confirmation');
  assert.equal(result(level,{level:46}).status,'available');
});
