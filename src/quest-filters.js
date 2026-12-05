import { goalOptions, matchesGoal, statusNames } from './quest-labels.js';

const presets = { ready:['active','available'], remaining:['active','available','needs-confirmation','blocked'] };
const fields = {
  scope:['Status','All statuses'], goal:['Progression goal','Any goal'], trader:['Trader','All traders'],
  map:['Location','All maps'], faction:['Faction','All factions'],
};

export function newQuestFilters() {
  return {query:'',scope:[],goal:[],trader:[],map:[],faction:[],trackedOnly:false,filtersOpen:false};
}

export function hasQuestFilters(view, sortDefault) {
  return Boolean(view.query || view.trackedOnly || Object.keys(fields).some(key => view[key].length)
    || sortDefault && view.sort !== sortDefault);
}

export function questLocations(quest) {
  if (Array.isArray(quest.maps)) return quest.maps;
  return quest.map && quest.map !== 'Any location' ? [quest.map] : [];
}

export function matchesQuestFields(quest, view) {
  return (!view.goal.length || view.goal.some(goal => matchesGoal(quest,goal)))
    && (!view.trader.length || view.trader.includes(quest.trader))
    && (!view.map.length || questLocations(quest).some(map => view.map.includes(map)))
    && (!view.faction.length || view.faction.includes(quest.faction || 'unlisted'));
}

export function matchesQuestStatus(view, status, tracked) {
  return (!view.trackedOnly || tracked) && (!view.scope.length || view.scope.includes(status));
}

const sameSelection = (values, preset) => values.length === preset.length && preset.every(value => values.includes(value));
const distinct = values => [...new Set(values.filter(Boolean))].sort((a,b) => a.localeCompare(b)).map(v => [v,v]);

function selectionLabel(view, key, options) {
  const values = view[key];
  const chosen = options.filter(([id]) => values.includes(id)).map(([,label]) => label);
  let text = fields[key][1];
  if (chosen.length) text = chosen.length <= 2 ? chosen.join(' + ') : chosen.length + ' selected';
  if (key !== 'scope') return text;
  if (sameSelection(values,presets.ready)) text = 'Active + Available';
  if (sameSelection(values,presets.remaining)) text = 'Remaining';
  return view.trackedOnly ? (chosen.length ? text + ' · Tracked' : 'Tracked only') : text;
}

function filterField(ctx, view, key, options) {
  const {esc} = ctx, [title,all] = fields[key];
  return `<details class="qf-field" data-qf-field="${key}"><summary><span>${title}</span>
    <strong data-qf-summary>${esc(selectionLabel(view,key,options))}</strong>${ctx.icon('chevron-down',14)}</summary>
    <fieldset class="qf-options"><legend class="q-sr">${title}</legend><div class="qf-actions">
    <button type="button" data-qf-all="${key}" aria-pressed="${!view[key].length}">${all}</button>
    ${key === 'scope' ? `<button type="button" data-qf-preset="remaining" aria-pressed="${sameSelection(view.scope,presets.remaining)}">Remaining</button>` : ''}</div>
    ${options.map(([id,label]) => `<label><input type="checkbox" data-qf-check="${key}" value="${esc(id)}"${view[key].includes(id) ? ' checked' : ''}><span>${esc(label)}</span></label>`).join('')}
    ${key === 'scope' ? `<label class="qf-tracked"><input type="checkbox" data-qf-tracked${view.trackedOnly ? ' checked' : ''}>Tracked only</label>` : ''}</fieldset></details>`;
}

function advancedCount(view, sortDefault) {
  return [view.trader.length,view.map.length,view.faction.length,sortDefault && view.sort !== sortDefault].filter(Boolean).length;
}

export function renderQuestFilters(ctx, view, quests, kind, sorts) {
  const overview = kind === 'overview', story = kind === 'story';
  const queryLabel = overview ? 'Search tasks or traders' : 'Search ' + (story ? 'story tasks' : 'side tasks') + ' or objectives';
  const advanced = advancedCount(view,sorts?.[0][0]);
  return `<div class="q-filters${overview ? ' to-toolbar' : ''}" data-qf-toolbar>
    <label class="q-search${overview ? ' to-search' : ''}">${ctx.icon('search',17)}<input type="search" ${overview ? 'data-to-search' : 'data-search'} aria-label="${queryLabel}" placeholder="${queryLabel}…" value="${ctx.esc(view.query)}"></label>
    ${filterField(ctx,view,'scope',Object.entries(statusNames))}
    <button type="button" class="qf-quick" data-qf-preset="ready" aria-pressed="${sameSelection(view.scope,presets.ready)}">Active + Available</button>
    ${story ? '' : filterField(ctx,view,'goal',goalOptions.filter(([value]) => value !== 'all'))}
    <div class="qf-tools"><details class="journal-disclosure q-extra" data-q-extra${view.filtersOpen ? ' open' : ''}><summary>More filters <span data-q-extra-count>${advanced ? '(' + advanced + ')' : ''}</span></summary><div class="filter-fields">
    ${story ? '' : filterField(ctx,view,'trader',distinct(quests.map(q => q.trader)))}
    ${filterField(ctx,view,'map',distinct(quests.flatMap(questLocations)))}
    ${story ? '' : filterField(ctx,view,'faction',[['Any','Both factions'],['USEC','USEC only'],['BEAR','BEAR only'],['unlisted','Unlisted']])}
    ${sorts ? `<label class="q-filter"><span>Sort by</span><select data-q-filter="sort">${sorts.map(([id,label]) => `<option value="${id}"${view.sort === id ? ' selected' : ''}>${label}</option>`).join('')}</select>${ctx.icon('chevron-down',14)}</label>` : ''}
    </div></details><button type="button" class="qf-reset" data-qf-reset${hasQuestFilters(view,sorts?.[0][0]) ? '' : ' hidden'}>Clear all filters</button></div></div>`;
}

export function bindQuestFilters(root, view, onChange) {
  const toolbar = root.querySelector('[data-qf-toolbar]');
  const fields = [...toolbar.querySelectorAll('[data-qf-field]')];
  const extra = toolbar.querySelector('[data-q-extra]');
  const sort = toolbar.querySelector('[data-q-filter="sort"]');
  if (sort) sort.value = view.sort;
  const search = toolbar.querySelector('input[type="search"]');
  const reset = toolbar.querySelector('[data-qf-reset]');
  const defaultSort = sort?.options[0]?.value;
  function sync() {
    for (const field of fields) {
      const key = field.dataset.qfField;
      const options = [...field.querySelectorAll('[data-qf-check]')].map(input => {
        input.checked = view[key].includes(input.value);
        return [input.value,input.nextElementSibling.textContent];
      });
      field.querySelector('[data-qf-summary]').textContent = selectionLabel(view,key,options);
      field.querySelector('[data-qf-all]').setAttribute('aria-pressed',String(!view[key].length));
    }
    for (const button of toolbar.querySelectorAll('[data-qf-preset]')) {
      button.setAttribute('aria-pressed',String(sameSelection(view.scope,presets[button.dataset.qfPreset])));
    }
    toolbar.querySelector('[data-qf-tracked]').checked = view.trackedOnly;
    reset.hidden = !hasQuestFilters(view,defaultSort);
    const advanced = advancedCount(view,defaultSort);
    extra.querySelector('[data-q-extra-count]').textContent = advanced ? '(' + advanced + ')' : '';
  }
  function change(key,value) {
    view[key] = value;
    sync();
    onChange();
  }
  extra.addEventListener('toggle', () => { view.filtersOpen = extra.open; });
  for (const field of fields) {
    field.addEventListener('toggle', () => {
      if (field.open) fields.filter(other => other !== field).forEach(other => { other.open = false; });
    });
    field.addEventListener('focusout', event => {
      if (event.relatedTarget && !field.contains(event.relatedTarget)) field.open = false;
    });
  }
  root.addEventListener('pointerdown', event => {
    for (const field of fields) if (field.open && !field.contains(event.target)) field.open = false;
  });
  toolbar.addEventListener('keydown', event => {
    const field = event.target.closest('[data-qf-field][open]');
    if (event.key === 'Escape' && field) {
      event.preventDefault();
      field.open = false;
      field.querySelector('summary').focus();
    }
  });
  toolbar.addEventListener('click', event => {
    if (event.target.closest('[data-qf-reset]')) {
      Object.assign(view,newQuestFilters());
      if (sort) sort.value = view.sort = defaultSort;
      search.value = '';
      extra.open = false;
      fields.forEach(field => { field.open = false; });
      sync();
      onChange();
      search.focus();
      return;
    }
    const button = event.target.closest('[data-qf-all],[data-qf-preset]');
    if (!button) return;
    if (button.dataset.qfAll) change(button.dataset.qfAll,[]);
    else {
      const preset = presets[button.dataset.qfPreset];
      change('scope',sameSelection(view.scope,preset) ? [] : [...preset]);
    }
  });
  toolbar.addEventListener('change', event => {
    const input = event.target;
    const key = input.dataset.qfCheck;
    if (key) change(key,input.checked ? [...new Set([...view[key],input.value])] : view[key].filter(id => id !== input.value));
    else if (input.hasAttribute('data-qf-tracked')) change('trackedOnly',input.checked);
    else if (input === sort) change('sort',input.value);
  });
  search.addEventListener('input', event => {
    view.query = event.target.value;
    reset.hidden = !hasQuestFilters(view,defaultSort);
    onChange();
  });
  return sync;
}
