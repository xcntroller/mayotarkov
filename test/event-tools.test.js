import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { eventStatus } from '../src/event-catalog.js';
import { collectNeededItems, groupNeededItems, renderNeededItems, bindNeededItems } from '../src/needed-items.js';
import { renderOverview } from '../src/overview.js';
import { planSweep, renderSweep } from '../src/sweep.js';
import { matchesGoal, goalTags } from '../src/quest-labels.js';
import { traderProgress, traderUnlockQuest } from '../src/quest-milestones.js';
import { esc, icon } from '../src/ui.js';

const now = Date.parse('2026-10-29T12:00:00Z');
const opening = '2026-10-29T00:00:00Z', closing = '2026-10-30T00:00:00Z';
const jaeger = '5c0647fdd443bc2504c2d371';

function fixture() {
  const events = [
    {id:'open', name:'Autumn drill', startsAt:opening, endsAt:closing, modes:['regular']},
    {id:'past', name:'Last season', endsAt:opening, modes:['regular']},
    {id:'future', name:'Next season', startsAt:closing, modes:['regular']},
    {id:'undated', name:'Unconfirmed schedule', modes:['regular']},
    {id:'pve', name:'PvE drill', startsAt:opening, endsAt:closing, modes:['pve']},
  ];
  const objective = id => ({id,description:'Visit ' + id,type:'visit',maps:['Woods'],raid:{},
    itemNeeds:[{itemIds:['water'],role:'handover',count:1,foundInRaid:false}]});
  const side = {id:'side',name:'Ordinary errand',trader:'Jaeger',kind:'side',objectives:[objective('side-site')]};
  const quests = [side,...events.map(e => ({id:e.id, name:e.id + ' errand', kind:'event',eventId:e.id,eventName:e.name,
    trader:'Jaeger',objectives:[objective(e.id + '-site')],kappaRequired:true,lightkeeperRequired:true,
    traderUnlockRewards:[{stage:'finish',traderId:jaeger}]}))];
  quests.find(q => q.id === 'past').hasRaidFailureConditions = true;
  const availability = new Map(quests.map(q => [q.id,{status:'active',
    eventStatus:q.kind === 'event' ? eventStatus(events.find(e => e.id === q.eventId),now) : undefined}]));
  const state = {level:1,activeQuests:quests.map(q => q.id),trackedQuests:quests.map(q => q.id),completedQuests:[],completedObjectives:{}};
  return {data:{quests,events,source:{mode:'regular'},items:[{id:'water',name:'Water'}],crafts:[]},
    state,mode:'regular',availability,esc,icon};
}

test('only active, mode-matched event demands count, including in an expanded tracked-item breakdown', t => {
  t.mock.method(Date,'now',() => now);
  const ctx = fixture();
  const rows = collectNeededItems(ctx.data,ctx.state);
  assert.deepEqual(rows.map(r => r.quest.id),['side','open']);
  assert.equal(groupNeededItems(rows,{kind:'side'})[0].required,1);
  assert.deepEqual([...groupNeededItems(rows,{kind:'event',search:'autumn drill',scope:'tracked'})[0].quests],['open']);
  assert.deepEqual(collectNeededItems(ctx.data,ctx.state,Date.parse(closing)).map(r => r.quest.id),['side']);
  const body = new Window().document.body;
  body.innerHTML = renderNeededItems(ctx);
  bindNeededItems(ctx,body);
  body.querySelector('[data-ni-expand]').click();
  assert.match(body.textContent,/Event task · Autumn drill · Jaeger/);
  assert.doesNotMatch(body.textContent,/past errand|future errand|undated errand|pve errand/);
});

test('live event objectives appear in Sweep while previous events cannot constrain a raid', t => {
  t.mock.method(Date,'now',() => now);
  const ctx = fixture();
  const result = planSweep(ctx);
  assert.deepEqual(result.plans[0].rows.map(r => r.q.id).sort(),['open','side']);
  assert.equal(result.activeFailures.length,0);
  assert.match(renderSweep(ctx),/Event task · Autumn drill/);
  t.mock.method(Date,'now',() => Date.parse(closing));
  assert.deepEqual(planSweep(ctx).plans[0].rows.map(r => r.q.id),['side']);
});

test('Sweep treats the edition-waived Falling Skies step as fulfilled without writing an objective check', () => {
  const id = '68cbcdc4c964ab83cc0c928e', waiver = '68f3e4d558b556716299f8de';
  const chapter = {id,name:'Falling Skies',kind:'story',objectives:[
    {id:waiver,description:'Reach Prapor loyalty level 2'},
    {id:'visit',description:'Visit the site',type:'visit',maps:['Woods'],raidAction:'visit',storyStepRequirements:[[waiver]]},
  ]};
  const ctx = fixture();
  ctx.data.quests = [chapter];
  ctx.availability.set(id,{status:'active'});
  assert.equal(planSweep(ctx).plans.length,0);
  ctx.state.edition = 'prepare-for-escape';
  assert.deepEqual(planSweep(ctx).plans[0].rows.map(r => r.o.id),['visit']);
  assert.deepEqual(ctx.state.completedObjectives,{});
});

test('event activity and rewards do not change journal totals, permanent trader access or capstone labels', () => {
  const ctx = fixture();
  for (const q of ctx.data.quests) ctx.availability.get(q.id).status = 'completed';
  const body = new Window().document.body;
  body.innerHTML = renderOverview(ctx);
  const stats = Object.fromEntries([...body.querySelectorAll('.record-stats > div')].map(row => [row.firstElementChild.textContent,row.lastElementChild.textContent]));
  assert.equal(stats['Side tasks completed'],'1 / 1');
  assert.equal(stats['Side subtasks done'],'1 / 1');
  const events = ctx.data.quests.filter(q => q.kind === 'event');
  for (const field of ['activeQuests','completedQuests']) {
    assert.equal(traderProgress(ctx.data,{[field]:events.map(q => q.id)}).get(jaeger).accessible,false);
  }
  assert.equal(traderUnlockQuest('Jaeger',ctx.data),null);
  for (const q of events) {
    assert.equal(matchesGoal(q,'kappa'),false);
    assert.equal(matchesGoal(q,'lightkeeper'),false);
    assert.equal(goalTags(q),'');
  }
});

test('atlas excludes closed event pins and stale deep links, and labels a current map assignment without inventing a position', async t => {
  t.mock.method(Date,'now',() => now);
  const ctx = fixture();
  const map = {id:'woods',slug:'woods',name:'Woods',baseFloor:'base',image:'/woods.svg',width:400,height:400,
    locations:[{questId:'past',objectiveId:'past-site',x:10,y:15},{questId:'side',objectiveId:'side-site',x:40,y:40}]};
  t.mock.method(globalThis,'fetch',async () => ({ok:true,json:async () => ({maps:[map],mode:'regular'})}));
  const maps = await import('../src/maps.js?' + encodeURIComponent(t.name));
  await maps.loadMaps();
  let saved;
  Object.assign(ctx,{mapEntry:1,mapParams:new URLSearchParams('map=woods&scope=all&quest=past'),setMapParams:params => {saved = params;}});
  const body = new Window().document.body;
  body.innerHTML = maps.renderMaps(ctx);
  maps.bindMaps(ctx,body);
  assert.equal(saved.quest,'');
  assert.equal(maps.hasQuestMap('past','regular',null,ctx.data.quests,ctx.availability),false);
  assert.equal(maps.hasQuestMap('open','regular',null,ctx.data.quests,ctx.availability),true);
  assert.match(body.querySelector('[data-qm-quest="open"]').textContent,/Event task · Autumn drill/);
  assert.deepEqual([...body.querySelectorAll('optgroup[label="Event tasks"] option')].map(o => o.value),['open']);
  assert.deepEqual([...body.querySelectorAll('[data-qm-pin]')].map(b => b.getAttribute('aria-label')),['Ordinary errand · Visit side-site']);
});
