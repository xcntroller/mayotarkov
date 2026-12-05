import { bindQuests, renderQuests } from './quests.js';
export { focusQuest, renderRetiredQuest } from './quests.js';

const PAGE_SIZE = 24;
const ELITE_LEVEL = 51;

function initialFilters() {
  return { query: '', scope: 'all', group: '', expanded: '', first: '', limit: PAGE_SIZE };
}

const skillFilters = initialFilters();

export function focusSkill(id) {
  Object.assign(skillFilters, initialFilters(), { expanded: id, first: id });
}

function levelOf(state, id) {
  const value = Number(state.skillLevels?.[id]);
  return Number.isFinite(value) ? Math.min(ELITE_LEVEL, Math.max(0, Math.trunc(value))) : 0;
}

function safeLink(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.href : '';
  } catch {
    return '';
  }
}

function recordImage(ctx, url, label, kind) {
  const initials = (label || '?').split(/\s+/).slice(0, 2).map(word => word[0]).join('');
  return `<span aria-hidden="true" class="progress-thumb ${kind}"><span>${ctx.esc(initials)}</span>${url ? `<img src="${ctx.esc(url)}" alt="" loading="lazy">` : ''}</span>`;
}

function sourceLink(ctx, url) {
  const href = safeLink(url);
  return href ? `<a class="progress-source" href="${ctx.esc(href)}" target="_blank" rel="noopener noreferrer">Wiki reference</a>` : '';
}

function uniqueGroups(rows, key) {
  return [...new Set(rows.map(row => row[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function actionsTab(ctx, filters, key, label, count) {
  const active = filters.scope === key;
  return `<button type="button" class="progress-tab${active ? ' is-active' : ''}" aria-pressed="${active}" data-scope="${key}">${ctx.esc(label)} <span>${count}</span></button>`;
}

function renderSkill(ctx, skill) {
  const { esc, state } = ctx;
  const open = skillFilters.expanded === skill.id;
  const level = levelOf(state, skill.id);
  const label = level === ELITE_LEVEL ? 'Elite' : `Level ${level}`;
  const effects = (skill.effects || []).filter(Boolean);
  return `<article class="progress-record${open ? ' is-open' : ''}"><div class="progress-record-head">
    <button class="progress-record-toggle" type="button" data-expand="${esc(skill.id)}" aria-expanded="${open}"${open ? ` aria-controls="skill-detail-${esc(skill.id)}"` : ''}>
      ${recordImage(ctx, skill.image, skill.name, 'progress-skill')}
      <span class="progress-record-copy"><strong>${esc(skill.name)}</strong><span class="progress-meta">${esc(skill.category || 'Skill')}</span></span>
      <span class="progress-skill-level${level === ELITE_LEVEL ? ' is-elite' : ''}">${label}</span>
      <span aria-hidden="true" class="progress-chevron"></span></button></div>
    ${open ? `<div class="progress-detail" id="skill-detail-${esc(skill.id)}">
        ${skill.description ? `<p class="progress-description">${esc(skill.description)}</p>` : ''}
        <div class="progress-skill-layout"><section><h3>Skill effects</h3>
        ${effects.length ? `<ul class="progress-effects">${effects.map(effect => `<li>${esc(effect)}</li>`).join('')}</ul>` : '<p class="progress-hint">Effect details are unavailable in this data set.</p>'}
        ${sourceLink(ctx, skill.url)}</section>
        <div class="progress-level-editor"><label for="skill-level-${esc(skill.id)}">Current level</label>
        <div class="progress-stepper"><button type="button" ${ctx.readOnly || level === 0 ? 'disabled' : ''} aria-label="Decrease ${esc(skill.name)} level" data-step="-1" data-skill="${esc(skill.id)}">−</button>
        <input id="skill-level-${esc(skill.id)}" type="number" inputmode="numeric" min="0" max="${ELITE_LEVEL}" step="1" value="${level}"${ctx.readOnly ? ' disabled' : ''} data-skill-level="${esc(skill.id)}">
        <button type="button" ${ctx.readOnly || level === ELITE_LEVEL ? 'disabled' : ''} aria-label="Increase ${esc(skill.name)} level" data-step="1" data-skill="${esc(skill.id)}">+</button></div>
        <small>Elite at level ${ELITE_LEVEL}</small></div></div>
      </div>` : ''}
  </article>`;
}

function rowsFor(ctx) {
  const { data, state } = ctx;
  const { group, scope, query, first } = skillFilters;
  const term = query.trim().toLowerCase();
  return (data.skills || []).filter(row => {
    if (group && group !== row.category) return false;
    const level = levelOf(state, row.id);
    if (scope === 'started' && (!level || level === ELITE_LEVEL)) return false;
    if (scope === 'elite' && level < ELITE_LEVEL) return false;
    return !term || [row.name, row.category, ...(row.effects || [])].join(' ').toLowerCase().includes(term);
  }).sort((a, b) => Number(b.id === first) - Number(a.id === first)
    || levelOf(state, b.id) - levelOf(state, a.id) || a.name.localeCompare(b.name));
}

function resultMarkup(ctx) {
  const rows = rowsFor(ctx);
  const page = rows.slice(0, skillFilters.limit);
  if (!rows.length) {
    const filtered = skillFilters.scope !== 'all' || skillFilters.query || skillFilters.group;
    return `<div class="progress-empty"><h2>${filtered ? 'No matching skills' : 'No skills available'}</h2>${filtered ? '<button class="btn" type="button" data-reset>Clear filters</button>' : ''}</div>`;
  }
  return `<div class="progress-records">${page.map(row => renderSkill(ctx, row)).join('')}</div>
    ${page.length < rows.length ? `<div class="progress-pagination"><span>${page.length} of ${rows.length} skills</span><button type="button" class="btn" data-more>Show more</button></div>` : ''}`;
}

export function renderProgress(ctx) {
  if (ctx.route === 'quests') return renderQuests(ctx);
  const { state, data, esc } = ctx;
  const rows = data.skills || [];
  const groups = uniqueGroups(rows, 'category');
  const tabs = [['all', 'All skills', rows.length], ['started', 'In progress', rows.filter(row => levelOf(state, row.id) > 0 && levelOf(state, row.id) < ELITE_LEVEL).length], ['elite', 'Elite', rows.filter(row => levelOf(state, row.id) === ELITE_LEVEL).length]];
  return `<section class="progress-page"><header class="page-heading progress-heading"><h1>Skills</h1></header>
    <div class="progress-panel"><div class="progress-controls"><div class="progress-scopes" role="group" aria-label="Skills status">${tabs.map(([key, label, count]) => actionsTab(ctx, skillFilters, key, label, count)).join('')}</div>
    <div class="progress-toolbar"><label class="progress-search">${ctx.icon('search', 17)}<input type="search" aria-label="Search skills" placeholder="Search skills…" value="${esc(skillFilters.query)}" data-search></label>
    <label class="progress-select"><select aria-label="Skill category" data-group><option value="">All categories</option>${groups.map(group => `<option value="${esc(group)}"${group === skillFilters.group ? ' selected' : ''}>${esc(group)}</option>`).join('')}</select><span aria-hidden="true" class="progress-chevron"></span></label></div></div>
    <div data-progress-results>${resultMarkup(ctx)}</div></div></section>`;
}

export function bindProgress(ctx, container) {
  if (ctx.route === 'quests') return bindQuests(ctx, container);
  const page = container.querySelector('.progress-page');
  if (!page) return;
  const filters = skillFilters;
  const { state } = ctx;

  function redrawResults() {
    page.querySelector('[data-progress-results]').innerHTML = resultMarkup(ctx);
  }

  function setLevel(id, value) {
    if (!Number.isFinite(value)) return;
    const level = Math.max(0, Math.min(ELITE_LEVEL, Math.trunc(value)));
    const skillLevels = { ...state.skillLevels };
    if (level) skillLevels[id] = level;
    else delete skillLevels[id];
    ctx.update({ skillLevels });
  }

  page.addEventListener('error', event => {
    if (event.target.matches?.('.progress-thumb img')) event.target.hidden = true;
  }, true);
  page.addEventListener('input', event => {
    if (!event.target.matches('[data-search]')) return;
    filters.query = event.target.value;
    filters.first = '';
    filters.limit = PAGE_SIZE;
    redrawResults();
  });
  page.addEventListener('change', event => {
    const el = event.target;
    if (el.disabled) return;
    if (el.matches('[data-group]')) {
      filters.group = el.value;
      filters.first = '';
      filters.limit = PAGE_SIZE;
      redrawResults();
    } else if (el.matches('[data-skill-level]')) {
      if (!el.value || !Number.isFinite(el.valueAsNumber)) {
        el.value = levelOf(state, el.dataset.skillLevel);
        return;
      }
      setLevel(el.dataset.skillLevel, el.valueAsNumber);
    }
  });
  page.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el || el.disabled) return;
    const action = el.dataset;
    if ('expand' in action) {
      filters.expanded = filters.expanded === action.expand ? '' : action.expand;
      redrawResults();
      page.querySelector(`[data-expand="${CSS.escape(action.expand)}"]`)?.focus({ preventScroll: true });
    } else if ('scope' in action || 'reset' in action) {
      if ('reset' in action) Object.assign(filters, initialFilters());
      else Object.assign(filters, { scope: action.scope, first: '', limit: PAGE_SIZE });
      ctx.rerender();
    } else if ('more' in action) {
      filters.limit += PAGE_SIZE;
      redrawResults();
    } else if ('step' in action) {
      setLevel(action.skill, levelOf(state, action.skill) + Number(action.step));
    }
  });
}
