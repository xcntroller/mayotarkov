import { activeSeasonModifiers } from './season-modifiers.js';
import { hideoutShopping, shoppingBuildPatch, shoppingQuoteFor, upgradeKey } from './hideout-shopping.js';
import { renderHideoutShopping, bindHideoutShopping, shoppingLink } from './hideout-shopping-view.js';
import { materialStockFor } from './material-stock.js';
import { hideoutProgress } from './hideout-progress.js';
import { formatMoney, thumb } from './ui.js';

const buildStates = {
  eligible: { order:0, label:'Available to build', detail:'Listed prerequisites met', icon:'circle-check' },
  locked: { order:1, label:'Locked', detail:'Prerequisites missing', icon:'lock' },
  unverified: { order:2, label:'Needs confirmation', detail:'Requirements unconfirmed', icon:'circle-help' },
  built: { order:3, label:'Built', detail:'Built', icon:'check' },
};
const percentages = new Set(['ExperienceRate','SkillGroupLevelingBoost','EnergyRegeneration','DebuffEndDelay','RepairArmorBonus',
  'HealthRegeneration','HydrationRegeneration','RepairWeaponBonus','ScavCooldownTimer','QuestMoneyReward','InsuranceReturnTime','RagfairCommission','FuelConsumption']);
const counts = new Intl.NumberFormat('en-US', {maximumFractionDigits:2});
const percent = new Intl.NumberFormat('en-US', {style:'percent',maximumFractionDigits:2,signDisplay:'exceptZero'});
const roubles = '5449016a4bdc2d6f028b456f';
const stationViews = new WeakMap();
let defaultStation;
const stationSearches = new Map();

function searchKey(ctx) {
  return ctx.data.source?.season?.id || ctx.data.source?.mode || ctx.mode || 'regular';
}

function stationLink(id, level) {
  const params = new URLSearchParams({ station:id });
  if (level != null) params.set('level',String(level));
  return '#hideout?' + params;
}

function stationStatus(row) {
  return row.next?.status || (row.levels.length ? 'built' : 'unverified');
}

function stationLabel(status) {
  return status === 'built' ? 'Fully built' : buildStates[status].label;
}

function buildIndicator(ctx, status, label = buildStates[status].label) {
  return `<span class="ho-state ho-${status}">${ctx.icon(buildStates[status].icon,13)} ${label}</span>`;
}

function view(ctx) {
  const progress = ctx.hideoutProgress || hideoutProgress(ctx.data,ctx.state,ctx.traderProgress);
  const rows = [...progress.values()].sort((a,b) =>
    buildStates[stationStatus(a)].order - buildStates[stationStatus(b)].order || a.station.name.localeCompare(b.station.name));
  const id = ctx.hideoutParams?.get('station');
  const entry = ctx.hideoutEntry ?? ctx;
  // Keep the open station in view when recording a level changes its position.
  if (!id && rows.length && (defaultStation?.entry !== entry || !progress.has(defaultStation.id))) {
    defaultStation = { entry, id:rows[0].station.id };
  }
  const selected = progress.get(id || defaultStation?.id);
  const wanted = Number(ctx.hideoutParams?.get('level'));
  const tier = selected && (selected.levels.find(l => l.level === wanted) || selected.next || selected.levels.at(-1));
  return { rows, selected, tier, requested:id };
}

function stationImage(ctx, station) {
  return `<span class="ho-insignia" aria-hidden="true">${ctx.icon('wrench',22)}${station.image ? `<img alt="" src="${ctx.esc(station.image)}">` : ''}</span>`;
}

function hero(ctx, rows) {
  const built = rows.filter(r => r.level > 0).length;
  return `<header class="ho-hero"><div><h1>Hideout</h1>
    ${rows.length ? `<div class="ho-total"><span><strong>${built}</strong> / ${rows.length} stations built</span><progress max="${rows.length}" value="${built}" aria-label="Stations built"></progress></div>` : ''}
    <div class="ho-hero-links">${shoppingLink(ctx.state.hideoutPins?.length)}<a class="ho-ledger-link" href="#needed-items?source=hideout">${ctx.icon('list-checks',17)} Needed items ${ctx.icon('arrow-right',15)}</a></div></div></header>`;
}

function stationIndex(ctx, rows, selected) {
  const { esc } = ctx;
  const search = stationSearches.get(searchKey(ctx)) || '';
  const query = search.trim().toLowerCase();
  const matches = row => row.station.name.toLowerCase().includes(query);
  const capacity = row => row.editionStash ? ' · ' + row.editionStash.columns + '×' + row.editionStash.rows : '';
  return `<div class="ho-mobile-picker"><label>Station<select data-ho-choose>${!selected ? '<option value="">Select a station</option>' : ''}${rows.map(r => `<option value="${esc(r.station.id)}"${r === selected ? ' selected' : ''}>${esc(r.station.name)} · ${stationLabel(stationStatus(r))} · Lv. ${r.level}${capacity(r)}</option>`).join('')}</select></label></div>
    <nav class="ho-nav" aria-label="Hideout stations"><h2>Stations <span>${rows.length}</span></h2>
      <label class="ho-search">${ctx.icon('search',15)}<input type="search" aria-label="Search stations" placeholder="Find station…" value="${esc(search)}" data-ho-search></label>
      <div class="ho-stations">${rows.map(r => {
        const status = stationStatus(r);
        return `<a href="${esc(stationLink(r.station.id))}" data-ho-station="${esc(r.station.id)}"${r === selected ? ' aria-current="true"' : ''}${matches(r) ? '' : ' hidden'}>
          ${stationImage(ctx,r.station)}<strong>${esc(r.station.name)}</strong><small>${r.level ? 'Lv. ' + r.level : 'Unbuilt'}${capacity(r)}</small>
          ${buildIndicator(ctx,status,stationLabel(status))}</a>`;
      }).join('')}</div>
      <p class="ho-muted" data-ho-no-results role="status"${rows.some(matches) ? ' hidden' : ''}>No matching stations.</p></nav>`;
}

function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return 'Unlisted';
  if (!seconds) return 'Instant';
  const units = [[86400,'d'],[3600,'h'],[60,'m'],[1,'s']];
  let remaining = seconds;
  const parts = [];
  for (const [size, label] of units) {
    const n = Math.floor(remaining / size);
    if (n) parts.push(n + label);
    remaining %= size;
  }
  return parts.join(' ');
}

function offerFor(item, material, characterQuote) {
  if (material.foundInRaid !== false || !item) return null;
  if (item.id === roubles) return { price:1, vendor:'Cash' };
  if (characterQuote) {
    const quote = characterQuote(item);
    return quote.price ? quote : null;
  }
  const offers = (item.buyOffers || []).filter(o => Number.isFinite(o.price) && o.price > 0);
  return offers.reduce((lowest,o) => !lowest || o.price < lowest.price ? o : lowest,null)
    || (Number.isFinite(item.price) && item.price > 0 ? {price:item.price,vendor:'Flea market'} : null);
}

function materialQuantity(ctx, tier, material, pinned, line) {
  const count = material.count;
  if (!Number.isSafeInteger(count) || count < 1) return 'Unlisted';
  if (tier.status === 'built') return counts.format(count);
  const stock = materialStockFor(ctx.state,material.itemId);
  if (pinned && !line) return 'Unconfirmed';
  const qualified = line ? line.ordinaryUsed + line.firUsed : (material.foundInRaid === false ? stock.total : stock.fir);
  const detail = qualified >= count ? 'Covered' : material.foundInRaid == null && stock.total > stock.fir
    ? 'Check FiR requirement' : counts.format(count - qualified) + ' missing';
  return `<strong>${counts.format(qualified)} <span>/</span> ${counts.format(count)}</strong><small class="${qualified >= count ? 'ho-met' : 'ho-shortfall'}">${detail}</small>`;
}

function materials(ctx, tier, items, target) {
  const { esc } = ctx;
  const money = ctx.formatMoney || formatMoney;
  const allocations = [...(target?.lines || [])];
  const characterQuote = activeSeasonModifiers(ctx) ? shoppingQuoteFor(ctx) : null;
  const rows = tier.materials.map(m => {
    const item = items.get(m.itemId);
    const offer = offerFor(item,m,characterQuote);
    const total = offer && Number.isFinite(m.count) && m.count > 0 ? offer.price * m.count : null;
    const match = allocations.findIndex(l => l.stock.id === m.itemId && l.count === m.count && l.fir === (m.foundInRaid ?? null));
    const line = match === -1 ? null : allocations.splice(match,1)[0];
    return { m, item, offer, total, line };
  });
  const quoted = rows.filter(r => Number.isFinite(r.total));
  const cost = quoted.reduce((sum,r) => sum + r.total,0);
  const estimate = quoted.length ? `<span>${quoted.length < rows.length || tier.upgrade.incomplete ? 'Priced subtotal' : 'Estimated cost'} <b>${money(cost)}</b></span>` : '';
  const quantityLabel = tier.status === 'built' ? 'Required' : target ? 'Allocated / required' : 'On hand / required';
  return `<section class="ho-materials"><div class="ho-section-head"><h4>Materials</h4>${estimate}</div>
    ${rows.length ? `<table><thead><tr><th scope="col">Item</th><th scope="col">${quantityLabel}</th><th scope="col">Listed cost</th></tr></thead><tbody>${rows.map(({ m, item, offer, total, line }) => {
      const qualification = m.foundInRaid === true ? 'Found in raid' : m.foundInRaid !== false ? 'FiR unconfirmed' : '';
      const name = esc(item?.name || 'Unlisted item');
      const vendor = offer?.vendor || 'Offer';
      const source = offer?.level ? vendor + (vendor === 'Flea market' ? ' · PMC ' : ' · LL') + offer.level : vendor;
      return `<tr><td>${item ? `<button type="button" class="ho-item" data-ho-item="${esc(item.id)}">${thumb(item.image,'','ho-thumb')}<span>${name}${qualification ? '<small>' + qualification + '</small>' : ''}</span></button>` : `<span>${name}${qualification ? ' · ' + qualification : ''}</span>`}</td>
        <td class="ho-qty"><span class="ho-mobile-label" aria-hidden="true">${quantityLabel}</span>${materialQuantity(ctx,tier,m,target,line)}</td>
        <td><span class="ho-mobile-label" aria-hidden="true">Listed cost</span>${total != null ? `<b>${money(total)}</b><small>${esc(source)}${item.id !== roubles ? ' · ' + money(offer.price) + ' each' : ''}</small>` : m.foundInRaid === true ? 'Raid find' : 'Unpriced'}</td></tr>`;
    }).join('')}</tbody></table>` : '<p class="ho-muted">No materials listed.</p>'}
    </section>`;
}

function requirements(ctx, row, tier, stations) {
  const { esc } = ctx;
  const labels = {met:'Met',unmet:'Unmet',unknown:'Unconfirmed'};
  const met = tier.requirements.filter(req => req.state === 'met').length;
  return `<section class="ho-conditions"><div class="ho-section-head"><h4>Prerequisites</h4>${tier.requirements.length ? `<span><b>${met} / ${tier.requirements.length}</b> met</span>` : ''}</div>${tier.requirements.length ? `<ul>${tier.requirements.map(req => {
    const station = req.kind === 'station' && stations.find(r => r.station.id === req.targetId);
    const label = station && station.station.id !== row.station.id
      ? `<a href="${esc(stationLink(req.targetId,req.required))}">${esc(req.label)} ${ctx.icon('arrow-up-right',12)}</a>` : esc(req.label);
    return `<li><span>${label}${Number.isFinite(req.current) ? `<small>Current ${esc(req.current)}</small>` : ''}${req.source ? sourceLink(ctx,req.source,'Reference') : ''}</span><span class="ho-condition ho-${req.state}">${ctx.icon(req.state === 'met' ? 'check' : req.state === 'unmet' ? 'lock' : 'circle-help',13)}${labels[req.state] || 'Unconfirmed'}</span></li>`;
  }).join('')}</ul>` : '<p class="ho-muted">No prerequisites listed.</p>'}</section>`;
}

function effects(ctx, upgrade, items) {
  if (!upgrade.bonuses?.length) return '';
  return `<section class="ho-effects"><h4>Level ${upgrade.level} effects</h4><ul>${upgrade.bonuses.map(b => {
    let value = '';
    if (Number.isFinite(b.value) && !b.type?.startsWith('Unlock')) {
      value = percentages.has(b.type) ? percent.format(b.value) : counts.format(b.value) + (b.type === 'StashSize' ? ' cells' : '');
    }
    const names = (b.slotItems || []).map(id => items.get(id)?.name).filter(Boolean);
    const timing = b.production === true && b.passive === false ? '<small>While operating</small>' : '';
    return `<li><span>${ctx.esc(b.name || b.type)}${b.skill ? ' · ' + ctx.esc(b.skill) : ''}${timing}${names.length ? '<small>' + ctx.esc(names.join(', ')) + '</small>' : ''}</span>${value ? '<b>' + ctx.esc(value) + '</b>' : ''}</li>`;
  }).join('')}</ul></section>`;
}

function upgradeRequirements(ctx,row,tier,stations,items,target) {
  const conditions = requirements(ctx,row,tier,stations);
  const benefits = effects(ctx,tier.upgrade,items);
  const blocked = tier.status === 'locked' || tier.status === 'unverified';
  const after = (blocked ? '' : conditions) + benefits;
  return `<div class="ho-upgrade-grid">${blocked ? conditions : ''}${materials(ctx,tier,items,target)}${after ? `<div>${after}</div>` : ''}</div>`;
}

function sourceLink(ctx, href, label) {
  try {
    const url = new URL(href);
    if (url.protocol === 'https:') return `<a class="ho-source" href="${ctx.esc(url.href)}" target="_blank" rel="noopener noreferrer">${ctx.esc(label)} ${ctx.icon('external-link',13)}</a>`;
  } catch { /* Older catalogues may have no source. */ }
  return '';
}

function dossier(ctx, row, tier, stations) {
  const { esc } = ctx;
  const { station } = row;
  const manual = row.manualLevel != null;
  const options = [...new Set([0,...row.levels.map(l => l.level)])];
  const items = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const params = new URLSearchParams({source:'hideout',station:station.id});
  if (tier && tier === row.next) params.set('scope','next');
  const pin = tier && upgradeKey(station.id,tier.level);
  const pinned = pin && ctx.state.hideoutPins?.includes(pin);
  const target = pinned ? hideoutShopping(ctx).targets.find(t => t.key === pin) : null;
  const readyStock = target?.readyNow;
  const appearance = tier?.wallTiming?.appearanceMinutes;
  return `<article class="ho-dossier"><header class="ho-station-head"><div class="ho-title">${stationImage(ctx,station)}
    <div><h2 tabindex="-1">${esc(station.name)}</h2><p>${row.level ? (row.editionStash ? 'Construction level ' : 'Built level ') + row.level + ' of ' + row.maxLevel : 'Unbuilt'}${row.level === row.maxLevel && row.maxLevel ? ' · Maximum ' + (row.editionStash ? 'buildable level' : 'level') : ''}</p></div></div>
    <label class="ho-record">Recorded level<select data-ho-level="${esc(station.id)}" aria-label="Recorded level for ${esc(station.name)}"${ctx.readOnly ? ' disabled' : ''}>
      <option value=""${!manual ? ' selected' : ''}>Auto · Lv. ${row.automaticLevel}</option>${options.map(n => `<option value="${n}"${manual && n === row.manualLevel ? ' selected' : ''}>${n ? 'Level ' + n : 'Unbuilt'}</option>`).join('')}</select></label>
    </header>${row.evidenceLabel && (!row.editionStash || manual) ? `<p class="ho-evidence">${esc(row.evidenceLabel)} ${!manual && row.source ? sourceLink(ctx,row.source,'Starting level source') : ''}</p>` : ''}
    ${row.editionStash ? `<p class="ho-evidence">Unheard starting stash · ${row.editionStash.columns} × ${row.editionStash.rows} slots (edition level ${row.editionStash.level}) ${sourceLink(ctx,row.editionStash.source,'Edition capacity')}</p>` : ''}
    ${tier ? `<nav class="ho-tiers" aria-label="Upgrade levels">${row.levels.map(l => `<a href="${esc(stationLink(station.id,l.level))}"${l.level === tier.level ? ' aria-current="true"' : ''}>Level ${l.level} ${buildIndicator(ctx,l.status)}</a>`).join('')}</nav>
      <div class="ho-upgrade-head"><div><h3>Level ${tier.level}</h3>${buildIndicator(ctx,tier.status,buildStates[tier.status].detail)}</div>
      <span class="ho-time">${ctx.icon('timer',17)} ${appearance ? `Appears after <b>~${appearance} min</b>` : `Build time <b>${duration(tier.upgrade.constructionTime)}</b>`}</span></div>
      ${tier.upgrade.description ? '<p class="ho-description">' + esc(tier.upgrade.description) + '</p>' : ''}
      ${appearance ? '<p class="ho-timing-note">The wall appears about ' + appearance + ' minutes after both rooms reach level 1.</p>' : tier.wallTiming?.canStartImmediately && tier.status !== 'built' ? '<p class="ho-timing-note">Construction can start as soon as the previous wall stage and listed requirements are met.</p>' : ''}
      <div class="ho-tier-actions">
      ${tier.status !== 'built' || pinned ? `<button class="btn" type="button" data-ho-pin="${esc(pin)}" aria-pressed="${Boolean(pinned)}"${ctx.readOnly ? ' disabled' : ''}>${ctx.icon('pin',15)} ${pinned ? 'Pinned to shopping list' : 'Pin to shopping list'}</button>` : ''}
      ${row.next?.level === tier.level && tier.status === 'eligible' && (!pinned || readyStock) ? `<button type="button" class="btn primary ho-mark" data-ho-build="${esc(station.id)}" data-ho-tier="${tier.level}"${ctx.readOnly ? ' disabled' : ''}>${ctx.icon('check',15)} ${appearance ? 'Record wall appearance' : readyStock ? 'Record built &amp; use stock' : `Mark level ${tier.level} built`}</button>` : ''}
      </div>
      ${tier.status !== 'built' && activeSeasonModifiers(ctx)?.has('refs-builders') ? '<p class="ho-timing-note">Ref’s Builders offers a construction option using GP coins and Lega Medals. Check the in-game cost for this upgrade.</p>' : ''}
      ${upgradeRequirements(ctx,row,tier,stations,items,target)}`
      : '<p class="ho-muted">No upgrade levels are listed for this station.</p>'}
    <footer><a class="ho-source" data-ho-needed href="#needed-items?${esc(params.toString())}">${ctx.icon('list-checks',15)} Open station materials in Needed items ${ctx.icon('arrow-right',13)}</a></footer></article>`;
}

export function renderHideout(ctx) {
  if (ctx.hideoutParams?.get('view') === 'shopping') return renderHideoutShopping(ctx);
  const { rows, selected, tier, requested } = view(ctx);
  return `<section class="hideout-page">${hero(ctx,rows)}${rows.length ? `<div class="ho-workspace">${stationIndex(ctx,rows,selected)}
    ${selected ? dossier(ctx,selected,tier,rows) : `<p class="ho-missing" role="status">This station is unavailable for the selected mode. <a href="#hideout">Browse stations</a></p>`}</div>`
    : `<p class="ho-missing" role="status">${requested ? 'This station is unavailable. ' : ''}Hideout data is unavailable for this mode.</p>`}</section>`;
}

export function bindHideout(ctx, container) {
  if (ctx.hideoutParams?.get('view') === 'shopping') return bindHideoutShopping(ctx,container);
  const root = container.querySelector('.hideout-page');
  if (!root) return;
  const { selected, requested } = view(ctx);
  const entry = ctx.hideoutEntry ?? ctx.hideoutParams?.toString();
  const doc = root.ownerDocument;
  const list = root.querySelector('.ho-stations');
  const mode = searchKey(ctx);
  let position = stationViews.get(container);
  if (!position || position.mode !== mode) {
    position = {mode,top:0};
    stationViews.set(container,position);
  }
  if (list) {
    list.scrollTop = position.top;
    list.addEventListener('scroll',() => { position.top = list.scrollTop; });
  }
  const route = '#hideout?' + ctx.hideoutParams;
  if (requested && position.entry !== entry) {
    const source = position.pending?.route === route && position.pending.control;
    const active = root.querySelector('[data-ho-station][aria-current]');
    const focus = source === 'station' ? active : source === 'picker' ? root.querySelector('[data-ho-choose]')
      : source === 'tier' ? root.querySelector('.ho-tiers [aria-current]') : root.querySelector('.ho-station-head h2');
    focus?.focus({preventScroll:true});
    // A deep link or history change can select an off-screen station. Reveal it
    // inside its own index without scrolling the surrounding page.
    if (!source && active && !active.hidden && list?.clientHeight) {
      const row = active.getBoundingClientRect(), box = list.getBoundingClientRect();
      list.scrollTop += row.top < box.top ? row.top - box.top : Math.max(0,row.bottom - box.bottom);
      position.top = list.scrollTop;
    }
  }
  position.entry = entry;
  position.pending = null;
  function remember(route,control) {
    position.top = list?.scrollTop || 0;
    position.pending = {route,control};
  }
  root.addEventListener('click',event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a');
    if (link?.matches('[data-ho-station],.ho-tiers a')) remember(link.hash,link.hasAttribute('data-ho-station') ? 'station' : 'tier');
  });
  root.querySelector('[data-ho-search]')?.addEventListener('input',event => {
    const text = event.target.value;
    if (text) stationSearches.set(searchKey(ctx),text);
    else stationSearches.delete(searchKey(ctx));
    const query = text.trim().toLowerCase();
    const links = [...root.querySelectorAll('[data-ho-station]')];
    for (const link of links) link.hidden = !link.querySelector('strong').textContent.toLowerCase().includes(query);
    root.querySelector('[data-ho-no-results]').hidden = links.some(link => !link.hidden);
  });
  const chooser = root.querySelector('[data-ho-choose]');
  if (chooser) chooser.value = selected?.station.id || '';
  chooser?.addEventListener('change',event => {
    if (!event.target.value) return;
    const route = stationLink(event.target.value);
    remember(route,'picker');
    doc.defaultView.location.hash = route;
  });
  if (!selected) return;
  const { station } = selected;
  function record(value) {
    if (ctx.readOnly) return;
    if (value !== '' && ![0,...selected.levels.map(l => l.level)].includes(Number(value))) return;
    const hideoutLevels = { ...ctx.state.hideoutLevels };
    if (value === '') delete hideoutLevels[station.id];
    else hideoutLevels[station.id] = Number(value);
    ctx.update({hideoutLevels});
    container.querySelector('[data-ho-level]')?.focus({preventScroll:true});
  }
  const levelSelect = root.querySelector('[data-ho-level]');
  levelSelect.value = selected.manualLevel == null ? '' : String(selected.manualLevel);
  levelSelect.addEventListener('change',event => record(event.target.value));
  root.addEventListener('click',event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.hoPin && !ctx.readOnly) {
      const pin = button.dataset.hoPin, current = ctx.state.hideoutPins || [];
      ctx.update({hideoutPins:current.includes(pin) ? current.filter(key => key !== pin) : [...current,pin]});
      container.querySelector('[data-ho-pin]')?.focus({preventScroll:true});
    } else if (button.dataset.hoItem) ctx.openItem?.(button.dataset.hoItem);
    else if (button.dataset.hoBuild === station.id && selected.next?.status === 'eligible' && Number(button.dataset.hoTier) === selected.next.level) {
      const pin = upgradeKey(station.id,selected.next.level);
      if (ctx.state.hideoutPins?.includes(pin)) {
        if (ctx.recordShoppingBuild) ctx.recordShoppingBuild(pin);
        else {
          const patch = shoppingBuildPatch(ctx,pin);
          if (patch) ctx.update(patch);
        }
      } else record(button.dataset.hoTier);
    }
  });
}
