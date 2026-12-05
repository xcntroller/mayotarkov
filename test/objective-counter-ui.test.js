import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { bindQuests, focusQuest, renderQuests } from '../src/quests.js';
import { bindDebrief, renderDebrief } from '../src/raid-debrief.js';
import { bindEvents, renderEvents } from '../src/events.js';
import { esc, icon } from '../src/ui.js';

function setup(t, view = 'side') {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const quest = { id:'supplies', slug:'supply-run', name:'Supply run', trader:'Therapist', kind:view === 'event' ? 'event' : 'side',
    eventId:'midwinter', objectives:[{id:'boxes',type:'findItem',description:'Find the supply boxes',count:3},
      {id:'office',type:'visit',description:'Visit the office',count:1}] };
  const ctx = {
    mode:'regular',questTab:'side',esc,icon,eventParams:new URLSearchParams({event:'midwinter',quest:quest.id}),
    data:{source:{mode:'regular',season:{id:t.name}},quests:[quest],events:[{id:'midwinter',name:'Midwinter',startsAt:'2000-01-01',endsAt:'2099-01-01',taskIds:[quest.id]}]},
    state:{level:1,activeQuests:[quest.id],trackedQuests:[],completedQuests:[],completedObjectives:{},
      raidPlan:{map:'Customs',at:Date.now(),rows:[{quest:quest.id,objective:'boxes'}]}},
    availability:new Map([[quest.id,{status:'active',reasons:[]}]]),traderProgress:new Map(),
    update(patch) { Object.assign(ctx.state,patch); render(); },
  };
  function render() {
    const [page,bind] = view === 'event' ? [renderEvents,bindEvents] : view === 'debrief' ? [renderDebrief,bindDebrief] : [renderQuests,bindQuests];
    if (view === 'side') focusQuest(quest.id);
    container.innerHTML = page(ctx);
    bind(ctx,container);
  }
  render();
  const get = selector => {
    const node = container.querySelector(selector);
    assert.ok(node,'Expected ' + selector);
    return node;
  };
  return {ctx,quest,container,get,render,window};
}

test('editable counts have named controls, support a direct value and toggle objective completion at the bounds', t => {
  const { get, ctx, container, render, window } = setup(t);
  const number = () => get('[data-count-input]');
  const more = () => get('[data-count-step="1"]');
  const less = () => get('[data-count-step="-1"]');
  const check = () => get('[data-objective="boxes"]');
  assert.equal(container.querySelectorAll('[data-count-quest]').length,1);
  assert.match(more().getAttribute('aria-label'), /Find the supply boxes/);
  assert.match(number().getAttribute('aria-label'), /out of 3/);
  assert.equal(less().disabled,true);
  more().click();
  assert.equal(number().value,'1');
  assert.equal(ctx.state.objectiveCounts.supplies.boxes,1);
  assert.equal(check().checked,false);
  assert.ok(window.document.activeElement === more(), 'Focus returns to the increment after saving');
  number().value = '2';
  number().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
  assert.equal(ctx.state.objectiveCounts.supplies.boxes,2);
  assert.ok(window.document.activeElement === more(), 'Tab commits the typed value and advances to the next control');
  number().value = '3';
  number().dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  assert.equal(check().checked,true);
  assert.equal(more().disabled,true);
  less().click();
  assert.equal(number().value,'2');
  assert.equal(check().checked,false);
  check().click();
  assert.equal(number().value,'3');
  check().click();
  assert.equal(number().value,'0');
  ctx.readOnly = true; render();
  assert.equal(container.querySelector('[data-count-input]'),null);
  assert.match(get('.oc-readout').textContent,/0 \/ 3/);
});

test('after-raid controls edit the saved objective only while its quest is active', t => {
  const {ctx,get,render,container} = setup(t,'debrief');
  get('[data-count-step="1"]').click();
  assert.equal(get('[data-count-input]').value,'1');
  assert.equal(get('[data-rb-obj]').checked,false);
  ctx.availability.set('supplies',{status:'available',reasons:[]}); render();
  assert.equal(get('[data-rb-obj]').disabled,true);
  assert.equal(container.querySelector('[data-count-step]'),null);
  assert.match(get('.oc-readout').textContent,/1 \/ 3/);
});

test('active event tasks retain an expanded count and archived event records show the historical quantity', t => {
  const {ctx,get,render,container} = setup(t,'event');
  get('.ev-task').open = true;
  get('[data-count-step="1"]').click();
  assert.equal(get('.ev-task').open,true);
  assert.equal(get('[data-count-input]').value,'1');
  ctx.data.events[0].endsAt = '2000-12-01'; render();
  assert.equal(container.querySelector('[data-count-step]'),null);
  assert.match(get('.oc-readout').textContent,/1 \/ 3/);
});

test('queued debrief checkbox and decrement edits cannot reopen a quest completed while they waited', t => {
  const { ctx, quest, get, render } = setup(t, 'debrief');
  ctx.state.completedObjectives = { [quest.id]: ['boxes'] };
  render();
  const waiting = [];
  ctx.updateQuestProgress = apply => { waiting.push(apply); };

  assert.equal(get('[data-rb-obj="boxes"]').checked, true);
  get('[data-rb-obj="boxes"]').click();
  get('[data-count-step="-1"]').click();
  assert.equal(waiting.length, 2);

  const completed = { ...ctx.state, activeQuests: [], completedQuests: [quest.id],
    completedObjectives: { [quest.id]: ['boxes', 'office'] } };
  for (const apply of waiting) assert.equal(apply(completed), undefined, 'Debrief edits require an active quest at commit time');
  ctx.state = completed;
  ctx.availability.set(quest.id, { status: 'completed', reasons: [] });
  render();
  assert.equal(get('[data-rb-obj="boxes"]').disabled, true);
  assert.match(get('.oc-readout').textContent, /3 \/ 3/);
});
