import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { seasonSchedule } from '../src/modes.js';

const expected = process.argv[2];
const read = async file => {
  const bytes = await readFile(new URL('../' + file, import.meta.url));
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(bytes) : bytes);
};
const snapshot = await read('public/data/snapshot-seasonal.json.gz');
const season = seasonSchedule(snapshot.source.season);
if (!season?.id || !season.name || !(season.end > season.start) || snapshot.source.mode !== 'seasonal') {
  throw new Error('Invalid bundled season');
}
if (expected && expected !== season.id) throw new Error('Bundle contains ' + season.id + ', expected ' + expected);
console.log(season.name, season.id, new Date(season.start).toISOString(), 'through', new Date(season.end).toISOString());
const atlas = await read('public/data/quest-maps-seasonal.json');
const spawns = (await read('src/raid-spawns.json')).modes.seasonal;
const hideout = snapshot.hideoutSource || (await read('src/hideout-reference.json')).modes.seasonal?.source;
for (const [component, id] of Object.entries({atlas:atlas.seasonId, spawns:spawns?.seasonId, hideout:hideout?.seasonId,
  traders:snapshot.traderLoyaltySource?.seasonId})) {
  if (id !== season.id) throw new Error(component + ' targets ' + (id || 'no season') + ', expected ' + season.id);
}
if (!atlas.maps.length || !snapshot.quests.length || !snapshot.items.length) throw new Error('Incomplete seasonal bundle');
console.log(snapshot.quests.length, 'upstream tasks;', atlas.maps.length, 'map variants');
for (const [component, matches] of Object.entries({
  'Reviewed quest starts': (await read('src/quest-start-reference.json')).modes.seasonal?.seasonId === season.id,
  'Lightkeeper supplement': (await read('src/lightkeeper.json')).seasonIds.includes(season.id),
  'Campaign unlocks': (await read('src/story-chapters.json')).source.seasonIds.includes(season.id),
})) console.log(component + ' · ' + (matches ? 'verified season' : 'awaiting verification'));
