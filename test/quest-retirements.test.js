import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, snapshotFile } from '../src/modes.js';
import { outdatedQuestVersion, retiredQuestHistory, retiredQuestIds } from '../src/quest-retirements.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import reference from '../src/story-chapters.json' with { type: 'json' };

const current = [
  'glory-to-cpsu', 'one-way-ticket', 'fuel-shortage', 'i-need-more-power',
  'master-key', 'chemical-experiments', 'supply-plans',
];

for (const mode of Object.keys(MODES)) {
  test(mode + ' removes confirmed historical definitions while keeping reworked offers', async () => {
    const file = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
    const native = JSON.parse(gunzipSync(file));
    const retired = retiredQuestIds(mode);
    const catalog = withTaskCatalog(native, reference);
    assert.equal(retired.size, 36);
    assert.ok(native.quests.some(q => retired.has(q.id)), 'use a feed that still serves retired quests');
    assert.ok(!catalog.quests.some(q => retired.has(q.id)));
    const side = catalog.quests.filter(q => q.kind === 'side');
    assert.ok(side.every(q => !/^Spa Tour\b/i.test(q.name)));
    for (const slug of current) assert.ok(side.some(q => q.slug === slug), slug);
    assert.ok(side.some(q => q.name === 'House Arrest'));
    const shooters = side.filter(q => /The Tarkov Shooter\W+Part 5$/i.test(q.name));
    assert.deepEqual(shooters.map(q => q.id), ['5bc4836986f7740c0152911c']);
    assert.ok(shooters[0].objectives.some(o => o.count === 5 && /sniper/i.test(o.description)));
    for (const q of native.quests.filter(q => retired.has(q.id))) {
      assert.deepEqual(catalog.retiredQuestHistory[q.id].traderStandingRewards, q.traderStandingRewards);
    }
    const loyalty = catalog.retiredQuestHistory['59c93e8e86f7742a406989c4'];
    assert.equal(loyalty.traderId, '58330581ace78e27b8b10cee');
    assert.deepEqual(loyalty.traderStandingRewards, [{stage:'finish',traderId:loyalty.traderId,value:.25}]);
    assert.ok(catalog.events.some(event => event.taskIds.length));
    assert.equal(withTaskCatalog(catalog, reference), catalog);
    const withoutHistory = {...native, quests:native.quests.filter(q => !retired.has(q.id))};
    const afterRemoval = withTaskCatalog(withoutHistory, reference);
    assert.deepEqual(afterRemoval.retiredQuestHistory, catalog.retiredQuestHistory);
    assert.deepEqual(afterRemoval.quests.map(q => q.id), catalog.quests.map(q => q.id));
  });
}

test('reworked quests are identified by their stable ID and former title, never just a matching label', () => {
  const versions = [
    ['5a03153686f77442d90e2171','Spa Tour – Part 1'],
    ['5a0327ba86f77456b9154236','Spa Tour - Part 3'],
    ['5a03296886f774569778596a','Spa Tour - Part 4'],
    ['5a0449d586f77474e66227b7','Spa Tour - Part 5'],
    ['5a27bafb86f7741c73584017','Spa Tour - Part 7'],
    ['64f5aac4b63b74469b6c14c2','Glory to CPSU - Part 2'],
  ];
  for (const [id,name] of versions) {
    assert.ok(outdatedQuestVersion({id,name}));
    assert.ok(!retiredQuestIds('regular').has(id));
    assert.ok(!outdatedQuestVersion({id:'another-task',name}));
  }
  assert.equal(retiredQuestIds('unknown').size, 0);
  assert.deepEqual(retiredQuestHistory('unknown'), {});
});
