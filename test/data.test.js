import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { fleaFee, loadData, refreshData } from '../src/data.js';
import { retiredQuestIds } from '../src/quest-retirements.js';

const compressed = await readFile(new URL('../public/data/snapshot.json.gz', import.meta.url));
const json = gunzipSync(compressed);
const snapshot = JSON.parse(json);

test('the offline snapshot supports starter quests, skill effects and valid craft estimates', () => {
  for (const name of ['Shooting Cans', 'Saving the Mole', 'First in Line']) {
    const quest = snapshot.quests.find(row => row.name === name);
    assert.ok(quest?.objectives.every(row => row.id && row.description));
    assert.match(quest.traderImage, /^\/data\/images\//);
  }
  assert.ok(snapshot.skills.find(row => row.id === 'Endurance').effects.length);
  assert.ok(snapshot.items.find(row => row.slug === 'graphics-card').image.startsWith('/data/images/'));
  assert.ok(snapshot.items.filter(row => row.types.includes('noFlea')).every(row => row.price === null));
  assert.ok(snapshot.crafts.some(row => row.profit > 0));
  for (const craft of snapshot.crafts.filter(row => row.profit != null)) {
    assert.equal(craft.cost, craft.inputs.filter(row => !row.tool).reduce((total, row) => total + row.count * row.price, 0));
    assert.equal(craft.profit, Math.round(craft.revenue - craft.cost));
  }
});

test('listing fees use provider coefficients and the full output quantity', () => {
  assert.equal(fleaFee(10_000, 10_000, { sellOfferFeeRate: .05, sellRequirementFeeRate: .05 }, 3), 3000);
  assert.equal(fleaFee(null, 10_000, { sellOfferFeeRate: .05, sellRequirementFeeRate: .05 }), null);
});

test('static fallback loads from compressed and automatically decoded HTTP responses', async t => {
  const mockFetch = t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(compressed)));
  assert.equal((await loadData()).items.length, snapshot.items.length);
  mockFetch.mock.mockImplementation(() => Promise.resolve(new Response(json)));
  const loaded = new Set((await loadData()).quests.filter(q => q.kind === 'side').map(q => q.id));
  assert.ok(snapshot.quests.every(q => loaded.has(q.id) === !retiredQuestIds('regular').has(q.id)));
});

test('a failed live refresh preserves the snapshot and its source timestamp', async t => {
  t.mock.method(globalThis, 'fetch', () => Promise.reject(new Error('Network unavailable')));
  const result = await refreshData(snapshot, { force: true });
  assert.equal(result.source.status, 'offline');
  assert.equal(result.source.updatedAt, snapshot.source.updatedAt);
  assert.equal(result.items, snapshot.items);
});
