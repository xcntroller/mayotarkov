import test from 'node:test';
import assert from 'node:assert/strict';
import lightkeeper from '../src/lightkeeper.json' with {type:'json'};
import { withTaskCatalog } from '../src/task-catalog.js';
import { questAvailability } from '../src/availability.js';

const reference = {source:{modes:[]},chapters:[]};
const build = (quests, mode='regular', seasonId=lightkeeper.seasonIds[0]) =>
  withTaskCatalog({quests,source:{mode, ...(mode === 'seasonal' && {season:{id:seasonId}})}},reference);

test('a later season waits for a verified Lightkeeper supplement', () => {
  assert.deepEqual(build([], 'seasonal', 'next-season').quests, []);
});

test('the current Lightkeeper access path contains just the nine mandatory tasks in each mode', () => {
  for (const mode of ['regular','pve','seasonal']) {
    const data = build([],mode);
    const chain = data.quests.filter(q => q.lightkeeperRequired);
    assert.equal(chain.length,9);
    const byId = new Map(chain.map(q => [q.id,q]));
    const needed = new Set();
    function visit(id) {
      if (needed.has(id)) return;
      needed.add(id);
      for (const {id:prerequisite,statuses} of byId.get(id).requirements) {
        assert.deepEqual(statuses,['complete']);
        visit(prerequisite);
      }
    }
    visit('625d700cc48e6c62a440fab5');
    assert.equal(needed.size,9);
    const first = byId.get('placeholder_to_the_light_trust_but_verify');
    assert.equal(new Set(first.gates.traders.filter(r => r.type === 'level' && r.value === 3).map(r => r.trader)).size,7);
    assert.ok(questAvailability(data,{}).get(first.id).reasons.some(r => r.key === 'tour-lighthouse-access'));
    const reloaded = withTaskCatalog(structuredClone(data),reference);
    assert.deepEqual(reloaded.quests.map(q => q.id), data.quests.map(q => q.id));
    assert.equal(reloaded.quests.filter(q => q.kind === 'side').length,9);
  }
});

test('native access rows preserve saved task and objective IDs, and new tasks resolve the same prerequisites', () => {
  const first = lightkeeper.quests[0], savedStep = first.objectives[0];
  const native = {...first,id:'new-id',supplement:undefined,objectives:[{...savedStep,id:'new-step'}]};
  const next = {id:'native-next',faction:'Any',objectives:[],requirements:[{id:native.id,statuses:['complete']}],
    gates:{incomplete:false,excludes:[]},prerequisites:[native.id]};
  const data = build([native,next,{...lightkeeper.quests.at(-1),slug:'renamed-finale',supplement:undefined}]);
  assert.equal(data.quests.filter(q => q.kind === 'side').length,10);
  const updated = data.quests.find(q => q.id === first.id);
  assert.equal(updated.providerId,native.id);
  assert.equal(updated.objectives[0].id,savedStep.id);
  assert.equal(updated.objectives[0].providerId,'new-step');
  assert.equal(data.quests.find(q => q.slug === 'renamed-finale').lightkeeperRequired,true);
  const progress = {completedQuests:[first.id],completedObjectives:{[first.id]:[savedStep.id]}};
  const availability = questAvailability(data,progress);
  assert.equal(availability.get(first.id).status,'completed');
  assert.ok(availability.get(next.id).reasons.some(r => r.questId === first.id && r.state === 'met'));
});
