import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { Window } from 'happy-dom';
import { esc, icon } from '../src/ui.js';

const rawAtlas = JSON.parse(await readFile(new URL('../public/data/quest-maps.json', import.meta.url)));
const snapshot = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot.json.gz', import.meta.url))));
const groundZero = rawAtlas.maps.find(m => m.slug === 'ground-zero');
const customs = rawAtlas.maps.find(m => m.slug === 'customs');
const state = {trackedQuests: [groundZero.locations[0].questId], completedQuests: [], completedObjectives: {}};
const known = (quests, status) => new Map(quests.map(q => [q.id,{status}]));

test('loads the atlas once, retries a failed request and exposes actual quest map coverage', async t => {
  const maps = await import('../src/maps.js?test-load');
  const fetcher = t.mock.method(globalThis, 'fetch', async () => ({ok:true, json: async () => rawAtlas}));
  fetcher.mock.mockImplementationOnce(async () => ({ok:false}));
  await assert.rejects(maps.loadMaps());
  const fetch = maps.loadMaps();
  assert.equal(fetch, maps.loadMaps());
  await fetch;
  assert.equal((await maps.loadMaps()).maps.length, rawAtlas.maps.length);
  assert.equal(fetcher.mock.callCount(), 2);
  assert.equal(maps.hasQuestMap(state.trackedQuests[0]), true);
  assert.equal(maps.hasQuestMap('quest-without-coordinates'), false);
});

test('selects maps, filters tracked quests, opens objectives and supports focus and camera controls', async t => {
  const maps = await import('../src/maps.js?test-interaction');
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, json: async () => rawAtlas}));
  await maps.loadMaps();
  const window = new Window();
  const body = window.document.body;
  let destination = '';
  let synced;
  const ctx = {data:snapshot, state, esc, icon, availability:known(snapshot.quests,'blocked'), mapEntry: 1, mapParams: new URLSearchParams('scope=all'), setMapParams: params => {synced = params;}, go: route => {destination = route;}};
  function navigate(query) {ctx.mapEntry++; ctx.mapParams = new URLSearchParams(query); render();}
  function render() {body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);}
  const el = selector => body.querySelector(selector);
  render();
  assert.equal(el('[data-qm-select="map"] option[selected]').value, groundZero.id);
  assert.equal(el('[data-qm-scope="all"]').getAttribute('aria-pressed'), 'true');
  assert.equal(synced.scope, 'all');
  const allQuests = body.querySelectorAll('.qm-quest').length;
  el('[data-qm-scope="tracked"]').click();
  assert.equal(synced.scope, 'tracked');
  assert.ok(body.querySelectorAll('.qm-quest').length < allQuests);
  navigate('map=ground-zero&scope=tracked');
  assert.equal(el('[data-qm-scope="tracked"]').getAttribute('aria-pressed'), 'true');
  const pin = el('[data-qm-pin]');
  pin.click();
  assert.ok(el('.qm-picked'));
  el('.qm-picked [data-qm-open]').click();
  assert.equal(destination, 'quests');
  el('[data-qm-camera="in"]').click();
  assert.equal(el('.qm-zoom').textContent, '140%');
  el('.qm-canvas').dispatchEvent(new window.KeyboardEvent('keydown', {key:'Home', bubbles:true}));
  assert.equal(el('.qm-zoom').textContent, '100%');
  navigate('map=customs');
  assert.equal(el('[data-qm-select="map"] option[selected]').value, customs.id);
  el('[data-qm-scope="all"]').click();
  assert.ok(el('[data-qm-jump]'));
  assert.ok(el('.qm-unplaced'));
  el('[data-qm-jump]').click();
  assert.equal(el('.qm-zoom').textContent, '200%');
  const linkedQuest = groundZero.locations.find(p => !state.trackedQuests.includes(p.questId)).questId;
  navigate(`quest=${linkedQuest}`);
  assert.equal(el('[data-qm-select="quest"] option[selected]').value, linkedQuest);
  assert.equal(el('[data-qm-scope="all"]').getAttribute('aria-pressed'), 'true');
  assert.ok(el('.qm-picked'));
  assert.equal(synced.map, 'ground-zero');
  assert.equal(synced.quest, linkedQuest);
  assert.equal(synced.scope, 'all');
  // Re-rendering within an entry preserves the camera; navigating to a new hash restores it.
  el('[data-qm-camera="in"]').click(); render();
  assert.equal(el('.qm-zoom').textContent, '140%');
  navigate('map=customs&scope=all');
  assert.equal(el('.qm-zoom').textContent, '100%');
  assert.equal(el('[data-qm-select="map"] option[selected]').textContent, 'Customs');
  assert.equal(el('[data-qm-select="quest"] option[selected]').value, '');
});

test('floor links restore the requested layer and objective jumps switch floors and focus the mobile map', async t => {
  const maps = await import('../src/maps.js?test-floors');
  const map = {id:'m', name:'Ground Zero', slug:'ground-zero', width:600, height:800, image:'/base.svg', baseFloor:'base', floors:[
    {id:'base', name:'Ground level', image:'/base.svg'},
    {id:'upper', name:'Second floor', image:'/upper.svg'},
    {id:'deck', name:'Lower deck', image:null}
  ], locations:[
    {questId:'q', objectiveId:'at-ground', x:30, y:30, floorIds:['base']},
    {questId:'q', objectiveId:'at-office', x:30, y:30, floorIds:['upper']},
    {questId:'q', objectiveId:'at-deck', x:40, y:40, floorIds:['deck']},
    {questId:'q', objectiveId:'unknown', x:60, y:60, floorIds:[]}
  ], labels:[], unpositioned:[]};
  const quest = {id:'q', name:'Route', objectives:map.locations.map(p => ({id:p.objectiveId, description:p.objectiveId}))};
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, json:async () => ({maps:[map]})}));
  await maps.loadMaps();
  const window = new Window(), body = window.document.body;
  t.mock.method(window, 'matchMedia', () => ({matches:true}));
  const scroll = t.mock.method(window.HTMLElement.prototype, 'scrollIntoView', () => {});
  let synced;
  const ctx = {data:{quests:[quest]}, availability:known([quest],'active'), state, esc, icon, mapEntry:1, mapParams:new URLSearchParams('map=ground-zero&quest=q&floor=upper'), setMapParams:params => {synced = params;}};
  function render() {body.innerHTML=maps.renderMaps(ctx); maps.bindMaps(ctx,body);}
  const el = selector => body.querySelector(selector);
  render();
  assert.equal(el('.qm-sheet img').getAttribute('src'), '/upper.svg');
  assert.equal(el('[data-qm-select="floor"] option[selected]').textContent,'Second floor');
  assert.equal(el('[data-qm-pin]').dataset.qmPin, '1');
  assert.equal(body.querySelectorAll('[data-qm-pin]').length,1);
  assert.ok(el('[data-qm-jump="3"]').textContent.includes('Floor unverified'));
  el('[data-qm-jump="2"]').click();
  assert.equal(synced.floor, 'deck');
  assert.match(el('.qm-reference-plan').textContent, /Lower deck positions appear on the Ground level plan/);
  assert.equal(el('.qm-sheet img').getAttribute('src'), '/base.svg');
  assert.equal(el('.qm-pin.is-selected'), window.document.activeElement);
  assert.equal(scroll.mock.calls.at(-1).arguments[0].behavior, 'instant');
  el('[data-qm-jump="0"]').click();
  assert.equal(synced.floor, 'base');
  assert.equal(synced.quest, 'q');
  ctx.mapEntry++;
  ctx.mapParams = new URLSearchParams(synced);
  render();
  assert.equal(el('[data-qm-select="floor"] option[selected]').value, 'base');
  assert.equal(body.querySelectorAll('[data-qm-pin]').length,2);
});

test('loads the selected mode independently and ignores a late atlas after switching', async t => {
  const maps = await import('../src/maps.js?test-mode');
  const waiters = new Map();
  t.mock.method(globalThis, 'fetch', url => new Promise(resolve => waiters.set(url, resolve)));
  function respond(url, mode, ids) {
    const records = ids.map(id => ({...groundZero, id, slug:id, name:`${mode} ${id}`, locations:[{...groundZero.locations[0], questId:mode}], unpositioned:[]}));
    waiters.get(url)({ok:true, json:async () => ({mode, seasonId: mode === 'seasonal' ? 'test-season' : undefined, maps:records})});
  }
  const window = new Window(), body = window.document.body;
  const quests = ['regular','pve','seasonal'].map(id => ({id, name:id, objectives:[{id:groundZero.locations[0].objectiveId, description:id}]}));
  const ctx = {data:{quests, source:{season:{id:'test-season', name:'Test Season'}}}, availability:known(quests,'available'), state, esc, icon,
    mapEntry:1, mapParams:new URLSearchParams(), setMapParams(params) {ctx.mapParams = new URLSearchParams(params);}};
  function mount(mode) {
    const context = {...ctx, mode};
    body.innerHTML = maps.renderMaps(context);
    maps.bindMaps(context, body);
    return maps.loadMaps(mode, context.data.source.season.id);
  }
  const regular = mount('regular');
  respond('/data/quest-maps.json', 'regular', ['ground-zero','customs']);
  await regular;
  const region = body.querySelector('[data-qm-select="map"]');
  region.value = 'customs'; region.dispatchEvent(new window.Event('change', {bubbles:true}));
  body.querySelector('[data-qm-scope="tracked"]').click();
  const pve = mount('pve');
  const seasonal = mount('seasonal');
  respond('/data/quest-maps-seasonal.json', 'seasonal', ['ground-zero','customs']);
  await seasonal;
  respond('/data/quest-maps-pve.json', 'pve', ['ground-zero']);
  await pve;
  assert.equal(body.querySelector('[data-qm-select="map"] option[selected]').textContent, 'seasonal customs');
  assert.equal(body.querySelector('[data-qm-scope="tracked"]').getAttribute('aria-pressed'), 'true');
  assert.equal(maps.hasQuestMap('seasonal','seasonal','test-season'), true);
  assert.equal(maps.hasQuestMap('seasonal','pve'), false);
  assert.equal(maps.hasQuestMap('pve','pve'), true);
  ctx.mapEntry++; ctx.mapParams = new URLSearchParams();
  await mount('pve');
  assert.equal(body.querySelector('[data-qm-select="map"] option[selected]').textContent, 'pve ground-zero');
  assert.equal(body.querySelector('[data-qm-scope="available"]').getAttribute('aria-pressed'),'true');
});

test('rejects a mismatched atlas and retries the same mode successfully', async t => {
  const maps = await import('../src/maps.js?test-mode-validation');
  const fetcher = t.mock.method(globalThis, 'fetch', async () => ({ok:true, json:async () => ({...rawAtlas, mode:'pve'})}));
  fetcher.mock.mockImplementationOnce(async () => ({ok:true, json:async () => rawAtlas}));
  await assert.rejects(maps.loadMaps('pve'), /Invalid pve quest atlas/);
  assert.equal(maps.hasQuestMap(state.trackedQuests[0], 'pve'), false);
  assert.equal((await maps.loadMaps('pve')).mode, 'pve');
});

test('a seasonal rollover hides cached coordinates and suppresses map links until matching artwork data arrives', async t => {
  const maps = await import('../src/maps.js?test-season-rollover');
  const window = new Window(), body = window.document.body;
  const fetcher = t.mock.method(globalThis, 'fetch', async () => ({
    ok:true, json:async () => ({...rawAtlas, mode:'seasonal', seasonId:'one'})
  }));
  const ctx = {data:{...snapshot, source:{season:{id:'one', name:'Season One'}}}, mode:'seasonal', availability:known(snapshot.quests,'blocked'), mapParams:new URLSearchParams('scope=all'), state, esc, icon};
  function mount() {body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);}
  await maps.loadMaps('seasonal', 'one'); mount();
  assert.ok(body.querySelector('[data-qm-pin]'));
  ctx.data = {...snapshot, source:{season:{id:'two', name:'Season Two'}}};
  mount();
  assert.equal(body.querySelector('[data-qm-pin]'), null);
  assert.equal(maps.hasQuestMap(state.trackedQuests[0], 'seasonal', 'two'), false);
  assert.equal(maps.hasQuestMap(state.trackedQuests[0], 'seasonal'), false);
  await assert.rejects(maps.loadMaps('seasonal', 'two'), /Season does not match/);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(body.textContent, /Quest coordinates for Season Two are unavailable\./);
  assert.equal(body.querySelector('.qm-sheet'), null);
  fetcher.mock.mockImplementation(async () => ({ok:true, json:async () => ({...rawAtlas, mode:'seasonal', seasonId:'two'})}));
  body.querySelector('[data-qm-retry]').click();
  await maps.loadMaps('seasonal', 'two');
  assert.ok(body.querySelector('[data-qm-pin]'));
  assert.equal(maps.hasQuestMap(state.trackedQuests[0], 'seasonal', 'two'), true);
});

test('a late response from last season cannot replace the active season on the map or in its cache', async t => {
  const maps = await import('../src/maps.js?test-season-race');
  const window = new Window(), body = window.document.body;
  const pending = [];
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => pending.push(resolve)));
  const mount = seasonId => {
    const ctx = {data:{...snapshot, source:{season:{id:seasonId, name:seasonId}}}, mode:'seasonal', availability:known(snapshot.quests,'blocked'), mapParams:new URLSearchParams('scope=all'), state, esc, icon};
    body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);
    return maps.loadMaps('seasonal', seasonId);
  };
  const first = mount('old');
  const next = mount('new');
  assert.equal(pending.length, 2);
  function response(seasonId) {
    return {ok:true, json:async () => ({mode:'seasonal', seasonId, maps:[{...groundZero, name:seasonId}]})};
  }
  pending[1](response('new')); await next;
  pending[0](response('old')); await first;
  assert.equal(body.querySelector('[data-qm-select="map"] option[selected]').textContent,'new');
  assert.equal((await maps.loadMaps('seasonal', 'new')).maps[0].name, 'new');
});

test('wheel zoom keeps the map point under the cursor and lets the page scroll outside its range', async t => {
  const maps = await import('../src/maps.js?test-cursor-zoom');
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, json:async () => rawAtlas}));
  await maps.loadMaps();
  const window = new Window(), body = window.document.body;
  const ctx = {data:snapshot, availability:known(snapshot.quests,'blocked'), mapParams:new URLSearchParams('scope=all'), state, esc, icon};
  body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);
  const canvas = body.querySelector('.qm-canvas');
  t.mock.method(canvas, 'getBoundingClientRect', () => ({left:10, top:20, width:400, height:400}));
  const wheel = (deltaY, target = canvas, extra = {}) => {
    const e = new window.WheelEvent('wheel', {deltaY, bubbles:true, cancelable:true, ...extra});
    // happy-dom's WheelEvent omits the inherited MouseEvent fields used for cursor anchoring.
    Object.defineProperties(e, {clientX:{value:100}, clientY:{value:165}, ctrlKey:{value:extra.ctrlKey || false}});
    target.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const camera = name => parseFloat(canvas.style.getPropertyValue('--qm-' + name));
  assert.equal(wheel(100), false);
  assert.equal(wheel(-100, body.querySelector('.qm-inspector')), false);
  assert.equal(wheel(-100, canvas, {ctrlKey:true}), false);
  assert.equal(wheel(-100, canvas, {deltaX:150}), false);
  assert.equal(wheel(-120), true);
  assert.ok(camera('scale') > 1);
  const x = 100 - 10 - 200, y = 165 - 20 - 200;
  assert.ok(Math.abs((x - camera('x')) / camera('scale') - x) < .001);
  assert.ok(Math.abs((y - camera('y')) / camera('scale') - y) < .001);
  assert.equal(wheel(-9000), true);
  assert.equal(camera('scale'), 6);
  assert.equal(wheel(-120), false);
  assert.equal(wheel(9000), true);
  assert.equal(camera('scale'), 1);
});

test('the inspector identifies the trader and shows canonical objective state for mapped and unplaced entries', async t => {
  const maps = await import('../src/maps.js?test-inspector');
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, json:async () => rawAtlas}));
  await maps.loadMaps();
  const window = new Window(), body = window.document.body;
  const base = snapshot.quests.find(q => q.name === 'Saving the Mole');
  const optionalId = groundZero.locations.find(p => p.questId === base.id).objectiveId;
  const quest = {...base, objectives:base.objectives.map(o => ({...o, optional:o.id === optionalId}))};
  const ctx = {data:{...snapshot,quests:[quest]}, availability:known([quest],'completed'), mapParams:new URLSearchParams('scope=all'), state:{...state, completedQuests:[quest.id]}, esc, icon};
  body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);
  const card = body.querySelector(`[data-qm-quest="${quest.id}"]`);
  assert.equal(card.querySelector('summary img').getAttribute('src'), quest.traderImage);
  assert.match(card.querySelector('summary').textContent, /Mechanic/);
  assert.ok(card.querySelector(`[data-qm-objective="${optionalId}"]`).classList.contains('is-done'));
  assert.equal(card.querySelector('.qm-objective-row:not(.is-done)'),null);
  assert.ok(card.querySelector('.qm-unplaced [data-qm-objective]'));
  const jump = card.querySelector('[data-qm-jump]');
  const index = jump.dataset.qmJump;
  jump.click();
  assert.equal(body.querySelector(`[data-qm-jump="${index}"]`).getAttribute('aria-pressed'), 'true');
  assert.equal(body.querySelector('.qm-picked h3').textContent, quest.name);
  assert.ok(body.querySelector('.qm-objective-row.is-selected'));
});
