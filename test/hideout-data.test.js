import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { normalizeHideout, withHideoutCatalog } from '../src/hideout-data.js';
import { MODES, providerMode, snapshotFile } from '../src/modes.js';

for (const mode of Object.keys(MODES)) {
  test(`${mode} bundled upgrade requirements retain real IDs, FiR status, timers, bonuses and local artwork`, async () => {
    const bytes = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
    const data = withHideoutCatalog(JSON.parse(gunzipSync(bytes)));
    const { hideoutStations, hideoutSource } = data;
    assert.equal(hideoutSource.url, 'https://json.tarkov.dev/' + providerMode(mode) + '/hideout');
    const itemIds = new Set(data.items.map(item => item.id));
    const skills = new Set(data.skills.map(skill => skill.id));
    const levels = hideoutStations.flatMap(s => s.levels);
    assert.equal(new Set(hideoutStations.map(s => s.id)).size, 26);
    assert.equal(new Set(levels.map(l => l.id)).size, 68);
    const materials = levels.flatMap(l => l.itemRequirements);
    assert.equal(materials.length, 317);
    assert.equal(materials.filter(r => r.foundInRaid).length, mode === 'seasonal' ? 0 : 76);
    assert.ok(materials.every(r => itemIds.has(r.itemId) && r.count > 0 && typeof r.foundInRaid === 'boolean'));
    assert.ok(levels.every(l => l.skillRequirements.every(r => skills.has(r.skillId))));
    assert.ok(levels.every(l => !l.incomplete && l.stationRequirements.every(r =>
      hideoutStations.find(s => s.id === r.stationId)?.levels.some(t => t.level === r.level))));
    const workbench = hideoutStations.find(s => s.slug === 'workbench');
    assert.equal(workbench.levels[0].constructionTime, 0);
    assert.equal(workbench.levels[1].constructionTime, 3600);
    assert.equal(workbench.levels[0].itemRequirements.find(r => r.itemId === '57347c5b245977448d35f6e1').count, 2);
    const library = hideoutStations.find(station => station.slug === 'library');
    assert.equal(library.levels[0].bonuses.find(b => b.type === 'ExperienceRate').value, .15);
    assert.deepEqual(library.levels[0].skillRequirements.map(r => [r.skillId,r.level]), [['HideoutManagement',5]]);
    for (const station of hideoutStations) {
      assert.match(station.image,/^\/data\/hideout\/station-.*\.png$/);
      const image = await readFile(new URL('../public' + station.image, import.meta.url));
      assert.equal(image.readUInt32BE(0),0x89504e47);
    }
  });
}

test('unknown construction time, partial materials and new requirement types stay distinguishable from free upgrades', () => {
  const raw = { s:{id:'s',name:'station',normalizedName:'station',levels:[{id:'s-1',level:1,constructionTime:null,
    stationLevelRequirements:[], traderRequirements:[], skillRequirements:[], otherRequirements:[{id:'new-rule'}],
    itemRequirements:[{id:'a',item:'x',count:3},{id:'invalid',item:'y',count:null}]}]} };
  const [station] = normalizeHideout(raw,{station:'Station'});
  assert.equal(station.name,'Station');
  const [tier] = station.levels;
  assert.equal(tier.incomplete,true);
  assert.equal(tier.constructionTime,null);
  assert.deepEqual(tier.itemRequirements,[{id:'a',itemId:'x',count:3,foundInRaid:null}]);
  assert.equal(normalizeHideout({s:{...raw.s,levels:[{id:'s-1',level:1}]}})[0].levels[0].incomplete,true);
});

test('old or mismatched seasonal caches cannot inherit a different season’s construction catalogue', () => {
  const source = {mode:'seasonal',season:{id:'future'}};
  const data = withHideoutCatalog({source, hideoutStations:[{id:'old'}], hideoutSource:{mode:'seasonal',seasonId:'previous'}});
  assert.equal(data.hideoutSource.status,'unavailable');
  assert.deepEqual(data.hideoutStations,[]);
  const fresh = {...data,hideoutStations:[{id:'new'}],hideoutSource:{mode:'seasonal',seasonId:'future'}};
  assert.equal(withHideoutCatalog(fresh), fresh);
});
