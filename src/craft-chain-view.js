import { planCraftChain } from './craft-chain.js';

function duration(seconds) {
  const minutes = Math.ceil(seconds/60);
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes/60) + 'h ' + minutes%60 + 'm';
}

export function renderCraftChain(ctx,recipe) {
  const {esc,formatMoney} = ctx;
  const model = planCraftChain(ctx,recipe);
  if (!model.chain) return '<p class="ec-note">' + esc(model.reason) + (model.limited ? ' Some alternatives exceed the search limit.' : '') + '</p>';
  const {direct,chain} = model;
  const saving = direct ? direct.cost-chain.cost : null;
  const totals = [['Buy ingredients',direct ? formatMoney(direct.cost) : 'Unpriced'],['With this plan',formatMoney(chain.cost)],
    ['Sequential base time',duration(chain.seconds)]];
  const link = item => '<button type="button" class="ec-source" data-ec-item="'+esc(item.itemId)+'">'+esc(item.name)+'</button>';
  const list = rows => rows.map(item => '<li>'+esc(item.quantity)+' × '+link(item)+'</li>').join('');
  const stamp = Number.isFinite(model.oldestQuote) ? new Date(model.oldestQuote).toLocaleString() : '';
  return `<p class="ec-chain-summary">${saving > 0 ? '<strong class="ec-up">Save ' + formatMoney(saving) + '</strong>' : direct ? 'No cheaper complete chain found' : 'Complete chain estimate · direct purchase unpriced'}${chain.seconds > recipe.duration ? ' · ' + duration(chain.seconds-recipe.duration) + ' extra base time' : ''}</p>
    <dl class="ec-chain-totals">${totals.map(([name,value])=>'<div><dt>'+esc(name)+'</dt><dd>'+esc(value)+'</dd></div>').join('')}</dl>
    <div class="ec-chain-plan">
      <section><h4>Production order</h4><ol class="ec-chain-steps">${chain.steps.map(step=>`<li>${link(step)}<small>${esc(step.batches)} ${step.batches===1?'batch':'batches'} · produces ${esc(step.quantity)} · ${esc(step.station)} · ${duration(step.seconds)}</small></li>`).join('')}</ol></section>
      <section><h4>Buy</h4>${chain.purchases.length ? '<ul class="ec-chain-purchases">'+chain.purchases.map(item=>`<li><span>${esc(item.quantity)} × ${link(item)}<small>${esc(item.label)} · ${esc(item.evidence)}</small></span><strong class="mono">${esc(formatMoney(item.total))}</strong></li>`).join('')+'</ul>' : '<p class="ec-note">No purchases in this estimate.</p>'}
      ${chain.tools.length ? '<h4>Reusable tools to have on hand</h4><ul>'+list(chain.tools)+'</ul>' : ''}
      ${chain.surplus.length ? '<h4>Left over</h4><ul>'+list(chain.surplus)+'</ul>' : ''}</section>
    </div>
    <p class="ec-note">${stamp ? 'Oldest purchase quote · '+esc(stamp)+'. ' : ''}Whole batches, with unused output reused within this plan when possible. Alternative combinations may differ. Estimates assume you own the listed tools and buy the other materials. Fuel, skill bonuses and any sale of leftovers are excluded. Check current listings and store limits.${model.limited ? ' Some alternatives exceed the search limit.' : ''}</p>`;
}
