import { objectiveAccessOptions } from './quest-access.js';

const itemIndexes = new WeakMap();
export function mapItems(items) {
  if (!items) return new Map();
  if (!itemIndexes.has(items)) itemIndexes.set(items, new Map(items.map(item => [item.id, item])));
  return itemIndexes.get(items);
}

const itemName = (items, id) => items.get(id)?.name || 'Unidentified item';
function itemLink(ctx, items, id, fallback) {
  const name = ctx.esc(items.get(id)?.name || fallback || 'Unidentified item');
  if (!items.has(id) || !ctx.openItem) return name;
  return `<button type="button" class="qm-item" data-qm-item="${ctx.esc(id)}">${name}</button>`;
}

function alternatives(ctx, items, ids) {
  return ids.map(id => itemLink(ctx,items,id)).join(' <span class="qm-or">or</span> ');
}

function keyList(ctx, title, rows) {
  if (!rows.length) return '';
  return `<div class="qm-keys"><strong>${ctx.icon('lock-keyhole',13)}${ctx.esc(title)}</strong><ul>${rows.map(row => `<li>${row}</li>`).join('')}</ul></div>`;
}

export function objectiveKeys(ctx, items, quest, objective, map) {
  const groups = new Map();
  for (const ids of objective.raid?.keyGroups || []) {
    if (ids.length) groups.set([...ids].sort().join(','), {itemIds:ids});
  }
  for (const need of objective.itemNeeds || []) {
    if (need.role === 'use' && need.itemIds?.length && need.itemIds.every(id => items.get(id)?.types?.includes('keys'))) {
      groups.set([...need.itemIds].sort().join(','),need);
    }
  }
  const lines = [...groups.values()].map(need => {
    const quantity = Number.isInteger(need.count) && need.count > 0 ? `${need.count} × ` : '';
    const condition = [need.consumed === true && 'Consumed',need.condition].filter(Boolean).map(ctx.esc).join(' · ');
    return quantity + alternatives(ctx,items,need.itemIds) + (condition ? ` <small>${condition}</small>` : '');
  });
  const options = objectiveAccessOptions(quest,objective,map.name).map(({itemIds,note,sourceUrl}) =>
    alternatives(ctx,items,itemIds) + ' · ' + ctx.esc(note) + ` <a class="qm-ref-source" href="${ctx.esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">Access source ${ctx.icon('external-link',11)}</a>`);
  return keyList(ctx,'Objective access keys',lines) + keyList(ctx,'Optional access',options);
}

export function questKeys(ctx, items, quest, map, objectives) {
  const ids = new Set((quest.neededKeys || []).filter(group => group.map === map.name).flatMap(group => group.itemIds || []));
  if (!ids.size) return '';
  // The quest-level list discards alternative-key logic. Restore alternatives only from this map's objective groups.
  const rows = [];
  for (const {objective} of objectives) {
    for (const group of objective.raid?.keyGroups || []) {
      if (group.length > 1 && group.every(id => ids.has(id))) {
        rows.push(alternatives(ctx,items,group));
        for (const id of group) ids.delete(id);
      }
    }
  }
  for (const id of ids) rows.push(itemLink(ctx,items,id));
  return keyList(ctx,`Quest keys on ${map.name}`,rows);
}

export function mapAccess(ctx, {map, items}) {
  if (!map.accessKeys?.length && !map.accessNote) return '';
  const level = Number.isFinite(map.accessKeysMinPlayerLevel) && map.accessKeysMinPlayerLevel > 0
    ? ` from player level ${map.accessKeysMinPlayerLevel}` : '';
  const rows = (map.accessKeys || []).map(id => itemLink(ctx,items,id,map.accessKeyNames?.[id]));
  const source = map.accessSourceUrl?.startsWith('https://')
    ? ` <a class="qm-ref-source" href="${ctx.esc(map.accessSourceUrl)}" target="_blank" rel="noopener noreferrer">Entry source ${ctx.icon('external-link',11)}</a>` : '';
  const itemsList = keyList(ctx,'Listed map entry items' + level,rows);
  return itemsList + (map.accessNote ? `<p class="qm-off-floor">${ctx.esc(map.accessNote)}${source}</p>` : '');
}

const lockKind = row => ({door:'Locked door',trunk:'Locked trunk'}[row.lockType] || 'Lock');
const factionNames = {pmc:'PMC', scav:'Scav', shared:'PMC and Scav'};
export function referenceName(row, layer, items) {
  return layer === 'locks' ? row.name || (row.keyId ? itemName(items,row.keyId) : lockKind(row)) : row.name || 'Unnamed extract';
}
export function referenceRows(map, layer, faction, items) {
  if (layer === 'objectives') return [];
  const rows = layer === 'locks' ? map.locks || [] : map.extracts || [];
  return rows.filter(row => layer === 'locks' || faction === 'all' || row.faction === faction || row.faction === 'shared')
    .sort((a,b) => referenceName(a,layer,items).localeCompare(referenceName(b,layer,items)) || a.id.localeCompare(b.id));
}

const hasPoint = row => [row.x,row.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100);
function facts(ctx, model, layer, row) {
  const {items} = model;
  const lines = (row.conditions || []).map(ctx.esc);
  if (layer === 'locks') {
    lines.unshift(row.keyId ? 'Unlock with ' + itemLink(ctx,items,row.keyId) : 'The required key is unreported.');
    if (row.needsPower) lines.push('Power must be on.');
  } else {
    if (row.keyIds?.length) lines.push('Access · ' + row.keyIds.map(id => itemLink(ctx,items,id)).join(', '));
    if (row.switchRequired && !(row.conditions || []).some(text => /power|switch|activate|press the button/i.test(text))) {
      lines.push('A switch must be activated.');
    }
    if (row.transfer?.itemId) {
      const amount = Number.isFinite(row.transfer.count) ? row.transfer.count.toLocaleString('en-US') + ' ' : '';
      lines.push('Base payment · ' + amount + itemLink(ctx,items,row.transfer.itemId) + (amount ? '' : ' (amount unreported)'));
    }
    if (!lines.length) lines.push('No special condition listed. Check availability in raid.');
  }
  return lines.length ? `<ul class="qm-facts">${lines.map(text => `<li>${text}</li>`).join('')}</ul>` : '';
}

export function referenceList(ctx, model, view, floorLabel) {
  const {map, items, references} = model;
  const locks = view.layer === 'locks';
  const unit = locks ? 'lock' : 'extract';
  const label = locks ? 'Locked doors and trunks' : 'Extracts';
  const available = Array.isArray(locks ? map.locks : map.extracts);
  const rows = references.map((row,index) => {
    const selected = row.id === view.reference;
    const name = referenceName(row,view.layer,items);
    const category = locks ? lockKind(row) : (factionNames[row.faction] || 'Faction unreported');
    return `<details class="qm-reference${selected ? ' is-selected' : ''}" data-qm-reference-row="${index}"${selected ? ' open' : ''}>
      <summary><span><strong>${ctx.esc(name)}</strong><small>${[category,hasPoint(row) ? floorLabel(map,row) : 'No published position'].filter(Boolean).map(ctx.esc).join(' · ')}</small></span>${ctx.icon('chevron-down',14)}</summary>
      <div>${facts(ctx,model,view.layer,row)}${hasPoint(row) ? `<button class="qm-quest-link" type="button" data-qm-locate="${index}" aria-label="${ctx.esc('Show ' + name + ' on map')}">${ctx.icon('map-pin',14)} Show on map</button>` : ''}
      ${row.sourceUrl?.startsWith('https://') ? `<a class="qm-ref-source" href="${ctx.esc(row.sourceUrl)}" target="_blank" rel="noopener noreferrer">Conditions source ${ctx.icon('external-link',11)}</a>` : ''}</div>
    </details>`;
  }).join('');
  const unclassified = !locks && view.faction !== 'all' ? (map.extracts || []).filter(r => !factionNames[r.faction]).length : 0;
  const hiddenNote = unclassified ? `<p class="qm-off-floor">${unclassified} ${unclassified === 1 ? 'exit has' : 'exits have'} no published faction. <button class="qm-quest-link" type="button" data-qm-all-factions>View all factions</button></p>` : '';
  const empty = !available ? `${label} haven’t been published for this map.` : !locks && view.faction !== 'all'
    ? `No exits confirmed for ${factionNames[view.faction]} on this map.` : `No ${locks ? 'locks' : 'extracts'} listed on this map.`;
  return `<header><div>${ctx.icon(locks ? 'lock-keyhole' : 'arrow-up-right',17)}<h2>${label}</h2></div><span>${references.length} ${unit}${references.length === 1 ? '' : 's'}</span></header>
    ${!locks && references.length ? '<p class="qm-off-floor">Your in-raid extract list determines which exits you can use.</p>' : ''}
    ${hiddenNote}<div class="qm-reference-list">${rows || `<div class="qm-empty"><p>${ctx.esc(empty)}</p></div>`}</div>`;
}

export function referencePins(ctx, model, view, compatibleWithFloor) {
  const {references, items, map} = model;
  const positions = new Map();
  references.forEach((row,index) => {
    if (!hasPoint(row) || !compatibleWithFloor(map,row,view.floor)) return;
    const key = row.x.toFixed(2) + ',' + row.y.toFixed(2);
    if (!positions.has(key)) positions.set(key,[]);
    positions.get(key).push(index);
  });
  return [...positions.values()].map(indices => {
    const selectedIndex = indices.find(i => references[i].id === view.reference);
    // Repeated clicks cycle co-located exits and doors; each also has its own entry in the inspector.
    const index = indices[(indices.indexOf(selectedIndex) + 1) % indices.length];
    const row = references[index];
    const names = indices.map(i => referenceName(references[i],view.layer,items)).join(' / ');
    const title = (view.layer === 'locks' ? lockKind(row) : 'Extract') + ' · ' + names;
    return `<button type="button" class="qm-ref-pin qm-${view.layer}-pin${selectedIndex === undefined ? '' : ' is-selected'}" style="left:${row.x}%;top:${row.y}%" data-qm-ref-pin="${index}" aria-pressed="${selectedIndex !== undefined}" title="${ctx.esc(title)}" aria-label="${ctx.esc(title)}">${ctx.icon(view.layer === 'locks' ? 'lock-keyhole' : 'arrow-up-right',14)}${indices.length > 1 ? `<small>${indices.length}</small>` : ''}</button>`;
  }).join('');
}
