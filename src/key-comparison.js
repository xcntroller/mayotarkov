import { activeSeasonModifiers } from './season-modifiers.js';
import { lootJournal } from './key-loot-journal-ui.js';
import { personalLootOrder } from './key-loot-journal.js';
import { filterKeyPurchases, mapKeyValues } from './key-value.js';
import { MODES } from './modes.js';
import { questLink } from './quest-workspace.js';
import { referenceUrl } from './source-links.js';

const stages = {now:'Now',later:'Later',partial:'Needs another key',covered:'Already covered',optional:'Optional',uncertain:'Unconfirmed',unverified:'Quest reference'};
const currency = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const money = n => Number.isFinite(n) ? (n < 0 ? '−₽' : '₽') + currency.format(Math.abs(n)) : '—';
const amountLabel=n=>n.toLocaleString('en-US')+(n===1?' opening':' openings');
const day = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'});
const stamp = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});

function itemLink(ctx,item) {
  return item && ctx.openItem ? `<button type="button" class="qm-item" data-qm-item="${ctx.esc(item.id)}">${ctx.esc(item.name)}</button>` : ctx.esc(item?.name || 'Unidentified item');
}

function questDetails(ctx,row,items) {
  if (!row.uses.length) return '';
  const lines=row.uses.map(use => {
    const {quest,objective} = use;
    const params = quest.kind === 'event' ? {event:quest.eventId,quest:quest.id} : {quest:quest.id};
    const tab = quest.kind === 'event' ? 'events' : quest.kind === 'story' ? 'storyline' : 'side';
    const extra = use.alternatives.length ? ' · Alternative to '+use.alternatives.map(id=>items.get(id)?.name || 'another key').join(' or ') : '';
    return `<li><span class="qm-key-stage">${stages[use.category]}</span><div><a href="${ctx.esc(questLink(tab,params))}">${ctx.esc(quest.name)}</a>
      ${objective ? '<span>'+ctx.esc(objective.description)+'</span>' : ''}<small>${ctx.esc([...use.maps].join(' / ')+' · '+use.reason+extra)}</small></div></li>`;
  }).join('');
  return '<section class="qm-key-objectives"><h4>Quest access</h4><ul>'+lines+'</ul></section>';
}

function roomDetail(ctx,info,items) {
  if (!info) return '';
  const {room,examples,test} = info;
  const lines = [ctx.esc(room.loot)];
  if (room.access === 'either') {
    const alternative = info.coveredBy || info.cheaper;
    if (alternative) lines.push((info.coveredBy ? 'Already accessible with ' : 'Lower cost per opening with ') + itemLink(ctx,items.get(alternative))+'.');
    else lines.push('The same suite also opens with '+info.other.map(id=>itemLink(ctx,items.get(id))).join(' or ')+'.');
    const extraAccess=room.extraAccess?.[info.components[0].id];
    if (extraAccess) lines.push(ctx.esc(extraAccess));
  }
  if (room.access === 'all') lines.push('Both doors must be opened. '+(info.missing.length ? 'Also bring ' : 'You already own ') + itemLink(ctx,items.get(info.other[0])) + '.');
  if (room.requires?.length) lines.push('Outer lock: '+room.requires.map(id=>itemLink(ctx,items.get(id))).join(' and ')+'.');
  if (test?.costCaveat) lines.push(ctx.esc(test.costCaveat));
  if (room.note) lines.push(ctx.esc(room.note));
  const drops = examples.map(e=>`<li>${itemLink(ctx,e.item)}${e.bid ? '<small>'+money(e.bid.price)+' · '+ctx.esc(e.bid.vendor)+(e.bid.gates.length ? ' · '+ctx.esc(e.bid.gates[0]) : '')+'</small>' : ''}</li>`).join('');
  return `<section class="qm-room-intel"><h4>${ctx.esc(room.name)}</h4><p>${lines.join(' ')}</p>
    ${drops ? '<h5>Possible finds</h5><ul class="qm-key-finds">'+drops+'</ul>' : ''}
    ${test ? `<p><strong>${money(test.mean)} average loot per ${test.costCaveat ? 'tested run' : 'opening'}</strong> across ${test.openings} ${ctx.esc(MODES[test.mode])} ${test.costCaveat ? 'runs' : 'openings'}, ${day.format(Date.parse(test.date))}. Loot was valued at the time of the test. ${info.beforeFinale ? 'This sample predates the Kord finale’s trader discounts.' : ''}</p>`
      : '<p>No published opening sample for this mode.</p>'}
    </section>`;
}

function sourceLinks(ctx,row) {
  const sources = new Map();
  function add(url,label) {
    const href = referenceUrl(url);
    if (href && new URL(href).hostname !== 'json.tarkov.dev' && !sources.has(href)) sources.set(href,label);
  }
  if (row.room) {
    add(row.room.room.source,'Room loot guide');
    add(row.room.entry?.source,'Map entry requirements');
    if (row.room.test) add(row.room.test.url,'Recorded openings');
    for (const find of row.room.examples) add(find.source,find.item.name+' guide');
  }
  if (row.reference) add(row.reference.source,'Documented key use');
  for (const location of row.locations) add(location.source,'Room contents · '+location.name);
  for (const use of row.uses) add(use.source,'Access guide · '+use.quest.name);
  return sources.size ? `<details class="qm-key-sources"><summary>Evidence (${sources.size})</summary><div>${[...sources].map(([href,name])=>
    `<a class="qm-ref-source" href="${ctx.esc(href)}" target="_blank" rel="noopener noreferrer">${ctx.esc(name)}</a>`).join('')}</div></details>` : '';
}

function costDetail(ctx,row,items) {
  const {room,quote,item} = row;
  const mode = MODES[ctx.mode || 'regular'];
  const at = Number.isFinite(quote?.at) ? stamp.format(quote.at)+' UTC' : 'Scan date unavailable';
  const lines = [quote ? `${mode} flea · ${quote.quality} · ${at}. Lowest observed ask ${money(quote.price)}.` : `No eligible flea ask for this key in ${mode}.`];
  if (item.maxKeyUses) lines.push(`A full key has ${item.maxKeyUses} ${item.maxKeyUses === 1 ? 'use' : 'uses'}. Check remaining uses on the listing.`);
  if (room && activeSeasonModifiers(ctx)?.has('safecracker')) lines.push('Safecracker halves the expected durability cost per opening. Entry items consumed on admission still cost their full price.');
  if (row.gates.length) lines.push(row.gates.join(' · ')+'.');
  if (row.archived) lines.push('Archived market. Prices are historical.');
  if (row.now && quote && !row.owned) lines.push(money(quote.price / row.now)+' per current objective.');
  const components = room?.components || [];
  const parts = components.length > 1 ? '<ul class="qm-key-components">'+components.map(c => {
    const name = c.item?.name || c.name;
    const label = c.kind === 'admission' ? 'consumed per entry' : c.kind === 'entryDoor' ? 'per transit door opening' : 'per room key use';
    const unit = c.dated && Number.isFinite(c.unit) ? money(c.unit) : 'Cost unknown';
    const mark = c.entry && ctx.update && !ctx.readOnly && c.item ? '<button type="button" class="qm-item" data-qm-own="'+ctx.esc(c.id)+
      '" aria-pressed="'+c.owned+'" aria-label="'+ctx.esc((c.owned ? 'Remove owned mark for ' : 'Mark owned: ')+name)+'">'+(c.owned ? 'Remove owned mark' : 'Mark owned')+'</button>' : '';
    return '<li>'+(c.item ? itemLink(ctx,c.item) : ctx.esc(name || 'Unidentified item'))+'<small>'+unit+' · '+label+(c.owned ? ' · Owned' : '')+'</small>'+mark+'</li>';
  }).join('')+'</ul>' : '';
  const entry = room?.entry;
  const unknownEntry = entry && (!entry.verified || components.some(c => c.entry && (!c.dated || !Number.isFinite(c.unit))));
  return `<section class="qm-key-cost"><h4>Opening costs</h4><p>${ctx.esc(lines.join(' '))}</p>${parts}
    ${entry ? '<p>'+ctx.esc(entry.description)+(entry.parts.length ? ' Entry costs are shared when visiting multiple rooms in the same raid.' : '')+'</p>' : ''}
    ${unknownEntry ? '<p>Full route cost and net loot are unknown. '+(entry.verified ? 'A required entry item has no dated price per use. Owning it covers the purchase for this raid, but each use still has a cost.' : 'The entry requirements for this route are incomplete.')+'</p>' : ''}
    ${Number.isFinite(room?.afterCost) ? '<p class="qm-key-math">'+money(room.test.mean)+' gross − '+money(room.cost)+' in access costs = <strong>'+money(room.afterCost)+'</strong> per opening in this comparison.</p>' : ''}</section>`;
}

function locationDetail(ctx,row) {
  const {reference,locations}=row;
  const lines=locations.map(l=>{
    const groups=new Map();
    for (const lock of l.locks) {
      const label=[lock.type,lock.floors.join(' / '),lock.needsPower ? 'power required' : ''].filter(Boolean).join(' · ');
      groups.set(label,(groups.get(label) || 0)+1);
    }
    const parts=[...groups].map(([label,count])=>(count>1 ? count+' × ' : '')+label);
    if (l.entry) parts.push(l.entryNote || 'Listed map entry item');
    if (l.extracts.length) parts.push('Extraction: '+l.extracts.join(', '));
    if (reference?.map===l.name) parts.push(reference.note);
    if (l.contents && row.room?.room.map!==l.name) parts.push('Possible contents: '+l.contents);
    return '<li><strong>'+ctx.esc(l.name)+'</strong> · '+ctx.esc(parts.join(' · '))+'</li>';
  });
  if (reference && !locations.some(l=>l.name===reference.map)) lines.push('<li>'+ctx.esc([reference.map,reference.note].filter(Boolean).join(' · '))+'</li>');
  if (!lines.length && !row.uses.length) lines.push('<li>No lock, entry or extract verified for this item in the selected mode.</li>');
  return lines.length ? '<section class="qm-room-intel"><h4>Where it works</h4><ul>'+lines.join('')+'</ul></section>' : '';
}

function keyRow(ctx,row,items,view,maps,currentMap) {
  const {room,item,owned,quote} = row, listId=row.listId || item.id, open = view.keyRow === listId;
  const location = [...new Set([room?.room.map,...row.locations.map(l=>l.name),row.reference?.map,...row.uses.flatMap(u=>[...u.maps]),...row.journals.filter(j=>j.reported).map(j=>j.map+' (player-reported)')].filter(Boolean))].join(' / ');
  const otherDoors=room?.room.extraAccess?.[item.id] ? ' · also opens other doors' : '';
  const status=room?.covered ? 'Same room as your owned key · '+items.get(room.coveredBy).name+otherDoors :
    room?.cheaper ? 'A cheaper key opens the same room · '+items.get(room.cheaper).name+otherDoors :
    room?.missing.length ? 'Additional key required' : owned ? 'Owned' : row.gates[0] || '';
  const objectiveCount = row.now || row.later ? row.now+' now · '+row.later+' later' : row.uses.length ? 'Conditional access' : 'No outstanding objectives';
  const proof = room?.test ? room.test.openings+(room.test.costCaveat ? ' runs, ' : ' openings, ')+day.format(Date.parse(room.test.date))+(room.beforeFinale ? ' · Before finale' : '') : room?.entryOnly ? 'Surveyed lock only' : room ? 'Room guide only' : 'No measured yield';
  const role=row.reference?.kind || (row.locations.some(l=>l.entry) ? 'Map entry' : row.locations.some(l=>l.locks.length) ? 'Surveyed lock' : row.locations.some(l=>l.extracts.length) ? 'Extract access' : row.uses.length ? 'Quest reference' : 'No verified lock');
  const charge = row.personal?.reported ? null : room ? room.cost : row.openingCost;
  const chargeLabel = room?.entry ? 'Route cost unknown' : 'Cost per use unknown';
  const after = Number.isFinite(room?.afterCost) ? money(room.afterCost) : '—';
  const personal=row.personal || row.journals.find(j=>j.history);
  const own=personal?.history;
  const ownLabel=own ? money(own.mean)+' gross · '+amountLabel(own.openings) : '';
  return `<div class="qm-key-row"><button type="button" class="qm-key-summary" data-qm-key-row="${ctx.esc(listId)}" aria-expanded="${open}">
    <span class="qm-key-identity">${item.image ? '<img alt="" width="42" height="42" loading="lazy" src="'+ctx.esc(item.image)+'">' : ctx.icon('key-round',24)}
      <span><strong>${ctx.esc(item.name)}</strong><small>${ctx.esc([location,room?.authored ? room.room.loot : row.locations.find(l=>l.contents)?.contents || role].filter(Boolean).join(' · '))}</small>${status ? '<em>'+ctx.esc(status)+'</em>' : ''}</span></span>
    <span class="qm-key-stat"><small class="qm-key-mobile-label">Purchase cost</small><b>${money(row.buyIn)}</b><small>${Number.isFinite(charge) ? '≈ '+money(charge)+(row.personal && !room ? '/key use if full' : '/opening if full') : chargeLabel}</small><small>${ctx.esc(quote?.quality || 'Ask unavailable')}</small></span>
    <span class="qm-key-stat"><small class="qm-key-mobile-label">Room loot per opening</small>
      ${row.personal ? `<b>${money(own.mean)} gross</b><small>Your journal · ${amountLabel(own.openings)}</small><small>${Number.isFinite(personal.net)?money(personal.net)+' after access costs':'Access cost unknown'}</small><small>${ctx.esc(personal.name)}</small>` :
      `<b>${room?.test ? money(room.test.mean)+(room.test.costCaveat ? ' gross/run' : ' gross') : own ? 'No published value' : 'Unmeasured'}</b>${Number.isFinite(room?.afterCost) ? '<small>'+after+(room?.entry ? ' after route cost' : ' after key cost')+'</small>' : ''}<small>${room?.test?'Published · ':''}${ctx.esc(proof)}</small>${own ? '<small class="qm-personal-stat">Yours · '+ownLabel+' · '+ctx.esc(personal.map)+'</small>' : ''}`}</span>
    <span class="qm-key-quests-cell">${ctx.esc(objectiveCount)}</span>${ctx.icon('chevron-down',14)}</button>
    ${open ? `<div class="qm-key-detail"><div class="qm-key-actions">
      <button type="button" class="btn" data-qm-own="${ctx.esc(item.id)}" aria-pressed="${owned}"${ctx.readOnly || !ctx.update ? ' disabled' : ''}>${ctx.icon(owned ? 'check' : 'plus',14)} ${owned ? 'Remove from owned keys' : 'Mark owned'}</button>
      ${ctx.openItem ? '<button type="button" class="qm-item" data-qm-item="'+ctx.esc(item.id)+'">Item details</button>' : ''}</div>
      <div class="qm-key-dossier">${roomDetail(ctx,room,items)}${locationDetail(ctx,row)}${costDetail(ctx,row,items)}</div>${lootJournal(ctx,row,maps,currentMap)}${questDetails(ctx,row,items)}${sourceLinks(ctx,row)}</div>` : ''}</div>`;
}

export function keyComparison(ctx,model,maps,view) {
  let content = '';
  if (view.keysOpen) {
    const order = view.keyOrder || 'loot', budget = view.keyBudget, query = view.keySearch || '';
    const values = mapKeyValues(ctx,maps,view.allKeyMaps ? null : model.map,model.items,Date.now(),order);
    const filtered = filterKeyPurchases(values,budget,query);
    const shown=filtered.slice(0,view.keyLimit);
    const expanded=filtered.find(row=>(row.listId || row.item.id)===view.keyRow);
    if (expanded && !shown.includes(expanded)) shown.push(expanded);
    const options = options => options.map(([value,label,selected])=>`<option value="${value}"${selected ? ' selected' : ''}>${ctx.esc(label)}</option>`).join('');
    const hasFilters = Number.isSafeInteger(budget) || query;
    const withLoot=filtered.filter(r=>r.room && !r.room.entryOnly || r.locations.some(l=>l.contents)).length;
    const withTests=filtered.filter(r=>r.room?.test).length;
    const showArmory=!personalLootOrder(order) && !Number.isSafeInteger(budget) && (view.allKeyMaps ? maps.some(m=>m.slug==='terminal') : model.map.slug==='terminal')
      && query.toLowerCase().trim().split(/\s+/).every(word=>'terminal armory armoury key the ticket'.includes(word));
    const armory=showArmory ? '<aside class="qm-room-intel qm-raid-key"><h4>Terminal · Armory key</h4><p>Find this key inside the raid to recover your confiscated equipment during The Ticket. It has no flea price or repeatable loot estimate.</p><a class="qm-ref-source" href="https://escapefromtarkov.fandom.com/wiki/The_Ticket" target="_blank" rel="noopener noreferrer">The Ticket guide</a></aside>' : '';
    content = `<div class="qm-key-content"><div class="qm-key-filters">
      <label>Map<select data-qm-key-scope>${options([['map',model.map.name,!view.allKeyMaps],['all','All maps & catalog keys',view.allKeyMaps]])}</select></label>
      <label>Rank by<select data-qm-key-order>${options([['loot','Published loot after costs',order==='loot'],['gross','Published gross loot',order==='gross'],['personal','My gross loot',order==='personal'],['personal-net','My loot after costs',order==='personal-net'],['name','Key name',order==='name'],['price','Lowest buy-in',order==='price'],['quests','Quest access',order==='quests']])}</select></label>
      <form data-qm-key-search-form><label>Max buy-in (₽)<input type="number" inputmode="numeric" name="budget" min="0" max="9007199254740991" step="1" placeholder="Any budget" value="${budget ?? ''}"></label>
      <label>Find a key or loot<input type="search" name="q" placeholder="e.g. LEDX" value="${ctx.esc(query)}"></label>
      <button type="submit" class="btn" data-qm-key-apply>Apply</button>${hasFilters ? '<button type="button" class="qm-item" data-qm-key-clear>Clear</button>' : ''}</form></div>
      <div class="qm-key-results"><span>${filtered.length.toLocaleString('en-US')} ${personalLootOrder(order) ? (filtered.length===1 ? 'room' : 'rooms') : (filtered.length===1 ? 'key' : 'keys')} · ${ctx.esc(MODES[ctx.mode || 'regular'])} · ${withLoot} with room intel · ${personalLootOrder(order) ? filtered.reduce((n,r)=>n+BigInt(r.personal.history.openings),0n).toLocaleString('en-US')+' personal openings' : withTests+' with published samples'}</span>
      <details class="qm-key-method"><summary>How values work</summary><p>Buy-in covers missing route items at observed flea asks. Net loot deducts one use of each required full key and each consumed admission item from the measured average. An owned item reduces buy-in but still contributes to the cost per visit. Gear, sale fees and extraction losses are excluded. Room guides describe possible contents across modes. Published averages use dated opening tests in the selected mode. Your rankings use total logged loot divided by total openings, including empty runs. Each linked suite appears once in your rankings. The all-maps catalog also lists keys with no verified lock.</p></details></div>
      ${shown.length ? '<div aria-hidden="true" class="qm-key-columns"><span>Key / room loot</span><span>Purchase cost</span><span>Room loot / opening</span><span>Objectives</span></div>'+shown.map(row=>keyRow(ctx,row,model.items,view,maps,model.map)).join('') :
        '<p class="qm-key-empty">'+(hasFilters ? 'No matching keys within these filters. A budget needs a dated price for each missing route item.' : personalLootOrder(order) ? (ctx.readOnly ? 'No openings recorded here for this archived character.' : 'No personal openings recorded here. Choose a published ranking or Key name, expand a key and record its loot.') : 'No surveyed locks, access items or documented quest keys for this map.')+'</p>'}
      ${armory}
      ${shown.length < filtered.length ? '<button type="button" class="qm-quest-link" data-qm-more-keys>Show more keys ('+(filtered.length-shown.length)+' remaining)</button>' : ''}</div>`;
  }
  return `<details class="qm-key-comparison"${view.keysOpen ? ' open' : ''}><summary>${ctx.icon('key-round',19)}<strong>Which key is worth buying?</strong>${ctx.icon('chevron-down',16)}</summary>${content}</details>`;
}
