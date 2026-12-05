import { materialStockFor, stockEditPatch, stockItemId } from './material-stock.js';
import { neededStock } from './needed-stock.js';
import { retiredQuestIds } from './quest-retirements.js';
import { questAvailability } from './availability.js';
import { remainingItemCount } from './objective-progress.js';
import { allowsFailedAcceptance, matchesQuestExclusion, matchesQuestRequirement } from './quest-outcomes.js';
import { storyObjectiveRoute } from './story-choices.js';
import { thumb } from './ui.js';
import { currentQuest } from './event-catalog.js';
import { editionObjectiveWaiver, eodQuestEntitlement, isEdition } from './editions.js';
import { storyGateTargets, supplementalQuestGates } from './quest-gates.js';
import { recordedQuestStates } from './quest-milestones.js';
import { upgradeKey } from './hideout-shopping.js';
import { remainingHideoutMaterials } from './hideout-progress.js';

const pageSize = 24;
const choicePage = 20;
const number = new Intl.NumberFormat('en-US');
const firLabels = {required:'FiR required', unrestricted:'No FiR requirement', quest:'Quest inventory', unknown:'FiR unconfirmed'};
const roleLabels = {
  find:'Find', handover:'Hand over', plant:'Place', marker:'Mark', use:'Use', sell:'Sell', build:'Base for a modified build',
  'quest-find':'Find quest item', 'quest-handover':'Hand over quest item', 'quest-plant':'Place quest item', 'quest-use':'Use quest item'
};
const isFind = role => role === 'find' || role === 'quest-find';
const isDelivery = role => ['handover','quest-handover','plant','quest-plant','marker'].includes(role);
const normalize = text => String(text ?? '').toLowerCase().trim();
const firOf = value => value === true ? 'required' : value === false ? 'unrestricted' : 'unknown';
// Fixed-spawn quest objects use the game's separate quest inventory. The
// missing market-item flag does not make their stash origin an open question.
const displayFir = row => row.fir === 'unknown' && row.need.role.startsWith('quest-') ? 'quest' : row.fir;
const kindOf = quest => quest.kind || 'side';
const sources = {all:'All sources', quests:'All quests', side:'Side tasks', story:'Story chapters', event:'Event tasks', hideout:'Hideout construction'};
function scopeChoices(kind) {
  const values = {all:'All unfinished'};
  if (kind !== 'hideout') Object.assign(values,{active:'Active quests',tracked:'Tracked quests'});
  if (kind === 'all' || kind === 'hideout') Object.assign(values,{next:'Next station upgrades',pinned:'Pinned upgrades'});
  return values;
}

const screens = new Map();
const renders = new WeakMap();

function currentView(ctx) {
  const key = (ctx.mode || 'regular') + '/' + (ctx.data.source?.season?.id || '');
  if (!screens.has(key)) screens.set(key, {search:'', scope:'all', kind:'all', station:'', fir:'all', page:0, expanded:'', optionsSearch:'', optionsLimit:choicePage, stockDrafts:new Map()});
  const view = screens.get(key);
  if (ctx.neededItemsParams && (!Object.hasOwn(view,'entry') || ctx.neededItemsEntry !== view.entry)) {
    const params = ctx.neededItemsParams;
    const source = params.get('source') || (params.has('station') ? 'hideout' : 'all');
    const kind = Object.hasOwn(sources,source) ? source : 'all';
    const station = kind === 'hideout' && (ctx.data.hideoutStations || []).find(s => s.id === params.get('station'));
    const scope = params.get('scope');
    Object.assign(view,{kind,station:station?.id || '',scope:Object.hasOwn(scopeChoices(kind),scope) ? scope : 'all',
      search:'',fir:'all',page:0,expanded:'',optionsSearch:'',optionsLimit:choicePage,entry:ctx.neededItemsEntry});
  }
  return view;
}

function questScope(quest, state, statuses, mode, eod, byId, storySupported, seasonId) {
  if (['complete','failed'].includes(statuses.get(quest.id))) return null;
  const faction = ['USEC','BEAR'].includes(quest.faction) ? quest.faction : '';
  if (faction && state.faction && faction !== state.faction) return null;
  const excludes = (quest.gates?.excludes || []).filter(g => g.id !== quest.id);
  if (excludes.some(g => matchesQuestExclusion(g.statuses,statuses.get(g.id)))) return null;
  const unreachable = (quest.requirements || []).some(g => {
    const status = statuses.get(g.id);
    return ['complete','failed'].includes(status) && g.statuses?.length
      && !matchesQuestRequirement(g.statuses,status,allowsFailedAcceptance(quest,byId.get(g.id)));
  });
  if (unreachable) return null;
  let editionRule = '';
  if (statuses.get(quest.id) !== 'active') {
    for (const gate of supplementalQuestGates(quest.id,mode,quest.slug)) {
      const chapter = byId.get(gate.chapterId);
      if (storySupported && chapter?.kind === 'story' && storyGateTargets(gate,chapter,state).exclusion) return null;
      if (gate.profileField !== 'eodEntitlement' && !gate.excludedEdition) continue;
      const eligible = gate.excludedEdition ? (isEdition(state.edition) ? state.edition !== gate.excludedEdition : null) : eod;
      if (eligible === false) return null;
      if (eligible === null) editionRule = 'Edition entitlement unconfirmed';
    }
  }
  if (faction && !state.faction && statuses.get(quest.id) !== 'active') return faction + ' only';
  if (statuses.get(quest.id) !== 'active' && excludes.some(g => !retiredQuestIds(mode,seasonId).has(g.id) && !['complete','failed'].includes(statuses.get(g.id)))) return 'Alternative quest route';
  return editionRule;
}

// A later task can depend on one exclusive handover several quests back in the chain.
export function questScopes(quests, state, statuses, mode, storySeasonVerified = false, availability, seasonId) {
  const storySupported = mode === 'regular' || mode === 'pve' || mode === 'seasonal' && storySeasonVerified;
  const byId = new Map(quests.map(q => [q.id,q]));
  const { value:eod } = eodQuestEntitlement(state,byId,statuses,mode);
  const resolved = new Map(), visiting = new Set();
  function scope(quest) {
    if (resolved.has(quest.id)) return resolved.get(quest.id);
    if (visiting.has(quest.id)) return '';
    visiting.add(quest.id);
    let label = ['failed','unavailable'].includes(availability?.get(quest.id)?.status) ? null
      : questScope(quest,state,statuses,mode,eod,byId,storySupported,seasonId);
    if (label !== null && statuses.get(quest.id) !== 'active') {
      for (const gate of quest.requirements || []) {
        const prerequisite = byId.get(gate.id);
        if (matchesQuestRequirement(gate.statuses,statuses.get(gate.id),allowsFailedAcceptance(quest,prerequisite))) continue;
        if (gate.statuses?.includes('failed')) {
          label ||= 'Quest outcome dependent';
          continue;
        }
        if (!prerequisite || !gate.statuses?.some(s => s === 'active' || s === 'complete')) continue;
        const inherited = scope(prerequisite);
        if (inherited === null) { label = null; break; }
        label ||= inherited;
      }
    }
    visiting.delete(quest.id);
    resolved.set(quest.id,label);
    return label;
  }
  for (const quest of quests) scope(quest);
  return resolved;
}

function condition(objective, need, route) {
  if (route?.pendingPath) return 'If you choose “' + route.pendingPath + '”';
  if (route?.requiredOnPath && route.activePath) return '';
  if (objective.endingId && !route?.sharedEnding && !route?.activePath) return objective.section || 'Ending-specific';
  if (need.condition) return need.condition;
  return objective.optional ? 'Optional objective' : '';
}

function conditionText(need) {
  const notes = [];
  if (need.minDurability > 0) notes.push('At least ' + need.minDurability + '% durability');
  if (Number.isFinite(need.maxDurability) && need.maxDurability < 100) notes.push('At most ' + need.maxDurability + '% durability');
  if (need.dogTagLevel > 0) notes.push('Dogtag level ' + need.dogTagLevel + '+');
  return notes;
}

// The provider lists finding and handing over the same supplies as separate journal steps.
// Only pair an acquisition with one matching delivery in the same quest. Repeated deliveries are additive.
function questDemands(quest, state, scope) {
  const checked = new Set(state.completedObjectives?.[quest.id] || []);
  const rows = [];
  for (const objective of quest.objectives || []) {
    if (!objective.itemNeeds?.length || editionObjectiveWaiver(state,quest.id,objective.id)) continue;
    const route = quest.kind === 'story' && storyObjectiveRoute(state,quest.id,objective);
    if (route?.locked) continue;
    for (const [index, need] of objective.itemNeeds.entries()) {
      const ids = [...new Set(need.itemIds || [])].filter(Boolean).sort();
      if (!ids.length && !need.questItemName) continue;
      const itemKey = ids.length ? ids.join('|') : quest.id + '/' + need.questItemName;
      const target = Number.isFinite(need.count) && need.count > 0 ? need.count : null;
      const count = target === null ? null : remainingItemCount(state,quest,objective,need);
      const restrictions = conditionText(need);
      const stepCondition = condition(objective,need,route);
      const row = {id:quest.id + '/' + objective.id + '/' + index, quest, objective, need, ids, itemKey, count,
        restrictions, stepCondition, requiredPath:route?.requiredOnPath ? route.activePath : '',
        conditional:stepCondition || scope, checked:checked.has(objective.id)};
      const stepScope = [quest.kind === 'story' ? objective.sourceQuestId : '', objective.endingId];
      row.pairKey = need.batchId ? 'batch:' + need.batchId
        : JSON.stringify([itemKey,target,restrictions,stepScope,typeof need.foundInRaid === 'boolean' ? need.foundInRaid : null]);
      rows.push(row);
    }
  }

  const findByKey = new Map();
  for (const row of rows.filter(r => isFind(r.need.role))) {
    if (!findByKey.has(row.pairKey)) findByKey.set(row.pairKey, []);
    findByKey.get(row.pairKey).push(row);
  }
  const paired = new Set(), batches = [];
  for (const delivery of rows.filter(r => isDelivery(r.need.role) || r.need.batchId && ['use','quest-use'].includes(r.need.role))) {
    const find = findByKey.get(delivery.pairKey)?.shift();
    if (!find) continue;
    paired.add(find); paired.add(delivery);
    // A delivery with weaker FiR rules cannot establish that the collection step was met.
    if (!delivery.checked) batches.push([delivery,find]);
    else if (!find.checked && find.need.foundInRaid === true && delivery.need.foundInRaid !== true) batches.push([find]);
  }
  for (const row of rows) if (!paired.has(row) && !row.checked) batches.push([row]);
  return batches.map(steps => {
    const open = steps.filter(step => !step.checked);
    const primary = open.find(step => !step.conditional) || open[0];
    // An optional FiR collection step can precede a handover that accepts ordinary items.
    const mandatory = open.filter(s => !s.stepCondition);
    const applicable = mandatory.length ? mandatory : open;
    const fir = applicable.some(s => s.need.foundInRaid === true) ? 'required'
      : applicable.some(s => s.need.foundInRaid !== false) ? 'unknown' : 'unrestricted';
    return {...primary, steps, fir, conditional:open.some(s => !s.conditional) ? '' : primary.conditional};
  });
}

export function collectNeededItems(data, state, now = Date.now(), availability = data.quests?.length ? questAvailability(data,state,now) : undefined) {
  const statuses = recordedQuestStates(state,data.quests);
  const items = new Map((data.items || []).map(item => [item.id,item]));
  const optionsByKey = new Map();
  const demands = [];
  const settledShared = new Set();
  const quests = (data.quests || []).filter(quest => currentQuest(quest, data, now));
  for (const quest of quests) {
    for (const objective of quest.objectives || []) {
      if (!state.completedObjectives?.[quest.id]?.includes(objective.id) || quest.kind === 'story' && storyObjectiveRoute(state,quest.id,objective).locked) continue;
      for (const need of objective.itemNeeds || []) {
        if (need.batchId?.startsWith('story-shared/') && !isFind(need.role)) settledShared.add(need.batchId);
      }
    }
  }
  const scopes = questScopes(quests,state,statuses,data.source?.mode || 'regular',data.storySeasonVerified,availability,data.source?.season?.id);
  for (const quest of quests) {
    const scope = scopes.get(quest.id);
    if (scope === null) continue;
    for (const row of questDemands(quest,state,scope)) {
      if (settledShared.has(row.need.batchId)) continue;
      if (!optionsByKey.has(row.itemKey)) {
        const options = row.ids.map(id => items.get(id) || {id,name:row.need.questItemName || 'Unlisted item',unlisted:true});
        if (!options.length) options.push({name:row.need.questItemName,unlisted:true});
        options.sort((a,b) => a.name.localeCompare(b.name));
        optionsByKey.set(row.itemKey, options);
      }
      const options = optionsByKey.get(row.itemKey);
      demands.push({...row,options,active:statuses.get(quest.id) === 'active',tracked:(state.trackedQuests || []).includes(quest.id)});
    }
  }
  const pins = new Set(state.hideoutPins || []);
  for (const { station, level, material, next } of remainingHideoutMaterials(data,state)) {
    const item = items.get(material.itemId);
    if (!material.itemId) continue;
    const consumed = material.consumed !== false;
    const role = !consumed ? 'tool' : item?.category === 'Money' ? 'payment' : 'construction';
    demands.push({id:`hideout/${station.id}/${level}/${material.id || material.itemId}`, itemKey:material.itemId, station, level, next, pinned:pins.has(upgradeKey(station.id,level)),
      need:{role,consumed}, count:material.count, fir:firOf(material.foundInRaid),
      options:[item || {id:material.itemId,name:'Unlisted construction item',unlisted:true}]});
  }
  return demands;
}

function itemLabel(row) {
  if (row.need.groupLabel) return row.need.groupLabel;
  if (row.options.length <= 2) return row.options.map(o => o.name).join(' or ');
  const description = row.objective?.description || '';
  if (description && !/^(?:hand over|find) (?:the |these )?items?\.?$/i.test(description)) return description;
  const categories = [...new Set(row.options.map(o => o.category).filter(Boolean))];
  return categories.length && categories.length <= 2 ? categories.join(' or ') : row.options[0].name + ' or alternatives';
}

export function groupNeededItems(demands, filters = {}) {
  const search = normalize(filters.search);
  const groups = new Map();
  for (const row of demands) {
    const kind = row.station ? 'hideout' : kindOf(row.quest);
    if (filters.kind === 'quests' && !row.quest) continue;
    if (filters.kind && !['all','quests',kind].includes(filters.kind)) continue;
    if (filters.station && filters.station !== row.station?.id) continue;
    if (filters.scope === 'pinned' && !row.pinned) continue;
    if (filters.scope === 'active' && !row.active || filters.scope === 'tracked' && !row.tracked || filters.scope === 'next' && !row.next) continue;
    if (filters.fir && filters.fir !== 'all' && filters.fir !== displayFir(row)) continue;
    const sourceTerms = row.station ? [row.station.name, row.station.name + ' level ' + row.level]
      : [row.quest.name,row.quest.trader,row.quest.eventName,row.need.groupLabel];
    if (search && !sourceTerms.some(s => normalize(s).includes(search)) && !row.options.some(item => normalize(item.name).includes(search) || normalize(item.shortName).includes(search))) continue;
    if (!groups.has(row.itemKey)) {
      const name = itemLabel(row);
      const exact = Boolean(search) && row.options.some(i => normalize(i.name) === search || normalize(i.shortName) === search);
      groups.set(row.itemKey, {id:row.id,name,options:row.options,exact,rows:[],quests:new Set(),upgrades:new Set(),fir:new Set(),shared:new Set(),required:0,reusable:0,conditional:0,conditionalCount:null,unspecified:0});
    }
    const group = groups.get(row.itemKey);
    group.rows.push(row);
    if (row.station) group.upgrades.add(row.station.id + '/' + row.level);
    else group.quests.add(row.quest.id);
    group.fir.add(displayFir(row));
    if (row.need.batchId?.startsWith('story-shared/')) {
      if (group.shared.has(row.need.batchId)) continue;
      group.shared.add(row.need.batchId);
    }
    if (row.conditional) { group.conditional++; group.conditionalCount = row.count; }
    else if (row.count === null) group.unspecified++;
    else if (row.need.consumed === false) group.reusable = Math.max(group.reusable,row.count);
    else group.required += row.count;
  }
  return [...groups.values()].sort((a,b) => Number(b.exact) - Number(a.exact)
    || (search ? a.options.length - b.options.length : 0)
    || (b.quests.size + b.upgrades.size) - (a.quests.size + a.upgrades.size) || a.name.localeCompare(b.name));
}

function selectOptions(ctx, values, active) {
  return Object.entries(values).map(([v,name]) =>
    `<option value="${ctx.esc(v)}"${active === v ? ' selected' : ''}>${ctx.esc(name)}</option>`).join('');
}
function selector(ctx, field, title, values, active, hidden = false) {
  return `<label class="ni-filter"${hidden ? ' hidden' : ''}><span>${title}</span><select data-ni-filter="${field}">${selectOptions(ctx,values,active)}</select></label>`;
}
function filters(ctx, view) {
  const stations = Object.fromEntries([...(ctx.data.hideoutStations || [])].sort((a,b) => a.name.localeCompare(b.name)).map(station => [station.id,station.name]));
  return `<label class="ni-search">${ctx.icon('search',17)}<input type="search" data-ni-filter="search" aria-label="Search items, quests or stations" placeholder="Search items, quests or stations" value="${ctx.esc(view.search)}"></label>
    ${selector(ctx,'kind','Source',sources,view.kind)}
    ${selector(ctx,'station','Station',{'':'All stations',...stations},view.station,view.kind !== 'hideout')}
    ${selector(ctx,'scope','Plan',scopeChoices(view.kind),view.scope)}
    ${selector(ctx,'fir','Found in raid',{all:'All FiR rules',...firLabels},view.fir)}`;
}
const quantity = count => count === null ? 'Unlisted' : number.format(count);
const firBadge = (ctx, fir) => `<span class="ni-tag ni-${fir}">${ctx.icon(fir === 'required' ? 'check-check' : fir === 'quest' ? 'briefcase' : fir === 'unknown' ? 'circle-help' : 'circle-dot',12)}${firLabels[fir]}</span>`;

const stockChanged = (draft, saved) => draft && (draft.saved.total !== saved.total || draft.saved.fir !== saved.fir);

function stockForm(ctx,item,view) {
  const {esc} = ctx, {total,fir} = materialStockFor(ctx.state,item.id);
  if (ctx.readOnly) return `<p class="ni-stored">${quantity(total)} owned · ${quantity(fir)} FiR</p>`;
  const draft = view.stockDrafts.get(item.id);
  const conflict = stockChanged(draft,{total,fir});
  return `<form class="ni-stock" data-ni-stock="${esc(item.id)}" aria-label="Stash for ${esc(item.name)}">
    <label>Owned<input id="ni-owned-${esc(item.id)}" type="number" name="total" min="0" max="${Number.MAX_SAFE_INTEGER}" step="1" inputmode="numeric" required value="${esc(draft?.values.total ?? total)}"></label>
    <label>Of these, FiR<input id="ni-fir-${esc(item.id)}" type="number" name="fir" min="0" max="${Number.MAX_SAFE_INTEGER}" step="1" inputmode="numeric" required value="${esc(draft?.values.fir ?? fir)}"></label>
    <div class="ni-stock-actions"><button class="btn" type="submit"${conflict ? ' disabled' : ''}>Save stock</button>
      ${conflict ? '<button type="button" class="btn" data-ni-review-stock>Keep my draft</button><button type="button" class="ni-more" data-ni-discard-stock>Use saved counts</button>' : ''}
      <button type="button" class="ni-more" data-ni-add="ordinary">+1 ordinary</button>
      <button type="button" class="ni-more" data-ni-add="fir">+1 FiR</button></div>
    <small data-ni-stock-status role="status">${conflict ? `Saved stock changed to ${quantity(total)} owned · ${quantity(fir)} FiR. Review before saving.` : ''}</small></form>`;
}

function options(ctx, group, view) {
  const query = normalize(view.optionsSearch);
  const choices = group.options.filter(o => normalize(o.name).includes(query) || normalize(o.shortName).includes(query));
  const buttons = choices.slice(0, view.optionsLimit).map(o => {
    const link = o.unlisted ?
      `<span class="ni-quest-item">${ctx.esc(o.name)} <small>${group.rows.some(row => row.station) ? 'Item details unavailable' : 'Quest inventory'}</small></span>` :
      `<button type="button" class="ni-item-link" data-ni-item="${ctx.esc(o.id)}">${ctx.esc(o.name)}${ctx.icon('arrow-up-right',14)}</button>`;
    if (!stockItemId(o.id)) return link;
    if (group.options.length === 1) return link + stockForm(ctx,o,view);
    const stock = materialStockFor(ctx.state,o.id);
    const editing = view.stockItem === o.id;
    return `<div class="ni-option"><div>${link}
      ${ctx.readOnly ? `<small>${quantity(stock.total)} owned · ${quantity(stock.fir)} FiR</small>` :
        `<button type="button" class="ni-edit-stock" data-ni-edit-stock="${ctx.esc(o.id)}" aria-expanded="${editing}"
        aria-label="Edit stock for ${ctx.esc(o.name)}, ${quantity(stock.total)} owned">${quantity(stock.total)} owned ${ctx.icon('pencil',12)}</button>`}</div>
      ${editing && !ctx.readOnly ? stockForm(ctx,o,view) : ''}</div>`;
  }).join('');
  return `<div class="ni-choices">${buttons || '<p>No eligible items match.</p>'}</div>${choices.length > view.optionsLimit ?
    `<button type="button" class="ni-more" data-ni-more>Show more eligible items (${number.format(choices.length - view.optionsLimit)} more)</button>` : ''}`;
}

function upgradeDetails(ctx, rows) {
  const { station, level, next } = rows[0];
  const params = new URLSearchParams({station:station.id});
  if (!next || rows[0].pinned) params.set('level',String(level));

  const type = {tool:'Reusable tool', payment:'Construction payment', construction:'Consumed material'};
  return `<section class="ni-quest ni-upgrade"><div class="ni-byline">${ctx.icon('hammer',15)}
    <span>Hideout construction · ${next ? 'Next upgrade' : 'Later upgrade'}</span></div>
    <a class="ni-quest-link" data-ni-station="${ctx.esc(station.id)}" href="#hideout?${ctx.esc(params.toString())}">${ctx.esc(station.name)} · Level ${level}${ctx.icon('arrow-up-right',14)}</a>
    <ul>${rows.map(row => `<li><div class="ni-step"><b>${quantity(row.count)} ×</b><span>${type[row.need.role]}</span>${firBadge(ctx,displayFir(row))}</div></li>`).join('')}</ul></section>`;
}
function breakdown(ctx, group, view) {
  const byQuest = new Map(), byUpgrade = new Map();
  for (const row of group.rows) {
    const bySource = row.station ? byUpgrade : byQuest;
    const key = row.station ? row.station.id + '/' + row.level : row.quest.id;
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key).push(row);
  }
  const quests = [...byQuest.values()].map(rows => {
    const {quest,active,tracked} = rows[0], story = kindOf(quest) === 'story';
    const label = quest.kind === 'event' ? ['Event task',quest.eventName,quest.trader].filter(Boolean).join(' · ')
      : story ? 'Story chapter' : quest.trader || 'Side task';
    return `<section class="ni-quest"><div class="ni-byline">${ctx.icon(story ? 'book-open' : 'clipboard-list',15)}
      <span>${ctx.esc(label)}${active ? ' · Active' : ''}${tracked ? ' · Tracked' : ''}</span></div>
      <button type="button" class="ni-quest-link" data-ni-quest="${ctx.esc(quest.id)}">${ctx.esc(quest.name)}${ctx.icon('arrow-up-right',14)}</button>
      <ul>${rows.map(row => `<li><div class="ni-step"><b>${quantity(row.count)}${row.count ? ' ×' : ''}</b><span>${ctx.esc(roleLabels[row.need.role] || 'Obtain')}${row.conditional ? ' · ' + ctx.esc(row.conditional) : ''}</span>${firBadge(ctx,displayFir(row))}</div>
        ${row.steps.slice().reverse().map(step => stepText(ctx,step,row)).join('')}
        ${row.need.consumed === false ? '<small>Reusable equipment. The same item can serve multiple objectives.</small>' : ''}
        ${row.restrictions.length ? `<small>${ctx.esc(row.restrictions.join(' · '))}</small>` : ''}</li>`).join('')}</ul></section>`;
  }).join('');
  const questList = byQuest.size ? `<details class="ni-quest-list" data-ni-quest-list="${ctx.esc(group.id)}"${view.openQuestList === group.id ? ' open' : ''}>
    <summary>Quest requirements <span>${byQuest.size} ${byQuest.size === 1 ? 'quest' : 'quests'}</span></summary>
    <div>${quests}</div></details>` : '';
  const upgrades = [...byUpgrade.values()].map(rows => upgradeDetails(ctx,rows)).join('');
  return `<div class="ni-breakdown"><div class="ni-quest-breakdown">${questList}${upgrades}</div><div class="ni-option-panel"><h4>${group.options.length > 1 ? 'Eligible items' : 'Item details'}</h4>
    ${group.options.length > 1 ? '<p>Enter the copies you own for each eligible item.</p>' : ''}
    ${group.options.length > choicePage ? `<label class="ni-local-search">${ctx.icon('search',14)}<input aria-label="Find an eligible item" data-ni-option-search placeholder="Find an eligible item" value="${ctx.esc(view.optionsSearch)}"></label>` : ''}
    <div data-ni-options>${options(ctx,group,view)}</div></div></div>`;
}

function stepText(ctx, step, row) {
  const notes = [];
  if (!step.checked && step.count > 0 && step.count < step.need.count) notes.push(quantity(step.count) + ' remaining');
  if (step.requiredPath) notes.push('Required for “' + step.requiredPath + '”');
  else {
    if (step.objective.optional) notes.push('optional');
    if (step.need.condition && step.need.condition !== row.conditional) notes.push(step.need.condition);
  }
  const fir = firOf(step.need.foundInRaid);
  if (fir !== row.fir) notes.push(firLabels[fir]);
  return `<p>${step.checked ? ctx.icon('check',13) + ' ' : ''}${ctx.esc(step.objective.description)}${notes.length ? ' <small>(' + ctx.esc(notes.join(' · ')) + ')</small>' : ''}</p>`;
}

function sourceCounts(quests, upgrades) {
  return [quests && quantity(quests) + (quests === 1 ? ' quest' : ' quests'),
    upgrades && quantity(upgrades) + (upgrades === 1 ? ' upgrade' : ' upgrades')].filter(Boolean).join(' · ');
}

function summary(ctx, group, view, index, stock) {
  const single = group.options.length === 1;
  const item = group.options[0];
  const expanded = group.id === view.expanded;
  const category = !single ? number.format(group.options.length) + ' eligible items'
    : group.rows.some(r => r.need.role.startsWith('quest-')) ? 'Quest inventory' : item.category || (group.upgrades.size ? 'Construction item' : 'Quest item');
  const fixed = stock.required;
  const oneCondition = !fixed && !group.unspecified && group.conditional === 1 && group.conditionalCount;
  const outstanding = fixed ? quantity(fixed) : oneCondition ? quantity(oneCondition) : group.conditional ? 'Conditional' : 'Unlisted';
  const owned = stock.recordable ? quantity(stock.owned) : '—';
  const allocation = fixed ? stock : stock.ifChosen;
  const left = allocation && stock.recordable ? quantity(allocation.missing)
    + (allocation.verify ? '–' + quantity(allocation.missing + allocation.verify) : '') : '—';
  const firShort = allocation?.missingFir ? `<small>${quantity(allocation.missingFir)} FiR</small>` : '';
  return `<li class="ni-record${expanded ? ' is-open' : ''}"><button type="button" class="ni-summary" data-ni-expand="${ctx.esc(group.id)}" aria-expanded="${expanded}" aria-controls="ni-details-${index}">
    <span class="ni-identity">${single ? thumb(item.image,'','ni-thumb') : `<span class="ni-multi">${ctx.icon('layers',23)}</span>`}<span><strong>${ctx.esc(group.name)}</strong><small>${ctx.esc(category)}</small></span></span>
    <span class="ni-rules">${Object.keys(firLabels).filter(k => group.fir.has(k)).map(k => firBadge(ctx,k)).join('')}</span>
    <span class="ni-count">${sourceCounts(group.quests.size,group.upgrades.size)}</span>
    <span class="ni-total${fixed || oneCondition ? '' : ' ni-conditional'}" data-label="Required" aria-label="Required: ${outstanding}">${outstanding}${group.reusable ? `<small>${group.required ? 'includes ' + number.format(group.reusable) + ' reusable' : 'reusable'}</small>` : ''}${oneCondition ? '<small>conditional</small>' : ''}${fixed && group.conditional ? '<small>+ conditional</small>' : ''}${fixed && group.unspecified ? '<small>+ unlisted</small>' : ''}</span>
    <span class="ni-owned" data-label="Owned" aria-label="Owned: ${owned}">${owned}${stock.ownedFir ? `<small>${quantity(stock.ownedFir)} FiR</small>` : ''}</span>
    <span class="ni-left" data-label="Left" aria-label="Left to collect: ${left}">${left}${stock.ifChosen && stock.recordable ? '<small>if chosen</small>' : ''}${firShort}${allocation?.verify ? `<small>Verify ${quantity(allocation.verify)} held</small>` : ''}</span>
    <span class="ni-arrow">${ctx.icon('chevron-down',16)}</span></button><div id="ni-details-${index}"${expanded ? '' : ' hidden'}>${expanded ? breakdown(ctx,group,view) : ''}</div></li>`;
}

function results(ctx, groups, view) {
  const pages = Math.ceil(groups.length / pageSize);
  view.page = Math.max(0, Math.min(view.page, pages - 1));
  const start = view.page * pageSize, visible = groups.slice(start,start + pageSize);
  const stock = neededStock(groups,ctx.state);
  const quests = new Set(groups.flatMap(g => [...g.quests])).size;
  const upgrades = new Set(groups.flatMap(g => [...g.upgrades])).size;
  const noHideout = ctx.data.hideoutSource?.status === 'unavailable' && (view.kind === 'all' || view.kind === 'hideout');
  return `${noHideout ? '<p class="ni-coverage">Hideout construction data is unavailable for this character’s mode or season.</p>' : ''}
    ${view.scope === 'pinned' ? '<p class="ni-coverage">See stock assigned to each pinned upgrade in the <a href="#hideout?view=shopping">Hideout shopping list</a>.</p>' : ''}
    <p class="ni-match" role="status"><strong>${number.format(groups.length)}</strong> item ${groups.length === 1 ? 'entry' : 'entries'}${groups.length ? ' across ' + sourceCounts(quests,upgrades) : ''}</p>
    ${visible.length ? `<div class="ni-thead" aria-hidden="true"><span>Item or choice</span><span>Found in raid</span><span>Sources</span><span>Required</span><span>Owned</span><span>Left to collect</span><span></span></div>
    <ul class="ni-ledger">${visible.map((g,i) => summary(ctx,g,view,start+i,stock.get(g.id))).join('')}</ul>` :
    `<div class="ni-empty">${ctx.icon('backpack',28)}<h3>No matching item requirements</h3><p>Try another search, source or planning scope.</p><button type="button" class="btn" data-ni-clear>Reset filters</button></div>`}
    ${pages > 1 ? `<nav class="ni-pages" aria-label="Item requirement pages"><button type="button" class="btn" data-ni-page="-1" aria-label="Previous page"${view.page === 0 ? ' disabled' : ''}>${ctx.icon('chevron-left',16)}</button><span>Page ${view.page+1} of ${pages}</span><button type="button" class="btn" data-ni-page="1" aria-label="Next page"${view.page + 1 === pages ? ' disabled' : ''}>${ctx.icon('chevron-right',16)}</button></nav>` : ''}`;
}

export function renderNeededItems(ctx) {
  const view = currentView(ctx), demands = collectNeededItems(ctx.data,ctx.state,Date.now(),ctx.availability);
  const groups = groupNeededItems(demands,view);
  renders.set(ctx,{demands,groups});
  const partial = ctx.data.quests?.some(q => q.kind === 'story' && q.plannerReference?.itemCoverage === 'partial');
  return `<section class="ni-page" data-ni-character="${ctx.esc(ctx.characterKey || ctx.mode || '')}"><header class="page-heading ni-heading"><h1>Needed items</h1><a class="ni-shopping-link" href="#hideout?view=shopping">${ctx.icon('shopping-cart',15)} Hideout shopping list ${ctx.icon('arrow-right',13)}</a><details class="ni-count-help"><summary>How stash counts work</summary><p>Open an item to enter your total and how many were found in raid (FiR). Each copy counts once. FiR copies fill FiR requirements first.${partial ? ' Some story item requirements are unlisted.' : ''}</p></details></header>
    <div class="ni-controls">${filters(ctx,view)}</div><div data-ni-results>${results(ctx,groups,view)}</div></section>`;
}

export function bindNeededItems(ctx, container) {
  const root = container.querySelector('.ni-page');
  if (!root) return;
  const view = currentView(ctx), rendered = renders.get(ctx);
  const demands = rendered?.demands || collectNeededItems(ctx.data,ctx.state,Date.now(),ctx.availability);
  let groups = rendered?.groups || groupNeededItems(demands,view);
  renders.delete(ctx);
  const output = root.querySelector('[data-ni-results]');
  for (const select of root.querySelectorAll('select[data-ni-filter]')) select.value = view[select.dataset.niFilter];
  root.addEventListener('error', event => { if (event.target.matches?.('.ni-thumb img')) event.target.hidden = true; }, true);
  root.addEventListener('toggle', event => {
    const details = event.target;
    if (details.matches?.('[data-ni-quest-list]') && root.contains(details)) {
      view.openQuestList = details.open ? details.dataset.niQuestList : '';
    }
  },true);
  function paint() {output.innerHTML = results(ctx,groups,view);}
  function syncSourceControls() {
    const station = root.querySelector('[data-ni-filter="station"]');
    station.closest('label').hidden = view.kind !== 'hideout';
    station.value = view.station;
    const scope = root.querySelector('[data-ni-filter="scope"]');
    scope.innerHTML = selectOptions(ctx,scopeChoices(view.kind),view.scope);
    scope.value = view.scope;
  }
  function saveRoute() {
    ctx.setNeededItemsParams?.({source:view.kind,station:view.station,scope:view.scope});
  }
  function filter(field,value) {
    Object.assign(view,{[field]:value,page:0,expanded:'',stockItem:'',optionsSearch:'',optionsLimit:choicePage});
    if (field === 'kind') {
      if (value !== 'hideout') view.station = '';
      if (!Object.hasOwn(scopeChoices(value),view.scope)) view.scope = 'all';
      syncSourceControls();
    }
    if (['kind','scope','station'].includes(field)) saveRoute();
    groups = groupNeededItems(demands,view); paint();
  }
  function paintOptions() {
    const group = groups.find(g => g.id === view.expanded);
    if (group) output.querySelector('[data-ni-options]').innerHTML = options(ctx,group,view);
  }
  function saveStock(form,changes,origin) {
    if (ctx.readOnly || !ctx.update) return;
    const id = form.dataset.niStock;
    const group = groups.find(g => g.id === view.expanded);
    if (!group?.options.some(o => o.id === id)) return;
    const draft = view.stockDrafts.get(id);
    let valid = false;
    const write = ctx.update(latest => {
      const current = materialStockFor(latest,id);
      if (!origin && (view.stockDrafts.get(id) !== draft || stockChanged(draft,current))) return;
      const edit = origin ? {total:current.total+1, fir:current.fir + Number(origin === 'fir')} : changes;
      const patch = stockEditPatch(latest,id,edit);
      valid = Boolean(patch);
      if (valid && !origin) view.stockDrafts.delete(id);
      return patch;
    });
    function finish() {
      const page = container.querySelector('.ni-page');
      if (page?.dataset.niCharacter !== root.dataset.niCharacter) return;
      const next = [...page.querySelectorAll('[data-ni-stock]')].find(el => el.dataset.niStock === id);
      if (!next) return;
      const review = next.querySelector('[data-ni-review-stock]');
      if (!review) next.querySelector('[data-ni-stock-status]').textContent = valid ? 'Stock saved.' : 'The stash changed. Check the current total and FiR count.';
      (review || next.querySelector(origin ? `[data-ni-add="${origin}"]` : '[type="submit"]')).focus({preventScroll:true});
    }
    if (write?.then) write.then(finish); else finish();
  }
  root.addEventListener('submit', event => {
    const form = event.target;
    if (!form.matches('[data-ni-stock]')) return;
    event.preventDefault();
    if (ctx.readOnly) return;
    const total = form.elements.namedItem('total'), fir = form.elements.namedItem('fir');
    const saved = view.stockDrafts.get(form.dataset.niStock)?.saved ||
      {total:Number(total.defaultValue),fir:Number(fir.defaultValue)};
    const changes = {};
    for (const input of [total,fir]) {
      const value = input.valueAsNumber;
      if (!Number.isSafeInteger(value) || value < 0) { input.reportValidity(); return; }
      if (value !== saved[input.name]) changes[input.name] = value;
    }
    if (fir.valueAsNumber > total.valueAsNumber) {
      fir.setCustomValidity('Found-in-raid copies cannot exceed total owned.');
      fir.reportValidity(); return;
    }
    saveStock(form,changes);
  });
  root.addEventListener('input', event => {
    const form = event.target.closest('[data-ni-stock]');
    if (form && event.target.matches('input')) {
      const id = form.dataset.niStock;
      const total = form.elements.namedItem('total'), fir = form.elements.namedItem('fir');
      fir.setCustomValidity('');
      const saved = view.stockDrafts.get(id)?.saved || materialStockFor(ctx.state,id);
      if (total.value === String(saved.total) && fir.value === String(saved.fir) && !stockChanged({saved},materialStockFor(ctx.state,id))) view.stockDrafts.delete(id);
      else view.stockDrafts.set(id,{saved,values:{total:total.value,fir:fir.value}});
    }
    if (event.target.dataset.niFilter === 'search') filter('search',event.target.value);
    else if ('niOptionSearch' in event.target.dataset) { view.optionsSearch = event.target.value; view.optionsLimit = choicePage; paintOptions(); }
  });
  root.addEventListener('change', event => {
    const key = event.target.dataset.niFilter;
    if (key && key !== 'search') filter(key,event.target.value);
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if (d.niAdd) saveStock(button.closest('[data-ni-stock]'),null,d.niAdd);
    else if ('niReviewStock' in d || 'niDiscardStock' in d) {
      const id = button.closest('[data-ni-stock]').dataset.niStock;
      if ('niDiscardStock' in d) view.stockDrafts.delete(id);
      else {
        const draft = view.stockDrafts.get(id);
        const saved = materialStockFor(ctx.state,id);
        const values = {...draft.values};
        for (const field of ['total','fir']) {
          if (values[field] === String(draft.saved[field])) values[field] = String(saved[field]);
        }
        view.stockDrafts.set(id,{saved,values});
      }
      paintOptions();
      output.querySelector('#ni-owned-' + CSS.escape(id))?.focus();
    }
    else if (d.niEditStock) {
      if (ctx.readOnly) return;
      view.stockItem = view.stockItem === d.niEditStock ? '' : d.niEditStock;
      paintOptions();
      const section = output.querySelector('[data-ni-options]');
      (section.querySelector('[data-ni-stock] input') || [...section.querySelectorAll('[data-ni-edit-stock]')].find(el => el.dataset.niEditStock === d.niEditStock))?.focus();
    }
    else if (d.niQuest) ctx.openQuest(d.niQuest);
    else if (d.niItem) ctx.openItem(d.niItem);
    else if ('niMore' in d) {
      const previous = view.optionsLimit;
      view.optionsLimit += choicePage; paintOptions();
      output.querySelectorAll('.ni-choices [data-ni-item]')[previous]?.focus({preventScroll:true});
    }
    else if ('niClear' in d) {
      Object.assign(view,{kind:'all',scope:'all',station:'',fir:'all',search:''});
      syncSourceControls();
      for (const el of root.querySelectorAll('[data-ni-filter]')) el.value = view[el.dataset.niFilter];
      saveRoute();
      filter('search',''); root.querySelector('input[type="search"]').focus();
    } else if (d.niPage) {
      view.page += Number(d.niPage); view.expanded = ''; paint();
      output.querySelector('[data-ni-expand]')?.focus();
    } else if (d.niExpand) {
      view.expanded = view.expanded === d.niExpand ? '' : d.niExpand;
      view.openQuestList = '';
      view.optionsSearch = ''; view.optionsLimit = choicePage; view.stockItem = '';
      const group = groups.find(g => g.id === view.expanded);
      const query = normalize(view.search);
      if (group?.options.length > choicePage && query && group.options.some(o => normalize(o.name).includes(query) || normalize(o.shortName).includes(query))) view.optionsSearch = view.search;
      paint(); [...root.querySelectorAll('[data-ni-expand]')].find(b => b.dataset.niExpand === d.niExpand)?.focus({preventScroll:true});
    }
  });
}
