import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { MARKET_SCHEMA, normalizeCrafts } from '../src/data.js';
import { cashRewardIndex, itemMarket, marketRules } from '../src/market-data.js';
import { discountCandidates, loadPriceHistory } from '../src/market-history.js';
import { questStanding, traderProgressionData } from '../src/trader-data.js';
import { MODES, providerMode, seasonSchedule, snapshotFile } from '../src/modes.js';

const staples = new Set(['graphics-card', 'ledx-skin-transilluminator', 'water-filter', 'pack-of-sugar',
  'bottle-of-fierce-hatchling-moonshine', 'folder-with-intelligence', 'military-power-filter',
  'metal-spare-parts', 'pack-of-nails', 'bolts', 'screw-nuts', 'corrugated-hose',
  'electric-motor', 'bundle-of-wires', 'power-cord', 'pack-of-screws', 'capacitors', 'spark-plug']);

export async function collectMarketHistory(snapshot, fetcher = fetch) {
  const market = snapshot.items.filter(item => item.fleaEligible && item.price > 0 && item.lastOfferCount > 0);
  const candidates = discountCandidates(market);
  const pending = [...new Set([...market.filter(item => staples.has(item.slug)), ...candidates.slice(0, 24)].map(row => row.id))].sort();
  const results = new Map();
  async function collect() {
    while (pending.length) {
      const id = pending.shift();
      const result = await loadPriceHistory(snapshot, id, {fetcher});
      if (result.points.length) results.set(id, result.points);
    }
  }
  await Promise.all(Array.from({length: 5}, collect));
  return Object.fromEntries([...results].sort(([a],[b]) => a.localeCompare(b)));
}

// Updates market data, derived craft economics and standing rewards in existing snapshots.
// Other catalogues and character progression are independent of this refresh.
async function updateMarket(mode, localDir) {
  const dir = new URL('../public/data/', import.meta.url);
  const file = new URL(snapshotFile(mode), dir);
  const snapshot = JSON.parse(gunzipSync(await readFile(file)));
  const provider = providerMode(mode);
  async function feed(name) {
    if (localDir) {
      const prefix = resolve(localDir, provider + '-' + name);
      const payload = JSON.parse(await readFile(prefix + '.json', 'utf8'));
      const headers = await readFile(prefix + '.headers','utf8');
      const modified = headers.match(/^last-modified:\s*(.+)$/im)?.[1];
      const responseDate = headers.match(/^date:\s*(.+)$/im)?.[1];
      const fetchedAt = responseDate ? new Date(responseDate) : (await stat(prefix + '.json')).mtime;
      return {data:payload.data, fetchedAt:fetchedAt.toISOString(), updatedAt: modified ? new Date(modified).toISOString() : null};
    }
    const result = await fetch('https://json.tarkov.dev/' + provider + '/' + name, {signal:AbortSignal.timeout(45_000)});
    if (!result.ok) throw new Error('Failed to fetch ' + mode + '/' + name + ': HTTP ' + result.status);
    const modified = result.headers.get('last-modified');
    return {data:(await result.json()).data,fetchedAt:new Date().toISOString(),updatedAt:modified ? new Date(modified).toISOString() : null};
  }
  const before = mode === 'seasonal' ? (await feed('season')).data : null;
  const names = ['items','traders','traders_en','tasks','barters','crafts','hideout','hideout_en'];
  const payloads = await Promise.all(names.map(feed));
  const input = Object.fromEntries(names.map((name,i) => [name, payloads[i].data]));
  if (mode === 'seasonal') input.season = (await feed('season')).data;
  if (mode === 'seasonal' && (!input.season?.id || input.season.id !== before?.id || input.season.id !== snapshot.source.season?.id)) {
    throw new Error('The market update belongs to a different season. Regenerate the full seasonal snapshot.');
  }
  if (mode === 'seasonal') snapshot.source.season = seasonSchedule({ ...snapshot.source.season, end: input.season.end });
  const traderNames = Object.fromEntries(Object.values(input.traders).map(row => [row.id,input.traders_en[row.name]]));
  snapshot.fleaMarket = marketRules(input.items.fleaMarket);
  const access = cashRewardIndex(input.tasks.tasks,input.barters,mode,input.season?.id);
  for (const item of snapshot.items) {
    const row = input.items.items[item.id];
    if (!row) throw new Error('Missing native item: ' + item.id);
    delete item.maxKeyUses;
    Object.assign(item, itemMarket(row, traderNames, snapshot.fleaMarket, input.tasks.tasks, access), { basePrice: row.basePrice });
  }
  for (const quest of snapshot.quests) {
    const row = input.tasks.tasks[quest.id];
    if (!row) throw new Error('Missing native quest: ' + quest.id);
    delete quest.missingStandingStages;
    Object.assign(quest, questStanding(row));
  }
  Object.assign(snapshot, traderProgressionData(input.traders, traderNames, mode, input.season?.id, payloads[1].updatedAt));
  snapshot.crafts = normalizeCrafts(input, snapshot.items);
  snapshot.source.marketSchema = MARKET_SCHEMA;
  snapshot.source.fetchedAt = payloads[0].fetchedAt;
  snapshot.source.updatedAt = payloads[0].updatedAt || Object.values(input.items.items).map(row => row.updated).sort().at(-1);
  snapshot.source.standingUpdatedAt = payloads[3].updatedAt;
  snapshot.priceHistory = await collectMarketHistory(snapshot);
  const coverage = Object.keys(snapshot.priceHistory).length;
  if (!coverage) throw new Error('No price history received for ' + mode);
  if (mode === 'seasonal' && (await feed('season')).data.id !== input.season.id) {
    throw new Error('Season changed while collecting price history. Retry with a matching snapshot.');
  }
  const compressed = gzipSync(JSON.stringify(snapshot), {level:9});
  await writeFile(new URL(file + '.tmp'), compressed);
  await rename(new URL(file + '.tmp'), file);
  console.log(mode, coverage, 'recent item histories,', compressed.length, 'compressed bytes');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  for (const mode of Object.keys(MODES)) await updateMarket(mode, process.argv[2]);
}
