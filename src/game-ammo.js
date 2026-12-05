import { gameAmmoSource, gameCaliberLabel } from './game-ammo-data.js';
import { compareDirectPurchases } from './purchase-comparison.js';
import { esc, formatMoney } from './ui.js';
import { MODES } from './modes.js';

const stamp = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const number = new Intl.NumberFormat(undefined,{maximumFractionDigits:2});
const filters = new Map();
const views = new WeakMap();
const sorts = [
  ['caliber','Calibre / name'], ['damage','Game damage'], ['penetrationPower','Game penetration'],
  ['armorDamage','Game armour damage'], ['price','Lowest quoted price'],
];
const accesses = [['all','All access'],['open','Accessible direct quotes'],['locked','Locked quotes'],['missing','No priced direct offer']];

export function gameAmmoRows(ctx,now = Date.now()) {
  const reference = gameAmmoSource(ctx.data,now);
  if (!reference || reference.mode !== ctx.mode) return {reference:null,rows:[]};
  const records = reference.records;
  const items = (ctx.data.items || []).filter(item=>Object.hasOwn(records,item.id) && item.types?.includes('ammo'));
  const quotes = compareDirectPurchases(ctx,items,now);
  return {reference,rows:items.map(item=>{
    const stats = records[item.id];
    const best = quotes.get(item.id)[0] || null;
    return {...stats,item,quote:best,access:best ? best.gates.length ? 'locked' : 'open' : 'missing'};
  })};
}

const compareRating = (a,b,ascending = false) => {
  const validA=Number.isFinite(a), validB=Number.isFinite(b);
  if (!validA || !validB) return Number(validB)-Number(validA);
  return ascending ? a-b : b-a;
};

export function filterGameAmmo(rows,filter) {
  const search=filter.query.trim().toLowerCase().replaceAll('×','x');
  return rows.filter(row=>
    (!filter.caliber || row.caliber === filter.caliber) &&
    (filter.access === 'all' || row.access === filter.access) &&
    (!search || [row.item.name,row.item.shortName,gameCaliberLabel(row.caliber),row.caliber]
      .some(value=>String(value || '').toLowerCase().replaceAll('×','x').includes(search)))
  ).sort((a,b)=>{
    const order = filter.sort === 'price' ? compareRating(a.quote?.total,b.quote?.total,true)
      : filter.sort !== 'caliber' ? compareRating(a[filter.sort],b[filter.sort]) : 0;
    return order || gameCaliberLabel(a.caliber).localeCompare(gameCaliberLabel(b.caliber),undefined,{numeric:true}) || a.item.name.localeCompare(b.item.name);
  });
}

function filtersFor(ctx) {
  const key=ctx.characterKey || ctx.mode+'/'+(ctx.data.source?.season?.id || '');
  if (!filters.has(key)) filters.set(key,{query:'',caliber:'',access:'all',sort:'caliber'});
  return filters.get(key);
}

function options(values, selected) {
  return values.map(([value,label])=>`<option value="${esc(value)}"${selected === value ? ' selected' : ''}>${esc(label)}</option>`).join('');
}
const value = rating => Number.isFinite(rating) ? esc(number.format(rating)) : '—';
function priceCell(row) {
  if (!row.quote) return '<b>—</b><small>No priced direct offer</small>';
  const q=row.quote;
  const date=Number.isFinite(q.observedAt) ? stamp.format(q.observedAt) : '';
  return `<b>${formatMoney(q.total)}</b><small>${esc(q.label)} · ${esc(q.evidence)}${date ? '<br>'+esc(date) : ''}</small>`;
}
function accessCell(row,readOnly) {
  if (readOnly) return 'Archived character';
  if (row.access === 'open') return '<span class="ammo-open">Accessible quote</span>';
  if (row.access === 'locked') return `<span class="ammo-locked">Requirements unmet</span><small>${row.quote.gates.map(esc).join(' · ')}</small>`;
  return 'Unlisted or unpriced';
}

function results(ctx, rows) {
  if (!rows.length) return '<div class="ammo-empty"><p>No matching ammunition records.</p><button class="btn" type="button" data-ammo-reset>Reset filters</button></div>';
  return `<div class="ammo-table-wrap"><table class="ammo-table" aria-label="Escape from Tarkov game ammunition">
    <thead><tr><th scope="col">Game item</th><th scope="col">Damage</th><th scope="col">Penetration</th><th scope="col">Armour dmg</th><th scope="col">Direct quote / round</th><th scope="col">Character access</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><th scope="row"><button type="button" data-ammo-item="${esc(row.item.id)}"><span class="thumb">${row.item.image ? '<img src="'+esc(row.item.image)+'" alt="" loading="lazy">' : ''}</span><span><strong>${esc(row.item.name)}</strong><small>${esc(gameCaliberLabel(row.caliber))}</small></span></button></th>
      <td data-label="Damage" class="mono">${value(row.damage)}${row.projectileCount > 1 ? `<small>× ${row.projectileCount} projectiles</small>` : ''}</td>
      <td data-label="Penetration" class="mono">${value(row.penetrationPower)}</td>
      <td data-label="Armour dmg" class="mono">${value(row.armorDamage)}</td>
      <td data-label="Direct quote">${priceCell(row)}</td>
      <td data-label="Character access">${accessCell(row,ctx.readOnly)}</td></tr>`).join('')}</tbody></table></div>`;
}

export function renderGameAmmo(ctx) {
  const {reference,rows}=gameAmmoRows(ctx);
  if (!reference || !rows.length) return '<section class="ammo-page"><header class="page-heading"><h1>Ammo reference</h1></header><p>No matching game ammunition catalogue for this mode. Refresh data to try again.</p></section>';
  const f=filtersFor(ctx);
  const calibers=[...new Set(rows.map(row=>row.caliber))].sort((a,b)=>gameCaliberLabel(a).localeCompare(gameCaliberLabel(b),undefined,{numeric:true}));
  if (!calibers.includes(f.caliber)) f.caliber='';
  const listed=filterGameAmmo(rows,f);
  views.set(ctx,{rows,f});
  const scope=MODES[ctx.mode]+(ctx.data.source.season ? ' · '+ctx.data.source.season.name : '');
  return `<section class="ammo-page">
    <header class="ammo-heading"><div><h1>Ammo reference</h1><p>${esc(scope)} · Virtual Escape from Tarkov ratings</p></div>
      <small>Game stats · ${reference.status === 'bundled' ? 'Bundled catalogue, latest item update' : esc(reference.status || 'Provider catalogue')} · ${esc(stamp.format(Date.parse(reference.updatedAt)))}</small></header>
    <div class="ammo-tools"><label>Search<input type="search" data-ammo-search placeholder="Name or calibre" value="${esc(f.query)}"></label>
      <label>Calibre<select data-ammo-caliber>${options([['','All calibres'],...calibers.map(c=>[c,gameCaliberLabel(c)])],f.caliber)}</select></label>
      <label>Purchase access<select data-ammo-access>${options(accesses,f.access)}</select></label>
      <label>Sort by<select data-ammo-sort>${options(sorts,f.sort)}</select></label>
      <p data-ammo-count role="status">${listed.length} / ${rows.length} game items</p>
    </div><div data-ammo-results>${results(ctx,listed)}</div>
    <p class="ammo-note">Ratings are the game’s published balance values. Direct purchase estimates use the selected character’s recorded access and dated provider quotes. For barters and individual offer details, open an item.</p>
  </section>`;
}

export function bindGameAmmo(ctx,root) {
  const view=views.get(ctx);
  if (!view) return;
  views.delete(ctx);
  const {rows,f}=view;
  const redraw=()=>{
    const listed=filterGameAmmo(rows,f);
    root.querySelector('[data-ammo-count]').textContent=`${listed.length} / ${rows.length} game items`;
    root.querySelector('[data-ammo-results]').innerHTML=results(ctx,listed);
  };
  root.querySelector('[data-ammo-search]').addEventListener('input',event=>{f.query=event.target.value;redraw();});
  for (const control of ['caliber','sort','access']) {
    root.querySelector('[data-ammo-'+control+']').addEventListener('change',event=>{f[control]=event.target.value;redraw();});
  }
  root.querySelector('[data-ammo-results]').addEventListener('click',event=>{
    if (event.target.closest('[data-ammo-reset]')) {
      Object.assign(f,{query:'',caliber:'',access:'all',sort:'caliber'});
      const search = root.querySelector('[data-ammo-search]');
      search.value = '';
      for (const field of ['caliber','sort','access']) root.querySelector('[data-ammo-'+field+']').value = f[field];
      redraw();
      search.focus();
      return;
    }
    const button=event.target.closest('[data-ammo-item]');
    if (button) ctx.openItem(button.dataset.ammoItem);
  });
}
