import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import story from '../src/story-chapters.json' with { type: 'json' };
import { attachStoryItemNeeds, storyPlannerSources } from '../scripts/story-objective-references.mjs';
import { attachStoryRaidSteps } from '../scripts/story-raid-references.mjs';
import { withTaskCatalog } from '../src/task-catalog.js';

const snapshots = Object.fromEntries(await Promise.all(['regular', 'pve', 'seasonal'].map(async mode => {
  const name = mode === 'regular' ? 'snapshot' : 'snapshot-' + mode;
  const bytes = await readFile(new URL('../public/data/' + name + '.json.gz', import.meta.url));
  return [mode, JSON.parse(gunzipSync(bytes))];
})));
const objective = id => story.chapters.flatMap(chapter => chapter.objectives).find(row => row.id === id);
const needs = id => objective(id).itemNeeds;

test('reviewed story planner fields reproduce the checked-in snapshot in every supported mode', () => {
  assert.deepEqual(story.source.planner, storyPlannerSources);
  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const ids = new Set(snapshot.items.map(item => item.id));
    for (const chapter of story.chapters) {
      assert.equal(chapter.plannerReference.itemCoverage, 'partial');
      assert.equal(chapter.plannerReference.chapterWiki, chapter.url);
      assert.ok(chapter.objectives.some(o => o.itemNeeds?.length));
      assert.ok(chapter.objectives.some(o => o.inRaid === true));
      const generated = structuredClone(chapter);
      for (const row of generated.objectives) {
        delete row.itemNeeds;
        delete row.inRaid;
        delete row.raidAction;
        delete row.raidPrerequisiteIds;
      }
      attachStoryItemNeeds(generated, snapshot.items);
      attachStoryRaidSteps(generated);
      assert.deepEqual(generated, chapter, mode + '/' + chapter.slug);
      for (const row of chapter.objectives) {
        if (row.inRaid) {
          assert.ok(['extract', 'visit', 'kill', 'plant', 'use', 'find'].includes(row.raidAction));
          assert.ok(row.maps.length && (row.points || []).every(point => row.maps.includes(point.map)));
        }
        for (const need of row.itemNeeds || []) {
          assert.ok(need.itemIds.length && need.itemIds.every(id => ids.has(id) || need.questItemName && need.role.startsWith('quest-')));
          assert.equal(new Set(need.itemIds).size, need.itemIds.length);
          assert.ok(need.batchId && Number.isInteger(need.count) && need.count > 0);
          assert.ok([true, false, null].includes(need.foundInRaid));
        }
      }
    }
  }
});

test('one batch covers acquisition and delivery, preserving objective-specific FiR, gear and branch rules', () => {
  for (const [findId, handoverId, count] of [
    ['68b95c8cf26f696276119422', '678fa38cc5377951addd369f', 2],
    ['68b95cad7b5e2749d0f9bd46', '678fa3a6a65842dba9d420f8', 5],
    ['68b95cca591ec8a847687a27', '678fa3bd675748f2b6d98c7e', 3],
  ]) {
    const [find] = needs(findId);
    const [handover] = needs(handoverId);
    assert.deepEqual([find.role, handover.role], ['find', 'handover']);
    assert.equal(find.count, count);
    assert.equal(find.foundInRaid, true);
    assert.deepEqual({...find, role: 'handover'}, handover);
  }
  const [tagsFound] = needs('68cd008705dec39938e316d1');
  const [tagsGiven] = needs('6896020e3af3adc94b263d60');
  assert.equal(tagsFound.batchId, tagsGiven.batchId);
  assert.deepEqual([tagsFound.count, tagsFound.foundInRaid, tagsGiven.foundInRaid], [5, true, false]);
  assert.ok(tagsFound.itemIds.includes('59f32bb586f774757e1e8442') && tagsFound.itemIds.includes('59f32c3b86f77472a31742f0'));
  const [encrypted] = needs('68ec69814fb1c1a2389383ce');
  const [decrypted] = needs('68ec6a093473fe8fe28b8543');
  assert.equal(encrypted.questItemName, 'Sliderkey flash drive marked with A.P.');
  assert.equal(decrypted.questItemName, 'Decrypted Sliderkey flash drive marked with A.P.');
  assert.notEqual(encrypted.batchId, decrypted.batchId);
  assert.equal(needs('68ec69e3234c86444b09d2f2')[0].condition, undefined);
  const [flightRecorder] = needs('678fa00a09dd512f7d493bd0');
  assert.equal(flightRecorder.role, 'quest-find');
  assert.equal(flightRecorder.foundInRaid, true);
  assert.equal(needs('678fa01c06932e11d6741b80')[0].foundInRaid,false);
  assert.equal(encrypted.foundInRaid,true);
  assert.equal(decrypted.foundInRaid,false);
  assert.equal(needs('678fa01c06932e11d6741b80')[0].batchId, flightRecorder.batchId);
  assert.equal(needs('68f0ff6bb0c5f1c1e59ee772')[0].consumed, false);
  assert.equal(needs('68bc5954ea85c1ca2df2c19c')[0].consumed, true);
  assert.match(needs('67bc79ed0e70fe1ee20ca3eb')[0].condition, /case to Prapor/);
  assert.equal(needs('67dc0086b21e6bd940578ced')[0].batchId, needs('69bbd7d580a1ca5ec83a0da5')[0].batchId);
  // This scripted-to-fail search in The Ticket must not count as a second physical device.
  assert.equal(needs('68fcc20ed1efc371307d4e47'), undefined);
  assert.equal(objective('68fcc20ed1efc371307d4e47').inRaid, undefined);
});

test('September update removes obsolete camp coordinates and boarding fares while preserving saved objective IDs', () => {
  const camp = objective('67bc700fbbf2563b14c50abc');
  assert.deepEqual(camp.maps, ['Lighthouse']);
  assert.equal(camp.points, undefined);
  assert.equal(camp.placementId, undefined);
  const boarding = objective('69ba8d651b499fbada0cd5ae');
  assert.deepEqual(boarding.maps, ['Shoreline', 'Lighthouse']);
  assert.equal(boarding.itemNeeds[0].consumed, true);
  for (const id of ['69e7871c5088efad039bac2a', '69e7888de4ffa7159fc3ec35', '69e78b09e728378a9d0f4925']) {
    assert.match(objective(id).description, /Sudak-Tudak/);
    assert.deepEqual(needs(id)[0].itemIds, ['6a8c4c7999baf8bd5802f7fe']);
    assert.equal(needs(id)[0].count, 1);
  }
  assert.equal(needs('69c159ad1ba493f9f60a66fb')[0].itemIds.length, 5);
  assert.equal(needs('69c158cd9e33113cb865839b')[0].count, 2);
});

test('story raid location and sequence remain objective-specific across character modes', () => {
  assert.deepEqual(objective('68de73eb5084448b61a168df').maps, ['Shoreline']);
  assert.deepEqual(objective('69bd6bcb78ea678bd3d84907').raidPrerequisiteIds, ['68c15e129c0090b717977bd4']);
  assert.deepEqual(objective('69e7713495d0cd5e8bea7be6').raidPrerequisiteIds, ['69e7706fa8d4414fc6625f92']);
  assert.equal(objective('68e79075869625375c90c382').inRaid, undefined);
  assert.equal(objective('69b2b143b6449f7050b302ed').inRaid, undefined);
  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const ticket = withTaskCatalog(snapshot, story).quests.find(quest => quest.kind === 'story' && quest.slug === 'the-ticket');
    const pvp = ticket.objectives.find(row => row.id === 'szepiz:wiki-the-ticket-1s27h1l');
    const pve = ticket.objectives.find(row => row.id === '69247e3953de0941eff6df58');
    if (mode === 'pve') {
      assert.equal(pve.raidAction, 'kill');
      assert.equal(pvp, undefined);
    } else {
      assert.equal(pvp.raidAction, 'extract');
      assert.equal(pve, undefined);
    }
  }
});
