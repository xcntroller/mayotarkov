import { MODES } from './modes.js';
import { loadData, refreshData } from './data.js';
import { renderProgress, bindProgress, focusQuest, focusSkill } from './progress.js';
import { renderEconomy, bindEconomy, renderItem } from './economy.js';
import { renderBuilds, bindBuilds } from './builds.js';
import { renderMaps, bindMaps, loadMaps, hasQuestMap } from './maps.js';
import { renderOverview } from './overview.js';
import { routes, esc, icon, formatMoney, clockTimes } from './ui.js';

const shell = document.querySelector('#shell');
const dialog = document.querySelector('#dialog');
const profilePrefix = 'tarkov-buddy.profile.v1';
const preferenceKey = 'tarkov-buddy.mode.v1';
const unsavedProfiles = new Map();
const navigation = [
  ['dashboard','Journal'], ['quests','Quests'], ['maps','Quest map'], ['skills','Skills'],
  ['market','Flea market'], ['items','Items'], ['crafts','Crafts'], ['cultist','Cultist circle'], ['builds','Weapon builds']
];
const readyIndices = new Set();
const loadingIndices = new Set();
let data, state, content, overlay = '', selectedItem = '', syncGeneration = null, storageFailed = false;
let mode = 'regular', pendingMode = '', failedMode = '', generation = 0;
let storageKey = profilePrefix;
let currentRoute = routeFromUrl();
let mapEntry = 0;
let displayedReadOnly = false;
const context = () => ({route: currentRoute, mode, data, state, esc, icon, formatMoney, go, update, rerender: renderPage, openItem, hasQuestMap: id => hasQuestMap(id,mode,data.source.season?.id), showQuestMap, readOnly: isSeasonReadOnly(),
  mapParams: new URLSearchParams(location.hash.split('?')[1] || ''), mapEntry, setMapParams});

function showQuestMap(id) {
  if (dialog.open) dialog.close();
  location.hash = 'maps?' + new URLSearchParams({quest:id,mode});
}
function setMapParams({map,quest,scope,floor}) {
  if (currentRoute !== 'maps') return;
  const params = new URLSearchParams({mode});
  if (map) params.set('map',map);
  if (scope === 'all') params.set('scope',scope);
  if (quest) params.set('quest',quest);
  if (floor) params.set('floor',floor);
  const target = '#maps' + (params.size ? '?' + params : '');
  if (location.hash !== target) window.history.replaceState(window.history.state,'',target);
}
function prepareQuestIndex() {
  const character = storageKey;
  if (readyIndices.has(character) || loadingIndices.has(character)) return;
  loadingIndices.add(character);
  loadMaps(mode,data.source.season?.id).then(() => {
    readyIndices.add(character);
    if (storageKey === character && !pendingMode && currentRoute === 'quests') preserveInteraction(content,renderPage);
  }).catch(() => {
    // The tracker still works without the cartographic index; retry on the next visit.
  }).finally(() => { loadingIndices.delete(character); });
}
function linkedMode() {
  if (currentRoute !== 'maps') return '';
  const value = new URLSearchParams(location.hash.split('?')[1] || '').get('mode');
  return Object.hasOwn(MODES,value) ? value : '';
}
function preferredMode() {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (Object.hasOwn(MODES,saved)) return saved;
  } catch { /* Browser storage is optional. */ }
  return 'regular';
}
function isSeasonReadOnly() {
  const season = data?.source.season;
  return Boolean(season && (Date.now() >= season.end || Date.now() < season.start));
}
function seasonNotice() {
  const season = data.source.season;
  const ended = Date.now() >= season.end;
  const when = new Date(ended ? season.end : season.start).toLocaleDateString(undefined,{dateStyle:'long'});
  return `<div class="mode-notice" role="status">${esc(season.name)} ${ended ? 'ended' : 'starts'} on ${esc(when)}. This character is read-only. <button class="btn" type="button" data-refresh-mode>Refresh season</button></div>`;
}
function useData(next) {
  const priorKey = state && storageKey;
  data = next;
  mode = data.source.mode;
  // PvP keeps the original unprefixed character, including progress saved before modes existed.
  if (mode === 'regular') storageKey = profilePrefix;
  else if (mode === 'seasonal') storageKey = profilePrefix + '.seasonal.' + data.source.season.id;
  else storageKey = profilePrefix + '.' + mode;
  if (priorKey !== storageKey) {
    storageFailed = unsavedProfiles.has(storageKey);
    state = unsavedProfiles.get(storageKey) || readProfile();
    mapEntry++;
  }
}
async function switchMode(target, remember = true) {
  if (!Object.hasOwn(MODES,target)) return;
  const job = ++generation;
  pendingMode = target;
  failedMode = '';
  if (dialog.open) dialog.close();
  setNav(false);
  renderPage();
  try {
    const next = data?.source.mode === target ? data : await loadData(target);
    if (job !== generation) return;
    if (next.source.mode !== target) throw new Error('Unexpected game mode in snapshot');
    useData(next);
    if (currentRoute === 'maps' && linkedMode() !== mode) {
      const params = new URLSearchParams(location.hash.split('?')[1] || '');
      params.set('mode',mode);
      window.history.replaceState(window.history.state,'','#maps?' + params);
    }
    if (remember) {
      try { localStorage.setItem(preferenceKey,target); } catch { /* Keep this selection for the session. */ }
    }
  } catch {
    if (job !== generation) return;
    failedMode = target;
  }
  pendingMode = '';
  renderPage();
  if (data) void sync();
}
function routeFromUrl() {
  const name = location.hash.slice(1).split('?')[0];
  return Object.hasOwn(routes, name) ? name : 'dashboard';
}
function go(route) {
  if (!Object.hasOwn(routes,route)) return;
  if (dialog.open) dialog.close();
  if (currentRoute === route) renderPage();
  else location.hash = route;
}
function readProfile(fallback) {
  const findIds = (rows,names) => names.map(name => rows.find(record => record.name.toLowerCase() === name.toLowerCase())?.id).filter(Boolean);
  const initial = {
    name:'Operator',
    trackedQuests:findIds(data.quests,['Shooting Cans','First in Line','Saving the Mole']),
    completedQuests:[], completedObjectives:{}, skillLevels:{}, cultistSlots:[],
    watchlist:findIds(data.items,['Graphics card','LEDX Skin Transilluminator','Water filter','Pack of sugar'])
  };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (!saved || typeof saved !== 'object') return fallback || initial;
    for (const key of ['trackedQuests','completedQuests','watchlist']) {
      if (Array.isArray(saved[key])) initial[key] = [...new Set(saved[key].filter(id => typeof id === 'string'))];
    }
    if (Array.isArray(saved.cultistSlots)) initial.cultistSlots = saved.cultistSlots.filter(id => typeof id === 'string').slice(0,5);
    for (const key of ['completedObjectives','skillLevels']) {
      if (!saved[key] || typeof saved[key] !== 'object' || Array.isArray(saved[key])) continue;
      for (const [id,val] of Object.entries(saved[key])) {
        if (key === 'skillLevels' && Number.isInteger(val) && val >= 0 && val <= 51) initial.skillLevels[id] = val;
        if (key === 'completedObjectives' && Array.isArray(val)) initial.completedObjectives[id] = val.filter(x => typeof x === 'string');
      }
    }
    if (typeof saved.name === 'string' && saved.name.trim()) initial.name = saved.name.trim().slice(0,30);
  } catch { return fallback || initial; }
  return initial;
}
function applyProfileChange(latest, previous, patch) {
  const merged = {...latest,...patch};
  const applySelection = (now, before, after) => [
    ...new Set([...now.filter(value => !before.includes(value) || after.includes(value)), ...after.filter(value => !before.includes(value))])
  ];
  for (const key of ['trackedQuests','completedQuests','watchlist']) {
    if (patch[key]) merged[key] = applySelection(latest[key],previous[key],patch[key]);
  }
  for (const key of ['skillLevels','completedObjectives']) {
    if (!patch[key]) continue;
    merged[key] = {...latest[key]};
    for (const id of Object.keys(previous[key])) {
      if (!Object.hasOwn(patch[key],id)) delete merged[key][id];
    }
    for (const [id,value] of Object.entries(patch[key])) {
      if (value === previous[key][id]) continue;
      merged[key][id] = key === 'skillLevels' ? value : applySelection(latest[key][id] || [],previous[key][id] || [],value);
    }
  }
  return merged;
}
function update(patch) {
  if (isSeasonReadOnly()) {
    renderPage();
    if (overlay === 'item' && dialog.open) fillItem();
    return;
  }
  state = applyProfileChange(storageFailed ? state : readProfile(state),state,patch);
  try {
    localStorage.setItem(storageKey,JSON.stringify(state));
    unsavedProfiles.delete(storageKey);
    storageFailed = false;
  } catch {
    unsavedProfiles.set(storageKey,state);
    storageFailed = true;
  }
  renderPage();
  if (dialog.open && overlay === 'item') fillItem();
}
function renderShell() {
  shell.innerHTML = `<header class="masthead">
    <div class="masthead-inner"><a class="brand" href="#dashboard" aria-label="Tarkov Buddy raid journal">
      <img src="/assets/brand.svg" alt="" width="34" height="38"><span>Tarkov <em>Buddy</em></span></a>
      <label class="mode-control"><span>Mode</span><select data-mode-select aria-label="Game mode">${Object.entries(MODES).map(([id,label]) => `<option value="${id}">${label}</option>`).join('')}</select>${icon('chevron-down',13)}</label>
      <div class="raid-clock" title="Current in-game raid times"><span>Raid time</span><div class="clock-times" aria-label="Tarkov raid times"></div></div>
      <div class="head-tools"><button class="global-search" data-overlay="search" aria-label="Search Tarkov Buddy">${icon('search',17)}<span>Search</span><kbd>Ctrl K</kbd></button>
      <button class="profile-btn" data-overlay="profile" aria-label="Open local profile">${icon('user-round',16)}<span class="profile-name"></span>${icon('chevron-down',13)}</button>
      <button class="nav-toggle icon-btn" data-nav-toggle aria-controls="tool-nav" aria-expanded="false" aria-label="Toggle navigation">${icon('menu',22)}</button></div>
    </div>
    <nav id="tool-nav" aria-label="Companion tools"><div class="nav-inner">${navigation.map(([id,label]) => `<a data-nav="${id}" href="#${id}">${label}</a>`).join('')}</div></nav>
  </header>
  <main id="content" class="page" tabindex="-1"></main>
  <footer class="site-footer"><span>Tarkov Buddy</span><button data-overlay="source">Sources &amp; data</button></footer>`;
  shell.setAttribute('aria-busy','false');
  content = document.querySelector('#content');
  drawClock();
  setNav(false);
}
function drawClock() {
  const times = clockTimes().map(c => `<span>${icon(c.icon,15)}${c.time}</span>`).join('');
  for (const node of document.querySelectorAll('.clock-times')) node.innerHTML = times;
}
function renderPage() {
  if (!content) return;
  const displayedMode = pendingMode || (data ? mode : failedMode);
  const selector = shell.querySelector('[data-mode-select]');
  selector.value = displayedMode || 'regular';
  document.title = routes[currentRoute] + ' · ' + MODES[selector.value] + ' · Tarkov Buddy';
  const unavailable = Boolean(pendingMode || !data);
  for (const button of shell.querySelectorAll('[data-overlay]')) button.disabled = unavailable;
  shell.querySelector('[data-overlay="source"]').textContent = MODES[selector.value] + ' data · tarkov.dev';
  content.setAttribute('aria-busy',String(Boolean(pendingMode)));
  content.classList.toggle('is-journal',currentRoute === 'dashboard');
  document.querySelector('.profile-name').textContent = unavailable ? 'Operator' : state.name;
  for (const a of shell.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === currentRoute) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  if (pendingMode) {
    content.innerHTML = `<p class="mode-notice" role="status">Loading ${MODES[pendingMode]}…</p>`;
    return;
  }
  const notice = failedMode ? `<div class="mode-notice" role="alert">Couldn’t load ${MODES[failedMode]} data.${data ? ' Showing ' + MODES[mode] + '.' : ''} <button class="btn" data-retry-mode>Retry</button></div>` : '';
  if (!data) { content.innerHTML = notice; return; }
  const ctx = context();
  displayedReadOnly = ctx.readOnly;
  const prog = ['skills','quests'].includes(currentRoute);
  const economy = ['market','crafts','items','cultist'].includes(currentRoute);
  content.innerHTML = notice + (ctx.readOnly ? seasonNotice() : '') + (storageFailed ? '<p class="storage-notice" role="status">Browser storage is unavailable. Changes last for this session.</p>' : '') +
    (currentRoute === 'dashboard' ? renderOverview(ctx) : prog ? renderProgress(ctx) : economy ? renderEconomy(ctx) : currentRoute === 'maps' ? renderMaps(ctx) : renderBuilds(ctx));
  if (prog) bindProgress(ctx, content);
  if (currentRoute === 'maps') bindMaps(ctx,content);
  if (currentRoute === 'quests') prepareQuestIndex();
  if (economy) bindEconomy(ctx, content);
  if (currentRoute === 'builds') bindBuilds(ctx, content);
}
function setNav(open) {
  const sidebar = document.querySelector('#tool-nav');
  const toggle = document.querySelector('.nav-toggle');
  const wasOpen = shell.classList.contains('nav-open');
  shell.classList.toggle('nav-open',open);
  toggle?.setAttribute('aria-expanded',String(open));
  if (sidebar) sidebar.inert = !open && matchMedia('(max-width:740px)').matches;
  if (open) sidebar?.querySelector('[aria-current]')?.focus();
  else if (wasOpen && toggle?.offsetWidth) toggle.focus();
}
function visitQuest(id) { focusQuest(id); go('quests'); }
function openItem(id) { selectedItem = id; showOverlay('item'); }

const closeButton = () => `<button class="dialog-close icon-btn" data-dismiss aria-label="Close dialog">${icon('x',20)}</button>`;
function fillItem() {
  dialog.innerHTML = closeButton() + renderItem(context(),selectedItem);
  bindEconomy(context(),dialog);
}
function resultList(query) {
  const q = query.trim().toLowerCase();
  const result = Object.entries(routes).map(([id,name]) => ({id,name,kind:'Tool',glyph:id}));
  if (q) {
    for (const [source,kind,glyph] of [[data.quests,'Quest','quests'],[data.skills,'Skill','skills'],[data.items,'Item','items']]) {
      for (const row of source) {
        if (row.name.toLowerCase().includes(q) || row.shortName?.toLowerCase().includes(q)) result.push({id:row.id,name:row.name,shortName:row.shortName,kind,glyph});
      }
    }
  }
  const rank = r => r.name.toLowerCase() === q || r.shortName?.toLowerCase() === q ? 0 : r.name.toLowerCase().startsWith(q) ? 1 : 2;
  const list = result.filter(r => r.kind !== 'Tool' || r.name.toLowerCase().includes(q)).sort((a,b) => rank(a)-rank(b)).slice(0,18);
  return list.map(r => `<button class="search-result" data-result="${esc(r.id)}" data-kind="${r.kind}">${icon(r.glyph,18)}<span>${esc(r.name)}</span><small>${r.kind}</small></button>`).join('') || '<p class="no-results">No matching items, quests, skills, or tools.</p>';
}
function showOverlay(kind) {
  overlay = kind;
  dialog.className = 'modal modal-'+kind;
  const titles = {search:'Search Tarkov Buddy',profile:'Local profile',item:'Item details',source:'Sources & data'};
  dialog.setAttribute('aria-label',titles[kind]);
  if (kind === 'item') fillItem();
  if (kind === 'search') {
    dialog.innerHTML = `${closeButton()}<div class="search-input-wrap">${icon('search',21)}<input type="search" aria-label="Search tools, items, quests and skills" placeholder="Search tools, items, quests, skills…" autofocus></div><div class="search-results">${resultList('')}</div>`;
    dialog.querySelector('input').addEventListener('input',event => { dialog.querySelector('.search-results').innerHTML = resultList(event.target.value); });
  }
  if (kind === 'profile') {
    dialog.innerHTML = `${closeButton()}<div class="dialog-pad"><h2>${MODES[mode]} profile</h2><p>Your quests, skills, and watchlist are saved in this browser for ${esc(data.source.season?.name || MODES[mode])}.</p><form id="profile-form"><label>Operator name<input name="name" ${isSeasonReadOnly() ? 'disabled' : ''} value="${esc(state.name)}" required maxlength="30" autocomplete="off"></label><button class="btn primary" type="submit" ${isSeasonReadOnly() ? 'disabled' : ''}>Save profile</button></form></div>`;
    dialog.querySelector('form').addEventListener('submit',e => {e.preventDefault(); update({name:e.target.elements.name.value.trim() || 'Operator'}); dialog.close();});
  }
  if (kind === 'source') fillSource();
  if (!dialog.open) dialog.showModal();
  if (kind === 'search') dialog.querySelector('input').focus();
}
function fillSource() {
  const source = data.source;
  const when = new Date(source.fetchedAt || source.updatedAt);
  const time = Number.isFinite(when.getTime()) ? when.toLocaleString() : 'Unavailable';
  const labels = {snapshot:'Bundled snapshot',cached:'Browser cache',offline:'Offline snapshot or cache',live:'Live feed'};
  dialog.innerHTML = `${closeButton()}<div class="dialog-pad"><h2>Sources &amp; data</h2><p>Items, prices, quests and crafts come from the <a href="https://json.tarkov.dev/endpoints" target="_blank" rel="noopener noreferrer">tarkov.dev ${MODES[mode]} feed</a>. Prices are community observations and may change between scans.</p><dl class="source-details"><div><dt>Game mode</dt><dd>${MODES[mode]}</dd></div>${source.season ? `<div><dt>Season</dt><dd>${esc(source.season.name)}</dd></div>` : ''}<div><dt>Data in use</dt><dd>${esc(labels[source.status] || source.status)}</dd></div><div><dt>Last retrieval</dt><dd>${esc(time)}</dd></div></dl><button class="btn" id="sync-data" ${syncGeneration === generation ? 'disabled' : ''}>${icon('refresh-cw',15)}${syncGeneration === generation ? 'Refreshing…' : 'Refresh data'}</button><p class="credit">Ground Zero photograph by Battlestate Games. <a href="https://escapefromtarkov.fandom.com/wiki/File:Ground_Zero_Showcase_20.png" target="_blank" rel="noopener noreferrer">Ground Zero Showcase 20</a>. <a href="/data/maps/CREDITS.txt" target="_blank" rel="noopener noreferrer">Map artwork credits</a>.</p><p class="credit">Unofficial companion. Escape from Tarkov and game assets belong to Battlestate Games.</p></div>`;
  dialog.querySelector('#sync-data').addEventListener('click',() => sync(true));
}
// A price refresh keeps expanded recipes, the active control and its in-progress input.
function preserveInteraction(container, render) {
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const selectorFor = el => {
    if (!el) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const attrs = [...el.attributes].filter(a => a.name.startsWith('data-') || a.name === 'aria-label');
    return attrs.length ? el.tagName + attrs.map(a => '[' + a.name + '="' + CSS.escape(a.value) + '"]').join('') : null;
  };
  const selector = selectorFor(active);
  const draft = active?.tagName === 'INPUT' ? active.value : null;
  const caret = draft !== null ? [active.selectionStart,active.selectionEnd] : null;
  const openDetails = [...container.querySelectorAll('details[open]')].map(el => el.querySelector('summary')?.textContent);
  render();
  for (const el of container.querySelectorAll('details')) {
    if (openDetails.includes(el.querySelector('summary')?.textContent)) el.open = true;
  }
  const replacement = selector && container.querySelector(selector);
  if (!replacement) return;
  if (draft !== null && replacement.tagName === 'INPUT') {
    replacement.value = draft;
    if (caret[0] !== null) replacement.setSelectionRange(...caret);
  }
  replacement.focus({preventScroll:true});
}
async function sync(force = false) {
  if (!data || pendingMode || syncGeneration === generation) return;
  const job = generation;
  syncGeneration = job;
  if (dialog.open && overlay === 'source') fillSource();
  try {
    const next = await refreshData(data,{force});
    if (job !== generation || next?.source.mode !== mode) return;
    const previousKey = storageKey;
    const changed = next.items !== data.items || force || displayedReadOnly !== isSeasonReadOnly();
    useData(next);
    if (changed) {
      preserveInteraction(content,renderPage);
      if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
      if (dialog.open && overlay === 'profile' && previousKey !== storageKey) showOverlay('profile');
    }
  } catch {
    if (job === generation) data = {...data,source:{...data.source,status:'offline'}};
  } finally {
    if (job === generation) {
      syncGeneration = null;
      if (dialog.open && overlay === 'source') fillSource();
    }
  }
}
shell.addEventListener('change', e => {
  if (e.target.matches('[data-mode-select]')) void switchMode(e.target.value);
});
shell.addEventListener('click', e => {
  const el = e.target.closest('button,a');
  if (!el) return;
  if (el.hasAttribute('data-refresh-mode')) void sync(true);
  if (el.hasAttribute('data-retry-mode') && failedMode) void switchMode(failedMode);
  if (el.hasAttribute('data-nav-toggle')) setNav(!shell.classList.contains('nav-open'));
  if (el.matches('a[href^="#"]')) setNav(false);
  if (el.dataset.overlay) showOverlay(el.dataset.overlay);
  if (el.dataset.openQuest) visitQuest(el.dataset.openQuest);
  if (el.dataset.openItem) openItem(el.dataset.openItem);
});
dialog.addEventListener('click', e => {
  const el = e.target.closest('button');
  if (el?.hasAttribute('data-dismiss') || e.target === dialog && (e.clientX < dialog.getBoundingClientRect().left || e.clientX > dialog.getBoundingClientRect().right || e.clientY < dialog.getBoundingClientRect().top || e.clientY > dialog.getBoundingClientRect().bottom)) dialog.close();
  if (!el?.dataset.result) return;
  const {kind,result} = el.dataset;
  if (kind === 'Tool') go(result);
  else if (kind === 'Quest') visitQuest(result);
  else if (kind === 'Skill') { focusSkill(result); go('skills'); }
  else openItem(result);
});
dialog.addEventListener('close',() => { overlay = ''; });
document.querySelector('.skip').addEventListener('click', e => {
  e.preventDefault();
  content?.focus();
});
matchMedia('(max-width:740px)').addEventListener('change',() => setNav(false));
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && data && !pendingMode) { e.preventDefault(); showOverlay('search'); }
  if (e.key === 'Escape') setNav(false);
  if (e.key === 'Enter' && overlay === 'search' && e.target.matches('input')) dialog.querySelector('[data-result]')?.click();
});
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement && !e.target.closest('.progress-thumb')) e.target.style.visibility = 'hidden';
},true);
window.addEventListener('storage', e => {
  if (e.key !== storageKey || !data || pendingMode || storageFailed) return;
  state = readProfile();
  preserveInteraction(content,renderPage);
  if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
});
window.addEventListener('hashchange',() => {
  currentRoute = routeFromUrl();
  mapEntry++;
  setNav(false); if (dialog.open) dialog.close();
  const target = linkedMode();
  if (target && target !== (pendingMode || mode)) void switchMode(target);
  else renderPage();
  window.scrollTo(0,0);
});
renderShell();
await switchMode(linkedMode() || preferredMode(),Boolean(linkedMode()));
setInterval(drawClock, 5000);
let lastAttempt = Date.now();
function refreshIfDue() {
  if (document.hidden || !data || pendingMode) return;
  if (displayedReadOnly !== isSeasonReadOnly()) {
    renderPage();
    if (dialog.open && overlay === 'item') fillItem();
    if (dialog.open && overlay === 'profile') showOverlay('profile');
  } else if (Date.now() - lastAttempt < 15 * 60 * 1000) return;
  lastAttempt = Date.now();
  void sync();
}
setInterval(refreshIfDue, 60000);
document.addEventListener('visibilitychange',refreshIfDue);
