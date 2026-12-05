import { hideoutShopping, normalizeHideoutShopping, shoppingBuildPatch, upgradeKey } from './hideout-shopping.js';
import { materialStockFor, stockEditPatch } from './material-stock.js';
import { MODES } from './modes.js';
import { esc, formatMoney, icon } from './ui.js';

const number = new Intl.NumberFormat('en-US');
const amount = value => number.format(value);
const disabled = value => value ? ' disabled' : '';
const shopUrl = '#hideout?view=shopping';
const tierUrl = (id,level) => '#hideout?' + new URLSearchParams({station:id,level});
const pinName = target => target.row?.station?.name ? target.row.station.name + ' · Level ' + target.level : 'Unavailable upgrade';

export function shoppingLink(count = 0) {
  return `<a class="ho-ledger-link" href="${shopUrl}">${icon('shopping-cart',16)} Shopping list${count ? ' (' + count + ')' : ''} ${icon('arrow-right',14)}</a>`;
}

function status(target, budget) {
  if (!target.tier) return 'Unavailable in this catalogue';
  if (target.status === 'built') return 'Already built';
  if (target.readyNow) return 'Ready with recorded stock';
  if (target.prerequisites.length) return 'Check prerequisites';
  if (target.unknown) return 'Incomplete requirements';
  if (target.lines.some(line => line.missing && line.fir === true)) return 'Raid finds needed';
  if (!target.fullyQuoted) return 'Purchase cost unconfirmed';
  if (target.fitsBudget) return 'Within spending limit';
  if (budget !== null && target.cost > target.budgetBefore) return 'Over remaining budget';
  return target.missing ? 'Materials to buy' : 'Materials covered';
}

function pinRow(ctx,target,i,plan) {
  const name = pinName(target);
  const missingTypes = new Set(target.lines.filter(line => line.missing).map(line => line.stock.id)).size;
  const title = target.row ? `<a href="${esc(tierUrl(target.row.station.id,target.level))}">${esc(name)}</a>` : esc(name);
  const action = (value,label,glyph,off) => `<button type="button" class="shop-icon" data-shop-move="${value}" aria-label="${esc(label + ' ' + name)}"${disabled(ctx.readOnly || off)}>${icon(glyph,16)}</button>`;
  return `<li data-shop-pin="${esc(target.key)}"><div class="shop-pin-head"><div class="shop-priority">${i+1}</div><div class="shop-pin-name"><strong>${title}</strong>
    <span class="${target.readyNow || target.fitsBudget ? 'shop-positive' : 'shop-note'}">${esc(status(target,plan.budget))}</span></div>
    <div class="shop-order">${action('up','Raise priority of','chevron-up',i===0)}${action('down','Lower priority of','chevron-down',i===plan.targets.length-1)}${action('remove','Remove','x',false)}</div></div>
    ${target.tier && target.status !== 'built' ? `<div class="shop-pin-contents">${target.missing ? `<span>${amount(missingTypes)} ${missingTypes === 1 ? 'material' : 'materials'} short · ${target.cost ? (target.fullyQuoted ? 'Estimate ' : 'Priced subtotal ') + formatMoney(target.cost) : 'No purchase estimate'}</span>` : ''}
      ${target.readyNow ? `<button type="button" class="btn" data-shop-build="${esc(target.key)}">${icon('check',15)} Record built &amp; use stock</button>` : ''}
      ${target.prerequisites.length || target.lines.length || target.unknown ? `<details class="journal-disclosure"><summary>Requirements</summary>
      ${target.unknown ? '<p class="shop-note">Some quantities or requirements are unlisted.</p>' : ''}
      <ul>${target.prerequisites.map(r => `<li>${esc(r.label)} · ${r.state === 'unmet' ? 'Unmet' : 'Unconfirmed'}</li>`).join('')}
      ${target.lines.map(line => `<li>${esc(line.stock.name)} ×${amount(line.count)}${!line.consumed ? ' · reusable' : ''}${line.fir === true ? ' · FiR' : line.fir == null ? ' · FiR unconfirmed' : ''} · ${line.missing ? amount(line.missing) + ' missing' : 'Covered'}</li>`).join('')}</ul></details>` : ''}</div>` : ''}</li>`;
}

function stockForm(ctx,id,name,recorded) {
  const input = (type,label,value) => `<label>${label}<input type="number" min="0" max="${Number.MAX_SAFE_INTEGER}" step="1" inputmode="numeric" name="${type}" value="${value}" aria-label="${esc(label+' '+name)}" required${disabled(ctx.readOnly)}></label>`;
  return `<form class="shop-stock-form" data-shop-stock="${esc(id)}">${input('ordinary','Ordinary',recorded.total-recorded.fir)}${input('fir','Found in raid',recorded.fir)}
    <button class="btn" type="submit"${disabled(ctx.readOnly)}>Save stock</button></form>`;
}

function stockRow(ctx,row) {
  const {name,recorded} = row;
  const buy = row.missing - row.missingFir - row.missingUnknown;
  return `<details class="shop-item" data-shop-item="${esc(row.id)}"><summary>
    <span class="shop-item-name"><strong>${esc(name)}</strong><small>${amount(row.required)} required${row.requiredFir ? ' · '+amount(row.requiredFir)+' FiR' : ''}</small></span>
    <span>${amount(row.allocated)} <small>allocated</small></span><span class="${row.missing ? '' : 'shop-positive'}">${row.missing ? amount(row.missing)+' missing' : 'Covered'}</span>${icon('chevron-down',15)}</summary>
    <div class="shop-item-body">${stockForm(ctx,row.id,name,recorded)}
    ${row.missingFir ? `<p>${amount(row.missingFir)} still needed found in raid.</p>` : ''}
    ${row.missingUnknown ? `<p>FiR requirement unconfirmed for ${amount(row.missingUnknown)} units.</p>` : ''}
    ${buy ? `<p>${row.quote.price ? `${amount(buy)} × ${formatMoney(row.quote.price)} · ${esc(row.quote.vendor)} · ${formatMoney(row.cost)}${row.quote.currency && row.quote.currency !== 'RUB' ? ' ('+amount(row.quote.nativePrice)+' '+esc(row.quote.currency)+' each)' : ''}${row.quote.buyLimit ? ' · Limit '+amount(row.quote.buyLimit)+' per reset' : ''}` : esc(row.quote.reason)}</p>` : ''}
    ${row.item ? `<button class="shop-text" data-shop-detail="${esc(row.id)}" type="button">View item ${icon('arrow-up-right',13)}</button>` : ''}</div></details>`;
}

function addControl(ctx,plan) {
  const pins = new Set(plan.targets.map(t => t.key));
  const options = [];
  if (plan.usable) for (const row of [...plan.progress.values()].sort((a,b) => a.station.name.localeCompare(b.station.name))) {
    for (const tier of row.levels) {
      const key = upgradeKey(row.station.id,tier.level);
      if (tier.status !== 'built' && !pins.has(key)) options.push(`<option value="${esc(key)}">${esc(row.station.name)} · Level ${tier.level}</option>`);
    }
  }
  return `<form class="shop-add" data-shop-add><label>Upgrade<select name="pin" required${disabled(!options.length || ctx.readOnly)}>
    <option value="">${options.length ? 'Choose an upgrade' : 'No unpinned upgrades'}</option>${options.join('')}</select></label>
    <button type="submit" class="btn"${disabled(!options.length || ctx.readOnly)}>${icon('plus',15)} Pin upgrade</button></form>`;
}

export function renderHideoutShopping(ctx) {
  const plan = hideoutShopping(ctx);
  const shopping = normalizeHideoutShopping(ctx.state);
  const catalog = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const others = Object.entries(shopping.materialStock).filter(([id]) => !plan.items.has(id));
  const partial = plan.targets.some(t => !t.tier || (t.status !== 'built' && !t.fullyQuoted));
  const budget = plan.budget;
  const ready = plan.targets.filter(t => t.readyNow).length;
  const date = Date.parse(ctx.data.source?.updatedAt);
  return `<section class="shop-page" data-shop-scope="${esc(ctx.characterKey || ctx.mode || '')}"><header class="page-heading shop-head"><a href="#hideout">${icon('arrow-left',15)} Hideout</a><h1>Shopping list</h1></header>
    <div class="shop-layout"><section class="shop-pins"><h2>Pinned upgrades <small>${plan.targets.length}</small></h2>
      ${addControl(ctx,plan)}<p data-shop-feedback role="status"></p>${plan.targets.length ? `<ol class="shop-targets">${plan.targets.map((t,i) => pinRow(ctx,t,i,plan)).join('')}</ol>`
        : '<p class="shop-note">Pin station levels to combine their materials and check what you can build.</p>'}</section>
    <aside class="shop-budget"><h2>Shopping budget</h2><form data-shop-budget><label>Spending limit (₽)<input type="number" min="0" max="${Number.MAX_SAFE_INTEGER}" step="1" inputmode="numeric" name="budget" placeholder="Unset" value="${budget ?? ''}"${disabled(ctx.readOnly)}></label><button type="submit" class="btn"${disabled(ctx.readOnly)}>Save</button></form>
      <dl><div><dt>${partial ? 'Priced subtotal' : 'Missing-material estimate'}</dt><dd>${partial && !plan.quoted ? 'Unpriced' : formatMoney(plan.quoted)}</dd></div>
      <div><dt>Ready with stock</dt><dd>${ready}</dd></div>${budget !== null ? `<div><dt>Budget after affordable upgrades</dt><dd>${formatMoney(plan.budgetLeft)}</dd></div>` : ''}</dl>
      <p class="shop-source">${esc(MODES[ctx.mode || ctx.data.source?.mode] || 'Current mode')} · <a href="https://tarkov.dev/api/" target="_blank" rel="noopener noreferrer">tarkov.dev quotes</a>${Number.isFinite(date) ? ' · '+esc(new Date(date).toISOString().slice(0,10)) : ' · Date unconfirmed'}</p>
      <details class="journal-disclosure"><summary>How the list is calculated</summary><p>Stock is entered manually. FiR copies go to FiR requirements first. Remaining copies and the spending budget follow pin order. Only upgrades with met prerequisites and fully priced missing items reserve budget.</p>
      <p>Each pin covers its selected level. Pin earlier levels separately. Recorded roubles are reserved for construction. Enter the additional amount available to spend as your budget.</p>
      <p>Quotes use this mode’s accessible offers. Foreign currency offers use their rouble equivalents. Actual quantities depend on listings and trader resets.</p></details></aside></div>
    <section class="shop-materials"><div class="shop-section-head"><h2>Materials on hand</h2><a href="#needed-items?source=hideout&amp;scope=pinned">Needed items ${icon('arrow-right',13)}</a></div>
      ${plan.items.size ? `<div class="shop-ledger">${[...plan.items.values()].sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map(row => stockRow(ctx,row)).join('')}</div>` : '<p class="shop-note">No outstanding pinned materials.</p>'}
      ${others.length ? `<details class="journal-disclosure shop-other"><summary>Other recorded materials (${others.length})</summary>${others.map(([id,n]) => `<div data-shop-item="${esc(id)}"><strong>${esc(catalog.get(id)?.name || 'Unlisted item')}</strong>${stockForm(ctx,id,catalog.get(id)?.name || 'Unlisted item',n)}</div>`).join('')}</details>` : ''}</section></section>`;
}

export function bindHideoutShopping(ctx,container) {
  const root = container.querySelector('.shop-page');
  if (!root) return;
  const select = root.querySelector('[data-shop-add] select');
  select.value = '';
  root.addEventListener('submit',event => {
    event.preventDefault();
    const form = event.target;
    if (ctx.readOnly || !form.reportValidity()) return;
    if (form.matches('[data-shop-budget]')) {
      const field = form.elements.namedItem('budget');
      const value = field.value === '' ? null : field.valueAsNumber;
      if (value !== null && (!Number.isSafeInteger(value) || value < 0)) return;
      ctx.update({hideoutBudget:value});
      container.querySelector('[data-shop-budget] input')?.focus({preventScroll:true});
    } else if (form.matches('[data-shop-add]')) {
      const key = select.value;
      if (!key || ![...select.options].some(o => o.value === key)) return;
      ctx.update({hideoutPins:[...new Set([...(ctx.state.hideoutPins || []),key])]});
      container.querySelector('[data-shop-add] select')?.focus({preventScroll:true});
    } else if (form.matches('[data-shop-stock]')) {
      const id = form.dataset.shopStock;
      const changes = {};
      for (const name of ['ordinary','fir']) {
        const input = form.elements.namedItem(name), value = input.valueAsNumber;
        if (!Number.isSafeInteger(value) || value < 0) return;
        if (value !== Number(input.defaultValue)) changes[name] = value;
      }
      const write = ctx.update(latest => {
        const stored = materialStockFor(latest,id);
        const ordinary = changes.ordinary ?? (stored.total - stored.fir), fir = changes.fir ?? stored.fir;
        return stockEditPatch(latest,id,{total:ordinary + fir,fir});
      });
      const restore = () => {
        const page = container.querySelector('.shop-page');
        if (page?.dataset.shopScope !== root.dataset.shopScope) return;
        const next = [...page.querySelectorAll('[data-shop-stock]')].find(el => el.dataset.shopStock === id);
        if (next) { next.closest('details').open = true; next.querySelector('button').focus({preventScroll:true}); }
      };
      if (write?.then) write.then(restore); else restore();
    }
  });
  root.addEventListener('click',async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.shopDetail) { ctx.openItem?.(button.dataset.shopDetail); return; }
    if (ctx.readOnly) return;
    if (button.dataset.shopBuild) {
      const key = button.dataset.shopBuild;
      const name = button.closest('[data-shop-pin]').querySelector('.shop-pin-name strong').textContent;
      button.disabled = true;
      let message;
      try {
        let saved;
        if (ctx.recordShoppingBuild) saved = await ctx.recordShoppingBuild(key);
        else {
          const patch = shoppingBuildPatch(ctx,key);
          if (patch) ctx.update(patch);
          saved = Boolean(patch);
        }
        message = saved ? name + ' recorded. Stock updated.' : 'The build is no longer ready with the current stock and progress.';
      } catch {
        message = 'Could not save this build. Try again.';
      }
      if (button.isConnected) button.disabled = false;
      const page = container.querySelector('.shop-page');
      if (page?.dataset.shopScope === root.dataset.shopScope) {
        page.querySelector('[data-shop-feedback]').textContent = message;
        page.querySelector('[data-shop-add] select')?.focus({preventScroll:true});
      }
    } else if (button.dataset.shopMove) {
      const pins = [...(ctx.state.hideoutPins || [])], key = button.closest('[data-shop-pin]').dataset.shopPin;
      const i = pins.indexOf(key), action = button.dataset.shopMove;
      if (i < 0) return;
      if (action === 'remove') pins.splice(i,1);
      else {
        const j = action === 'up' ? i-1 : i+1;
        if (j < 0 || j >= pins.length) return;
        [pins[j],pins[i]] = [pins[i],pins[j]];
      }
      ctx.update({hideoutPins:pins});
      const next = [...container.querySelectorAll('[data-shop-pin]')].find(el => el.dataset.shopPin === key);
      (next?.querySelector('[data-shop-move]:not(:disabled)') || container.querySelector('[data-shop-add] select'))?.focus({preventScroll:true});
    }
  });
}
