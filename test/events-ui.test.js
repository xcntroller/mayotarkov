import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import archives from '../src/event-reference.json' with { type: 'json' };
import { bindEvents, renderEvents } from '../src/events.js';
import { questHeader, questLocation } from '../src/quest-workspace.js';
import { esc, icon } from '../src/ui.js';

function setup(t, overrides = {}) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.createElement('main');
  window.document.body.append(container);
  const event = {
    id:'seasonal-event', name:'Seasonal event', startsAt:'2000-10-25', endsAt:'2000-11-02T12:00:00Z',
    modes:['regular','pve'], sourceUrl:'https://example.com/announcement', archiveUrl:'https://example.com/archive',
    taskIds:['begin','choice'],
    ...overrides.event,
  };
  const quests = [
    { id:'choice', kind:'event', eventId:event.id, name:'Choose a route', trader:'Fence', objectives:[],
      requirements:[{id:'begin', statuses:['complete']}], gates:{excludes:[{id:'other',statuses:['complete']}]},
      url:'https://example.com/choice' },
    { id:'begin', kind:'event', eventId:event.id, name:'Signal flare', trader:'Skier', objectives:[
      {id:'signal', description:'Find the flare'}, {id:'optional', description:'Speak to the contact', optional:true},
    ] },
    { id:'other', kind:'side', name:'Alternate contact' },
  ];
  const ctx = {
    esc, icon, mode:'pve', eventParams:new URLSearchParams(overrides.params),
    state:{level:1, completedQuests:[], ...overrides.state}, data:{ events:[event], quests, source:{mode:'pve'} },
    readOnly:Boolean(overrides.readOnly),
    availability:new Map([['begin',{status:'available'}],['choice',{status:'blocked'}]]),
    update(patch) { Object.assign(ctx.state,patch); render(); },
  };
  function render() { container.innerHTML = renderEvents(ctx); bindEvents(ctx,container); }
  render();
  return { ctx, render, container, find:selector => container.querySelector(selector) };
}

test('Events bookmark has an accessible workspace tab and opens a specific archived task in the selected mode', t => {
  const { ctx, container, find } = setup(t, { params:{quest:'choice'}, state:{completedQuests:['begin']} });
  assert.equal(questLocation('#quests/events?quest=choice').tab,'events');
  const nav = container.ownerDocument.createElement('div');
  nav.innerHTML = questHeader({...ctx,questTab:'events'});
  assert.equal(nav.querySelector('[aria-current="page"]').getAttribute('href'),'#quests/events');
  assert.match(find('.ev-quiet').textContent,/No active event tasks are listed for PvE/);
  assert.equal(find('.ev-file-head h3').textContent,'Seasonal event');
  assert.match(find('.ev-file-head dl').textContent,/25 Oct 2000.*2 Nov 2000.*12:00 UTC.*PvP · PvE/s);
  assert.equal(find('.ev-file-head time').dateTime,'2000-10-25');
  assert.equal(find('a[href="https://example.com/announcement"]').textContent.trim(),'Event announcement');
  assert.ok(find('a[href="https://example.com/archive"]'));
  assert.equal(find('.ev-task').dataset.evTask,'begin');
  assert.match(find('.ev-task-head').textContent,/2 listed · 1 recorded/);
  assert.ok(find('[data-ev-task="choice"]').open);
  assert.match(find('[data-ev-task="choice"]').textContent,/Requires Signal flare · completed/);
  assert.match(find('[data-ev-task="choice"]').textContent,/Fails if Alternate contact · completed/);
  assert.equal(find('[data-ev-task="choice"] .ev-relations a').getAttribute('href'),'#quests/events?quest=begin');
  assert.equal(find('[data-ev-action], [data-ev-step]'),null);
});

test('real archive dossiers expose distinct announcement, schedule and task references', t => {
  const { ctx, render, container } = setup(t);
  const links = () => [...container.querySelectorAll('.ev-sources a')].map(a => [a.textContent.trim(), a.href]);
  const halloween = archives.find(event => event.id === 'halloween-2026');
  const blackout = archives.find(event => event.id === 'blackout-2026');
  ctx.data.events = [halloween, blackout];
  ctx.eventParams = new URLSearchParams({ event:halloween.id });
  render();
  assert.deepEqual(links(), [
    ['Event announcement',halloween.sourceUrl], ['Closure notice',halloween.endSourceUrl],
    ['Task archive',halloween.archiveUrl], ['Task index',halloween.taskIndexUrl],
  ]);
  ctx.data.events = [{ ...blackout, taskIndexUrl:blackout.archiveUrl }];
  ctx.eventParams.set('event',blackout.id);
  render();
  assert.deepEqual(links(), [
    ['Event announcement',blackout.sourceUrl], ['Schedule update',blackout.extensionSourceUrl], ['Task archive',blackout.archiveUrl],
  ]);
});

test('active event task controls preserve shared progress semantics and remain open after saving', t => {
  const event = { startsAt:'2000-01-01', endsAt:'2099-01-01' };
  const { ctx, find } = setup(t,{event,params:{event:'seasonal-event',quest:'begin'}});
  const action = key => find(`[data-ev-task="begin"] [data-ev-action="${key}"]`).click();
  assert.equal(find('.ev-quiet'),null);
  assert.match(find('.ev-task-status').textContent,/Available/);
  action('track');
  assert.deepEqual(ctx.state.trackedQuests,['begin']);
  action('completed');
  assert.deepEqual(ctx.state.completedQuests,['begin']);
  assert.deepEqual(ctx.state.completedObjectives.begin,['signal']);
  assert.deepEqual(ctx.state.trackedQuests,[]);
  assert.equal(find('[data-ev-task="begin"]').open,true);
  find('[data-ev-step="signal"]').click();
  assert.deepEqual(ctx.state.completedQuests,[]);
  assert.deepEqual(ctx.state.activeQuests,['begin']);
  assert.deepEqual(ctx.state.trackedQuests,['begin']);
  action('failed');
  assert.deepEqual(ctx.state.failedQuests,['begin']);
  assert.deepEqual(ctx.state.activeQuests,[]);
  action('failed');
  assert.deepEqual(ctx.state.failedQuests,[]);
});

test('upcoming events, unknown windows and archived characters present task details for reading', t => {
  const { ctx, render, find } = setup(t,{event:{startsAt:'2100-01-01',endsAt:'2100-01-03'}});
  assert.equal(find('.ev-status').textContent,'Upcoming');
  assert.equal(find('[data-ev-action]'),null);
  ctx.data.events[0].startsAt = null;
  ctx.data.events[0].endsAt = null;
  render();
  assert.equal(find('.ev-status').textContent,'Availability unconfirmed');
  assert.equal(find('[data-ev-step]'),null);
  ctx.readOnly = true;
  ctx.data.events[0].startsAt = '2000-01-01';
  ctx.data.events[0].endsAt = '2099-01-01';
  render();
  assert.equal(find('.ev-status').textContent,'Active');
  assert.ok(find('[data-ev-task="begin"] summary'));
  assert.equal(find('[data-ev-action], [data-ev-step]'),null);
});

test('an absent event or quest has explicit mode-scoped fallback and the event archive stays navigable', t => {
  const { ctx, render, find } = setup(t,{params:{event:'other-mode-only'}});
  assert.match(find('[role=status]').textContent,/unavailable for PvE/);
  assert.equal(find('[role=status] a').getAttribute('href'),'#quests/events');
  assert.equal(find('.ev-index a').getAttribute('href'),'#quests/events?event=seasonal-event');
  assert.equal(find('.ev-file'),null);
  ctx.eventParams = new URLSearchParams({event:'seasonal-event',quest:'missing'});
  render();
  assert.match(find('.ev-file [role=status]').textContent,/task is unavailable/i);
  ctx.data.events = [];
  ctx.eventParams = new URLSearchParams();
  render();
  assert.ok(find('.ev-quiet'));
  assert.equal(find('.ev-file'),null);
});
