import { questAvailability } from './availability.js';

const pageSize = 25;
const statusNames = {
  available: 'Available', active: 'Active', 'needs-confirmation': 'Needs confirmation',
  blocked: 'Locked', completed: 'Completed', failed: 'Failed',
};
const statusIcons = {
  available: 'circle-check', active: 'activity', 'needs-confirmation': 'circle-help',
  blocked: 'lock', completed: 'check-check', failed: 'x',
};
const modes = new Map();
let requestedQuest = '';

const taskKinds = { side: 'Side tasks', story: 'Story tasks' };
const kindOf = quest => quest.kind === 'story' ? 'story' : 'side';

function initialView(kind) {
  return { query: '', scope: 'all', trader: '', map: '', faction: '', sort: kind === 'story' ? 'chapter' : 'progression',
    selected: '', page: 0, scrollTop: 0, dossierOpen: false };
}

export function focusQuest(id) { requestedQuest = id; }

export function objectiveDone(state, questId, objective, kind = 'side') {
  return Boolean(state.completedObjectives?.[questId]?.includes(objective.id)
    || (kind !== 'story' && !objective.optional && state.completedQuests?.includes(questId)));
}

function modeView(ctx) {
  const key = ctx.data.source?.season?.id || ctx.mode || ctx.data.source?.mode || 'regular';
  if (!modes.has(key)) modes.set(key, { kind: 'side', side: initialView('side'), story: initialView('story') });
  return modes.get(key);
}

function applyNavigation(ctx, mode) {
  if (Object.hasOwn(taskKinds, ctx.requestedTaskKind)) mode.kind = ctx.requestedTaskKind;
  if (!requestedQuest) return;
  const quest = ctx.data.quests.find(q => q.id === requestedQuest);
  requestedQuest = '';
  if (quest) {
    mode.kind = kindOf(quest);
    Object.assign(mode[mode.kind], initialView(mode.kind), { selected: quest.id, dossierOpen: true });
    ctx.setTaskKind?.(mode.kind);
  }
}

function categoryBar(ctx, kind, sideCount, storyCount) {
  return `<div class="q-categories" role="group" aria-label="Task category">${Object.entries(taskKinds).map(([id, label]) => {
    const count = id === 'side' ? sideCount : storyCount;
    return `<button type="button" data-q-kind="${id}" aria-pressed="${kind === id}" aria-label="${label}, ${count} total">
      ${ctx.icon(id === 'side' ? 'clipboard-list' : 'book-open', 17)} ${label}<span aria-hidden="true">${count}</span></button>`;
  }).join('')}</div>`;
}

function membership(values = [], id, included) {
  return included ? [...new Set([...values, id])] : values.filter(value => value !== id);
}

function mapsFor(quest) {
  if (Array.isArray(quest.maps)) return quest.maps;
  return quest.map && quest.map !== 'Any location' ? [quest.map] : [];
}

function ranked(status, tracked) {
  if (status === 'active') return 0;
  if (tracked) return 1;
  return ['available', 'needs-confirmation', 'blocked', 'completed', 'failed'].indexOf(status) + 2;
}

function prepareRows(ctx, view, results, quests) {
  const tracked = new Set(ctx.state.trackedQuests || []);
  const query = view.query.toLowerCase().trim();
  const statusOf = quest => results.get(quest.id).status;
  const rows = quests.filter(quest => {
    if (view.scope === 'tracked' && !tracked.has(quest.id)) return false;
    if (view.scope !== 'all' && view.scope !== 'tracked' && view.scope !== statusOf(quest)) return false;
    if (view.trader && view.trader !== quest.trader) return false;
    if (view.map && !mapsFor(quest).includes(view.map)) return false;
    if (view.faction && (quest.faction || 'unlisted') !== view.faction) return false;
    return !query || [quest.name, quest.trader, quest.description, ...mapsFor(quest), ...(quest.objectives || []).flatMap(o => [o.section, o.description])].join(' ').toLowerCase().includes(query);
  });
  rows.sort((a, b) => {
    if (view.sort === 'chapter') {
      const order = (a.chapterOrder ?? Infinity) - (b.chapterOrder ?? Infinity);
      if (order) return order;
    }
    if (view.sort === 'progression') {
      const byStatus = ranked(statusOf(a), tracked.has(a.id)) - ranked(statusOf(b), tracked.has(b.id));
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
function filters(ctx, view, quests, kind) {
  const story = kind === 'story';
  const label = taskKinds[kind].toLowerCase();
  const statusOptions = [['all', 'All statuses'], ['tracked', 'Tracked'], ...Object.entries(statusNames)];
  const sorts = story ? [['chapter', 'Chapter order'], ['progression', 'Progression'], ['name', 'Chapter name']]
    : [['progression', 'Progression'], ['level', 'Lowest level'], ['xp', 'Highest XP'], ['name', 'Quest name'], ['trader', 'Trader name']];
  return `<div class="q-filters"><label class="q-search">${ctx.icon('search', 17)}<input type="search" data-search aria-label="Search ${label} or objectives" placeholder="Search ${label} or objectives…" value="${ctx.esc(view.query)}"></label>
    ${selectField(ctx, 'scope', 'Status', statusOptions, view.scope)}
    ${!story ? selectField(ctx, 'trader', 'Trader', [['', 'All traders'], ...distinct(quests.map(q => q.trader))], view.trader) : ''}
    ${selectField(ctx, 'map', 'Location', [['', 'All maps'], ...distinct(quests.flatMap(mapsFor))], view.map)}
    ${!story ? selectField(ctx, 'faction', 'Faction', [['', 'All factions'], ['Any', 'Both factions'], ['USEC', 'USEC only'], ['BEAR', 'BEAR only'], ['unlisted', 'Unlisted']], view.faction) : ''}
    ${selectField(ctx, 'sort', 'Sort by', sorts, view.sort)}</div>`;
}

function portrait(ctx, quest, large = false) {
  if (quest.kind === 'story') return `<span aria-hidden="true" class="q-chapter-icon">${ctx.icon('book-open', 21)}</span>`;
  const trader = quest.trader || 'Trader';
  return `<span aria-hidden="true" class="q-portrait${large ? ' q-portrait-large' : ''}"><span>${ctx.esc(trader.slice(0, 1))}</span>${quest.traderImage ? `<img alt="" src="${ctx.esc(quest.traderImage)}"${large ? '' : ' loading="lazy"'}>` : ''}</span>`;
}

function statusMark(ctx, status) {
  return `<span class="q-status q-status-${status}">${ctx.icon(statusIcons[status], 14)}${statusNames[status]}</span>`;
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
        ${statusMark(ctx, status)}</span>${ctx.state.trackedQuests?.includes(q.id) ? `<span class="q-bookmarked" aria-label="Tracked">${ctx.icon('bookmark', 14)}</span>` : ''}</button></li>`;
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

function requirements(ctx, reasons) {
  if (!reasons.length) return '<p class="q-note">No start requirements listed.</p>';
  const labels = {met:'Met', unmet:'Unmet', unknown:'Unconfirmed'};
  return `<ul class="q-conditions">${reasons.map(reason => {
    const marker = `<span class="q-condition-state q-condition-${reason.state}">${ctx.icon(reason.state === 'met' ? 'check' : reason.state === 'unknown' ? 'circle-help' : 'lock', 14)}${labels[reason.state]}</span>`;
    const label = ctx.esc(reason.label);
    if (reason.key) {
      return `<li>${marker}<div><label class="q-condition-check"><input type="checkbox" data-gate="${ctx.esc(reason.key)}"${reason.state === 'met' ? ' checked' : ''}${ctx.readOnly ? ' disabled' : ''}>${label}</label> ${sourceLink(ctx, reason.source, 'Source')}${completionTime(ctx, reason)}</div></li>`;
    }
    if (reason.traderId && reason.traderMetric) {
      const field = reason.traderMetric === 'level' ? 'trader level' : 'trader standing';
      const action = ctx.readOnly ? 'View trader' : (reason.state === 'unknown' ? 'Set ' : 'Edit ') + field;
      return `<li>${marker}<div>${label} <button type="button" class="q-related" data-trader-profile="${ctx.esc(reason.traderId)}" data-trader-metric="${ctx.esc(reason.traderMetric)}">${action}</button></div></li>`;
    }
    return `<li>${marker}<div>${reason.questId ? `<button class="q-related" type="button" data-req="${ctx.esc(reason.questId)}">${label}</button>` : `<span>${label}</span>`}${completionTime(ctx, reason)}</div></li>`;
  }).join('')}</ul>`;
}

function objectiveChecklist(ctx, q) {
  const { esc, state } = ctx;
  if (!q.objectives?.length) return '<p class="q-note">No objectives listed.</p>';
  const groups = [];
  for (const step of q.objectives) {
    const section = q.kind === 'story' ? step.section || '' : '';
    if (!groups.length || groups.at(-1).section !== section) groups.push({ section, items: [] });
    groups.at(-1).items.push(step);
  }
  return groups.map(group => `${group.section ? `<h4 class="q-step-section">${esc(group.section)}</h4>` : ''}<ul class="q-objectives">${group.items.map(o => {
    const qty = Number(o.count);
    const count = qty > 1 && !(o.description || '').match(new RegExp(`\\b${qty}\\b`)) ? ` <small>×${qty}</small>` : '';
    const depth = q.kind === 'story' && Number.isInteger(o.indent) ? Math.min(3, Math.max(0, o.indent)) : 0;
    return `<li${depth ? ` class="q-indented-step" style="--step-depth:${depth}"` : ''}><label><input type="checkbox" data-quest="${esc(q.id)}" data-objective="${esc(o.id)}"${objectiveDone(state, q.id, o, q.kind) ? ' checked' : ''}${ctx.readOnly ? ' disabled' : ''}>
      <span>${esc(o.description || 'Objective')}${count}${o.optional ? ' <small>Optional</small>' : ''}</span></label></li>`;
  }).join('')}</ul>`).join('');
}

function storyFacts(ctx, quest) {
  const maps = mapsFor(quest);
  const related = (quest.chapterPrerequisites || []).map(id => ctx.data.quests.find(q => q.id === id)).filter(Boolean);
  if (!maps.length && !related.length) return '';
  return `<dl class="q-facts">${maps.length ? `<div><dt>Locations</dt><dd>${ctx.esc(maps.join(', '))}</dd></div>` : ''}
    ${related.length ? `<div><dt>Related chapters</dt><dd class="q-chapter-links">${related.map(q => `<button class="q-related" type="button" data-req="${ctx.esc(q.id)}">${ctx.esc(q.name)}</button>`).join('')}</dd></div>` : ''}</dl>`;
}

function dossier(ctx, q, result) {
  if (!q) return '';
  const { esc, state } = ctx;
  const { status, reasons } = result;
  const tracked = state.trackedQuests?.includes(q.id) || false;
  const disabled = ctx.readOnly ? ' disabled' : '';
  const story = q.kind === 'story';
  const counted = story ? q.objectives || [] : (q.objectives || []).filter(o => !o.optional);
  const checked = counted.filter(o => objectiveDone(state, q.id, o, q.kind)).length;
  const maps = mapsFor(q);
  const active = status === 'active', complete = status === 'completed', failed = status === 'failed';
  const objectiveSection = `<section class="q-objective-section"><div class="q-section-head"><h3>${story ? 'Chapter steps' : 'Objectives'}</h3>${counted.length ? `<span>${checked} / ${counted.length} ${story ? 'checked' : 'required'}</span>` : ''}</div>
    ${counted.length ? `<progress value="${checked}" max="${counted.length}" aria-label="${story ? 'Checked chapter steps' : 'Required objective progress'}"></progress>` : ''}
    ${story && q.referenceCoverage?.partial ? '<p class="q-branch-note">The chapter source lists only some objectives.</p>' : ''}
    ${story && q.branching ? '<p class="q-branch-note">This chapter has alternative paths. Check the steps you took.</p>' : ''}${objectiveChecklist(ctx, q)}</section>`;
  const statusSections = `<section><div class="q-section-head"><h3>Start requirements</h3></div>${requirements(ctx, reasons)}</section>
    <section><div class="q-section-head"><h3>${story ? 'Recorded chapter status' : 'Recorded quest status'}</h3></div><div class="q-state-actions">
    ${complete ? `<button class="btn" type="button" data-complete="${esc(q.id)}"${disabled}>${story ? 'Reopen chapter' : 'Reopen quest'}</button>` :
      `<button class="btn primary" type="button" data-complete="${esc(q.id)}"${disabled}>Mark completed</button>
      <button class="btn" type="button" data-active="${esc(q.id)}" aria-pressed="${active}"${disabled}>${active ? 'Clear active status' : 'Mark active'}</button>
      <button class="q-fail" type="button" data-fail="${esc(q.id)}"${disabled}>${failed ? 'Clear failure' : 'Mark failed'}</button>`}</div></section>`;
  return `<article id="quest-detail-${esc(q.id)}" class="q-dossier">
    <button class="q-back" type="button" data-q-back>${ctx.icon('chevron-left', 15)}Quest index</button>
    <header class="q-dossier-head">${story ? '' : portrait(ctx, q, true)}<div>${story ? '' : `<div class="q-contact">${esc(q.trader || 'Trader')}</div>`}<h2 tabindex="-1">${esc(q.name)}</h2>${statusMark(ctx, status)}</div></header>
    ${story && q.description ? `<p class="q-chapter-description">${esc(q.description)}</p>` : ''}
    ${story ? storyFacts(ctx, q) : `<dl class="q-facts"><div><dt>Location</dt><dd>${esc(maps.length ? maps.join(', ') : q.map || 'Unlisted')}</dd></div><div><dt>Minimum level</dt><dd>${q.level || 'Unlisted'}</dd></div><div><dt>Faction</dt><dd>${esc(q.faction === 'Any' ? 'Both' : q.faction || 'Unlisted')}</dd></div><div><dt>Experience</dt><dd>${Number(q.xp || 0).toLocaleString('en-US')} XP</dd></div></dl>`}
    <div class="q-links"><button type="button" data-track="${esc(q.id)}" aria-pressed="${tracked}"${disabled}>${ctx.icon('bookmark', 16)}${tracked ? 'Tracked' : story ? 'Track chapter' : 'Track quest'}</button>
      ${ctx.hasQuestMap?.(q.id) ? `<button type="button" data-show-map="${esc(q.id)}">${ctx.icon('map-pin', 16)}Show on map</button>` : ''}${sourceLink(ctx, q.wikiUrl || q.url, story ? 'Chapter source' : q.wikiUrl ? 'Wiki reference' : 'Quest reference')}</div>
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
  applyNavigation(ctx, mode);
  const view = mode[mode.kind];
  const chapters = ctx.data.quests.filter(q => q.kind === 'story');
  const quests = mode.kind === 'story' ? chapters : ctx.data.quests.filter(q => q.kind !== 'story');
  const results = ctx.availability || questAvailability(ctx.data, ctx.state);
  return `<section class="quests-page"><header class="page-heading q-header"><h1>Quest tracker</h1>
    <button class="q-profile" type="button" data-q-profile aria-label="Edit character level and faction">${ctx.icon('user-round', 16)}Level ${ctx.state.level || 1} · ${ctx.esc(ctx.state.faction || 'Set faction')}${ctx.icon('pencil', 13)}</button></header>
    ${categoryBar(ctx, mode.kind, ctx.data.quests.length - chapters.length, chapters.length)}
    ${mode.kind === 'story' ? seasonReferenceNote(ctx) : ''}
    ${filters(ctx, view, quests, mode.kind)}<div data-q-panels>${panels(ctx, view, results, quests, mode.kind)}</div></section>`;
}

function recordStatus(ctx, q, newStatus) {
  const { state } = ctx;
  const completed = state.completedQuests?.includes(q.id);
  const patch = {
    completedQuests: membership(state.completedQuests, q.id, newStatus === 'completed'),
    activeQuests: membership(state.activeQuests, q.id, newStatus === 'active'),
    failedQuests: membership(state.failedQuests, q.id, newStatus === 'failed'),
  };
  if (newStatus === 'completed') {
    patch.trackedQuests = membership(state.trackedQuests, q.id, false);
    if (q.kind !== 'story') {
      const required = (q.objectives || []).filter(o => !o.optional).map(o => o.id);
      patch.completedObjectives = { ...state.completedObjectives, [q.id]: [...new Set([...(state.completedObjectives?.[q.id] || []), ...required])] };
    }
  } else if (completed) {
    patch.trackedQuests = membership(state.trackedQuests, q.id, true);
  }
  ctx.update(patch);
}

export function bindQuests(ctx, container) {
  const root = container.querySelector('.quests-page');
  if (!root) return;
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
    restoreIndex();
  };
  const selected = () => ctx.data.quests.find(q => q.id === view.selected);
  const updateFilter = (key, value) => {
    view[key] = value;
    Object.assign(view, { selected: '', page: 0, scrollTop: 0, dossierOpen: false });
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
      const { state } = ctx;
      const completed = state.completedQuests?.includes(q.id);
      const checked = new Set(state.completedObjectives?.[q.id] || []);
      if (completed && q.kind !== 'story') (q.objectives || []).filter(o => !o.optional).forEach(o => checked.add(o.id));
      if (el.checked) checked.add(el.dataset.objective);
      else checked.delete(el.dataset.objective);
      const patch = { completedObjectives: { ...state.completedObjectives, [q.id]: [...checked] } };
      if (completed && q.kind !== 'story' && !el.checked && !q.objectives.find(o => o.id === el.dataset.objective)?.optional) {
        patch.completedQuests = membership(state.completedQuests, q.id, false);
        patch.activeQuests = membership(state.activeQuests, q.id, true);
        patch.trackedQuests = membership(state.trackedQuests, q.id, true);
      }
      ctx.update(patch);
    }
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const d = button.dataset;
    if (Object.hasOwn(taskKinds, d.qKind)) {
      if (mode.kind === d.qKind) return;
      mode.kind = d.qKind;
      ctx.setTaskKind?.(d.qKind);
      ctx.rerender();
      container.querySelector(`[data-q-kind="${d.qKind}"]`)?.focus({ preventScroll: true });
    } else if (d.questSelect) {
      view.selected = d.questSelect; view.dossierOpen = true; redraw();
      const mobile = root.ownerDocument.defaultView.matchMedia('(max-width: 700px)').matches;
      root.querySelector('.q-dossier h2')?.focus({ preventScroll: !mobile });
    } else if ('qBack' in d) {
      view.dossierOpen = false; redraw();
      root.querySelector('.q-row[aria-current]')?.focus();
    } else if ('qPage' in d) {
      Object.assign(view, { page: view.page + Number(d.qPage), selected: '', scrollTop: 0, dossierOpen: false }); redraw();
      root.querySelector('.q-row')?.focus({ preventScroll: true });
    } else if ('qReset' in d || 'req' in d) {
      if (d.req) focusQuest(d.req);
      else Object.assign(view, initialView(mode.kind));
      ctx.rerender();
    } else if ('traderProfile' in d) ctx.openProfile?.(d.traderProfile, d.traderMetric);
    else if ('qProfile' in d) ctx.openProfile?.();
    else if ('showMap' in d) ctx.showQuestMap(d.showMap);
    else if (!ctx.readOnly) {
      const q = selected();
      if (!q) return;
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
