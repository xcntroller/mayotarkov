import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fetchFeeds, normalizeFeeds } from '../src/data.js';
import { collectMarketHistory } from './market-snapshot.mjs';
import { MODES, snapshotFile } from '../src/modes.js';

const dataDir = new URL('../public/data/', import.meta.url);
const imageDir = new URL('images/', dataDir);
const reference = JSON.parse(await readFile(new URL('skill-reference.json', dataDir)));
const featured = new Set([
  'graphics-card', 'ledx-skin-transilluminator', 'water-filter', 'physical-bitcoin', 'pack-of-sugar',
  'bottle-of-fierce-hatchling-moonshine', 'folder-with-intelligence', 'military-power-filter',
  'soap', 'awl', 'grizzly-medical-kit', 'salewa-first-aid-kit', 'fleece-fabric', 'sas-drive',
]);
await mkdir(imageDir, { recursive: true });
const availableImages = new Set(await readdir(imageDir));

async function generate(mode) {
  const raw = await fetchFeeds(fetch, mode);
  const initial = normalizeFeeds(raw, reference);
  const topCrafts = initial.crafts.filter(craft => craft.profit > 0).sort((a, b) => b.profit - a.profit);
  const hourly = [...topCrafts].sort((a, b) => b.profitPerHour - a.profitPerHour);
  const featuredIds = new Set([...topCrafts.slice(0, 9), ...hourly.slice(0, 9)].map(craft => craft.itemId));
  const pending = [...new Set([
    ...Object.values(raw.feeds.traders).map(trader => trader.imageLink),
    ...initial.items.filter(item => featured.has(item.slug) || featuredIds.has(item.id)).map(item => item.image),
    ...initial.skills.map(skill => skill.image),
  ].filter(Boolean))];

  async function downloadImages() {
    while (pending.length) {
      const url = pending.pop();
      const file = new URL(url).pathname.split('/').pop();
      if (availableImages.has(file)) continue;
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
          throw new Error('HTTP ' + response.status);
        }
        await writeFile(new URL(file, imageDir), Buffer.from(await response.arrayBuffer()));
        availableImages.add(file);
      } catch (error) {
        console.warn('Using upstream image for ' + file + ': ' + error.message);
      }
    }
  }

  await Promise.all(Array.from({ length: 5 }, downloadImages));
  const snapshot = normalizeFeeds(raw, reference, [...availableImages].sort(), 'snapshot');
  snapshot.priceHistory = await collectMarketHistory(snapshot);
  const compressed = gzipSync(JSON.stringify(snapshot), { level: 9 });
  const filename = snapshotFile(mode);
  const temporary = new URL(filename + '.tmp', dataDir);
  await writeFile(temporary, compressed);
  await rename(temporary, new URL(filename, dataDir));
  console.log(mode + ': ' + snapshot.items.length + ' items, ' + snapshot.quests.length + ' quests, '
    + snapshot.skills.length + ' skills, ' + snapshot.crafts.length + ' crafts. Source updated ' + snapshot.source.updatedAt);
}

const requested = process.argv.slice(2);
if (requested.some(mode => !Object.hasOwn(MODES, mode))) throw new Error('Choose regular, pve or seasonal.');
for (const mode of requested.length ? new Set(requested) : Object.keys(MODES)) await generate(mode);
