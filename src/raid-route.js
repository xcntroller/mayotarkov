import survey from './raid-spawns.json' with {type:'json'};
import { extractIntel } from './map-intel.js';
import { MODES, providerMode } from './modes.js';

const spawnsByMap = new WeakMap();
const finitePoint = p => [p?.x,p?.y].every(v => Number.isFinite(v) && v >= 0 && v <= 100);

function record(map,mode) {
  const scope = survey.modes[mode];
  if (!map || !scope || survey.variants[map.id] !== map.slug || map.seasonId && scope.seasonId !== map.seasonId) return null;
  return survey.records[scope.maps[map.id]] || null;
}

function project(t,x,z) { return {x:t[0]*x + t[1]*z + t[2],y:t[3]*x + t[4]*z + t[5]}; }
function distance(map,a,b) {
  if (![a?.x,a?.y,b?.x,b?.y].every(Number.isFinite)) return Infinity;
  const [u,v,,w,t] = map.worldToPercent;
  const det = u*t-v*w;
  if (!det) return Infinity;
  const dx = a.x-b.x, dy = a.y-b.y;
  return Math.hypot((t*dx-v*dy)/det,(-w*dx+u*dy)/det);
}

function spawnLabel(map,point) {
  if (!finitePoint(point)) return 'Outside the published map boundary';
  const labels = (map.labels || []).filter(l => l.name && finitePoint(l) && (!l.floorIds?.length || !point.floorIds.length || l.floorIds.some(f => point.floorIds.includes(f))));
  let nearest, best = Infinity;
  for (const label of labels) {
    const d = distance(map,point,label);
    if (d < best) { best = d; nearest = label; }
  }
  if (nearest && best <= 140) return 'Near ' + nearest.name;
  return ['Top','Middle','Bottom'][Math.min(2,Math.floor(point.y*3/100))] + ' ' + ['left','centre','right'][Math.min(2,Math.floor(point.x*3/100))] + ' of map';
}

export function spawnPoints(map,mode) {
  const r = record(map,mode);
  const transform = map?.worldToPercent;
  if (!r || !Object.hasOwn(MODES,mode) || !Array.isArray(transform) || transform.length !== 6
    || !transform.every(Number.isFinite) || transform[0]*transform[4] === transform[1]*transform[3]) return [];
  let cache = spawnsByMap.get(map);
  if (!cache) { cache = new Map(); spawnsByMap.set(map,cache); }
  if (cache.has(mode)) return cache.get(mode);
  const sourceUrl = 'https://json.tarkov.dev/' + providerMode(mode) + '/maps';
  const points = r.spawns.map(([x,elevation,z,floorIds,entryPoint]) => ({
    ...project(map.worldToPercent,x,z), id:[map.id,x,elevation,z].join(':'),elevation,floorIds,sourceUrl,entryPoint,
  }));
  const totals = new Map(),counts = new Map();
  for (const p of points) {
    p.name = spawnLabel(map,p);
    totals.set(p.name,(totals.get(p.name) || 0)+1);
  }
  for (const p of points) {
    const ordinal = (counts.get(p.name) || 0)+1;
    counts.set(p.name,ordinal);
    if (totals.get(p.name)>1) p.name += ' · ' + ordinal;
  }
  cache.set(mode,points);
  return points;
}

function archiveUrl(r) {
  return r?.directory ? 'https://github.com/sp-tarkov/server-csharp/blob/' + survey.source.revision + '/' + survey.source.locationPath + r.directory + '/base.json' : null;
}

function exitOption(map,exit,spawn,r,confirmed,modifiers) {
  const match = r.assignments[exit.nameKey];
  const listed = confirmed.has(exit.id);
  if (exit.faction === 'scav' && !(listed && modifiers?.has('friends-extract'))) return null;
  if (!['pmc','shared'].includes(exit.faction) && !match?.pmcReference && !listed) return null;
  const matchesSide = Boolean(spawn.entryPoint && match?.entries.includes(spawn.entryPoint));
  if (spawn.entryPoint && match && !matchesSide && !listed) return null;
  const intel = extractIntel(map,exit);
  const conditions = [...new Set([...(intel.conditions || []),...intel.labels.filter(s => !['Standard extract','Shared exit'].includes(s))])];
  const universalReference = !spawn.entryPoint && match?.everyGroup && match.availability !== 'disputed';
  const singleHelicopter = map.slug === 'icebreaker' && exit.nameKey === 'Heli' && exit.faction === 'pmc';
  const ordinary = intel.type === 'ordinary' && match?.availability === 'normal';
  let status = 'unverified', label = 'Confirm this exit on your in-raid list';
  if (listed) {
    status = 'listed';
    label = 'Listed on your PMC';
  } else if (modifiers) {
    label = 'Tough Times · confirm this exit on your in-raid list';
  } else if (matchesSide && ordinary) {
    status = 'assigned';
    label = 'Expected for this spawn · check your extract list';
  } else if (matchesSide && match.availability !== 'disputed' && intel.type !== 'unknown') {
    status = 'conditional';
    label = 'Conditional exit for this spawn';
  } else if (singleHelicopter) {
    status = 'conditional';
    label = 'Single-use helicopter · check availability';
  } else if (universalReference && intel.type !== 'unknown') {
    status = 'conditional';
    label = 'Listed for every historical entry group · verify in raid';
  }
  if (match?.availability === 'variable' && !conditions.includes('Conditional availability')) conditions.push('Availability varies by raid.');
  if (match?.availability === 'disputed') conditions.push('The location reference and current exit list disagree. Verify in raid.');
  if (!finitePoint(exit)) conditions.push('The current map has no surveyed point for this exit.');
  return {exit,status,label,conditions,sourceUrl:intel.sourceUrl || exit.sourceUrl || spawn.sourceUrl,
    assignmentSourceUrl:match ? archiveUrl(r) : null,
    ordinary:listed ? intel.type === 'ordinary' && !['variable','disputed'].includes(match?.availability) : ordinary};
}

// A selected collection or prerequisite may have no single known position.
// Keep the independent part of the itinerary when a dependency is unplaced or cyclic.
function orderableObjectives(selected) {
  const dependencies = new Map(selected.map(stop => [stop.id,
    Array.isArray(stop.afterIds) ? [...new Set(stop.afterIds)] : []]));
  const placed = [], unplaced = selected.filter(stop => !finitePoint(stop));
  const ready = new Set(), pending = new Set(selected.filter(finitePoint));
  while (pending.size) {
    const count = pending.size;
    for (const stop of pending) {
      if (!dependencies.get(stop.id).every(id => ready.has(id))) continue;
      ready.add(stop.id);
      placed.push(stop);
      pending.delete(stop);
    }
    if (pending.size === count) break;
  }
  for (const stop of pending) {
    const required = dependencies.get(stop.id).filter(id => !ready.has(id));
    const names = required.map(id => selected.find(row => row.id === id)?.name || id);
    unplaced.push({...stop,reason:stop.reason || 'Requires an earlier waypoint for ' + names.join(', ') + '.'});
  }
  const orderWarning = pending.size ? 'Some selected objectives depend on an unplaced or circular prerequisite. See the stops left out of the route.' : null;
  return {placed,unplaced,dependencies,orderWarning};
}

function orderStops(map,start,locations,end,dependencies) {
  // For a small checklist, minimize the sum of straight-line legs including the
  // final exit. These estimates have no knowledge of roads, doors or floor changes.
  if (!locations.length) return {visits:[],length:end ? distance(map,start,end) : 0};
  if (locations.length > 8) {
    const open = new Set(locations), visited = new Set(), visits = [];
    let last = start, length = 0;
    while (open.size) {
      let next, shortest = Infinity;
      for (const stop of open) {
        if (!dependencies.get(stop.id).every(id => visited.has(id))) continue;
        const leg = distance(map,last,stop);
        if (leg < shortest) { shortest = leg; next = stop; }
      }
      if (!next) break;
      open.delete(next);
      visited.add(next.id);
      visits.push(next);
      length += shortest;
      last = next;
    }
    return {visits,length:length + (end ? distance(map,last,end) : 0)};
  }
  const count = locations.length;
  const fullMask = (1 << count) - 1;
  const between = locations.map(a => locations.map(b => distance(map,a,b)));
  const bitsById = new Map(locations.map((stop,index) => [stop.id,1 << index]));
  const required = locations.map(stop => dependencies.get(stop.id).reduce((mask,id) => mask | bitsById.get(id),0));
  const costs = Array.from({length:fullMask+1}, () => Array(count).fill(Infinity));
  const previous = Array.from({length:fullMask+1}, () => Array(count).fill(-1));
  for (let stop = 0; stop < count; stop++) {
    if (!required[stop]) costs[1 << stop][stop] = distance(map,start,locations[stop]);
  }
  for (let mask = 1; mask < fullMask; mask++) {
    for (let last = 0; last < count; last++) {
      if (!Number.isFinite(costs[mask][last])) continue;
      for (let next = 0; next < count; next++) {
        if (mask & (1 << next) || (mask & required[next]) !== required[next]) continue;
        const extended = mask | (1 << next);
        const cost = costs[mask][last] + between[last][next];
        if (cost < costs[extended][next]) {
          costs[extended][next] = cost;
          previous[extended][next] = last;
        }
      }
    }
  }

  let last = -1, length = Infinity;
  for (let stop = 0; stop < count; stop++) {
    const cost = costs[fullMask][stop] + (end ? distance(map,locations[stop],end) : 0);
    if (cost < length) {
      length = cost;
      last = stop;
    }
  }
  const visits = [];
  let mask = fullMask;
  while (last >= 0) {
    visits.unshift(locations[last]);
    const prior = previous[mask][last];
    mask ^= 1 << last;
    last = prior;
  }
  return {visits,length};
}

function exitObjectivesFor(option,objectives,exitsById) {
  const matchingExitObjectives = [], deferredExitObjectives = [];
  for (const objective of objectives) {
    const matches = Boolean(option && objective.requiredExitIds.includes(option.exit.id));
    if (matches && option.status !== 'unverified') {
      matchingExitObjectives.push(objective);
      continue;
    }
    const names = [...new Set(objective.requiredExitIds.map(id => exitsById.get(id)?.name).filter(Boolean))];
    const reason = matches ? 'Confirm this exit on your in-raid PMC list.'
      : names.length ? 'Use ' + names.join(' or ') + ' to count this extraction.' : 'The required exit has no matching published location for this map.';
    deferredExitObjectives.push({...objective,reason:objective.reason || reason});
  }
  return {matchingExitObjectives,deferredExitObjectives};
}

export function raidRoute(map,{mode,spawnId,objectives=[],confirmedExitIds=[],unavailableExitIds=[],preferredExitId=null,seasonModifiers=null}={}) {
  const spawn = spawnPoints(map,mode).find(p => p.id === spawnId) || null;
  const unique = [...new Map(objectives.filter(o => o?.id && (!o.mapId || o.mapId === map?.id)).map(o => [o.id,o])).values()];
  const {placed,unplaced,dependencies,orderWarning} = orderableObjectives(unique.filter(o => !Array.isArray(o.requiredExitIds)));
  const ready = new Set(placed.map(stop => stop.id));
  const namedExits = unique.filter(o => Array.isArray(o.requiredExitIds)).map(stop => {
    const unresolved = (stop.afterIds || []).filter(id => !ready.has(id));
    const names = unresolved.map(id => unique.find(o => o.id === id)?.name || id);
    return names.length ? {...stop,requiredExitIds:[],reason:'Complete before extracting · ' + names.join(', ')} : stop;
  });
  const exitsById = new Map((map?.extracts || []).map(exit => [exit.id,exit]));
  const result = {spawn,primary:null,alternatives:[],stops:[],unplaced,orderWarning,kind:'waypoints',
    ...exitObjectivesFor(null,namedExits,exitsById)};
  if (!spawn) return result;
  const origin = {...spawn,type:'spawn'};
  const r = record(map,mode), confirmed = new Set(confirmedExitIds), unavailable = new Set(unavailableExitIds);
  const exits = (map.extracts || []).filter(e => !unavailable.has(e.id))
    .map(e => exitOption(map,e,spawn,r,confirmed,mode === 'seasonal' ? seasonModifiers : null)).filter(Boolean);
  for (const e of exits) {
    Object.assign(e,exitObjectivesFor(e,namedExits,exitsById));
    const located = finitePoint(e.exit);
    const path = orderStops(map,spawn,placed,located ? e.exit : null,dependencies);
    e.distance = located ? Math.round(path.length) : null;
    e.stops = [origin,...path.visits.map(p => ({...p,type:'objective'})),{...e.exit,type:'extract'}];
  }
  // Prefer known and simpler exits before minimizing the estimate. A player
  // can pin a particular eligible exit or mark it unavailable to plan the fallback.
  const rank = e => e.status === 'listed' ? (e.ordinary ? 0 : 2)
    : e.status === 'assigned' ? 1 : e.status === 'conditional' ? 3 : 4;
  exits.sort((a,b) => Number(b.exit.id === preferredExitId)-Number(a.exit.id === preferredExitId)
    || b.matchingExitObjectives.length-a.matchingExitObjectives.length
    || rank(a)-rank(b) || Number(b.ordinary)-Number(a.ordinary) || (a.distance ?? Infinity)-(b.distance ?? Infinity) || a.exit.name.localeCompare(b.exit.name));
  const first = exits[0];
  // An undocumented spawn assignment is a candidate for the player's raid
  // list. Do not silently substitute it when every documented exit is closed.
  result.primary = first && (first.status !== 'unverified' || first.exit.id === preferredExitId) ? first : null;
  if (result.primary) {
    result.matchingExitObjectives = result.primary.matchingExitObjectives;
    result.deferredExitObjectives = result.primary.deferredExitObjectives;
  }
  result.alternatives = result.primary ? exits.slice(1) : exits;
  for (const alternate of result.alternatives) {
    alternate.distanceFromPrimary = finitePoint(result.primary?.exit) && finitePoint(alternate.exit)
      ? Math.round(distance(map,result.primary.exit,alternate.exit)) : null;
  }
  result.stops = result.primary?.stops || [origin,...orderStops(map,spawn,placed,null,dependencies).visits.map(p=>({...p,type:'objective'}))];
  return result;
}
