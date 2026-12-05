import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { withQuestStartReference } from '../src/quest-start-reference.js';
import { MODES, snapshotFile } from '../src/modes.js';

const snapshots = {};
for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  snapshots[mode] = JSON.parse(gunzipSync(blob));
}
const bySlug = (data, slug) => data.quests.find(q => q.slug === slug);

test('join identifies verified straight and alternative pools without promoting unresolved counters', () => {
  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const data = withQuestStartReference(snapshot);
    const all = data.quests.flatMap(q => q.gates.other).filter(req => req.type === 'globalVariable');
    assert.equal(all.length, 169);
    assert.equal(all.filter(req => req.counter?.type === 'distinctTaskCompletions').length, 144);
    assert.equal(all.filter(req => req.counter?.type === 'taskGroupCompletions').length, 18);
    assert.equal(all.filter(req => req.taskPool?.verification === 'unresolved' && !req.counter && req.knownCreditIds?.length).length, 7);
    assert.equal(data.questStartSource.mode, mode);
    assert.equal(withQuestStartReference(data), data);
    assert.ok(!snapshot.quests.some(q => q.startReference));
  }
});

test('each mode retains its original floors, branches and eligibility even when published sources differ', () => {
  const regular = withQuestStartReference(snapshots.regular);
  const pve = withQuestStartReference(snapshots.pve);
  const seasonal = withQuestStartReference(snapshots.seasonal);
  assert.equal(bySlug(regular, 'a-helping-hand').level, 20);
  assert.equal(bySlug(seasonal, 'a-helping-hand').level, 20);
  assert.match(bySlug(seasonal, 'a-helping-hand').startReference.offerCheck.label,/trader requirement/);
  const collector = bySlug(seasonal, 'collector');
  assert.equal(collector.level, 40);
  assert.deepEqual(collector.startReference.conflicts,[]);
  assert.ok(collector.startReference.notes.some(n => n.text.includes('Ragman LL4')));
  const hot = bySlug(regular, 'hot-wheels');
  assert.deepEqual(hot.requirements.map(({id,statuses}) => ({id,statuses})), bySlug(snapshots.regular, 'hot-wheels').requirements);
  assert.ok(!hot.startReference.conflicts.length);
  const foundations = bySlug(pve, 'building-foundations');
  assert.deepEqual(foundations.gates.anyOfTasks.map(r => r.statuses), [['complete'],['complete']]);
  assert.ok(!bySlug(regular, 'collector').startReference?.conflicts?.length);
  const future = { ...snapshots.seasonal, source: { ...snapshots.seasonal.source, season: { id: 'later' } } };
  assert.equal(withQuestStartReference(future), future);
});

test('documented unlock edges, starter access and reissued side tasks keep their individual sources', () => {
  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const data = withQuestStartReference(snapshot);
    assert.ok(bySlug(data, 'acquaintance').requirements.some(r => r.id === '5d2495a886f77425cd51e403' && r.source));
    assert.ok(bySlug(data, 'information-source').requirements.some(r => r.id === '625d700cc48e6c62a440fab5' && r.source));
    const hunt = bySlug(data, 'the-huntsman-path-sellout');
    assert.ok(hunt.gates.traders.some(r => r.trader === 'Jaeger' && r.value === 2 && r.source));
    const face = bySlug(data, 'a-familiar-face');
    assert.equal(face.startReference.offerCheck, undefined);
    assert.ok(face.startReference.notes.some(note => note.source.startsWith('https://wikiwiki.jp/eft/Skier/')));
    assert.ok(face.gates.missingFields.includes('otherRequirements'));
    const fuel = bySlug(data, 'fuel-shortage');
    if (mode === 'seasonal') assert.ok(!fuel.gates.traders.length && fuel.startReference.notes.length);
    else assert.ok(fuel.gates.traders.some(r => r.trader === 'Peacekeeper' && r.value === 1 && r.source));
    if (mode === 'pve') assert.equal(fuel.startReference.observation.status, 'completed');
  }
});

test('changed native task conditions win over a stale reference', () => {
  const baseline = snapshots.regular;
  const job = bySlug(baseline, 'shortage');
  const req = job.gates.other[0];
  const changed = { ...job, gates: { ...job.gates, other: [{ ...req, value: req.value + 1 }] } };
  const replaced = { ...bySlug(baseline, 'acquaintance'), requirements: [{ id: 'new-branch', statuses: ['failed'] }] };
  const escort = { ...bySlug(baseline, 'escort'), gates: { ...bySlug(baseline,'escort').gates, minimumLevel: 36 }, level: 36 };
  const data = withQuestStartReference({ ...baseline, quests: [changed,replaced,escort] });
  assert.equal(data.quests[0].gates.other[0].counter, undefined);
  assert.deepEqual(data.quests[1].requirements, replaced.requirements);
  assert.equal(data.quests[2].startReference.conflicts.length, 0);
  assert.ok(!data.quests[2].startReference.notes.some(n => n.text.includes('46')));
});

test('Health Care Privacy uses a newer native Therapist quota once without reverting its threshold', () => {
  const snapshot = snapshots.regular;
  const quest = bySlug(snapshot,'health-care-privacy-part-1');
  const native = {id:'published-health-care-quota', type:'globalVariable', variableId:'6a4e4ab3ecd1145894d00990', compare:'>=', value:4};
  const data = withQuestStartReference({...snapshot, quests:[{...quest, gates:{...quest.gates,other:[native]}}]});
  const [condition] = data.quests[0].gates.other;
  assert.equal(data.quests[0].gates.other.length,1);
  assert.equal(condition.id,native.id);
  assert.equal(condition.value,4);
  assert.equal(condition.counter.type,'distinctTaskCompletions');
});
