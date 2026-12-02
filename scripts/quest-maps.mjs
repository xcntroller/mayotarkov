// Regenerate with Node 22+ and ImageMagick 7 ("magick") on PATH.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const configRevision = '0d4ade4df72acbadb01787faf82ea355716af979';
const artworkRevision = '5a8b6115d1c0cf56f2ebaac1a96fa5ae3074d178';
const configRoot = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev/' + configRevision;
const artworkRoot = 'https://raw.githubusercontent.com/the-hideout/tarkov-dev-svg-maps/' + artworkRevision;
const configUrl = configRoot + '/src/data/maps.json';
const feed = 'https://json.tarkov.dev/regular/';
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
  return { ax, ay, width, height, position };
}

async function vectorMap(plan, frame) {
  const filename = new URL(plan.svgPath).pathname.split('/').pop();
  const original = await (await request(artworkRoot + '/' + filename)).text();
  const level = plan.svgLayer;
  if (!/^[\w-]+$/.test(level) || !original.includes('id="' + level + '"')) throw new Error('Ground layer missing for ' + filename);
  const width = rounded(1000 * frame.width / frame.height);
  const height = 1000;
  // The upstream overlay displays only the base layer and groups explicitly tied to it.
  const css = '<style>svg>g[id]{display:none}svg>g#' + level
    + ',svg>g[data-keep-with-group="' + level + '"]{display:inline}</style>';
  const svg = original.replace(/<svg\b[^>]*>/, tag => tag.replace(/\s(?:width|height)="[^"]*"/g, '')
    .replace('<svg ', '<svg width="' + width + '" height="' + height + '" '))
    .replace('</svg>', css + '</svg>');
  await writeFile(path.join(planDir, filename), svg);
  return { image: '/data/maps/' + filename, width, height,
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

function addObjectives(record, tasks, position) {
  const seen = new Set();
  for (const task of Object.values(tasks)) {
    for (const objective of task.objectives) {
      let mapped = false;
      function add(mapId, point, kind) {
        if (mapId !== record.id || !point || (point.x === 0 && point.y === 0 && point.z === 0)) return;
        const projected = position(point.x, point.z);
        if (!projected) return;
        mapped = true;
        const key = [task.id, objective.id, point.x, point.y, point.z].join(':');
        if (seen.has(key)) return;
        seen.add(key);
        record.locations.push({ questId: task.id, objectiveId: objective.id, ...projected,
          elevation: Number.isFinite(point.y) ? rounded(point.y, 1) : null, kind });
      }
      for (const zone of objective.zones || []) add(zone.map, zone.position, 'zone');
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

async function main() {
  const [config, mapFeed, mapNames, taskResponse, vectorLicense, configLicense] = await Promise.all([
    json(configUrl), json(feed + 'maps'), json(feed + 'maps_en'), request(feed + 'tasks'),
    request(artworkRoot + '/LICENSE.md').then(r => r.text()), request(configRoot + '/LICENSE').then(r => r.text()),
  ]);
  const tasks = (await taskResponse.json()).data.tasks;
  const output = {
    updatedAt: new Date(taskResponse.headers.get('last-modified') || Date.now()).toISOString(),
    source: 'https://json.tarkov.dev/endpoints', configUrl,
    artworkSource: 'https://github.com/the-hideout/tarkov-dev-svg-maps/tree/' + artworkRevision,
    maps: [],
  };
  await mkdir(planDir, { recursive: true });
  const temporary = await mkdtemp(path.join(tmpdir(), 'tarkov-map-'));
  try {
    for (const region of config) {
      const plan = region.maps.find(entry => entry.projection === 'interactive');
      if (!plan || !plan.svgPath && !plan.tilePath) continue;
      const frame = makeProjection(plan, plan.svgPath ? 0 : 2);
      const art = plan.svgPath ? await vectorMap(plan, frame) : await tiledMap(plan, frame, temporary);
      const labels = (plan.labels || []).flatMap(label => {
        const point = frame.position(label.position[0], label.position[1]);
        return point ? [{ name: label.text, ...point }] : [];
      });
      const aliases = new Set([plan.key, ...(plan.altMaps || [])]);
      for (const variant of Object.values(mapFeed.data.maps).filter(row => aliases.has(row.normalizedName))) {
        const record = { id: variant.id, name: mapNames.data[variant.name], slug: variant.normalizedName,
          ...art, author: plan.author, authorUrl: plan.authorLink, labels, locations: [], unpositioned: [] };
        addObjectives(record, tasks, frame.position);
        output.maps.push(record);
      }
    }
    await writeFile(path.join(planDir, 'SVG-LICENSE.txt'), vectorLicense);
    await writeFile(path.join(planDir, 'CONFIG-LICENSE.txt'), configLicense);
    await writeFile(path.join(planDir, 'CREDITS.txt'), [
      'SVG plans by Shebuka and the Escape from Tarkov SVG Maps Project. Ground-level groups selected and scaled for display.',
      output.artworkSource, 'CC BY-NC-SA 4.0. See SVG-LICENSE.txt. The project prohibits use in cheating software.',
      'Labs and Labyrinth base tiles by Tarkov.dev. Icebreaker base tiles by TarkovBOT.eu. Tiles combined into game-map overviews.',
      'Map bounds, labels and projection configuration from Tarkov.dev. See CONFIG-LICENSE.txt.', configUrl,
      'Quest positions and game map names from the regular Tarkov.dev feed.', output.source, '',
    ].join('\n'));
    await writeFile(path.join(directory, 'quest-maps.json'), JSON.stringify(output) + '\n');
    console.log('Generated ' + output.maps.length + ' map variants and '
      + output.maps.reduce((sum, map) => sum + map.locations.length, 0) + ' quest markers.');
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
