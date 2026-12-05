import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { loadData, refreshData } from '../src/data.js';
import { MODES, providerMode, snapshotFile } from '../src/modes.js';

const snapshots = {};
for (const mode of Object.keys(MODES)) {
  const file = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  snapshots[mode] = JSON.parse(gunzipSync(file));
}

function stubCache(t, entries = new Map()) {
  const fakeDB = {
    open() {
      const open = { result: {
        close() {},
        transaction() {
          const transaction = { objectStore() { return {
            get(key) {
              queueMicrotask(() => transaction.oncomplete());
              return { result: entries.get(key) };
            },
            put(value, key) {
              entries.set(key, value);
              queueMicrotask(() => transaction.oncomplete());
              return { result: key };
            },
          }; } };
          return transaction;
        },
      } };
      queueMicrotask(() => open.onsuccess());
      return open;
    },
  };
  Object.defineProperty(globalThis, 'indexedDB', { value: fakeDB, configurable: true });
  t.after(() => delete globalThis.indexedDB);
  return entries;
}

test('every bundled mode uses its own market, quest roster and seasonal metadata', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    const mode = Object.keys(MODES).find(key => url === '/data/' + snapshotFile(key));
    assert.ok(mode);
    return Response.json(snapshots[mode]);
  });
  const result = await Promise.all(Object.keys(MODES).map(mode => loadData(mode)));
  assert.deepEqual(result.map(data => data.source.mode), Object.keys(MODES));
  assert.equal(new Set(calls).size, 3);
  assert.notDeepEqual(result[0].quests.map(q => q.id), result[1].quests.map(q => q.id));
  assert.notDeepEqual(result[0].quests.map(q => q.id), result[2].quests.map(q => q.id));
  assert.ok(result[0].items.some((item, index) => item.price !== result[1].items[index]?.price));
  assert.ok(result[2].source.season.id && result[2].source.season.name);
  assert.deepEqual(result.map(data => data.hideoutStations.length), [26,26,26]);
  assert.deepEqual(result.map(data => data.hideoutSource.mode), Object.keys(MODES));
  assert.equal(result[2].hideoutSource.seasonId, result[2].source.season.id);
});

test('legacy PvP cache remains usable and a mismatched cache or bundle is rejected', async t => {
  stubCache(t, new Map([['regular-en-v1', snapshots.regular], ['pve-en-v1', snapshots.regular]]));
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json(snapshots.regular));
  const cached = await loadData();
  assert.equal(cached.source.status, 'cached');
  assert.equal(cached.hideoutSource.status, 'bundled');
  assert.equal(cached.hideoutStations.length, 26);
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(loadData('pve'), /pve data/);
  assert.equal(mock.mock.calls[0].arguments[0], '/data/snapshot-pve.json.gz');
  await assert.rejects(loadData('typo'), /Unknown game mode/);
});

test('a same-mode old cache keeps its own market and recovers reissued task objectives from the bundle', async t => {
  const source = snapshots.pve;
  const former = new Map([
    ['5a03153686f77442d90e2171','Spa Tour – Part 1'],
    ['5ede55112c95834b583f052a','The Bunker - Part 1'],
    ['6179ac7511973d018217d0b9','Easy Job - Part 1'],
    ['639135c3744e452011470807','House Arrest - Part 1'],
    ['64f731ab83cfca080a361e42',"Pets Won't Need It - Part 1"],
    ['5bc4836986f7740c0152911c','The Tarkov Shooter - Part 6'],
  ]);
  const market = [{ ...source.items[0], price: 987654 }];
  const quests = source.quests.map(q => former.has(q.id)
    ? { ...q, name:former.get(q.id), objectives:[{ id:'obsolete' }] } : q);
  stubCache(t, new Map([['pve-en-v1', { ...source, items: market, quests }]]));
  const fetcher = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/data/snapshot-pve.json.gz');
    return Response.json(source);
  });
  const result = await loadData('pve');
  assert.equal(result.source.status, 'cached');
  assert.equal(result.items, market);
  for (const id of former.keys()) {
    const restored = result.quests.find(q => q.id === id);
    const current = source.quests.find(q => q.id === id);
    assert.equal(restored.name, current.name);
    assert.deepEqual(restored.objectives, current.objectives);
  }
  assert.equal(result.quests.find(q => q.name === 'The Bunker').objectives.length, 7);
  assert.equal(result.quests.find(q => q.name === 'Easy Job').objectives.length, 3);
  assert.equal(result.quests.filter(q => q.name === 'The Tarkov Shooter - Part 5').length, 1);
  assert.ok(result.quests.every(q => !/^Spa Tour/.test(q.name)));
  fetcher.mock.mockImplementation(async () => { throw new Error('offline'); });
  const partial = await loadData('pve');
  assert.equal(partial.items, market);
  assert.ok(!partial.quests.some(q => former.has(q.id)), 'do not offer old objectives if a current definition is unavailable');
});

const mockSeasonStart = Date.now() - 3_600_000;
function rawFetcher(url, ended = false) {
  if (url.startsWith('/')) return Response.json({ groups: { Physical: { Endurance: ['Increases stamina'] } } });
  const [provider, endpoint] = new URL(url).pathname.slice(1).split('/');
  const mode = Object.keys(MODES).find(key => providerMode(key) === provider);
  assert.ok(mode);
  const itemId = 'item-' + mode;
  const price = { regular: 10, pve: 20, seasonal: 30 }[mode];
  const data = {
    items: { items: { [itemId]: { id: itemId, normalizedName: itemId, name: itemId, types: [], lastLowPrice: price, basePrice: price } },
      skills: [{ id: 'Endurance', name: 'Endurance' }], handbookCategories: {}, itemCategories: {},
      fleaMarket: { enabled: true, minPlayerLevel: 15, sellOfferFeeRate: .05, sellRequirementFeeRate: .05 } },
    items_en: { [itemId]: itemId },
    tasks: { tasks: { q: { id: mode, trader: 't', name: 'quest', normalizedName: 'quest', kappaRequired: true,
      startRewards: { traderUnlock: ['start-trader', 'start-trader'], traderStanding: [] }, finishRewards: { traderStanding: [{trader:'standing-only',standing:-.1}], traderUnlock: ['finish-trader'], offerUnlock: [{ trader: 'offer-only' }] },
      failureOutcome: { traderUnlock: ['start-trader'], traderStanding: [{ trader: 'standing-only' }] }, failConditions: [{ type: 'shoot' }],
      objectives: [{ id: 'bring', type: 'giveItem', items: [itemId], count: 2, foundInRaid: true }] } } },
    tasks_en: { quest: 'Quest' }, traders: { t: { id: 't', name: 't' } }, traders_en: { t: 'Trader' },
    crafts: [{ id: mode, productItem: { item: itemId, count: 1 }, requiredItems: [], station: 's', duration: 60 }],
    hideout: { s: { id: 's', name: 'workbench', normalizedName: 'workbench', levels: [{ id: 's-1', level: 1,
      constructionTime: 123, stationLevelRequirements: [], traderRequirements: [], skillRequirements: [],
      itemRequirements: [{ id: 'r', item: itemId, count: 2, attributes: { foundInRaid: mode !== 'seasonal' } }], bonuses: [] }] } },
    hideout_en: { workbench: 'Workbench' },
    maps_en: { map: 'Map' }, season: { id: 'season-test', name: 'season-name', start: ended ? 1 : mockSeasonStart, end: ended ? 2 : Date.now() + 1e8 },
    season_en: { 'season-name': 'Test season' },
  };
  assert.ok(Object.hasOwn(data, endpoint));
  return Response.json({ data: data[endpoint] }, { headers: { 'Last-Modified': new Date().toUTCString() } });
}

test('a same-mode cache from before trader rewards loads the current bundled schema', async t => {
  const prior = { ...snapshots.pve, source: { ...snapshots.pve.source, questSchema: 3 } };
  stubCache(t, new Map([['pve-en-v1', prior]]));
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/data/snapshot-pve.json.gz');
    return Response.json(snapshots.pve);
  });
  const result = await loadData('pve');
  assert.equal(result.source.status, 'snapshot');
  assert.deepEqual(result.quests.find(q => q.slug === 'introduction').traderUnlockRewards, [{ traderId: '5c0647fdd443bc2504c2d371', stage: 'finish' }]);
  assert.ok(result.quests.filter(q => q.kind === 'side').every(quest => quest.gates));
});

test('overlapping refreshes coalesce by mode and write isolated live caches', async t => {
  const entries = stubCache(t);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => { calls.push(url); return rawFetcher(url); });
  const pending = Object.keys(MODES).map(mode => refreshData(snapshots[mode], { force: true }));
  assert.equal(refreshData(snapshots.pve, { force: true }), pending[1]);
  const fresh = await Promise.all(pending);
  assert.deepEqual(fresh.map(data => data.source.status), ['live', 'live', 'live']);
  assert.deepEqual(fresh.map(data => data.items[0].price), [10, 20, 30]);
  for (const data of fresh) {
    const mode = data.source.mode;
    const task = data.quests.find(q => q.id === mode);
    assert.ok(task.kappaRequired);
    assert.deepEqual(task.traderStandingRewards,[{stage:'finish',traderId:'standing-only',value:-.1}]);
    assert.deepEqual(task.missingStandingStages,['failure']);
    assert.equal(data.fleaMarket.minPlayerLevel,15);
    assert.deepEqual(task.traderUnlockRewards, [
      { traderId: 'start-trader', stage: 'start' }, { traderId: 'finish-trader', stage: 'finish' },
      { traderId: 'start-trader', stage: 'failure' },
    ]);
    assert.equal(task.hasRaidFailureConditions, true);
    assert.equal(task.lightkeeperRequired, null);
    assert.deepEqual(task.objectives[0].itemNeeds, [{ role: 'handover', itemIds: ['item-' + mode], count: 2, foundInRaid: true }]);
    assert.ok(data.source.questUpdatedAt);
    assert.equal(calls.filter(url => url.endsWith('/' + providerMode(mode) + '/items')).length, 1);
    assert.equal(entries.get(mode + '-en-v1').source.mode, mode);
    const cached = await loadData(mode);
    assert.equal(cached.items[0].price, data.items[0].price);
    assert.equal(data.hideoutStations.length, 1);
    assert.equal(data.hideoutStations[0].name, 'Workbench');
    assert.deepEqual(data.hideoutStations[0].levels[0].itemRequirements, [
      { id: 'r', itemId: 'item-' + mode, count: 2, foundInRaid: mode !== 'seasonal' },
    ]);
    assert.equal(data.hideoutSource.url, 'https://json.tarkov.dev/' + providerMode(mode) + '/hideout');
    assert.ok(Date.parse(data.hideoutSource.updatedAt));
    assert.deepEqual(cached.hideoutStations, data.hideoutStations);
  }
  assert.equal(fresh[2].source.season.id, 'season-test');
  assert.deepEqual(fresh[2].priceHistory,{});
  assert.equal(fresh[0].priceHistory,snapshots.regular.priceHistory);
});

test('a season with expired metadata retains its own dated offline data', async t => {
  t.mock.method(globalThis, 'fetch', async url => rawFetcher(url, true));
  const result = await refreshData(snapshots.seasonal, { force: true });
  assert.equal(result.source.status, 'offline');
  assert.deepEqual(result.source.season, snapshots.seasonal.source.season);
  assert.equal(result.items, snapshots.seasonal.items);
});

test('a bundled new season takes precedence over an expired cached season', async t => {
  const prior = { ...snapshots.seasonal, source: { ...snapshots.seasonal.source,
    season: { id: 'previous', name: 'Previous season', start: 1, end: 2 } } };
  stubCache(t, new Map([['seasonal-en-v1', prior]]));
  t.mock.method(globalThis, 'fetch', async () => Response.json(snapshots.seasonal));
  const result = await loadData('seasonal');
  assert.equal(result.source.season.id, snapshots.seasonal.source.season.id);
  assert.equal(result.source.status, 'snapshot');
});

test('a same-mode cache missing the market schema upgrades from the mode-specific bundle', async t => {
  const prior = { ...snapshots.pve, source: { ...snapshots.pve.source, marketSchema: undefined } };
  stubCache(t, new Map([['pve-en-v1', prior]]));
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/data/snapshot-pve.json.gz');
    return Response.json(snapshots.pve);
  });
  const result = await loadData('pve');
  assert.equal(result.source.status, 'snapshot');
  assert.ok(result.fleaMarket.enabled && Object.keys(result.priceHistory).length);
});

test('a rollover during download, a stale task mirror or a regressed season keeps the previous journal', async t => {
  const cache = stubCache(t);
  let scenario = '';
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    const response = rawFetcher(url);
    if (url.endsWith('/season')) {
      const { data } = await response.json();
      reads++;
      if (scenario === 'rollover' && reads === 2) data.id = 'different-season';
      if (scenario === 'regression') data.start = 100;
      return Response.json({data});
    }
    if (scenario === 'stale tasks' && url.endsWith('/tasks')) response.headers.set('Last-Modified', new Date(5000).toUTCString());
    if (scenario === 'undated tasks' && url.endsWith('/tasks')) response.headers.delete('Last-Modified');
    if (scenario === 'invalid item date' && url.endsWith('/items')) response.headers.set('Last-Modified', 'unknown');
    return response;
  });
  for (scenario of ['rollover', 'stale tasks', 'undated tasks', 'invalid item date', 'regression']) {
    reads = 0;
    const result = await refreshData(snapshots.seasonal, {force:true});
    assert.equal(result.source.status, 'offline', scenario);
    assert.deepEqual(result.source.season, snapshots.seasonal.source.season, scenario);
    assert.equal(reads, 2);
    assert.equal(cache.size, 0);
  }
});
