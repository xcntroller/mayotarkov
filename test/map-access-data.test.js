import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { mapAccess } from '../scripts/quest-maps.mjs';
import { questMapFile, snapshotFile } from '../src/modes.js';

const modes = ['regular', 'pve', 'seasonal'];
const files = Object.fromEntries(await Promise.all(modes.map(async mode => {
  const data = file => readFile(new URL('../public/data/' + file, import.meta.url));
  const [atlas, snapshot] = await Promise.all([data(questMapFile(mode)), data(snapshotFile(mode))]);
  return [mode, { atlas: JSON.parse(atlas), items: JSON.parse(gunzipSync(snapshot)).items }];
})));
const region = (mode, slug) => files[mode].atlas.maps.find(map => map.slug === slug);

test('all bundled extraction and lock markers belong to the selected map, floor and item catalogue', () => {
  for (const { atlas, items } of Object.values(files)) {
    assert.equal(atlas.mapFeedUrl, atlas.feedRoot + 'maps');
    const ids = new Set(items.map(item => item.id));
    for (const map of atlas.maps) {
      const floorIds = new Set(map.floors.map(floor => floor.id));
      for (const layer of [map.extracts, map.locks]) {
        assert.equal(new Set(layer.map(row => row.id)).size, layer.length);
        for (const row of layer) {
          if (row.x !== undefined || row.y !== undefined) {
            assert.ok([row.x, row.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100));
          }
          assert.ok(row.floorIds.every(id => floorIds.has(id)), map.slug);
          if (row.transfer) assert.ok(ids.has(row.transfer.itemId) && row.transfer.count > 0);
          if (row.keyId) assert.ok(ids.has(row.keyId), row.keyId);
          if (row.keyIds) assert.ok(row.keyIds.every(id => ids.has(id)));
        }
      }
      assert.ok(map.extracts.every(row => row.name && row.nameKey && [null, 'pmc', 'scav', 'shared'].includes(row.faction)));
      assert.ok(map.accessKeys.every(id => ids.has(id) || map.accessKeyNames?.[id]));
    }
  }
});

test('exit costs, unknown factions and PvE-only exits preserve the mode and map variant', () => {
  for (const mode of modes) {
    for (const slug of ['ground-zero', 'ground-zero-21']) {
      const map = region(mode, slug);
      const police = map.extracts.find(e => e.nameKey === 'Sandbox_VExit');
      assert.equal(police.name, 'Police Cordon V-Ex');
      assert.equal(police.faction, slug === 'ground-zero-21' ? null : 'pmc');
      assert.deepEqual(police.transfer, { itemId: '5449016a4bdc2d6f028b456f', count: mode === 'pve' ? 5000 : 20000 });
      assert.ok(!map.extracts.some(e => ['Pinewood Basement (Co-Op)', 'Scav Bunker', 'UN Roadblock'].includes(e.name)));
    }
    const customs = region(mode, 'customs');
    assert.equal(customs.extracts.some(e => e.name === 'RUAF Roadblock'), mode === 'pve');
    assert.ok(customs.extracts.find(e => e.name === 'Boiler Room Basement (Co-op)').conditions.some(line => line.includes('together')));
    const gate = region(mode, 'factory').extracts.filter(e => e.name === 'Gate 3');
    assert.deepEqual(new Set(gate.map(e => e.faction)), new Set(['pmc','scav']));
    assert.notEqual(gate[0].id, gate[1].id);
    assert.notEqual(gate[0].y, gate[1].y);
  }
});

test('map-entry cards, doors, extraction keys and other conditions have separate evidence', () => {
  const factory = region('regular', 'factory');
  const cellars = factory.extracts.find(e => e.name === 'Cellars');
  assert.deepEqual(cellars.keyIds, ['5448ba0b4bdc2d02308b456c']);
  assert.ok(cellars.floorIds.includes('tunnels') && Number.isFinite(cellars.x));
  assert.ok(factory.locks.some(lock => lock.keyId === cellars.keyIds[0] && lock.lockType === 'door'));
  assert.deepEqual(factory.accessKeys, []);
  assert.deepEqual(region('regular', 'the-lab').accessKeys, ['5c94bbff86f7747ee735c08f']);
  const customs = region('regular', 'customs');
  assert.equal(customs.extracts.find(e => e.name === 'Dorms V-Ex').switchRequired, undefined);
  assert.equal(customs.extracts.find(e => e.name === 'ZB-1013').switchRequired, true);
  assert.equal(region('regular', 'the-lab').extracts.find(e => e.name === 'Ventilation Shaft').switchRequired, undefined);
  const saferoom = region('regular', 'interchange').extracts.find(e => e.name === 'Saferoom Exfil');
  assert.deepEqual(saferoom.keyIds, ['5e42c81886f7742a01529f57']);
  assert.equal(saferoom.switchRequired, true);
  const ultra = region('regular', 'interchange').locks.find(lock => lock.keyId === '5e42c71586f7747f245e1343');
  assert.equal(ultra.needsPower, true);
  assert.match(ultra.sourceUrl, /ULTRA_medical_storage_key/);
  assert.ok(!region('regular', 'reserve').extracts.find(e => e.name === 'Armored Train').conditions.some(line => line.includes('PMC and a Scav')));
  const icebreaker = region('regular', 'icebreaker');
  assert.deepEqual(icebreaker.accessKeys, ['6a8c4c7999baf8bd5802f7fe']);
  const helicopter = icebreaker.extracts.find(e => e.name === 'Helicopter');
  assert.deepEqual(helicopter.transfer, { itemId: '569668774bdc2da2298b4568', count: 2400 });
  assert.ok(helicopter.conditions.some(line => line.includes('green signal flare')));
  const terminal = region('regular', 'terminal');
  assert.deepEqual(terminal.extracts, []);
  assert.equal(terminal.accessKeyNames['67c033719dacd7c19f0f9f46'], 'Secure container Alpha-1 with TerraGroup evidence');
  assert.match(terminal.accessNote, /Savior.*keycard.*and the Secure container Alpha-1/);
  assert.deepEqual(region('pve', 'terminal').accessKeys, []);
});

test('unpublished, placeholder and out-of-frame positions produce list entries without a map pin', () => {
  const source = { normalizedName: 'factory', extracts: [
    {id:'a', name:'Unsurveyed'}, {id:'b', name:'Origin', position:{x:0, y:0, z:0}},
    {id:'c', name:'Outside plan', position:{x:0, y:2, z:100}},
  ], locks:[{id:'door', key:'key', lockType:'door'}] };
  const features = mapAccess(source, {}, 'pve', () => null, []);
  assert.equal(features.extracts.length, 3);
  assert.equal(features.locks.length, 1);
  for (const entry of [...features.extracts, ...features.locks]) {
    assert.equal(entry.x, undefined);
    assert.equal(entry.y, undefined);
    assert.deepEqual(entry.floorIds, []);
  }
  assert.equal(features.extracts[0].faction, null);
  assert.equal(features.locks[0].needsPower, null);
});
