import { focusQuest } from './progress.js';

let atlas;
let loading;
let pendingQuest = '';
let pendingMap = '';
const view = {mapId: '', scope: 'tracked', quest: '', point: -1, zoom: 1, dx: 0, dy: 0};

export function loadMaps() {
  if (atlas) return Promise.resolve(atlas);
  if (!loading) {
    loading = fetch('/data/quest-maps.json').then(async response => {
      if (!response.ok) throw new Error('Quest map data unavailable');
      const data = await response.json();
      if (!Array.isArray(data.maps) || !data.maps.length) throw new Error('No quest maps in atlas');
      atlas = data;
      return atlas;
    }).finally(() => { loading = undefined; });
  }
  return loading;
}

const validPoint = p => [p.x, p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100);
const mapWithQuest = (map, id) => map.locations.some(p => p.questId === id && validPoint(p));
export const hasQuestMap = id => Boolean(atlas?.maps.some(map => mapWithQuest(map, id)));
export function focusMapQuest(questId) { pendingQuest = questId; pendingMap = ''; }
export function focusMapLocation(identifier) { pendingMap = identifier; pendingQuest = ''; }

function resetCamera() { Object.assign(view, {zoom: 1, dx: 0, dy: 0}); }
function setMap(id) {
  Object.assign(view, {mapId: id, quest: '', point: -1});
  resetCamera();
}
function chooseMap(ctx) {
  const maps = atlas.maps;
  if (!maps.some(m => m.id === view.mapId)) {
    const starterMap = maps.find(m => m.slug === 'ground-zero' || m.name === 'Ground Zero');
    setMap((starterMap || maps[0]).id);
  }
  if (pendingMap) {
    const name = pendingMap.toLowerCase();
    const map = maps.find(m => [m.id, m.slug, m.name].some(s => s?.toLowerCase() === name));
    if (map) setMap(map.id);
    pendingMap = '';
  }
  if (pendingQuest) {
    const map = maps.find(m => m.id === view.mapId && mapWithQuest(m, pendingQuest)) || maps.find(m => mapWithQuest(m, pendingQuest));
    if (map) {
      setMap(map.id);
      view.scope = ctx.state.trackedQuests.includes(pendingQuest) ? 'tracked' : 'all';
      view.quest = pendingQuest;
      view.point = map.locations.findIndex(p => p.questId === pendingQuest && validPoint(p));
    }
    pendingQuest = '';
  }
  return maps.find(m => m.id === view.mapId);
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
  const maps = [...atlas.maps].sort((a,b) => a.name.localeCompare(b.name));
  const locations = maps.map(m => option(ctx, m.id, m.name, view.mapId)).join('');
  const quests = model.groups.map(({quest}) => option(ctx, quest.id, quest.name, view.quest)).join('');
  return `<div class="qm-toolbar">
    <label class="qm-select"><span>Location</span><select data-qm-select="map">${locations}</select>${ctx.icon('chevron-down', 15)}</label>
    <label class="qm-select qm-quest-select"><span>Quest</span><select data-qm-select="quest">${option(ctx, '', 'All matching quests', view.quest)}${quests}</select>${ctx.icon('chevron-down', 15)}</label>
    <div class="qm-segment" role="group" aria-label="Quest filter">${[['tracked','Tracked'],['all','All quests']].map(([value,label]) => `<button type="button" data-qm-scope="${value}" aria-pressed="${view.scope === value}">${label}</button>`).join('')}</div>
  </div>`;
}
function completed(ctx, p) {
  return ctx.state.completedQuests.includes(p.questId) || (ctx.state.completedObjectives[p.questId] || []).includes(p.objectiveId);
}
function canvas(ctx, model) {
  const {map, clustered, quests} = model;
  const labels = (map.labels || []).filter(validPoint).map(p => `<span class="qm-landmark" style="left:${p.x}%;top:${p.y}%">${ctx.esc(p.name)}</span>`).join('');
  const markers = clustered.map(cluster => {
    const active = cluster.includes(view.point);
    const p = map.locations[cluster[0]];
    const quest = quests.get(p.questId);
    const name = `${quest.name} · ${quest.objectives.find(o => o.id === p.objectiveId).description}`;
    const done = cluster.every(idx => completed(ctx, map.locations[idx]));
    return `<button type="button" class="qm-pin${active ? ' is-selected' : ''}${done ? ' is-done' : ''}" style="left:${p.x}%;top:${p.y}%" data-qm-pin="${cluster[0]}" aria-pressed="${active}" aria-label="${ctx.esc(name)}" title="${ctx.esc(name)}"><i aria-hidden="true">${done ? '✓' : ''}</i></button>`;
  }).join('');
  const selected = map.locations[view.point];
  const selectedQuest = selected && quests.get(selected.questId);
  const selectedDescription = selectedQuest?.objectives.find(o => o.id === selected.objectiveId)?.description;
  const credit = map.authorUrl && /^https:\/\//.test(map.authorUrl) ? `<a target="_blank" rel="noopener noreferrer" href="${ctx.esc(map.authorUrl)}">${ctx.esc(map.author || 'Map designer')}</a>` : ctx.esc(map.author || 'Tarkov.dev map contributors');
  const license = map.licenseUrl?.startsWith('https://') ? ` · <a target="_blank" rel="noopener noreferrer" href="${ctx.esc(map.licenseUrl)}">${ctx.esc(map.license)}</a>` : '';
  return `<div class="qm-canvas-wrap">
    <div class="qm-canvas" tabindex="0" role="region" aria-label="${ctx.esc(map.name)} quest map" aria-describedby="qm-map-help">
      <div class="qm-sheet"><img alt="${ctx.esc(map.name)} terrain map" draggable="false" src="${ctx.esc(map.image)}">${labels}${markers}</div>
      <div class="qm-controls" role="group" aria-label="Map controls"><button type="button" data-qm-camera="in" aria-label="Zoom in" title="Zoom in">${ctx.icon('plus',17)}</button><button type="button" data-qm-camera="out" aria-label="Zoom out" title="Zoom out"><b aria-hidden="true">−</b></button><button type="button" data-qm-camera="reset" aria-label="Reset map view" title="Reset map view">${ctx.icon('rotate-ccw',16)}</button></div>
      <span class="qm-zoom" aria-label="Map zoom">${Math.round(view.zoom * 100)}%</span>
      ${selectedQuest ? `<button type="button" class="qm-mobile-selection" data-qm-info><span><strong>${ctx.esc(selectedQuest.name)}</strong><small>${ctx.esc(selectedDescription)}</small></span>${ctx.icon('chevron-down',16)}</button>` : ''}
    </div>
    <div class="qm-legend"><span><i></i>Objective</span><span><i class="qm-done-symbol"></i>Completed</span><small>Map by ${credit}${license}</small></div>
    <p id="qm-map-help" class="qm-help">Drag to pan. Use + or − to zoom and arrow keys to pan the focused map.</p>
  </div>`;
}

function selection(ctx, model) {
  const indices = model.clustered.find(cluster => cluster.includes(view.point));
  if (!indices) return '';
  const picked = model.map.locations[view.point];
  const quest = model.quests.get(picked.questId);
  const obj = quest.objectives.find(o => o.id === picked.objectiveId);
  return `<div class="qm-picked" aria-live="polite" tabindex="-1"><div class="qm-place-title">${ctx.icon('map-pin',15)} Selected location</div>
    <h3>${ctx.esc(quest.name)}</h3><p>${ctx.esc(obj.description)}</p>
    ${Number.isFinite(picked.elevation) ? `<small>In-game elevation ${Math.round(picked.elevation)} m</small>` : ''}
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
    <div class="qm-locations">${points.map((idx, i) => `<button type="button" data-qm-jump="${idx}" aria-pressed="${idx === view.point}">${points.length === 1 ? 'Show location' : `Location ${i+1}`}</button>`).join('')}</div></li>`).join('');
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
  const floor = map.slug === 'icebreaker' ? 'Infirmary floor' : ['the-lab', 'the-lab-dark', 'infected-lab'].includes(map.slug) ? 'Floor 1' : 'Overview';
  const empty = view.scope === 'tracked'
    ? `<p>No tracked quests have objectives assigned to this map.</p><button class="btn" data-qm-scope="all">Browse all quests</button>`
    : '<p>No quests with published map assignments are available here.</p>';
  return `${toolbar(ctx, model)}<div class="qm-layout">${canvas(ctx, model)}<aside class="qm-inspector">
    ${selection(ctx, model)}<header><div>${ctx.icon('list-checks',17)}<h2>Quest objectives</h2></div><span>${visible.length} ${visible.length === 1 ? 'quest' : 'quests'}</span></header>
    <div class="qm-objectives">${visible.length ? visible.map((g,i) => objectiveGroup(ctx,model,g,i)).join('') : `<div class="qm-empty">${empty}</div>`}</div>
  </aside></div><div class="qm-footer"><span>${ctx.icon('layers',14)} ${ctx.esc(map.name)} · ${floor}</span><a href="https://tarkov.dev/map/${encodeURIComponent(map.slug)}" target="_blank" rel="noopener noreferrer">Source map ${ctx.icon('external-link',12)}</a></div>`;
}
export function renderMaps(ctx) {
  return `<div class="qm-page"><header class="page-heading"><h1>Quest map</h1></header><section class="panel qm-atlas" data-qm-atlas>${atlas ? viewer(ctx) : '<div class="qm-loading" role="status">Loading quest maps…</div>'}</section></div>`;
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
  const activeMap = () => atlas?.maps.find(m => m.id === view.mapId);
  function draw(focusSelector, centerPoint = false) {
    surface.innerHTML = viewer(ctx);
    const map = activeMap();
    adjustCamera(surface, map, '', centerPoint ? map.locations[view.point] : null);
    if (focusSelector) surface.querySelector(focusSelector)?.focus({preventScroll: true});
  }
  function requestData() {
    surface.innerHTML = '<div class="qm-loading" role="status">Loading quest maps…</div>';
    loadMaps().then(() => {
      if (container.contains(surface)) draw();
    }).catch(() => {
      if (container.contains(surface)) surface.innerHTML = '<div class="qm-loading" role="status"><p>Quest maps could not be loaded.</p><button class="btn" type="button" data-qm-retry>Retry</button></div>';
    });
  }
  if (!atlas) requestData();
  else adjustCamera(surface, activeMap());

  surface.addEventListener('change', event => {
    const key = event.target.dataset.qmSelect;
    if (key === 'map') setMap(event.target.value);
    else if (key === 'quest') { view.quest = event.target.value; view.point = -1; resetCamera(); }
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
      view.point = Number(jump ? d.qmJump : d.qmPin);
      draw(`[data-qm-${jump ? 'jump' : 'pin'}="${view.point}"]`, jump);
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
