import { allocateHoldings, createKeepSellPlanner } from './keep-sell.js';
import { esc, formatMoney, icon } from './ui.js';
import { lootSlotQuote, lootNeed } from './loot-priority.js';

const format = new Intl.NumberFormat('en-US');
const date = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
const origins = {foundInRaid:'Found in raid',ordinary:'Ordinary',unknown:'Origin unknown'};
const fir = {required:'FiR required',unrestricted:'Any origin',unknown:'FiR rule unverified'};
const drafts = new WeakMap();
let lastRender;
const count = n => format.format(n);

function fromStash(state,id) {
  const logged=state.materialStock?.[id];
  if (!Number.isSafeInteger(logged?.total) || !Number.isSafeInteger(logged.fir) || logged.fir < 0 || logged.total < logged.fir) return {};
  return {foundInRaid:logged.fir,ordinary:logged.total-logged.fir};
}

function reserveLine(reserve) {
  return [[reserve.foundInRaid,'FiR required'],[reserve.any,'any origin'],[reserve.unverified,'FiR rule unverified']]
    .filter(([n])=>n>0).map(([n,label])=>count(n)+' '+label).join(' · ');
}

function decision(advice, future, entered) {
  const target=future ? advice.all : advice.reserve;
  const stock=allocateHoldings(target,entered);
  const conditional = future ? advice.reasonCounts.conditional : advice.reasonCounts.conditionalNow;
  const title=target.total ? 'Reserve '+count(target.total) : conditional ? 'Review before selling' : 'No required reserve';
  const review = conditional ? '<span>'+count(conditional)+' conditional '+(conditional===1 ? 'use' : 'uses')+' in this plan. Check the reasons below before selling.</span>' : '';
  const allocation = stock ? `<div class="ks-allocation"><strong>${count(stock.surplus.total)} ${conditional ? 'above required reserve' : 'extra from entered copies'}</strong>
    <span>${Object.keys(origins).filter(key=>stock.surplus[key]>0).map(key=>count(stock.surplus[key])+' '+origins[key].toLowerCase()).join(' · ') || 'All entered copies are reserved.'}</span>
    ${stock.verifyFiR ? '<span>Check the FiR mark on '+count(stock.verifyFiR)+' reserved copies with unknown origin.</span>' : ''}
    ${stock.missing ? '<span>'+count(stock.missing)+' more qualifying copies needed.</span>' : ''}
    ${advice.sale.flea.requiresFiR && stock.surplus.total>stock.surplus.foundInRaid ? '<span>Only '+count(stock.surplus.foundInRaid)+' extra copies are confirmed FiR for flea listing.</span>' : ''}</div>` : '';
  const saleStock = advice.sale.taskSales?.length && !advice.reasonCounts.conditional && stock
    ? (future ? stock : allocateHoldings(advice.all,entered)) : null;
  const saleNotes = saleStock ? advice.sale.taskSales.flatMap(task => {
    const eligible = task.fiR === 'required' ? saleStock.surplus.foundInRaid : task.fiR === 'unrestricted' ? saleStock.surplus.total : 0;
    const extra = Math.min(eligible,task.count);
    return extra > 0 ? [`<p class="ks-note">${esc(task.objective)} · ${esc(task.label)} · up to ${count(extra)} surplus ${extra === 1 ? 'copy' : 'copies'}</p>`] : [];
  }).join('') : '';
  const priority=lootNeed(advice,stock,future);
  return `<p class="ks-priority">Loot priority · <b>${esc(priority.label)}</b></p><div class="ks-decision"><div><strong>${title}</strong><span>${reserveLine(target) || 'For the selected plan'}</span>${review}</div>${allocation}</div>${saleNotes}`;
}

function reasonRow(row) {
  const target = row.source === 'quest' ? `<button type="button" class="ks-link" data-ks-quest="${esc(row.id)}">${esc(row.label)}</button>` :
    `<a class="ks-link" data-ks-station href="#hideout?station=${encodeURIComponent(row.id)}">${esc(row.label)}</a>`;
  return `<li><div>${target}<small>${esc(row.note)}</small></div><div><b>${row.count===null ? 'Unlisted' : count(row.count)+' ×'}</b><small>${fir[row.fiR]}</small></div></li>`;
}

function sources(advice, future) {
  const groups = [
    ['Active quests, next upgrades and pins',advice.reasons.filter(r=>r.scope==='now')],
    ['Current conditional uses',advice.reasons.filter(r=>r.scope==='conditional' && r.nearTerm)],
  ];
  if (future) groups.push(
    ['Later required plans',advice.reasons.filter(r=>r.scope==='future')],
    ['Future conditional uses',advice.reasons.filter(r=>r.scope==='conditional' && !r.nearTerm)],
  );
  return groups.filter(([,rows])=>rows.length).map(([label,rows])=>
    `<details class="ks-reasons"><summary>${label}<span>${rows.length}</span></summary>
    ${rows[0].scope==='conditional' ? '<p>These uses depend on a choice, an unchecked condition, or an unconfirmed quantity. Consider them before selling extras.</p>' : '<p>Full counts for unfinished steps. Partial hand-ins can lower the amount left. Reusable tools are reserved separately from consumed items.</p>'}
    <ul>${rows.map(reasonRow).join('')}</ul></details>`).join('');
}

function payout(advice,item) {
  const {trader,flea,caution}=advice.sale;
  const traderName=trader ? esc(trader.vendor)+(trader.currency==='RUB' ? '' : ' · '+count(trader.nativePrice)+' '+esc(trader.currency)+' equivalent') : 'No accessible cash quote';
  const scanned=Date.parse(flea.scannedAt);
  let fleaTerms=flea.reason;
  if (flea.access && flea.fee!==null) fleaTerms=[fleaTerms,formatMoney(flea.gross)+' ask less '+formatMoney(flea.fee)+' listing fee'].filter(Boolean).join(' · ');
  const ordinary=lootSlotQuote(item,advice.sale);
  const found=lootSlotQuote(item,advice.sale,true);
  const slotText=quote=>quote ? formatMoney(quote.value)+' · '+quote.source+' · '+date.format(quote.at)+' UTC' : '—';
  const differs=found && (!ordinary || found.value!==ordinary.value);
  return `<div class="ks-payouts"><div><span>Best trader payout</span><strong>${trader ? formatMoney(trader.net) : '—'}</strong><small>${traderName}</small></div>
    <div><span>Flea after fee</span><strong>${flea.access ? formatMoney(flea.net) : '—'}</strong><small>${esc(fleaTerms)}</small></div></div>
    <p class="ks-priority ks-value">Value per slot (one unit)<strong>${esc(slotText(ordinary))}</strong>${differs ? `<small>FiR · ${esc(slotText(found))}</small>` : ''}
    ${item?.stackMaxSize>1 ? '<small>Stack value depends on the actual quantity.</small>' : ''}</p>
    <p class="ks-note">Per unit · ${esc(flea.quality)}${Number.isFinite(scanned) ? ' · '+date.format(scanned)+' UTC' : ''}. ${esc(caution)}</p>`;
}

export function renderKeepSell(ctx,id) {
  const advice=createKeepSellPlanner(ctx).advice(id);
  if (!advice) return '';
  lastRender={data:ctx.data,state:ctx.state,id,advice};
  const entered=fromStash(ctx.state,id);
  const hadStock=Object.hasOwn(entered,'ordinary');
  return `<section class="ks-panel" data-ks-item="${esc(id)}" aria-labelledby="ks-heading">
    <div class="ks-heading"><h3 id="ks-heading">Can I sell this?</h3><label>Protect <select data-ks-scope aria-label="Reservation plan"><option value="now">Active, next &amp; pinned</option><option value="all">Include future needs</option></select></label></div>
    <div data-ks-result aria-live="polite">${decision(advice,false,entered)}</div>
    <details class="ks-quantities"><summary>${icon('boxes',15)} ${hadStock ? 'Check recorded quantities' : 'Enter quantities on hand'}</summary>
    <p>${hadStock ? 'Starts with your recorded hideout stock. ' : ''}Enter the copies you want to check. Adjust these counts for this calculation.</p>
    <div class="ks-inputs">${Object.entries(origins).map(([key,label])=>`<label>${label}<input type="number" step="1" min="0" inputmode="numeric" placeholder="—" data-ks-count="${key}" value="${entered[key]??''}"></label>`).join('')}</div></details>
    <div data-ks-sources>${sources(advice,false)}</div>${payout(advice,ctx.data.items.find(item=>item.id===id))}</section>`;
}

export function bindKeepSell(ctx,container,opts) {
  const panel=container.querySelector('[data-ks-item]');
  if (!panel) return;
  const id=panel.dataset.ksItem;
  const advice=lastRender?.data===ctx.data && lastRender?.state===ctx.state && lastRender?.id===id ? lastRender.advice : createKeepSellPlanner(ctx).advice(id);
  const key=[ctx.mode,ctx.data.source?.season?.id,id,JSON.stringify(ctx.state.materialStock?.[id])].join('/');
  const fields=[...panel.querySelectorAll('[data-ks-count]')], scope=panel.querySelector('[data-ks-scope]');
  const draw=()=>{
    const entered={};
    for (const field of fields) if (field.value!=='' || field.validity.badInput) entered[field.dataset.ksCount]=field.valueAsNumber;
    drafts.set(container,{key,entered,scope:scope.value,open:panel.querySelector('.ks-quantities').open});
    const invalid=fields.some(field=>!field.validity.valid || field.value!=='' && !Number.isSafeInteger(field.valueAsNumber));
    panel.querySelector('[data-ks-result]').innerHTML=invalid ? '<p class="ks-note">Enter whole quantities of zero or more.</p>' : decision(advice,scope.value==='all',entered);
  };
  const draft=drafts.get(container);
  if (draft?.key===key) {
    for (const field of fields) field.value=draft.entered[field.dataset.ksCount]??'';
    scope.value=draft.scope;
    panel.querySelector('.ks-quantities').open=draft.open;
    draw();
    panel.querySelector('[data-ks-sources]').innerHTML=sources(advice,scope.value==='all');
  } else scope.value='now';
  panel.addEventListener('input',event=>{if(event.target.matches('[data-ks-count]')) draw();},opts);
  scope.addEventListener('change',()=>{
    draw();
    panel.querySelector('[data-ks-sources]').innerHTML=sources(advice,scope.value==='all');
  },opts);
  panel.addEventListener('click',event=>{
    const button=event.target.closest('[data-ks-quest]');
    if (button) ctx.openQuest?.(button.dataset.ksQuest);
    if (event.target.closest('[data-ks-station]') && container.open) container.close();
  },opts);
  container.addEventListener('close',()=>drafts.delete(container),opts);
}
