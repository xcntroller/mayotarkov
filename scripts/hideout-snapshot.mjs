import { mkdir, rename, writeFile } from 'node:fs/promises';
import { MODES, providerMode } from '../src/modes.js';
import { hideoutSource, normalizeHideout } from '../src/hideout-data.js';

const output = new URL('../src/hideout-reference.json', import.meta.url);
const dir = new URL('../public/data/hideout/', import.meta.url);
await mkdir(dir, { recursive: true });

async function feed(prefix, name) {
  const response = await fetch(prefix + name, { cache: 'no-cache', signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + prefix + name);
  const { data } = await response.json();
  if (!data || !Object.keys(data).length) throw new Error('Empty feed at ' + prefix + name);
  const date = Date.parse(response.headers.get('last-modified'));
  return { data, updatedAt: Number.isFinite(date) ? new Date(date).toISOString() : null };
}

const raw = await Promise.all(Object.keys(MODES).map(async mode => {
  const prefix = 'https://json.tarkov.dev/' + providerMode(mode) + '/';
  const season = mode === 'seasonal' ? await feed(prefix, 'season') : null;
  const [stations, language] = await Promise.all([
    feed(prefix, 'hideout'), feed(prefix, 'hideout_en'),
  ]);
  if (mode === 'seasonal' && (!season.data.id || (await feed(prefix, 'season')).data.id !== season.data.id)) throw new Error('Season changed during hideout refresh.');
  return { mode, stations: stations.data, language: language.data,
    source: hideoutSource(mode, stations.updatedAt, language.updatedAt, season?.data.id) };
}));

const images = {};
const urls = [...new Set(raw.flatMap(({ stations }) => Object.values(stations).map(station => station.imageLink).filter(Boolean)))].sort();
for (const url of urls) {
  const { origin, pathname } = new URL(url);
  const filename = pathname.split('/').pop();
  if (origin !== 'https://assets.tarkov.dev' || !/^station-[\w-]+\.png$/.test(filename)) continue;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw new Error('Invalid station image at ' + url);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) throw new Error('Invalid PNG at ' + url);
  await writeFile(new URL(filename, dir), buffer);
  images[url] = '/data/hideout/' + filename;
}

const reference = { modes: {}, catalogs: [], images };
const catalogs = new Map();
for (const { mode, source, stations, language } of raw) {
  const normalized = normalizeHideout(stations, language, images);
  if (normalized.length !== Object.keys(stations).length || normalized.some(s => s.levels.length !== stations[s.id].levels.length)) {
    throw new Error('The ' + mode + ' feed contains unrecognized station records.');
  }
  // Coalesce identical published catalogues only after reading each mode independently.
  const signature = JSON.stringify(normalized);
  if (!catalogs.has(signature)) catalogs.set(signature, reference.catalogs.push(normalized) - 1);
  reference.modes[mode] = { source, catalog: catalogs.get(signature) };
  console.log(mode, normalized.length + ' stations,', normalized.reduce((n, s) => n + s.levels.length, 0) + ' upgrades');
}
const temp = new URL(output.href + '.tmp');
await writeFile(temp, JSON.stringify(reference, null, 2) + '\n');
await rename(temp, output);
