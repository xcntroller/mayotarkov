import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { esc, icon } from '../src/ui.js';

async function mount(t, name) {
  const maps = await import('../src/maps.js?highlight-test=' + name);
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const body = window.document.body;
  const map = {
    id:'ground-zero', slug:'ground-zero', name:'Ground Zero', width:600, height:600, image:'/base.svg',
    baseFloor:'base', floors:[{id:'base', name:'Ground', image:'/base.svg'}, {id:'upper', name:'Upper', image:'/upper.svg'}],
    worldToPercent:[1, 0, 0, 0, 1, 0],
    locations:[
      {questId:'alpha', objectiveId:'meeting', x:30, y:40, floorIds:['base']},
      {questId:'alpha', objectiveId:'office', x:70, y:80, floorIds:['base']},
      {questId:'story', objectiveId:'contact', x:30, y:40, floorIds:['base']},
      {questId:'story', objectiveId:'pickup', x:20, y:10, floorIds:['base']},
      {questId:'story', objectiveId:'stairs', x:20, y:70, floorIds:['upper']},
    ],
    unpositioned:[{questId:'unplaced', objectiveId:'await', kind:'quest-map'}],
  };
  const names = (...ids) => ids.map(id => ({id, description:id}));
  const quests = [
    {id:'alpha', name:'Alpha task', kind:'side', objectives:names('meeting', 'office')},
    {id:'story', name:'Story chapter', kind:'story', objectives:[
      ...names('contact', 'pickup', 'stairs').map(o => ({...o,storyStepRequirements:[]})),
      {id:'search', description:'Search the area', storyStepRequirements:[], maps:['Ground Zero'],
        points:[{map:'Ground Zero', kind:'area', pts:[{x:10,z:30}, {x:20,z:30}, {x:14,z:49}]}]},
    ]},
    {id:'unplaced', name:'Unplaced task', kind:'side', objectives:names('await')},
  ];
  t.mock.method(globalThis, 'fetch', async () => ({ok:true, json:async () => ({maps:[map]})}));
  await maps.loadMaps();
  const syncs = [];
  const ctx = {data:{quests}, state:{activeQuests:['story'], trackedQuests:[], completedQuests:[], completedObjectives:{}}, esc, icon,
    mapEntry:1, mapParams:new URLSearchParams('map=ground-zero&scope=all'), setMapParams:params => syncs.push(params)};
  body.innerHTML = maps.renderMaps(ctx);
  maps.bindMaps(ctx, body);
  const el = selector => body.querySelector(selector);
  function pointer(target, type, relatedTarget = null, pointerType = 'mouse') {
    target.dispatchEvent(new window.PointerEvent(type, {bubbles:true, relatedTarget, pointerType}));
  }
  const highlighted = () => [...body.querySelectorAll('.qm-sheet .is-quest-highlighted')]
    .map(marker => marker.dataset.qmOtherFloor ? 'floor-' + marker.dataset.qmOtherFloor : marker.dataset.qmPin ?? 'area').sort();
  return {el, pointer, highlighted, syncs};
}

test('hover highlights every visible position for the sidebar quest including shared pins and search areas', async t => {
  const {el, pointer, highlighted, syncs} = await mount(t, 'hover');
  el('[data-qm-pin="1"]').click();
  el('[data-qm-camera="in"]').click();
  const sheet = el('.qm-sheet');
  // Clicking the other task's marker already redrew the atlas. Each preview transition
  // should still reach the current sheet exactly once.
  const toggles = t.mock.method(sheet.classList, 'toggle');
  const camera = el('.qm-canvas').style.cssText;
  const previousSyncs = syncs.length;
  const heading = el('[data-qm-quest="story"] summary strong');
  const objective = el('[data-qm-objective="pickup"] strong');
  pointer(heading, 'pointerover');
  // The shared pin is indexed by the other quest. The upper-floor location stays a preview on this floor.
  assert.deepEqual(highlighted(), ['0', '3', 'area', 'floor-4']);
  pointer(heading, 'pointerout', objective);
  pointer(objective, 'pointerover', heading);
  assert.deepEqual(highlighted(), ['0', '3', 'area', 'floor-4']);
  assert.equal(toggles.mock.callCount(), 1);
  assert.ok(sheet.classList.contains('has-quest-highlight'));
  assert.equal(el('[data-qm-pin="4"]'), null);
  assert.ok(el('[data-qm-other-floor="4"]').classList.contains('is-quest-highlighted'));
  assert.equal(el('[data-qm-pin="1"]').getAttribute('aria-pressed'), 'true');
  assert.equal(el('.qm-picked h3').textContent, 'Alpha task');
  assert.equal(el('.qm-sheet'), sheet);
  assert.equal(el('.qm-canvas').style.cssText, camera);
  assert.equal(syncs.length, previousSyncs);
  pointer(objective, 'pointerout', el('.qm-canvas'));
  assert.deepEqual(highlighted(), []);
  assert.equal(toggles.mock.callCount(), 2);
  assert.equal(sheet.classList.contains('has-quest-highlight'), false);
  assert.equal(el('[data-qm-pin="1"]').getAttribute('aria-pressed'), 'true');
});

test('keyboard focus previews a sidebar quest, while touch and list-only objectives leave the map intact', async t => {
  const {el, pointer, highlighted} = await mount(t, 'focus');
  const card = el('[data-qm-quest="story"]');
  card.open = true;
  const summary = card.querySelector('summary');
  pointer(summary, 'pointerover', null, 'touch');
  assert.deepEqual(highlighted(), []);
  summary.focus();
  assert.deepEqual(highlighted(), ['0', '3', 'area', 'floor-4']);
  const jump = card.querySelector('[data-qm-jump="3"]');
  jump.focus();
  assert.deepEqual(highlighted(), ['0', '3', 'area', 'floor-4']);
  el('[data-qm-select="floor"]').focus();
  assert.deepEqual(highlighted(), []);
  const markerCount = el('.qm-sheet').querySelectorAll('[data-qm-pin], [data-qm-area], [data-qm-other-floor]').length;
  const unplaced = el('[data-qm-quest="unplaced"] summary');
  pointer(unplaced, 'pointerover');
  assert.deepEqual(highlighted(), []);
  assert.equal(el('.qm-sheet').querySelectorAll('[data-qm-pin], [data-qm-area], [data-qm-other-floor]').length, markerCount);
  assert.ok(el('[data-qm-quest="unplaced"] .qm-unplaced'));
  assert.equal(el('[data-qm-quest="unplaced"] [data-qm-jump]'), null);
  assert.equal(el('.qm-picked'), null);
});
