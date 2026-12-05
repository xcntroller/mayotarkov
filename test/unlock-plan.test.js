import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { planUnlock, unlockLink } from '../src/unlock-goals.js';
import { renderUnlockPlan, bindUnlockPlan, normalizeUnlockGoal } from '../src/unlock-plan.js';
import { questAvailability } from '../src/availability.js';
import { traderProgress } from '../src/quest-milestones.js';
import { planSweep, renderSweep, bindSweep } from '../src/sweep.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { MODES, snapshotFile } from '../src/modes.js';
import { icon } from '../src/ui.js';
import chapters from '../src/story-chapters.json' with {type:'json'};

const therapist = '54cb57776803fa99248b456e', jaeger = '5c0647fdd443bc2504c2d371';
const quest = (id,more={}) => ({id,name:id,kind:'side',trader:'Therapist',level:1,faction:'Any',gates:{minimumLevel:1},objectives:[],...more});
const visit = (id,map,raid={}) => ({id,type:'visit',description:id,maps:[map],raid});
const requires = (id,statuses=['complete']) => ({id,statuses});
const tiers = {name:'Therapist',levels:[{level:1,requiredPlayerLevel:1,requiredReputation:0,requiredCommerce:0},{level:2,requiredPlayerLevel:5,requiredReputation:.6,requiredCommerce:0}]};
const state = {level:10,edition:'standard',faction:'USEC'};
const goal = id => ({kind:'quest',id});
function context(quests, profile = {}, extra = {}) {
  const data = {source:{mode:'regular'},quests,items:[],traderLoyalty:{[therapist]:tiers},...extra};
  return forData(data,profile);
}
function forData(data,profile) {
  const current = {...state,...profile};
  const progress = traderProgress(data,current);
  return {data,state:current,mode:data.source.mode,traderProgress:progress,availability:questAvailability(data,current,Date.now(),progress),icon};
}

test('planning a quest traverses exact required states and keeps acceptance separate from completion', () => {
  const ctx = context([
    quest('target',{requirements:[requires('a'),requires('b',['active','complete'])]}),
    quest('a',{requirements:[requires('c')]}),quest('b'),quest('c'),
  ],{activeQuests:['c']});
  const result = planUnlock(ctx,goal('target'));
  assert.equal(result.status,'in-progress');
  assert.deepEqual([...result.sweepTargets.keys()],['c']);
  assert.ok(result.steps.some(s => s.label === 'Complete c' && s.detail.includes('a')));
  assert.ok(result.steps.some(s => s.label === 'Accept b' && s.detail.includes('target')));
  const ready = planUnlock(forData(ctx.data,{completedQuests:['a','b']}),goal('target'));
  assert.equal(ready.status,'ready');
  assert.equal(ready.sweepTargets.size,0);
});

test('exclusions, conflicting faction, ended events and unlisted references do not create an achievable raid route', () => {
  const q = quest('branch',{requirements:[requires('work')],gates:{minimumLevel:1,excludes:[requires('other')]}});
  const base = [q,quest('work'),quest('other'),quest('bear',{faction:'BEAR'}),quest('gap',{requirements:[requires('unlisted')]}),
    quest('past',{kind:'event',eventId:'run'})];
  const ctx = context(base,{completedQuests:['other'],activeQuests:['past']},{events:[{id:'run',modes:['regular'],startsAt:'2020-01-01',endsAt:'2020-01-10'}]});
  for (const id of ['branch','bear','past']) {
    const plan = planUnlock(ctx,goal(id));
    assert.equal(plan.status,'unavailable');
    assert.equal(plan.sweepTargets.size,0);
    assert.ok(plan.steps.length);
  }
  assert.match(planUnlock(ctx,goal('branch')).steps[0].label,/must not be completed/);
  assert.equal(planUnlock(ctx,goal('gap')).status,'needs-confirmation');
  assert.equal(planUnlock(ctx,goal('gone')).status,'unavailable');
});

test('published unlock waits preserve a recheck time, uncertain prerequisites and cycles terminate', () => {
  const now = Date.now(), c = quest('countdown',{requirements:[requires('first')],gates:{minimumLevel:1,delayMin:3600,delayMax:7200}});
  const ctx = context([c,quest('first'),quest('a',{requirements:[requires('b')]}),quest('b',{requirements:[requires('a')]})],
    {completedQuests:['first'],questCompletedAt:{first:now}});
  const timed = planUnlock(ctx,goal('countdown'));
  assert.ok(timed.requirements.some(r => r.detail.includes('Recheck')));
  assert.equal(timed.sweepTargets.size,0);
  assert.equal(planUnlock(ctx,goal('a')).status,'needs-confirmation');
});

test('a trade goal shows current standing, real alternative quest rewards and access, leaving stale offers inspectable', () => {
  const buy = {vendor:'Therapist',traderId:therapist,level:2,taskUnlock:'license',unlockStages:['finish']};
  const item = {id:'item',name:'Medical item',buyOffers:[buy,{vendor:'Jaeger',traderId:jaeger,level:2}]};
  const opt = quest('work',{traderStandingRewards:[{stage:'finish',value:.2,traderId:therapist}]});
  const target = {kind:'purchase',id:'item',level:2,traderId:therapist,questId:'license'};
  const ctx = context([opt,quest('license')],{activeQuests:['work']},{items:[item]});
  const result = planUnlock(ctx,target);
  assert.equal(result.status,'in-progress');
  assert.ok(result.requirements.some(r => r.label === 'Therapist standing 0.60' && r.detail === 'Recorded 0.00'));
  assert.ok(result.steps.some(s => s.label === 'Standing option · work'));
  assert.deepEqual(new Set(result.sweepTargets.keys()),new Set(['license','work']));
  assert.equal(result.alternatives[0].vendor,'Jaeger');
  assert.equal(planUnlock(forData(ctx.data,{traderLevels:{[therapist]:2},completedQuests:['license']}),target).status,'ready');
  assert.equal(planUnlock(ctx,{...target,questId:'changed'}).status,'unavailable');
  assert.equal(normalizeUnlockGoal({...target,level:'2'}),null);
  assert.deepEqual(normalizeUnlockGoal({...target,untrusted:'field'}),target);
});

test('pinned goal adapts the map and compatible weapon choice without relaxing failure protections or changing standard ranking', () => {
  const site = {id:'protected-site',map:'Woods',name:'Protected site'};
  const rifle = {weaponIds:['rifle'],zones:[site]}, pistol = {weaponIds:['pistol']};
  const quests = [
    quest('target',{requirements:[requires('priority')]}),quest('priority',{objectives:[visit('go','Woods',rifle)]}),
    quest('ordinary',{objectives:[visit('one','Woods',pistol),visit('two','Woods',pistol)]}),
    quest('many',{objectives:[visit('x','Customs'),visit('y','Customs'),visit('z','Customs')]}),
  ];
  const profile = {activeQuests:['priority','ordinary','many']};
  assert.equal(planSweep(context(quests,profile)).plans[0].map,'Customs');
  const chosen = planSweep(context(quests,{...profile,unlockGoal:goal('target')}));
  assert.equal(chosen.plans[0].map,'Woods');
  assert.equal(chosen.plans[0].goalCount,1);
  assert.deepEqual(chosen.plans[0].rows.map(r => r.o.id),['go']);
  const hazard = quest('hazard',{hasRaidFailureConditions:true,raidFailureRules:[{type:'visit',maps:['Woods'],raid:{zones:[site]}}]});
  const protectedRun = planSweep(context([...quests,hazard],{...profile,activeQuests:[...profile.activeQuests,'hazard'],unlockGoal:goal('target')}));
  assert.equal(protectedRun.plans[0].map,'Customs');
  assert.equal(protectedRun.plans[0].goalCount,0);
  assert.deepEqual(protectedRun.plans.find(p => p.map === 'Woods').rows.map(row => row.o.id),['one','two']);
  assert.ok(protectedRun.alternatives.get('Woods').some(route => route.goalCount && route.risks[0]?.protectedQuest === hazard));
});

test('preview, search and explicit pin/replace/unpin respect read-only characters and the current route',async () => {
  const window = new Window(), box = window.document.createElement('main');
  window.document.body.append(box);
  const ctx = context([quest('one'),quest('two')],{unlockGoal:goal('one')});
  ctx.unlockParams = new URLSearchParams({quest:'two'});
  ctx.rerender = () => { box.innerHTML = renderUnlockPlan(ctx); bindUnlockPlan(ctx,box); };
  ctx.update = patch => { Object.assign(ctx.state,patch); ctx.rerender(); };
  ctx.rerender();
  assert.equal(box.querySelector('[data-pin-unlock]').textContent,'Replace pinned goal');
  assert.deepEqual(ctx.state.unlockGoal,goal('one'));
  box.querySelector('[data-pin-unlock]').click();
  assert.deepEqual(ctx.state.unlockGoal,goal('two'));
  assert.match(box.querySelector('.up-kicker').textContent,/Pinned/);
  box.querySelector('[data-unpin-unlock]').click();
  assert.equal(ctx.state.unlockGoal,null);
  const input = box.querySelector('[data-unlock-search]');
  input.value = 'two'; input.dispatchEvent(new window.Event('input'));
  assert.deepEqual([...box.querySelectorAll('[data-unlock-results] a')].map(a=>a.getAttribute('href')),[unlockLink(goal('two'))]);
  ctx.readOnly = true; ctx.rerender();
  assert.equal(box.querySelector('[data-pin-unlock]').disabled,true);
  await window.happyDOM.abort();
});

test('Sweep saves exactly the displayed compatible plan and identifies a replacement',async () => {
  const window = new Window(), box = window.document.createElement('main'); window.document.body.append(box);
  const ctx = context([quest('scheduled',{objectives:[visit('one','Woods')]})],{activeQuests:['scheduled'],raidPlan:{map:'Customs'}});
  let saved; ctx.saveRaidPlan = plan => { saved=plan; };
  box.innerHTML = renderSweep(ctx); bindSweep(ctx,box);
  assert.equal(box.querySelector('[data-save-raid-plan]').textContent,'Replace raid plan');
  assert.equal(box.querySelector('a[href="#dashboard"]').textContent,'View saved raid plan');
  box.querySelector('[data-save-raid-plan]').click();
  assert.equal(saved.map,'Woods');
  assert.equal(saved.rows[0].o.id,'one');
  await window.happyDOM.abort();
});

for (const mode of Object.keys(MODES)) {
  test(mode+' published Lightkeeper chain, Boreas handover and cash purchase targets use the character’s actual catalogue',async () => {
    const content = await readFile(new URL('../public/data/'+snapshotFile(mode),import.meta.url));
    const data = withTaskCatalog(JSON.parse(gunzipSync(content)),chapters);
    const boreas = data.quests.find(q=>q.slug==='boreas'), wedge = data.quests.find(q=>q.slug==='a-wedge-between-us');
    const ctx = forData(data,{activeQuests:[boreas.id]});
    const progress = planUnlock(ctx,goal(wedge.id));
    assert.ok(progress.sweepTargets.get(boreas.id) instanceof Set);
    assert.equal(progress.sweepTargets.get(boreas.id).size,1);
    assert.equal(planUnlock(forData(data,{confirmedGates:['boreas-c1-drives']}),goal(wedge.id)).status,'ready');
    const keeper = planUnlock(ctx,{kind:'trader',id:'638f541a29ffd1183d187f57',level:1});
    assert.ok(keeper.requirements.some(r=>r.label.includes('loyalty level') && r.label.includes('3')));
    assert.ok(keeper.steps.some(r=>r.questId || r.traderId));
    const camera = data.items.find(i=>i.name === 'WI-FI Camera');
    const start = camera.buyOffers.find(o => o.unlockStages?.includes('start'));
    assert.ok(start);
    const startGoal = {kind:'purchase',id:camera.id,traderId:start.traderId,level:start.level,questId:start.taskUnlock};
    const accepted = forData(data,{activeQuests:[start.taskUnlock],traderLevels:{[start.traderId]:start.level}});
    assert.equal(planUnlock(accepted,startGoal).status,'ready');
    assert.ok(planUnlock(accepted,startGoal).requirements.some(r => r.label === 'Accept ' + (mode === 'seasonal' ? 'The Door' : 'Informed Means Armed')));
    const morphine = data.items.find(i=>i.name==='Morphine injector'), offer = morphine.buyOffers.find(o=>o.taskUnlock);
    const target = {kind:'purchase',id:morphine.id,traderId:offer.traderId,level:offer.level,questId:offer.taskUnlock};
    assert.equal(planUnlock(ctx,target).offer.vendor,offer.vendor);
    assert.equal(planUnlock(forData(data,{completedQuests:[offer.taskUnlock],traderLevels:{[offer.traderId]:offer.level}}),target).status,'ready');
  });
}

test('unverified event schedules remain confirmable and missing targets cannot replace a known pinned goal', () => {
  const unknown = quest('event',{kind:'event',eventId:'pending'});
  const ctx = context([unknown,quest('pinned')],{unlockGoal:goal('pinned')},{events:[{id:'pending',modes:['regular']}]});
  const result = planUnlock(ctx,goal('event'));
  assert.equal(result.status,'needs-confirmation');
  assert.equal(result.sweepTargets.size,0);
  assert.match(result.steps[0].label,/unconfirmed/);
  ctx.unlockParams = new URLSearchParams({quest:'removed'});
  assert.equal(planUnlock(ctx,goal('removed')).targetKnown,false);
  assert.doesNotMatch(renderUnlockPlan(ctx),/data-pin-unlock/);
  ctx.state.unlockGoal = goal('removed');
  assert.match(renderUnlockPlan(ctx),/data-unpin-unlock/);
});

test('an unmatched purchase stage stays uncertain even with a recorded completion',() => {
  const unknown = {vendor:'Therapist',traderId:therapist,level:1,taskUnlock:'license',unlockStages:[]};
  const item = {id:'item',name:'Medical item',buyOffers:[unknown]};
  const ctx = context([quest('license')],{completedQuests:['license']},{items:[item]});
  const result = planUnlock(ctx,{kind:'purchase',id:'item',level:1,traderId:therapist,questId:'license'});
  assert.equal(result.status,'needs-confirmation');
  assert.match(result.steps[0].label,/Verify the offer/);
  assert.equal(result.sweepTargets.size,0);
});

test('a pinned retired quest can be removed without directing the player to a sweep', () => {
  const retired = '639135b04ed9512be67647d7';
  const ctx = context([quest('current')],{unlockGoal:goal(retired)});
  const page = renderUnlockPlan(ctx);
  assert.match(page,/Quest outside the current catalogue/);
  assert.match(page,/data-unpin-unlock/);
  assert.doesNotMatch(page,/Open Next Sweep/);
  ctx.state.unlockGoal = goal('current');
  assert.match(renderUnlockPlan(ctx),/Open Next Sweep/);
});

test('an unlock with two alternative handovers offers either viable route and settles after one', () => {
  const options = ['swift','inevitable'].map(id => requires(id));
  const quests = [quest('swift'),quest('inevitable'),quest('building',{gates:{minimumLevel:1,anyOfTasks:options}})];
  const plan = planUnlock(context(quests),goal('building'));
  assert.deepEqual(new Set(plan.steps.map(step => step.questId)),new Set(['swift','inevitable']));
  assert.equal(planUnlock(context(quests,{completedQuests:['inevitable']}),goal('building')).status,'ready');
});
