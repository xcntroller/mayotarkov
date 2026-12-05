// Regenerate with Node 22+, Python 3 and ImageMagick 7 ("magick") on PATH.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODES, providerMode, questMapFile } from '../src/modes.js';
import { matchesObjectiveMap } from '../src/quest-objectives.js';
import { extractionReference, lockReference, mapEntryReferences } from './map-extraction-references.mjs';

const configRevision = '0d4ade4df72acbadb01787faf82ea355716af979';
const artworkRevision = '5a8b6115d1c0cf56f2ebaac1a96fa5ae3074d178';
const configRoot = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/' + configRevision;
const artworkRoot = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/' + artworkRevision;
const configUrl = configRoot + '/src/data/maps.json';
const directory = fileURLToPath(new URL('../public/data/', import.meta.url));
const planDir = path.join(directory, 'maps');

async function request(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' on ' + url);
  return response;
}
const json = async url => (await request(url)).json();
const rounded = (number, places = 3) => Number(number.toFixed(places));

// Match tarkov.dev's Leaflet CRS.Simple, including its rotated X/Z plane, Y flip and tile origin.
export function makeProjection(plan, zoom = 0) {
  const radians = (plan.coordinateRotation || 0) * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const [scaleX, offsetX, scaleY, offsetY] = plan.transform;
  const scale = 2 ** zoom;
  function project(x, z) {
    return [(scaleX * (cos * x - sin * z) + offsetX) * scale,
      (-scaleY * (sin * x + cos * z) + offsetY) * scale];
  }
  const [[xa, za], [xb, zb]] = plan.svgBounds || plan.bounds;
  const corners = [[xa, za], [xa, zb], [xb, za], [xb, zb]].map(([x, z]) => project(x, z));
  const ax = Math.min(...corners.map(([x]) => x));
  const ay = Math.min(...corners.map(([, y]) => y));
  const width = Math.max(...corners.map(([x]) => x)) - ax;
  const height = Math.max(...corners.map(([, y]) => y)) - ay;
  function position(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    const [px, py] = project(x, z);
    const point = { x: rounded(100 * (px - ax) / width), y: rounded(100 * (py - ay) / height) };
    return Object.values(point).every(n => n >= 0 && n <= 100) ? point : null;
  }
  // Keep the affine transform alongside the map for later catalog overlays in the same game X/Z space.
  const [x0, y0] = project(0, 0), [xx, yx] = project(1, 0), [xz, yz] = project(0, 1);
  const worldToPercent = [100 * (xx - x0) / width, 100 * (xz - x0) / width, 100 * (x0 - ax) / width,
    100 * (yx - y0) / height, 100 * (yz - y0) / height, 100 * (y0 - ay) / height].map(n => rounded(n, 12));
  return { ax, ay, width, height, position, worldToPercent };
}

export function floorModels(plan) {
  const baseLayer = plan.layers?.find(layer => layer.tilePath && layer.tilePath === plan.tilePath);
  const baseName = baseLayer?.name || (plan.key === 'the-lab' ? 'First level' : plan.svgLayer ? 'Ground level' : 'Area overview');
  const base = { id: 'base', name: baseName, svgLayer: plan.svgLayer, extents: plan.heightRange ? [{ height: plan.heightRange }] : [] };
  return [base, ...(plan.layers || []).filter(layer => layer !== baseLayer && layer.extents?.length).map(layer => ({
    ...layer, id: layer.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, ''),
  }))];
}

// Floor boundaries and optional building rectangles are defined in the upstream interactive map config.
export function classifyFloor(floors, point, bottom = point.y, top = point.y) {
  if (!Number.isFinite(point.y)) return [];
  function matches(floor, low, high) {
    return floor.extents.some(extent => {
      if (high < extent.height[0] || low >= extent.height[1]) return false;
      return !extent.bounds || extent.bounds.some(([[xa, za], [xb, zb]]) =>
        point.x >= Math.min(xa, xb) && point.x <= Math.max(xa, xb)
        && point.z >= Math.min(za, zb) && point.z <= Math.max(za, zb));
    });
  }
  const [base, ...overlays] = floors;
  const centered = overlays.filter(floor => matches(floor, point.y, point.y));
  // A building-specific overlay takes precedence over a broad base range.
  if (!centered.length && matches(base, point.y, point.y)) centered.push(base);
  const intersecting = overlays.filter(floor => matches(floor, bottom, top));
  if (!centered.length && matches(base, bottom, top)) intersecting.push(base);
  return [...new Set([...centered, ...intersecting].map(floor => floor.id))];
}

async function vectorMap(plan, frame, floors) {
  const filename = new URL(plan.svgPath).pathname.split('/').pop();
  const original = await (await request(artworkRoot + '/' + filename)).text();
  const width = rounded(1000 * frame.width / frame.height);
  const height = 1000;
  const images = floors.filter(floor => floor.svgLayer).map(floor => {
    const name = floor.id === 'base' ? filename : filename.replace('.svg', '-' + floor.id + '.svg');
    floor.image = '/data/maps/' + name;
    return { filename: name, group: floor.svgLayer };
  });
  const extractor = fileURLToPath(new URL('./map-floors.py', import.meta.url));
  execFileSync('python3', [extractor, JSON.stringify({ width, height, directory: planDir, floors: images })], { input: original });
  return { image: floors[0].image, width, height,
    license: 'CC BY-NC-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' };
}

// Stitch the base level of tarkov.dev's existing tile pyramid into a local overview.
// A server can return 404 for transparent margin tiles beyond the playable area.
async function tiledMap(plan, frame, temporary) {
  const size = plan.tileSize || 256;
  const xStart = Math.floor(frame.ax / size);
  const yStart = Math.floor(frame.ay / size);
  const width = Math.round(frame.width);
  const height = Math.round(frame.height);
  const layers = [];
  for (let y = yStart; y < Math.ceil((frame.ay + frame.height) / size); y++) {
    for (let x = xStart; x < Math.ceil((frame.ax + frame.width) / size); x++) {
      const url = plan.tilePath.replace('{z}', '2').replace('{x}', x).replace('{y}', y);
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (response.status === 404) continue;
      if (!response.ok) throw new Error('HTTP ' + response.status + ' on ' + url);
      const file = path.join(temporary, plan.key + '-' + x + '-' + y + '.png');
      await writeFile(file, Buffer.from(await response.arrayBuffer()));
      // Leaflet resizes each PNG to the configured tileSize (Labs uses 175, not 256).
      const dx = Math.round(size * x - frame.ax);
      const dy = Math.round(size * y - frame.ay);
      const offset = (dx < 0 ? '' : '+') + dx + (dy < 0 ? '' : '+') + dy;
      layers.push('(', file, '-resize', size + 'x' + size + '!', ')', '-geometry', offset, '-composite');
    }
  }
  if (!layers.length) throw new Error('No map tiles available for ' + plan.key);
  const filename = plan.key + '.webp';
  execFileSync('magick', ['-size', width + 'x' + height, 'xc:none', ...layers, '-quality', '85', path.join(planDir, filename)]);
  return { image: '/data/maps/' + filename, width, height };
}

function addObjectives(record, tasks, descriptions, position, floors) {
  const seen = new Set();
  for (const task of Object.values(tasks)) {
    for (const objective of task.objectives) {
      if (!matchesObjectiveMap(objective.id, descriptions[objective.description], record.name)) continue;
      let mapped = false;
      function add(mapId, point, kind, bottom, top) {
        if (mapId !== record.id || !point || (point.x === 0 && point.y === 0 && point.z === 0)) return;
        const projected = position(point.x, point.z);
        if (!projected) return;
        mapped = true;
        const key = [task.id, objective.id, point.x, point.y, point.z].join(':');
        if (seen.has(key)) return;
        seen.add(key);
        record.locations.push({ questId: task.id, objectiveId: objective.id, ...projected, floorIds: classifyFloor(floors, point, bottom, top),
          elevation: Number.isFinite(point.y) ? rounded(point.y, 1) : null, kind });
      }
      for (const zone of objective.zones || []) add(zone.map, zone.position, 'zone', zone.bottom, zone.top);
      for (const group of objective.possibleLocations || []) {
        for (const point of group.positions) add(group.map, point, 'item');
      }
      const specific = new Set([...(objective.maps || []), ...(objective.zones || []).map(z => z.map),
        ...(objective.possibleLocations || []).map(group => group.map)].filter(Boolean));
      if (!mapped && (specific.has(record.id) || !specific.size && task.map === record.id)) {
        record.unpositioned.push({ questId: task.id, objectiveId: objective.id, kind: specific.size ? 'objective-map' : 'quest-map' });
      }
    }
  }
}

// Distinguish an unpublished or out-of-frame point from a real position on the edge.
function accessPosition(raw, position, floors) {
  const point = raw.position;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)
    || point.x === 0 && point.y === 0 && point.z === 0) return { floorIds: [], elevation: null };
  const elevation = Number.isFinite(point.y) ? rounded(point.y, 1) : null;
  const projected = position(point.x, point.z);
  return { ...projected, elevation, floorIds: projected ? classifyFloor(floors, point, raw.bottom, raw.top) : [] };
}

export function mapAccess(variant, names, mode, position, floors, taskNames = {}) {
  const extracts = [];
  const seen = new Set();
  for (const raw of variant.extracts || []) {
    const name = names[raw.name] || raw.name;
    const faction = ['pmc', 'scav', 'shared'].includes(raw.faction) ? raw.faction : null;
    const reference = extractionReference(variant.normalizedName, name, mode, faction);
    if (!reference) continue;
    // Some zones use one upstream ID for distinct faction positions. Night Factory
    // also has two Gate 3 positions with no published faction for either.
    const tag = [raw.id, faction || 'unknown', raw.position?.x, raw.position?.z].join(':');
    if (seen.has(tag)) continue;
    seen.add(tag);
    const transfer = raw.transferItem;
    extracts.push({
      id: tag, sourceId: raw.id, nameKey: raw.name, name, faction,
      ...accessPosition(raw, position, floors),
      ...(transfer?.item && { transfer: { itemId: transfer.item, count: Number.isFinite(transfer.count) ? transfer.count : null } }),
      // The public feed repeats the same switch list on every Customs and Labs
      // extraction, including paid vehicles and the backpack-only vent. Only
      // an exit-specific reference can establish that a switch is required.
      ...reference,
    });
  }
  const locks = (variant.locks || []).map(raw => ({
    id: raw.id, keyId: raw.key ?? null, lockType: raw.lockType ?? null,
    needsPower: raw.needsPower === true ? true : null,
    ...accessPosition(raw, position, floors), ...lockReference(variant.normalizedName, raw.key),
  }));
  const accessKeys = [...new Set(variant.accessKeys || [])];
  // Story inventory (e.g. the Alpha-1 evidence container) is published under tasks,
  // not in the market item catalogue.
  const accessKeyNames = Object.fromEntries(accessKeys.flatMap(id =>
    taskNames[id + ' Name'] ? [[id, taskNames[id + ' Name']]] : []));
  return {
    accessKeys,
    ...(Object.keys(accessKeyNames).length && { accessKeyNames }),
    ...mapEntryReferences[variant.normalizedName],
    accessKeysMinPlayerLevel: Number.isFinite(variant.accessKeysMinPlayerLevel) ? variant.accessKeysMinPlayerLevel : null,
    extracts, locks,
  };
}

async function loadModeFeed(mode) {
  const feedRoot = `https://json.tarkov.dev/${providerMode(mode)}/`;
  const readSeason = async () => (await json(feedRoot + 'season')).data?.id;
  const seasonId = mode === 'seasonal' ? await readSeason() : null;
  const [mapResponse, mapNames, taskResponse, taskNames] = await Promise.all([
    request(feedRoot + 'maps'), json(feedRoot + 'maps_en'), request(feedRoot + 'tasks'), json(feedRoot + 'tasks_en'),
  ]);
  const [mapFeed, taskFeed] = await Promise.all([mapResponse.json(), taskResponse.json()]);
  const tasks = taskFeed.data.tasks;
  if (mode === 'seasonal' && (!seasonId || seasonId !== await readSeason())) {
    throw new Error('Season changed or could not be verified while generating the quest atlas. Retry the generation.');
  }
  if (!Object.keys(tasks).length || !Object.keys(mapFeed.data.maps).length) throw new Error(`Empty ${mode} map or quest feed`);
  const output = {
    mode, feedRoot, ...(seasonId ? {seasonId} : {}), updatedAt: new Date(taskResponse.headers.get('last-modified') || Date.now()).toISOString(),
    source: 'https://json.tarkov.dev/endpoints', configUrl,
    mapFeedUrl: feedRoot + 'maps',
    mapUpdatedAt: mapResponse.headers.get('last-modified') ? new Date(mapResponse.headers.get('last-modified')).toISOString() : null,
    artworkSource: 'https://github.com/the-hideout/tarkov-dev-svg-maps/tree/' + artworkRevision,
    maps: [],
  };
  return { variants: Object.values(mapFeed.data.maps), names: mapNames.data, descriptions: taskNames.data, tasks, output };
}

async function main() {
  const [config, modes, vectorLicense, configLicense] = await Promise.all([
    json(configUrl), Promise.all(Object.keys(MODES).map(loadModeFeed)),
    request(artworkRoot + '/LICENSE.md').then(r => r.text()), request(configRoot + '/LICENSE').then(r => r.text()),
  ]);
  await mkdir(planDir, { recursive: true });
  const temporary = await mkdtemp(path.join(tmpdir(), 'tarkov-map-'));
  try {
    for (const region of config) {
      const plan = region.maps.find(entry => entry.projection === 'interactive');
      if (!plan || !plan.svgPath && !plan.tilePath) continue;
      const frame = makeProjection(plan, plan.svgPath ? 0 : 2);
      const floors = floorModels(plan);
      const aliases = new Set([plan.key, ...(plan.altMaps || [])]);
      const records = [];
      const relevant = new Set();
      for (const {variants, names, descriptions, tasks, output} of modes) {
        for (const variant of variants.filter(v => aliases.has(v.normalizedName))) {
          const record = {id:variant.id, name:names[variant.name], slug:variant.normalizedName, locations:[], unpositioned:[]};
          Object.assign(record, mapAccess(variant, names, output.mode, frame.position, floors, descriptions));
          addObjectives(record, tasks, descriptions, frame.position, floors);
          for (const row of [...record.locations, ...record.extracts, ...record.locks]) {
            row.floorIds.forEach(floor => relevant.add(floor));
          }
          records.push({record, output});
        }
      }
      if (!records.length) continue;
      // All three modes use the same coordinate system and artwork, including floors needed by just one mode.
      const art = plan.svgPath ? await vectorMap(plan, frame, floors) : await tiledMap(plan, frame, temporary);
      floors[0].image = art.image;
      const tiledFloors = floors.filter(floor => floor.tilePath && !floor.image && relevant.has(floor.id));
      const tileFrame = makeProjection(plan, 2);
      for (const floor of tiledFloors) {
        const tiled = await tiledMap({ ...plan, key: plan.key + '-' + floor.id, tilePath: floor.tilePath }, tileFrame, temporary);
        floor.image = tiled.image;
      }
      const legend = floors.map(floor => ({
        id: floor.id, name: floor.name, image: floor.image || null,
        elevationRanges: floor.extents.map(extent => extent.height),
      }));
      const labels = (plan.labels || []).flatMap(label => {
        const point = frame.position(label.position[0], label.position[1]);
        const [x, z, y] = label.position;
        const elevation = y ?? (Number.isFinite(label.top) && Number.isFinite(label.bottom) ? (label.top + label.bottom) / 2 : null);
        const floorIds = classifyFloor(floors, { x, z, y: elevation }, label.bottom, label.top);
        return point ? [{ name: label.text, ...point, floorIds }] : [];
      });
      for (const {record, output} of records) {
        output.maps.push({...record, ...art, baseFloor:'base', floors:legend, author:plan.author, authorUrl:plan.authorLink, labels, worldToPercent:frame.worldToPercent});
      }
    }
    await writeFile(path.join(planDir, 'SVG-LICENSE.txt'), vectorLicense);
    await writeFile(path.join(planDir, 'CONFIG-LICENSE.txt'), configLicense);
    await writeFile(path.join(planDir, 'CREDITS.txt'), [
      'SVG plans by Shebuka and the Escape from Tarkov SVG Maps Project. Calibrated floor groups selected and scaled into standalone images.',
      modes[0].output.artworkSource, 'CC BY-NC-SA 4.0. See SVG-LICENSE.txt. The project prohibits use in cheating software.',
      'Labs, Labyrinth and ground-plan overlay tiles by Tarkov.dev. Icebreaker tiles by TarkovBOT.eu. Tiles combined into game-map overviews.',
      'Map bounds, labels and projection configuration from Tarkov.dev. See CONFIG-LICENSE.txt.', configUrl,
      'Quest positions and map variants from the corresponding PvP, PvE, or Seasonal Tarkov.dev feed.', modes[0].output.source, '',
    ].join('\n'));
    for (const {output} of modes) {
      const filename = questMapFile(output.mode);
      await writeFile(path.join(directory, filename), JSON.stringify(output) + '\n');
      console.log(`${output.mode}: ${output.maps.length} map variants, ${output.maps.reduce((n, m) => n + m.locations.length, 0)} quest markers.`);
    }
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
