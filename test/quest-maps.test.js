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
