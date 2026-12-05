import { mapKeyInventory } from './map-key-inventory.js';
import { questMapLayout } from './quest-access.js';
import { esc, thumb } from './ui.js';

const filtersByCharacter = new Map();

function filtersFor(character) {
  if (!filtersByCharacter.has(character)) filtersByCharacter.set(character,{search:'', map:'', ownership:'all'});
  return filtersByCharacter.get(character);
}

export function keyringRows(data, maps, ownedIds) {
  const items = new Map(data.items.map(item => [item.id,item]));
  const inventory = mapKeyInventory(maps,items);
  const knownMaps = new Set([...maps.map(map => map.name), ...(data.quests || []).flatMap(quest => quest.maps || [])]);
  const owned = new Set(ownedIds);
  // A journal can outlive a provider entry. Keep that key removable.
  const ids = new Set([...inventory.keys(), ...owned]);
  return Array.from(ids, id => {
    const item = items.get(id);
    const entry = inventory.get(id);
    const locations = new Set((entry?.locations || []).map(location => questMapLayout(location.name)));
    if (entry?.reference?.map) locations.add(questMapLayout(entry.reference.map));
    if (knownMaps.has(item?.category)) locations.add(questMapLayout(item.category));
    const name = item?.name || 'Unlisted key';
    const shortName = item?.shortName || '';
    const names = [...locations].sort();
    return {id,name,shortName,image:item?.image, maps:names, note:entry?.reference?.kind,
      missing:!item, owned:owned.has(id), search:[name,shortName,...names,item ? '' : id].join(' ').toLowerCase()};
  }).sort((a,b) => a.name.localeCompare(b.name,'en') || a.id.localeCompare(b.id));
}

function matching(rows, filters) {
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => (!filters.map || row.maps.includes(filters.map))
    && (filters.ownership === 'all' || row.owned === (filters.ownership === 'owned'))
    && words.every(word => row.search.includes(word)));
}

function listMarkup(rows, readOnly) {
  if (!rows.length) return '<p class="kr-empty">No keys match these filters.</p>';
  return '<ul class="kr-list">' + rows.map(row => {
    const detail = [row.maps.join(' · ') || 'Map unassigned',row.note,row.missing ? row.id : ''].filter(Boolean).join(' · ');
    return `<li><label class="kr-key">${thumb(row.image,'')}<span class="kr-name"><b>${esc(row.name)}</b><small id="kr-note-${esc(row.id)}">${esc(detail)}</small></span><input type="checkbox" aria-label="Own ${esc(row.name)}" aria-describedby="kr-note-${esc(row.id)}" data-kr-key="${esc(row.id)}"${row.owned ? ' checked' : ''}${readOnly ? ' disabled' : ''}></label></li>`;
  }).join('') + '</ul>';
}

function resultCount(n) {
  return `${n} ${n === 1 ? 'key' : 'keys'} shown`;
}

function choices(options, value) {
  return options.map(([id,label]) => `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(label)}</option>`).join('');
}

function model(ctx) {
  return keyringRows(ctx.data,ctx.keyringMaps,ctx.state.ownedKeys);
}

export function renderKeyring(ctx) {
  const rows = model(ctx);
  const filters = filtersFor(ctx.characterKey);
  const maps = [...new Set(rows.flatMap(row => row.maps))].sort();
  const matches = matching(rows,filters);
  return `<section class="kr-page" data-kr-character="${esc(ctx.characterKey)}">
    <header class="kr-heading"><h2 class="quest-tool-heading">Keyring</h2><span>${rows.filter(row => row.owned).length} / ${rows.length} owned</span></header>
    <div class="kr-filters"><div><label for="kr-search">Find a key</label><input id="kr-search" type="search" data-kr-filter="search" value="${esc(filters.search)}" placeholder="Key name or abbreviation"></div>
    <div><label for="kr-map">Map</label><select id="kr-map" data-kr-filter="map">${choices([['','All maps'],...maps.map(name => [name,name])],filters.map)}</select></div>
    <div><label for="kr-ownership">Ownership</label><select id="kr-ownership" data-kr-filter="ownership">${choices([['all','All keys'],['owned','Owned'],['missing','Missing']],filters.ownership)}</select></div></div>
    <p data-kr-count role="status">${resultCount(matches.length)}</p>
    <div data-kr-results>${listMarkup(matches,ctx.readOnly)}</div></section>`;
}

export function bindKeyring(ctx, container) {
  const section = container.querySelector('[data-kr-character]');
  const filters = filtersFor(ctx.characterKey);
  const rows = model(ctx);
  function filter(control) {
    filters[control.dataset.krFilter] = control.value;
    const matches = matching(rows,filters);
    section.querySelector('[data-kr-results]').innerHTML = listMarkup(matches,ctx.readOnly);
    section.querySelector('[data-kr-count]').textContent = resultCount(matches.length);
  }
  section.addEventListener('input',event => {
    if (event.target.dataset.krFilter === 'search') filter(event.target);
  });
  section.addEventListener('change',async event => {
    const control = event.target;
    if (control.matches('select[data-kr-filter]')) { filter(control); return; }
    if (!control.hasAttribute('data-kr-key') || ctx.readOnly) return;
    const key = control.dataset.krKey;
    const checked = control.checked;
    const controls = [...section.querySelectorAll('[data-kr-key]')];
    const index = controls.indexOf(control);
    await ctx.update(latest => {
      const owned = new Set(latest.ownedKeys);
      if (checked) owned.add(key); else owned.delete(key);
      return {ownedKeys:[...owned]};
    });
    const next = container.querySelector('[data-kr-character]');
    if (next?.dataset.krCharacter !== ctx.characterKey || document.activeElement !== document.body) return;
    const remaining = [...next.querySelectorAll('[data-kr-key]')];
    (remaining.find(input => input.dataset.krKey === key) || remaining[Math.min(index,remaining.length-1)]
      || next.querySelector('[data-kr-filter="ownership"]')).focus({preventScroll:true});
  });
}
