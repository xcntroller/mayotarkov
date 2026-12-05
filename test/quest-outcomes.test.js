import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { questAvailability } from '../src/availability.js';
import { recordedQuestStates } from '../src/quest-milestones.js';
import { questStatusPatch } from '../src/quests.js';
import { planQuestLogImport } from '../src/quest-log-progress.js';
import { updateRaidReport } from '../src/raid-debrief.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { snapshotFile } from '../src/modes.js';
import story from '../src/story-chapters.json' with {type:'json'};

const chemical = '597a0f5686f774273b74f676', big = '597a171586f77405ba6887d3', curiosity = '597a160786f77477531d39d2';
const side = (id,extra) => ({id,name:id,kind:'side',trader:'Therapist',faction:'Any',level:1,objectives:[],gates:{minimumLevel:1},...extra});
const taskRule = (id,status) => ({id,statuses:[status]});
const accepted = 'record-accepted', exactExclusion = 'exact-exclusion', failure = 'failure-reward';
const bootstrap = {level:79,edition:'standard',faction:'USEC'};

for (const mode of ['regular','pve','seasonal']) {
  const snapshot = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const live = withTaskCatalog(snapshot,story);
  const quests = live.quests.filter(q => [chemical,big,curiosity].includes(q.id));
  const data = {...live,quests:[...quests,
    side(accepted,{requirements:[taskRule(chemical,'active')]}),
    side(exactExclusion,{gates:{minimumLevel:1,excludes:[taskRule(chemical,'active')]}}),
    side(failure,{requirements:[taskRule(curiosity,'failed')]})]};
  const quest = id => quests.find(q => q.id === id);
  const get = state => questAvailability(data,{...bootstrap,...state});
  const prerequisite = (result,id) => result.reasons.find(reason => reason.questId === id);
  const commit = (state,id,status) => ({...state,...questStatusPatch(state,quest(id),status,undefined,data.quests)});

  test(mode + ' selects one chemical hand-in, counts success as acceptance, and restores independent sibling states on correction', () => {
    const initial = {...bootstrap,activeQuests:[big],failedQuests:[curiosity]};
    const winner = commit(initial,chemical,'completed'), rows = get(winner);
    assert.deepEqual(rows.get(big).choiceFailure,{id:chemical,name:'Chemical - Part 4'});
    assert.equal(rows.get(big).status,'failed');
    assert.equal(rows.get(curiosity).status,'failed');
    assert.equal(prerequisite(rows.get(accepted),chemical).state,'met');
    assert.equal(prerequisite(rows.get(exactExclusion),chemical).state,'met','an active-only exclusion stays exact');
    assert.equal(prerequisite(rows.get(failure),curiosity).state,'met');
    assert.deepEqual(questStatusPatch(winner,quest(big),'completed',undefined,data.quests),{});
    assert.ok(!winner.failedQuests.includes(big),'the original independent records remain intact');
    const changed = updateRaidReport(data,initial,winner,'manual',100);
    assert.ok(changed.changes.some(row => row.id === big && row.status === 'failed'));
    const restored = get(commit(winner,chemical,''));
    assert.equal(restored.get(big).status,'active');
    assert.equal(restored.get(curiosity).status,'failed');
    assert.equal(restored.get(big).choiceFailure,undefined);

    const legacy = get({completedQuests:[big]});
    assert.equal(legacy.get(chemical).status,'failed');
    assert.equal(legacy.get(curiosity).choiceFailure.id,big);
    const failed = get({failedQuests:[chemical]});
    assert.equal(prerequisite(failed.get(curiosity),chemical).state,'met','a failed handover leaves sibling offers open');
    assert.equal(prerequisite(failed.get(accepted),chemical).state,'unmet','unrelated failed tasks do not prove acceptance');
    assert.equal(failed.get(big).choiceFailure,undefined);
  });
}

const sideData = {source:{mode:'regular'},quests:[side('A',{gates:{excludes:[taskRule('B','complete')]}}),
  side('B',{gates:{excludes:[taskRule('A','complete')]}}),side('C',{gates:{excludes:[taskRule('A','complete')]}})]};
const options = {mode:'regular',profile:'player',now:1_000};
const event = (questId,status,time) => ({questId,status,time,timeSource:'message',mode:'regular',profile:'player'});
const imported = (state,events) => planQuestLogImport(sideData,state,events,options);
test('only reciprocal, current side tasks inherit a failure, and legacy conflicting successes remain correctable', () => {
  const q = sideData.quests;
  const raw = {completedQuests:['A']};
  assert.deepEqual([...recordedQuestStates(raw,q)], [['A','complete'],['B','failed']]);
  assert.equal(questAvailability(sideData,raw).get('C').status,'blocked','one-way conditions retain their published trigger');
  const conflicting = {completedQuests:['A','B']}, rows = questAvailability(sideData,conflicting);
  assert.equal(rows.get('B').status,'completed');
  assert.match(rows.get('A').reasons.at(-1).label,/Conflicting hand-ins/);
  const fixed = {...conflicting,...questStatusPatch(conflicting,q[1],'',undefined,q)};
  assert.equal(recordedQuestStates(fixed,q).get('B'),'failed');
});

test('one log scan applies the hand-in and derives its reported consequence regardless of message order', () => {
  for (const events of [[event('A','completed',500),event('B','failed',500)], [event('B','failed',500),event('A','completed',500)]]) {
    const result = imported({},events);
    assert.deepEqual(result.counts,{apply:1,unchanged:1,conflict:0,ignored:0});
    assert.deepEqual(result.patch.completedQuests,['A']);
    assert.ok(!result.patch.failedQuests.includes('B'));
    assert.equal(recordedQuestStates(result.patch,sideData.quests).get('B'),'failed');
    assert.deepEqual(imported(result.patch,events).counts,{apply:0,unchanged:2,conflict:0,ignored:0});
    const corrected = {...result.patch,...questStatusPatch(result.patch,sideData.quests[0],'',undefined,sideData.quests)};
    assert.equal(recordedQuestStates(corrected,sideData.quests).get('B'),undefined);
  }
  const earlier = imported({},[event('A','completed',500),event('B','failed',400)]);
  assert.deepEqual(earlier.patch.failedQuests,['B'],'a separately dated failure remains recorded');
  const conflict = imported({},[event('A','completed',500),event('B','completed',600)]);
  assert.equal(conflict.counts.conflict,2);
  assert.deepEqual(conflict.patch,{});
  assert.equal(imported({completedQuests:['A']},[event('B','completed',500)]).counts.conflict,1);
});
