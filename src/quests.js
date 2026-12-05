import { includedOnCompletion, objectiveDone, objectiveProgress, patchCounts } from './objective-progress.js';
import { currentQuest } from './event-catalog.js';
import { choiceOutcome } from './quest-outcomes.js';
import { bindObjectiveCounters, objectiveCounter } from './objective-counter.js';
import { questAvailability } from './availability.js';
import { editionObjectiveWaiver, signedStanding } from './editions.js';
import { bindStoryChoices, storySteps, withStoryFocus } from './story-dossier.js';
import { storyCompletionBlock, storyObjectiveRoute, unlinkStoryReceipt } from './story-choices.js';
import { recordedQuestStates, traderUnlockRewards } from './quest-milestones.js';
import { questLink } from './quest-workspace.js';
import { goalNote, goalOptions, goalTags, matchesGoal, matchesStatus, statusMark, statusOptions, statusRank } from './quest-labels.js';

const pageSize = 25;
const modes = new Map();
let requestedQuest = '';

const chapterStatusRank = { active: 0, available: 1, blocked: 2, 'needs-confirmation': 3, completed: 4, failed: 5, unavailable: 6 };
const taskKinds = { side: 'Side tasks', story: 'Story tasks' };
const kindOf = quest => quest.kind ?? 'side';

function initialView(kind) {
  return { query: '', scope: 'all', goal: 'all', trader: '', map: '', faction: '', sort: kind === 'story' ? 'availability' : 'progression',
    selected: '', page: 0, scrollTop: 0, dossierOpen: false, filtersOpen: false };
}

export function focusQuest(id) { requestedQuest = id; }

export { objectiveDone } from './objective-progress.js';

function completedChecklist(state, quest) {
  const recorded = new Set(state.completedObjectives?.[quest.id] || []);
  for (const step of quest.objectives || []) {
    if (includedOnCompletion(kindOf(quest),step)) recorded.add(step.id);
  }
  return recorded;
}

function modeView(ctx) {
  const key = ctx.data.source?.season?.id || ctx.mode || ctx.data.source?.mode || 'regular';
  if (!modes.has(key)) modes.set(key, { kind: 'side', side: initialView('side'), story: initialView('story') });
  return modes.get(key);
}

export function renderRetiredQuest(ctx) {
  modeView(ctx).side.dossierOpen = false;
  return '<section class="q-empty" data-retired-quest role="status"><h2>Quest retired</h2><p>This side quest is no longer offered.</p><a class="btn" href="#quests/side">Browse side tasks</a></section>';
}

function applyNavigation(ctx, mode) {
  if (ctx.questTab === 'storyline') mode.kind = 'story';
  else if (ctx.questTab === 'side') mode.kind = 'side';
  if (Object.hasOwn(taskKinds, ctx.requestedTaskKind)) mode.kind = ctx.requestedTaskKind;
  if (!requestedQuest) return;
  const quest = ctx.data.quests.find(q => q.id === requestedQuest);
  requestedQuest = '';
  if (quest && Object.hasOwn(taskKinds, kindOf(quest))) {
    mode.kind = kindOf(quest);
    const view = mode[mode.kind];
    Object.assign(view, initialView(mode.kind), { selected: quest.id, dossierOpen: true });
    ctx.setTaskKind?.(mode.kind);
  }
}

function membership(values = [], id, included) {
  return included ? [...new Set([...values, id])] : values.filter(value => value !== id);
}

function mapsFor(quest) {
  if (Array.isArray(quest.maps)) return quest.maps;
  return quest.map && quest.map !== 'Any location' ? [quest.map] : [];
}

function prepareRows(ctx, view, results, quests) {
  const tracked = new Set(ctx.state.trackedQuests || []);
  const query = view.query.toLowerCase().trim();
  const statusOf = quest => results.get(quest.id).status;
  const rows = quests.filter(quest => {
    if (!matchesStatus(view.scope, statusOf(quest), tracked.has(quest.id))) return false;
    if (!matchesGoal(quest, view.goal)) return false;
    if (view.trader && view.trader !== quest.trader) return false;
    if (view.map && !mapsFor(quest).includes(view.map)) return false;
    if (view.faction && (quest.faction || 'unlisted') !== view.faction) return false;
    return !query || [quest.name, quest.trader, quest.description, ...mapsFor(quest), ...(quest.objectives || []).flatMap(o => [o.section, o.description])].join(' ').toLowerCase().includes(query);
  });
  rows.sort((a, b) => {
    if (view.sort === 'availability') {
      const byStatus = (chapterStatusRank[statusOf(a)] ?? 3) - (chapterStatusRank[statusOf(b)] ?? 3);
      if (byStatus) return byStatus;
    }
    if (view.sort === 'availability' || view.sort === 'chapter') {
      const order = (a.chapterOrder ?? Infinity) - (b.chapterOrder ?? Infinity);
      if (order) return order;
    }
    if (view.sort === 'progression') {
      const byStatus = statusRank(statusOf(a), tracked.has(a.id)) - statusRank(statusOf(b), tracked.has(b.id));
      if (byStatus) return byStatus;
    }
    if (view.sort === 'xp' && a.xp !== b.xp) return (b.xp || 0) - (a.xp || 0);
    if (view.sort === 'trader' && a.trader !== b.trader) return (a.trader || '').localeCompare(b.trader || '');
    if ((view.sort === 'level' || view.sort === 'progression') && a.level !== b.level) return (a.level || Infinity) - (b.level || Infinity);
    return a.name.localeCompare(b.name);
  });
  view.page = Math.min(view.page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const index = rows.findIndex(row => row.id === view.selected);
  if (index >= 0) view.page = Math.floor(index / pageSize);
  const shown = rows.slice(view.page * pageSize, (view.page + 1) * pageSize);
  const selected = index >= 0 ? rows[index] : shown[0];
  view.selected = selected?.id || '';
  if (!selected) view.dossierOpen = false;
  return { shown, selected, total: rows.length, catalogue: quests.length };
}

function options(ctx, values, active) {
  return values.map(([key, label]) => `<option value="${ctx.esc(key)}"${key === active ? ' selected' : ''}>${ctx.esc(label)}</option>`).join('');
}
function selectField(ctx, key, title, values, active) {
  return `<label class="q-filter"><span>${title}</span><select data-q-filter="${key}">${options(ctx, values, active)}</select>${ctx.icon('chevron-down', 14)}</label>`;
}
function distinct(values) { return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map(v => [v, v]); }
function extraFilterCount(view, story) {
  return [view.map, !story && view.trader, !story && view.faction, view.sort !== (story ? 'availability' : 'progression')].filter(Boolean).length;
}
function filters(ctx, view, quests, kind) {
  const story = kind === 'story';
  const label = taskKinds[kind].toLowerCase();
  const coverage = goalNote(ctx, quests, view.goal);
  const active = extraFilterCount(view, story);
  const sorts = story ? [['availability', 'Availability'], ['chapter', 'Chapter order'], ['name', 'Chapter name']]
    : [['progression', 'Progression'], ['level', 'Lowest level'], ['xp', 'Highest XP'], ['name', 'Quest name'], ['trader', 'Trader name']];
  return `<div class="q-filters"><label class="q-search">${ctx.icon('search', 17)}<input type="search" data-search aria-label="Search ${label} or objectives" placeholder="Search ${label} or objectives…" value="${ctx.esc(view.query)}"></label>
    ${selectField(ctx, 'scope', 'Status', statusOptions, view.scope)}
    ${!story ? selectField(ctx, 'goal', 'Progression goal', goalOptions, view.goal) : ''}
    <details class="journal-disclosure q-extra" data-q-extra${view.filtersOpen ? ' open' : ''}><summary>More filters <span data-q-extra-count>${active ? '(' + active + ')' : ''}</span></summary><div class="filter-fields">
    ${!story ? selectField(ctx, 'trader', 'Trader', [['', 'All traders'], ...distinct(quests.map(q => q.trader))], view.trader) : ''}
    ${selectField(ctx, 'map', 'Location', [['', 'All maps'], ...distinct(quests.flatMap(mapsFor))], view.map)}
    ${!story ? selectField(ctx, 'faction', 'Faction', [['', 'All factions'], ['Any', 'Both factions'], ['USEC', 'USEC only'], ['BEAR', 'BEAR only'], ['unlisted', 'Unlisted']], view.faction) : ''}
    ${selectField(ctx, 'sort', 'Sort by', sorts, view.sort)}</div></details></div><p class="q-goal-coverage" data-q-coverage${coverage ? '' : ' hidden'}>${coverage}</p>`;
}

function portrait(ctx, quest, large = false) {
  if (quest.kind === 'story') return `<span aria-hidden="true" class="q-chapter-icon">${ctx.icon('book-open', 21)}</span>`;
  const trader = quest.trader || 'Trader';
  return `<span aria-hidden="true" class="q-portrait${large ? ' q-portrait-large' : ''}"><span>${ctx.esc(trader.slice(0, 1))}</span>${quest.traderImage ? `<img alt="" src="${ctx.esc(quest.traderImage)}"${large ? '' : ' loading="lazy"'}>` : ''}</span>`;
}

function renderIndex(ctx, view, model, results, kind) {
  const { esc } = ctx;
  const start = model.total ? view.page * pageSize + 1 : 0;
  return `<div class="q-index-count"><h2>${kind === 'story' ? 'Chapters' : 'Quest index'}</h2><span>${model.total === model.catalogue ? '' : `${model.total} of `}<span data-quest-total>${model.catalogue}</span></span></div>
    ${model.total ? `<ul class="q-list">${model.shown.map(q => {
      const maps = mapsFor(q);
      const status = results.get(q.id).status;
      const isSelected = view.selected === q.id;
      const steps = q.objectives?.length || 0;
      const location = maps.length ? esc(maps[0]) + (maps.length > 1 ? ` +${maps.length - 1}` : '') : '';
      const meta = kind === 'side' ? [esc(q.trader || 'Trader'), location]
        : [`${steps} listed ${steps === 1 ? 'step' : 'steps'}`, location];
      return `<li><button type="button" class="q-row" data-quest-select="${esc(q.id)}"${isSelected ? ' aria-current="true"' : ''}>
        ${portrait(ctx, q)}<span class="q-row-text"><strong>${esc(q.name)}</strong>
        <span class="q-row-meta">${meta.filter(Boolean).join(' · ')}</span>
        <span class="q-row-flags">${statusMark(ctx, status)}${goalTags(q)}</span></span>${ctx.state.trackedQuests?.includes(q.id) ? `<span class="q-bookmarked" aria-label="Tracked">${ctx.icon('bookmark', 14)}</span>` : ''}</button></li>`;
    }).join('')}</ul>
    ${model.total > pageSize ? `<nav class="q-pages" aria-label="Quest index pages"><span>${start}–${Math.min(start + pageSize - 1, model.total)} of ${model.total}</span>
      <button type="button" data-q-page="-1" aria-label="Previous quest page"${view.page === 0 ? ' disabled' : ''}>${ctx.icon('chevron-left', 18)}</button>
      <button type="button" data-q-page="1" aria-label="Next quest page"${start + pageSize > model.total ? ' disabled' : ''}>${ctx.icon('chevron-right', 18)}</button></nav>` : ''}`
    : model.catalogue ? '<div class="q-empty"><p>No tasks match these filters.</p><button class="btn" type="button" data-q-reset>Clear filters</button></div>'
    : `<p class="q-note q-empty">No ${taskKinds[kind].toLowerCase()} are listed for this mode.</p>`}`;
}

function safeUrl(url) {
  try { const parsed = new URL(url); return parsed.protocol === 'https:' ? parsed.href : ''; }
  catch { return ''; }
}
function sourceLink(ctx, url, label) {
  const href = safeUrl(url);
  return href ? `<a href="${ctx.esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : '';
}

function localMinute(time) {
  const local = new Date(time);
  return new Date(time - local.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function completionTime(ctx, reason) {
  const id = reason.completedPrerequisiteId;
  if (!id) return '';
  const saved = ctx.state.questCompletedAt?.[id];
  const value = Number.isFinite(saved) && saved > 0 && saved <= Date.now() ? localMinute(saved) : '';
  const disabled = ctx.readOnly ? ' disabled' : '';
  return `<form class="q-time" data-q-time="${ctx.esc(id)}">
    <label>Prerequisite completed at <small>(local time)</small><input type="datetime-local" name="completedAt" value="${value}" max="${localMinute(Date.now())}"${disabled}></label>
    <button class="btn" type="submit"${disabled}>Save time</button>${value ? `<button class="q-related" type="button" data-clear-time="${ctx.esc(id)}"${disabled}>Clear time</button>` : ''}</form>`;
}

function questLinkById(ctx, id) {
  const quest = ctx.data.quests.find(q => q.id === id);
  return quest ? `<button type="button" class="q-related" data-req="${ctx.esc(id)}">${ctx.esc(quest.name)}</button>` : 'Unlisted quest';
}

function qualifyingTasks(ctx, reason) {
  if (!reason.qualifyingQuestIds?.length && !reason.qualifyingGroups?.length) return '';
  const recorded = recordedQuestStates(ctx.state,ctx.data.quests);
  const groups = reason.qualifyingGroups?.length ? reason.qualifyingGroups : reason.qualifyingQuestIds.map(id => ({
    rule: 'all', questIds: [id], complete: recorded.get(id) === 'complete'
  }));
  const rows = groups.map(group => {
    const links = group.questIds.map(id => questLinkById(ctx,id));
    const condition = links.length > 1 ? `<small>${group.rule === 'any' ? 'Any one' : 'All required'} for one credit</small>` : '';
    return `<li>${group.complete ? ctx.icon('check',15) : '<span aria-hidden="true">·</span>'}<div>${condition}${links.join(group.rule === 'any' ? ' or ' : ' + ')}${group.complete ? '<span class="q-sr"> · completed</span>' : ''}</div></li>`;
  }).join('');
  return `<details class="q-qualifying"><summary>Qualifying quests <small>${ctx.esc(reason.completedCount)} / ${ctx.esc(reason.requiredCount)} credits</small></summary><ul>${rows}</ul></details>`;
}

function kappaLinks(ctx, quest) {
  const edges = quest.kappaOptions || quest.kappaPath?.via || [];
  const states = {complete:'completed',active:'active',failed:'failed'};
  const rows = new Set();
  for (const edge of edges) {
    if (edge.questId === quest.id) continue;
    const related = questLinkById(ctx,edge.questId);
    if (edge.stage === 'trader') {
      rows.add(`Unlocks ${ctx.esc(edge.trader)} for ${related}.`);
    } else if (edge.stage === 'counter') {
      const threshold = `${edge.requiredCredits} of ${edge.groupCount} qualifying credits`;
      rows.add(`${related} requires ${threshold}. This task ${quest.kappaOptions ? 'is an option in its group' : 'is required to reach that total'}.`);
    } else {
      const status = edge.statuses.map(state => states[state]).filter(Boolean).join(' or ');
      rows.add(`Required ${status ? '(' + status + ') ' : ''}for ${related}.`);
    }
  }
  return rows.size ? `<div class="q-kappa-links">${[...rows].map(text => `<p>${text}</p>`).join('')}</div>` : '';
}

function requirements(ctx, reasons) {
  if (!reasons.length) return '<p class="q-note">No start requirements listed.</p>';
  const labels = {met:'Met', unmet:'Unmet', unknown:'Unconfirmed'};
  return `<ul class="q-conditions">${reasons.map(reason => {
    const marker = `<span class="q-condition-state q-condition-${reason.state}">${ctx.icon(reason.state === 'met' ? 'check' : reason.state === 'unknown' ? 'circle-help' : 'lock', 14)}${reason.permanent ? 'Unavailable' : reason.state === 'unknown' && reason.unknownKind === 'source' ? 'Unverified rule' : labels[reason.state]}</span>`;
    const label = ctx.esc(reason.label);
    const evidence = reason.evidenceLabel ? `<small class="q-evidence">${ctx.esc(reason.evidenceLabel)}</small>` : '';
    const chapter = reason.questId ? ctx.data.quests.find(q => q.id === reason.questId) : null;
    const evidenceLink = chapter ? `<button class="q-related" type="button" data-req="${ctx.esc(chapter.id)}">View ${ctx.esc(chapter.name)}</button>` : '';
    const source = sourceLink(ctx, reason.source, 'Source');
    if (reason.anyOfTasks?.length && reason.anyOfTasks.every(option => option.statuses?.length === 1 && option.statuses[0] === 'complete')) {
      const options = reason.anyOfTasks.map(option => questLinkById(ctx,option.id));
      return `<li>${marker}<div>Complete ${options.join(' or ')} ${source}${evidence}</div></li>`;
    }
    if (reason.profileField) {
      return `<li>${marker}<div>${label} <button type="button" class="q-related" data-character-field="${ctx.esc(reason.profileField)}">${ctx.readOnly ? 'View' : 'Edit'} character</button> ${source}${evidence}</div></li>`;
    }
    const pool = qualifyingTasks(ctx,reason);
    if (reason.key) {
      return `<li>${marker}<div><label class="q-condition-check"><input type="checkbox" data-gate="${ctx.esc(reason.key)}"${reason.state === 'met' ? ' checked' : ''}${ctx.readOnly ? ' disabled' : ''}>${label}</label> ${evidenceLink} ${source}${evidence}${pool}${completionTime(ctx, reason)}</div></li>`;
    }
    if (reason.traderId && reason.traderMetric) {
      const field = reason.traderMetric === 'level' ? 'trader level' : 'trader standing';
      const action = ctx.readOnly ? 'View trader' : (reason.state === 'unknown' ? 'Set ' : 'Edit ') + field;
      return `<li>${marker}<div>${label} <button type="button" class="q-related" data-trader-profile="${ctx.esc(reason.traderId)}" data-trader-metric="${ctx.esc(reason.traderMetric)}">${action}</button> ${source}${evidence}</div></li>`;
    }
    return `<li>${marker}<div>${reason.questId ? `<button class="q-related" type="button" data-req="${ctx.esc(reason.questId)}">${label}</button>` : `<span>${label}</span>`} ${source}${evidence}${pool}${completionTime(ctx, reason)}</div></li>`;
  }).join('')}</ul>`;
}

function startNotes(ctx, quest) {
  const notes = quest.startReference?.notes || [];
  if (!notes.length) return '';
  return `<details class="q-start-notes"><summary>Start requirement sources</summary><ul>${notes.map(note =>
    `<li>${ctx.esc(note.text)} ${sourceLink(ctx,note.source,'Source')}</li>`).join('')}</ul></details>`;
}

function objectiveChecklist(ctx, q, steps = q.objectives, grouped = false) {
  const { esc, state } = ctx;
  if (!steps?.length) return '<p class="q-note">No objectives listed.</p>';
  const groups = [];
  for (const step of steps) {
    const section = q.kind === 'story' ? step.section || '' : '';
    if (!groups.length || groups.at(-1).section !== section) groups.push({ section, items: [] });
    groups.at(-1).items.push(step);
  }
  const heading = group => {
    if (!group.section) return '';
    const choice = group.items[0].pendingChoice;
    const link = choice?.chapterId && (choice.chapterId === q.id
      ? `<button class="q-related" type="button" data-story-jump="${esc(choice.groupId)}">View decision</button>`
      : `<button class="q-related" type="button" data-req="${esc(choice.chapterId)}">View chapter</button>`);
    return `<h4 class="q-step-section">${esc(group.section)}${link ? ' ' + link : ''}</h4>`;
  };
  return groups.map(group => `${heading(group)}<ul class="q-objectives">${group.items.map(o => {
    const route = q.kind === 'story' && storyObjectiveRoute(state, q.id, o);
    const counter = objectiveCounter(ctx, q, o, !route?.locked);
    const qty = Number(o.count);
    const count = !counter && qty > 1 && !(o.description || '').match(new RegExp(`\\b${qty}\\b`)) ? ` <small>×${qty}</small>` : '';
    const depth = q.kind === 'story' && Number.isInteger(o.indent) ? Math.min(3, Math.max(0, o.indent)) : 0;
    const item = `<li${depth ? ` class="q-indented-step" style="--step-depth:${depth}"` : ''}>`;
    const qualifier = route?.requiredOnPath ? 'Required on this path' : o.optional ? 'Optional' : '';
    const description = `${esc(o.description || 'Objective')}${count}${qualifier ? ` <small>${qualifier}</small>` : ''}`;
    const waiver = editionObjectiveWaiver(state, q.id, o.id);
    if (waiver) return `${item}<span class="q-waived-step">${ctx.icon('minus', 16)}<span>${description}
      <small>Waived by edition · ${sourceLink(ctx, waiver.source, 'Waiver source')}</small></span></span></li>`;
    const historical = route?.historical;
    const reason = route?.locked && (!grouped || historical || !route.groupId)
      ? `<small class="q-step-condition">${historical ? 'Recorded earlier · ' : ''}${esc(route.reason)}</small>` : '';
    return `${item}<label><input type="checkbox" data-quest="${esc(q.id)}" data-objective="${esc(o.id)}"${objectiveDone(state, q.id, o, q.kind) ? ' checked' : ''}${ctx.readOnly || route?.locked && !historical ? ' disabled' : ''}>
      <span><span class="q-step-description">${description}</span>${reason}</span></label>${counter}</li>`;
  }).join('')}</ul>`).join('');
}

function storyFacts(ctx, quest) {
  const maps = mapsFor(quest);
  const related = (quest.chapterPrerequisites || []).map(id => ctx.data.quests.find(q => q.id === id)).filter(Boolean);
  if (!maps.length && !related.length) return '';
  return `<dl class="q-facts">${maps.length ? `<div><dt>Locations</dt><dd>${ctx.esc(maps.join(', '))}</dd></div>` : ''}
    ${related.length ? `<div><dt>Related chapters</dt><dd class="q-chapter-links">${related.map(q => `<button class="q-related" type="button" data-req="${ctx.esc(q.id)}">${ctx.esc(q.name)}</button>`).join('')}</dd></div>` : ''}</dl>`;
}

function traderRewardLines(ctx, quest) {
  const stages = { start: 'on acceptance', finish: 'on completion', failure: 'on failure' };
  const lines = new Map();
  for (const reward of traderUnlockRewards(quest, ctx.data)) {
    const name = ctx.traderProgress?.get(reward.traderId)?.name;
    if (name) lines.set(`Unlocks ${name} ${stages[reward.stage]}`, reward.source);
  }
  for (const reward of quest.traderStandingRewards || []) {
    if (!Number.isFinite(reward.value) || !reward.value || !stages[reward.stage]) continue;
    const name = ctx.data.traderLoyalty?.[reward.traderId]?.name || ctx.traderProgress?.get(reward.traderId)?.name || reward.traderId;
    lines.set(`${name} standing ${signedStanding(reward.value)} ${stages[reward.stage]}`, quest.url);
  }
  return [...lines].map(([line, source]) => `<p class="q-trader-reward">${ctx.icon('user-round', 16)}${ctx.esc(line)} ${sourceLink(ctx,source,'Source')}</p>`).join('');
}

export function isCurrentSideOffer(eventTask, sideTask) {
  return eventTask.kind === 'event' && eventTask.separateSideOffer === true && sideTask.kind === 'side'
    && eventTask.id !== sideTask.id && eventTask.providerQuestId === sideTask.id;
}

function eventArchiveLinks(ctx, sideTask) {
  if (sideTask.kind !== 'side') return '';
  return ctx.data.quests.filter(q => isCurrentSideOffer(q,sideTask)).map(q => {
    const event = ctx.data.events?.find(e => e.id === q.eventId);
    if (!event) return '';
    const target = questLink('events',{event:event.id,quest:q.id});
    return `<a href="${ctx.esc(target)}">${ctx.icon('calendar',16)}${ctx.esc(event.name)} archive</a>`;
  }).join('');
}

const savedStatuses = ['activeQuests','completedQuests','failedQuests'];
const savedSteps = ['completedObjectives','objectiveCounts','questCompletedAt'];

function hasQuestRecord(state, id) {
  return savedStatuses.some(key => state[key]?.includes(id)) || Boolean(state.completedObjectives?.[id]?.length)
    || Boolean(Object.keys(state.objectiveCounts?.[id] || {}).length) || Boolean(state.questCompletedAt?.[id]);
}

function clearUnavailableRecord(ctx, quest) {
  if (ctx.readOnly || kindOf(quest) !== 'side') return;
  const clear = latest => {
    if (!hasQuestRecord(latest, quest.id) || questAvailability(ctx.data, latest).get(quest.id)?.status !== 'unavailable') return;
    const patch = {};
    for (const key of savedStatuses) {
      if (latest[key]?.includes(quest.id)) patch[key] = latest[key].filter(id => id !== quest.id);
    }
    for (const key of savedSteps) {
      if (latest[key] && Object.hasOwn(latest[key], quest.id)) {
        const { [quest.id]: removed, ...others } = latest[key];
        patch[key] = others;
      }
    }
    return patch;
  };
  if (ctx.updateQuestProgress) return ctx.updateQuestProgress(clear);
  const patch = clear(ctx.state);
  if (patch) ctx.update(patch);
}

function dossier(ctx, q, result) {
  if (!q) return '';
  const { esc, state } = ctx;
  const { status, reasons, choiceFailure } = result;
  const conflictingHandIns = result.choiceConflict && status !== 'completed';
  const fixedStatus = status === 'unavailable' || Boolean(choiceFailure) || conflictingHandIns;
  const checklistCtx = fixedStatus ? Object.assign(Object.create(ctx), {readOnly:true}) : ctx;
  const tracked = state.trackedQuests?.includes(q.id) || false;
  const disabled = ctx.readOnly ? ' disabled' : '';
  const story = q.kind === 'story';
  const counted = q.objectives || [];
  const checked = counted.filter(o => objectiveDone(state, q.id, o, q.kind)).length;
  const maps = mapsFor(q);
  const active = status === 'active', complete = status === 'completed', failed = status === 'failed';
  const objectiveSection = story ? storySteps(checklistCtx, q, (steps, grouped) => objectiveChecklist(checklistCtx, q, steps, grouped)) :
    `<section class="q-objective-section"><div class="q-section-head"><h3>Objectives</h3>${counted.length ? `<span>${checked} / ${counted.length} checked</span>` : ''}</div>
    ${counted.length ? `<progress value="${checked}" max="${counted.length}" aria-label="Checked side objectives"></progress>` : ''}${objectiveChecklist(checklistCtx, q)}</section>`;
  const completionBlock = story && !complete && storyCompletionBlock(state, q.id);
  const statusControls = `<div class="q-state-actions">
    ${complete ? `<button class="btn" type="button" data-complete="${esc(q.id)}"${disabled}>${story ? 'Reopen chapter' : 'Reopen quest'}</button>` :
      `<button class="btn primary" type="button" data-complete="${esc(q.id)}"${completionBlock ? ' disabled aria-describedby="q-completion-block"' : disabled}>Mark completed</button>
      <button class="btn" type="button" data-active="${esc(q.id)}" aria-pressed="${active}"${disabled}>${active ? 'Clear active status' : 'Mark active'}</button>
      <button class="q-fail" type="button" data-fail="${esc(q.id)}"${disabled}>${failed ? 'Clear failure' : 'Mark failed'}</button>`}</div>
    ${completionBlock ? `<p class="q-step-condition" id="q-completion-block">${esc(completionBlock)}</p>` : ''}`;
  const statusNotice = choiceFailure && status === 'failed'
    ? `<p class="q-note">Handing in ${questLinkById(ctx, choiceFailure.id)} failed this quest. Reopen that hand-in to change the outcome.</p>`
    : conflictingHandIns
      ? `<p class="q-note">Conflicting hand-ins · ${result.choiceConflict.map(q => questLinkById(ctx,q.id)).join(' / ')}. Reopen the incorrect hand-in.</p>`
      : '<p class="q-note">This character cannot take this quest. See the start requirements.</p>';
  const clearSaved = status === 'unavailable' && kindOf(q) === 'side' && !ctx.readOnly && hasQuestRecord(state,q.id)
    ? `<details class="q-qualifying"><summary>Clear saved progress…</summary><p>Clear this quest’s recorded status, completion time, objective checks and quantities for this character.</p>
      <button type="button" class="btn" data-clear-unavailable="${esc(q.id)}">Clear this quest’s progress</button></details>` : '';
  const statusSections = `<section><div class="q-section-head"><h3>Start requirements</h3></div>${requirements(ctx, reasons)}${startNotes(ctx,q)}</section>
    <section><div class="q-section-head"><h3>${fixedStatus ? 'Quest status' : story ? 'Recorded chapter status' : 'Recorded quest status'}</h3></div>
    ${fixedStatus ? statusNotice + clearSaved : statusControls}</section>`;
  return `<article id="quest-detail-${esc(q.id)}" class="q-dossier">
    <button class="q-back" type="button" data-q-back>${ctx.icon('chevron-left', 15)}Quest index</button>
    <header class="q-dossier-head">${story ? '' : portrait(ctx, q, true)}<div>${story ? '' : `<div class="q-contact">${esc(q.trader || 'Trader')}</div>`}<h2 tabindex="-1">${esc(q.name)}</h2><div class="q-row-flags">${statusMark(ctx, status)}${goalTags(q)}</div></div></header>
    ${traderRewardLines(ctx,q)}${kappaLinks(ctx,q)}
    ${story && q.description ? `<p class="q-chapter-description">${esc(q.description)}</p>` : ''}
    ${story ? storyFacts(ctx, q) : `<dl class="q-facts"><div><dt>Location</dt><dd>${esc(maps.length ? maps.join(', ') : q.map || 'Unlisted')}</dd></div><div><dt>Minimum PMC level</dt><dd>${q.level ?? (q.gates?.minimumLevel === 0 ? 'No listed minimum' : 'Unknown')}</dd></div><div><dt>Faction</dt><dd>${esc(q.faction === 'Any' ? 'Both' : q.faction || 'Unlisted')}</dd></div><div><dt>Experience</dt><dd>${Number(q.xp || 0).toLocaleString('en-US')} XP</dd></div></dl>`}
    <div class="q-links"><button type="button" data-track="${esc(q.id)}" aria-pressed="${tracked}"${disabled}>${ctx.icon('bookmark', 16)}${tracked ? 'Tracked' : story ? 'Track chapter' : 'Track quest'}</button>
      ${ctx.hasQuestMap?.(q.id) ? `<button type="button" data-show-map="${esc(q.id)}">${ctx.icon('map-pin', 16)}Show on map</button>` : ''}<a href="${esc(questLink('unlock',{quest:q.id}))}">Plan access</a>${eventArchiveLinks(ctx,q)}${sourceLink(ctx, q.wikiUrl || q.url, story ? 'Chapter source' : q.wikiUrl ? 'Wiki reference' : 'Quest reference')}</div>
    ${story ? statusSections + objectiveSection : objectiveSection + statusSections}
  </article>`;
}

function panels(ctx, view, results, quests, kind) {
  const model = prepareRows(ctx, view, results, quests);
  return `<div class="q-workspace${view.dossierOpen ? ' shows-dossier' : ''}"><aside class="q-index" aria-label="Quest index">${renderIndex(ctx, view, model, results, kind)}</aside>
    <div class="q-file">${dossier(ctx, model.selected, results.get(model.selected?.id))}</div></div>`;
}

function seasonReferenceNote(ctx) {
  if (ctx.data.storySeasonVerified !== false) return '';
  const source = ctx.data.storySource;
  const verified = (source?.seasonIds || []).map(id => source.seasonNames?.[id]).filter(Boolean);
  const reference = verified.length
    ? `This chapter reference was verified for ${ctx.esc(new Intl.ListFormat('en-US').format(verified))}. ` : '';
  const season = ctx.esc(ctx.data.source.season?.name || 'this season');
  return `<p class="q-season-reference">${reference}Confirm story access for ${season} in the chapter’s start requirements.</p>`;
}

export function renderQuests(ctx) {
  const mode = modeView(ctx);
  const results = ctx.availability || questAvailability(ctx.data, ctx.state);
  applyNavigation(ctx, mode);
  const view = mode[mode.kind];
  const quests = ctx.data.quests.filter(q => kindOf(q) === mode.kind);
  return `<section class="quests-page"><h2 class="q-view-title">${mode.kind === 'story' ? 'Storyline' : 'Side tasks'}</h2>
    ${mode.kind === 'story' ? seasonReferenceNote(ctx) : ''}
    ${filters(ctx, view, quests, mode.kind)}<div data-q-panels>${panels(ctx, view, results, quests, mode.kind)}</div></section>`;
}

export function questStatusPatch(state, q, newStatus, completedAt, quests) {
  const completed = state.completedQuests?.includes(q.id);
  if (!completed && choiceOutcome(state,quests,q.id)) return {};
  if (!completed && newStatus === 'completed' && q.kind === 'story' && storyCompletionBlock(state,q.id,completedAt)) return {};
  const patch = {
    completedQuests: membership(state.completedQuests, q.id, newStatus === 'completed'),
    activeQuests: membership(state.activeQuests, q.id, newStatus === 'active'),
    failedQuests: membership(state.failedQuests, q.id, newStatus === 'failed'),
  };
  if (newStatus === 'completed') {
    patch.trackedQuests = membership(state.trackedQuests, q.id, false);
  } else if (completed) {
    patch.trackedQuests = membership(state.trackedQuests, q.id, true);
  }
  // Old saves may only have a completed quest ID. Materialize its checked side
  // objectives before reopening so the player can edit one without losing the rest.
  if ((newStatus === 'completed' && q.kind !== 'story') || (completed && kindOf(q) === 'side')) {
    const done = [...completedChecklist(state,q)];
    patch.completedObjectives = { ...state.completedObjectives, [q.id]: done };
    Object.assign(patch,patchCounts(state,q.id,done.map(id => [id,0])));
  }
  return patch;
}

function recordQuestChange(ctx, quest, edit, requireActive = false) {
  if (ctx.readOnly) return;
  // Read eligibility at write time: another tab may have changed the faction,
  // edition, prerequisite branch, or winning hand-in since this page rendered.
  const apply = state => {
    if (!currentQuest(quest,ctx.data || {})) return;
    const availability = state === ctx.state && ctx.availability ? ctx.availability
      : ctx.data?.quests && questAvailability(ctx.data,state);
    const result = availability?.get(quest.id);
    if (requireActive && result?.status !== 'active') return;
    if (result?.status === 'unavailable' || result?.choiceFailure || result?.choiceConflict && result.status !== 'completed') return;
    return edit(state);
  };
  if (ctx.updateQuestProgress) return ctx.updateQuestProgress(apply);
  const patch = apply(ctx.state);
  if (patch && Object.keys(patch).length) return ctx.update(patch);
}

export function recordStatus(ctx, q, newStatus) {
  return recordQuestChange(ctx,q,state => questStatusPatch(state,q,newStatus,undefined,ctx.data?.quests));
}

export function recordObjective(ctx, quest, objectiveId, checked, {requireActive = false} = {}) {
  const objective = quest.objectives?.find(o => o.id === objectiveId);
  if (!objective) return;
  return recordQuestChange(ctx,quest,state => {
    if (choiceOutcome(state,ctx.data?.quests,quest.id)?.winner || editionObjectiveWaiver(state,quest.id,objectiveId)) return;
    return objectivePatch(state,quest,objective,checked);
  },requireActive);
}

export function recordObjectiveProgress(ctx,quest,objectiveId,amount,{relative = false, requireActive = false} = {}) {
  const objective = quest.objectives?.find(step => step.id === objectiveId);
  if (!objective || !Number.isSafeInteger(amount)) return;
  return recordQuestChange(ctx,quest,state => {
    if (choiceOutcome(state,ctx.data?.quests,quest.id)?.winner || editionObjectiveWaiver(state,quest.id,objectiveId)) return;
    const progress = objectiveProgress(state,quest,objective);
    if (!progress) return;
    const value = Math.max(0,Math.min(progress.target,relative ? progress.current + amount : amount));
    if (value === progress.current) return;
    const route = quest.kind === 'story' && storyObjectiveRoute(state,quest.id,objective);
    if (route?.locked && !(route.historical && value === 0)) return;
    if (value === progress.target) return objectivePatch(state,quest,objective,true);
    const patch = progress.current === progress.target ? objectivePatch(state,quest,objective,false) : {};
    return {...patch,...patchCounts(state,quest.id,[[objectiveId,value]])};
  },requireActive);
}

function objectivePatch(state, quest, objective, checked) {
  const objectiveId = objective.id;
  if (checked && quest.kind === 'story' && storyObjectiveRoute(state,quest.id,objective).locked) return;
  const completed = state.completedQuests?.includes(quest.id);
  const recorded = completed ? completedChecklist(state,quest) : new Set(state.completedObjectives?.[quest.id] || []);
  if (checked) recorded.add(objectiveId);
  else recorded.delete(objectiveId);
  const patch = { completedObjectives: { ...state.completedObjectives, [quest.id]: [...recorded] },
    ...patchCounts(state,quest.id,[[objectiveId,0]]) };
  if (completed && !checked && includedOnCompletion(kindOf(quest),objective)) {
    patch.completedQuests = membership(state.completedQuests, quest.id, false);
    patch.activeQuests = membership(state.activeQuests, quest.id, true);
    patch.trackedQuests = membership(state.trackedQuests, quest.id, true);
  }
  return !checked && quest.kind === 'story' ? unlinkStoryReceipt(state,quest.id,objectiveId,patch) : patch;
}

export function bindQuests(ctx, container) {
  const root = container.querySelector('.quests-page');
  if (!root) return;
  bindStoryChoices(ctx, root);
  bindObjectiveCounters(ctx, root, container, recordObjectiveProgress);
  const mode = modeView(ctx);
  const view = mode[mode.kind];
  const quests = ctx.data.quests.filter(q => kindOf(q) === mode.kind);
  // Filters and selections do not mutate the profile, so reuse its evaluated conditions.
  let results;
  const restoreIndex = () => {
    const list = root.querySelector('.q-list');
    if (list) list.scrollTop = view.scrollTop;
  };
  restoreIndex();
  root.addEventListener('scroll', event => {
    if (event.target.matches?.('.q-list')) view.scrollTop = event.target.scrollTop;
  }, true);
  const redraw = () => {
    results ??= ctx.availability || questAvailability(ctx.data, ctx.state);
    root.querySelector('[data-q-panels]').innerHTML = panels(ctx, view, results, quests, mode.kind);
    const coverage = root.querySelector('[data-q-coverage]');
    coverage.innerHTML = goalNote(ctx, quests, view.goal);
    coverage.hidden = !coverage.textContent;
    restoreIndex();
  };
  const selected = () => ctx.data.quests.find(q => q.id === view.selected);
  const extraFilters = root.querySelector('[data-q-extra]');
  extraFilters.addEventListener('toggle', () => { view.filtersOpen = extraFilters.open; });
  const updateFilter = (key, value) => {
    view[key] = value;
    if (key !== 'query') {
      const active = extraFilterCount(view, mode.kind === 'story');
      extraFilters.querySelector('[data-q-extra-count]').textContent = active ? '(' + active + ')' : '';
    }
    Object.assign(view, { selected: '', page: 0, scrollTop: 0, dossierOpen: false });
    ctx.setSelectedQuest?.('');
    redraw();
  };
  root.addEventListener('error', event => {
    if (event.target.matches?.('.q-portrait img')) event.target.hidden = true;
  }, true);
  root.addEventListener('input', event => {
    if (event.target.matches('[data-search]')) updateFilter('query', event.target.value);
    if (event.target.matches('input[name="completedAt"]')) {
      event.target.max = localMinute(Date.now());
      event.target.setCustomValidity('');
    }
  });
  root.addEventListener('submit', event => {
    const form = event.target.closest('form[data-q-time]');
    if (!form) return;
    event.preventDefault();
    if (ctx.readOnly) return;
    const input = form.elements.namedItem('completedAt');
    const timings = { ...ctx.state.questCompletedAt };
    const time = Date.parse(input.value);
    if (input.value && (!Number.isFinite(time) || time <= 0 || time > Date.now() || localMinute(time) !== input.value)) {
      input.setCustomValidity('Choose a valid local time in the past.');
      input.reportValidity();
      return;
    }
    if (input.value) timings[form.dataset.qTime] = time;
    else delete timings[form.dataset.qTime];
    ctx.update({ questCompletedAt: timings });
  });
  root.addEventListener('change', event => {
    const el = event.target;
    if (el.disabled) return;
    if (el.dataset.qFilter) { updateFilter(el.dataset.qFilter, el.value); return; }
    if (ctx.readOnly) return;
    if ('gate' in el.dataset) {
      ctx.update({ confirmedGates: membership(ctx.state.confirmedGates, el.dataset.gate, el.checked) });
    } else if ('objective' in el.dataset) {
      const q = selected();
      if (!q) return;
      const write = () => recordObjective(ctx, q, el.dataset.objective, el.checked);
      if (q.kind === 'story') withStoryFocus(root, q.id, write, () => {
        const next = [...container.querySelectorAll('[data-objective]')].find(input => input.dataset.objective === el.dataset.objective);
        const pathSteps = next?.closest('details');
        if (pathSteps) pathSteps.open = true;
        next?.focus({ preventScroll: true });
      });
      else write();
    }
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const d = button.dataset;
    if (d.questSelect) {
      view.selected = d.questSelect; view.dossierOpen = true;
      ctx.setSelectedQuest?.(d.questSelect);
      redraw();
      const mobile = root.ownerDocument.defaultView.matchMedia('(max-width: 700px)').matches;
      root.querySelector('.q-dossier h2')?.focus({ preventScroll: !mobile });
    } else if ('qBack' in d) {
      view.dossierOpen = false;
      ctx.setSelectedQuest?.('');
      redraw();
      root.querySelector('.q-row[aria-current]')?.focus();
    } else if ('qPage' in d) {
      Object.assign(view, { page: view.page + Number(d.qPage), selected: '', scrollTop: 0, dossierOpen: false });
      ctx.setSelectedQuest?.('');
      redraw();
      root.querySelector('.q-row')?.focus({ preventScroll: true });
    } else if ('req' in d) {
      ctx.openQuest(d.req);
    } else if ('qReset' in d) {
      Object.assign(view, initialView(mode.kind));
      ctx.setSelectedQuest?.('');
      ctx.rerender();
    } else if ('characterField' in d) ctx.openProfile?.(d.characterField);
    else if ('traderProfile' in d) ctx.openProfile?.(d.traderProfile, d.traderMetric);
    else if ('showMap' in d) ctx.showQuestMap(d.showMap);
    else if (!ctx.readOnly) {
      const q = selected();
      if (!q) return;
      if (d.clearUnavailable === q.id) return clearUnavailableRecord(ctx, q);
      if ('clearTime' in d) {
        const timings = { ...ctx.state.questCompletedAt };
        delete timings[d.clearTime];
        ctx.update({ questCompletedAt: timings });
      } else if ('track' in d) ctx.update({ trackedQuests: membership(ctx.state.trackedQuests, q.id, !ctx.state.trackedQuests?.includes(q.id)) });
      else if ('complete' in d) recordStatus(ctx, q, ctx.state.completedQuests?.includes(q.id) ? 'active' : 'completed');
      else if ('active' in d) recordStatus(ctx, q, ctx.state.activeQuests?.includes(q.id) ? '' : 'active');
      else if ('fail' in d) recordStatus(ctx, q, ctx.state.failedQuests?.includes(q.id) ? '' : 'failed');
    }
  });
}
