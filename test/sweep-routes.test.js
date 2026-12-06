import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { bindSweep, planSweep, renderSweep, sweepTime } from '../src/sweep.js';
import { icon } from '../src/ui.js';

async function catalog(mode) {
  const suffix = mode === 'regular' ? '' : '-' + mode;
  return JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot' + suffix + '.json.gz',import.meta.url))));
}
function session(data,quests) {
  const state = {level:42,activeQuests:quests.map(q => q.id),trackedQuests:[]};
  return {data,state,availability:new Map(quests.map(q => [q.id,{status:'active'}])),icon};
}
const street = 'Streets of Tarkov';
const rowNames = plan => plan.rows.map(row => row.q.name);

test('real PvE guard protection and boss-hunting are separately selectable, while any-target work remains on both routes',async t => {
  const data = await catalog('pve');
  const names = ['Create a Distraction - Part 2 [PVE ZONE]','The Huntsman Path - Crooked Cop','The Huntsman Path - Big Game','District Patrol'];
  const quests = names.map(name => data.quests.find(q => q.name === name));
  const ctx = session(data,quests);
  const model = planSweep(ctx,false);
  const safe = model.plans.find(p => p.map === street);
  assert.deepEqual(new Set(rowNames(safe)),new Set([names[0],names[3]]));
  const alt = model.alternatives.get(street).find(p => rowNames(p).includes(names[1]));
  assert.deepEqual(new Set(rowNames(alt)),new Set(names.slice(1)));
  assert.equal(alt.risks[0].protectedQuest,quests[0]);
  assert.match(alt.risks[0].trigger,/Hitting Kaban \/ Kollontay/);
  const win = new Window(), root = win.document.body;
  t.after(() => win.happyDOM.close());
  t.mock.method(globalThis,'fetch',async () => { throw Error('offline'); });
  const saved = [];
  ctx.saveRaidPlan = plan => saved.push(plan);
  ctx.rerender = () => { root.innerHTML=renderSweep(ctx); bindSweep(ctx,root); };
  ctx.rerender();
  const option = [...root.querySelectorAll('[data-sweep-route]')].find(el => /may fail/.test(el.textContent));
  assert.ok(option);
  option.click();
  const selected = root.querySelector('[data-sweep-route][aria-pressed=true]');
  assert.equal(win.document.activeElement,selected);
  assert.match(root.querySelector('.sw-caution').textContent,/Quests at risk/);
  let checklist;
  t.mock.method(win.navigator.clipboard,'writeText',async value=>{checklist=value;});
  root.querySelector('[data-copy-raid-checklist]').click();
  await Promise.resolve();
  assert.match(checklist,/Hitting Kaban \/ Kollontay on Streets of Tarkov may fail Create a Distraction/);
  assert.match(checklist,/The Huntsman Path - Crooked Cop/);
  root.querySelector('[data-save-raid-plan]').click();
  assert.deepEqual(new Set(rowNames(saved[0])),new Set(names.slice(1)));
  assert.deepEqual(ctx.state.activeQuests,quests.map(q => q.id));
  root.querySelector('[data-sweep-route=""]').click();
  assert.match(root.querySelector('.sw-list').textContent,/Create a Distraction/);
  assert.doesNotMatch(root.querySelector('.sw-list').textContent,/Crooked Cop/);
  // An offer that hasn't been accepted can be left for later without failing it.
  ctx.availability.set(quests[0].id,{status:'available'});
  const unaccepted = planSweep(ctx);
  const primary = unaccepted.plans.find(p => p.map === street);
  assert.deepEqual(new Set(rowNames(primary)),new Set(names.slice(1)));
  assert.ok(!primary.risks.length);
  assert.ok(unaccepted.alternatives.get(street).some(p => rowNames(p).includes(names[0]) && !p.risks.length));
});

for (const mode of ['regular','pve','seasonal']) {
  test(mode + ' shows melee options only when a final Slaughterhouse objective needs one',async () => {
    const data = await catalog(mode);
    const q = data.quests.find(q => q.name === 'Slaughterhouse');
    const ctx = session(data,[q]);
    const win = new Window(), body=win.document.body;
    try {
      body.innerHTML=renderSweep(ctx);
      const gear = body.querySelector('[data-sweep-group="equip"]');
      const choices = gear.querySelector('details');
      assert.ok(!choices.open);
      assert.match(choices.querySelector('summary').textContent,/Choose from \d+ melee weapons/i);
      const bayonet = gear.querySelector('[data-sweep-item="54491bb74bdc2d09088b4567"]');
      assert.ok(bayonet && choices.contains(bayonet));
      assert.match(gear.querySelector('small').textContent,/Slaughterhouse.*Eliminate Scavs with melee weapons/);
      const plain = data.quests.find(q => q.name === 'The Huntsman Path - Big Game');
      body.innerHTML = renderSweep(session(data,[plain]));
      assert.equal(body.querySelector('[data-sweep-group="equip"]'),null);
      assert.doesNotMatch(body.textContent,/FULCRUM/i);
      const bosses = data.quests.filter(q => ['The Huntsman Path - Big Game','The Huntsman Path - Crooked Cop'].includes(q.name));
      const bossPlan = planSweep(session(data,bosses),false).plans.find(p=>p.map===street);
      assert.equal(new Set(rowNames(bossPlan)).size,2);
      assert.equal(bossPlan.risks.length,0);
    } finally { await win.happyDOM.close(); }
  });
}

test('overlapping restricted hours or weapons narrow the published options without discarding safe work', () => {
  const guard = {id:'g',name:'Guard',kind:'side',hasRaidFailureConditions:true,raidFailureRules:[
    {type:'shoot',maps:['Woods'],raid:{targetIds:['boss'],targets:['Boss'],shotType:'hit',time:{from:8,to:18},weaponIds:['w1']}},
  ],objectives:[]};
  const action = {id:'a',name:'Boss',kind:'side',objectives:[{id:'one',type:'shoot',maps:['Woods'],description:'Boss with a rifle',
    raid:{targetIds:['boss'],weaponIds:['w1'],shotType:'kill',time:{from:15,to:21}}}]};
  const ctx = session({quests:[guard,action],items:[]},[guard,action]);
  const plan = planSweep(ctx,false).plans[0];
  assert.ok(plan.rows.length);
  assert.equal(sweepTime(plan.rows,plan),'18:00–21:00');
});

test('Know Your Place appears as one sourced linked raid outside the single-map rankings in each mode',async () => {
  for (const mode of ['regular','pve','seasonal']) {
    const data = await catalog(mode);
    const q = data.quests.find(q => q.name === 'Know Your Place!');
    const ctx = session(data,[q]);
    const model = planSweep(ctx,false);
    assert.equal(model.plans.length,0);
    assert.equal(model.held.length,0);
    assert.deepEqual(model.linkedRuns.map(r => [r.quest.name,r.route.from,r.route.to]),[[q.name,'Streets of Tarkov','Interchange']]);
    // A previous check does not establish that the current raid did its first leg.
    ctx.state.completedObjectives = {[q.id]:[q.objectives[0].id]};
    assert.match(renderSweep(ctx),/Eliminate 5 targets on Streets of Tarkov[^<]+same raid/);
  }
});

test('two active restrictions covering different acceptable targets produce two separately explained choices',() => {
  const makeGuard = (id,target) => ({id,name:id,objectives:[],hasRaidFailureConditions:true,
    raidFailureRules:[{id:'rule-' + id,type:'shoot',maps:['Woods'],raid:{targetIds:[target],targets:[target],shotType:'hit'}}]});
  const action = {id:'hunt',name:'Hunt',objectives:[{id:'hunt',type:'shoot',maps:['Woods'],raid:{targetIds:['a','b'],shotType:'kill'}}]};
  const quests = [makeGuard('protect A','a'),makeGuard('protect B','b'),action];
  const model = planSweep(session({quests,items:[]},quests),false);
  assert.equal(model.plans.length,0);
  const routes = model.alternatives.get('Woods');
  assert.equal(routes.length,2);
  assert.deepEqual(routes.map(r => r.risks.map(c => c.protectedQuest.id)).sort(),[['protect A'],['protect B']]);
  assert.equal(new Set(routes.map(r => r.routeId)).size,2);
});

test('native mod bundles require both attachments and a discarded objective cannot leak its weapon into preparation',async () => {
  const data = await catalog('pve');
  const q = data.quests.find(q => q.name === 'Job for a Patriot');
  const ctx = session(data,[q]);
  const win = new Window(),body=win.document.body;
  try {
    body.innerHTML=renderSweep(ctx);
    const equip = body.querySelector('[data-sweep-group="equip"]');
    assert.match(equip.textContent,/Weapon attachment.*Valday PS-320.*\+.*AK-12 5.45x39 sound suppressor/s);
    assert.match(equip.textContent,/Job for a Patriot/);
    const other = {id:'unarmed',name:'Survey',objectives:[{id:'visit',description:'Visit the camp',type:'visit',maps:['Woods'],raid:{}}]};
    const gun = {id:'gun',name:'Outside pickup',objectives:[
      {id:'pickup',type:'findQuestItem',questItemId:'box',maps:['Customs'],raid:{}},
      {id:'pending',type:'plantQuestItem',questItemId:'box',maps:['Woods'],raid:{weaponIds:['Bayonet']}},
    ]};
    const local = session({quests:[other,gun],items:[{id:'Bayonet',name:'Bayonet'}]},[other,gun]);
    const plan = planSweep(local,false).plans.find(p => p.map === 'Woods');
    assert.ok(!plan.choices.weapon);
    assert.deepEqual(rowNames(plan),['Survey']);
  } finally { await win.happyDOM.close(); }
});

test('mapped held objectives can be sent to the map when no verified plan exists',t => {
  const q = {id:'quest',name:'Held quest',objectives:[{id:'step',type:'visit',description:'Locate a place',maps:['Woods'],raid:{unverified:true}}]};
  const ctx = session({quests:[q],items:[],source:{mode:'pve'}},[q]);
  const win = new Window(), root = win.document.body;
  t.after(() => win.happyDOM.close());
  t.mock.method(globalThis,'fetch',async () => { throw Error('offline'); });
  let opened;
  ctx.openMap = (...args) => { opened = args; };
  root.innerHTML = renderSweep(ctx);
  bindSweep(ctx,root);
  const button = root.querySelector('[data-sweep-map-selection]');
  assert.equal(button.disabled,true);
  root.querySelector('[data-sweep-held] [data-sweep-verify]').click();
  assert.equal(button.disabled,false);
  button.click();
  assert.deepEqual(opened,['Woods','playable',['!quest/step']]);
  root.querySelector('[data-sweep-clear]').click();
  assert.equal(button.disabled,true);
  assert.equal(root.querySelector('[data-sweep-verify]').checked,false);
});
