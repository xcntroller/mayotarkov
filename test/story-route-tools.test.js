import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { questAvailability } from '../src/availability.js';
import { collectNeededItems } from '../src/needed-items.js';
import { bindDebrief, renderDebrief } from '../src/raid-debrief.js';
import { keepSellAdvice } from '../src/keep-sell.js';
import { planUnlock } from '../src/unlock-goals.js';
import { planSweep, sweepSupplies } from '../src/sweep.js';
import { storyGateTargets } from '../src/quest-gates.js';
import story from '../src/story-chapters.json' with {type:'json'};

const chapter = slug => ({...story.chapters.find(q => q.slug === slug),kind:'story'});
const falling = chapter('falling-skies'), ticket = chapter('the-ticket');
const prapor = '679cdee4ce3a208fee0ad65b', keep = '690177dcaaed5ef80cdcd1ef';
const pickup = '679cdee4ce3a208fee0ad65a';
const gate = {objectiveIds:[prapor,keep]};
const data = {source:{mode:'regular'},quests:[falling,ticket],items:[]};
const choice = option => ({'falling-skies-case':option});
function context(state) {
  return {state, data, availability:questAvailability(data,state)};
}

test('the checklist, saved sweep review, and shopping refer only to open armored-case deliveries', () => {
  const state = {activeQuests:[falling.id],raidPlan:{map:'Woods',at:1,rows:[prapor,keep,pickup].map(id => ({quest:falling.id,objective:id}))}};
  const window = new Window(), body = window.document.body;
  const control = id => body.querySelector('[data-rb-obj="' + id + '"]');
  const deliveries = () => collectNeededItems(data,state).flatMap(row => row.steps || []).map(step => step.objective.id);
  body.innerHTML = renderDebrief(context(state));
  assert.equal(control(prapor).disabled,false);
  assert.equal(control(keep).disabled,false);
  assert.ok(deliveries().includes(prapor));

  state.storyChoices = choice('keep-case');
  body.innerHTML = renderDebrief(context(state));
  assert.equal(control(keep).disabled,false);
  assert.equal(control(prapor).disabled,true);
  assert.match(control(prapor).parentElement.textContent,/keep/i);
  assert.equal(control(pickup).disabled,false);
  assert.ok(!deliveries().includes(prapor));
  assert.ok(deliveries().includes(pickup),'shared acquisition remains open');

  delete state.storyChoices;
  state.completedObjectives = {[falling.id]:[prapor,keep]};
  body.innerHTML = renderDebrief(context(state));
  assert.ok(control(prapor).disabled && control(keep).disabled);
  assert.match(control(prapor).parentElement.textContent,/conflict/i);
  assert.equal(control(pickup).disabled,false);
});

test('dependent unlocks choose a playable milestone; legacy conflicts direct the player to the chapter', () => {
  const state = {activeQuests:[falling.id],storyChoices:choice('keep-case')};
  assert.equal(storyGateTargets(gate,falling,state).objective.id,keep);
  assert.equal(storyGateTargets({objectiveIds:[prapor]},falling,state).exclusion.locked,true);
  assert.equal(storyGateTargets({objectiveIds:[prapor,'unpublished']},falling,state).exclusion,null);
  state.completedObjectives = {[falling.id]:[prapor,keep]};
  state.confirmedGates = [ticket.id + ':kerman-contact','falling-skies-armored-case-resolved'];
  const ctx = context(state);
  const reason = ctx.availability.get(ticket.id).reasons.find(r => r.storyPath);
  assert.equal(reason.storyPath,'conflict');
  assert.equal(reason.state,'unknown');
  assert.equal(reason.key,undefined,'an old manual milestone cannot override a contradictory record');
  assert.equal(reason.objectiveId,undefined);
  const plan = planUnlock(ctx,{kind:'quest',id:ticket.id});
  assert.ok(plan.steps.some(s => s.questId === falling.id && /conflict/i.test(s.label)));
  assert.equal(plan.sweepTargets.has(falling.id),false);
  delete state.storyChoices;
  state.completedObjectives[falling.id] = [keep];
  assert.equal(context(state).availability.get(ticket.id).status,'available');
});

test('keeping the case removes the Lightkeeper recovery supplies from shopping and keep/sell', () => {
  const yellowFlare = '624c0b3340357b5f566e8766';
  const blueFolders = '6389c8c5dbfd5e4b95197e6b';
  const ctx = context({activeQuests:[ticket.id]});
  ctx.mode = 'regular';
  ctx.data = {...data,items:[{id:yellowFlare,name:'Yellow signal flare'},{id:blueFolders,name:'Blue Folders'}]};
  const supplies = () => collectNeededItems(ctx.data,ctx.state).filter(row => row.quest.id === ticket.id);
  assert.ok(supplies().some(r => r.ids.includes(blueFolders)));
  assert.equal(keepSellAdvice(ctx,blueFolders).reserve.total,0);
  assert.ok(keepSellAdvice(ctx,yellowFlare).reasons.some(r => r.id === ticket.id));
  ctx.state.storyChoices = choice('keep-case');
  assert.ok(!supplies().some(r => r.ids.includes(blueFolders)));
  assert.ok(!keepSellAdvice(ctx,yellowFlare).reasons.some(r => r.id === ticket.id));
  ctx.state.storyChoices = choice('give-prapor');
  assert.equal(supplies().find(r => r.ids.includes(blueFolders)).conditional,'');
  assert.equal(keepSellAdvice(ctx,blueFolders).reserve.total,3);
  assert.equal(keepSellAdvice(ctx,yellowFlare).reserve.total,1);
  assert.match(keepSellAdvice(ctx,blueFolders).reasons[0].note,/Required for “Give the case to Prapor”/);
});

test('selecting the Prapor case route ranks the next Interchange steps and packs the required yellow flare', () => {
  const delivery = '67bc79ed0e70fe1ee20ca3eb', flare = '67bc7aeb828af7a5f180b291', fight = '67bc7afbff2e9e386993ea66';
  const state = {activeQuests:[ticket.id],storyChoices:choice('give-prapor')};
  const ctx = context(state);
  const next = () => planSweep(ctx).plans.find(p => p.map === 'Interchange');
  assert.ok(!next()?.rows.some(r => r.o.id === flare));
  state.completedObjectives = {[ticket.id]:[delivery]};
  const plan = next();
  assert.ok(plan.rows.some(r => r.o.id === flare && r.requiredOnPath));
  assert.ok(plan.rows.some(r => r.o.id === fight && r.requiredOnPath));
  const supplies = sweepSupplies(plan,state);
  assert.equal(supplies.pack.find(row => row.ids.includes('624c0b3340357b5f566e8766')).count,1);
  state.storyChoices = choice('keep-case');
  assert.ok(!next()?.rows.some(r => r.o.id === flare || r.o.id === fight));
});

test('debrief restores keyboard focus after an asynchronous story save rerenders the checklist', async () => {
  const state = {activeQuests:[falling.id],raidPlan:{map:'Woods',at:1,rows:[{quest:falling.id,objective:pickup}]}};
  const ctx = context(state), window = new Window(), body = window.document.body;
  let finish;
  ctx.update = patch => new Promise(resolve => {
    finish = () => { Object.assign(state,patch); body.innerHTML = renderDebrief(ctx); resolve(true); };
  });
  body.innerHTML = renderDebrief(ctx); bindDebrief(ctx,body);
  const before = body.querySelector('[data-rb-obj]');
  before.focus(); before.click();
  finish(); await Promise.resolve();
  const after = body.querySelector('[data-rb-obj]');
  assert.notEqual(after,before);
  assert.equal(after.checked,true);
  assert.equal(window.document.activeElement,after);
});

test('the Sweep planning review drops the ARRS backup step after the drive was taken', () => {
  const arrs = chapter('they-are-already-here'), backup = '690a15748850c7c2ccc34e38';
  const ctx = {data:{...data,quests:[arrs]},state:{activeQuests:[arrs.id]}};
  ctx.availability = questAvailability(ctx.data,ctx.state);
  const visible = () => {
    const plan = planSweep(ctx);
    return [...plan.held, ...plan.plans.flatMap(p => p.rows)].some(r => r.o.id === backup);
  };
  assert.equal(visible(),false);
  ctx.state.completedObjectives = {[arrs.id]:['690420e9f34c0074532b1aa2']};
  ctx.state.storyChoices = {'arrs-retrieval':'take-first'};
  assert.equal(visible(),false);
  ctx.state.storyChoices = {'arrs-retrieval':'reset-first'};
  assert.equal(visible(),true);
});

test('40 Bitcoins follow the Kerman decision, while the shared Terminal diagram stays available on Survivor', () => {
  const bitcoin = '59faff1d86f7746c51718c9c', diagram = '68ea998f01b9ce77ac07081c';
  const ctx = context({activeQuests:[ticket.id]});
  ctx.mode = 'regular';
  ctx.data = {...data,items:[{id:bitcoin,name:'Physical Bitcoin'},{id:diagram,name:'Electrical panel layout'}]};
  const need = id => collectNeededItems(ctx.data,ctx.state).find(row => row.quest.id === ticket.id && row.ids.includes(id));
  assert.equal(need(bitcoin).count,40);
  assert.match(need(bitcoin).conditional,/Work with Mr. Kerman/);
  assert.equal(keepSellAdvice(ctx,bitcoin).reserve.total,0);
  ctx.state.storyChoices = {'ticket-offer':'accept'};
  assert.ok(need(bitcoin).conditional, 'the optional payment method still has its own condition');
  assert.equal(keepSellAdvice(ctx,bitcoin).reserve.total,0);
  ctx.state.storyChoices = {'ticket-offer':'refuse'};
  assert.equal(need(bitcoin),undefined);
  assert.equal(keepSellAdvice(ctx,bitcoin).reasons.length,0);
  assert.equal(need(diagram).conditional,'Optional objective');
  assert.doesNotMatch(need(diagram).conditional,/Savior/);
});

test('a branch-only delivery without an optional flag stays conditional until that route is recorded', () => {
  const folders = '6389c8c5dbfd5e4b95197e6b';
  // Retain the real objective and batch IDs but omit the optional annotations as an older catalogue might.
  const objectives = ticket.objectives.filter(o => o.itemNeeds?.some(n => n.itemIds.includes(folders)))
    .map(o => ({...o,optional:false,itemNeeds:o.itemNeeds.map(n => ({...n,condition:''}))}));
  const ctx = context({activeQuests:[ticket.id]});
  ctx.mode = 'regular';
  ctx.data = {...data,quests:[{...ticket,objectives}],items:[{id:folders,name:'Blue Folders'}]};
  const advice = () => keepSellAdvice(ctx,folders);
  assert.equal(advice().reserve.total,0);
  assert.match(advice().reasons[0].note,/Give the case to Prapor/);
  ctx.state.storyChoices = choice('give-prapor');
  assert.equal(advice().reserve.total,3);
  ctx.state.storyChoices = choice('keep-case');
  assert.equal(advice().all.total,0);
  assert.equal(advice().reasons.length,0);
});

test('a required pickup with an undecided same-batch handover cannot create a hard sell reservation', () => {
  const itemId = '67bde59edb4b617a6c0d69f8';
  const ctx = context({activeQuests:[falling.id]});
  ctx.mode = 'regular';
  ctx.data = {...data,items:[{id:itemId,name:'Armored case'}]};
  const demands = collectNeededItems(ctx.data,ctx.state);
  const batch = demands.find(d => d.ids.includes(itemId));
  assert.equal(batch.steps.length,2);
  assert.equal(batch.steps.find(s => s.objective.id === pickup).conditional,'');
  assert.match(batch.steps.find(s => s.objective.id === prapor).conditional,/Give the case to Prapor/);
  assert.equal(keepSellAdvice(ctx,itemId).reserve.total,0);
});
