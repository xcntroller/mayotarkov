import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { objectiveFacts, objectiveItemOrigin, questFacts } from '../src/quest-objectives.js';
import { MODES, questMapFile, snapshotFile } from '../src/modes.js';

for (const mode of Object.keys(MODES)) {
  test(mode + ' snapshot retains real goal flags, item groups, locations and raid constraints', async () => {
    const file = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
    const data = JSON.parse(gunzipSync(file));
    const quests = new Map(data.quests.map(q => [q.slug, q]));
    const items = new Set(data.items.map(item => item.id));
    assert.ok(Date.parse(data.source.questUpdatedAt));
    assert.equal(data.source.questSchema, 5);
    assert.equal(data.traderLevelFloors['54cb50c76803fa8b248b4571'][2], mode === 'seasonal' ? 0 : 6);
    const grants = data.quests.flatMap(q => q.traderUnlockRewards.map(reward => [q.id, reward.traderId, reward.stage]));
    const expected = [['5d2495a886f77425cd51e403', '5c0647fdd443bc2504c2d371', 'finish']];
    if (mode !== 'seasonal') expected.push([mode === 'pve' ? '6834145ebc1f443d7603c8a7' : '66058cb22cee99303f1ba067',
      '6617beeaa9cfa777ca915b7c', 'finish']);
    assert.deepEqual(grants.sort(), expected.sort());
    assert.ok(quests.get('collector').kappaRequired);
    assert.equal(quests.get('shooting-cans').kappaRequired, false);
    assert.equal(quests.get('shooting-cans').hasRaidFailureConditions, false);
    for (const slug of ['bullshit', 'the-guide', 'the-survivalist-path-tough-guy']) {
      assert.equal(quests.get(slug).hasRaidFailureConditions, true);
    }
    assert.equal(quests.get('shooting-cans').lightkeeperRequired, false);
    const sanitar = quests.get('a-difficult-choice').raidFailureRules.find(r => r.type === 'shoot');
    const sadist = quests.get('the-huntsman-path-sadist').objectives.find(o => o.type === 'shoot');
    assert.equal(sanitar.count, 1);
    assert.deepEqual(sanitar.maps, ['Shoreline']);
    assert.deepEqual(sanitar.raid.targetIds, ['bossSanitar']);
    assert.deepEqual(sanitar.raid.targetIds, sadist.raid.targetIds);
    assert.equal(sanitar.raid.shotType, 'kill');
    assert.equal(sanitar.raid.unverified, false);
    const guide = quests.get('the-guide').raidFailureRules.find(r => r.type === 'extract');
    assert.ok(guide.raid.exitStatusIds.includes('ExpBonusKilled'));
    const medicine = quests.get('the-survivalist-path-tough-guy').raidFailureRules.find(r => r.type === 'useItem');
    assert.deepEqual(medicine.maps, ['Woods']);
    assert.ok(medicine.itemNeeds[0].itemIds.length > 10);
    const plant = quests.get('hot-wheels').raidFailureRules.find(r => r.type === 'plantItem');
    assert.ok(plant.raid.zones.every(z => z.id === 'Wrong_wheels' && z.map === 'Customs'));
    assert.equal(plant.itemNeeds[0].count, 1);
    for (const q of data.quests) {
      assert.ok(Array.isArray(q.raidFailureRules));
      assert.equal(q.hasRaidFailureConditions, q.raidFailureRules.length > 0);
      assert.ok(q.raidFailureRules.every(r => r.type !== 'taskStatus'));
      assert.equal(typeof q.kappaRequired, 'boolean');
      assert.equal(typeof q.lightkeeperRequired, 'boolean');
      for (const o of q.objectives) {
        assert.ok(o.type && Array.isArray(o.itemNeeds) && o.raid);
        for (const need of o.itemNeeds.filter(n => !n.role.startsWith('quest-'))) {
          assert.ok(need.itemIds.every(id => items.has(id)));
        }
      }
    }

    const familiarFace = quests.get('a-familiar-face');
    if (familiarFace) assert.deepEqual(familiarFace.gates.missingFields, ['otherRequirements']);

    const atlas = JSON.parse(await readFile(new URL('../public/data/' + questMapFile(mode), import.meta.url)));
    for (const [slug, id, validMaps] of [
      ['vitamins-bear', '5b478f6886f774464201225a', ['Factory', 'Night Factory']],
      ['work-smarter', '675c1cf4a757ddd00404f0a6', ['Customs']],
    ]) {
      const q = quests.get(slug);
      const objective = q.objectives.find(o => o.id === id);
      assert.deepEqual(objective.maps, validMaps);
      assert.deepEqual(q.maps, validMaps);
      assert.ok(objective.raid.zones.every(z => validMaps.includes(z.map)));
      const marked = atlas.maps.filter(m => [...m.locations, ...m.unpositioned].some(row => row.objectiveId === id));
      assert.deepEqual(new Set(marked.map(m => m.name)), new Set(validMaps));
    }
    const transit = quests.get('offensive-reconnaissance')?.objectives.find(o => o.id === '67dbe0f532ff08bfa13237a8');
    if (transit) {
      assert.deepEqual(transit.maps, ['The Labyrinth']);
      assert.ok(transit.raid.unverified);
      assert.ok(transit.raid.conditions.some(c => c.includes('transit')));
    }

    const meds = quests.get('first-in-line').objectives.find(o => o.type === 'giveItem');
    assert.equal(meds.itemNeeds.length, 1);
    assert.ok(meds.itemNeeds[0].itemIds.length > 10);
    assert.equal(meds.itemNeeds[0].count, 3);
    assert.equal(meds.itemNeeds[0].foundInRaid, true);
    assert.deepEqual(meds.maps, []);

    const mole = quests.get('saving-the-mole');
    const pickup = mole.objectives.find(o => o.type === 'findQuestItem');
    const turnIn = mole.objectives.find(o => o.type === 'giveQuestItem');
    assert.equal(pickup.questItemId, turnIn.questItemId);
    assert.deepEqual(turnIn.itemNeeds[0].itemIds, [pickup.questItemId]);
    assert.match(turnIn.itemNeeds[0].questItemName, /scientist.*hard drive/i);
    assert.equal(turnIn.itemNeeds[0].foundInRaid, null);
    assert.deepEqual(turnIn.maps, []);
    assert.deepEqual(quests.get('pharmacist').neededKeys, [{ map: 'Customs', itemIds: ['59387a4986f77401cc236e62'] }]);
    const retrieval = quests.get('pharmacist').objectives.find(o => o.type === 'findQuestItem');
    assert.deepEqual(retrieval.raid.keyGroups, [['59387a4986f77401cc236e62']]);

    const night = quests.get('the-tarkov-shooter-part-5').objectives[0];
    assert.deepEqual(night.raid.time, mode === 'seasonal' ? null : { from: 21, to: 5 });
    assert.ok(night.raid.weaponIds.length);
    assert.ok(night.raid.targets.includes(mode === 'seasonal' ? 'Sniper' : 'Scavs'));
    const exit = quests.get('burning-rubber').objectives[0].raid;
    assert.equal(exit.exitName, 'Sandbox_VExit');
    assert.equal(exit.exitLabel, 'Police Cordon V-Ex');
    assert.ok(exit.exitStatuses.includes('Survived'));
    const gear = quests.get('dandies').objectives.find(o => o.type === 'shoot').raid;
    assert.equal(gear.wearingGroups.length, 2);
    assert.ok(gear.unverified);
    const markers = quests.get('humanitarian-supplies').objectives.filter(o => o.type === 'mark');
    assert.ok(markers.length && markers.every(o => o.itemNeeds.length === 1 && o.itemNeeds[0].role === 'marker'));
    assert.ok(markers.every(o => o.raid.zones.some(z => z.map === 'Shoreline')));
  });
}

test('nested provider IDs and localizations use the same normalized fields as ID-only records', () => {
  const feeds = { maps_en: { 'woods Name': 'Woods' }, tasks_en: { 'p Name': 'Pickup' }, tasks: { questItems: {} } };
  const raw = { type: 'plantQuestItem', questItem: { id: 'p', name: 'p Name' }, count: 1,
    requiredKeys: [[{ id: 'key' }]], possibleLocations: [{ map: { id: 'woods' } }] };
  const result = objectiveFacts(raw, feeds);
  assert.deepEqual(result.maps, ['Woods']);
  assert.deepEqual(result.raid.keyGroups, [['key']]);
  assert.deepEqual(result.itemNeeds, [{ role: 'quest-plant', itemIds: ['p'], count: 1, foundInRaid: null, questItemName: 'Pickup' }]);
  assert.equal(questFacts({}, feeds).kappaRequired, null);
  assert.equal(questFacts({}, feeds).hasRaidFailureConditions, null);
  assert.equal(questFacts({}, feeds).raidFailureRules, null);
  assert.deepEqual(questFacts({ failConditions: [] }, feeds).raidFailureRules, []);
  assert.equal(questFacts({ failConditions: [{ type: 'visit' }] }, feeds).raidFailureRules[0].raid.unverified, true);
  assert.equal(questFacts({ failConditions: [{ type: 'taskStatus' }] }, feeds).hasRaidFailureConditions, false);
  assert.deepEqual(objectiveFacts({ type: 'giveItem', items: [{ id: 'box' }] }, feeds).itemNeeds, []);
});

test('prose and new provider restrictions stay unverified and exclusions never imply all maps', () => {
  const shoot = { type: 'shoot' };
  const anywhere = 'Eliminate Scavs on any location';
  assert.ok(objectiveFacts(shoot, {}, anywhere).raid.anyMap);
  const restricted = objectiveFacts(shoot, {}, anywhere + ' excluding Factory').raid;
  assert.equal(restricted.anyMap, false);
  assert.ok(restricted.unverified);
  assert.ok(objectiveFacts({ ...shoot, otherRestriction: true }, {}).raid.unverified);
  assert.ok(objectiveFacts({ ...shoot, timeFromHour: 22 }, {}).raid.unverified);
  assert.ok(objectiveFacts(shoot, {}, 'Use iron sights').raid.unverified);
  assert.deepEqual(objectiveFacts({ type: 'taskStatus', task: { id: 'prerequisite' }, status: ['active'] }, {}).taskRequirement,
    { id: 'prerequisite', statuses: ['active'] });
});

test('a changed pickup description can use a new assignment under the same game ID', () => {
  const objective = { id: '5b478f6886f774464201225a', type: 'findQuestItem', possibleLocations: [{ map: 'shore' }] };
  const feeds = { maps_en: { 'shore Name': 'Shoreline' } };
  assert.deepEqual(objectiveFacts(objective, feeds, 'Locate and obtain the chemical container on Shoreline').maps, ['Shoreline']);
});

test('equipment actions keep explicit and unknown acquisition rules intact', () => {
  const marker = '5991b51486f77447b112d44f';
  assert.equal(objectiveItemOrigin('marker', [marker]), false);
  assert.equal(objectiveItemOrigin('marker', [marker], true), true);
  assert.equal(objectiveItemOrigin('marker', [marker], 'unexpected'), null);
  assert.equal(objectiveItemOrigin('use', [marker, 'unverified-supply']), null);
  assert.equal(objectiveItemOrigin('handover', [marker]), null);
  assert.equal(objectiveItemOrigin('build', ['weapon']), false);
  assert.equal(objectiveItemOrigin('build', ['weapon'], true), true);
});
