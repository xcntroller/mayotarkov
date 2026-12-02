import { focusQuest } from './progress.js';
import { MODES, questMapFile } from './modes.js';

const atlases = new Map();
const requests = new Map();
const boundViews = new WeakMap();
let currentEntry;
let viewMode;
const view = {mapId: '', scope: 'tracked', quest: '', floor: 'base', point: -1, zoom: 1, dx: 0, dy: 0};

class SeasonUnavailable extends Error {}

const atlasKey = (mode, seasonId) => mode === 'seasonal' ? `seasonal:${seasonId}` : mode;
function cachedAtlas(mode, seasonId) {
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
      atlases.set(key, data);
      return data;
    }).finally(() => { requests.delete(key); });
    requests.set(key, request);
  }
  return requests.get(key);
}

const validPoint = p => [p.x, p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100);
const mapWithQuest = (map, id) => map.locations.some(p => p.questId === id && validPoint(p));
export const hasQuestMap = (id, mode = 'regular', seasonId) => Boolean(cachedAtlas(mode, seasonId)?.maps.some(map => mapWithQuest(map, id)));
const mapsFor = ctx => cachedAtlas(ctx.mode || 'regular', ctx.data.source?.season?.id)?.maps;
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
function setMap(map) {
  Object.assign(view, {mapId: map.id, quest: '', floor: map.baseFloor || 'base', point: -1});
  resetCamera();
}
function setPoint(map, index) {
  const point = map.locations[index];
  if (!point) return;
  view.point = index;
  if (!compatibleWithFloor(map, point, view.floor)) {
    const candidates = (point.floorIds || []).map(id => floors(map).find(f => f.id === id)).filter(Boolean);
    const floor = candidates.find(f => f.image) || candidates[0];
    view.floor = floor?.id || map.baseFloor || 'base';
  }
}
function selectQuest(map, questId, preserveFloor = false) {
  view.quest = questId;
  view.point = -1;
  if (!questId) return;
  let index = map.locations.findIndex(p => p.questId === questId && validPoint(p) && compatibleWithFloor(map, p, view.floor));
  if (index < 0 && !preserveFloor) index = map.locations.findIndex(p => p.questId === questId && validPoint(p));
  if (index >= 0) setPoint(map, index);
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
    const quest = params?.get('quest');
    const starterMap = maps.find(m => m.slug === 'ground-zero') || maps[0];
    const requested = maps.find(m => m.slug === slug || m.id === slug);
    const questMap = quest && (mapWithQuest(starterMap, quest) ? starterMap : maps.find(m => mapWithQuest(m, quest)));
    const previous = switching && maps.find(m => m.id === view.mapId);
    const map = requested || questMap || previous || starterMap;
    setMap(map);
    view.scope = params?.get('scope') === 'all' || (quest && !ctx.state.trackedQuests.includes(quest)) ? 'all' : 'tracked';
    const requestedFloor = floors(map).find(floor => floor.id === params?.get('floor'));
    if (requestedFloor) view.floor = requestedFloor.id;
    selectQuest(map, quest || '', Boolean(requestedFloor));
  }
  return maps.find(m => m.id === view.mapId);
}
function syncUrl(ctx, map) {
  ctx.setMapParams?.({map: map.slug, quest: view.quest, scope: view.scope === 'all' ? 'all' : '', floor: view.floor === (map.baseFloor || 'base') && !view.quest ? '' : view.floor});
}

function mapRecords(ctx) {
  const map = chooseMap(ctx);
  const quests = new Map(ctx.data.quests.map(q => [q.id, q]));
  const tracked = new Set(ctx.state.trackedQuests);
  const questGroups = new Map();
  function record(row, index) {
    if (view.scope === 'tracked' && !tracked.has(row.questId)) return;
    const quest = quests.get(row.questId);
    const objective = quest?.objectives?.find(o => o.id === row.objectiveId);
    if (!objective) return;
    if (!questGroups.has(quest.id)) questGroups.set(quest.id, {quest, byObjective: new Map()});
    const group = questGroups.get(quest.id).byObjective;
    if (!group.has(objective.id)) group.set(objective.id, {objective, points: []});
    if (index >= 0 && validPoint(row)) group.get(objective.id).points.push(index);
  }
  map.locations.forEach(record);
  (map.unpositioned || []).forEach(row => record(row, -1));
  const groups = [...questGroups.values()].sort((a, b) => a.quest.name.localeCompare(b.quest.name));
  if (!questGroups.has(view.quest)) view.quest = '';
  const visible = groups.filter(g => !view.quest || g.quest.id === view.quest);
  const markers = new Map();
  for (const {byObjective} of visible) {
    for (const {points} of byObjective.values()) {
      for (const idx of points) {
        const p = map.locations[idx];
        if (!compatibleWithFloor(map, p, view.floor)) continue;
        const key = `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
        if (!markers.has(key)) markers.set(key, []);
        markers.get(key).push(idx);
      }
    }
  }
  const clustered = [...markers.values()];
  if (!clustered.some(cluster => cluster.includes(view.point))) view.point = -1;
  return {map, quests, groups, visible, clustered};
}

function option(ctx, value, label, active) {
  return `<option value="${ctx.esc(value)}"${value === active ? ' selected' : ''}>${ctx.esc(label)}</option>`;
}
function toolbar(ctx, model) {
  const maps = [...mapsFor(ctx)].sort((a,b) => a.name.localeCompare(b.name));
  const locations = maps.map(m => option(ctx, m.id, m.name, view.mapId)).join('');
  const levels = floors(model.map);
  const floorOptions = levels.map(f => option(ctx, f.id, f.image ? f.name : `${f.name} (reference only)`, view.floor)).join('');
  const quests = model.groups.map(({quest}) => option(ctx, quest.id, quest.name, view.quest)).join('');
  return `<div class="qm-toolbar">
    <label class="qm-select"><span>Location</span><select data-qm-select="map">${locations}</select>${ctx.icon('chevron-down', 15)}</label>
    <label class="qm-select"><span>Floor</span><select data-qm-select="floor"${levels.length < 2 ? ' disabled' : ''}>${floorOptions}</select>${ctx.icon('chevron-down', 15)}</label>
    <label class="qm-select qm-quest-select"><span>Quest</span><select data-qm-select="quest">${option(ctx, '', 'All matching quests', view.quest)}${quests}</select>${ctx.icon('chevron-down', 15)}</label>
    <div class="qm-segment" role="group" aria-label="Quest filter">${[['tracked','Tracked'],['all','All quests']].map(([value,label]) => `<button type="button" data-qm-scope="${value}" aria-pressed="${view.scope === value}">${label}</button>`).join('')}</div>
  </div>`;
}
function completed(ctx, p) {
  return ctx.state.completedQuests.includes(p.questId) || (ctx.state.completedObjectives[p.questId] || []).includes(p.objectiveId);
}
function canvas(ctx, model) {
  const {map, clustered, quests} = model;
  const floor = activeFloor(map);
  const labels = (map.labels || []).filter(p => validPoint(p) && compatibleWithFloor(map, p, floor.id)).map(p => `<span class="qm-landmark" style="left:${p.x}%;top:${p.y}%">${ctx.esc(p.name)}</span>`).join('');
  const markers = clustered.map(cluster => {
    const active = cluster.includes(view.point);
    const p = map.locations[cluster[0]];
    const quest = quests.get(p.questId);
    const name = `${quest.name} · ${quest.objectives.find(o => o.id === p.objectiveId).description}`;
    const done = cluster.every(idx => completed(ctx, map.locations[idx]));
    return `<button type="button" class="qm-pin${active ? ' is-selected' : ''}${done ? ' is-done' : ''}" style="left:${p.x}%;top:${p.y}%" data-qm-pin="${cluster[0]}" aria-pressed="${active}" aria-label="${ctx.esc(name)}" title="${ctx.esc(name)}"><i aria-hidden="true">${done ? '✓' : ''}</i></button>`;
  }).join('');
  const showContext = floor.id !== map.baseFloor && floor.image?.endsWith('.svg');
  const selected = map.locations[view.point];
  const selectedQuest = selected && quests.get(selected.questId);
  const selectedDescription = selectedQuest?.objectives.find(o => o.id === selected.objectiveId)?.description;
  const credit = map.authorUrl && /^https:\/\//.test(map.authorUrl) ? `<a target="_blank" rel="noopener noreferrer" href="${ctx.esc(map.authorUrl)}">${ctx.esc(map.author || 'Map designer')}</a>` : ctx.esc(map.author || 'Tarkov.dev map contributors');
  const license = map.licenseUrl?.startsWith('https://') ? ` · <a target="_blank" rel="noopener noreferrer" href="${ctx.esc(map.licenseUrl)}">${ctx.esc(map.license)}</a>` : '';
  return `<div class="qm-canvas-wrap">
    <div class="qm-canvas" tabindex="0" role="region" aria-label="${ctx.esc(map.name)} quest map, ${ctx.esc(floor.name)}" aria-describedby="qm-map-help">
      <div class="qm-sheet"><img alt="${ctx.esc(map.name)} · ${ctx.esc(floor.image ? floor.name : floors(map).find(f => f.id === map.baseFloor)?.name || 'overview')} plan" draggable="false" src="${ctx.esc(floor.image || map.image)}">${showContext ? `<img class="qm-context" alt="" aria-hidden="true" draggable="false" src="${ctx.esc(map.image)}">` : ''}${labels}${markers}</div>
      <div class="qm-controls" role="group" aria-label="Map controls"><button type="button" data-qm-camera="in" aria-label="Zoom in" title="Zoom in">${ctx.icon('plus',17)}</button><button type="button" data-qm-camera="out" aria-label="Zoom out" title="Zoom out"><b aria-hidden="true">−</b></button><button type="button" data-qm-camera="reset" aria-label="Reset map view" title="Reset map view">${ctx.icon('rotate-ccw',16)}</button></div>
      <span class="qm-zoom" aria-label="Map zoom">${Math.round(view.zoom * 100)}%</span>
      ${selectedQuest ? `<button type="button" class="qm-mobile-selection" data-qm-info><span><strong>${ctx.esc(selectedQuest.name)}</strong><small>${ctx.esc(selectedDescription)}</small></span>${ctx.icon('chevron-down',16)}</button>` : ''}
    </div>
    ${!floor.image ? `<p class="qm-reference-plan">${ctx.esc(floor.name)} positions appear on the ${ctx.esc(floors(map).find(f => f.id === map.baseFloor)?.name || 'overview')} plan. Separate artwork is unavailable for this floor.</p>` : ''}
    <div class="qm-legend"><span><i></i>Objective</span><span><i class="qm-done-symbol"></i>Completed</span><small>Map by ${credit}${license}</small></div>
    <p id="qm-map-help" class="qm-help">Drag to pan. Use + or − to zoom and arrow keys to pan the focused map.</p>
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
  return `<div class="qm-picked" aria-live="polite" tabindex="-1"><div class="qm-place-title">${ctx.icon('map-pin',15)} Selected location</div>
    <h3>${ctx.esc(quest.name)}</h3><p>${ctx.esc(obj.description)}</p>
    <small>${ctx.esc(floorLabel(model.map, picked))}${Number.isFinite(picked.elevation) ? ` · Elevation ${Math.round(picked.elevation)} m` : ''}</small>
    <button type="button" class="btn qm-open-quest" data-qm-open="${ctx.esc(quest.id)}">${ctx.icon('clipboard-list',15)} Open quest</button>
    ${indices.length > 1 ? `<button type="button" class="qm-next-point" data-qm-cycle>Next objective here (${indices.indexOf(view.point) + 1}/${indices.length})</button>` : ''}</div>`;
}
function objectiveGroup(ctx, model, group, index) {
  const {quest, byObjective} = group;
  const entries = [...byObjective.values()];
  const selected = model.map.locations[view.point]?.questId === quest.id;
  const placed = entries.filter(row => row.points.length);
  const unplaced = entries.filter(row => !row.points.length);
  const rows = placed.map(({objective, points}) => `<li><div class="qm-objective">${ctx.icon('map-pin',14)}<span>${ctx.esc(objective.description)}</span></div>
    <div class="qm-locations">${points.map((idx, i) => `<button type="button" data-qm-jump="${idx}" aria-pressed="${idx === view.point}">${points.length > 1 ? `Location ${i+1} · ` : ''}${ctx.esc(floorLabel(model.map, model.map.locations[idx]))}</button>`).join('')}</div></li>`).join('');
  return `<details class="qm-quest" ${selected || (!index && view.point < 0) ? 'open' : ''}>
    <summary><span><strong>${ctx.esc(quest.name)}</strong><small>${ctx.esc(quest.trader || '')}</small></span>${ctx.icon('chevron-down',15)}</summary>
    ${placed.length ? `<ul>${rows}</ul>` : ''}
    ${unplaced.length ? `<div class="qm-unplaced"><small>No published position</small><ul>${unplaced.map(({objective}) => `<li>${ctx.esc(objective.description)}</li>`).join('')}</ul></div>` : ''}
    <button type="button" class="qm-quest-link" data-qm-open="${ctx.esc(quest.id)}">Open in quest tracker</button>
  </details>`;
}
function viewer(ctx) {
  const model = mapRecords(ctx);
  const {map, visible} = model;
  const floor = activeFloor(map).name;
  const otherFloors = new Set(visible.flatMap(g => [...g.byObjective.values()].flatMap(row => row.points))
    .filter(idx => map.locations[idx].floorIds?.length && !compatibleWithFloor(map, map.locations[idx], view.floor)));
  const offFloorNote = otherFloors.size ? `<p class="qm-off-floor">${otherFloors.size} ${otherFloors.size === 1 ? 'position is' : 'positions are'} on other floors. Choose a location below to see it.</p>` : '';
  const empty = view.scope === 'tracked'
    ? `<p>No tracked quests have objectives assigned to this map.</p><button class="btn" data-qm-scope="all">Browse all quests</button>`
    : '<p>No quests with published map assignments are available here.</p>';
  return `${toolbar(ctx, model)}<div class="qm-layout">${canvas(ctx, model)}<aside class="qm-inspector">
    ${selection(ctx, model)}<header><div>${ctx.icon('list-checks',17)}<h2>Quest objectives</h2></div><span>${visible.length} ${visible.length === 1 ? 'quest' : 'quests'}</span></header>
    ${offFloorNote}<div class="qm-objectives">${visible.length ? visible.map((g,i) => objectiveGroup(ctx,model,g,i)).join('') : `<div class="qm-empty">${empty}</div>`}</div>
  </aside></div><div class="qm-footer"><span>${ctx.icon('layers',14)} ${ctx.esc(map.name)} · ${ctx.esc(floor)}</span><a href="https://tarkov.dev/map/${encodeURIComponent(map.slug)}" target="_blank" rel="noopener noreferrer">Source map ${ctx.icon('external-link',12)}</a></div>`;
}
export function renderMaps(ctx) {
  return `<div class="qm-page"><header class="page-heading"><h1>Quest map</h1></header><section class="panel qm-atlas" data-qm-atlas>${mapsFor(ctx) ? viewer(ctx) : '<div class="qm-loading" role="status">Loading quest maps…</div>'}</section></div>`;
}

function adjustCamera(surface, map, action = '', point = null) {
  const canvas = surface.querySelector('.qm-canvas');
  if (!canvas) return;
  const oldZoom = view.zoom;
  if (action === 'reset') resetCamera();
  if (action === 'in') view.zoom = Math.min(6, view.zoom * 1.4);
  if (action === 'out') view.zoom = Math.max(1, view.zoom / 1.4);
  if (point) view.zoom = Math.max(2, view.zoom);
  view.dx *= view.zoom / oldZoom;
  view.dy *= view.zoom / oldZoom;
  const {width, height} = canvas.getBoundingClientRect();
  const ratio = map.width / map.height;
  const worldWidth = Math.min(width, height * ratio) * view.zoom;
  const worldHeight = worldWidth / ratio;
  if (point) {
    view.dx = (0.5 - point.x / 100) * worldWidth;
    view.dy = (0.5 - point.y / 100) * worldHeight;
  }
  const limit = (delta, edge) => Math.sign(delta) * Math.min(Math.abs(delta), Math.max(0, edge / 2));
  view.dx = limit(view.dx, worldWidth - width);
  view.dy = limit(view.dy, worldHeight - height);
  // Keep landmark text legible as the map gets smaller or more detailed.
  const layoutKey = `${worldWidth}:${worldHeight}`;
  if (canvas.dataset.labelLayout !== layoutKey) {
    canvas.dataset.labelLayout = layoutKey;
    const occupied = [];
    for (const label of canvas.querySelectorAll('.qm-landmark')) {
      const x = parseFloat(label.style.left) * worldWidth / 100;
      const y = parseFloat(label.style.top) * worldHeight / 100;
      const radius = label.textContent.length * 3.8 + 5;
      label.hidden = occupied.some(other => Math.abs(x - other.x) < radius + other.radius && Math.abs(y - other.y) < 17);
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
}

export function bindMaps(ctx, container) {
  const surface = container.querySelector('[data-qm-atlas]');
  if (!surface) return;
  const mode = ctx.mode || 'regular';
  // Mark the current mount so an older pending request cannot paint over a mode switch.
  const mounted = {surface, mode};
  boundViews.set(container, mounted);
  const isMounted = () => boundViews.get(container) === mounted && container.contains(surface);
  const activeMap = () => mapsFor(ctx)?.find(m => m.id === view.mapId);
  function draw(focusSelector, centerPoint = false) {
    surface.innerHTML = viewer(ctx);
    const map = activeMap();
    syncUrl(ctx, map);
    adjustCamera(surface, map, '', centerPoint ? map.locations[view.point] : null);
    if (focusSelector) surface.querySelector(focusSelector)?.focus({preventScroll: true});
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
    const map = activeMap();
    syncUrl(ctx, map);
    adjustCamera(surface, map);
  }

  surface.addEventListener('change', event => {
    const key = event.target.dataset.qmSelect;
    if (key === 'map') {
      const map = mapsFor(ctx).find(m => m.id === event.target.value);
      if (map) setMap(map);
    } else if (key === 'quest') { selectQuest(activeMap(), event.target.value); resetCamera(); }
    else if (key === 'floor') { view.floor = event.target.value; view.point = -1; }
    else return;
    draw(`[data-qm-select="${key}"]`);
  });
  surface.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if ('qmRetry' in d) { requestData(); return; }
    if ('qmInfo' in d) { surface.querySelector('.qm-picked')?.focus(); return; }
    if (d.qmOpen) { focusQuest(d.qmOpen); ctx.go('quests'); return; }
    if (d.qmCamera) { adjustCamera(surface, activeMap(), d.qmCamera); return; }
    if (d.qmScope) {
      view.scope = d.qmScope;
      view.quest = ''; view.point = -1;
      draw(`[data-qm-scope="${d.qmScope}"]`);
    } else if ('qmJump' in d || 'qmPin' in d) {
      const jump = 'qmJump' in d;
      setPoint(activeMap(), Number(jump ? d.qmJump : d.qmPin));
      draw(`[data-qm-${jump ? 'jump' : 'pin'}="${view.point}"]`, jump);
      if (jump && surface.ownerDocument.defaultView?.matchMedia('(max-width:800px)').matches) {
        const canvas = surface.querySelector('.qm-canvas');
        (canvas.querySelector('.qm-pin.is-selected') || canvas).focus({preventScroll:true});
        const reduced = surface.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
        canvas.scrollIntoView({block:'center', behavior: reduced ? 'instant' : 'smooth'});
      }
    } else if ('qmCycle' in d) {
      const cluster = mapRecords(ctx).clustered.find(indices => indices.includes(view.point));
      if (cluster) {
        view.point = cluster[(cluster.indexOf(view.point) + 1) % cluster.length];
        draw('[data-qm-cycle]');
      }
    }
  });
  surface.addEventListener('keydown', event => {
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
    if (!canvas || event.target.closest('button') || event.button !== 0 || !event.isPrimary) return;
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
