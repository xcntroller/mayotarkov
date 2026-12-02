const PAGE_SIZE = 24;
const ELITE_LEVEL = 51;

function initialFilters() {
  return { query: '', scope: 'all', group: '', expanded: '', first: '', limit: PAGE_SIZE };
}

let questFilters = initialFilters();
const skillFilters = initialFilters();

// Links from the overview or global search can reveal a quest outside the current page.
export function focusQuest(id) {
  questFilters = { ...initialFilters(), expanded: id, first: id };
}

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

function questDetails(ctx, quest, complete) {
  const { esc, state } = ctx;
  const checked = state.completedObjectives?.[quest.id] || [];
  const requirements = quest.requirements ?? (quest.prerequisites || []).map(id => ({
    id, statuses: ['complete']
  }));
  const prerequisites = requirements.map(({ id, statuses = [] }) => {
    const other = ctx.data.quests.find(row => row.id === id);
    if (!other) return '';
    const recorded = state.completedQuests?.includes(id) ? 'complete'
      : state.trackedQuests?.includes(id) ? 'active' : null;
    const met = recorded !== null && statuses.includes(recorded);
    const accepted = statuses.map(status => status === 'complete' ? 'completed' : status).join(' or ');
    const label = accepted ? `Must be ${accepted}` : 'Check required status in-game';
    const title = met ? 'Requirement met in your tracker' : 'Requirement unconfirmed in your tracker';
    return `<button class="progress-prerequisite${met ? ' is-done' : ''}" data-req="${esc(id)}" title="${title}" aria-label="${esc(other.name)}. ${esc(label)}. ${title}." type="button">${met ? ctx.icon('check', 14) : ''}${esc(other.name)} · ${esc(label)}</button>`;
  }).filter(Boolean);
  const statusHints = [];
  if (requirements.some(req => req.statuses?.includes('active'))) statusHints.push('Tracked quests count as active here.');
  if (requirements.some(req => req.statuses?.includes('failed'))) statusHints.push('Confirm failed quests in-game.');
  return `<div class="progress-detail" id="quest-detail-${esc(quest.id)}">
    ${prerequisites.length ? `<div class="progress-prerequisites"><h3>Prerequisite quests</h3><div>${prerequisites.join('')}</div>${statusHints.length ? `<p class="progress-hint">${statusHints.join(' ')}</p>` : ''}</div>` : ''}
    <h3>Objectives</h3>
    ${quest.objectives?.length ? `<ul class="progress-objectives">${quest.objectives.map(objective => {
      const isChecked = checked.includes(objective.id) || (complete && !objective.optional);
      const quantity = Number(objective.count);
      const showQuantity = quantity > 1 && !(objective.description || '').match(new RegExp(`\\b${quantity}\\b`));
      return `<li><label class="progress-objective"><input type="checkbox"${ctx.readOnly ? ' disabled' : ''} data-objective="${esc(objective.id)}" data-quest="${esc(quest.id)}" ${isChecked ? 'checked' : ''}><span>${esc(objective.description || 'Objective')}${showQuantity ? ` <small>×${quantity}</small>` : ''}${objective.optional ? ' <small>Optional</small>' : ''}</span></label></li>`;
    }).join('')}</ul>` : '<p class="progress-hint">No objectives listed for this quest.</p>'}
    <div class="progress-detail-footer"><button type="button" class="btn${complete ? '' : ' primary'}"${ctx.readOnly ? ' disabled' : ''} data-complete="${esc(quest.id)}">${complete ? 'Reopen quest' : 'Mark completed'}</button>
    ${ctx.hasQuestMap?.(quest.id) ? `<button type="button" class="progress-map" data-show-map="${esc(quest.id)}">${ctx.icon('map-pin', 16)} Show on map</button>` : ''}
    ${quest.xp ? `<span class="progress-xp">+${Number(quest.xp).toLocaleString('en-US')} XP</span>` : ''}${sourceLink(ctx, quest.url)}</div>
  </div>`;
}

function renderQuest(ctx, quest) {
  const { state, esc } = ctx;
  const complete = state.completedQuests?.includes(quest.id);
  const tracked = state.trackedQuests?.includes(quest.id);
  const open = questFilters.expanded === quest.id;
  const required = (quest.objectives || []).filter(objective => !objective.optional);
  const checked = state.completedObjectives?.[quest.id] || [];
  const progress = complete ? required.length : required.filter(objective => checked.includes(objective.id)).length;
  const meta = [quest.trader, quest.map, quest.level > 0 ? `Level ${quest.level}` : ''].filter(Boolean).map(esc).join('<i>·</i>');
  return `<article class="progress-record${open ? ' is-open' : ''}">
    <div class="progress-record-head"><button type="button" class="progress-record-toggle" data-expand="${esc(quest.id)}" aria-expanded="${open}"${open ? ` aria-controls="quest-detail-${esc(quest.id)}"` : ''}>
      ${recordImage(ctx, quest.traderImage, quest.trader, 'progress-trader')}
      <span class="progress-record-copy"><strong>${esc(quest.name)}</strong><span class="progress-meta">${meta}</span></span>
      ${required.length ? `<span class="progress-counter" title="Required objectives completed">${progress} / ${required.length}</span>` : ''}
      <span aria-hidden="true" class="progress-chevron"></span></button>
      ${complete ? `<span class="progress-finished">${ctx.icon('check', 14)} Completed</span>` : `<button type="button" aria-label="${tracked ? 'Untrack' : 'Track'} ${esc(quest.name)}" aria-pressed="${Boolean(tracked)}" class="progress-track${tracked ? ' is-tracked' : ''}"${ctx.readOnly ? ' disabled' : ''} data-track="${esc(quest.id)}">${ctx.icon(tracked ? 'check' : 'plus', 15)} ${tracked ? 'Tracked' : 'Track'}</button>`}
    </div>${open ? questDetails(ctx, quest, complete) : ''}
  </article>`;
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

function rowsFor(ctx, isQuest) {
  const { data, state } = ctx;
  const filters = isQuest ? questFilters : skillFilters;
  const query = filters.query.trim().toLowerCase();
  const tracked = new Set(state.trackedQuests || []);
  const completed = new Set(state.completedQuests || []);
  const rows = (isQuest ? data.quests : data.skills) || [];
  const matched = rows.filter(row => {
    if (filters.group && filters.group !== (isQuest ? row.trader : row.category)) return false;
    if (isQuest) {
      if (filters.scope === 'tracked' && (!tracked.has(row.id) || completed.has(row.id))) return false;
      if (filters.scope === 'completed' && !completed.has(row.id)) return false;
      return !query || [row.name, row.trader, row.map, ...(row.objectives || []).map(objective => objective.description)].join(' ').toLowerCase().includes(query);
    }
    const level = levelOf(state, row.id);
    if (filters.scope === 'started' && (!level || level === ELITE_LEVEL)) return false;
    if (filters.scope === 'elite' && level < ELITE_LEVEL) return false;
    return !query || [row.name, row.category, ...(row.effects || [])].join(' ').toLowerCase().includes(query);
  });
  const rank = isQuest
    ? row => completed.has(row.id) ? 2 : tracked.has(row.id) ? 0 : 1
    : row => -levelOf(state, row.id);
  return matched.sort((a, b) =>
    Number(b.id === filters.first) - Number(a.id === filters.first) ||
    rank(a) - rank(b) ||
    (isQuest ? (a.level || 1) - (b.level || 1) : 0) ||
    a.name.localeCompare(b.name));
}

function resultMarkup(ctx, isQuest) {
  const filters = isQuest ? questFilters : skillFilters;
  const rows = rowsFor(ctx, isQuest);
  const itemName = isQuest ? 'quests' : 'skills';
  const page = rows.slice(0, filters.limit);
  if (!rows.length) {
    const filtered = filters.scope !== 'all' || filters.query || filters.group;
    return `<div class="progress-empty"><h2>${filtered ? `No matching ${itemName}` : `No ${itemName} available`}</h2>${filtered ? '<button class="btn" type="button" data-reset>Clear filters</button>' : ''}</div>`;
  }
  return `<div class="progress-records">${page.map(row => isQuest ? renderQuest(ctx, row) : renderSkill(ctx, row)).join('')}</div>
    ${page.length < rows.length ? `<div class="progress-pagination"><span>${page.length} of ${rows.length} ${itemName}</span><button type="button" class="btn" data-more>Show more</button></div>` : ''}`;
}

export function renderProgress(ctx) {
  const { route, state, data, esc } = ctx;
  const isQuest = route === 'quests';
  const filters = isQuest ? questFilters : skillFilters;
  const rows = (isQuest ? data.quests : data.skills) || [];
  const groups = uniqueGroups(rows, isQuest ? 'trader' : 'category');
  const tracked = new Set(state.trackedQuests || []);
  const completed = new Set(state.completedQuests || []);
  const tabs = isQuest
    ? [['all', 'All quests', rows.length], ['tracked', 'Tracked', rows.filter(row => tracked.has(row.id) && !completed.has(row.id)).length], ['completed', 'Completed', rows.filter(row => completed.has(row.id)).length]]
    : [['all', 'All skills', rows.length], ['started', 'In progress', rows.filter(row => levelOf(state, row.id) > 0 && levelOf(state, row.id) < ELITE_LEVEL).length], ['elite', 'Elite', rows.filter(row => levelOf(state, row.id) === ELITE_LEVEL).length]];
  const title = isQuest ? 'Quest tracker' : 'Skills';
  const searchLabel = isQuest ? 'Search quests' : 'Search skills';
  const filterLabel = isQuest ? 'Trader' : 'Skill category';
  return `<section class="progress-page"><header class="page-heading progress-heading"><h1>${title}</h1></header>
    <div class="progress-panel"><div class="progress-controls"><div class="progress-scopes" role="group" aria-label="${title} status">${tabs.map(([key, label, count]) => actionsTab(ctx, filters, key, label, count)).join('')}</div>
    <div class="progress-toolbar"><label class="progress-search">${ctx.icon('search', 17)}<input type="search" aria-label="${searchLabel}" placeholder="${searchLabel}…" value="${esc(filters.query)}" data-search></label>
    <label class="progress-select"><select aria-label="${filterLabel}" data-group><option value="">All ${isQuest ? 'traders' : 'categories'}</option>${groups.map(group => `<option value="${esc(group)}"${group === filters.group ? ' selected' : ''}>${esc(group)}</option>`).join('')}</select><span aria-hidden="true" class="progress-chevron"></span></label></div></div>
    <div data-progress-results>${resultMarkup(ctx, isQuest)}</div></div></section>`;
}

function withId(array = [], id, included) {
  return included ? [...new Set([...array, id])] : array.filter(value => value !== id);
}

export function bindProgress(ctx, container) {
  const page = container.querySelector('.progress-page');
  if (!page) return;
  const isQuest = ctx.route === 'quests';
  const filters = isQuest ? questFilters : skillFilters;
  const { state } = ctx;

  function redrawResults() {
    page.querySelector('[data-progress-results]').innerHTML = resultMarkup(ctx, isQuest);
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
    } else if (el.matches('[data-objective]')) {
      const { quest: id, objective } = el.dataset;
      const quest = ctx.data.quests.find(row => row.id === id);
      const isComplete = state.completedQuests?.includes(id);
      const checked = new Set(state.completedObjectives?.[id] || []);
      if (isComplete) {
        for (const item of quest.objectives.filter(item => !item.optional)) checked.add(item.id);
      }
      if (el.checked) checked.add(objective);
      else checked.delete(objective);
      const patch = { completedObjectives: { ...state.completedObjectives, [id]: [...checked] } };
      if (isComplete && !el.checked && !quest.objectives.find(item => item.id === objective)?.optional) {
        patch.completedQuests = withId(state.completedQuests, id, false);
        patch.trackedQuests = withId(state.trackedQuests, id, true);
      }
      ctx.update(patch);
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
    } else if ('track' in action) {
      const id = action.track;
      ctx.update({ trackedQuests: withId(state.trackedQuests, id, !state.trackedQuests?.includes(id)) });
    } else if ('complete' in action) {
      const id = action.complete;
      const done = !state.completedQuests?.includes(id);
      const patch = { completedQuests: withId(state.completedQuests, id, done), trackedQuests: withId(state.trackedQuests, id, !done) };
      if (done) {
        const quest = ctx.data.quests.find(row => row.id === id);
        const required = (quest?.objectives || []).filter(item => !item.optional).map(item => item.id);
        patch.completedObjectives = { ...state.completedObjectives, [id]: [...new Set([...(state.completedObjectives?.[id] || []), ...required])] };
      }
      ctx.update(patch);
    } else if ('showMap' in action) {
      ctx.showQuestMap(action.showMap);
    } else if ('req' in action) {
      focusQuest(action.req);
      ctx.rerender();
      container.querySelector('.progress-panel')?.scrollIntoView({ block: 'start' });
    } else if ('step' in action) {
      setLevel(action.skill, levelOf(state, action.skill) + Number(action.step));
    }
  });
}
