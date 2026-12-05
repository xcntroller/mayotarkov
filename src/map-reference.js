import { activeSeasonModifiers } from './season-modifiers.js';
import { referenceUrl } from './source-links.js';
import { extractIntel } from './map-intel.js';
import { objectiveKeyEvidence } from './quest-access.js';
export { keyComparison } from './key-comparison.js';

const itemIndexes = new WeakMap();
export function mapItems(items) {
  if (!items) return new Map();
  if (!itemIndexes.has(items)) itemIndexes.set(items, new Map(items.map(item => [item.id, item])));
  return itemIndexes.get(items);
}

function itemLink(ctx, items, id) {
  const name = ctx.esc(items.get(id)?.name || 'Unidentified item');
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
  const {groups,options:routes} = objectiveKeyEvidence(items,quest,objective,map.name);
  const lines = groups.map(need => {
    const quantity = Number.isInteger(need.count) && need.count > 0 ? `${need.count} × ` : '';
    const condition = [need.consumed === true && 'Consumed',need.condition].filter(Boolean).map(ctx.esc).join(' · ');
    return quantity + alternatives(ctx,items,need.itemIds) + (condition ? ` <small>${condition}</small>` : '');
  });
  const options = routes.map(({itemIds,note,sourceUrl}) =>
    alternatives(ctx,items,itemIds) + ' · ' + ctx.esc(note) + ` <a class="qm-ref-source" href="${ctx.esc(sourceUrl)}" target="_blank" rel="noopener noreferrer">Access source ${ctx.icon('external-link',11)}</a>`);
  return keyList(ctx,'Objective access keys',lines) + keyList(ctx,'Optional access',options);
}

export function questKeys(ctx, items, quest, map, objectives) {
  const ids = new Set((quest.neededKeys || []).filter(group => group.map === map.name).flatMap(group => group.itemIds || []));
  if (!ids.size) return '';
  // The quest-level list discards alternative-key logic. Restore alternatives only from this map's objective groups.
  const rows = [];
  for (const {objective} of objectives) {
    const evidence = objectiveKeyEvidence(items,quest,objective,map.name);
    if (evidence.correction?.remove && ids.delete(evidence.correction.remove) && evidence.correction.add) ids.add(evidence.correction.add);
    for (const {itemIds:group} of evidence.groups) {
      if (group.length > 1 && group.every(id => ids.has(id))) {
        rows.push(alternatives(ctx,items,group));
        for (const id of group) ids.delete(id);
      }
    }
  }
  for (const id of ids) rows.push(itemLink(ctx,items,id));
  return keyList(ctx,`Quest keys on ${map.name}`,rows);
}

export const operatorNames = {pmc:'PMC', scav:'Scav', shared:'PMC and Scav'};
export const extractName = row => row.name || 'Unnamed extract';
export function extractRows(map, faction) {
  return (map.extracts || []).filter(row => faction === 'all' || row.faction === faction || row.faction === 'shared')
    .sort((a,b) => extractName(a).localeCompare(extractName(b)) || a.id.localeCompare(b.id));
}

export const validPoint = row => [row.x,row.y].every(n => Number.isFinite(n) && n >= 0 && n <= 100);
export const mapAnchor = point => point.x.toFixed(2) + ',' + point.y.toFixed(2);

// Fan apart markers sharing a survey point and draw a leader back to the real coordinate.
export function markerOffset(point, slot, slots) {
  const inward = Math.atan2(point.y < 50 ? 1 : -1, point.x < 50 ? 1 : -1);
  const angle = inward + slot * 2 * Math.PI / slots;
  const radius = Math.max(1.85, slots * 0.3);
  return `;--qm-other-x:${(radius * Math.cos(angle)).toFixed(2)}rem;--qm-other-y:${(radius * Math.sin(angle)).toFixed(2)}rem;--qm-leader-angle:${Math.round(angle * 180 / Math.PI + 180)}deg`;
}

export function extractFacts(ctx, items, map, row, intel = extractIntel(map,row)) {
  const lines = intel.conditions.map(ctx.esc);
  if (row.switchRequired && !intel.conditions.some(text => /power|switch|activate|press the button/i.test(text))) {
    lines.push('A switch must be activated.');
  }
  if (row.keyIds?.length) lines.push('Access · ' + row.keyIds.map(id => itemLink(ctx,items,id)).join(', '));
  if (row.transfer?.itemId) {
    const amount = Number.isFinite(row.transfer.count) ? row.transfer.count.toLocaleString('en-US') + ' ' : '';
    lines.push((intel.transferKind === 'payment' ? 'Base payment · ' : 'Required item · ') + amount + itemLink(ctx,items,row.transfer.itemId) + (amount ? '' : ' (amount unreported)'));
  }
  if (!lines.length) lines.push('No special condition listed. Check availability in raid.');
  return `<ul class="qm-facts">${lines.map(text => `<li>${text}</li>`).join('')}</ul>`;
}

export function extractReminder(ctx,map) {
  const modifiers = activeSeasonModifiers(ctx);
  if (!modifiers) return 'Your in-raid extract list determines which exits you can use.';
  const lines = ['Tough Times limits extracts. Check your in-raid list.'];
  if (modifiers.has('friends-extract') && map.extracts?.some(exit => exit.faction === 'scav')) {
    lines.push('Friend’s Extract adds one Scav exit for your PMC. Select the one listed in your raid.');
  }
  return lines.join(' ');
}

export function extractList(ctx, model, view, floorLabel) {
  const {map, items, extracts} = model;
  const intelByExit = extracts.map(row => extractIntel(map,row));
  const sources = extracts.map((row,i) => [...new Set([row.sourceUrl,intelByExit[i].sourceUrl].map(referenceUrl).filter(Boolean))]);
  const uses = new Map();
  for (const urls of sources) for (const url of urls) uses.set(url,(uses.get(url) || 0) + 1);
  function guide(url, rowName) {
    const host = new URL(url).hostname;
    const label = rowName + (host === 'escapefromtarkov.fandom.com' ? ' · Wiki' : ' · ' + host);
    return `<a class="qm-ref-source" href="${ctx.esc(url)}" target="_blank" rel="noopener noreferrer">${ctx.esc(label)} ${ctx.icon('external-link',11)}</a>`;
  }
  const common = [...uses].filter(([,n]) => n > 1).map(([url]) => guide(url,map.name + ' extraction guide'));
  const rows = extracts.map((row,index) => {
    const selected = row.id === view.extractId;
    const name = extractName(row);
    const category = operatorNames[row.faction] || 'Operator unreported';
    const intel = intelByExit[index];
    return `<details class="qm-reference${selected ? ' is-selected' : ''}" data-qm-reference-row="${index}"${selected ? ' open' : ''}>
      <summary><span><strong>${ctx.esc(name)}</strong><small>${ctx.esc([category,...intel.labels].join(' · '))} · ${validPoint(row) ? ctx.esc(floorLabel(map,row)) : 'No published position'}</small></span>${ctx.icon('chevron-down',14)}</summary>
      <div>${extractFacts(ctx,items,map,row,intel)}${validPoint(row) ? `<button class="qm-quest-link" type="button" data-qm-locate="${index}" aria-label="${ctx.esc('Show ' + name + ' on map')}">${ctx.icon('map-pin',14)} Show on map</button>` : ''}
      ${sources[index].filter(url => uses.get(url) === 1).map(url => guide(url,name + ' guide')).join(' ')}</div>
    </details>`;
  }).join('');
  const unclassified = view.faction !== 'all' ? (map.extracts || []).filter(r => !operatorNames[r.faction]).length : 0;
  const hiddenNote = unclassified ? `<p class="qm-off-floor">${unclassified} ${unclassified === 1 ? 'exit has' : 'exits have'} no published operator. <button class="qm-quest-link" type="button" data-qm-all-factions>Show all operators</button></p>` : '';
  const empty = !Array.isArray(map.extracts) ? 'Extracts haven’t been published for this map.' : view.faction !== 'all'
    ? `No exits confirmed for ${operatorNames[view.faction]} on this map.` : 'No extracts listed on this map.';
  const open = view.extractsOpen ?? !model.visible.length;
  return `<details class="qm-extract-directory"${open ? ' open' : ''}><summary>${ctx.icon('arrow-up-right',17)}<strong>Extracts</strong><span>${extracts.length}</span>${ctx.icon('chevron-down',14)}</summary>
    ${extracts.length ? '<p class="qm-off-floor">' + ctx.esc(extractReminder(ctx,map)) + '</p>' : ''}
    ${hiddenNote}<div class="qm-reference-list">${rows || `<div class="qm-empty"><p>${ctx.esc(empty)}</p></div>`}</div>${common.length ? '<p class="qm-off-floor">' + common.join(' · ') + '</p>' : ''}</details>`;
}

export function extractPins(ctx, model, view) {
  const {extracts,extractMarkers,extractOffsets} = model;
  const counts = new Map();
  for (const row of extracts) counts.set(extractName(row),(counts.get(extractName(row)) || 0) + 1);
  function pinLabel(row) {
    const name = extractName(row);
    return counts.get(name) > 1 ? name + ' (' + (operatorNames[row.faction] || 'operator unreported') + ')' : name;
  }
  return [...extractMarkers].map(([anchor,indices]) => {
    const selectedIndex = indices.find(i => extracts[i].id === view.extractId);
    // Repeated clicks cycle co-located exits; each also has its own entry in the inspector.
    const index = indices[(indices.indexOf(selectedIndex) + 1) % indices.length];
    const row = extracts[index];
    const names = indices.map(i => pinLabel(extracts[i])).join(' / ');
    const offset = extractOffsets.get(anchor) || '';
    const intel = extractIntel(model.map,selectedIndex === undefined ? row : extracts[selectedIndex]);
    const singleUse = intel.traits.includes('single-use') && (selectedIndex !== undefined ||
      indices.every(i => extractIntel(model.map,extracts[i]).traits.includes('single-use')));
    const title = (singleUse ? '1× ' : '') + (indices.length > 1 ? indices.length + ' extracts' : 'Extract') + ' · ' + names;
    const glyph = {paid:'coins',coop:'circle-user',activation:'zap',conditional:'list-checks'}[intel.type] || 'arrow-up-right';
    return `<button type="button" class="qm-ref-pin qm-extracts-pin${offset ? ' is-coincident' : ''}${selectedIndex === undefined ? '' : ' is-selected'}" style="left:${row.x}%;top:${row.y}%${offset}" data-qm-ref-pin="${index}" data-qm-extract-members="${indices.join(' ')}" aria-pressed="${selectedIndex !== undefined}" aria-label="${ctx.esc(title)}" aria-description="${ctx.esc(intel.labels.join(' · '))}">${ctx.icon(glyph,14)}${singleUse ? '<span class="qm-once" aria-hidden="true">1×</span> ' : ''}${indices.length > 1 ? `<small>${indices.length}</small>` : ''}</button>`;
  }).join('');
}
