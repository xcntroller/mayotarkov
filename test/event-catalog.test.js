import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { eventStatus, nextEventBoundary, currentQuest, withEventCatalog } from '../src/event-catalog.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import story from '../src/story-chapters.json' with { type: 'json' };
import { snapshotFile } from '../src/modes.js';

const asOf = Date.parse('2026-12-04T12:00:00Z');
const regular = { source: { mode: 'regular' }, quests: [] };
const epoch = Date.parse;

test('confirmed closure bounds an imprecise or later end at the instant of the announcement', () => {
  const halloween = withEventCatalog(regular).events.find(event => event.id === 'halloween-2026');
  const end = epoch('2026-11-24T10:30:26Z');
  assert.equal(eventStatus(halloween, epoch('2026-10-28T23:59:59Z')), 'upcoming');
  assert.equal(eventStatus(halloween, epoch('2026-10-29T01:00:00Z')), 'unknown');
  assert.equal(eventStatus(halloween, epoch('2026-10-30T00:00:00Z')), 'active');
  assert.equal(eventStatus(halloween, end - 1), 'unknown');
  assert.equal(nextEventBoundary(halloween, end - 1), end);
  for (const endsAt of [halloween.endsAt, '2026-12-31T12:00:00Z', null]) {
    assert.equal(eventStatus({ ...halloween, endsAt }, end), 'archived');
    assert.equal(nextEventBoundary({ ...halloween, endsAt }, end), null);
  }
  assert.equal(eventStatus({ startsAt: '2026-02-31', endsAt: '2026-12-31' }, asOf), 'unknown');
});

test('event reruns use independent journal IDs and bind each native task dependency to its run', () => {
  const rows = ['a','b'].map(id => ({ id, name: id, objectives: [], requirements: [] }));
  const events = [2025, 2026].map(year => ({ id: 'run-' + year, name: 'Festival', modes: ['regular'],
    startsAt: `${year}-01-01T00:00:00Z`, endsAt: `${year}-02-01T00:00:00Z`,
    tasks: rows.map(row => ({ ...row, ...(year === 2026 ? { id: 'new:' + row.id, providerQuestId: row.id } : {}) })) }));
  const data = { source: { mode: 'regular', questUpdatedAt: '2026-01-03T00:00:00Z' }, quests: [
    { id: 'a', name: 'Current A' }, { id: 'permanent' },
    { id: 'b', name: 'Current B', objectives: [{ id: 'native' }], requirements: [{ id: 'a', statuses: ['complete'] }, { id: 'permanent', statuses: ['active'] }],
      prerequisites: ['a','permanent'], gates: { excludes: [{ id: 'a', statuses: ['failed'] }] } },
  ] };
  const hydrated = withEventCatalog(data, events);
  assert.deepEqual(hydrated.events.map(e => e.taskIds), [['a','b'],['new:a','new:b']]);
  assert.equal(hydrated.quests.find(q => q.id === 'a').name, 'a');
  const b = hydrated.quests.find(q => q.id === 'new:b');
  assert.equal(b.name, 'Current B');
  assert.deepEqual(b.prerequisites, ['new:a','permanent']);
  assert.deepEqual(b.requirements, [{id:'new:a',statuses:['complete']},{id:'permanent',statuses:['active']}]);
  assert.deepEqual(b.gates.excludes, [{id:'new:a',statuses:['failed']}]);
  assert.equal(b.objectives[0].id, 'native');
  assert.deepEqual(withEventCatalog(hydrated, events), hydrated);
  assert.throws(() => withEventCatalog(data, [...events, events[0]]), /Duplicate event journal ID/);
});

test('archive gates survive an empty native prerequisite and missing or out-of-mode event evidence stays offline', () => {
  const archive = { id: 'event', modes: ['regular'], startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z', tasks: [{ id: 'task', requirements: [{id:'ancestor',statuses:['complete']}] }] };
  const data = withEventCatalog({ ...regular, quests: [{ id: 'task', requirements: [], gates: {} }] }, [archive]);
  const q = data.quests[0];
  assert.equal(q.requirements[0].id, 'ancestor');
  assert.equal(currentQuest(q,data,asOf), true);
  assert.equal(currentQuest(q,{ ...data,events:[] },asOf), false);
  assert.equal(currentQuest(q,{ ...data,source:{mode:'pve'} },asOf), false);
  assert.equal(currentQuest(q,{ ...data,events:[{...archive,endsAt:null}] },asOf), false);
});

for (const mode of ['regular','pve','seasonal']) {
  test(`${mode} archive carries attributable stable task IDs and leaves changed permanent offers intact`, () => {
    const snapshot = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/' + snapshotFile(mode),import.meta.url))));
    const data = withTaskCatalog(snapshot, story);
    const events = data.quests.filter(q => q.kind === 'event');
    assert.equal(events.length, mode === 'seasonal' ? 29 : 34);
    assert.equal(new Set(data.quests.map(q => q.id)).size, data.quests.length);
    assert.deepEqual(new Set(data.events.flatMap(e => e.taskIds)), new Set(events.map(q => q.id)));
    assert.ok(data.events.every(event => eventStatus(event,asOf) === 'archived' && event.sourceUrl.startsWith('https://') && event.archiveUrl.startsWith('https://')));
    assert.ok(events.every(q => q.url?.startsWith('https://') && q.objectives?.length && !currentQuest(q,data,asOf)));
    assert.equal(data.events.some(e => e.name === 'Blackout'), mode !== 'seasonal');
    const halloween = events.find(q => q.name === 'Halloween: Rumors');
    assert.deepEqual(halloween.objectives.map(o => o.id), ['6aba42ae69be4c987df71326','6aba42cb7c802e27296e2815']);
    const shifting = data.events.find(e => e.id === 'shifting-balance-2026');
    assert.equal(shifting.taskIds.length,10);
    assert.equal(shifting.endsAt,null);
    assert.equal(eventStatus(shifting,epoch(shifting.verifiedEndedAt)), 'archived');
    const side = data.quests.find(q => q.id === '6a763df2161e4b45b1015663');
    const archived = events.find(q => q.providerQuestId === side.id);
    assert.equal(side.kind, 'side');
    assert.equal(archived.separateSideOffer,true);
    assert.notEqual(side.id, archived.id);
    assert.deepEqual(side.prerequisites,[]);
    assert.deepEqual(archived.prerequisites,['6a763c7bd31fb1191903fc15']);
    const archivedScope = events.find(q => q.name === 'Scope the Clearing');
    assert.deepEqual(archivedScope.prerequisites, [archived.id]);
    const move = events.find(q => q.name === 'Ease the Move');
    assert.deepEqual(move.prerequisites, [events.find(q => q.name === 'Callsign Malachite').id]);
    assert.deepEqual(data.quests.find(q => q.id === move.providerQuestId).prerequisites, [archivedScope.providerQuestId]);
    const cut = events.find(q => q.name === 'Cut Down to the Root');
    assert.equal(cut.gates.excludes[0].id, events.find(q => q.name === 'Preserve a Valuable Piece').id);
  });
}
