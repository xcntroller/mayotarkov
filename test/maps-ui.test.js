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
  const ctx = {data:snapshot, state, esc, icon, mapEntry: 1, mapParams: new URLSearchParams(), setMapParams: params => {synced = params;}, go: route => {destination = route;}};
  function navigate(query) {ctx.mapEntry++; ctx.mapParams = new URLSearchParams(query); render();}
  function render() {body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);}
  const el = selector => body.querySelector(selector);
  render();
  assert.equal(el('[data-qm-select="map"] option[selected]').value, groundZero.id);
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
  const ctx = {data:{quests:[quest]}, state, esc, icon, mapEntry:1, mapParams:new URLSearchParams('map=ground-zero&quest=q&floor=upper'), setMapParams:params => {synced = params;}};
  function render() {body.innerHTML=maps.renderMaps(ctx); maps.bindMaps(ctx,body);}
  const el = selector => body.querySelector(selector);
  render();
  assert.equal(el('.qm-sheet img').getAttribute('src'), '/upper.svg');
  assert.equal(el('[data-qm-select="floor"] option[selected]').textContent,'Second floor');
  assert.equal(el('.qm-pin').dataset.qmPin, '1');
  assert.equal(body.querySelectorAll('.qm-pin').length,1);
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
  assert.equal(body.querySelectorAll('.qm-pin').length,2);
});
