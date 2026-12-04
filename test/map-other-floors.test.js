import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { esc, icon } from '../src/ui.js';

const point = (questId,objectiveId,x,y,floorIds) => ({questId,objectiveId,x,y,floorIds});
const points = [
  point('alpha','lobby',30,40,['base']),
  point('alpha','office',30,40,['upper']),
  point('bravo','register',30,40,['upper']),
  {...point('alpha','archive',30,40,['lower']),vertices:[{x:25,y:35},{x:35,y:35},{x:30,y:45}]},
  point('bravo','floor-not-surveyed',60,50,[]),
  point('alpha','unrecognized-floor',60,60,['removed']),
  point('alpha','stairwell',75,75,['base','upper']),
  point('locked','closed-room',80,70,['upper']),
  point('unconfirmed','secret',90,70,['upper']),
  point('alpha','out-of-bounds',140,15,['upper']),
  {...point('alpha','small-search-area',80,70,['base']),vertices:[{x:79,y:69},{x:81,y:69},{x:80,y:71}]},
];
const index = id => points.findIndex(p => p.objectiveId === id);
const map = {
  id:'ground-zero',slug:'ground-zero',name:'Ground Zero',baseFloor:'base',width:600,height:400,image:'/base.svg',
  floors:[{id:'lower',name:'Basement',image:'/lower.svg'},{id:'base',name:'Ground level',image:'/base.svg'},{id:'upper',name:'Office floor',image:'/upper.svg'}],
  locations:points,unpositioned:[{questId:'alpha',objectiveId:'visit',kind:'quest-map'}],
};
const statuses = new Map([['alpha','available'],['bravo','active'],['locked','blocked'],['unconfirmed','needs-confirmation']].map(([id,status])=>[id,{status}]));
const quests = [...statuses.keys()].map(id => ({
  id, name:id, objectives:[...points.filter(p => p.questId === id).map(p=>({id:p.objectiveId,description:p.objectiveId})),{id:'visit',description:'Visit an unpositioned objective'}],
}));
async function mount(t) {
  const ui = await import('../src/maps.js?other-floors=' + encodeURIComponent(t.name));
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({mode:'regular',maps:[map]})}));
  await ui.loadMaps();
  const window = new Window(), body = window.document.body;
  t.after(() => window.happyDOM.close());
  let url;
  const ctx = {data:{quests},state:{trackedQuests:[],completedQuests:[],completedObjectives:{}},availability:statuses,esc,icon,mapEntry:0,
    setMapParams:params => {url = params;}};
  function visit(query) {
    ctx.mapEntry++;
    ctx.mapParams = new URLSearchParams(query);
    body.innerHTML = ui.renderMaps(ctx);
    ui.bindMaps(ctx,body);
  }
  visit('map=ground-zero&floor=base&scope=all');
  const el = selector => body.querySelector(selector);
  const marker = (name, attribute='data-qm-other-floor') => el('[' + attribute + '="' + index(name) + '"]');
  const previews = () => [...body.querySelectorAll('[data-qm-other-floor]')].map(button => points[Number(button.dataset.qmOtherFloor)].objectiveId).sort();
  return {el,body,marker,previews,visit,url:() => url};
}

test('one preview per position and destination floor preserves the native pin and opens the actual destination marker', async t => {
  const {el,body,marker,previews,visit,url} = await mount(t);
  assert.deepEqual(previews(),['archive','closed-room','office']);
  assert.ok(marker('lobby','data-qm-pin'));
  const upper = marker('office');
  const basement = marker('archive');
  for (const [button,floor] of [[upper,'Office floor'],[basement,'Basement']]) {
    assert.equal(button.tagName,'BUTTON');
    assert.equal(button.type,'button');
    assert.ok(button.classList.contains('qm-other-floor-pin'));
    assert.ok(button.getAttribute('aria-label').includes(floor));
    assert.ok(button.classList.contains('is-coincident'));
  }
  const offset = button => ['--qm-other-x','--qm-other-y'].map(property => parseFloat(button.style.getPropertyValue(property)));
  const positions = [offset(upper),offset(basement)];
  assert.ok(positions.every(xy => xy.every(Number.isFinite) && xy.some(n => n !== 0)));
  assert.notDeepEqual(positions[0],positions[1]);
  const lobby = marker('lobby','data-qm-pin');
  assert.deepEqual([lobby.style.left,lobby.style.top],['30%','40%']);
  // These three destinations project to the same X/Y. The ground pin still selects the lobby.
  lobby.click();
  assert.equal(el('[data-qm-select="floor"]').value,'base');
  assert.match(el('.qm-picked').textContent,/lobby/);
  el('[data-qm-camera="in"]').click(); el('[data-qm-camera="in"]').click();
  const zoom = el('.qm-zoom').textContent;
  marker('office').click();
  assert.equal(url().floor,'upper');
  assert.equal(el('.qm-sheet img').getAttribute('src'),'/upper.svg');
  assert.equal(el('.qm-zoom').textContent,zoom);
  const actualPin = marker('office','data-qm-pin');
  assert.ok(actualPin.classList.contains('is-selected'));
  assert.equal(actualPin,body.ownerDocument.activeElement);
  assert.match(el('.qm-picked').textContent,/office/);
  el('[data-qm-cycle]').click();
  assert.match(el('.qm-picked').textContent,/register/);
  // A shared area spanning this floor and the starting floor gets no extra preview.
  assert.ok(marker('stairwell','data-qm-pin')); assert.equal(marker('stairwell'),null);
  assert.equal(marker('floor-not-surveyed'),null); assert.equal(marker('unrecognized-floor'),null);
  assert.ok(marker('lobby')); assert.equal(marker('office'),null);
  marker('archive').click();
  assert.equal(url().floor,'lower');
  assert.equal(el('.qm-zoom').textContent,zoom);
  const actualArea = marker('archive','data-qm-area');
  assert.ok(actualArea.classList.contains('is-selected'));
  assert.equal(actualArea,body.ownerDocument.activeElement);
  assert.match(el('.qm-picked').textContent,/Selected search area/);
  visit(new URLSearchParams(url()));
  assert.equal(el('[data-qm-select="floor"]').value,'lower');
});

test('other-floor clusters highlight for each contributing quest and preserve scope across old layer links', async t => {
  const {el,marker,previews,visit} = await mount(t);
  for (const q of ['alpha','bravo']) {
    el('[data-qm-quest="' + q + '"] summary').focus();
    assert.ok(marker('office').classList.contains('is-quest-highlighted'),q);
    assert.equal(marker('archive').classList.contains('is-quest-highlighted'),q === 'alpha');
  }
  visit('map=ground-zero&scope=active');
  assert.deepEqual(previews(),['register']);
  visit('map=ground-zero&scope=available');
  assert.deepEqual(previews(),['archive','office']);
  visit('map=ground-zero&scope=all&quest=locked&floor=base');
  assert.deepEqual(previews(),['closed-room']);
  for (const layer of ['extracts','locks']) {
    visit('map=ground-zero&scope=all&quest=locked&floor=base&layer=' + layer);
    assert.deepEqual(previews(),['closed-room']);
    assert.ok(el('.qm-extract-directory'));
    assert.equal(el('[data-qm-layer]'),null);
  }
  visit('map=ground-zero&scope=tracked');
  assert.deepEqual(previews(),[]);
  assert.equal(el('[data-qm-jump]'),null);
});

test('a lone other-floor hint leaves the center of the native search polygon free', async t => {
  const {el,marker,url} = await mount(t);
  const preview = marker('closed-room');
  const area = marker('small-search-area','data-qm-area');
  assert.ok(area);
  assert.ok(preview.classList.contains('is-coincident'));
  const offset = ['--qm-other-x','--qm-other-y'].map(property => parseFloat(preview.style.getPropertyValue(property)));
  assert.ok(offset.every(Number.isFinite) && offset.some(n => n !== 0));
  area.dispatchEvent(new area.ownerDocument.defaultView.MouseEvent('click',{bubbles:true}));
  assert.match(el('.qm-picked').textContent,/small-search-area/);
  assert.equal(el('[data-qm-select="floor"]').value,'base');
  marker('closed-room').click();
  assert.equal(url().floor,'upper');
  assert.match(el('.qm-picked').textContent,/closed-room/);
});
