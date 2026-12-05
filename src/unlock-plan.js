import { renderUnlockImpact, bindUnlockImpact } from './unlock-impact-view.js';
import { esc } from './ui.js';
import { questLink } from './quest-workspace.js';
import { normalizeUnlockGoal, planUnlock, tradeGoals, unlockCatalogue, unlockLink } from './unlock-goals.js';

export { normalizeUnlockGoal };
const searches = new Map();
const states = {ready:'Requirements met','in-progress':'In progress','needs-confirmation':'Needs confirmation',unavailable:'Unavailable for this character'};
const kinds = {quest:'Quest access',trader:'Trader tier or access',purchase:'Trader purchase'};

function view(ctx) {
  const key = ctx.data.source?.mode + '/' + (ctx.data.source?.season?.id || '');
  if (!searches.has(key)) searches.set(key,{kind:'quest',query:''});
  return searches.get(key);
}

function selection(ctx) {
  const p = ctx.unlockParams || ctx.eventParams || new URLSearchParams();
  if (p.has('item')) {
    const item = unlockCatalogue(ctx.data).purchases.get(p.get('item'));
    if (!p.has('trader')) return item?.offers.length === 1 ? {goal:item.offers[0].goal} : {item, missing:!item};
    const goal = normalizeUnlockGoal({kind:'purchase',id:p.get('item'),traderId:p.get('trader'),questId:p.get('quest'),level:Number(p.get('level'))});
    return {goal,missing:!goal};
  }
  if (p.has('trader') || p.has('quest')) {
    const raw = p.has('trader') ? {kind:'trader',id:p.get('trader'),level:Number(p.get('level') || 1)} : {kind:'quest',id:p.get('quest')};
    const goal = normalizeUnlockGoal(raw);
    return {goal,missing:!goal};
  }
  return {goal:normalizeUnlockGoal(ctx.state.unlockGoal)};
}

function questHref(catalog,id) {
  const q = catalog.quests.get(id);
  if (!q) return '';
  return q.kind === 'event' ? questLink('events',{quest:id,event:q.eventId}) : questLink(q.kind === 'story' ? 'storyline' : 'side',{quest:id});
}

function targetList(ctx, options) {
  const catalog = unlockCatalogue(ctx.data);
  const text = options.query.trim().toLowerCase();
  const candidates = options.kind === 'trader' ? tradeGoals(ctx) : catalog.targets.filter(t => t.goal.kind === options.kind);
  const matches = candidates.filter(t => !text || (t.title+' '+t.detail).toLowerCase().includes(text));
  if (options.kind === 'quest') matches.sort((a,b) => a.title.localeCompare(b.title));
  if (!matches.length) return '<p class="up-muted">No matching targets in this mode.</p>';
  const max = 10;
  return `<ul class="up-targets">${matches.slice(0,max).map(t => `<li><a href="${esc(unlockLink(t.goal))}"><span>${esc(t.title)}</span><small>${esc(t.detail)}</small></a></li>`).join('')}</ul>
    ${matches.length > max ? `<p class="up-muted">Showing ${max} of ${matches.length}. Refine the search to find another target.</p>` : ''}`;
}

function action(ctx,catalog,row) {
  const href = row.questId && questHref(catalog,row.questId);
  const name = href ? `<a href="${esc(href)}">${esc(row.label)}</a>` : row.traderId ? `<button type="button" class="up-inline" data-unlock-profile="${esc(row.traderId)}" data-metric="${esc(row.metric || 'level')}">${esc(row.label)}</button>` : esc(row.label);
  return `<li><div>${name}${row.detail ? `<small>${esc(row.detail)}</small>` : ''}</div>
    ${href && ctx.hasQuestMap?.(row.questId) ? `<a class="up-map" href="${esc(questLink('map',{quest:row.questId,mode:ctx.mode}))}" aria-label="View ${esc(catalog.quests.get(row.questId).name)} on the quest map">Map</a>` : ''}</li>`;
}

function planDetails(ctx, model) {
  const catalog = unlockCatalogue(ctx.data);
  const pinned = normalizeUnlockGoal(ctx.state.unlockGoal);
  const isPinned = pinned && unlockLink(pinned) === unlockLink(model.goal);
  const disabled = ctx.readOnly ? ' disabled' : '';
  const count = model.steps.length;
  const quest = model.goal.kind === 'quest' ? questHref(catalog,model.goal.id) : '';
  return `<article class="up-detail" aria-labelledby="up-goal-name"><header><p class="up-kicker">${isPinned ? 'Pinned' : 'Preview'} · ${esc(kinds[model.goal.kind])}</p>
    <h3 id="up-goal-name">${esc(model.title)}</h3><p class="up-status">${esc(states[model.status])}${model.offer ? ' · ' + esc(model.offer.vendor) + ' LL' + model.offer.level : ''}</p>
    <div class="up-actions">${isPinned && model.targetKnown ? `<a href="${questLink('sweep')}" class="btn primary">Open Next Sweep</a>` : ''}${isPinned ? `<button type="button" class="btn" data-unpin-unlock${disabled}>Unpin goal</button>` :
      model.targetKnown ? `<button type="button" class="btn primary" data-pin-unlock${disabled}>${pinned ? 'Replace pinned goal' : 'Pin this goal'}</button>` : ''}
    ${quest ? `<a class="up-inline" href="${esc(quest)}">Quest dossier</a>` : ''}
    ${model.goal.kind === 'purchase' && ctx.data.items?.some(item => item.id === model.goal.id) ? `<button class="up-inline" type="button" data-unlock-item="${esc(model.goal.id)}">Item details</button>` : ''}</div></header>
    ${model.alternatives?.length ? `<details class="up-checks"><summary>Other published offers for this item</summary><ul>${model.alternatives.map(o => `<li><div>${o.goal ? `<a href="${esc(unlockLink(o.goal))}">${esc(o.vendor)} LL${o.level}</a>` : esc(o.vendor)}<small>${o.notice ? esc(o.notice) : o.questName ? esc(o.action || 'Verify the in-game offer linked to') + ' ' + esc(o.questName) : 'No quest unlock listed'}</small></div></li>`).join('')}</ul></details>` : ''}
    ${model.notices.map(n => `<p class="up-note">${esc(n)}</p>`).join('')}
    ${count ? `<section class="up-section"><h4>${model.status === 'unavailable' ? 'Recorded conditions' : 'Next steps'}</h4>
      <ul class="up-steps">${model.steps.slice(0,6).map(r => action(ctx,catalog,r)).join('')}</ul>
      ${count > 6 ? `<details><summary>Show ${count-6} more steps and options</summary><ul class="up-steps">${model.steps.slice(6).map(r => action(ctx,catalog,r)).join('')}</ul></details>` : ''}</section>` : ''}
    ${model.requirements.length ? `<details class="up-checks"${count ? '' : ' open'}><summary>Requirements <span>${model.requirements.filter(r => r.state === 'met').length} / ${model.requirements.length} met</span></summary>
      <ul>${model.requirements.map(r => `<li><span class="up-check up-${esc(r.state)}">${r.state === 'met' ? 'Met' : r.state === 'unknown' ? 'Verify' : 'Open'}</span><div>${esc(r.label)}${r.detail ? `<small>${esc(r.detail)}</small>` : ''}</div></li>`).join('')}</ul></details>` : ''}

    </article>`;
}

export function renderUnlockPlan(ctx) {
  if ((ctx.unlockParams || ctx.eventParams)?.get('view') === 'impact') return renderUnlockImpact(ctx);
  const selected = selection(ctx), options = view(ctx);
  const model = planUnlock(ctx,selected.goal);
  const pinned = normalizeUnlockGoal(ctx.state.unlockGoal);
  const lightkeeper = tradeGoals(ctx).find(t => t.goal.id === '638f541a29ffd1183d187f57' && t.goal.level === 1);
  let body;
  if (model) body = planDetails(ctx,model);
  else if (selected.item) {
    body = `<article class="up-detail"><h3>${esc(selected.item.item.name)}</h3><p>Choose the trader offer to plan.</p><ul class="up-targets">${selected.item.offers.map(p => `<li><a href="${esc(unlockLink(p.goal))}">${esc(p.offer.vendor)} LL${p.goal.level}<small>${esc(unlockCatalogue(ctx.data).quests.get(p.goal.questId)?.name || 'Unlisted quest')}</small></a></li>`).join('')}</ul></article>`;
  } else body = `<article class="up-detail up-empty"><h3>${selected.missing ? 'Target unavailable' : 'Choose an unlock'}</h3><p>${selected.missing ? 'This target has no matching published record in the selected mode.' : 'Find a quest, trader tier or quest-locked purchase. Pin a target to prioritize its eligible objectives in Next Sweep.'}</p>
    ${lightkeeper && !selected.missing ? `<a href="${esc(unlockLink(lightkeeper.goal))}" class="up-inline">Plan Lightkeeper access →</a>` : ''}</article>`;
  return `<section class="up-page"><header class="up-heading"><h2>Plan an unlock</h2><a href="${questLink('unlock',{view:'impact'})}">Quest unlock impact</a>${model ? '<button class="up-inline up-change" type="button" data-unlock-find>Find another target</button>' : ''}${pinned && (!model || unlockLink(pinned) !== unlockLink(model.goal)) ? `<a href="${esc(unlockLink(pinned))}">Return to pinned goal</a>` : ''}</header>
    <div class="up-layout"><aside class="up-picker" aria-label="Find a target"><label>Target type<select data-unlock-kind>${Object.entries(kinds).map(([v,n]) => `<option value="${v}"${options.kind === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>Find target<input type="search" data-unlock-search value="${esc(options.query)}" placeholder="Search by name or trader"></label><div data-unlock-results>${targetList(ctx,options)}</div></aside>${body}</div></section>`;
}

export function bindUnlockPlan(ctx,container) {
  if (container.querySelector('.up-impact')) return bindUnlockImpact(ctx,container);
  const options = view(ctx), page = container.querySelector('.up-page');
  const input = page.querySelector('[data-unlock-search]');
  const refresh = () => { page.querySelector('[data-unlock-results]').innerHTML = targetList(ctx,options); };
  input.addEventListener('input',() => { options.query = input.value; refresh(); });
  page.querySelector('[data-unlock-kind]').addEventListener('change',e => {
    options.kind = e.target.value; input.value = options.query = ''; refresh(); input.focus();
  });
  page.addEventListener('click',e => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-pin-unlock') && !ctx.readOnly) {
      const {goal} = selection(ctx);
      if (planUnlock(ctx,goal)?.targetKnown) ctx.update({unlockGoal:goal});
    }
    if (button.hasAttribute('data-unlock-find')) input.focus();
    if (button.hasAttribute('data-unpin-unlock') && !ctx.readOnly) ctx.update({unlockGoal:null});
    if (button.dataset.unlockProfile) ctx.openProfile(button.dataset.unlockProfile,button.dataset.metric);
    if (button.dataset.unlockItem) ctx.openItem(button.dataset.unlockItem);
  });
}
