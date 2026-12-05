import { storyObjectiveRoute } from './story-choices.js';
import { questAvailability } from './availability.js';
import { currentQuest } from './event-catalog.js';
import { recordedQuestStates, traderProgress } from './quest-milestones.js';
import { bindObjectiveCounters, objectiveCounter } from './objective-counter.js';
import { objectiveDone, recordObjective, recordObjectiveProgress } from './quests.js';
import { esc } from './ui.js';

const outcomes = {active:'Accepted',completed:'Completed',failed:'Failed',cleared:'Cleared'};
const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 160;
const validTime = value => Number.isSafeInteger(value) && value > 0;
const uniqueIds = list => [...new Set((Array.isArray(list) ? list : []).filter(isId))];
const when = time => new Date(time).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});

export function normalizeRaidPlan(raw) {
  if (!raw || typeof raw.map !== 'string' || !raw.map || !validTime(raw.at) || !Array.isArray(raw.rows)) return null;
  const seen = new Set();
  const rows = raw.rows.filter(row => {
    if (!isId(row?.quest) || !isId(row?.objective)) return false;
    const key = row.quest + '/' + row.objective;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(({quest,objective}) => ({quest,objective}));
  return rows.length ? {at:raw.at,map:raw.map.slice(0,100),rows} : null;
}

export function saveSweep(plan, at = Date.now()) {
  return normalizeRaidPlan({map:plan.map,at,rows:plan.rows.map(({q,o}) => ({quest:q.id,objective:o.id}))});
}

export function normalizeRaidReport(raw) {
  if (!validTime(raw?.at)) return null;
  const changes = (Array.isArray(raw.changes) ? raw.changes : []).filter(r => isId(r?.id) && Object.hasOwn(outcomes,r.status) && ['log','journal'].includes(r.source));
  const traders = (Array.isArray(raw.traders) ? raw.traders : []).filter(r => isId(r?.id) && [r.from,r.to].every(n => Number.isInteger(n) && n >= 0 && n <= 4));
  return {at:raw.at,changes,unlocks:uniqueIds(raw.unlocks),traders};
}

function questStatus(states, id) {
  const status = states.get(id);
  return status === 'complete' ? 'completed' : status || 'cleared';
}

export function updateRaidReport(data, previous, next, source, at = Date.now()) {
  const prior = previous.raidReport;
  const before = traderProgress(data,previous), after = traderProgress(data,next);
  const oldOffers = questAvailability(data,previous,at,before), newOffers = questAvailability(data,next,at,after);
  const previousStates = recordedQuestStates(previous,data.quests), nextStates = recordedQuestStates(next,data.quests);
  const changes = [], unlocks = [], traders = [];
  for (const q of data.quests) {
    const status = questStatus(nextStates,q.id);
    if (questStatus(previousStates,q.id) !== status) changes.push({id:q.id,status,source});
    if (currentQuest(q,data,at) && newOffers.get(q.id)?.status === 'available' && oldOffers.get(q.id)?.status !== 'available'
        && questStatus(previousStates,q.id) === 'cleared') unlocks.push(q.id);
  }
  for (const [id,row] of after) {
    if (before.has(id) && before.get(id).level !== row.level) traders.push({id,from:before.get(id).level,to:row.level});
  }
  if (!changes.length && !unlocks.length && !traders.length) return prior;
  const latest = new Map((prior?.changes || []).map(r => [r.id,r]));
  for (const row of changes) { latest.delete(row.id); latest.set(row.id,row); }
  const tiers = new Map((prior?.traders || []).map(r => [r.id,r]));
  for (const row of traders) tiers.set(row.id,{...row,from:tiers.get(row.id)?.from ?? row.from});
  return {at,changes:[...latest.values()],unlocks:uniqueIds([...(prior?.unlocks || []),...unlocks]).filter(id => newOffers.get(id)?.status === 'available'),
    traders:[...tiers.values()].filter(r => r.from !== r.to)};
}

export function questCargo(quests, state) {
  const statuses = recordedQuestStates(state,quests);
  const rows = [];
  for (const q of quests) {
    if (statuses.get(q.id) !== 'active') continue;
    const done = new Set(state.completedObjectives?.[q.id] || []);
    const objectives = q.kind === 'story' ? q.objectives.filter(o => !storyObjectiveRoute(state,q.id,o).locked) : q.objectives;
    const pickups = new Set(objectives.filter(o => o.type === 'findQuestItem' && done.has(o.id)).map(o => o.questItemId).filter(Boolean));
    for (const o of objectives) {
      if (!['plantQuestItem','giveQuestItem'].includes(o.type) || done.has(o.id) || !pickups.has(o.questItemId)) continue;
      const name = o.itemNeeds?.find(need => need.itemIds?.includes(o.questItemId))?.questItemName;
      rows.push({q,o,name:name || q.name});
    }
  }
  return rows;
}

function questButton(q) {
  return `<button type="button" class="rb-link" data-open-quest="${esc(q.id)}">${esc(q.name)}</button>`;
}

export function renderDebrief(ctx) {
  const {state,data,availability,readOnly} = ctx;
  const byId = new Map(data.quests.map(q => [q.id,q]));
  const plan = state.raidPlan, report = state.raidReport;
  const cargo = questCargo(data.quests,state).filter(({q}) => availability.get(q.id)?.status === 'active');
  const recorded = (report?.changes || []).filter(r => byId.has(r.id)).reverse();
  const newQuests = (report?.unlocks || []).map(id => byId.get(id)).filter(q => q && availability.get(q.id)?.status === 'available');
  const log = report ? `<div class="rb-report"><h3>Since last review <small>${esc(when(report.at))}</small></h3>
    ${recorded.length ? `<ul>${recorded.map(r => `<li>${questButton(byId.get(r.id))}<span>${outcomes[r.status]} · ${r.source === 'log' ? 'Game log' : 'Journal'}</span></li>`).join('')}</ul>` : ''}
    ${newQuests.length ? `<h4>New offers</h4><ul>${newQuests.map(q => `<li>${questButton(q)}<span>${esc(q.trader || 'Storyline')}</span></li>`).join('')}</ul>` : ''}
    ${report.traders.map(r => `<p><button type="button" class="rb-link" data-rb-trader="${esc(r.id)}">${esc(ctx.traderProgress.get(r.id)?.name || 'Trader')}</button> · LL${r.from} → LL${r.to}</p>`).join('')}
    ${readOnly ? '' : '<button type="button" class="btn" data-rb-reviewed>Mark reviewed</button>'}</div>` : '';
  const groups = new Map();
  for (const row of plan?.rows || []) {
    const q = byId.get(row.quest);
    const objective = q?.objectives?.find(o => o.id === row.objective);
    if (!objective) continue;
    if (!groups.has(q)) groups.set(q,[]);
    groups.get(q).push(objective);
  }
  const review = [];
  for (const [q,objectives] of groups) {
    const status = availability.get(q.id)?.status;
    const editable = !readOnly && status === 'active' && currentQuest(q,data);
    review.push(`<h4>${questButton(q)} <small>${esc(status === 'available' ? 'Record acceptance in the dossier' : status || '')}</small></h4>`);
    for (const objective of objectives) {
      const done = objectiveDone(state,q.id,objective,q.kind);
      const route = q.kind === 'story' && storyObjectiveRoute(state,q.id,objective);
      review.push(`<div class="rb-step"><label class="rb-objective"><input type="checkbox" data-rb-q="${esc(q.id)}" data-rb-obj="${esc(objective.id)}" ${done?'checked':''} ${editable && !route?.locked?'':'disabled'}><span>${esc(objective.description)}${route?.locked ? ' · ' + esc(route.reason) : ''}</span></label>${objectiveCounter(ctx, q, objective, editable && !route?.locked)}</div>`);
    }
  }
  const checklist = plan ? `<div class="rb-plan"><h3>${esc(plan.map)} <small>Saved sweep · ${esc(when(plan.at))}</small></h3>${review.join('') || '<p>These objectives are outside the current catalogue.</p>'}
    ${readOnly ? '' : '<button type="button" class="btn" data-rb-archive>Finish raid review</button>'}</div>` : '';
  const cargoList = cargo.length ? `<div class="rb-cargo"><h3>Quest cargo</h3><p>Pickup recorded. Check your quest inventory before the next raid.</p><ul>${cargo.map(({q,o,name}) => `<li><strong>${esc(name)}</strong> · ${esc(o.type === 'giveQuestItem' ? 'Hand over to ' + (q.trader || 'the quest giver') : o.maps?.join(' / ') || o.description)} · ${questButton(q)}</li>`).join('')}</ul></div>` : '';
  const hasNotes = Boolean(plan || report || cargo.length);
  return `<section class="rb-section"><details ${hasNotes?'open':''}><summary><h2>After-raid debrief</h2>${plan ? `<span>${esc(plan.map)}</span>` : ''}</summary>
    ${log}${checklist}${cargoList}${hasNotes ? '' : '<p>Save a plan in <a href="#quests/sweep">Optimal Next Sweep</a> to review objectives here. Quest changes appear after a journal update or game log import.</p>'}</details></section>`;
}

export function bindDebrief(ctx, container) {
  const root = container.querySelector('.rb-section');
  if (!root) return;
  for (const button of root.querySelectorAll('[data-rb-trader]')) {
    button.addEventListener('click',() => ctx.openProfile(button.dataset.rbTrader,'level'));
  }
  if (ctx.readOnly) return;
  const recordActiveCount = (ctx, q, id, amount, options) => recordObjectiveProgress(ctx,q,id,amount,{...options,requireActive:true});
  bindObjectiveCounters(ctx, root, container, recordActiveCount, q => ctx.availability.get(q.id)?.status === 'active' && currentQuest(q, ctx.data));
  root.querySelector('[data-rb-reviewed]')?.addEventListener('click',() => ctx.update({raidReport:null}));
  root.querySelector('[data-rb-archive]')?.addEventListener('click',() => ctx.update({raidPlan:null}));
  root.addEventListener('change',event => {
    const field = event.target;
    if (!field.dataset.rbObj || field.disabled) return;
    const q = ctx.data.quests.find(q => q.id === field.dataset.rbQ);
    if (q && ctx.availability.get(q.id)?.status === 'active' && currentQuest(q,ctx.data)) {
      const saved = recordObjective(ctx,q,field.dataset.rbObj,field.checked,{requireActive:true});
      function restoreFocus() {
        const document = container.ownerDocument;
        if (document.activeElement !== field && document.activeElement !== document.body) return;
        const inputs = container.querySelectorAll('[data-rb-obj]');
        const current = [...inputs].find(input => input.dataset.rbQ === q.id && input.dataset.rbObj === field.dataset.rbObj);
        if (!current) return;
        if (!current.disabled) current.focus({preventScroll:true});
        else [...current.closest('.rb-plan').querySelectorAll('[data-open-quest]')]
          .find(button => button.dataset.openQuest === q.id)?.focus({preventScroll:true});
      }
      if (saved?.then) saved.then(restoreFocus);
      else restoreFocus();
    }
  });
}
