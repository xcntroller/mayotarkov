import { purchaseComparison } from './purchase-comparison.js';

const number = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const stamp = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});

export function renderPurchaseComparison(ctx,item) {
  // The item sheet may also be reached from the journal, map or scanner.
  const model = purchaseComparison(ctx,item);
  const esc = ctx.esc;
  const money = value => '₽' + number.format(value);
  const {best} = model;
  const header = best ? `${esc(best.label)} · <b>${money(best.unit)}${best.count > 1 ? ' / item' : ''}</b>`
    : model.archived ? 'Archived character' : 'No accessible priced offer';
  const saving = row => row.savings > 0 ? ' · Saves '+money(row.savings)+' per batch' : row.savings < 0 ? ' · '+money(-row.savings)+' more per batch' : '';
  return `<section class="ec-purchase"><h3>Barter or buy</h3><p class="ec-buy-best">${header}${best?.count > 1 ? '<small>'+money(best.total)+' for '+best.count+' items</small>' : ''}${model.saving ? '<small>Saves '+money(model.saving.amount)+' '+esc(model.saving.label)+'</small>' : ''}${best ? '<small>Estimate · '+esc(model.priceStatus)+(Number.isFinite(model.priceDate) ? ' · '+esc(stamp.format(model.priceDate)) : '')+'</small>' : ''}</p>
    <details><summary>Compare purchases (${model.direct.length + model.barters.length})</summary>
    ${model.direct.map(row=>`<div class="ec-purchase-offer"><b>${esc(row.label)}</b><span>${money(row.total)}</span><small>${esc([row.evidence,...row.gates].filter(Boolean).join(' · '))}</small></div>`).join('')}
    ${model.barters.map(row=>`<details class="ec-barter"><summary><b>${esc(row.vendor)} LL${esc(row.level ?? '—')} · ${row.count} ×</b><span>${row.total == null ? 'Cost unavailable' : money(row.total)}</span>${row.unit !== null ? '<small>'+money(row.unit)+' / item'+saving(row)+'</small>' : ''}${row.gates.length ? '<small>'+esc(row.gates.join(' · '))+'</small>' : ''}</summary>
      <ul>${row.inputs.map(part=>`<li><button type="button" class="ec-text-btn" data-ec-item="${esc(part.itemId)}">${part.count} × ${esc(part.name)}</button><span>${part.total == null ? 'Unpriced' : money(part.total)}</span><small>${esc([part.label,part.evidence,...part.gates].filter(Boolean).join(' · '))}</small></li>`).join('')}</ul></details>`).join('')}
    <p class="ec-note">${model.known ? 'Barter catalogue · ' + esc(stamp.format(Date.parse(model.source.updatedAt))) : 'Barter data unavailable for this snapshot. Refresh the mode data.'} Direct asks are estimates. Verify listing quantity, trader stock and remaining buy limits in game. The provider has no standalone barter edition field. Inputs are priced at accessible direct quotes.</p></details></section>`;
}
