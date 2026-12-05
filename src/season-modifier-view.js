import { esc } from './ui.js';
import { modifierPoints, modifierView, normalizeSeasonModifiers, personalModifiers, untarCard } from './season-modifiers.js';

const formatPoints = value => value > 0 ? '+' + value : String(value).replace('-', '−');
const filterOptions = [['all','All'],['positive','Positive'],['negative','Negative'],['selected','Selected']];
let character, query, filter;

function filterRows(root, selected) {
  const needle = query.trim().toLowerCase();
  let visible = 0;
  for (const row of root.querySelectorAll('[data-modifier-row]')) {
    row.hidden = filter === 'selected' && !selected.has(row.dataset.modifierRow) ||
      (filter === 'positive' || filter === 'negative') && row.dataset.kind !== filter ||
      Boolean(needle) && !row.textContent.toLowerCase().includes(needle);
    if (!row.hidden) visible++;
  }
  root.querySelector('[data-modifier-empty]').hidden = visible !== 0;
}

export function renderSeasonModifiers(ctx) {
  const view = modifierView(ctx.mode, ctx.data.source.season);
  if (!view) return '';
  const draft = view === 'draft';
  const selected = normalizeSeasonModifiers(draft ? ctx.state.untarPlan : ctx.state.seasonModifiers);
  if (character !== ctx.characterKey) {
    character = ctx.characterKey;
    query = '';
    filter = 'all';
  }
  const picked = new Set(selected);
  const reviewDraft = !draft && !ctx.readOnly && !picked.size && ctx.untarDraft?.length;
  return `<section class="season-sheet"><header class="season-heading"><div><p>Season 2 · PvP Seasonal</p><h1>UNTAR Control</h1></div>
    <a href="${esc(untarCard.source)}" target="_blank" rel="noopener noreferrer">Published rules ↗</a></header>
    <section class="season-globals"><h2>Global modifiers</h2><dl>${untarCard.global.map(row =>
      `<div><dt>${esc(row.name)}</dt><dd>${esc(row.effect)}</dd></div>`).join('')}</dl></section>
    <section aria-labelledby="personal-modifiers"><header class="season-personal"><div><h2 id="personal-modifiers">${draft ? 'Season 2 draft' : 'Personal modifiers'}</h2>
      <p>${draft ? 'Plan your choices here. You can apply this draft when your UNTAR character opens.' : 'Record the choices you made in game.'} Values follow the pre-launch announcement.</p></div>
      <output aria-live="polite">${picked.size} selected · ${formatPoints(modifierPoints(selected))} net points</output></header>
    ${reviewDraft ? `<button class="btn season-import" type="button" data-import-modifiers>Use my draft (${ctx.untarDraft.length})</button>` : ''}
    <div class="season-tools"><label>Find a modifier<input type="search" data-modifier-query value="${esc(query)}" placeholder="Name or effect"></label>
    <label>Show<select data-modifier-filter>${filterOptions.map(([id,label]) => `<option value="${id}"${filter === id ? ' selected' : ''}>${label}</option>`).join('')}</select></label></div>
    <div class="season-modifier-list">${personalModifiers.map(({id,name,points,effect}) => `<label class="season-choice" data-modifier-row="${id}" data-kind="${points < 0 ? 'positive' : 'negative'}">
      <input type="checkbox" data-season-modifier="${id}" aria-labelledby="modifier-${id}" aria-describedby="effect-${id}"${picked.has(id) ? ' checked' : ''}${ctx.readOnly ? ' disabled' : ''}>
      <span><strong id="modifier-${id}">${esc(name)}</strong><small id="effect-${id}">${esc(effect)}</small></span><b title="${points < 0 ? 'Cost' : 'Gain'} ${Math.abs(points)} points">${formatPoints(points)}</b></label>`).join('')}</div>
    <p data-modifier-empty hidden>No matching modifiers.</p></section></section>`;
}

export function bindSeasonModifiers(ctx, root) {
  const view = modifierView(ctx.mode, ctx.data.source.season);
  if (!view) return;
  const field = view === 'draft' ? 'untarPlan' : 'seasonModifiers';
  const picked = new Set(normalizeSeasonModifiers(ctx.state[field]));
  filterRows(root, picked);
  root.querySelector('[data-modifier-query]').addEventListener('input', event => {
    query = event.target.value;
    filterRows(root, picked);
  });
  root.querySelector('[data-modifier-filter]').addEventListener('change', event => {
    filter = event.target.value;
    filterRows(root, picked);
  });
  root.querySelector('.season-modifier-list').addEventListener('change', async event => {
    const input = event.target.closest('[data-season-modifier]');
    if (!input || ctx.readOnly) return;
    const id = input.dataset.seasonModifier, checked = input.checked;
    await ctx.update(latest => {
      const current = new Set(normalizeSeasonModifiers(latest[field]));
      if (checked) current.add(id);
      else current.delete(id);
      return {[field]: [...current]};
    });
    const replacement = root.querySelector(`[data-season-modifier="${id}"]`);
    if (replacement && root.ownerDocument.activeElement === root.ownerDocument.body) {
      (replacement.closest('[hidden]') ? root.querySelector('[data-modifier-filter]') : replacement).focus({preventScroll:true});
    }
  });
  root.querySelector('[data-import-modifiers]')?.addEventListener('click', () => {
    if (!ctx.readOnly) ctx.update(latest => latest.seasonModifiers?.length ? {} : {seasonModifiers:normalizeSeasonModifiers(ctx.untarDraft)});
  });
}
