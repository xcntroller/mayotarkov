import { questAvailability } from './availability.js';
import { goalNote, goalOptions, goalTags, matchesGoal, statusMark } from './quest-labels.js';
import { matchesTaskScope, setSideTaskFilter, sideTaskScopes } from './quests.js';

const rowLimit = 8;
const views = new Map();
const priority = {active: 0, available: 2, 'needs-confirmation': 3, blocked: 4, completed: 5, failed: 6};

function viewFor(ctx) {
  const key = ctx.data.source?.season?.id || ctx.mode || ctx.data.source?.mode || 'regular';
  if (!views.has(key)) views.set(key, { query: '', scope: 'roster', autoCatalogue: false, goal: 'all', expanded: null, limits: new Map() });
  return views.get(key);
}

function traderGroups(ctx, view, availability) {
  const roster = ctx.data.quests.filter(q => q.kind !== 'story');
  const tracked = new Set(ctx.state.trackedQuests || []);
  const query = view.query.trim().toLowerCase();
  const byTrader = new Map();
  let total = 0, finished = 0;
  for (const q of roster) {
    if (['USEC', 'BEAR'].includes(ctx.state.faction) && ['USEC', 'BEAR'].includes(q.faction) && q.faction !== ctx.state.faction) continue;
    if (!matchesGoal(q, view.goal)) continue;
    const trader = q.trader || 'Unknown trader';
    if (query && ![q.name, trader].some(value => value.toLowerCase().includes(query))) continue;
    const result = availability.get(q.id);
    const status = result?.status;
    if (!status) continue;
    const inScope = matchesTaskScope(view.scope, result, tracked.has(q.id));
    if (view.scope === 'roster' && !inScope) continue;
    if (!byTrader.has(trader)) byTrader.set(trader, {trader, portrait: q.traderImage, total: 0, available: 0, active: 0, completed: 0, tasks: []});
    const group = byTrader.get(trader);
    total++;
    group.total++;
    if (status === 'completed') finished++;
    if (['available', 'active', 'completed'].includes(status)) group[status]++;
    if (!inScope) continue;
    group.tasks.push({ q, status, rank: tracked.has(q.id) && status !== 'active' ? 1 : priority[status] });
  }
  const groups = [...byTrader.values()].filter(group => group.tasks.length).sort((a, b) => a.trader.localeCompare(b.trader));
  let matched = 0;
  for (const group of groups) {
    matched += group.tasks.length;
    group.tasks.sort((a, b) => a.rank - b.rank || (a.q.level ?? Infinity) - (b.q.level ?? Infinity) || a.q.name.localeCompare(b.q.name));
  }
  if (view.expanded === null) {
    const first = groups.find(g => g.active > 0) || groups.find(g => g.available > 0) || groups[0];
    view.expanded = new Set(first ? [first.trader] : []);
  }
  return { groups, roster, total, finished, matched };
}

function options(ctx, choices, current) {
  return choices.map(([value, name]) => `<option value="${ctx.esc(value)}"${value === current ? ' selected' : ''}>${ctx.esc(name)}</option>`).join('');
}

function taskRows(ctx, group, view, index) {
  const limit = view.limits.get(group.trader) || rowLimit;
  const rows = group.tasks.slice(0, limit);
  return `<div class="to-tasks" id="to-group-${index}"><ul>${rows.map(({ q, status }) => `<li>
    <button type="button" class="to-task" data-to-quest="${ctx.esc(q.id)}">
      <span class="to-task-name">${ctx.esc(q.name)}</span><span class="to-tags">${goalTags(q)}</span>
      <span class="to-level">${q.level ? `Lv. ${Number(q.level)}` : ''}</span>${statusMark(ctx, status)}${ctx.icon('chevron-right', 14)}
    </button></li>`).join('')}</ul>${rows.length < group.tasks.length ? `
    <button class="to-more" type="button" data-to-more="${ctx.esc(group.trader)}">Show ${Math.min(rowLimit, group.tasks.length - rows.length)} more <span>(${rows.length} of ${group.tasks.length})</span></button>` : ''}</div>`;
}

function traderSection(ctx, group, view, index) {
  const { esc } = ctx;
  const expanded = view.expanded.has(group.trader);
  const caption = group.tasks.length === group.total
    ? `${group.total} ${group.total === 1 ? 'task' : 'tasks'}`
    : `${group.tasks.length} matching · ${group.total} total`;
  return `<section class="to-group"><h3><button class="to-group-head" type="button" data-to-trader="${esc(group.trader)}" aria-expanded="${expanded}"${expanded ? ` aria-controls="to-group-${index}"` : ''}>
    <span class="to-trader"><span class="to-portrait" aria-hidden="true">${esc(group.trader.slice(0,1))}${group.portrait ? `<img alt="" loading="lazy" src="${esc(group.portrait)}">` : ''}</span>
      <span><strong>${esc(group.trader)}</strong><small>${caption}</small></span></span>
    <span class="to-count"><b>${group.available}</b> Available</span>
    <span class="to-count"><b>${group.active}</b> Active</span>
    <span class="to-completion"><span>${group.completed} / ${group.total} completed</span><progress value="${group.completed}" max="${group.total}" aria-label="${esc(group.trader)} task completion"></progress></span>
    ${ctx.icon(expanded ? 'chevron-up' : 'chevron-down', 17)}</button></h3>
    ${expanded ? taskRows(ctx, group, view, index) : ''}</section>`;
}

function groupList(ctx, view, availability) {
  const { groups, roster, total, finished, matched } = traderGroups(ctx, view, availability);
  const coverage = goalNote(ctx, roster, view.goal);
  const summary = groups.length ? `${matched} ${matched === 1 ? 'task' : 'tasks'} across ${groups.length} ${groups.length === 1 ? 'trader' : 'traders'}`
    : 'No matching tasks';
  const reset = view.query || view.scope !== 'roster' || view.goal !== 'all';
  const faction = ['USEC', 'BEAR'].includes(ctx.state.faction) ? ctx.state.faction + ' · ' : '';
  return `<div class="to-results-head"><span role="status">${summary}</span>${total ? `<span>${faction}${finished} / ${total} completed</span>` : ''}</div>
    ${coverage ? `<p class="to-coverage">${coverage}</p>` : ''}
    ${groups.map((group, i) => traderSection(ctx, group, view, i)).join('')}
    ${!groups.length && reset ? '<button class="btn to-reset" type="button" data-to-reset>Clear filters</button>' : ''}`;
}

export function renderTaskOverview(ctx) {
  const view = viewFor(ctx);
  return `<section class="task-overview" aria-labelledby="to-title"><h2 class="q-view-title" id="to-title">Task overview</h2>
    <div class="to-toolbar"><label class="to-search">${ctx.icon('search', 17)}<input type="search" aria-label="Search tasks or traders" placeholder="Search tasks or traders…" data-to-search value="${ctx.esc(view.query)}"></label>
    <label class="q-filter"><span>Status</span><select data-to-filter="scope">${options(ctx, sideTaskScopes, view.scope)}</select>${ctx.icon('chevron-down',14)}</label>
    <label class="q-filter"><span>Progression goal</span><select data-to-filter="goal">${options(ctx, goalOptions, view.goal)}</select>${ctx.icon('chevron-down',14)}</label></div>
    <div data-to-results>${groupList(ctx, view, ctx.availability || questAvailability(ctx.data, ctx.state))}</div></section>`;
}

export function bindTaskOverview(ctx, container) {
  const root = container.querySelector('.task-overview');
  if (!root) return;
  const view = viewFor(ctx);
  const results = root.querySelector('[data-to-results]');
  let availability;
  function redraw() {
    availability ??= ctx.availability || questAvailability(ctx.data, ctx.state);
    results.innerHTML = groupList(ctx, view, availability);
  }
  function filter(key, value) {
    setSideTaskFilter(view, key, value);
    root.querySelector('[data-to-filter="scope"]').value = view.scope;
    view.expanded = null;
    view.limits.clear();
    redraw();
  }
  root.addEventListener('error', event => {
    if (event.target.matches?.('.to-portrait img')) event.target.hidden = true;
  }, true);
  root.addEventListener('input', event => {
    if (event.target.matches('[data-to-search]')) filter('query', event.target.value);
  });
  root.addEventListener('change', event => {
    if (event.target.dataset.toFilter) filter(event.target.dataset.toFilter, event.target.value);
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const { toQuest, toTrader, toMore } = button.dataset;
    if (toQuest) { ctx.openQuest(toQuest); return; }
    if (toTrader) {
      if (view.expanded.has(toTrader)) view.expanded.delete(toTrader);
      else view.expanded.add(toTrader);
      redraw();
      [...root.querySelectorAll('[data-to-trader]')].find(el => el.dataset.toTrader === toTrader)?.focus({ preventScroll: true });
    } else if (toMore) {
      const previous = view.limits.get(toMore) || rowLimit;
      view.limits.set(toMore, previous + rowLimit);
      const groupId = button.closest('.to-tasks').id;
      redraw();
      root.querySelectorAll(`#${groupId} [data-to-quest]`)[previous]?.focus({ preventScroll: true });
    } else if ('toReset' in button.dataset) {
      Object.assign(view, { query: '', scope: 'roster', autoCatalogue: false, goal: 'all', expanded: null });
      view.limits.clear();
      root.querySelector('[data-to-search]').value = '';
      for (const select of root.querySelectorAll('[data-to-filter]')) select.value = view[select.dataset.toFilter];
      redraw();
      root.querySelector('[data-to-search]').focus();
    }
  });
}
