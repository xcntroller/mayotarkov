import { eftProfile, parseCompanionInbox } from './companion-inbox.js';
import { planQuestLogImport } from './quest-log-progress.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const streamId = value => typeof value === 'string' && uuid.test(value) ? value.toLowerCase() : '';

// The journal owns these reviews once the desktop receives its acknowledgment.
// A settled entry can briefly remain as a replay marker if the response was lost.
export function heldDeliveries(value) {
  return Array.isArray(value) ? value.filter(row => row && streamId(row.id) && streamId(row.stream) &&
    (row.settled === true || row.inbox?.kind === 'mayotarkov.quest-inbox')) : [];
}

function planInbox(ctx,state,inbox,options = {}) {
  const {events,profile} = parseCompanionInbox(inbox,{data:ctx.data,mode:ctx.mode,state},options.profile);
  return planQuestLogImport(ctx.data,state,events,{mode:ctx.mode,profile,approved:true,resolve:options.resolve});
}

const needsReview = plan => plan.counts.conflict > 0 || plan.counts.ignored > 0;
const rowKey = row => JSON.stringify([row.questId,row.previous,row.status,row.time,row.reason,row.manualAt]);

export function describeDelivery(ctx,state,entry) {
  if (entry.settled || entry.stream !== state.companionStreamId) return null;
  try {
    const plan = planInbox(ctx,state,entry.inbox);
    const conflicts = plan.rows.filter(r=>r.action === 'conflict' || r.action === 'apply');
    return {entry,conflicts,ignored:plan.counts.ignored};
  } catch (error) { return {entry,conflicts:[],error:error.message}; }
}

export function createDeliveryJournal({current,commit}) {
  function matches(ctx,state,stream) {
    return Boolean(ctx && !ctx.readOnly && streamId(stream) && state.companionStreamId === stream);
  }
  async function receive(inbox,{ctx,batchId,streamId:stream,eftProfile:source,isCurrent,requireMarker=false}) {
    if (!streamId(batchId) || !eftProfile(source) || source !== inbox?.profile || !isCurrent()) return {acked:false};
    const result = await commit(ctx.characterKey,state=>{
      if (!isCurrent() || !matches(current(),state,stream)) return null;
      if (state.companionReview.some(r=>r.id===batchId && r.stream===stream)) return {patch:{},retained:true};
      const plan = planInbox(ctx,state,inbox,{profile:source});
      if (!state.questInboxProfile) plan.patch.questInboxProfile = source;
      if (needsReview(plan)) plan.patch.companionReview = [...state.companionReview,{id:batchId,stream,inbox}];
      else if (requireMarker) plan.patch.companionReview = [...state.companionReview,{id:batchId,stream,settled:true}];
      return plan;
    });
    return {acked:Boolean(result)};
  }
  async function acknowledged(id,{ctx,streamId:stream}) {
    if (!current()?.state.companionReview.some(r=>r.id===id && r.stream===stream)) return;
    await commit(ctx.characterKey,state=>{
      const row = state.companionReview.find(r=>r.id===id && r.stream===stream);
      if (!row || row.acknowledged || !matches(current(),state,stream)) return null;
      return {patch:{companionReview:row.settled ? state.companionReview.filter(r=>r!==row) :
        state.companionReview.map(r=>r===row ? {...row,acknowledged:true} : r)}};
    });
  }
  async function resolve(ctx,shown,keep) {
    const {entry} = shown;
    const allowed = new Set(shown.conflicts.filter(r=>r.resolvable).map(rowKey));
    return commit(ctx.characterKey,state=>{
      const stored = state.companionReview.find(r=>r.id===entry.id && r.stream===entry.stream && !r.settled);
      if (!stored || !matches(current(),state,entry.stream)) return null;
      let plan = {patch:{},rows:[]};
      if (!keep) {
        const preview = planInbox(ctx,state,stored.inbox);
        const resolve = new Set(preview.rows.filter(r=>r.resolvable && allowed.has(rowKey(r))).map(r=>r.questId));
        plan = planInbox(ctx,state,stored.inbox,{resolve});
        if (needsReview(plan)) return plan;
      }
      plan.patch.companionReview = state.companionReview.flatMap(row=>row!==stored ? [row] :
        stored.acknowledged ? [] : [{id:stored.id,stream:stored.stream,settled:true}]);
      return plan;
    });
  }
  return {receive,acknowledged,resolve};
}

export function bindDeliveryReview(ctx,container,resolve) {
  const region = container.querySelector('[data-rb-api-review]');
  if (!region || ctx.readOnly) return;
  const reviews = (ctx.state.companionReview || []).map(entry=>describeDelivery(ctx,ctx.state,entry)).filter(Boolean);
  if (!reviews.length) return;
  const esc=ctx.esc;
  region.innerHTML = `<section class="rb-log-review"><h3>Quest updates to review</h3>${reviews.map(({entry,conflicts,error,ignored})=>
    `<article data-rb-batch="${esc(entry.id)}">${conflicts.length ? '<ul>'+conflicts.map(r=>`<li><strong>${esc(r.name)}</strong> · ${esc(r.previous || 'unrecorded')} → ${esc(r.status)}<br><small>${esc(r.reason)}</small></li>`).join('')+'</ul>' : ''}
      ${error ? '<p>'+esc(error)+'</p>' : ''}${ignored ? `<p>${ignored} ${ignored===1?'notification has':'notifications have'} no matching entry in this journal.</p>` : ''}
      ${!error && !ignored && !conflicts.length ? '<p>The journal already reflects these updates.</p>' : ''}
      <div class="rb-actions">${conflicts.some(r=>r.resolvable || r.action==='apply') ? '<button class="btn" type="button" data-rb-use>Apply eligible log changes</button>' : ''}
      <button class="btn" type="button" data-rb-keep>${!error && !ignored && !conflicts.length ? 'Finish review' : 'Keep journal values'}</button></div><p role="status"></p></article>`).join('')}</section>`;
  for (const article of region.querySelectorAll('[data-rb-batch]')) {
    const shown=reviews.find(r=>r.entry.id===article.dataset.rbBatch);
    article.addEventListener('click',async event=>{
      const button=event.target.closest('button');
      if (!button || !article.isConnected) return;
      button.disabled=true;
      try { await resolve(ctx,shown,button.hasAttribute('data-rb-keep')); }
      catch { article.querySelector('[role=status]').textContent='Could not save this decision. Try again.'; }
      finally {button.disabled=false;}
    });
  }
}
