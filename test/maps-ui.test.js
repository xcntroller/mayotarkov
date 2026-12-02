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
  const ctx = {data:snapshot, state, esc, icon, go: route => {destination = route;}};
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
  maps.focusMapLocation('Customs'); render();
  assert.equal(el('[data-qm-select="map"] option[selected]').value, customs.id);
  el('[data-qm-scope="all"]').click();
  assert.ok(el('[data-qm-jump]'));
  assert.ok(el('.qm-unplaced'));
  el('[data-qm-jump]').click();
  assert.equal(el('.qm-zoom').textContent, '200%');
  const linkedQuest = groundZero.locations.find(p => !state.trackedQuests.includes(p.questId)).questId;
  maps.focusMapLocation('ground-zero'); render();
  maps.focusMapQuest(linkedQuest); render();
  assert.equal(el('[data-qm-select="quest"] option[selected]').value, linkedQuest);
  assert.equal(el('[data-qm-scope="all"]').getAttribute('aria-pressed'), 'true');
  assert.ok(el('.qm-picked'));
});
