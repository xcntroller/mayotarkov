import { activeSeasonModifiers } from './season-modifiers.js';
import { emptyMapRoute, mapRouteModel, routeExtractRows, routePanel, waypointOverlay } from './map-route-view.js';
import { bindKeyLootJournal } from './key-loot-journal-ui.js';
import { arrangeObjectiveStacks, arrangeSpawnGroups } from './map-stacks.js';
import { objectiveRequiresKey } from './map-intel.js';
import { bindMarkerDetails, markerDetails, objectiveConditions } from './map-marker-details.js';
import { objectiveGuide } from './map-objective-guide.js';
import { objectiveCounter } from './objective-counter.js';
import { storyStepAvailability } from './story-steps.js';
import { objectiveMapNames } from './objective-maps.js';
import { focusQuest, objectiveDone } from './quests.js';
import { MODES, questMapFile } from './modes.js';
import { statusNames } from './quest-labels.js';
import { currentQuest } from './event-catalog.js';
import { mapItems, objectiveKeys, questKeys, keyComparison, extractList, extractPins, extractName, validPoint, mapAnchor, markerOffset } from './map-reference.js';

const atlases = new Map();
const requests = new Map();
const boundViews = new WeakMap();
let currentEntry;
let viewMode;
const questScopes = new Map([['available','Available'], ['active','Active'], ['playable','Active + available'], ['tracked','Tracked'], ['all','All quests']]);
const view = {raid:null, mapId: '', scope: 'available', quest: '', floor: 'base', point: -1, faction:'pmc', extractId:'', extractsOpen:null, zoom: 1, dx: 0, dy: 0};
const panels = {filters:false, directory:false, route:false, guide:false, otherFloors:true};
let routeState = emptyMapRoute();
const keyView = {keyBudget:null,keySearch:'',keysOpen:false, allKeyMaps:false, keyOrder:'loot', keyRow:'', keyLimit:6};

class SeasonUnavailable extends Error {}

const atlasKey = (mode, seasonId) => mode === 'seasonal' ? `seasonal:${seasonId}` : mode;
export function cachedAtlas(mode, seasonId) {
  const atlas = atlases.get(atlasKey(mode, seasonId));
  if (mode === 'seasonal' && (!seasonId || atlas?.seasonId !== seasonId)) return undefined;
  return atlas;
}

export function loadMaps(mode = 'regular', seasonId) {
  const file = questMapFile(mode);
  if (mode === 'seasonal' && !seasonId) return Promise.reject(new SeasonUnavailable('Missing season identifier'));
  const cached = cachedAtlas(mode, seasonId);
  if (cached) return Promise.resolve(cached);
  const key = atlasKey(mode, seasonId);
  if (!requests.has(key)) {
    // The seasonal filename is stable across deployments. Revalidate it for each new season.
    const request = fetch(`/data/${file}`, mode === 'seasonal' ? {cache:'no-cache'} : undefined).then(async response => {
      if (!response.ok) throw new Error('Quest map data unavailable');
      const data = await response.json();
      // Older PvP snapshots predate the mode field.
      if ((data.mode ?? 'regular') !== mode || !Array.isArray(data.maps) || !data.maps.length) {
        throw new Error(`Invalid ${mode} quest atlas`);
      }
      if (mode === 'seasonal' && data.seasonId !== seasonId) throw new SeasonUnavailable('Season does not match the quest atlas');
      if (mode === 'seasonal') data.maps = data.maps.map(map => ({...map,seasonId:data.seasonId}));
      atlases.set(key, data);
      return data;
    }).finally(() => { requests.delete(key); });
    requests.set(key, request);
  }
  return requests.get(key);
}

function mapObjectiveIds(quest, state, chapterStatus) {
  if (quest?.kind !== 'story') return null;
  const steps = storyStepAvailability(quest,state || {},chapterStatus);
  return new Set([...steps].filter(([,step]) => step.available).map(([id]) => id));
}
const matchesQuest = (point, id, allowed) => point.questId === id && (!allowed || allowed.has(point.objectiveId));
const hasPosition = (map, id, allowed) => map.locations.some(p => matchesQuest(p,id,allowed) && validPoint(p));
const hasMapAssignment = (map, id, allowed) => map.unpositioned?.some(p => (p.kind === 'story-map' || p.kind === 'supplement-map' || p.kind === 'objective-map') && matchesQuest(p,id,allowed));
const mergedAtlases = new WeakMap();

// The community survey uses native game X/Z. Its floor indices do not identify our calibrated layers.
function projectStoryShape(map, shape) {
  const transform = map.worldToPercent;
  if (transform?.length !== 6 || !Array.isArray(shape.pts) || !shape.pts.length) return null;
  if (!shape.pts.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.z))) return null;
  const [a,b,c,d,e,f] = transform;
  const vertices = shape.pts.map(({x,z}) => ({x:a*x + b*z + c, y:d*x + e*z + f}));
  if (!vertices.every(validPoint)) return null;
  if (shape.kind === 'pin' && vertices.length === 1) return {...vertices[0], kind:'story-pin'};
  if (shape.kind !== 'area' || vertices.length < 3) return null;
  // The bounding-box center is used only to focus the camera; the visual is the published polygon.
  const xs = vertices.map(p => p.x), ys = vertices.map(p => p.y);
  return {x:(Math.min(...xs) + Math.max(...xs)) / 2, y:(Math.min(...ys) + Math.max(...ys)) / 2, kind:'story-area', vertices};
}
function mapsWithCatalog(atlas, quests) {
  if (!atlas || !quests) return atlas?.maps;
  const cached = mergedAtlases.get(atlas);
  if (cached?.quests === quests) return cached.maps;
  const assignments = new Map(), objectiveMaps = new Map();
  for (const q of quests) {
    for (const o of q.objectives || []) {
      if (o.type === 'section') continue;
      const names = objectiveMapNames(q,o);
      if (!names.length) continue;
      objectiveMaps.set(q.id + '/' + o.id,names);
      for (const name of names) {
        if (!assignments.has(name)) assignments.set(name,[]);
        assignments.get(name).push([q,o]);
      }
    }
  }
  const aliases = new Map(quests.filter(q => q.providerId).map(q => [q.providerId, q]));
  function identify(row) {
    const quest = aliases.get(row.questId);
    if (!quest) return row;
    const objective = quest.objectives.find(o => o.providerId === row.objectiveId);
    return {...row, questId:quest.id, objectiveId:objective?.id || row.objectiveId};
  }
  const maps = atlas.maps.map(plan => {
    const map = aliases.size ? {...plan, locations:plan.locations.map(identify), unpositioned:plan.unpositioned?.map(identify)} : plan;
    const key = row => row.questId + '/' + row.objectiveId;
    // The provider also attaches unplaced rows to the parent quest's map.
    // Prefer a more specific assignment when the objective supplies one.
    const existing = (map.unpositioned || []).flatMap(row => {
      const specific = objectiveMaps.get(key(row));
      if (row.kind !== 'quest-map' || !specific) return [row];
      return specific.includes(map.name) ? [{...row,kind:'objective-map'}] : [];
    });
    const places = [...map.locations];
    const missing = [...existing];
    const placed = new Set(places.map(key)), listed = new Set(existing.map(key));
    for (const [q,o] of assignments.get(map.name) || []) {
      const row = {questId:q.id, objectiveId:o.id};
      if (placed.has(key(row))) continue;
      const shapes = (o.points || []).filter(p => p.map === map.name).map(p => projectStoryShape(map,p)).filter(Boolean);
      for (const shape of shapes) places.push({...row, ...shape, floorIds:[], elevation:null});
      if (!shapes.length && !listed.has(key(row))) {
        const kind = q.kind === 'story' ? 'story-map' : q.supplement || q.kind === 'event' ? 'supplement-map' : 'objective-map';
        missing.push({...row,kind});
      }
    }
    return {...map, locations:places, unpositioned:missing};
  });
  mergedAtlases.set(atlas, {quests, maps});
  return maps;
}
const sweepIndexes = new WeakMap();

// Index only objective-specific atlas evidence. A row marked quest-map is a
// display fallback for the whole task and cannot establish where a step works.
export function sweepMapIndex(mode, seasonId) {
  const atlas = cachedAtlas(mode,seasonId);
  if (!atlas) return null;
  if (!sweepIndexes.has(atlas)) {
    const index = new Map();
    for (const map of atlas.maps) {
      const positions = (map.locations || []).filter(validPoint);
      const assignments = (map.unpositioned || []).filter(row => ['objective-map','story-map','supplement-map'].includes(row.kind));
      for (const row of [...positions,...assignments]) {
        const key = row.questId + '/' + row.objectiveId;
        if (!index.has(key)) index.set(key,new Set());
        index.get(key).add(map.name);
      }
    }
    sweepIndexes.set(atlas,index);
  }
  return sweepIndexes.get(atlas);
}
function mapEligible(availability, id) {
  if (!availability) return true;
  const record = availability.get(id);
  if (record?.status === 'blocked' && record.reasons?.some(reason => reason.storyPath)) return false;
  return (!record?.eventStatus || record.eventStatus === 'active')
    && Object.hasOwn(statusNames,record?.status) && record.status !== 'needs-confirmation';
}
function inQuestScope(id, availability, scope, tracked) {
  if (!mapEligible(availability,id)) return false;
  if (scope === 'tracked') return tracked.has(id);
  const status = availability?.get(id)?.status;
  if (scope === 'playable') return status === 'available' || status === 'active';
  return scope === 'all' || scope === status;
}
export function hasQuestMap(id, mode = 'regular', seasonId, quests, availability, state) {
  const quest = quests?.find(q => q.id === id);
  if (quest?.kind === 'event' && availability?.get(id)?.eventStatus !== 'active') return false;
  const allowed = mapObjectiveIds(quest,state,availability?.get(id));
  return mapEligible(availability,id) && Boolean(mapsWithCatalog(cachedAtlas(mode, seasonId), quests)?.some(map => hasPosition(map,id,allowed) || hasMapAssignment(map,id,allowed)));
}
const mapsFor = ctx => mapsWithCatalog(cachedAtlas(ctx.mode || 'regular', ctx.data.source?.season?.id), ctx.data.quests);
const categoryName = q => q.kind === 'story' ? 'Story chapter' : q.kind === 'event' ? ['Event task',q.eventName].filter(Boolean).join(' · ') : 'Side task';
function floors(map) {
  return map.floors?.length ? map.floors : [{id: 'base', name: 'Area overview', image: map.image}];
}
function activeFloor(map) {
  return floors(map).find(floor => floor.id === view.floor) || floors(map)[0];
}
function compatibleWithFloor(map, point, floorId) {
  return point.floorIds?.length ? point.floorIds.includes(floorId) : floorId === (map.baseFloor || 'base');
}
function resetCamera() { Object.assign(view, {zoom: 1, dx: 0, dy: 0}); }
function setMap(map,keepRoute = false) {
  if (!keepRoute) routeState = emptyMapRoute();
  Object.assign(view, {raid:null, mapId: map.id, quest: '', floor: map.baseFloor || 'base', point: -1, extractId:'', extractsOpen:null});
  Object.assign(keyView,{keyRow:'',keyLimit:6});
  resetCamera();
}
function destinationFloor(map, point) {
  const candidates = (point.floorIds || []).map(id => floors(map).find(f => f.id === id)).filter(Boolean);
  return candidates.find(f => f.image) || candidates[0];
}
function showFloor(map, point) {
  if (!compatibleWithFloor(map, point, view.floor)) view.floor = destinationFloor(map, point)?.id || map.baseFloor || 'base';
}
function setPoint(map, index) {
  const point = map.locations[index];
  if (!point) return;
  view.point = index;
  view.extractId = '';
  showFloor(map, point);
}
function selectQuest(map, questId, allowed, preserveFloor = false) {
  view.quest = questId;
  view.extractId = '';
  view.point = -1;
  if (!questId) return;
  const eligible = p => matchesQuest(p,questId,allowed) && validPoint(p) && (!view.raid || view.raid.has(raidKey(p.questId,p.objectiveId)));
  let index = map.locations.findIndex(p => eligible(p) && compatibleWithFloor(map,p,view.floor));
  if (index < 0 && !preserveFloor) index = map.locations.findIndex(eligible);
  if (index >= 0) setPoint(map, index);
}
const raidKey = (quest,objective) => quest + '/' + objective;
const raidTokens = raid => raid ? [...raid].map(([key,review]) => review ? '!' + key : key) : null;

function raidSelection(value) {
  if (!value || value.length > 32_000) return null;
  const keys = new Map(value.split(',').filter(token => /^!?[A-Za-z0-9._:-]{1,128}\/[A-Za-z0-9._:-]{1,128}$/.test(token))
    .map(token => token.startsWith('!') ? [token.slice(1),true] : [token,false]));
  return keys.size ? keys : null;
}

function chooseMap(ctx) {
  const maps = mapsFor(ctx);
  const mode = ctx.mode || 'regular';
  const scope = atlasKey(mode, ctx.data.source?.season?.id);
  const switching = viewMode && viewMode !== scope;
  if (!view.mapId || ctx.mapEntry !== currentEntry || switching) {
    currentEntry = ctx.mapEntry;
    viewMode = scope;
    const params = ctx.mapParams;
    const slug = params?.get('map');
    const requestedQuest = params?.get('quest');
    const status = ctx.availability?.get(requestedQuest)?.status;
    const hasTarget = requestedQuest && mapEligible(ctx.availability,requestedQuest)
      && ctx.data.quests.some(q => q.id === requestedQuest && currentQuest(q,ctx.data));
    const requestedScope = params?.get('scope');
    if (questScopes.has(requestedScope)) view.scope = requestedScope;
    else if (hasTarget) view.scope = status === 'available' || status === 'active' ? status : 'all';
    else view.scope = 'available';
    const quest = hasTarget && inQuestScope(requestedQuest,ctx.availability,view.scope,new Set(ctx.state.trackedQuests)) ? requestedQuest : '';
    const starterMap = maps.find(m => m.slug === 'ground-zero') || maps[0];
    const requested = maps.find(m => m.slug === slug || m.id === slug || m.name === slug);
    const ordered = [starterMap, ...maps.filter(m => m !== starterMap)];
    const allowed = mapObjectiveIds(quest && ctx.data.quests.find(q => q.id === quest),ctx.state,ctx.availability?.get(quest));
    const questMap = quest && (ordered.find(m => hasPosition(m,quest,allowed)) || ordered.find(m => hasMapAssignment(m,quest,allowed)));
    const previous = switching && maps.find(m => m.id === view.mapId);
    const map = requested || questMap || previous || starterMap;
    const spawnId = params?.get('spawn') || '';
    const incomingRaid = requested ? params?.get('raid') || null : null;
    const keepRoute = !switching && view.mapId === map.id && routeState.spawnId === spawnId
      && incomingRaid === (raidTokens(view.raid)?.join(',') || null);
    setMap(map,keepRoute);
    view.raid = raidSelection(incomingRaid);
    if (view.raid) view.scope = 'playable';
    routeState.spawnId = spawnId;
    panels.route = Boolean(spawnId);
    const faction = params?.get('faction');
    view.faction = ['all','scav'].includes(faction) ? faction : 'pmc';
    panels.filters = false;
    panels.directory = params?.get('layer') === 'extracts';
    if (panels.directory) view.extractsOpen = true;
    const requestedFloor = floors(map).find(floor => floor.id === params?.get('floor'));
    if (requestedFloor) view.floor = requestedFloor.id;
    selectQuest(map,quest || '',allowed,Boolean(requestedFloor));
  }
  return maps.find(m => m.id === view.mapId);
}
function syncUrl(ctx, map, push = false) {
  ctx.setMapParams?.({map: map.slug, quest: view.quest, scope: view.scope, floor: view.floor === (map.baseFloor || 'base') && !view.quest ? '' : view.floor,
    faction:view.faction,raid:raidTokens(view.raid),...(routeState.spawnId ? {spawn:routeState.spawnId} : {})},{push});
}

function mapRecords(ctx) {
  const map = chooseMap(ctx);
  const items = mapItems(ctx.data.items);
  const extracts = routeExtractRows(map,view.faction,routeState,ctx.mode || 'regular',activeSeasonModifiers(ctx));
  const extract = extracts.find(row => row.id === view.extractId);
  if (!extract) view.extractId = '';
  const extractMarkers = new Map();
  extracts.forEach((row,index) => {
    if (!validPoint(row) || !compatibleWithFloor(map,row,view.floor)) return;
    const anchor = mapAnchor(row);
    if (!extractMarkers.has(anchor)) extractMarkers.set(anchor,[]);
    extractMarkers.get(anchor).push(index);
  });
  const availability = ctx.availability;
  const tracked = new Set(ctx.state.trackedQuests);
  const quests = new Map(ctx.data.quests.filter(q => currentQuest(q,ctx.data) && inQuestScope(q.id,availability,view.scope,tracked)).map(q => [q.id, q]));
  const questGroups = new Map();
  const eligibleStory = new Map([...quests.values()].filter(q => q.kind === 'story')
    .map(q => [q.id,storyStepAvailability(q,ctx.state,availability?.get(q.id))]));
  function record(row, index) {
    const quest = quests.get(row.questId);
    const objective = quest?.objectives?.find(o => o.id === row.objectiveId);
    const story = eligibleStory.get(row.questId);
    if (!objective || objective.type === 'section' || story && !story.get(objective.id)?.available) return;
    if (view.raid && (!view.raid.has(raidKey(quest.id,objective.id)) || objectiveDone(ctx.state,quest.id,objective,quest.kind))) return;
    if (!questGroups.has(quest.id)) questGroups.set(quest.id, {quest, byObjective: new Map()});
    const group = questGroups.get(quest.id).byObjective;
    if (!group.has(objective.id)) group.set(objective.id, {objective, points: [], requiredOnPath:story?.get(objective.id)?.requiredOnPath});
    if (index >= 0 && validPoint(row)) group.get(objective.id).points.push(index);
  }
  map.locations.forEach(record);
  (map.unpositioned || []).forEach(row => record(row, -1));
  for (const key of view.raid?.keys() || []) {
    const [questId,objectiveId] = key.split('/');
    if (questGroups.get(questId)?.byObjective.has(objectiveId)) continue;
    const quest = quests.get(questId);
    const objective = quest?.objectives?.find(row => row.id === objectiveId);
    if (objective && (objective.raid?.anyMap || objectiveMapNames(quest,objective).includes(map.name))) record({questId,objectiveId},-1);
  }
  const groups = [...questGroups.values()].sort((a, b) =>
    Number(tracked.has(b.quest.id)) - Number(tracked.has(a.quest.id)) || a.quest.name.localeCompare(b.quest.name));
  if (view.quest && !questGroups.has(view.quest)) {
    view.quest = ''; view.point = -1;
    resetCamera();
  }
  const visible = groups.filter(g => !view.quest || g.quest.id === view.quest);
  const markers = new Map();
  const currentAnchors = new Set();
  const otherFloors = new Map();
  const keyedPoints = new Set();
  let offFloorCount = 0;
  for (const {quest,byObjective} of visible) {
    for (const entry of byObjective.values()) {
      const {objective,points} = entry;
      entry.requiresKey = objectiveRequiresKey(items,quest,objective,map);
      if (entry.requiresKey) for (const index of points) keyedPoints.add(index);
      for (const idx of points) {
        const p = map.locations[idx];
        const anchor = mapAnchor(p);
        if (!compatibleWithFloor(map, p, view.floor)) {
          const floor = destinationFloor(map,p);
          if (!floor) continue;
          if (!otherFloors.has(anchor)) otherFloors.set(anchor,new Map());
          const destinations = otherFloors.get(anchor);
          if (!destinations.has(floor.id)) destinations.set(floor.id,{floor, indices:[]});
          destinations.get(floor.id).indices.push(idx);
          offFloorCount++;
          continue;
        }
        const key = p.vertices ? `area-${idx}` : anchor;
        currentAnchors.add(anchor);
        if (!markers.has(key)) markers.set(key, []);
        markers.get(key).push(idx);
      }
    }
  }
  const clustered = [...markers.values()];
  if (!clustered.some(cluster => cluster.includes(view.point))) view.point = -1;
  const extractOffsets = new Map();
  for (const [anchor,indices] of extractMarkers) {
    if (currentAnchors.has(anchor)) {
      const ghosts = otherFloors.get(anchor)?.size || 0;
      extractOffsets.set(anchor,markerOffset(extracts[indices[0]],ghosts,ghosts + 1));
    }
  }
  const floorHints = [];
  for (const [anchor, destinations] of otherFloors) {
    let slot = 0;
    for (const group of destinations.values()) {
      floorHints.push({...group, offset:currentAnchors.has(anchor) || extractMarkers.has(anchor) || destinations.size > 1,
        slot:slot++, slots:destinations.size + Number(extractOffsets.has(anchor))});
    }
  }
  return {map, quests, items, groups, visible, raidSelection:view.raid, clustered, keyedPoints, floorHints, offFloorCount, extracts, extract, extractMarkers, extractOffsets};
}

function option(ctx, value, label, active) {
  return `<option value="${ctx.esc(value)}"${value === active ? ' selected' : ''}>${ctx.esc(label)}</option>`;
}
function toolbar(ctx, model) {
  const maps = [...mapsFor(ctx)].sort((a,b) => a.name.localeCompare(b.name));
  const locations = maps.map(m => option(ctx, m.id, m.name, view.mapId)).join('');
  const levels = floors(model.map);
  const floorOptions = levels.map(f => option(ctx, f.id, f.image ? f.name : `${f.name} (reference only)`, view.floor)).join('');
  const quests = ['story','side','event'].map(kind => {
    const rows = model.groups.filter(({quest}) => (quest.kind || 'side') === kind);
    if (!rows.length) return '';
    return `<optgroup label="${kind === 'story' ? 'Story chapters' : kind === 'event' ? 'Event tasks' : 'Side tasks'}">${rows.map(({quest}) => option(ctx, quest.id, quest.name, view.quest)).join('')}</optgroup>`;
  }).join('');
  return `<div class="qm-toolbar">
    <label class="qm-select"><span>Location</span><select data-qm-select="map">${locations}</select>${ctx.icon('chevron-down', 15)}</label>
    <label class="qm-select"><span>Floor</span><select data-qm-select="floor"${levels.length < 2 ? ' disabled' : ''}>${floorOptions}</select>${ctx.icon('chevron-down', 15)}</label>
    <div class="qm-tool-buttons">
      <button type="button" class="qm-tool" data-qm-panel="filters" aria-expanded="${panels.filters}" aria-controls="qm-filters">${ctx.icon('sliders-horizontal',16)} Filters <small>${ctx.esc(questScopes.get(view.scope))}</small></button>
      <button type="button" class="qm-tool" data-qm-panel="route" aria-expanded="${panels.route}" aria-controls="qm-route">${ctx.icon('route',16)} Raid route</button>
      <button type="button" class="qm-tool" data-qm-panel="directory" aria-expanded="${panels.directory}" aria-controls="qm-directory">${ctx.icon('clipboard-list',16)} Objectives &amp; exits</button>
    </div></div>
    ${view.raid ? `<div class="qm-raid-selection"><span>Sweep selection · ${model.groups.reduce((n,group) => n + group.byObjective.size,0)} objectives</span>
      <button type="button" class="btn" data-qm-clear-raid>Show all playable objectives</button></div>` : ''}
    <div id="qm-filters" class="qm-filter-panel"${panels.filters ? '' : ' hidden'}>
    <label class="qm-select qm-quest-select"><span>Quest</span><select data-qm-select="quest">${option(ctx, '', 'All matching quests', view.quest)}${quests}</select>${ctx.icon('chevron-down', 15)}</label>
    <label class="qm-select"><span>Extracts for</span><select data-qm-select="faction">${[['all','All operators'],['pmc','PMC'],['scav','Scav']].map(([value,label]) => option(ctx,value,label,view.faction)).join('')}</select>${ctx.icon('chevron-down',15)}</label>
    ${levels.length > 1 ? `<label class="qm-floor-hints"><input type="checkbox" data-qm-floor-hints ${panels.otherFloors ? 'checked' : ''}> Other-floor markers</label>` : ''}
    <div class="qm-segment qm-scopes" role="group" aria-label="Quest filter">${[...questScopes].map(([value,label]) => `<button type="button" data-qm-scope="${value}" aria-pressed="${view.scope === value}">${label}</button>`).join('')}</div>
  </div>`;
}
function portrait(ctx, quest) {
  if (quest.kind === 'story') return `<span class="qm-portrait qm-story-icon" aria-hidden="true">${ctx.icon('book-open',21)}</span>`;
  const name = quest.trader || 'Trader';
  return `<span class="qm-portrait" aria-hidden="true"><span>${ctx.esc(name.slice(0,1))}</span>${quest.traderImage ? `<img loading="lazy" src="${ctx.esc(quest.traderImage)}" alt="">` : ''}</span>`;
}
function markerAccess(ctx,model,indices) {
  const count = indices.filter(index => model.keyedPoints.has(index)).length;
  if (!count) return {style:'',label:'',badge:''};
  return {style:' qm-keyed-pin',label:count === indices.length ? ' · Keyed access' : ' · Some objectives require a key',
    badge:`<span class="qm-lock-chip" aria-hidden="true">${ctx.icon('lock-keyhole',10)}</span>`};
}
function otherFloorPin(ctx, model, hint) {
  const {indices, floor, offset, slot, slots} = hint;
  const point = model.map.locations[indices[0]];
  const style = `left:${point.x}%;top:${point.y}%${offset ? markerOffset(point,slot,slots) : ''}`;
  const descriptions = new Set(indices.map(index => {
    const location = model.map.locations[index];
    const quest = model.quests.get(location.questId);
    const objective = quest.objectives.find(o => o.id === location.objectiveId);
    return quest.name + ' · ' + objective.description;
  }));
  const access = markerAccess(ctx,model,indices);
  const label = ctx.esc('Show on ' + floor.name + ' · ' + [...descriptions].join(' / ') + access.label);
  const count = indices.length > 1 ? `<small>${indices.length}</small>` : '';
  return `<button type="button" class="qm-pin qm-other-floor-pin${access.style}${offset ? ' is-coincident' : ''}" style="${style}" data-qm-other-floor="${indices[0]}" data-qm-members="${indices.join(' ')}" aria-label="${label}"><i aria-hidden="true">${ctx.icon('layers',12)}${count}</i>${access.badge}</button>`;
}
function canvas(ctx, model, route) {
  const {map, quests} = model;
  const {clustered} = model;
  const floor = activeFloor(map);
  const storySource = ctx.data.storySource?.mapSource;
  const labels = (map.labels || []).filter(p => validPoint(p) && compatibleWithFloor(map, p, floor.id)).map(p => `<span class="qm-landmark" style="left:${p.x}%;top:${p.y}%">${ctx.esc(p.name)}</span>`).join('');
  const areas = clustered.map(([idx]) => {
    const area = map.locations[idx];
    if (!area.vertices) return '';
    const points = area.vertices.map(p => `${p.x},${p.y}`).join(' ');
    const quest = quests.get(area.questId);
    const objective = quest.objectives.find(o => o.id === area.objectiveId);
    const access = markerAccess(ctx,model,[idx]);
    const name = ctx.esc(`Search area · ${quest.name} · ${objective.description}${access.label}`);
    const done = objectiveDone(ctx.state, quest.id, objective, quest.kind);
    return `<polygon points="${points}" class="${access.style} ${idx === view.point ? 'is-selected' : ''} ${done ? 'is-done' : ''}" data-qm-area="${idx}" tabindex="0" role="button" aria-label="${name}" aria-pressed="${idx === view.point}"></polygon>`;
  }).join('');
  const markers = clustered.map(cluster => {
    const active = cluster.includes(view.point);
    const p = map.locations[cluster[0]];
    if (p.vertices) return '';
    const quest = quests.get(p.questId);
    const access = markerAccess(ctx,model,cluster);
    const name = `${quest.name} · ${quest.objectives.find(o => o.id === p.objectiveId).description}${access.label}`;
    const done = cluster.every(idx => {
      const marker = map.locations[idx];
      const objective = quests.get(marker.questId).objectives.find(o => o.id === marker.objectiveId);
      return objectiveDone(ctx.state, marker.questId, objective, quests.get(marker.questId).kind);
    });
    const members = cluster.length > 1 ? ` data-qm-members="${cluster.join(' ')}"` : '';
    return `<button type="button" class="qm-pin${access.style}${active ? ' is-selected' : ''}${done ? ' is-done' : ''}" style="left:${p.x}%;top:${p.y}%" data-qm-pin="${cluster[0]}"${members} aria-pressed="${active}" aria-label="${ctx.esc(name)}"><i aria-hidden="true" class="${cluster.length > 1 ? 'qm-cluster' : ''}">${done ? '✓' : cluster.length > 1 ? cluster.length : ''}</i>${access.badge}</button>`;
  }).join('');
  const hints = (panels.otherFloors ? model.floorHints : []).map(hint => otherFloorPin(ctx,model,hint)).join('');
  let exitModel = model;
  if (route?.spawn && !routeState.picking && view.faction !== 'scav') {
    const routeIds = new Set([route.result?.primary?.exit.id,view.extractId]);
    if (routeState.alternatives) for (const alternative of route.result?.alternatives || []) routeIds.add(alternative.exit.id);
    const filtered = new Map();
    for (const [anchor,indices] of model.extractMarkers) {
      const visible = indices.filter(i => routeIds.has(model.extracts[i].id));
      if (visible.length) filtered.set(anchor,visible);
    }
    exitModel = {...model,extractMarkers:filtered};
  }
  const showContext = floor.id !== map.baseFloor && floor.image?.endsWith('.svg');
  const credit = map.authorUrl && /^https:\/\//.test(map.authorUrl) ? `<a target="_blank" rel="noopener noreferrer" href="${ctx.esc(map.authorUrl)}">${ctx.esc(map.author || 'Map designer')}</a>` : ctx.esc(map.author || 'Tarkov.dev map contributors');
  const license = map.licenseUrl?.startsWith('https://') ? ` · <a target="_blank" rel="noopener noreferrer" href="${ctx.esc(map.licenseUrl)}">${ctx.esc(map.license)}</a>` : '';
  return `<div class="qm-canvas-wrap"><div class="qm-stage">
    <div class="qm-canvas${routeState.picking ? ' is-picking-spawn' : ''}" tabindex="0" role="region" aria-label="${ctx.esc(map.name)} quest map, ${ctx.esc(floor.name)}" aria-describedby="qm-map-help">
      <div class="qm-sheet"><img alt="${ctx.esc(map.name)} · ${ctx.esc(floor.image ? floor.name : floors(map).find(f => f.id === map.baseFloor)?.name || 'overview')} plan" draggable="false" src="${ctx.esc(floor.image || map.image)}">${showContext ? `<img class="qm-context" alt="" aria-hidden="true" draggable="false" src="${ctx.esc(map.image)}">` : ''}${areas ? `<svg class="qm-areas" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Story objective search areas">${areas}</svg>` : ''}${labels}${hints}${markers}${extractPins(ctx,exitModel,view)}${route && (routeState.picking || view.faction !== 'scav') ? waypointOverlay(ctx,map,route,routeState,view.floor) : ''}</div>
      <div class="qm-controls" role="group" aria-label="Map controls"><button type="button" data-qm-camera="in" aria-label="Zoom in" title="Zoom in">${ctx.icon('plus',17)}</button><button type="button" data-qm-camera="out" aria-label="Zoom out" title="Zoom out"><b aria-hidden="true">−</b></button><button type="button" data-qm-camera="reset" aria-label="Reset map view" title="Reset map view">${ctx.icon('rotate-ccw',16)}</button></div>
      ${routeState.picking ? '<button type="button" class="qm-pick-hint" data-qm-spawn-cancel>Choose your spawn · Cancel</button>' : ''}<span class="qm-zoom" aria-label="Map zoom">${Math.round(view.zoom * 100)}%</span>
    </div><section class="qm-marker-preview" id="qm-marker-preview" aria-label="Marker details" hidden>
      <button type="button" class="qm-preview-close" aria-label="Close marker details">${ctx.icon('x',15)}</button>
      <div id="qm-marker-copy" class="qm-marker-copy" tabindex="-1"></div><button type="button" class="qm-reader-action" data-qm-info>Open in directory ${ctx.icon('arrow-right',13)}</button></section>${routeState.picking ? '<section class="qm-spawn-options" data-qm-spawn-options aria-label="Nearby spawns" hidden></section>' : ''}</div>
    ${!floor.image ? `<p class="qm-reference-plan">${ctx.esc(floor.name)} positions appear on the ${ctx.esc(floors(map).find(f => f.id === map.baseFloor)?.name || 'overview')} plan. Separate artwork is unavailable for this floor.</p>` : ''}
    <div class="qm-map-foot"><details class="qm-map-guide" ${panels.guide ? 'open' : ''}><summary>${ctx.icon('map',14)} Legend &amp; controls ${ctx.icon('chevron-down',13)}</summary><div class="qm-legend" aria-label="Map legend"><span><i></i>Objective</span><span><i class="qm-done-symbol"></i>Completed</span><span><i class="qm-legend-ref qm-extracts-pin">${ctx.icon('arrow-up-right',11)}</i>Extract</span>${model.keyedPoints.size ? '<span><i class="qm-keyed-symbol">' + ctx.icon('lock-keyhole',11) + '</i>Keyed objective</span>' : ''}${hints ? '<span><i class="qm-other-floor-symbol"></i>Other floor</span>' : ''}${areas ? '<span><i class="qm-area-symbol"></i>Search area</span>' : ''}</div>
    <p id="qm-map-help" class="qm-help">Hover or focus a marker to preview it. Click, tap or press Enter to pin details. Select a numbered group to choose a location, or zoom in to separate nearby markers. Press ↓ on a marker to read its details and Esc to close. Drag or use arrow keys to pan. Scroll or use + and − to zoom.</p></details><small>Map by ${credit}${license}${storySource?.startsWith('https://') && model.visible.some(({quest}) => quest.kind === 'story') ? ` · <a href="${ctx.esc(storySource)}" target="_blank" rel="noopener noreferrer">Story locations</a>` : ''}</small></div>
  </div>`;
}

function floorLabel(map, point) {
  const names = floors(map).filter(f => point.floorIds?.includes(f.id)).map(f => f.name);
  if (names.length) return names.join(' / ');
  return floors(map).length > 1 ? 'Floor unverified' : 'Area overview';
}
function selection(ctx, model) {
  const indices = model.clustered.find(cluster => cluster.includes(view.point));
  if (!indices) return '';
  const picked = model.map.locations[view.point];
  const quest = model.quests.get(picked.questId);
  const obj = quest.objectives.find(o => o.id === picked.objectiveId);
  const done = objectiveDone(ctx.state, quest.id, obj, quest.kind);
  return `<section class="qm-picked" data-qm-picked-quest="${ctx.esc(quest.id)}" aria-live="polite" tabindex="-1"><div class="qm-place-title">${ctx.icon('map-pin',15)} ${picked.vertices ? 'Selected search area' : 'Selected location'}</div>
    <div class="qm-picked-heading">${portrait(ctx, quest)}<div><small>${ctx.esc(categoryName(quest))}${quest.trader ? ` · ${ctx.esc(quest.trader)}` : ''}</small><h3>${ctx.esc(quest.name)}</h3></div></div>
    <p>${ctx.esc(obj.description)}</p><div class="qm-position-meta">${objectiveCounter(ctx, quest, obj)}<span>${ctx.icon('layers',13)}${ctx.esc(floorLabel(model.map, picked))}</span>${Number.isFinite(picked.elevation) ? `<span>Elevation ${Math.round(picked.elevation)} m</span>` : ''}${done ? `<span class="qm-done">${ctx.icon('circle-check',13)}Completed</span>` : ''}</div>
    ${quest.kind === 'story' && floors(model.map).length > 1 ? `<small>Shown on the ${ctx.esc(activeFloor(model.map).name)} plan.</small>` : ''}
    ${objectiveConditions(ctx,model,quest,obj)}${objectiveKeys(ctx,model.items,quest,obj,model.map)}${questKeys(ctx,model.items,quest,model.map,model.groups.find(g => g.quest.id === quest.id).byObjective.values())}
    ${objectiveGuide(ctx,model.map,quest,obj,picked)}
    <button type="button" class="btn qm-open-quest" data-qm-open="${ctx.esc(quest.id)}">${ctx.icon('clipboard-list',15)} Open quest</button>
    ${indices.length > 1 ? `<button type="button" class="qm-next-point" data-qm-cycle>Next objective here (${indices.indexOf(view.point) + 1}/${indices.length})</button>` : ''}</section>`;
}
function objectiveEntry(ctx, model, quest, {objective, points, requiredOnPath}) {
  const done = objectiveDone(ctx.state, quest.id, objective, quest.kind);
  const selected = points.includes(view.point);
  const description = objective.description || 'Objective';
  const counter = objectiveCounter(ctx, quest, objective);
  const count = Number(objective.count);
  const quantity = !counter && count > 1 && !new RegExp(`\\b${count}\\b`).test(description) ? ` ×${count}` : '';
  const locations = points.map((idx, i) => {
    const mark = model.map.locations[idx];
    const floor = (mark.vertices ? 'Search area · ' : '') + floorLabel(model.map, mark);
    const label = points.length > 1 ? `${i + 1} · ${floor}` : floor;
    return `<button type="button" data-qm-jump="${idx}" aria-label="${ctx.esc(`Show ${description}, location ${i+1}, ${floor}`)}" aria-pressed="${idx === view.point}">${ctx.icon('map-pin',12)}${ctx.esc(label)}</button>`;
  }).join('');
  return `<li class="qm-objective-row${selected ? ' is-selected' : ''}${done ? ' is-done' : ''}" data-qm-objective="${ctx.esc(objective.id)}">
    <div class="qm-objective"><span class="qm-objective-mark" role="img" aria-label="${done ? 'Completed' : 'Incomplete'}">${ctx.icon(done ? 'circle-check' : points.length ? 'target' : 'circle-help',15)}</span><strong>${ctx.esc(description + quantity)}</strong></div>
    ${done || objective.optional || counter ? `<span class="qm-objective-state">${[counter, done && 'Completed', requiredOnPath ? 'Required on the selected path' : objective.optional && 'Optional'].filter(Boolean).join(' · ')}</span>` : ''}
    ${view.raid?.get(raidKey(quest.id,objective.id)) ? '<small class="qm-objective-state">Verify conditions in game</small>' : ''}
    ${objectiveKeys(ctx,model.items,quest,objective,model.map)}
    ${locations ? `<div class="qm-locations">${locations}</div>` : ''}</li>`;
}
function objectiveGroup(ctx, model, group, index) {
  const {quest, byObjective} = group;
  const entries = [...byObjective.values()];
  const selected = model.map.locations[view.point]?.questId === quest.id;
  const placed = entries.filter(row => row.points.length);
  const unplaced = entries.filter(row => !row.points.length);
  const doneCount = entries.filter(row => objectiveDone(ctx.state, quest.id, row.objective, quest.kind)).length;
  const tracked = ctx.state.trackedQuests.includes(quest.id);
  const questStatus = ctx.availability?.get(quest.id)?.status;
  const completed = questStatus === 'completed' || ctx.state.completedQuests.includes(quest.id);
  const status = [view.scope !== questStatus && (statusNames[questStatus] || (completed && 'Completed')), tracked && 'Tracked'].filter(Boolean).join(' · ');
  return `<details class="qm-quest${selected ? ' is-selected' : ''}" data-qm-quest="${ctx.esc(quest.id)}" data-quest-kind="${ctx.esc(quest.kind || 'side')}" ${selected || (!index && view.point < 0) ? 'open' : ''}>
    <summary>${portrait(ctx, quest)}<span class="qm-quest-title"><strong>${ctx.esc(quest.name)}</strong><small><span class="qm-quest-kind">${ctx.esc(categoryName(quest))}</span>${quest.trader ? ` · ${ctx.esc(quest.trader)}` : ''}${status ? ` <span class="qm-tracking ${completed ? 'qm-done' : ''}">· ${status}</span>` : ''}</small></span><span class="qm-tally" aria-label="${doneCount} of ${entries.length} objectives on this map completed" title="Objectives completed on this map">${doneCount}/${entries.length}</span>${ctx.icon('chevron-down',14)}</summary>
    <div class="qm-quest-content">${questKeys(ctx,model.items,quest,model.map,entries)}${placed.length ? `<ul>${placed.map(row => objectiveEntry(ctx,model,quest,row)).join('')}</ul>` : ''}
    ${unplaced.length ? `<div class="qm-unplaced"><h4>${ctx.icon('circle-help',12)} No published position</h4><ul>${unplaced.map(row => objectiveEntry(ctx,model,quest,row)).join('')}</ul></div>` : ''}
    <button type="button" class="qm-quest-link" data-qm-open="${ctx.esc(quest.id)}">${ctx.icon('clipboard-list',14)} Open in quest tracker</button></div>
  </details>`;
}
function questList(ctx, model) {
  const {visible, offFloorCount} = model;
  const offFloorNote = offFloorCount ? `<p class="qm-off-floor">${offFloorCount} ${offFloorCount === 1 ? 'position is' : 'positions are'} on other floors. ${panels.otherFloors ? 'Select a hollow marker to switch floors.' : 'Other-floor markers are hidden in Filters.'}</p>` : '';
  const empty = view.scope === 'all' ? '<p>No quests with published map assignments match this map.</p>'
    : `<p>No ${view.scope === 'playable' ? 'active or available' : view.scope} quests have objectives assigned to this map.</p><button class="btn" data-qm-scope="all">Browse all quests</button>`;
  return `<header><div>${ctx.icon('list-checks',17)}<h2>Quest objectives</h2></div><span>${visible.length} ${visible.length === 1 ? 'quest' : 'quests'}</span></header>
    ${offFloorNote}<div class="qm-objectives">${visible.length ? visible.map((g,i) => objectiveGroup(ctx,model,g,i)).join('') : `<div class="qm-empty">${empty}</div>`}</div>`;
}
function viewer(ctx) {
  const model = mapRecords(ctx);
  const {map} = model;
  const route = panels.route || routeState.spawnId || routeState.picking ? mapRouteModel(ctx,model,routeState) : null;
  if (route && !route.spawn) routeState.spawnId = '';
  return `${toolbar(ctx, model)}<div class="qm-layout">${canvas(ctx, model, route)}<aside class="qm-inspector" id="qm-directory" aria-label="Objectives and extracts"${panels.directory ? '' : ' hidden'}>
    <div class="qm-directory-head"><strong>Map directory</strong><button type="button" data-qm-close-directory aria-label="Close directory and return to map">${ctx.icon('x',15)}</button></div>
    ${selection(ctx,model)}${extractList(ctx,model,view,floorLabel)}${questList(ctx,model)}
  </aside>${route ? routePanel(ctx,model,route,routeState,panels.route,floorLabel,view.faction) : '<aside id="qm-route" hidden></aside>'}</div>${keyComparison(ctx,model,mapsFor(ctx),keyView)}`;
}
export function renderMaps(ctx) {
  return `<div class="qm-page"><h2 class="q-sr">Quest map</h2><section class="panel qm-atlas" data-qm-atlas>${mapsFor(ctx) ? viewer(ctx) : '<div class="qm-loading" role="status">Loading quest maps…</div>'}</section></div>`;
}

// Keep nearby exits individually reachable at the current zoom. Their leaders point to the source coordinates.
function arrangeReferencePins(canvas, width, height) {
  if (!width || !height) return [];
  const frame = canvas.getBoundingClientRect();
  const marginX = Math.max(0,(frame.width-width)/2), marginY = Math.max(0,(frame.height-height)/2);
  const rem = parseFloat(canvas.ownerDocument.defaultView.getComputedStyle(canvas.ownerDocument.documentElement).fontSize) || 16;
  const position = node => ({
    x:parseFloat(node.style.left) * width / 100, y:parseFloat(node.style.top) * height / 100,
    dx:(parseFloat(node.style.getPropertyValue('--qm-other-x')) || 0) * rem,
    dy:(parseFloat(node.style.getPropertyValue('--qm-other-y')) || 0) * rem,
  });
  const objectives = [...canvas.querySelectorAll('.qm-pin:not([hidden])')].map(node => {
    const {x,y,dx,dy} = position(node);
    return {x:x+dx,y:y+dy};
  });
  const exits = [];
  for (const pin of canvas.querySelectorAll('.qm-ref-pin')) {
    const base = position(pin);
    function candidate(dx,dy) {
      const x = base.x + dx, y = base.y + dy;
      const overlaps = (p,radius) => Math.abs(x-p.x) < radius && Math.abs(y-p.y) < radius;
      // Preserve a separate target for every exit first, then avoid covering quest buttons.
      const size = 1.55 * rem;
      const questOverlap = objectives.reduce((area,p) => area +
        Math.max(0,size-Math.abs(x-p.x)) * Math.max(0,size-Math.abs(y-p.y)) / (size * size),0);
      const collision = 100 * exits.filter(p => overlaps(p,size)).length + questOverlap;
      return {x,y,dx,dy,collision};
    }
    let best = candidate(base.dx,base.dy);
    const inward = Math.atan2(height / 2 - base.y,width / 2 - base.x);
    if (best.collision) {
      for (const radius of [1.85 * rem,3.2 * rem,4.4 * rem]) {
        for (let i=0; i<12 && best.collision; i++) {
          const angle = inward + i * Math.PI / 6;
          const point = candidate(radius * Math.cos(angle),radius * Math.sin(angle));
          if (point.x < rem-marginX || point.x > width+marginX-rem || point.y < rem-marginY || point.y > height+marginY-rem) continue;
          if (point.collision < best.collision) best = point;
        }
      }
    }
    const moved = best.dx !== base.dx || best.dy !== base.dy;
    pin.classList.toggle('is-offset',moved);
    if (moved) {
      pin.style.setProperty('--qm-layout-x',best.dx + 'px');
      pin.style.setProperty('--qm-layout-y',best.dy + 'px');
      pin.style.setProperty('--qm-layout-angle',Math.atan2(best.dy,best.dx) * 180 / Math.PI + 180 + 'deg');
    } else {
      for (const key of ['--qm-layout-x','--qm-layout-y','--qm-layout-angle']) pin.style.removeProperty(key);
    }
    exits.push(best);
  }
  return exits;
}

function adjustCamera(surface, map, action = '', point = null, wheel = null) {
  const canvas = surface.querySelector('.qm-canvas');
  if (!canvas) return;
  const oldZoom = view.zoom;
  if (action === 'reset') resetCamera();
  if (action === 'in') view.zoom = Math.min(6, view.zoom * 1.4);
  if (action === 'out') view.zoom = Math.max(1, view.zoom / 1.4);
  if (point) view.zoom = Math.max(2, view.zoom);
  if (wheel) view.zoom = Math.max(1, Math.min(6, oldZoom * Math.exp(-wheel.delta / 420)));
  const {width, height, left, top} = canvas.getBoundingClientRect();
  const scale = view.zoom / oldZoom;
  // Translate by the zoom ratio around the cursor, measured from the canvas center.
  const anchorX = wheel ? wheel.x - left - width / 2 : 0;
  const anchorY = wheel ? wheel.y - top - height / 2 : 0;
  view.dx = anchorX + (view.dx - anchorX) * scale;
  view.dy = anchorY + (view.dy - anchorY) * scale;
  const ratio = map.width / map.height;
  const worldWidth = Math.min(width, height * ratio) * view.zoom;
  const worldHeight = worldWidth / ratio;
  if (point) {
    view.dx = (0.5 - point.x / 100) * worldWidth;
    view.dy = (0.5 - point.y / 100) * worldHeight;
  }
  const limit = (delta, edge) => Math.sign(delta) * Math.min(Math.abs(delta), Math.max(0, edge / 2));
  // The zoomed image always covers its original footprint, even on letterboxed maps.
  view.dx = limit(view.dx, worldWidth - worldWidth / view.zoom);
  view.dy = limit(view.dy, worldHeight - worldHeight / view.zoom);
  // Keep landmark text legible as the map gets smaller or more detailed.
  const layoutKey = `${worldWidth}:${worldHeight}`;
  if (canvas.dataset.labelLayout !== layoutKey) {
    canvas.dataset.labelLayout = layoutKey;
    const stacks = arrangeObjectiveStacks(canvas,worldWidth,worldHeight);
    canvas.parentElement.dispatchEvent(new canvas.ownerDocument.defaultView.Event('qm-stacks'));
    if (canvas.classList.contains('is-picking-spawn')) arrangeSpawnGroups(canvas,worldWidth,worldHeight);
    const exits = arrangeReferencePins(canvas,worldWidth,worldHeight);
    const obstacles = [...exits,...stacks];
    const occupied = [];
    for (const label of canvas.querySelectorAll('.qm-landmark')) {
      const x = parseFloat(label.style.left) * worldWidth / 100;
      const y = parseFloat(label.style.top) * worldHeight / 100;
      const radius = label.textContent.length * 3.8 + 5;
      label.hidden = obstacles.some(exit => Math.abs(x-exit.x) < radius+13 && Math.abs(y-exit.y) < 20) || occupied.some(other => Math.abs(x - other.x) < radius + other.radius && Math.abs(y - other.y) < 17);
      if (!label.hidden) occupied.push({x, y, radius});
    }
  }
  canvas.style.setProperty('--qm-scale', view.zoom);
  canvas.style.setProperty('--qm-ratio', ratio);
  canvas.style.setProperty('--qm-x', `${view.dx}px`);
  canvas.style.setProperty('--qm-y', `${view.dy}px`);
  canvas.querySelector('.qm-zoom').textContent = `${Math.round(view.zoom * 100)}%`;
  canvas.querySelector('[data-qm-camera="in"]').disabled = view.zoom >= 6;
  canvas.querySelector('[data-qm-camera="out"]').disabled = view.zoom <= 1;
  canvas.parentElement.dispatchEvent(new canvas.ownerDocument.defaultView.Event('qm-camera'));
}

// Index the rendered floor once. A clustered pin can belong to several quests.
function bindQuestHighlights(surface, map) {
  const inspector = surface.querySelector('.qm-inspector');
  const sheet = surface.querySelector('.qm-sheet');
  if (!inspector || !sheet) return;
  const markersByQuest = new Map();
  for (const marker of sheet.querySelectorAll('[data-qm-pin],[data-qm-area],[data-qm-other-floor]')) {
    const indices = marker.dataset.qmMembers?.split(' ') || [marker.dataset.qmPin ?? marker.dataset.qmArea];
    for (const index of indices) {
      const id = map.locations[index].questId;
      if (!markersByQuest.has(id)) markersByQuest.set(id, new Set());
      markersByQuest.get(id).add(marker);
    }
  }

  const source = { pointer: null, focus: null };
  let current = null;
  const noMarkers = new Set();
  let highlighted = noMarkers;
  function preview(input, target, refresh=false) {
    const row = target?.closest?.('[data-qm-quest],[data-qm-picked-quest]');
    source[input] = row && inspector.contains(row) ? row : null;
    const next = source[input] || (input === 'pointer' ? source.focus : source.pointer);
    if (next === current && !refresh) return;
    current?.classList.remove('is-quest-highlighted');
    for (const marker of highlighted) marker.classList.remove('is-quest-highlighted');
    current = next;
    current?.classList.add('is-quest-highlighted');
    const id = current?.dataset.qmQuest ?? current?.dataset.qmPickedQuest;
    highlighted = id ? new Set(markersByQuest.get(id)) : noMarkers;
    if (id) for (const stack of sheet.querySelectorAll('[data-qm-stack]')) {
      if (stack.dataset.qmStack.split(' ').some(i => map.locations[i]?.questId === id)) highlighted.add(stack);
    }
    for (const marker of highlighted) marker.classList.add('is-quest-highlighted');
    sheet.classList.toggle('has-quest-highlight', Boolean(highlighted.size));
  }
  surface.querySelector('.qm-stage').addEventListener('qm-stacks',() => {
    if (current) preview(source.pointer === current ? 'pointer' : 'focus',current,true);
  });
  inspector.addEventListener('pointerover', event => {
    if (event.pointerType !== 'touch') preview('pointer', event.target);
  });
  inspector.addEventListener('pointerout', event => {
    if (event.pointerType !== 'touch') preview('pointer', event.relatedTarget);
  });
  inspector.addEventListener('focusin', event => preview('focus', event.target));
  inspector.addEventListener('focusout', event => preview('focus', event.relatedTarget));
}

export function bindMaps(ctx, container) {
  const surface = container.querySelector('[data-qm-atlas]');
  if (!surface) return;
  bindKeyLootJournal(ctx,surface,container);
  const mode = ctx.mode || 'regular';
  // Mark the current mount so an older pending request cannot paint over a mode switch.
  boundViews.get(container)?.resize?.disconnect();
  const mounted = {surface, mode};
  boundViews.set(container, mounted);
  const isMounted = () => boundViews.get(container) === mounted && container.contains(surface);
  const activeMap = () => mapsFor(ctx)?.find(m => m.id === view.mapId);
  const Resize = surface.ownerDocument.defaultView?.ResizeObserver;
  if (Resize) {
    mounted.resize = new Resize(() => {
      if (!isMounted()) { mounted.resize.disconnect(); return; }
      const map = activeMap();
      if (map) adjustCamera(surface,map);
    });
    mounted.resize.observe(surface);
  }
  surface.addEventListener('error', event => {
    if (event.target.matches?.('.qm-portrait img')) event.target.hidden = true;
  }, true);
  function syncControls() {
    for (const field of surface.querySelectorAll('[data-qm-select], [data-qm-key-scope], [data-qm-key-order], [data-qm-route-spawn]')) {
      const selected = field.querySelector('option[selected]');
      if (selected) field.value = selected.value;
    }
  }
  function wireMarkers(map) {
    bindQuestHighlights(surface,map);
    let model;
    mounted.reader = bindMarkerDetails(surface,node => markerDetails(ctx,model ||= mapRecords(ctx),node,floorLabel,view));
  }
  const selectedMarker = '[data-qm-pin].is-selected,[data-qm-area].is-selected,[data-qm-ref-pin].is-selected';
  function draw(focusSelector, {center = false, push = false, pin = false, anchor = null} = {}) {
    surface.innerHTML = viewer(ctx);
    syncControls();
    const map = activeMap();
    wireMarkers(map);
    syncUrl(ctx, map, push);
    const target = anchor || map.locations[view.point] || map.extracts?.find(row => row.id === view.extractId);
    adjustCamera(surface, map, '', center && target ? target : null);
    if (focusSelector) surface.querySelector(focusSelector)?.focus({preventScroll: true});
    if (pin) mounted.reader?.pin(surface.querySelector(selectedMarker));
  }
  function setPanel(name,open) {
    const panel = surface.querySelector('#qm-' + name);
    const toggle = surface.querySelector('[data-qm-panel="' + name + '"]');
    if (!panel || !toggle) return;
    panels[name] = open;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded',String(open));
    if (name === 'directory') adjustCamera(surface,activeMap());
  }
  function raidModel() { return mapRouteModel(ctx,mapRecords(ctx),routeState); }
  function selectSpawn(id) {
    const {spawns} = raidModel();
    const spawn = spawns.find(row => row.id === id);
    if (id && !spawn) return;
    if (id !== routeState.spawnId) {
      routeState.confirmed.clear(); routeState.unavailable.clear(); routeState.preferred = '';
    }
    routeState.spawnId = id; routeState.picking = false;
    panels.route = true; panels.directory = false;
    if (spawn) {
      if (view.faction === 'scav') view.faction = 'pmc';
      showFloor(activeMap(),spawn);
    }
    draw('[data-qm-route-spawn]',{push:true});
    surface.querySelector('[data-qm-route-spawn]')?.scrollIntoView?.({block:'nearest'});
  }
  function focusMapOnMobile() {
    const browser = surface.ownerDocument.defaultView;
    if (!browser?.matchMedia('(max-width:800px)').matches) return;
    const canvas = surface.querySelector('.qm-canvas');
    (canvas.querySelector('.qm-pin.is-selected,[data-qm-area].is-selected,.qm-ref-pin.is-selected') || canvas).focus({preventScroll:true});
    const reduced = browser.matchMedia('(prefers-reduced-motion: reduce)').matches;
    canvas.scrollIntoView({block:'center', behavior: reduced ? 'instant' : 'smooth'});
  }
  function requestData() {
    surface.innerHTML = '<div class="qm-loading" role="status">Loading quest maps…</div>';
    const season = ctx.data.source?.season;
    loadMaps(mode, season?.id).then(() => {
      if (isMounted()) draw();
    }).catch(error => {
      const message = error instanceof SeasonUnavailable
        ? `Quest coordinates for ${ctx.esc(season?.name || 'this season')} are unavailable.`
        : `${ctx.esc(MODES[mode])} quest maps could not be loaded.`;
      if (isMounted()) surface.innerHTML = `<div class="qm-loading" role="status"><p>${message}</p><button class="btn" type="button" data-qm-retry>Retry</button></div>`;
    });
  }
  if (!mapsFor(ctx)) requestData();
  else {
    syncControls();
    const map = activeMap();
    wireMarkers(map);
    syncUrl(ctx, map);
    adjustCamera(surface, map);
  }

  surface.addEventListener('toggle', event => {

    if (event.target.matches?.('.qm-route-inputs') && surface.contains(event.target)) routeState.editing = event.target.open;
    if (event.target.matches?.('.qm-map-guide') && surface.contains(event.target)) panels.guide = event.target.open;
    if (event.target.matches?.('.qm-extract-directory') && surface.contains(event.target)) view.extractsOpen = event.target.open;
  }, true);
  surface.addEventListener('submit', event => {
    const form = event.target.closest('[data-qm-key-search-form]');
    if (!form) return;
    event.preventDefault();
    const raw = form.elements.namedItem('budget').value.trim();
    const value = Number(raw);
    if (raw && (!Number.isSafeInteger(value) || value < 0)) { form.reportValidity(); return; }
    Object.assign(keyView,{keyBudget:raw ? value : null,keySearch:form.elements.namedItem('q').value.trim(),keyRow:'',keyLimit:6});
    draw('[data-qm-key-apply]');
  });
  surface.addEventListener('change', event => {
    if (event.target.matches('[data-qm-route-listed]') && event.target.value) {
      const id = event.target.value;
      const exits = activeMap()?.extracts || [];
      if (exits.some(exit => exit.id === id && exit.faction === 'scav')) {
        if (!activeSeasonModifiers(ctx)?.has('friends-extract')) return;
        for (const exit of exits) if (exit.faction === 'scav') routeState.confirmed.delete(exit.id);
      }
      routeState.confirmed.add(id); routeState.unavailable.delete(id); routeState.preferred = id;
      draw('[data-qm-route-listed]');
      return;
    }
    if (event.target.matches('[data-qm-route-spawn]')) {
      selectSpawn(event.target.value);
      return;
    }
    if (event.target.matches('[data-qm-route-add]')) {
      const route = raidModel(), chosen = route.options.get(event.target.value);
      if (chosen) {
        routeState.manualStops = [...route.objectives.filter(o => o.id !== chosen.id && !(o.key === chosen.key && !validPoint(o))),chosen];
        routeState.editing = true;
        draw('[data-qm-route-add]');
      }
      return;
    }
    if (event.target.matches('[data-qm-floor-hints]')) {
      panels.otherFloors = event.target.checked;
      draw('[data-qm-floor-hints]');
      return;
    }
    if (event.target.matches('[data-qm-key-order]')) {
      Object.assign(keyView,{keyOrder:['price','quests','name','gross','personal','personal-net'].includes(event.target.value) ? event.target.value : 'loot',keyRow:'',keyLimit:6});
      draw('[data-qm-key-order]');
      return;
    }
    if (event.target.matches('[data-qm-key-scope]')) {
      Object.assign(keyView,{allKeyMaps:event.target.value === 'all',keyRow:'',keyLimit:6});
      draw('[data-qm-key-scope]');
      return;
    }
    const key = event.target.dataset.qmSelect;
    if (key === 'map') {
      const map = mapsFor(ctx).find(m => m.id === event.target.value);
      if (map) setMap(map);
    } else if (key === 'quest') {
      const id = event.target.value;
      selectQuest(activeMap(),mapEligible(ctx.availability,id) ? id : '',mapObjectiveIds(ctx.data.quests.find(q => q.id === id),ctx.state,ctx.availability?.get(id)));
      resetCamera();
    }
    else if (key === 'floor') { view.floor = event.target.value; view.point = -1; view.extractId = ''; }
    else if (key === 'faction') { view.faction = event.target.value; view.extractId = ''; }
    else return;
    draw(`[data-qm-select="${key}"]`,{push:key === 'map' || key === 'floor'});
  });
  surface.addEventListener('click', event => {
    if (event.target.closest('.qm-key-comparison > summary')) {
      event.preventDefault();
      keyView.keysOpen = !keyView.keysOpen;
      draw('.qm-key-comparison > summary');
      return;
    }
    const area = event.target.closest('[data-qm-area]');
    if (area) {
      setPoint(activeMap(), Number(area.dataset.qmArea));
      draw(`[data-qm-area="${view.point}"]`,{pin:true});
      return;
    }
    const button = event.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if ('qmChoose' in d) {
      const previousFloor = view.floor;
      setPoint(activeMap(),Number(d.qmChoose));
      draw(selectedMarker,{center:true,pin:true,push:previousFloor !== view.floor});
      return;
    }
    if ('qmStack' in d) {
      button.focus({preventScroll:true});
      mounted.reader?.pin(button);
      return;
    }
    if (d.qmPanel) {
      const open = !panels[d.qmPanel];
      if (open && routeState.picking) {
        routeState.picking = false;
        draw();
      }
      if (d.qmPanel === 'route' && open) {
        panels.route = true; panels.directory = false;
        draw();
        const field = surface.querySelector('[data-qm-route-spawn]') || surface.querySelector('[data-qm-close-route]');
        field?.focus();
        return;
      }
      if (d.qmPanel === 'directory' && open) setPanel('route',false);
      setPanel(d.qmPanel,open);
      if (open && d.qmPanel === 'directory') {
        surface.querySelector('[data-qm-close-directory]').focus();
      }
      return;
    }
    if ('qmCloseRoute' in d) {
      setPanel('route',false);
      surface.querySelector('[data-qm-panel="route"]').focus();
      return;
    }
    if ('qmSpawnPick' in d || 'qmSpawnCancel' in d) {
      routeState.picking = 'qmSpawnPick' in d;
      const previous = view.floor;
      if (routeState.picking) {
        panels.route = false; panels.directory = false;
        const map = activeMap(), plotted = raidModel().spawns.filter(validPoint);
        if (plotted.length && !plotted.some(point => compatibleWithFloor(map,point,view.floor))) showFloor(map,plotted[0]);
      }
      else panels.route = true;
      draw(routeState.picking ? '.qm-canvas' : '[data-qm-spawn-pick]',{push:view.floor !== previous});
      surface.querySelector(routeState.picking ? '.qm-canvas' : '[data-qm-spawn-pick]')?.scrollIntoView?.({block:'nearest'});
      return;
    }
    if ('qmRouteFallbacks' in d) {
      routeState.alternatives = !routeState.alternatives;
      draw('[data-qm-route-fallbacks]');
      return;
    }
    if ('qmRoutePmc' in d) {
      view.faction = 'pmc'; view.extractId = '';
      draw('[data-qm-route-spawn]');
      return;
    }
    if ('qmRouteReset' in d) {
      routeState = emptyMapRoute();
      draw('[data-qm-route-spawn]',{push:true});
      return;
    }
    if ('qmSpawnGroup' in d) {
      const ids = new Set(d.qmSpawnGroup.split(' '));
      const picker = surface.querySelector('[data-qm-spawn-options]');
      picker.innerHTML = '<header><strong>Choose a spawn in this area</strong><button type="button" data-qm-spawn-back>Back to map</button></header><ul>' +
        raidModel().spawns.filter(s => ids.has(s.id)).map(s => '<li><button type="button" data-qm-spawn="' + ctx.esc(s.id) + '">' + ctx.esc(s.name) + '</button></li>').join('') + '</ul>';
      picker.hidden = false;
      picker.dataset.anchor = d.qmSpawn;
      picker.querySelector('[data-qm-spawn]').focus({preventScroll:true});
      return;
    }
    if ('qmSpawnBack' in d) {
      const picker = surface.querySelector('[data-qm-spawn-options]');
      picker.hidden = true;
      surface.querySelector('.qm-spawn-pin[data-qm-spawn="' + surface.ownerDocument.defaultView.CSS.escape(picker.dataset.anchor) + '"]:not([hidden])')?.focus({preventScroll:true});
      return;
    }
    if (d.qmSpawn) { selectSpawn(d.qmSpawn); return; }
    if ('qmRouteFocus' in d) {
      const stop = raidModel().result?.stops[Number(d.qmRouteFocus)];
      if (stop && validPoint(stop)) {
        const previous = view.floor;
        showFloor(activeMap(),stop);
        draw('.qm-canvas',{center:true,anchor:stop,push:previous !== view.floor});
        surface.querySelector('.qm-canvas').scrollIntoView?.({block:'nearest'});
      }
      return;
    }
    if (d.qmRouteRemove || 'qmRouteResetStops' in d) {
      routeState.manualStops = d.qmRouteRemove ? raidModel().objectives.filter(o => o.id !== d.qmRouteRemove) : null;
      routeState.editing = true;
      draw('.qm-route-inputs summary');
      return;
    }
    if (d.qmRoutePrefer || d.qmRouteConfirm || d.qmRouteBlock || d.qmRouteRestore) {
      if (d.qmRoutePrefer) routeState.preferred = d.qmRoutePrefer;
      if (d.qmRouteConfirm) routeState.confirmed.add(d.qmRouteConfirm);
      if (d.qmRouteBlock) {
        routeState.unavailable.add(d.qmRouteBlock);
        routeState.confirmed.delete(d.qmRouteBlock);
        if (routeState.preferred === d.qmRouteBlock) routeState.preferred = '';
      }
      if (d.qmRouteRestore) routeState.unavailable.delete(d.qmRouteRestore);
      draw();
      (surface.querySelector('#qm-route .qm-route-exit button') || surface.querySelector('[data-qm-route-listed]') || surface.querySelector('[data-qm-close-route]'))?.focus({preventScroll:true});
      return;
    }
    if ('qmCloseDirectory' in d) {
      setPanel('directory',false);
      surface.querySelector('[data-qm-panel="directory"]').focus();
      return;
    }
    if ('qmKeyClear' in d) {
      Object.assign(keyView,{keyBudget:null,keySearch:'',keyRow:'',keyLimit:6});
      draw('[data-qm-key-apply]');
      return;
    }
    if (d.qmKeyRow) {
      keyView.keyRow = keyView.keyRow === d.qmKeyRow ? '' : d.qmKeyRow;
      draw('[data-qm-key-row="'+surface.ownerDocument.defaultView.CSS.escape(d.qmKeyRow)+'"]');
      return;
    }
    if ('qmMoreKeys' in d) {
      const current = surface.querySelectorAll('[data-qm-key-row]').length;
      keyView.keyLimit += 10;
      draw();
      surface.querySelectorAll('[data-qm-key-row]')[current]?.focus({preventScroll:true});
      return;
    }
    if (d.qmOwn && ctx.update && !ctx.readOnly) {
      const owned = new Set(ctx.state.ownedKeys || []);
      if (owned.has(d.qmOwn)) owned.delete(d.qmOwn);
      else owned.add(d.qmOwn);
      ctx.update({ownedKeys:[...owned]});
      const selector = '[data-qm-own="'+surface.ownerDocument.defaultView.CSS.escape(d.qmOwn)+'"]';
      (container.querySelector(selector) || container.querySelector('.qm-key-comparison > summary'))?.focus({preventScroll:true});
      return;
    }
    if ('qmRetry' in d) { requestData(); return; }
    if ('qmInfo' in d) {
      // ArrowDown lets a keyboard user read a point without changing the map.
      // When they explicitly open the directory, select that reader's point.
      const marker = mounted.reader?.marker();
      const map = activeMap();
      const previousFloor = view.floor;
      if (marker && !marker.classList.contains('is-selected')) {
        const {qmRefPin,qmPin,qmArea,qmOtherFloor} = marker.dataset;
        if (qmRefPin !== undefined) {
          const row = mapRecords(ctx).extracts[Number(qmRefPin)];
          if (row) { view.extractId = row.id; view.point = -1; showFloor(map,row); }
        } else setPoint(map,Number(qmPin ?? qmArea ?? qmOtherFloor));
        panels.directory = true; panels.route = false;
        draw(null,{push:view.floor !== previousFloor});
      } else {
        setPanel('route',false);
        setPanel('directory',true);
        mounted.reader?.dismiss();
      }
      if (view.extractId) {
        surface.querySelector('.qm-extract-directory').open = true;
        const row = surface.querySelector('.qm-reference.is-selected');
        if (row) { row.open = true; row.querySelector('summary').focus(); }
      } else surface.querySelector('.qm-picked')?.focus();
      return;
    }
    if (d.qmItem) { ctx.openItem?.(d.qmItem); return; }
    if ('qmAllFactions' in d) {
      view.faction = 'all';
      view.extractId = '';
      draw('[data-qm-select="faction"]');
      return;
    }
    if ('qmRefPin' in d || 'qmLocate' in d) {
      const locate = 'qmLocate' in d;
      const index = Number(locate ? d.qmLocate : d.qmRefPin);
      const {map,extracts} = mapRecords(ctx);
      const row = extracts[index];
      if (!row || !validPoint(row)) return;
      const previousFloor = view.floor;
      view.extractId = row.id;
      view.point = -1;
      view.extractsOpen = true;
      showFloor(map,row);
      draw(locate ? `[data-qm-locate="${index}"]` : '.qm-ref-pin.is-selected',{center:locate,pin:true,push:previousFloor !== view.floor});
      const inspector = surface.querySelector('.qm-inspector'), selected = inspector.querySelector('.qm-reference.is-selected');
      if (selected && !inspector.hidden) {
        const bounds = inspector.getBoundingClientRect(), position = selected.getBoundingClientRect();
        if (position.top < bounds.top || position.bottom > bounds.bottom) inspector.scrollTop += position.top - bounds.top;
      }
      if (locate) focusMapOnMobile();
      return;
    }
    if (d.qmOpen) {
      if (!mapEligible(ctx.availability,d.qmOpen)) return;
      if (ctx.openQuest) ctx.openQuest(d.qmOpen);
      else { focusQuest(d.qmOpen); ctx.go('quests'); }
      return;
    }
    if (d.qmCamera) { adjustCamera(surface, activeMap(), d.qmCamera); return; }
    if ('qmClearRaid' in d) {
      view.raid = null; view.quest = ''; view.point = -1;
      routeState.manualStops = null;
      draw('[data-qm-panel="filters"]',{push:true});
      return;
    }
    if (d.qmScope) {
      if (view.raid) routeState.manualStops = null;
      view.raid = null;
      view.scope = d.qmScope;
      view.quest = ''; view.point = -1;
      draw(`[data-qm-scope="${d.qmScope}"]`);
    } else if ('qmOtherFloor' in d) {
      setPoint(activeMap(), Number(d.qmOtherFloor));
      draw(selectedMarker,{pin:true,push:true});
    } else if ('qmJump' in d || 'qmPin' in d) {
      const jump = 'qmJump' in d;
      const previousFloor = view.floor;
      setPoint(activeMap(), Number(jump ? d.qmJump : d.qmPin));
      draw(`[data-qm-${jump ? 'jump' : 'pin'}="${view.point}"]`, {center:jump,pin:true,push:previousFloor !== view.floor});
      if (jump) focusMapOnMobile();
    } else if ('qmCycle' in d) {
      const cluster = mapRecords(ctx).clustered.find(indices => indices.includes(view.point));
      if (cluster) {
        view.point = cluster[(cluster.indexOf(view.point) + 1) % cluster.length];
        draw('[data-qm-cycle]');
      }
    }
  });
  surface.addEventListener('wheel', event => {
    const canvas = event.target.closest('.qm-canvas');
    if (!canvas || event.target.closest('.qm-controls') || !event.cancelable) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    const delta = event.deltaY * unit;
    // Let the page scroll naturally when zooming farther in this direction is impossible.
    if (!delta || (delta > 0 && view.zoom <= 1) || (delta < 0 && view.zoom >= 6)) return;
    event.preventDefault();
    adjustCamera(surface, activeMap(), '', null, {delta, x:event.clientX, y:event.clientY});
  }, {passive:false});
  surface.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      if (routeState.picking) {
        event.preventDefault();
        (surface.querySelector('[data-qm-spawn-options]:not([hidden]) [data-qm-spawn-back]') || surface.querySelector('[data-qm-spawn-cancel]'))?.click();
        return;
      }
      const current = event.target.closest('#qm-directory,#qm-filters,#qm-route');
      if (current) {
        const name = current.id.slice(3);
        event.preventDefault();
        setPanel(name,false);
        surface.querySelector('[data-qm-panel="' + name + '"]').focus();
        return;
      }
    }
    const area = event.target.closest('[data-qm-area]');
    if (area && [' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      setPoint(activeMap(), Number(area.dataset.qmArea));
      draw(`[data-qm-area="${view.point}"]`,{pin:true});
      return;
    }
    if (!event.target.classList.contains('qm-canvas')) return;
    const action = {'+':'in', '=':'in', '-':'out', Home:'reset'}[event.key];
    const delta = {ArrowLeft:[50,0], ArrowRight:[-50,0], ArrowUp:[0,50], ArrowDown:[0,-50]}[event.key];
    if (!action && !delta) return;
    event.preventDefault();
    if (delta) { view.dx += delta[0]; view.dy += delta[1]; }
    adjustCamera(surface, activeMap(), action);
  });
  let drag;
  surface.addEventListener('pointerdown', event => {
    const canvas = event.target.closest('.qm-canvas');
    if (!canvas || event.target.closest('button,[data-qm-area]') || event.button !== 0 || !event.isPrimary) return;
    drag = {id:event.pointerId, x:event.clientX, y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('is-dragging');
  });
  surface.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.id) return;
    view.dx += event.clientX - drag.x;
    view.dy += event.clientY - drag.y;
    drag.x = event.clientX; drag.y = event.clientY;
    adjustCamera(surface, activeMap());
  });
  surface.addEventListener('lostpointercapture', event => {
    if (event.pointerId === drag?.id) { drag = undefined; event.target.classList.remove('is-dragging'); }
  });
}
