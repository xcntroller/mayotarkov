import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, providerMode, snapshotFile } from '../src/modes.js';
import { withKappaRoute } from '../src/kappa.js';
import { goalCoverage, matchesGoal } from '../src/quest-labels.js';
import { withTaskCatalog } from '../src/task-catalog.js';

const make = (id, fields = {}) => ({ id, slug: id, kind: 'side', ...fields });
const rule = (id, ...statuses) => ({ id, statuses });
const route = quests => new Map(withKappaRoute({ source: { mode: 'regular' }, quests }).quests.map(q => [q.id, q]));
const strict = index => [...index.values()].filter(q => matchesGoal(q, 'kappa')).map(q => q.id).sort();
const options = index => [...index.values()].filter(q => matchesGoal(q, 'kappa-options')).map(q => q.id).sort();
const counter = (id, value, groups, more = {}) => ({
  id, type: 'globalVariable', value, compare: '>=', source: 'https://tarkovtracker.org',
  taskPool: { coverage: 'complete', verification: 'verified' }, counter: { type: 'taskGroupCompletions', groups }, ...more,
});

test('each mode includes every named Collector ancestor and preserves alternative acceptance states', async () => {
  const chapters = { source: { modes: [] }, chapters: [] };
  for (const mode of Object.keys(MODES)) {
    const raw = JSON.parse(gunzipSync(await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url))));
    const data = withTaskCatalog(raw, chapters);
    const tasks = new Map(data.quests.map(q => [q.slug, q]));
    const collector = tasks.get('collector');
    const names = collector.requirements.map(gate => data.quests.find(q => q.id === gate.id)?.slug).sort();
    assert.deepEqual(names, ['chemical-part-3', 'sew-it-good-part-2', 'shooter-born-in-heaven', 'the-tarkov-shooter-part-4']);
    assert.equal(collector.kappaPath.role, 'collector');
    assert.equal(collector.kappaPath.source, 'https://json.tarkov.dev/' + providerMode(mode) + '/tasks');
    for (const quest of raw.quests.filter(q => q.kappaRequired)) assert.ok(matchesGoal(tasks.get(quest.slug), 'kappa'));
    assert.equal(raw.quests.filter(q => q.kappaRequired).length, 11);
    assert.deepEqual(tasks.get('chemical-part-2').kappaPath.via.find(r => r.questId === tasks.get('chemical-part-3').id).statuses, mode === 'pve' ? ['complete'] : ['active', 'complete']);
    assert.equal(collector.gates.traders.filter(g => g.type === 'level' && g.value === 4).length, 7);
    assert.ok(collector.gates.traders.some(g => g.trader === 'Fence' && g.type === 'reputation' && g.value === 3));
    assert.equal(collector.level, mode === 'seasonal' ? 40 : 42);
    const intro = tasks.get('introduction');
    assert.equal(intro.kappaRequired, false);
    assert.ok(intro.kappaPath.via.some(edge => edge.questId === collector.id && edge.stage === 'trader' && edge.trader === 'Jaeger'));
    const required = data.quests.filter(q => matchesGoal(q, 'kappa'));
    const alternatives = data.quests.filter(q => matchesGoal(q, 'kappa-options'));
    assert.equal(required.length, 12);
    assert.equal(alternatives.length, 29);
    const chemical = tasks.get('chemical-part-1');
    const supplier = tasks.get('supplier');
    assert.equal(matchesGoal(supplier, 'kappa'), false);
    const edge = supplier.kappaOptions.find(r => r.questId === chemical.id);
    assert.equal(edge.requiredCredits, 3);
    assert.equal(edge.groupCount, 9);
    assert.match(edge.source, /tarkovtracker/);
    assert.match(goalCoverage(data.quests, 'kappa-options'), /Shooter Born in Heaven/);
    assert.equal(collector.objectives.length, 44);
  }
});

test('positive states propagate by phase and failures, unstarted alternatives and optional objectives do not imply completion', () => {
  const q = [
    make('collector', { requirements: [rule('a', 'active', 'complete'), rule('b', 'failed'), rule('c', 'complete'), rule('unneeded', 'notStarted', 'complete')],
      gates: { excludes: [rule('never', 'complete')] } }),
    make('a', { requirements: [rule('start-a', 'complete')], objectives: [{ taskRequirement: rule('finish-a', 'complete') }] }),
    make('b', { requirements: [rule('start-b', 'complete')] }),
    make('c', { objectives: [{ taskRequirement: rule('finish-c', 'complete') }, { optional: true, taskRequirement: rule('optional', 'complete') }] }),
    make('flag', { kappaRequired: true, prerequisites: ['prior-flag'] }), make('prior-flag'),
    ...['start-a', 'finish-a', 'start-b', 'finish-c', 'unneeded', 'never', 'optional'].map(id => make(id)),
  ];
  const index = route(q);
  assert.deepEqual(strict(index), ['a','b','c','collector','finish-c','flag','prior-flag','start-a']);
  assert.deepEqual(index.get('b').kappaPath.via[0].statuses, ['failed']);
  assert.deepEqual(index.get('a').kappaPath.via[0].statuses, ['active','complete']);
  assert.equal(index.get('finish-c').kappaPath.via[0].stage, 'objective');
  assert.equal(index.get('flag').kappaPath.role, 'provider');
});

test('verified counter thresholds promote unavoidable tasks and preserve the remaining options with their parent', () => {
  const pool = counter('batch', 2, [['a', 'b'], { anyOf: ['a', 'c'] }, ['a']]);
  const collector = make('collector', { gates: { other: [pool,
    counter('unknown', 1, [['d']], { taskPool: { verification: 'unresolved', coverage: 'partial' } })] } });
  const q = [collector, make('a', { prerequisites: ['earlier'] }), ...['b','c','d','earlier'].map(id => make(id))];
  const index = route(q);
  assert.deepEqual(strict(index), ['a', 'collector', 'earlier']);
  assert.deepEqual(options(index), ['b', 'c']);
  assert.equal(index.get('a').kappaPath.via[0].stage, 'counter');
  assert.equal(index.get('b').kappaOptions[0].requiredCredits, 2);
  assert.deepEqual(index.get('b').kappaOptions[0].groups, [{allOf:['a','b']}]);
  assert.equal(index.get('c').kappaOptions[0].questId, 'collector');
  assert.equal(index.get('c').kappaOptions[0].source, pool.source);
  const updated = route([...index.values()].map(q => q.id === 'collector' ? make('collector') : q));
  assert.deepEqual(strict(updated), ['collector']);
  assert.deepEqual(options(updated), []);
});

test('cycles, a locked upper bound, incomplete pools and repeated task IDs never expand the mandatory set', () => {
  const q = [
    make('collector', { prerequisites: ['loop'], gates: { other: [
      counter('upper-only', 2, [['a'], ['b']], { compare: '<=' }),
      counter('unreachable', 3, [['a'], ['b']]),
      counter('duplicate', 2, [], { counter: { type: 'distinctTaskCompletions', taskIds: ['a', 'a', 'b'] } }),
    ] } }),
    make('loop', { prerequisites: ['collector'] }), make('a'), make('b'),
    make('story', { kind: 'story', kappaRequired: true }),
  ];
  const index = route(q);
  assert.deepEqual(strict(index), ['a','b','collector','loop']);
  assert.equal(index.get('a').kappaPath.via.length, 1);
  assert.equal(index.get('b').kappaPath.via[0].conditionId, 'duplicate');
  assert.deepEqual(options(index), []);
});
