import { eventStatus } from './event-catalog.js';
import { MODES } from './modes.js';
import { statusMark } from './quest-labels.js';
import { questLink } from './quest-workspace.js';
import { bindObjectiveCounters, objectiveCounter } from './objective-counter.js';
import { objectiveProgress } from './objective-progress.js';
import { isCurrentSideOffer, objectiveDone, recordObjective, recordObjectiveProgress, recordStatus } from './quests.js';

const periods = { active: 'Active', upcoming: 'Upcoming', archived: 'Archived', unknown: 'Availability unconfirmed' };
const priority = { active: 0, upcoming: 1, unknown: 2, archived: 3 };
const instructions = {
  archived: 'This event has ended. Your recorded task progress is shown below.',
  upcoming: 'Task recording opens when the event begins.',
  unknown: 'The event window is unconfirmed. Tasks are available for reference.',
};
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
let lastFocusedEntry;

function dateLabel(ctx, value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) return 'Unconfirmed';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value) && date.toISOString().slice(0,10) !== value) return 'Unconfirmed';
  const time = String(value).includes('T') ? ' · ' + timeFormat.format(date) + ' UTC' : '';
  return `<time datetime="${ctx.esc(value)}">${dateFormat.format(date)}${time}</time>`;
}

function reference(ctx, url, label, seen) {
  try {
    const link = new URL(url);
    if (link.protocol !== 'https:' || seen?.has(link.href)) return '';
    seen?.add(link.href);
    return `<a href="${ctx.esc(link.href)}" target="_blank" rel="noopener noreferrer">${ctx.esc(label)} ${ctx.icon('external-link', 13)}</a>`;
  } catch { /* Missing references have no link. */ }
  return '';
}

function eventTasks(ctx, event) {
  const tasks = ctx.data.quests.filter(q => q.kind === 'event' && q.eventId === event.id);
  const order = new Map((event.taskIds || []).map((id, i) => [id, i]));
  return tasks.sort((a,b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
}

function selection(ctx) {
  const params = ctx.eventParams;
  const questId = params?.get('quest') || '';
  const quest = questId && ctx.data.quests.find(q => q.kind === 'event' && q.id === questId);
  const requested = params?.get('event') || quest?.eventId;
  const events = [...(ctx.data.events || [])].sort((a,b) => {
    const aStatus = eventStatus(a), bStatus = eventStatus(b);
    const dates = (a.startsAt || '').localeCompare(b.startsAt || '');
    return priority[aStatus] - priority[bStatus] || (aStatus === 'upcoming' ? dates : -dates) || a.name.localeCompare(b.name);
  });
  const selected = requested ? events.find(event => event.id === requested) : (questId ? null : events[0]);
  return { events, selected, questId };
}

function statusLabel(status) {
  return `<span class="ev-status ev-${status}">${periods[status]}</span>`;
}

function indexList(ctx, events, selected) {
  return `<nav class="ev-index" aria-label="Event index"><h3>Event index</h3><ul>${events.map(event => {
    const date = event.startsAt?.slice(0, 4) || event.endsAt?.slice(0, 4);
    return `<li><a href="${ctx.esc(questLink('events',{event:event.id}))}"${selected?.id === event.id ? ' aria-current="true"' : ''}>
      <span><strong>${ctx.esc(event.name)}</strong><small>${periods[eventStatus(event)]}${date ? ' · ' + ctx.esc(date) : ''}</small></span>${ctx.icon('chevron-right',15)}</a></li>`;
  }).join('')}</ul></nav>`;
}

function recordedStatus(state, id) {
  if (state.completedQuests?.includes(id)) return 'completed';
  if (state.failedQuests?.includes(id)) return 'failed';
  if (state.activeQuests?.includes(id)) return 'active';
  return '';
}

function relations(ctx, quest) {
  const states = { complete:'completed', active:'active', failed:'failed' };
  const rows = [];
  for (const [prefix, edges] of [['Requires',quest.requirements], ['Fails if',quest.gates?.excludes]]) {
    for (const edge of edges || []) {
      const other = ctx.data.quests.find(q => q.id === edge.id);
      if (!other) continue;
      const tab = other.kind === 'event' ? 'events' : other.kind === 'story' ? 'storyline' : 'side';
      const target = questLink(tab, {quest:other.id});
      const statuses = (edge.statuses || []).map(s => states[s] || s).join(' or ');
      rows.push(`<li>${prefix} <a href="${ctx.esc(target)}">${ctx.esc(other.name)}</a>${statuses ? ' · ' + ctx.esc(statuses) : ''}</li>`);
    }
  }
  return rows.length ? `<ul class="ev-relations">${rows.join('')}</ul>` : '';
}

function objectives(ctx, quest, editable) {
  if (!quest.objectives?.length) return '<p class="ev-note">No objectives listed.</p>';
  const routes = quest.objectives.some(o => o.route) ? '<p class="ev-note">Objectives depend on the route taken.</p>' : '';
  return `${routes}<ul class="ev-objectives">${quest.objectives.map(o => {
    const done = objectiveDone(ctx.state, quest.id, o, quest.kind);
    const check = editable ? `<input type="checkbox" data-ev-step="${ctx.esc(o.id)}"${done ? ' checked' : ''}>`
      : ctx.icon(done ? 'square-check' : 'square', 16) + `<span class="q-sr">${done ? 'Checked' : 'Unchecked'} · </span>`;
    const counter = objectiveCounter(ctx, quest, o, editable);
    const qty = Number(o.count);
    const count = !counter && qty > 1 && !(o.description || '').match(new RegExp('\\b' + qty + '\\b')) ? ` <small>×${qty}</small>` : '';
    const wording = `<span>${ctx.esc(o.description || 'Objective')}${count}${o.optional ? ' <small>Optional</small>' : ''}</span>`;
    return `<li>${editable ? '<label>' + check + wording + '</label>' : '<div>' + check + wording + '</div>'}${counter}</li>`;
  }).join('')}</ul>`;
}

function recording(status, tracked) {
  const toggle = (action, label, on) => `<button type="button" class="btn" data-ev-action="${action}"${on === undefined ? '' : ' aria-pressed="' + on + '"'}>${label}</button>`;
  return `<div class="ev-actions">${toggle('completed',status === 'completed' ? 'Reopen task' : 'Mark completed')}
    ${status !== 'completed' ? toggle('active',status === 'active' ? 'Clear active status' : 'Mark active',status === 'active') + toggle('failed',status === 'failed' ? 'Clear failure' : 'Mark failed',status === 'failed') : ''}
    ${toggle('track',tracked ? 'Tracked' : 'Track task',tracked)}</div>`;
}

function taskDetail(ctx, quest, open, current, editable) {
  const { esc } = ctx;
  const recorded = recordedStatus(ctx.state, quest.id);
  const result = ctx.availability?.get(quest.id);
  const status = recorded || (current ? result?.status : '');
  const canEdit = editable && result?.status !== 'unavailable' && !result?.choiceFailure;
  const tracked = ctx.state.trackedQuests?.includes(quest.id) || false;
  const checked = (quest.objectives || []).filter(o => objectiveDone(ctx.state,quest.id,o,quest.kind)).length;
  const partial = (quest.objectives || []).some(o => {
    const progress = objectiveProgress(ctx.state, quest, o);
    return progress?.current > 0 && progress.remaining > 0;
  });
  const side = quest.separateSideOffer && ctx.data.quests.find(q => isCurrentSideOffer(quest,q));
  const sideLink = side ? `<a href="${esc(questLink('side',{quest:side.id}))}" aria-label="${esc('Current side task · ' + side.name)}">Current side task ${ctx.icon('arrow-right',14)}</a>` : '';
  const taskSource = reference(ctx,quest.wikiUrl || quest.url,'Task reference');
  return `<details class="ev-task" data-ev-task="${esc(quest.id)}"${open ? ' open' : ''}>
    <summary><span class="ev-task-title"><strong>${esc(quest.name)}</strong>${quest.trader ? '<small>' + esc(quest.trader) + '</small>' : ''}</span>
      <span class="ev-task-status">${tracked ? ctx.icon('bookmark', 14) + '<span class="q-sr">Tracked</span>' : ''}${!recorded && (checked || partial) ? `<small>${checked ? checked + ' checked' : 'In progress'}</small>` : ''}${status ? statusMark(ctx,status) : ''}</span>${ctx.icon('chevron-down',16)}</summary>
    <div class="ev-task-body">${quest.description ? '<p>' + esc(quest.description) + '</p>' : ''}
      ${relations(ctx,quest)}<h5>Objectives</h5>${objectives(ctx,quest,canEdit)}
      ${canEdit ? recording(recorded,tracked) : ''}${sideLink || taskSource ? `<div class="ev-sources">${sideLink}${taskSource}</div>` : ''}</div></details>`;
}

function dossier(ctx, event, requestedQuest) {
  const tasks = eventTasks(ctx, event);
  const status = eventStatus(event);
  const current = status === 'active';
  const editable = current && !ctx.readOnly;
  const modes = (event.modes || []).map(mode => MODES[mode]).filter(Boolean);
  const recorded = tasks.filter(task => recordedStatus(ctx.state,task.id) || task.objectives?.some(o => objectiveDone(ctx.state,task.id,o,task.kind) || objectiveProgress(ctx.state,task,o)?.current > 0)).length;
  const seen = new Set();
  const sources = [
    [event.sourceUrl,'Event announcement'], [event.extensionSourceUrl,'Schedule update'],
    [event.endSourceUrl,'Closure notice'], [event.archiveUrl,'Task archive'], [event.taskIndexUrl,'Task index'],
  ].map(([url, label]) => reference(ctx,url,label,seen)).join('');
  return `<article class="ev-file"><header class="ev-file-head">${statusLabel(status)}
    <h3 tabindex="-1">${ctx.esc(event.name)}</h3>
    <dl><div><dt>Starts</dt><dd>${dateLabel(ctx,event.startsAt)}</dd></div><div><dt>${!event.endsAt && event.verifiedEndedAt ? 'Ended by' : 'Ends'}</dt><dd>${dateLabel(ctx,event.endsAt || event.verifiedEndedAt)}</dd></div>
    <div><dt>Modes</dt><dd>${ctx.esc(modes.join(' · ') || 'Unconfirmed')}</dd></div></dl>
    ${sources ? `<details class="journal-disclosure ev-references"><summary>Event sources</summary><div class="ev-sources">${sources}</div></details>` : ''}</header>
    ${instructions[status] ? `<p class="ev-note">${instructions[status]}</p>` : ''}
    ${requestedQuest && !tasks.some(q => q.id === requestedQuest) ? '<p class="ev-note" role="status">This task is unavailable in this event for the selected mode.</p>' : ''}
    <div class="ev-task-head"><h4>Event tasks</h4><span>${tasks.length} listed · ${recorded} recorded</span></div>
    ${tasks.map(q => taskDetail(ctx,q,q.id === requestedQuest,current,editable)).join('') || '<p class="ev-note">No event tasks are listed.</p>'}</article>`;
}

export function renderEvents(ctx) {
  const { events, selected, questId } = selection(ctx);
  const mode = MODES[ctx.mode || ctx.data.source?.mode] || 'this mode';
  const missing = !selected && (questId || ctx.eventParams?.get('event'));
  const current = events.some(event => eventStatus(event) === 'active' && eventTasks(ctx,event).length);
  return `<section class="event-journal" aria-labelledby="ev-title"><h2 class="q-view-title" id="ev-title">Events</h2>
    ${!current ? `<p class="ev-quiet">${ctx.icon('radio',17)}No ${events.length ? 'active' : 'current or archived'} event tasks are listed for ${ctx.esc(mode)}.</p>` : ''}
    ${missing ? `<p class="ev-note" role="status">This event or task is unavailable for ${ctx.esc(mode)}. <a href="${questLink('events')}">Browse events</a></p>` : ''}
    ${events.length ? `<div class="ev-workspace">${indexList(ctx,events,selected)}${selected ? dossier(ctx,selected,questId) : ''}</div>` : ''}
    </section>`;
}

export function bindEvents(ctx, container) {
  const root = container.querySelector('.event-journal');
  if (!root) return;
  const { selected, questId } = selection(ctx);
  if (!selected) return;
  bindObjectiveCounters(ctx, root, container, recordObjectiveProgress, quest => quest.eventId === selected.id && eventStatus(selected) === 'active');
  const link = ctx.eventParams?.toString();
  const entry = ctx.eventEntry || link;
  if (link && lastFocusedEntry !== entry) {
    const task = [...root.querySelectorAll('.ev-task')].find(el => el.dataset.evTask === questId);
    const heading = task?.querySelector('summary') || root.querySelector('.ev-file-head h3');
    root.ownerDocument.defaultView.requestAnimationFrame(() => { if (heading?.isConnected) heading.focus(); });
  }
  lastFocusedEntry = entry;

  function edit(event) {
    const control = event.target.closest('[data-ev-step], [data-ev-action]');
    if (!control || (event.type === 'change') !== control.hasAttribute('data-ev-step')) return;
    if (ctx.readOnly || eventStatus(selected) !== 'active') { ctx.rerender?.(); return; }
    const id = control.closest('[data-ev-task]')?.dataset.evTask;
    const quest = ctx.data.quests.find(q => q.id === id && q.kind === 'event' && q.eventId === selected.id);
    if (!quest) return;
    const opened = new Set([...root.querySelectorAll('details[open]')].map(el => el.dataset.evTask));
    const { evAction, evStep } = control.dataset;
    const state = ctx.state;
    if (evStep) {
      recordObjective(ctx,quest,evStep,control.checked);
    } else if (evAction === 'track') {
      const tracked = new Set(state.trackedQuests);
      if (tracked.has(id)) tracked.delete(id); else tracked.add(id);
      ctx.update({trackedQuests:[...tracked]});
    } else if (['active','completed','failed'].includes(evAction)) {
      const status = recordedStatus(state,id);
      recordStatus(ctx,quest,evAction !== status ? evAction : status === 'completed' ? 'active' : '');
    }
    const details = [...container.querySelectorAll('.ev-task')];
    for (const el of details) el.open = opened.has(el.dataset.evTask);
    const task = details.find(el => el.dataset.evTask === id);
    const replacement = [...(task?.querySelectorAll('[data-ev-action],[data-ev-step]') || [])]
      .find(el => evStep ? el.dataset.evStep === evStep : el.dataset.evAction === evAction);
    replacement?.focus({preventScroll:true});
  }
  root.addEventListener('change',edit);
  root.addEventListener('click',edit);
}
