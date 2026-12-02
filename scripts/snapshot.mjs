import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fetchFeeds, normalizeFeeds } from '../src/data.js';

const dataDir = new URL('../public/data/', import.meta.url);
const imageDir = new URL('images/', dataDir);
const reference = JSON.parse(await readFile(new URL('skill-reference.json', dataDir)));
const raw = await fetchFeeds();
const initial = normalizeFeeds(raw, reference);
const featured = new Set([
  'graphics-card', 'ledx-skin-transilluminator', 'water-filter', 'physical-bitcoin', 'pack-of-sugar',
  'bottle-of-fierce-hatchling-moonshine', 'folder-with-intelligence', 'military-power-filter',
  'soap', 'awl', 'grizzly-medical-kit', 'salewa-first-aid-kit', 'fleece-fabric', 'sas-drive',
]);
const topCrafts = initial.crafts.filter(craft => craft.profit > 0).sort((a, b) => b.profit - a.profit);
const hourly = [...topCrafts].sort((a, b) => b.profitPerHour - a.profitPerHour);
const featuredIds = new Set([...topCrafts.slice(0, 9), ...hourly.slice(0, 9)].map(craft => craft.itemId));
const urls = new Set([
  ...Object.values(raw.feeds.traders).map(trader => trader.imageLink),
  ...initial.items.filter(item => featured.has(item.slug) || featuredIds.has(item.id)).map(item => item.image),
  ...initial.skills.map(skill => skill.image),
].filter(Boolean));
await mkdir(imageDir, { recursive: true });

const bundledImages = [];
const pending = Array.from(urls);
async function downloadImages() {
  while (pending.length) {
    const url = pending.pop();
    const file = new URL(url).pathname.split('/').pop();
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
        throw new Error('HTTP ' + response.status);
      }
      await writeFile(new URL(file, imageDir), Buffer.from(await response.arrayBuffer()));
      bundledImages.push(file);
    } catch (error) {
      // A missing upstream picture must not invalidate an otherwise complete refresh.
      console.warn('Using upstream image for ' + file + ': ' + error.message);
    }
  }
}
await Promise.all(Array.from({ length: 5 }, downloadImages));
const snapshot = normalizeFeeds(raw, reference, bundledImages.sort(), 'snapshot');
const compressed = gzipSync(JSON.stringify(snapshot), { level: 9 });
const temporary = new URL('snapshot.json.gz.tmp', dataDir);
await writeFile(temporary, compressed);
await rename(temporary, new URL('snapshot.json.gz', dataDir));
console.log('Wrote ' + snapshot.items.length + ' items, ' + snapshot.quests.length + ' quests, '
  + snapshot.skills.length + ' skills, ' + snapshot.crafts.length + ' crafts and ' + bundledImages.length + ' local images.');
console.log('Source updated ' + snapshot.source.updatedAt + '. Snapshot size ' + compressed.length + ' bytes.');
