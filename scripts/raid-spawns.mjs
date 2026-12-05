// Regenerate with Node 22+. Three mode feeds are joined separately. Only the
// optional --cache DIR shortcut reuses explicitly downloaded input files.
import { readFile,writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { MODES, providerMode, questMapFile } from '../src/modes.js';
import { classifyFloor,floorModels } from './quest-maps.mjs';

const revision = 'fe74b07c6361e2c6d1532dc21ba1c3b981d88d93';
const locationPath = 'Libraries/SPTarkov.Server.Assets/SPT_Data/database/locations/';
const archive = 'https://raw.githubusercontent.com/sp-tarkov/server-csharp/' + revision + '/' + locationPath;
const mapDirectories = { 'streets-of-tarkov':'tarkovstreets','ground-zero':'sandbox','ground-zero-21':'sandbox_high',
  customs:'bigmap',factory:'factory4_day','night-factory':'factory4_night',woods:'woods',shoreline:'shoreline',
  lighthouse:'lighthouse',reserve:'rezervbase',interchange:'interchange','the-lab':'laboratory','the-labyrinth':'labyrinth' };
// These exact, individually identifiable Customs exits acquired new locale keys
// after the location data was archived. Historical secret/removed exits have no alias.
const customsExitKeys = {ex_customs_pmc_crossroads:'Crossroads',ex_customs_pmc_zb1011:'ZB-1011',
  ex_customs_pmc_trailerpark:'Trailer Park',ex_customs_pmc_gasstation:'Old Gas Station',ex_customs_pmc_auto:'Dorms V-Ex',
  ex_customs_pmc_zb1013:'EXFIL_ZB013',ex_customs_coop_boiler:'Custom_scav_pmc',ex_customs_pmc_flare:'customs_sniper_exit'};

const variantNames = {
  'ground-zero-21':['Unity_free_exit','Nakatani_stairs_free_exit','Sandbox_VExit','Scav_coop_exit','Sniper_exit'],
  'night-factory':['Cellars','Gate 0','Gate m','Gate_o'],
};
const interchangeExitKeys = {ex_interchange_pmc_railway:'NW Exfil',ex_interchange_pmc_emercom:'SE Exfil',
  ex_interchange_pmc_auto:'PP Exfil',ex_interchange_pmc_saferoom:'Saferoom Exfil'};
const exitAliases = {customs:customsExitKeys,interchange:interchangeExitKeys};

const cache = process.argv[2] === '--cache' && process.argv[3];
async function input(name,url) {
  if (cache) return JSON.parse(await readFile(cache + '/' + name + '.json','utf8'));
  const r = await fetch(url,{signal:AbortSignal.timeout(60000)});
  if (!r.ok) throw Error(url + ' returned HTTP ' + r.status);
  return r.json();
}

function coordinateKey(p) { return [p.x,p.y,p.z].map(n => n.toFixed(2)).join(','); }
function isPmc(sides) {
  const values = sides.map(side => side.toLowerCase());
  return values.some(s => s === 'pmc' || s === 'all') || values.includes('usec') && values.includes('bear');
}
function entryGroups(raw) {
  const byCoordinate = new Map();
  for (const spawn of raw?.SpawnPointParams || []) {
    if (!spawn.Infiltration || !spawn.Categories.includes('Player') || !isPmc(spawn.Sides)) continue;
    const key = coordinateKey(spawn.Position);
    if (!byCoordinate.has(key)) byCoordinate.set(key,{ids:new Set(),entries:new Set()});
    const group = byCoordinate.get(key);
    group.ids.add(spawn.Id);
    group.entries.add(spawn.Infiltration);
  }
  return byCoordinate;
}

function sourceRecord(atlas,variant,config,old,mode) {
  if (old && old._Id !== variant.id) throw Error('Location reference ID mismatch: ' + atlas.slug);
  const plan = config.flatMap(region => region.maps).find(p => p.projection === 'interactive'
    && (p.key === atlas.slug || p.altMaps?.includes(atlas.slug)));
  if (!plan) throw Error('Missing projection: ' + atlas.slug);
  const floors = floorModels(plan);
  const validFloors = new Set(atlas.floors.map(f => f.id));
  const historic = entryGroups(old);
  const unique = new Map();
  for (const p of variant.spawns || []) {
    if (!p.categories?.includes('player') || !isPmc(p.sides)) continue;
    const {x,y,z} = p.position || {};
    if (![x,y,z].every(Number.isFinite) || (x === 0 && y === 0 && z === 0)) continue;
    const coord = coordinateKey(p.position);
    if (unique.has(coord)) continue;
    const previous = historic.get(coord);
    // tarkov.dev uses the original spawn UUID when its zone has no friendly
    // name. Identical coordinates with a replaced or unknown ID are insufficient.
    const entries = previous?.ids.has(p.zoneName) ? previous.entries : null;
    const floorIds = classifyFloor(floors,p.position).filter(id => validFloors.has(id));
    // Keep individual game positions, including nearby squad members. Only true
    // coordinate duplicates collapse. Never infer an entry group from proximity.
    unique.set(coord,[Number(x.toFixed(3)),Number(y.toFixed(3)),Number(z.toFixed(3)),floorIds,
      entries?.size === 1 ? [...entries][0] : null]);
  }
  const allGroups = new Set([...historic.values()].flatMap(group => [...group.entries]));
  const lookup = new Map((old?.exits || []).map(e => [e.Name.toLowerCase(),e]));
  const assignments = {};
  for (const exit of atlas.extracts || []) {
    // These tier/night variants omit operator fields. Only allow a uniquely
    // named PMC exit in the actual variant's own configuration, cross-checked
    // against its Wiki extraction table. Night Factory has two Gate 3 zones.
    const reviewedVariant = exit.faction == null && variantNames[atlas.slug]?.includes(exit.nameKey)
      && atlas.extracts.filter(e => e.nameKey === exit.nameKey).length === 1;
    if (!['pmc','shared'].includes(exit.faction) && !reviewedVariant) continue;
    const previousKey = exitAliases[atlas.slug]?.[exit.nameKey] || exit.nameKey;
    const historical = lookup.get(previousKey?.toLowerCase());
    const entries = historical?.EntryPoints?.split(',').map(s => s.trim()).filter(Boolean);
    const chance = mode === 'pve' ? historical?.ChancePVE : historical?.Chance;
    if (!entries?.length || !Number.isFinite(chance)) continue;
    assignments[exit.nameKey] = {entries:[...new Set(entries)].sort(),availability:chance === 100 ? 'normal' : chance > 0 ? 'variable' : 'disputed',
      ...(allGroups.size && [...allGroups].every(group => entries.includes(group)) && {everyGroup:true}),
      ...(reviewedVariant && {pmcReference:true})};
  }
  return {spawns:[...unique.values()].sort((a,b) => a[0]-b[0] || a[2]-b[2] || a[1]-b[1]),assignments,
    ...(old && {directory:mapDirectories[atlas.slug]})};
}

async function main() {
  const file = name => new URL('../public/data/' + name,import.meta.url);
  const atlas = Object.fromEntries(await Promise.all(Object.keys(MODES).map(async mode =>
    [mode,JSON.parse(await readFile(file(questMapFile(mode)), 'utf8'))])));
  const seasonURL = 'https://json.tarkov.dev/pvp-season/season';
  const checkSeason = async () => {
    const season = (await input('season', seasonURL)).data;
    if (!season?.id || season.id !== atlas.seasonal.seasonId) throw Error('Seasonal spawn feed and quest atlas must belong to the same season.');
  };
  await checkSeason();
  const [config,folders,feeds] = await Promise.all([
    input('config',atlas.regular.configUrl),
    Promise.all([...new Set(Object.values(mapDirectories))].map(async dir => [dir,await input(dir,archive + dir + '/base.json')])),
    Promise.all(Object.keys(MODES).map(async mode => [mode,await input(mode,'https://json.tarkov.dev/' + providerMode(mode) + '/maps')])),
  ]);
  await checkSeason();
  const legacy = Object.fromEntries(folders);
  const output = {source:{revision,locationPath,configUrl:atlas.regular.configUrl},variants:{},modes:{},records:{}};
  for (const [mode,feed] of feeds) {
    const byId = {};
    for (const m of atlas[mode].maps) {
      const current = feed.data.maps[m.id];
      if (!current || current.normalizedName !== m.slug) throw Error('No matching mode/variant: ' + mode + '/' + m.slug);
      const record = sourceRecord(m,current,config,legacy[mapDirectories[m.slug]],mode);
      const prior = Object.entries(output.records).find(([,v]) => JSON.stringify(v) === JSON.stringify(record));
      const key = prior?.[0] || mode + '/' + m.slug;
      byId[m.id] = key;
      output.variants[m.id] = m.slug;
      output.records[key] = record;
    }
    output.modes[mode] = {maps:byId,atlasUpdatedAt:atlas[mode].mapUpdatedAt, ...(atlas[mode].seasonId && {seasonId:atlas[mode].seasonId})};
  }
  await writeFile(new URL('../src/raid-spawns.json',import.meta.url),JSON.stringify(output) + '\n');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
