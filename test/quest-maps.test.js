import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { makeProjection } from '../scripts/quest-maps.mjs';

const root = new URL('../public/', import.meta.url);
const atlas = JSON.parse(await readFile(new URL('data/quest-maps.json', root)));
const snapshot = JSON.parse(gunzipSync(await readFile(new URL('data/snapshot.json.gz', root))));

test('rotated and offset world coordinates align with the Leaflet base map', () => {
  const projection = makeProjection({
    coordinateRotation: 90, transform: [2, 20, 2, 10], bounds: [[0, 0], [100, 50]],
  }, 2);
  assert.deepEqual(projection.position(0, 0), { x: 100, y: 100 });
  assert.deepEqual(projection.position(100, 50), { x: 0, y: 0 });
  assert.deepEqual(projection.position(20, 10), { x: 80, y: 80 });
  assert.equal(projection.position(200, 21), null);
});

test('the Ground Zero starter quest has a verified Emercom zone and an unpinned handover', () => {
  const quest = snapshot.quests.find(quest => quest.name === 'First in Line');
  const map = atlas.maps.find(map => map.slug === 'ground-zero');
  const visit = map.locations.find(mark => mark.questId === quest.id && mark.kind === 'zone');
  assert.ok(Math.abs(visit.x - 26.667) < .02);
  assert.ok(Math.abs(visit.y - 8.281) < .02);
  assert.ok(map.unpositioned.some(mark => mark.questId === quest.id));
});

test('map records have renderable local backgrounds and markers tied to actual objectives', async () => {
  const quests = new Map(snapshot.quests.map(quest => [quest.id, new Set(quest.objectives.map(o => o.id))]));
  for (const map of atlas.maps) {
    assert.ok(map.width > 0 && map.height > 0);
    const art = await readFile(new URL(map.image.slice(1), root));
    if (map.image.endsWith('.svg')) {
      const header = art.toString().match(/<svg\b[^>]*>/)[0];
      assert.equal(header.match(/\swidth="/g).length, 1);
      assert.equal(header.match(/\sheight="/g).length, 1);
    } else assert.equal(art.subarray(8, 12).toString('ascii'), 'WEBP');
    for (const marker of map.locations) {
      assert.ok(marker.x >= 0 && marker.x <= 100 && marker.y >= 0 && marker.y <= 100);
      assert.ok(quests.get(marker.questId)?.has(marker.objectiveId));
    }
  }
});

test('Saving the Mole separates the car park from the second-floor office and hard drive', async () => {
  const quest = snapshot.quests.find(quest => quest.name === 'Saving the Mole');
  const map = atlas.maps.find(map => map.slug === 'ground-zero');
  const marks = map.locations.filter(mark => mark.questId === quest.id);
  const carPark = quest.objectives.find(obj => obj.description.includes('parking lot'));
  const office = quest.objectives.find(obj => obj.description.includes('office'));
  assert.deepEqual(marks.find(mark => mark.objectiveId === carPark.id).floorIds, ['base']);
  assert.equal(marks.find(mark => mark.objectiveId === office.id).floorIds[0], '2nd-floor');
  assert.ok(marks.filter(mark => mark.kind === 'item').every(mark => mark.floorIds[0] === '2nd-floor'));

  // Verify the actual assets a floor selector loads. Both preserve the same projection,
  // and a second-floor image must contain that geometry rather than a relabeled base image.
  const second = map.floors.find(floor => floor.id === '2nd-floor');
  const baseArt = await readFile(new URL(map.image.slice(1), root), 'utf8');
  const secondArt = await readFile(new URL(second.image.slice(1), root), 'utf8');
  assert.match(baseArt, /<g id="Ground_Level"/);
  assert.doesNotMatch(baseArt, /<g id="Second_Floor"/);
  assert.match(secondArt, /<g id="Second_Floor"/);
  assert.doesNotMatch(secondArt, /<g id="Ground_Level"/);
  assert.equal(baseArt.match(/viewBox="([^"]+)"/)[1], secondArt.match(/viewBox="([^"]+)"/)[1]);
});

test('each assigned floor has matching artwork and raster maps label the displayed deck', () => {
  for (const map of atlas.maps) {
    for (const point of map.locations) {
      for (const id of point.floorIds) assert.ok(map.floors.find(f => f.id === id)?.image, map.name + ' ' + id);
    }
  }
  const icebreaker = atlas.maps.find(m => m.slug === 'icebreaker');
  assert.equal(icebreaker.floors.find(f => f.id === icebreaker.baseFloor).name, 'Infirmary');
  assert.ok(icebreaker.locations.some(l => l.floorIds.some(id => id !== icebreaker.baseFloor)));
});

test('each mode atlas has positions and map assignments from quests available in that mode', async () => {
  const {MODES, providerMode, questMapFile, snapshotFile} = await import('../src/modes.js');
  for (const mode of Object.keys(MODES)) {
    const index = JSON.parse(await readFile(new URL('data/' + questMapFile(mode), root)));
    const data = JSON.parse(gunzipSync(await readFile(new URL('data/' + snapshotFile(mode), root))));
    const objectives = new Map(data.quests.map(q => [q.id, new Set(q.objectives.map(o => o.id))]));
    assert.equal(index.mode, mode);
    if (mode === 'seasonal') assert.equal(index.seasonId, data.source.season.id);
    assert.equal(index.feedRoot, `https://json.tarkov.dev/${providerMode(mode)}/`);
    assert.ok(index.maps.length);
    for (const map of index.maps) {
      for (const mark of [...map.locations, ...map.unpositioned]) {
        assert.ok(objectives.get(mark.questId)?.has(mark.objectiveId), `${mode}/${map.slug}: ${mark.questId}, ${mark.objectiveId}`);
      }
      for (const point of map.locations) {
        assert.ok(point.floorIds.every(id => map.floors.some(f => f.id === id && f.image)));
      }
    }
  }
});
