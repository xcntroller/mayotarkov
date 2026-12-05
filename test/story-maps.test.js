import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { Window } from 'happy-dom';
import { withTaskCatalog } from '../src/task-catalog.js';
import { questAvailability } from '../src/availability.js';
import { esc, icon } from '../src/ui.js';

const reference = JSON.parse(await readFile(new URL('../src/story-chapters.json', import.meta.url)));
const snapshot = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot.json.gz', import.meta.url))));
const atlas = JSON.parse(await readFile(new URL('../public/data/quest-maps.json', import.meta.url)));
const data = withTaskCatalog(snapshot, reference);
const chapter = name => data.quests.find(q => q.kind === 'story' && q.name === name);

async function setup(t, key, index = atlas, catalog = data) {
  const maps = await import('../src/maps.js?story-map-' + key);
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, json:async () => index}));
  await maps.loadMaps(catalog.source.mode, catalog.source.season?.id);
  const window = new Window(), body = window.document.body;
  const ctx = {data:catalog, mode:catalog.source.mode, state:{activeQuests:[], trackedQuests:[], completedQuests:[], completedObjectives:{}}, esc, icon, mapEntry:0};
  function render() {
    ctx.availability = questAvailability(ctx.data,ctx.state);
    body.innerHTML = maps.renderMaps(ctx); maps.bindMaps(ctx, body);
  }
  function visit(params) {
    ctx.mapEntry++; ctx.mapParams = new URLSearchParams({scope:'all',...params}); render();
  }
  return {maps, window, body, ctx, render, visit};
}

test('enriches a cached atlas with story assignments while preserving side objectives and explicit map bookmarks', async t => {
  const {maps, body, ctx, visit} = await setup(t, 'coverage');
  const tour = chapter('Tour');
  ctx.state.activeQuests = [tour.id, snapshot.quests.find(q => q.name === 'First in Line').id];
  assert.equal(maps.hasQuestMap(tour.id, 'regular', null, snapshot.quests), false);
  assert.equal(maps.hasQuestMap(tour.id, 'regular', null, data.quests, null, ctx.state), true);
  assert.equal(maps.hasQuestMap(snapshot.quests.find(q => q.name === 'First in Line').id), true);
  visit({quest:tour.id});
  assert.equal(body.querySelector('[data-qm-select="map"] option[selected]').textContent,'Ground Zero');
  visit({map:'ground-zero', quest:tour.id});
  assert.equal(body.querySelector('[data-qm-select="map"] option[selected]').textContent,'Ground Zero');
  assert.equal(body.querySelector('[data-qm-select="quest"] option[selected]').textContent,'Tour');
  assert.ok(body.querySelector('.qm-unplaced').textContent.includes('Escape Ground Zero'));
  assert.equal(body.querySelector('[data-qm-pin], [data-qm-area]'), null);
  visit({map:'ground-zero'});
  assert.ok(body.querySelector('.qm-quest[data-quest-kind="side"]'));
  assert.ok(body.querySelector('.qm-quest[data-quest-kind="story"]'));
  assert.deepEqual([...body.querySelectorAll('.qm-quest-select optgroup')].map(g => g.label), ['Story chapters','Side tasks']);
  // Replacing a mode's quest catalog must drop prior chapter positions and assignments.
  ctx.data = snapshot; visit({map:'ground-zero'});
  assert.equal(body.querySelector('.qm-quest[data-quest-kind="story"]'), null);
});

test('published story pins agree with known in-game landmarks on two independent map plans', async t => {
  const {body, ctx, visit} = await setup(t, 'anchors');
  for (const [name, slug, description, landmark, tolerance] of [
    ['They Are Already Here','shoreline','Repair the Sordi tower','Radio Tower',1],
    ['Falling Skies','woods',"Retrieve the plane's flight recorder",'Crash Site',1.2]
  ]) {
    const id = chapter(name).id;
    ctx.state.activeQuests = [id];
    visit({quest:id, map:slug});
    assert.ok(![...body.querySelectorAll('[data-qm-pin]')].some(p => p.getAttribute('aria-label').includes(description)));
    ctx.state.completedObjectives = {[id]:[name === 'Falling Skies' ? '68bdb2dca55fc9decb4551a2' : '68e3bb8a6e6d760057339232']};
    visit({quest:id, map:slug});
    const pin = [...body.querySelectorAll('[data-qm-pin]')].find(p => p.getAttribute('aria-label').includes(description));
    assert.ok(pin, name);
    const label = atlas.maps.find(m => m.slug === slug).labels.find(l => l.name === landmark);
    assert.ok(Math.abs(parseFloat(pin.style.left) - label.x) < tolerance, landmark);
    assert.ok(Math.abs(parseFloat(pin.style.top) - label.y) < tolerance, landmark);
  }
});

test('chapter links prefer verified geometry and The Ticket lists the correct Fence objectives per mode', async t => {
  for (const mode of ['regular', 'pve', 'seasonal']) {
    await t.test(mode, async sub => {
      const suffix = mode === 'regular' ? '' : '-' + mode;
      const raw = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot' + suffix + '.json.gz', import.meta.url))));
      const index = JSON.parse(await readFile(new URL('../public/data/quest-maps' + suffix + '.json', import.meta.url)));
      const catalog = withTaskCatalog(raw, reference);
      const {body, ctx, visit} = await setup(sub, 'direct-' + mode, index, catalog);
      const ticket = catalog.quests.find(q => q.kind === 'story' && q.name === 'The Ticket');
      ctx.state.activeQuests = [ticket.id];
      visit({map:'interchange',quest:ticket.id});
      assert.ok(!body.querySelector('[data-qm-objective="69247e3953de0941eff6df58"]'));
      ctx.state.storyChoices = {'ticket-offer':'accept', 'ticket-evidence-offer':'submit', 'ticket-evidence-delivery':'full'};
      ctx.state.completedObjectives = {[ticket.id]:['68ead7cf17dfeaf7227a5a66']};
      for (const [map, id, valid] of [
        ['interchange', '69247e3953de0941eff6df58', mode === 'pve'],
        ['woods', 'szepiz:wiki-the-ticket-1s27h1l', mode !== 'pve'],
      ]) {
        visit({map, quest:ticket.id});
        assert.equal(Boolean(body.querySelector(`[data-qm-objective="${id}"]`)), valid);
      }
    });
  }
});

test('story areas preserve their outline and optional branch progress instead of creating pinpoint locations', async t => {
  const {body, ctx, window, visit, render} = await setup(t, 'area');
  const batya = chapter('Batya');
  const outpost = batya.objectives.find(o => o.description === 'Locate the Carousel outpost');
  const original = outpost.points.find(p => p.map === 'Interchange' && p.kind === 'area');
  ctx.state.activeQuests = [batya.id];
  ctx.state.completedObjectives = {[batya.id]:['68dbe472fc1cbb19989a792e']};
  visit({map:'interchange',quest:batya.id});
  const areaForObjective = () => [...body.querySelectorAll('[data-qm-area]')].find(p => p.getAttribute('aria-label').includes(outpost.description));
  const area = areaForObjective();
  assert.equal(area.getAttribute('points').split(' ').length, original.pts.length);
  assert.equal(area.classList.contains('is-done'), false);
  assert.equal([...body.querySelectorAll('[data-qm-pin]')].some(p => p.getAttribute('aria-label').includes(outpost.description)), false);
  area.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}));
  assert.match(body.querySelector('.qm-picked').textContent, /Selected search area/);
  ctx.state.completedObjectives[batya.id] = [outpost.id]; render();
  assert.equal(areaForObjective(),undefined);
});

test('older atlases without a projection keep map-only entries and headings never become objectives', async t => {
  const oldAtlas = {...atlas, maps:atlas.maps.map(({worldToPercent, ...map}) => map)};
  const {maps, body, ctx, visit} = await setup(t, 'old-atlas', oldAtlas);
  const quest = {id:'chapter', kind:'story', name:'Chapter', objectives:[
    {id:'assigned', description:'Inspect the station', storyStepRequirements:[], maps:['Shoreline'], points:[{map:'Shoreline',kind:'pin',pts:[{x:0,z:0}]}]},
    {id:'heading', type:'section', description:'Section title', maps:['Shoreline']},
    {id:'unspecified', description:'Speak to a trader', maps:[]}
  ]};
  ctx.data = {...data, quests:[quest]}; ctx.state.activeQuests = [quest.id]; visit({quest:quest.id});
  assert.equal(maps.hasQuestMap(quest.id, 'regular', null, ctx.data.quests, ctx.availability,ctx.state), true);
  assert.equal(body.querySelector('[data-qm-select="map"] option[selected]').textContent,'Shoreline');
  assert.equal(body.querySelectorAll('.qm-unplaced [data-qm-objective]').length, 1);
  assert.equal(body.querySelector('[data-qm-pin], [data-qm-area]'), null);
});

test('unusable survey geometry keeps the named assignment without synthesizing a marker', async t => {
  const {body, ctx, visit} = await setup(t, 'invalid');
  const map = 'Shoreline';
  const broken = [
    {kind:'pin', pts:[{x:null,z:0}]},
    {kind:'pin', pts:[{x:1e10,z:1e10}]},
    {kind:'area', pts:[{x:0,z:0},{x:1,z:1}]}
  ];
  const quest = {id:'survey', kind:'story', name:'Survey', objectives:broken.map((shape,i) =>
    ({id:String(i), description:'Visit station ' + i, storyStepRequirements:[], maps:[map], points:[{map,...shape}]}))};
  ctx.data = {...data, quests:[quest]}; ctx.state.activeQuests = [quest.id]; visit({quest:quest.id});
  assert.equal(body.querySelectorAll('.qm-unplaced [data-qm-objective]').length, 3);
  assert.equal(body.querySelector('[data-qm-pin], [data-qm-area]'), null);
});

test('case recovery on Lighthouse disappears from pins, selected details and deep links after keeping the case', async t => {
  const {maps,body,ctx,visit,render} = await setup(t,'case-route');
  const ticket = chapter('The Ticket'), delivery = '67bc79ed0e70fe1ee20ca3eb';
  const handover = ticket.objectives.find(o => o.id === delivery);
  // Only keep the published delivery geometry so a chapter-level link has no fallback.
  ctx.data = {...data,quests:[{...ticket,objectives:[handover]}]};
  ctx.state.activeQuests = [ticket.id];
  ctx.state.storyChoices = {'falling-skies-case':'give-prapor'};
  ctx.state.completedObjectives = {[ticket.id]:['67bc79d9d5807d6fa5b18466']};
  visit({quest:ticket.id});
  const directMap = () => maps.hasQuestMap(ticket.id,'regular',null,ctx.data.quests,ctx.availability,ctx.state);
  assert.ok(directMap());
  assert.equal(body.querySelector('[data-qm-select="map"]').value,atlas.maps.find(m => m.slug === 'lighthouse').id);
  assert.ok(body.querySelector('[data-qm-objective="' + delivery + '"]'));
  assert.ok(body.querySelector('.qm-picked'));
  ctx.state.storyChoices = {'falling-skies-case':'keep-case'}; render();
  assert.equal(directMap(),false);
  assert.equal(body.querySelector('[data-qm-objective], .qm-picked, [data-qm-pin], [data-qm-area]'),null);
  visit({quest:ticket.id, map:'lighthouse'});
  assert.equal(body.querySelector('[data-qm-select="quest"]').value,'');
  assert.ok(!body.textContent.includes(handover.description));
  ctx.state.storyChoices = {'falling-skies-case':'give-prapor'}; visit({quest:ticket.id});
  assert.ok(directMap());
  assert.ok(body.querySelector('[data-qm-objective="' + delivery + '"]'));
});
