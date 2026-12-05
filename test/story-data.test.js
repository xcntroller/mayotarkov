import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, snapshotFile } from '../src/modes.js';
import { loadData, refreshData } from '../src/data.js';
import { questAvailability } from '../src/availability.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { retiredQuestIds } from '../src/quest-retirements.js';
import reference from '../src/story-chapters.json' with { type: 'json' };

const snapshots = {};
for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  snapshots[mode] = JSON.parse(gunzipSync(blob));
}

test('every supported mode combines the chapter catalogue with its own side tasks without mutating either source', () => {
  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const merged = withTaskCatalog(snapshot, reference);
    assert.ok(reference.source.modes.includes(mode));
    const story = merged.quests.filter(q => q.kind === 'story');
    const side = merged.quests.filter(q => q.kind === 'side');
    assert.equal(story.length, reference.chapters.length);
    const currentNative = snapshot.quests.filter(q => !retiredQuestIds(mode).has(q.id));
    assert.deepEqual(side.filter(q => !q.supplement).map(q => q.id), currentNative.map(q => q.id));
    assert.equal(new Set(merged.quests.map(q => q.id)).size, merged.quests.length);
    assert.equal(merged.storySource, reference.source);
    assert.equal(snapshot.quests[0].kind, undefined);
    assert.equal(withTaskCatalog(merged, reference), merged);
    assert.equal(withTaskCatalog(structuredClone(merged), reference).quests.length, merged.quests.length);
    for (const chapter of story) {
      assert.match(chapter.id, /^[0-9a-f]{24}$/);
      assert.ok(chapter.objectives.length);
      assert.ok(chapter.objectives.every(o => o.id && o.description && Array.isArray(o.maps)));
    }
    assert.ok(side.find(q => q.slug === 'the-guide')); // Can be retried after failure.
    assert.ok(side.find(q => q.slug === 'a-wedge-between-us')); // A trader quest unlocked during Boreas.
  }
});

test('same canonical ID merges objective data while similarly named tasks stay distinct', () => {
  const chapter = reference.chapters[0];
  const saved = chapter.objectives[0];
  const raw = { source: { mode: 'regular' }, quests: [
    { id: chapter.id, objectives: [{ id: saved.id, extraPublishedField: true }, { id: 'later-objective' }] },
    { id: 'different-id', name: chapter.name, objectives: [] },
  ] };
  const joined = withTaskCatalog(raw, reference).quests;
  const merged = joined.find(q => q.id === chapter.id);
  assert.equal(merged.kind, 'story');
  assert.equal(merged.objectives.find(o => o.id === saved.id).extraPublishedField, true);
  assert.equal(merged.objectives.filter(o => o.id === saved.id).length, 1);
  assert.ok(merged.objectives.some(o => o.id === 'later-objective'));
  assert.equal(joined.find(q => q.id === 'different-id').kind, 'side');
});

test('bundled and offline-refresh paths return the same canonical story IDs', async t => {
  const response = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/data/snapshot-seasonal.json.gz');
    return Response.json(snapshots.seasonal);
  });
  const loaded = await loadData('seasonal');
  response.mock.mockImplementation(async () => { throw new Error('offline'); });
  const offline = await refreshData(snapshots.seasonal, { force: true });
  const chapters = data => data.quests.filter(q => q.kind === 'story').map(q => q.id);
  assert.deepEqual(chapters(loaded), chapters(offline));
  assert.equal(chapters(loaded).length, reference.chapters.length);
  assert.equal(offline.source.mode, 'seasonal');
  assert.equal(offline.source.status, 'offline');
});

test('chapter unlocks use documented campaign starts and character confirmations', () => {
  const regular = withTaskCatalog(snapshots.regular, reference);
  const pve = withTaskCatalog(snapshots.pve, reference);
  const tour = regular.quests.find(q => q.slug === 'tour' && q.kind === 'story');
  const falling = regular.quests.find(q => q.slug === 'falling-skies' && q.kind === 'story');
  assert.equal(questAvailability(regular, {}).get(tour.id).status, 'available');
  const availablePvE = questAvailability(pve, { confirmedGates: ['pve-story-unlocked'] });
  const freshPvE = questAvailability(pve, {}).get(tour.id);
  assert.equal(freshPvE.status, 'needs-confirmation');
  assert.equal(freshPvE.reasons.find(r => r.key === 'pve-story-unlocked').source, 'https://www.escapefromtarkov.com/news/id/411');
  assert.equal(availablePvE.get(tour.id).status, 'available');
  // Falling Skies starts during Tour. Completing Tour cannot establish its actual dialogue trigger.
  const unconfirmed = questAvailability(regular, { completedQuests: [tour.id], level: 79 }).get(falling.id);
  assert.equal(unconfirmed.status, 'blocked');
  const key = unconfirmed.reasons.find(r => r.state === 'unmet').key;
  assert.equal(questAvailability(regular, { confirmedGates: [key] }).get(falling.id).status, 'available');
  assert.equal(questAvailability(regular, { activeQuests: [falling.id] }).get(falling.id).status, 'active');
});

test('The Ticket keeps the correct co-op extracts or PvE objectives for the selected character', () => {
  const pve = ['69247e3953de0941eff6df58', '6924820dbf8cf5498b05dac2'];
  const pvp = ['szepiz:wiki-the-ticket-1s27h1l', 'szepiz:wiki-the-ticket-1snh2j9'];
  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const catalog = withTaskCatalog(snapshot, reference);
    const ticket = catalog.quests.find(q => q.kind === 'story' && q.slug === 'the-ticket');
    const ids = new Set(ticket.objectives.map(o => o.id));
    const wanted = mode === 'pve' ? pve : pvp;
    const excluded = mode === 'pve' ? pvp : pve;
    assert.ok(wanted.every(id => ids.has(id)), mode + ' has its objectives');
    assert.ok(excluded.every(id => !ids.has(id)), mode + ' excludes the other version');
  }
});

test('wrong-mode duplicates cannot re-enter via native objectives or the shared map list', () => {
  const referenceData = { source: { modes: ['regular', 'pve'] }, chapters: [{
    id: 'one', objectives: [
      { id: 'pve-row', modes: ['pve'], maps: ['Shoreline'] },
      { id: 'all-modes', maps: ['Factory'] },
    ],
  }] };
  const duplicate = { id: 'one', maps: ['Shoreline', 'Woods'], objectives: [
    { id: 'pve-row', maps: ['Shoreline', 'Woods'] }, { id: 'native-only', maps: ['Woods'] },
  ] };
  const regular = withTaskCatalog({ quests: [duplicate], source: { mode: 'regular' } }, referenceData);
  assert.deepEqual(regular.quests.find(q => q.id === 'one').objectives.map(o => o.id), ['all-modes', 'native-only']);
  assert.deepEqual(regular.quests.find(q => q.id === 'one').maps.sort(), ['Factory', 'Woods']);
});

test('future seasons can browse chapters while campaign access and season-specific steps remain unverified', () => {
  const current = withTaskCatalog(snapshots.seasonal, reference);
  const next = withTaskCatalog({ ...current, source: { ...current.source, season: { id: 'next-season' } } }, reference);
  const tour = next.quests.find(q => q.kind === 'story' && q.slug === 'tour');
  const ticket = next.quests.find(q => q.kind === 'story' && q.slug === 'the-ticket');
  assert.equal(questAvailability(current, {}).get(tour.id).status, 'available');
  assert.equal(questAvailability(next, {}).get(tour.id).status, 'needs-confirmation');
  assert.equal(questAvailability(next, { confirmedGates: ['seasonal-story-unlocked:next-season'] }).get(tour.id).status, 'available');
  assert.ok(ticket.objectives.length);
  assert.ok(!ticket.objectives.some(o => o.seasonIds && !o.seasonIds.includes('next-season')));
});

test('a new seasonal roster preserves returning tasks and withholds previous-season supplements', () => {
  const previous = snapshots.seasonal;
  const retiredId = [...retiredQuestIds('seasonal')][0];
  const sample = previous.quests[0];
  const returned = {...sample,id:retiredId,slug:'returned-offer',name:'Returning offer'};
  const data = withTaskCatalog({...previous,quests:[returned],source:{...previous.source,
    season:{id:'next-season',start:previous.source.season.end,end:previous.source.season.end+86400000}}},reference);
  assert.ok(data.quests.some(q => q.id === retiredId));
  assert.deepEqual(data.retiredQuestHistory,{});
  assert.ok(!data.quests.some(q => q.supplement === 'lightkeeper'));
  assert.ok(!data.events.some(event => event.id === 'halloween-2026'));
});
