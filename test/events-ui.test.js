import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import archives from '../src/event-reference.json' with { type: 'json' };
import { withEventCatalog } from '../src/event-catalog.js';
import { bindEvents, renderEvents } from '../src/events.js';
import { focusQuest, renderQuests } from '../src/quests.js';
import { questHeader, questLocation } from '../src/quest-workspace.js';
import { withTaskCatalog } from '../src/task-catalog.js';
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

test('recording completion preserves the chosen route and leaves other branches unchecked', t => {
  const { ctx, render, find } = setup(t, {
    event:{startsAt:'2000-01-01',endsAt:'2099-01-01'}, params:{event:'seasonal-event',quest:'begin'},
  });
  const task = ctx.data.quests.find(q => q.id === 'begin');
  task.objectives.push(
    { id:'skier-step', description:'Skier route · Deliver the supplies', route:'Skier' },
    { id:'therapist-step', description:'Therapist route · Deliver the supplies', route:'Therapist' },
  );
  render();
  const step = id => find(`[data-ev-step="${id}"]`);
  const complete = () => find('[data-ev-task="begin"] [data-ev-action="completed"]').click();
  step('skier-step').click();
  complete();
  assert.deepEqual(new Set(ctx.state.completedObjectives.begin),new Set(['skier-step','signal']));
  assert.equal(step('therapist-step').checked,false);
  step('skier-step').click();
  assert.deepEqual(ctx.state.completedQuests,['begin']);
  assert.deepEqual(ctx.state.completedObjectives.begin,['signal']);

  delete ctx.state.completedObjectives.begin;
  render();
  assert.equal(step('signal').checked,true);
  assert.equal(step('skier-step').checked,false);
  assert.equal(step('therapist-step').checked,false);
});

test('completed Halloween dossiers show only recorded objectives from the alternative routes', t => {
  const { ctx, render, find } = setup(t,{readOnly:true});
  ctx.data = withEventCatalog({ source:{mode:'pve'}, quests:[] });
  for (const slug of ['halloween-tightening-the-quarantine','halloween-a-new-vaccine']) {
    const task = ctx.data.quests.find(q => q.slug === slug);
    const selected = task.objectives.find(o => o.route === 'Skier');
    assert.ok(selected);
    ctx.state.completedQuests = [task.id];
    ctx.state.completedObjectives = { [task.id]:[selected.id] };
    ctx.eventParams = new URLSearchParams({ event:task.eventId, quest:task.id });
    render();
    const rows = [...find('.ev-task[open]').querySelectorAll('.ev-objectives li')];
    assert.deepEqual(rows.filter(li => li.textContent.startsWith('Checked ·')).map(li => li.firstElementChild.textContent),
      ['Checked · ' + selected.description]);
    assert.ok(rows.some(li => li.textContent.startsWith('Unchecked · Therapist route')));
  }
});

test('Shifting Balance links its three reissued quests to their current PvE dossiers without sharing progress', async t => {
  const { ctx, container, render, find } = setup(t);
  const bytes = await readFile(new URL('../public/data/snapshot-pve.json.gz',import.meta.url));
  ctx.data = withTaskCatalog(JSON.parse(gunzipSync(bytes)),{ source:{modes:[]}, chapters:[] });
  const event = ctx.data.events.find(e => e.id === 'shifting-balance-2026');
  ctx.eventParams = new URLSearchParams({event:event.id});
  const history = ctx.data.quests.filter(q => q.kind === 'event' && q.eventId === event.id);
  const reissue = history.find(q => q.name === 'Scope the Clearing');
  ctx.state.completedQuests = [reissue.id];
  ctx.availability = undefined;
  render();
  const linked = [...container.querySelectorAll('.ev-task-body a[href^="#quests/side"]')];
  assert.deepEqual(linked.map(a => a.closest('details').querySelector('strong').textContent).sort(),
    ['A Familiar Face...', 'Ease the Move', 'Scope the Clearing']);
  const detail = find(`[data-ev-task="${reissue.id}"]`);
  assert.equal(detail.querySelector('.q-status').textContent,'Completed');
  const sideHref = detail.querySelector('a[href^="#quests/side"]').getAttribute('href');
  const sideId = new URLSearchParams(sideHref.split('?')[1]).get('quest');
  assert.equal(sideId,reissue.providerQuestId);
  assert.notEqual(sideId,reissue.id);
  ctx.questTab = 'side';
  focusQuest(sideId);
  container.innerHTML = renderQuests(ctx);
  assert.equal(find('.q-dossier h2').textContent,'Scope the Clearing');
  assert.notEqual(find('.q-dossier-head .q-status').textContent,'Completed');
  const archive = find('.q-links a[href^="#quests/events"]');
  assert.equal(archive.textContent,'Shifting Balance archive');
  const target = new URLSearchParams(archive.getAttribute('href').split('?')[1]);
  assert.equal(target.get('event'),event.id);
  assert.equal(target.get('quest'),reissue.id);

  ctx.data.quests = ctx.data.quests.filter(q => q.id !== sideId);
  ctx.data.quests.push({id:'similarly-named-side',kind:'side',name:reissue.name});
  render();
  assert.equal(find(`[data-ev-task="${reissue.id}"] a[href^="#quests/side"]`),null);
  focusQuest('similarly-named-side');
  container.innerHTML = renderQuests(ctx);
  assert.equal(find('.q-links a[href^="#quests/events"]'),null);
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
