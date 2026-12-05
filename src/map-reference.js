import { referenceUrl } from './source-links.js';
import { extractIntel } from './map-intel.js';
import { mapKeyValues } from './key-value.js';
import { objectiveKeyEvidence } from './quest-access.js';
import { questLink } from './quest-workspace.js';
import { MODES } from './modes.js';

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

const buckets = {now:'Now', later:'Later', partial:'Needs another key', covered:'Already covered', optional:'Optional', uncertain:'Unconfirmed', unverified:'Quest reference'};
const rubles = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const stamp = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});

const money = amount => '₽' + rubles.format(amount);
const testDate = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});

function roomSummary(room) {
  if (!room) return '';
  if (room.covered) return 'Same room as your owned key';
  if (room.cheaper) return 'A cheaper key opens the same room';
  if (room.missing.length) return 'Another key required';
  if (room.test) return money(room.test.mean) + ' average loot · ' + room.test.openings + ' openings, ' + testDate.format(Date.parse(room.test.date));
  if (room.example?.bid) return 'Possible ' + (room.example.item.shortName || room.example.item.name) + ' · ' + money(room.example.bid.price) + ' to trader' + (room.example.bid.gates.length ? ' · ' + room.example.bid.gates[0] : '');
  return room.room.loot;
}

function roomDetail(ctx,room,items) {
  if (!room) return '<p>Room loot has not been documented here.</p>';
  const {room:evidence,example,test,other} = room;
  const lines = [ctx.esc(evidence.loot)];
  if (evidence.access === 'either') lines.push((room.covered ? 'Already accessible with ' : room.cheaper ? 'Lower cost per opening with ' : 'The same room also opens with ') + itemLink(ctx,items,other[0]) + '.');
  if (evidence.access === 'all') {
    lines.push('Both doors must be opened. ' + (room.missing.length ? 'Also bring ' : 'You already own ') + itemLink(ctx,items,other[0]) + '.');
    if (room.cost) lines.push('Both full keys together cost about ' + money(room.cost) + ' per visit at the observed asks.');
  }
  if (evidence.note) lines.push(ctx.esc(evidence.note));
  const result = test ? '<p><strong>' + money(test.mean) + ' average loot per opening</strong> across ' + test.openings
    + ' recorded ' + ctx.esc(MODES[test.mode]) + ' openings. RaidSignal, ' + testDate.format(Date.parse(test.date))
    + '. The sample uses prices from the test, before key and raid expenses.</p>' : '';
  const bid = example?.bid;
  const sale = example ? '<p>One possible find · ' + itemLink(ctx,items,example.item.id)
    + (bid ? ' · ' + money(bid.price) + ' to ' + ctx.esc(bid.vendor) + (bid.gates.length ? ' · ' + ctx.esc(bid.gates.join(' · ')) : '') : ' · trader payout unavailable') + '.</p>' : '';
  return '<div class="qm-room-intel"><strong>' + ctx.esc(evidence.name) + '</strong> <small>' + ctx.esc(evidence.map)
    + '</small><p>' + lines.join(' ') + '</p>' + result + sale + '</div>';
}

function keyRow(ctx,row,items,view) {
  const {item,owned,uses,quote,room} = row;
  const actions = owned ? 'Remove from owned keys' : 'Mark owned';
  const open = view.keyRow === item.id;
  const value = row.now || row.later ? row.now + ' now · ' + row.later + ' later' : uses.length ? 'Conditional quest access' : 'Loot only';
  const details = uses.map(use => {
    const {quest,objective} = use;
    const params = quest.kind === 'event' ? {event:quest.eventId,quest:quest.id} : {quest:quest.id};
    const tab = quest.kind === 'event' ? 'events' : quest.kind === 'story' ? 'storyline' : 'side';
    const href = questLink(tab,params);
    const alternative = use.alternatives.length ? ' · Alternative to ' + use.alternatives.map(id => items.get(id)?.name || 'another key').join(' or ') : '';
    return `<li><span class="qm-key-stage">${buckets[use.category]}</span><div><a href="${ctx.esc(href)}">${ctx.esc(quest.name)}</a>
      ${objective ? '<span>' + ctx.esc(objective.description) + '</span>' : ''}
      <small>${ctx.esc([...use.maps].join(' / ') + ' · ' + use.reason + alternative)}</small></div></li>`;
  }).join('');
  const sources = new Map(uses.map(use => [referenceUrl(use.source),'Access guide · ' + use.quest.name]));
  if (room) sources.set(room.room.source,'Room loot guide');
  if (room?.test) sources.set(room.test.url,'Recorded openings');
  const links = [...sources].filter(([url]) => url && new URL(url).hostname !== 'json.tarkov.dev')
    .map(([url,label]) => `<a class="qm-ref-source" href="${ctx.esc(url)}" target="_blank" rel="noopener noreferrer">${ctx.esc(label)}</a>`).join('');
  const date = Number.isFinite(quote?.at) ? stamp.format(quote.at) + ' UTC' : 'Scan time unavailable';
  const mode = ctx.mode || 'regular';
  const info = quote ? `${MODES[mode]} flea · ${quote.quality} · ${date}${quote.gates.length ? ' · '+quote.gates.join(' · ') : ''}` : 'Flea ask unavailable in ' + MODES[mode];
  const charge = item.maxKeyUses ? item.maxKeyUses + (item.maxKeyUses === 1 ? ' use' : ' uses') + ' on a full key.' : 'Maximum key uses unreported.';
  return `<div class="qm-key-row"><button type="button" class="qm-key-summary" data-qm-key-row="${ctx.esc(item.id)}" aria-expanded="${open}">
    <span><strong>${ctx.esc(item.name)}</strong>${room ? '<span class="qm-key-loot">'+ctx.esc(roomSummary(room))+'</span>' : ''}<small>${ctx.esc(value)}${owned ? ' · Owned' : ''}</small></span>
    <span class="qm-key-price"><b>${quote ? money(quote.price) : 'Price unavailable'}</b>${row.openingCost ? '<small>≈ '+money(row.openingCost)+'/use if full</small>' : ''}
      ${quote ? '<small>' + ctx.esc(quote.gates[0] || quote.quality) + '</small>' : ''}</span>${ctx.icon('chevron-down',13)}</button>
    ${open ? `<div class="qm-key-detail"><p>${ctx.esc(info)}. ${quote && row.now && !owned ? money(quote.price / row.now) + ' per current objective. ' : ''}${ctx.esc(charge)} ${quote ? 'Check the remaining uses on the listing.' : ''}</p>
      <div class="qm-key-actions"><button type="button" class="btn" data-qm-own="${ctx.esc(item.id)}" aria-pressed="${owned}"${ctx.readOnly || !ctx.update ? ' disabled' : ''}>${ctx.icon(owned ? 'check' : 'plus',13)} ${actions}</button>
      ${ctx.openItem ? '<button type="button" class="qm-item" data-qm-item="'+ctx.esc(item.id)+'">Item details</button>' : ''}</div>
      ${roomDetail(ctx,room,items)}${details ? '<ul>'+details+'</ul>' : ''}${links ? '<div class="qm-key-guides">'+links+'</div>' : ''}</div>` : ''}</div>`;
}

export function keyComparison(ctx,model,maps,view) {
  let content = '';
  if (view.keysOpen) {
    const order = view.keyOrder || 'loot';
    const values = mapKeyValues(ctx,maps,view.allKeyMaps ? null : model.map.name,model.items,Date.now(),order);
    const shown = values.slice(0,view.keyLimit);
    const expanded = values.find(row => row.item.id === view.keyRow);
    if (expanded && !shown.includes(expanded)) shown.push(expanded);
    content = `<div class="qm-key-content"><div class="qm-key-filters"><label>Compare keys for <select data-qm-key-scope><option value="map"${!view.allKeyMaps ? ' selected' : ''}>${ctx.esc(model.map.name)}</option><option value="all"${view.allKeyMaps ? ' selected' : ''}>All maps</option></select></label>
      <label>Rank by <select data-qm-key-order><option value="loot"${order === 'loot' ? ' selected' : ''}>Loot for the price</option><option value="quests"${order === 'quests' ? ' selected' : ''}>Quest access</option></select></label></div>
      <p>${order === 'loot' ? 'Compare loot against the flea cost of one opening with a full key. Among comparable purchases, rooms with same-mode raid samples rank first. Other rooms use the trader value of one possible find. Drop rates are unknown.' : 'Keys that open your active or available objectives rank first, followed by keys for later tasks.'}</p>
      ${shown.map(row => keyRow(ctx,row,model.items,view)).join('') || '<p>No room loot or quest keys documented for this character here.</p>'}
      ${shown.length < values.length ? '<button type="button" class="qm-quest-link" data-qm-more-keys>Show more keys ('+(values.length - shown.length)+' remaining)</button>' : ''}</div>`;
  }
  return `<details class="qm-key-comparison"${view.keysOpen ? ' open' : ''}><summary>${ctx.icon('key-round',17)}<strong>Which key is worth buying?</strong>${ctx.icon('chevron-down',14)}</summary>${content}</details>`;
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
    ${extracts.length ? '<p class="qm-off-floor">Your in-raid extract list determines which exits you can use.</p>' : ''}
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
    const title = 'Extract · ' + names;
    const offset = extractOffsets.get(anchor) || '';
    const intel = extractIntel(model.map,selectedIndex === undefined ? row : extracts[selectedIndex]);
    const singleUse = intel.traits.includes('single-use') && (selectedIndex !== undefined ||
      indices.every(i => extractIntel(model.map,extracts[i]).traits.includes('single-use')));
    const glyph = {paid:'coins',coop:'circle-user',activation:'zap',conditional:'list-checks'}[intel.type] || 'arrow-up-right';
    return `<button type="button" class="qm-ref-pin qm-extracts-pin${offset ? ' is-coincident' : ''}${selectedIndex === undefined ? '' : ' is-selected'}" style="left:${row.x}%;top:${row.y}%${offset}" data-qm-ref-pin="${index}" data-qm-extract-members="${indices.join(' ')}" aria-pressed="${selectedIndex !== undefined}" aria-label="${ctx.esc(title)}" aria-description="${ctx.esc(intel.labels.join(' · '))}">${ctx.icon(glyph,14)}${singleUse ? '<span class="qm-once" aria-hidden="true">1×</span>' : ''}${indices.length > 1 ? `<small>${indices.length}</small>` : ''}</button>`;
  }).join('');
}
