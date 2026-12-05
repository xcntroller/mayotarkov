import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { hideoutProgress, remainingHideoutMaterials } from '../src/hideout-progress.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { snapshotFile } from '../src/modes.js';

const catalogs = {};
for (const mode of ['regular','pve','seasonal']) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode),import.meta.url));
  catalogs[mode] = withHideoutCatalog(JSON.parse(gunzipSync(blob)));
}
const find = (data,slug) => data.hideoutStations.find(station => station.slug === slug);
const ragman = '5ac3b934156ae10c4430e83c';

test('each edition starts at its documented construction tiers and a manual level can be corrected or cleared', () => {
  for (const data of Object.values(catalogs)) {
    const stash = find(data,'stash').id, circle = find(data,'cultist-circle').id;
    const cases = [['',1,0],['standard',1,0],['left-behind',2,0],['prepare-for-escape',3,0],['edge-of-darkness',4,0],['unheard',4,1]];
    for (const [edition,initialStash,initialCircle] of cases) {
      const current = hideoutProgress(data,{ edition });
      assert.equal(current.get(stash).level,initialStash);
      assert.equal(current.get(circle).level,initialCircle);
      assert.equal(current.get(stash).manualLevel,null);
      assert.equal(Boolean(current.get(stash).editionStash),edition === 'unheard');
      assert.equal(current.get(circle).editionStash,undefined);
      assert.ok(current.get(stash).source);
      assert.deepEqual([...current.values()].filter(r => r.level > 0).map(r => r.station.id).sort(), (initialCircle ? [stash,circle] : [stash]).sort());
    }
    const original = { edition:'unheard', hideoutLevels:{ [circle]:0,[stash]:2 } };
    const manual = hideoutProgress(data,original);
    assert.deepEqual([manual.get(circle).level,manual.get(circle).manualLevel,manual.get(circle).automaticLevel],[0,0,1]);
    assert.deepEqual([manual.get(stash).level,manual.get(stash).next.level],[2,3]);
    const reset = hideoutProgress(data,{ ...original, hideoutLevels:{} });
    assert.equal(reset.get(circle).next,null);
    assert.equal(reset.get(stash).next,null, 'Unheard has every constructible Stash tier');
    assert.equal(reset.get(stash).maxLevel,4);
    const grant = reset.get(stash).editionStash;
    assert.deepEqual([grant.level,grant.columns,grant.rows],[5,10,72]);
    assert.match(grant.source,/store.steampowered.com\/app\/4090980/);
    assert.equal(grant.levelSource,reset.get(stash).source);
    assert.deepEqual(manual.get(stash).editionStash,grant, 'Recording construction cannot change the edition’s storage entitlement');
    assert.deepEqual(reset.get(stash).levels.map(row => row.level),[1,2,3,4]);
  }
});

test('native station, skill and trader gates follow this character independently of item possession or edition standing', () => {
  const data = catalogs.regular;
  const station = slug => find(data,slug).id;
  const heating = station('heating'), vents = station('vents'), rack = station('gear-rack');
  const state = { edition:'edge-of-darkness', hideoutLevels:{ [heating]:1,[vents]:1,[station('defective-wall')]:6,[station('illumination')]:2 } };
  const tracked = hideoutProgress(data,state);
  assert.equal(tracked.get(heating).next.status,'locked');
  assert.equal(tracked.get(heating).next.requirements.find(r => r.kind === 'skill').targetId,'Endurance');
  const loyalty = tracked.get(rack).next.requirements.find(r => r.kind === 'trader');
  assert.deepEqual([loyalty.targetId,loyalty.current,loyalty.required,loyalty.state],[ragman,1,2,'unmet']);
  const met = { ...state,skillLevels:{Endurance:1},traderLevels:{[ragman]:2} };
  const after = hideoutProgress(data,met);
  assert.equal(after.get(heating).next.status,'eligible');
  assert.equal(after.get(rack).next.status,'eligible');
  assert.ok(after.get(rack).next.materials.length);
  const reopened = hideoutProgress(data,{ ...met,hideoutLevels:{...state.hideoutLevels,[vents]:0} });
  assert.equal(reopened.get(heating).next.status,'locked');
  assert.equal(reopened.get(rack).next.status,'eligible');
  assert.equal(after.get(heating).levels[0].status,'built');
});

test('unbuilt materials cover every remaining build tier, next only covers the immediately following tier, and FiR stays local to the mode', () => {
  for (const [mode,data] of Object.entries(catalogs)) {
    const bench = find(data,'workbench'), circle = find(data,'cultist-circle');
    const state = { edition:'unheard',hideoutLevels:{ [bench.id]:1 } };
    const all = remainingHideoutMaterials(data,state);
    const next = remainingHideoutMaterials(data,state,{ scope:'next' });
    assert.deepEqual(next,all.filter(line => line.next));
    assert.deepEqual([...new Set(all.filter(r => r.station.id === bench.id).map(r => r.level))],[2,3]);
    assert.deepEqual(next.filter(r => r.station.id === bench.id).map(r => r.material),bench.levels.find(l => l.level === 2).itemRequirements);
    assert.ok(!all.some(r => r.station.id === circle.id || r.station.slug === 'stash'));
    assert.equal(all.some(r => r.material.foundInRaid),mode !== 'seasonal');
    const final = remainingHideoutMaterials(data,{ ...state,hideoutLevels:{ [bench.id]:3 } });
    assert.ok(!final.some(r => r.station.id === bench.id));
  }
});

test('Defective Wall eligibility follows room and prior-stage progress, independent of appearance and build durations', () => {
  for (const data of Object.values(catalogs)) {
    const wall = find(data,'defective-wall');
    const med = find(data,'medstation').id, water = find(data,'water-collector').id;
    const rooms = { [med]:1, [water]:1 };
    const plan = levels => hideoutProgress(data,{hideoutLevels:levels}).get(wall.id);
    assert.equal(plan({[med]:1}).next.status,'locked');
    assert.equal(plan({[water]:1}).next.status,'locked');
    const initial = plan(rooms);
    assert.equal(initial.next.status,'eligible');
    assert.equal(initial.next.wallTiming.appearanceMinutes,30);
    assert.equal(initial.level,0);
    assert.equal(initial.levels[1].status,'locked');
    for (const [i,level] of wall.levels.entries()) {
      if (!i) continue;
      const next = plan({...rooms,[wall.id]:i}).next;
      assert.equal(next.status,'eligible');
      assert.equal(next.wallTiming.canStartImmediately,true);
      assert.equal(next.upgrade.constructionTime,[43200,86400,10800,10800,43200][i-1]);
      assert.deepEqual(next.materials,level.itemRequirements);
    }
  }
});

test('incomplete or absent references stay unverified and a missing previous tier cannot be skipped', () => {
  const upgrade = (level, more = {}) => ({ level, itemRequirements:[],skillRequirements:[],traderRequirements:[],stationRequirements:[],...more });
  const a = { id:'a',slug:'a',name:'A',levels:[upgrade(1,{incomplete:true}),upgrade(3)] };
  const b = { id:'b',slug:'b',name:'B',levels:[upgrade(1,{stationRequirements:[{stationId:'gone',level:1}],
    skillRequirements:[{skillId:'unlisted',level:1}],traderRequirements:[{type:'unparsed',compare:'>=',traderId:'unknown',value:1}]})] };
  const data = { source:{mode:'regular'},hideoutStations:[a,b],skills:[] };
  const fresh = hideoutProgress(data,{skillLevels:{unlisted:20},hideoutLevels:{ gone:1 }});
  assert.equal(fresh.get('a').next.status,'unverified');
  assert.ok(fresh.get('b').next.requirements.every(r => r.state === 'unknown'));
  assert.equal(fresh.get('b').next.status,'unverified');
  const after = hideoutProgress(data,{hideoutLevels:{a:1}});
  assert.equal(after.get('a').next.level,3);
  assert.equal(after.get('a').next.status,'unverified');
  assert.equal(after.get('a').levels[0].status,'built');
  assert.equal(hideoutProgress(data,{hideoutLevels:{a:-1}}).get('a').manualLevel,null);
});
