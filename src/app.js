import { loadData, refreshData } from './data.js';
import { renderProgress, bindProgress, focusQuest, focusSkill } from './progress.js';
import { renderEconomy, bindEconomy, renderItem } from './economy.js';
import { renderBuilds, bindBuilds } from './builds.js';
import { renderMaps, bindMaps, loadMaps, hasQuestMap } from './maps.js';
import { renderOverview } from './overview.js';
import { routes, esc, icon, formatMoney, clockTimes } from './ui.js';

const shell = document.querySelector('#shell');
const dialog = document.querySelector('#dialog');
const storageKey = 'tarkov-buddy.profile.v1';
const navigation = [
  ['dashboard','Journal'], ['quests','Quests'], ['maps','Quest map'], ['skills','Skills'],
  ['market','Flea market'], ['items','Items'], ['crafts','Crafts'], ['cultist','Cultist circle'], ['builds','Weapon builds']
];
let questIndexReady = false;
let questIndexRequest;
let data, state, content, overlay = '', selectedItem = '', syncing = false, storageFailed = false;
let currentRoute = routeFromUrl();
let mapEntry = 0;
const context = () => ({route: currentRoute, data, state, esc, icon, formatMoney, go, update, rerender: renderPage, openItem, hasQuestMap, showQuestMap,
  mapParams: new URLSearchParams(location.hash.split('?')[1] || ''), mapEntry, setMapParams});

function showQuestMap(id) {
  if (dialog.open) dialog.close();
  location.hash = 'maps?' + new URLSearchParams({quest:id});
}
function setMapParams({map,quest,scope,floor}) {
  if (currentRoute !== 'maps') return;
  const params = new URLSearchParams();
  if (map) params.set('map',map);
  if (scope === 'all') params.set('scope',scope);
  if (quest) params.set('quest',quest);
  if (floor) params.set('floor',floor);
  const target = '#maps' + (params.size ? '?' + params : '');
  if (location.hash !== target) window.history.replaceState(window.history.state,'',target);
}
function prepareQuestIndex() {
  if (questIndexReady || questIndexRequest) return;
  questIndexRequest = loadMaps().then(() => {
    questIndexReady = true;
    if (currentRoute === 'quests') preserveInteraction(content,renderPage);
  }).catch(() => {
    // The tracker still works without the cartographic index; retry on the next visit.
  }).finally(() => { questIndexRequest = undefined; });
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
  state = applyProfileChange(storageFailed ? state : readProfile(state),state,patch);
  try { localStorage.setItem(storageKey,JSON.stringify(state)); storageFailed = false; }
  catch { storageFailed = true; }
  renderPage();
  if (dialog.open && overlay === 'item') fillItem();
}
function renderShell() {
  shell.innerHTML = `<header class="masthead">
    <div class="masthead-inner"><a class="brand" href="#dashboard" aria-label="Tarkov Buddy raid journal">
      <img src="/assets/brand.svg" alt="" width="34" height="38"><span>Tarkov <em>Buddy</em></span></a>
      <div class="head-tools"><div class="raid-clock" title="Current in-game raid times"><span>Raid time</span><div class="clock-times" aria-label="Tarkov raid times"></div></div>
      <button class="global-search" data-overlay="search" aria-label="Search Tarkov Buddy">${icon('search',17)}<span>Search</span><kbd>Ctrl K</kbd></button>
      <button class="profile-btn" data-overlay="profile" aria-label="Open local profile">${icon('user-round',16)}<span class="profile-name"></span>${icon('chevron-down',13)}</button>
      <button class="nav-toggle icon-btn" data-nav-toggle aria-controls="tool-nav" aria-expanded="false" aria-label="Toggle navigation">${icon('menu',22)}</button></div>
    </div>
    <nav id="tool-nav" aria-label="Companion tools"><div class="nav-inner">${navigation.map(([id,label]) => `<a data-nav="${id}" href="#${id}">${label}</a>`).join('')}</div><div class="mobile-clock"><span>Raid time</span><div class="clock-times" aria-label="Tarkov raid times"></div></div></nav>
  </header>
  <main id="content" class="page" tabindex="-1"></main>
  <footer class="site-footer"><span>Tarkov Buddy</span><button data-overlay="source">PvP data · tarkov.dev</button></footer>`;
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
  const ctx = context();
  document.title = routes[currentRoute] + ' · Tarkov Buddy';
  content.classList.toggle('is-journal',currentRoute === 'dashboard');
  document.querySelector('.profile-name').textContent = state.name;
  for (const a of shell.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === currentRoute) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  const prog = ['skills','quests'].includes(currentRoute);
  const economy = ['market','crafts','items','cultist'].includes(currentRoute);
  content.innerHTML = (storageFailed ? '<p class="storage-notice" role="status">Browser storage is unavailable. Changes last for this session.</p>' : '') +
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
    dialog.innerHTML = `${closeButton()}<div class="dialog-pad"><h2>Local profile</h2><p>Your quest progress, skills, and watchlist are saved in this browser.</p><form id="profile-form"><label>Operator name<input name="name" value="${esc(state.name)}" required maxlength="30" autocomplete="off"></label><button class="btn primary" type="submit">Save profile</button></form></div>`;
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
  dialog.innerHTML = `${closeButton()}<div class="dialog-pad"><h2>Sources &amp; data</h2><p>Items, prices, quests and crafts come from the <a href="https://json.tarkov.dev/endpoints" target="_blank" rel="noopener noreferrer">tarkov.dev PvP feed</a>. Prices are community observations and may change between scans.</p><dl class="source-details"><div><dt>Data in use</dt><dd>${esc(labels[source.status] || source.status)}</dd></div><div><dt>Last retrieval</dt><dd>${esc(time)}</dd></div></dl><button class="btn" id="sync-data" ${syncing ? 'disabled' : ''}>${icon('refresh-cw',15)}${syncing ? 'Refreshing…' : 'Refresh data'}</button><p class="credit">Ground Zero photograph by Battlestate Games. <a href="https://escapefromtarkov.fandom.com/wiki/File:Ground_Zero_Showcase_20.png" target="_blank" rel="noopener noreferrer">Ground Zero Showcase 20</a>. <a href="/data/maps/CREDITS.txt" target="_blank" rel="noopener noreferrer">Map artwork credits</a>.</p><p class="credit">Unofficial companion. Escape from Tarkov and game assets belong to Battlestate Games.</p></div>`;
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
  if (syncing) return;
  syncing = true;
  if (dialog.open && overlay === 'source') fillSource();
  try {
    const next = await refreshData(data,{force});
    if (next && (next.items !== data.items || force)) {
      data = next;
      preserveInteraction(content, renderPage);
      if (dialog.open && overlay === 'item') preserveInteraction(dialog, fillItem);
    } else if (next) data = next;
  } catch { data = {...data,source:{...data.source,status:'offline'}}; }
  finally {
    syncing = false;
    if (dialog.open && overlay === 'source') fillSource();
  }
}
shell.addEventListener('click', e => {
  const el = e.target.closest('button,a');
  if (!el) return;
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
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && data) { e.preventDefault(); showOverlay('search'); }
  if (e.key === 'Escape') setNav(false);
  if (e.key === 'Enter' && overlay === 'search' && e.target.matches('input')) dialog.querySelector('[data-result]')?.click();
});
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement && !e.target.closest('.progress-thumb')) e.target.style.visibility = 'hidden';
},true);
window.addEventListener('storage', e => {
  if (e.key !== storageKey || !content || storageFailed) return;
  state = readProfile();
  preserveInteraction(content,renderPage);
  if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
});
window.addEventListener('hashchange',() => {
  currentRoute = routeFromUrl();
  mapEntry++;
  setNav(false); if (dialog.open) dialog.close();
  renderPage(); window.scrollTo(0,0);
});
try {
  data = await loadData();
  state = readProfile();
  renderShell(); renderPage();
  setInterval(drawClock, 5000);
  let lastAttempt = Date.now();
  function refreshIfDue() {
    if (document.hidden || Date.now() - lastAttempt < 15 * 60 * 1000) return;
    lastAttempt = Date.now();
    void sync();
  }
  setInterval(refreshIfDue, 60000);
  document.addEventListener('visibilitychange',refreshIfDue);
  void sync();
} catch (error) {
  shell.innerHTML = '<div class="boot"><img src="/assets/brand.svg" alt="" width="36" height="40"><h1>Dashboard unavailable</h1><p>The local game data could not be loaded.</p><button class="btn" id="retry">Try again</button></div>';
  shell.setAttribute('aria-busy','false');
  document.querySelector('#retry').onclick = () => location.reload();
  console.error('Unable to load Tarkov Buddy',error);
}
