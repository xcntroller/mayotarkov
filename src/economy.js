import { renderCraftChain } from './craft-chain-view.js';
import { renderPurchaseComparison } from './purchase-comparison-view.js';
import { dailyListingRanges, loadPriceHistory } from './market-history.js';
import { setItemWatched, setWatchTarget, watchTargetObservation } from './flea-targets.js';
import { cashShopReward } from './shop-rewards.js';
import { KORD_FINALE_START, KORD_FINALE_END, KORD_SEASON_ID } from './modes.js';
import { craftAccess } from './craft-access.js';
import { offerQuestRule, purchasePaths, retiredUnlockNotice } from './market-data.js';
import { bindKeepSell, renderKeepSell } from './keep-sell-view.js';
import { activeSeasonModifiers } from './season-modifiers.js';
import { characterBuyPrice, peaceMarketNote, seasonCraftQuotes, seasonalTraderOffer } from './season-market.js';

const PAGE_SIZE = 24;
const defaults = {
  market: { query: '', category: '', sort: 'name', watched: false, metOnly: false, page: 0 },
  items: { query: '', category: '', sort: 'name', watched: false, page: 0 },
  crafts: { query: '', station: '', access: 'character', maxLevel: '', maxCost: '', minRoi: '', sort: 'profitPerHour', profitable: true, limitsOpen:false, page: 0 },
  cultist: { query: '', target: 400000 },
};
const filters = Object.fromEntries(Object.entries(defaults).map(([route,values]) => [route,{...values}]));
const offeringUndo = new Map();
const offeringKey = ctx => ctx.characterKey || ctx.mode || 'regular';
const resetFilters = '<button class="btn" type="button" data-ec-reset>Reset filters</button>';

// Community-documented one-time recipes and full-condition inputs for threshold offerings.
// https://tarkov.aquapado.com/guide/en/hideout/cultist-circle/
const FIXED_RECIPES = [
  ['relaxation-room-key', 'bottle-of-fierce-hatchling-moonshine'],
  ['bear-operative-figurine', 'grizzly-medical-kit'],
  ['therapist-figurine', 'salewa-first-aid-kit'],
  ['soap', 'awl'],
  ['bottle-of-water-06l', 'fleece-fabric'],
  ['augmentin-antibiotic-pills', 'xtg-12-antidote-injector'],
];
const OFFERINGS = ['boreas-engine-room-keycard', 'xtg-12-antidote-injector', 'object-11sr-keycard', 'bulbex-cable-cutter', 'injector-case', 'sas-drive', 'slim-diary', 'run-poster', 'raid-poster'];
const WIKI = 'https://escapefromtarkov.fandom.com/wiki/Hideout#Cultist_Circle';
const RECIPES_URL = 'https://tarkov.aquapado.com/guide/en/hideout/cultist-circle/';
const positive = value => Number.isFinite(value) && value > 0;
const missing = value => !Number.isFinite(value);
const compared = (a, b, direction = -1) => missing(a) ? Number(!missing(b)) : missing(b) ? -1 : (a - b) * direction;
const money = (ctx, value) => missing(value) ? '—' : ctx.formatMoney(value);
const signedMoney = (ctx, value) => (value > 0 ? '+' : '') + money(ctx, value);
const signClass = value => value > 0 ? 'ec-up' : value < 0 ? 'ec-down' : '';
const fleaAllowed = item => !item.types?.includes('noFlea');
const listingFormat = new Intl.NumberFormat('en-US');
const listingCount = item => Number.isSafeInteger(item.lastOfferCount) && item.lastOfferCount >= 0 ? item.lastOfferCount : null;
const listingLabel = item => listingCount(item) === null ? '—' : listingFormat.format(item.lastOfferCount);
const fleaPrice = item => fleaAllowed(item) && positive(item.price) ? item.price : null;

function image(ctx, item, extra = '') {
  return `<span class="ec-image ${extra}" aria-hidden="true">${ctx.icon('package',20)}${item?.image ? `<img loading="lazy" src="${ctx.esc(item.image)}" alt="">` : ''}</span>`;
}
function change(value) {
  if (missing(value)) return '—';
  return `<span class="${signClass(value)}">${value > 0 ? '+' : ''}${Number(value.toFixed(2))}%</span>`;
}
function option(ctx, value, label, selected) {
  return `<option value="${ctx.esc(String(value))}" ${String(value) === String(selected) ? 'selected' : ''}>${ctx.esc(label)}</option>`;
}
function select(ctx, key, title, values, selected) {
  return `<label class="ec-select"><span class="ec-sr">${ctx.esc(title)}</span><select data-ec-filter="${key}">${values.map(([value, label]) => option(ctx, value, label, selected)).join('')}</select><span aria-hidden="true">⌄</span></label>`;
}
function search(ctx, placeholder) {
  const query = filters[ctx.route].query;
  return `<label class="ec-search">${ctx.icon('search', 17)}<input data-ec-query type="search" value="${ctx.esc(query)}" placeholder="${placeholder}" aria-label="${placeholder}"></label>`;
}
function empty(title, detail, action = '') {
  return `<div class="ec-empty"><strong>${title}</strong><p>${detail}</p>${action}</div>`;
}
function questUnlock(ctx, id) {
  if (!id) return '';
  const retired = retiredUnlockNotice(id,ctx.data.source?.mode,ctx.data.source?.season?.id);
  if (retired) return retired;
  const name = ctx.data.quests?.find(quest => quest.id === id || quest.providerId === id)?.name;
  return name ? `Requires ${ctx.esc(name)}` : 'Quest unlock required';
}
function presetParts(ctx, item) {
  if (!item.preset?.parts?.length) return '';
  const byId = new Map(ctx.data.items.map(record => [record.id, record]));
  const rows = item.preset.parts.map(({itemId, count}) => {
    const part = byId.get(itemId);
    if (!part) return '';
    return `<li><button type="button" class="ec-text-btn" data-ec-item="${ctx.esc(itemId)}">${ctx.esc(part.name)}</button><span>×${ctx.esc(count)}</span></li>`;
  }).join('');
  return `<section class="ec-preset-parts"><h3>In-game preset components</h3><ul>${rows}</ul></section>`;
}
function pageHeader(title) {
  return `<header class="page-heading ec-heading"><h1>${title}</h1></header>`;
}
function watchButton(ctx, item) {
  const active = (ctx.state.watchlist || []).includes(item.id);
  const title = active && ctx.state.watchTargets?.[item.id] ? 'Remove from watchlist · Buy target kept' : active ? 'Remove from watchlist' : 'Add to watchlist';
  return `<button type="button" class="ec-watch ${active ? 'is-on' : ''}"${ctx.readOnly ? ' disabled' : ''} data-econ-watch="${ctx.esc(item.id)}" aria-label="Watch ${ctx.esc(item.name)}" title="${title}" aria-pressed="${active}">${ctx.icon('star', 17)}</button>`;
}
const scanStamp = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});

function targetScanTime(time,now) {
  if (time == null) return '';
  const minutes = Math.floor((now-time)/60000);
  const age = minutes < 1 ? 'just now' : minutes < 60 ? minutes + 'm ago' : minutes < 1440 ? Math.floor(minutes/60) + 'h ago' : Math.floor(minutes/1440) + 'd ago';
  return ` · <time datetime="${new Date(time).toISOString()}" title="${scanStamp.format(time)}">scanned ${age}</time>`;
}

function buyTarget(ctx,item,now,surface) {
  const target = ctx.state.watchTargets?.[item.id];
  if (ctx.readOnly && !target) return '';
  const key = ctx.esc(item.id);
  const label = target ? 'Buy below ' + money(ctx,target) : 'Set buy target';
  let reading = '';
  if (target) {
    const {met,status,time} = watchTargetObservation(item,ctx,now);
    const comparison = met == null ? '' : met ? 'Met at scan · ' : 'Above target · ';
    reading = `<small class="ec-target-reading">${ctx.esc(comparison + status)}${targetScanTime(time,now)}</small>`;
  }
  if (ctx.readOnly) return `<div class="ec-target"><strong>${label}</strong>${reading}</div>`;
  return `<div class="ec-target"><details><summary id="${surface}-target-${key}">${label}<span class="ec-sr"> for ${ctx.esc(item.name)}</span></summary>
    <form data-ec-target-form="${key}">
      <label>Maximum ₽ per item<input name="price" type="number" step="1" min="1" max="${Number.MAX_SAFE_INTEGER}" inputmode="numeric" required value="${target || ''}" aria-label="Maximum price in roubles for ${ctx.esc(item.name)}"></label>
      <button class="btn" type="submit">Save</button>${target ? '<button class="ec-text-btn" type="button" data-ec-clear-target="'+key+'">Clear</button>' : ''}
    </form></details>${reading}</div>`;
}
function itemButton(ctx, item) {
  return `<button type="button" class="ec-item" data-ec-item="${ctx.esc(item.id)}">${image(ctx, item)}<span><strong>${ctx.esc(item.name)}</strong><small>${ctx.esc(item.category || 'Item')}</small></span></button>`;
}
function pagination(ctx, count, label) {
  const f = filters[ctx.route];
  const pages = Math.ceil(count / PAGE_SIZE);
  if (!pages) return '';
  const start = f.page * PAGE_SIZE + 1;
  return `
    <div class="ec-pages"><span>${start}–${Math.min(start + PAGE_SIZE - 1, count)} of ${count.toLocaleString('en-US')} ${label}</span>${pages > 1 ? `
      <div><button type="button" data-ec-page="-1" aria-label="Previous page" ${f.page === 0 ? 'disabled' : ''}>${ctx.icon('chevron-left', 15)} Previous</button>
        <button type="button" data-ec-page="1" aria-label="Next page" ${f.page === pages - 1 ? 'disabled' : ''}>Next ${ctx.icon('chevron-right', 15)}</button>
      </div>` : ''}</div>`;
}
function pageSlice(ctx, records) {
  const f = filters[ctx.route];
  f.page = Math.min(f.page, Math.max(Math.ceil(records.length / PAGE_SIZE) - 1, 0));
  return records.slice(f.page * PAGE_SIZE, (f.page + 1) * PAGE_SIZE);
}
function listedInCatalog(ctx,item) {
  // A listing restriction can change after the player sets a target.
  return ctx.route !== 'market' || fleaAllowed(item) || (filters.market.watched && Boolean(ctx.state.watchTargets?.[item.id]));
}

function catalogResults(ctx) {
  const f = filters[ctx.route];
  const market = ctx.route === 'market';
  const query = f.query.trim().toLowerCase();
  const watch = new Set(ctx.state.watchlist);
  const now = Date.now();
  const matchingTarget = market && f.watched && f.metOnly;
  const items = ctx.data.items.filter(item => (!f.watched || watch.has(item.id)) && (!f.category || item.category === f.category) && (!query || `${item.name} ${item.shortName}`.toLowerCase().includes(query)) && listedInCatalog(ctx,item)
    && (!matchingTarget || watchTargetObservation(item,ctx,now).met === true));
  items.sort((a, b) => {
    if (f.sort === 'priceHigh') return compared(fleaPrice(a), fleaPrice(b));
    if (f.sort === 'priceLow') return compared(fleaPrice(a), fleaPrice(b), 1);
    if (f.sort === 'listingsHigh' || f.sort === 'listingsLow') {
      return compared(listingCount(a), listingCount(b), f.sort === 'listingsLow' ? 1 : -1) || a.name.localeCompare(b.name);
    }
    if (f.sort === 'change') return compared(a.change, b.change);
    return a.name.localeCompare(b.name);
  });
  const paged = pageSlice(ctx, items);
  if (!paged.length && f.watched && !watch.size) return empty('Your watchlist is empty', 'Add items you want to follow.', resetFilters.replace('Reset filters','Browse items'));
  if (!paged.length && matchingTarget) return empty('No matching buy targets', 'Turn off Met at last scan to see the rest of your watchlist.',resetFilters);
  if (!paged.length) return empty('No matching items', 'Try a different search or category.',f.query || f.category || f.watched ? resetFilters : '');
  if (!market) {
    return `
      <div class="ec-item-grid">${paged.map(item => `
        <article class="ec-item-card"><button data-ec-item="${ctx.esc(item.id)}" class="ec-card-body" type="button">${image(ctx, item, 'ec-card-img')}<span class="ec-kicker">${ctx.esc(item.category)}</span><strong>${ctx.esc(item.name)}</strong><small>${fleaPrice(item) ? `${money(ctx, item.price)} on flea` : fleaAllowed(item) ? 'No flea quote' : 'Flea restricted'}</small></button>${watchButton(ctx, item)}
        </article>`).join('')}</div>${pagination(ctx, items.length, 'items')}`;
  }
  return `
    <div class="ec-table-wrap">
      <table class="ec-table ec-market-table" aria-label="Flea market prices">
        <thead>
          <tr><th>Item</th><th>Latest flea low</th><th>24h average</th><th>48h change</th><th>Listings seen</th><th><span class="ec-sr">Watch</span></th>
          </tr></thead>
        <tbody>${paged.map(item => `
          <tr><td>${itemButton(ctx, item)}${f.watched ? buyTarget(ctx,item,now,'watch') : ''}</td><td class="mono" data-label="Latest flea low">${money(ctx, fleaPrice(item))}</td><td class="mono" data-label="24h average">${money(ctx, positive(item.averagePrice) ? item.averagePrice : null)}</td>
            <td class="mono" data-label="48h change">${change(item.change)}</td><td class="mono" data-label="Listings seen">${listingLabel(item)}</td><td>${watchButton(ctx, item)}</td></tr>`).join('')}</tbody></table>
    </div>${pagination(ctx, items.length, 'items')}`;
}
function catalog(ctx) {
  const f = filters[ctx.route];
  const market = ctx.route === 'market';
  const categories = [...new Set(ctx.data.items.filter(i => listedInCatalog(ctx,i)).map(i => i.category).filter(Boolean))].sort();
  const notice = market && peaceMarketNote(activeSeasonModifiers(ctx),ctx.data.fleaMarket);
  return `${pageHeader(market ? 'Flea market' : 'Item database')}${notice ? '<p class="ec-note">'+ctx.esc(notice)+'</p>' : ''}
    <div class="ec-index">
      <div class="ec-toolbar"><div class="ec-query-line">${search(ctx, 'Search items…')}
        <button type="button" class="ec-chip ${f.watched ? 'is-on' : ''}" data-ec-toggle="watched" aria-pressed="${f.watched}">${ctx.icon('star', 15)}Watchlist</button></div>
        ${market && f.watched ? `<button type="button" class="ec-chip ${f.metOnly ? 'is-on' : ''}" data-ec-toggle="metOnly" aria-pressed="${f.metOnly}">Met at last scan</button>` : ''}
        ${select(ctx, 'category', 'Category', [['', 'All categories'], ...categories.map(c => [c,c])], f.category)}${select(ctx, 'sort', 'Sort items', [['name', 'Name A–Z'], ['priceHigh', 'Highest price'], ['priceLow', 'Lowest price'], ['change', 'Largest gain'], ...(market ? [['listingsHigh','Most listings'],['listingsLow','Fewest listings']] : [])], f.sort)}
      </div>
      ${market ? '<p class="ec-note">Listing counts come from each item’s last scan. The feed does not report completed sales or time to sell.</p>' : ''}
      <div data-ec-results>${catalogResults(ctx)}</div></div>`;
}
export function renderItem(ctx, id) {
  const item = ctx.data.items.find(i => i.id === id);
  if (!item) return empty('Item unavailable', 'This item is missing from the current data.');
  const purchaseRequirement = offer => {
    if (offer.unlockUnverified) return 'Quest requirement unverified';
    const paths = purchasePaths(offer).filter(path => !retiredUnlockNotice(path.taskUnlock,ctx.mode || ctx.data.source?.mode,ctx.data.source?.season?.id));
    return paths.map(path => {
      const name = ctx.data.quests?.find(q => q.id === path.taskUnlock)?.name;
      return name ? ctx.esc((offerQuestRule(path).action || 'Verify') + ' ' + name) : 'Quest unlock unverified';
    }).join(' or ') || questUnlock(ctx,offer.taskUnlock);
  };
  const feedTime = Date.parse(ctx.data.source?.updatedAt);
  const finaleQuote = ctx.data.source?.mode === 'seasonal' && ctx.data.source.season?.id === KORD_SEASON_ID &&
    feedTime >= KORD_FINALE_START && feedTime < KORD_FINALE_END;
  const modifiers = activeSeasonModifiers(ctx);
  const offers = (list, title, buying = false) => {
    const rows = (list || []).filter(o => !/flea/i.test(o.vendor) && positive(o.price));
    return `
      <section class="ec-offers"><h3>${title}</h3>${rows.length ? rows.map(offer => {
        const o = buying ? seasonalTraderOffer(modifiers,offer) : offer;
        const reward = buying && cashShopReward(item.id,o,ctx.mode || ctx.data.source?.mode);
        let account = '';
        if (reward) {
          const status = ctx.shopRewards?.has(reward.id) ? 'Recorded as unlocked' : 'Permanent account unlock unconfirmed';
          account = `<small class="ec-unlock"><a href="${ctx.esc(reward.source)}" target="_blank" rel="noopener noreferrer">${ctx.esc(reward.label)}</a> · ${status}${finaleQuote ? ' · Temporarily open in this finale quote' : ''}</small>`;
        }
        return `<div><span>${ctx.esc(o.vendor)}${o.level ? ` <small>LL${ctx.esc(String(o.level))}</small>` : ''}${o.taskUnlock || o.unlockUnverified ? `<small class="ec-unlock">${purchaseRequirement(o)}</small>` : ''}${account}${o.adjustment ? '<small class="ec-unlock">'+ctx.esc(o.adjustment)+'</small>' : ''}</span><b class="mono">${money(ctx,o.price)}</b></div>`;
      }).join('') : '<p>No trader quotes available.</p>'}</section>`;
  };
  const url = `https://tarkov.dev/item/${encodeURIComponent(item.slug)}`;
  const lastScan = Date.parse(item.updatedAt);
  const quoteTime = Number.isFinite(lastScan) ? new Date(lastScan).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}) : null;
  return `
    <div class="ec-detail">
      <header>${image(ctx, item, 'ec-detail-img')}
        <div>
          <div class="ec-kicker">${ctx.esc(item.category || 'Item')}</div><h2>${ctx.esc(item.name)}</h2></div>${watchButton(ctx, item)}
      </header><p class="ec-description">${ctx.esc(item.description || '')}</p>
      ${ctx.state.watchTargets?.[id] || ctx.state.watchlist?.includes(id) && fleaAllowed(item) ? buyTarget(ctx,item,Date.now(),'sheet') : ''}
      ${renderKeepSell(ctx,id)}
      ${renderPurchaseComparison(ctx,item)}
      <dl class="ec-metrics">${[['Flea price', fleaAllowed(item) ? money(ctx, fleaPrice(item)) : 'Restricted'], ['24h average', money(ctx, fleaAllowed(item) && positive(item.averagePrice) ? item.averagePrice : null)], ['48h change', fleaAllowed(item) ? change(item.change) : '—'], ['Base value', money(ctx, item.basePrice)], ['Dimensions', `${item.width ?? '—'} × ${item.height ?? '—'}`], ['Weight', missing(item.weight) ? '—' : `${item.weight} kg`]].map(([k,v]) => `
        <div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      ${item.fleaEligible === true ? `<details class="ec-listing-history" data-ec-history="${ctx.esc(item.id)}"><summary>Flea listings · ${listingCount(item) === null ? 'Count unavailable' : listingLabel(item) + ' at last scan'}</summary>
        <div data-ec-history-results aria-live="polite">Loading listing history…</div></details>` : ''}
      <div class="ec-offer-grid">${offers(item.buyOffers, 'Buy from traders', true)}${offers(item.sellOffers, 'Sell to traders')}
      </div>${item.buyOffers?.some(offer=>offer.traderId && offer.taskUnlock) ? `<a class="ec-source" href="#quests/unlock?item=${encodeURIComponent(item.id)}">Plan trader purchase</a>` : ''}${presetParts(ctx, item)}${quoteTime ? `<p class="ec-note">Last flea scan · ${ctx.esc(quoteTime)}</p>` : ''}<a class="ec-source" href="${url}" target="_blank" rel="noopener noreferrer">View item on tarkov.dev</a>
    </div>`;
}
function listingHistoryMarkup(points, scan) {
  const ranges = dailyListingRanges(points,scan);
  if (!ranges.length) return 'No listing counts for the seven days ending at this scan.';
  const date = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
  const rows = ranges.map(({day,low,high}) => {
    const count = low === high ? listingFormat.format(low) : listingFormat.format(low) + '–' + listingFormat.format(high);
    return `<div><dt>${date.format(day)}</dt><dd>${count}</dd></div>`;
  });
  return '<dl class="ec-listing-days">'+rows.join('')+'</dl><span>Open listings observed per UTC day. Days without a count are omitted.</span>';
}

function duration(seconds) {
  if (!positive(seconds)) return '—';
  const mins = Math.ceil(seconds / 60);
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
function craftReturn(craft) {
  return positive(craft.cost) && Number.isFinite(craft.profit) ? 100 * craft.profit / craft.cost : null;
}

const craftSorts = [
  ['profitPerHour', 'Highest profit / hour'], ['profit', 'Highest total profit'], ['roi', 'Highest profit %'],
  ['cost', 'Lowest craft cost'], ['revenue', 'Highest sale proceeds'], ['duration', 'Shortest duration'],
];

function craftRows(crafts, access, f) {
  const query = f.query.trim().toLowerCase();
  const rows = crafts.filter(c => {
    if (f.access === 'character' && access.get(c.id).length) return false;
    if (f.station && c.station !== f.station) return false;
    if (f.maxLevel && (!Number.isFinite(c.level) || c.level > Number(f.maxLevel))) return false;
    if (f.profitable && !(c.profit > 0)) return false;
    if (f.maxCost !== '' && (missing(c.cost) || c.cost > Number(f.maxCost))) return false;
    const roi = craftReturn(c);
    if (f.minRoi !== '' && (missing(roi) || roi < Number(f.minRoi))) return false;
    return !query || c.name.toLowerCase().includes(query) || c.inputs.some(i => i.name.toLowerCase().includes(query));
  });
  const sortValue = c => f.sort === 'roi' ? craftReturn(c) : f.sort === 'duration' && !positive(c.duration) ? null : c[f.sort];
  const direction = f.sort === 'duration' || f.sort === 'cost' ? 1 : -1;
  return rows.sort((a, b) => compared(sortValue(a), sortValue(b), direction) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function craftDetail(ctx, c, gates) {
  const ingredients = c.inputs.map(i => `<div class="ec-ingredient"><span><button type="button" data-ec-item="${ctx.esc(i.itemId)}">${ctx.esc(i.name)}</button>
    <small>×${ctx.esc(i.count)} · ${i.tool ? 'Reusable tool' : `${money(ctx, i.price)} each`}</small></span>
    <strong class="mono">${i.tool ? 'Excluded' : money(ctx, positive(i.price) ? i.price * i.count : null)}</strong></div>`).join('');
  return `<div class="ec-craft-details">
    <section><h3>Ingredients</h3>${ingredients || '<p class="ec-note">No market ingredients listed.</p>'}
      ${missing(c.cost) ? '<p class="ec-note">A required input is unpriced or quest-only. Total cost and profit are unavailable.</p>' : ''}</section>
    <section><h3>Craft estimate</h3><div class="ec-ingredient"><span>Ingredient cost</span><strong class="mono">${money(ctx, c.cost)}</strong></div>
      <div class="ec-ingredient"><span>Sale proceeds${c.saleVendor ? ` · ${ctx.esc(c.saleVendor)}` : ''}</span><strong class="mono">${money(ctx, c.revenue)}</strong></div>
      <p class="ec-note">${ctx.esc(c.station)} · Level ${ctx.esc(c.level ?? '—')}</p><p class="ec-note">${gates.length ? gates.map(ctx.esc).join('<br>') : 'Your character has unlocked this recipe.'}</p>
      <p class="ec-note">Ingredient cost uses the lowest quoted purchase offer. Sale proceeds use the better trader payout or flea sale after the base fee. Trader unlocks may apply. Fuel, reusable tools and skill or Intelligence Center bonuses are excluded.</p>
      <button class="ec-source" type="button" data-ec-item="${ctx.esc(c.itemId)}">View output item</button></section>
    <details class="ec-chain" data-craft-chain="${ctx.esc(c.id)}"><summary>Craft intermediate ingredients</summary><div data-craft-chain-result></div></details></div>`;
}

const craftPercent = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
function craftResults(ctx) {
  const access = craftAccess(ctx);
  const rows = craftRows(seasonCraftQuotes(ctx.data,activeSeasonModifiers(ctx)), access, filters.crafts);
  if (!rows.length) {
    const f = filters.crafts;
    const reset = f.query || f.station || f.maxLevel || f.maxCost !== '' || f.minRoi !== '' || !f.profitable || f.access !== defaults.crafts.access ? resetFilters : '';
    return f.access === 'character'
      ? empty('No matching crafts in your hideout', 'Record your station levels and quest progress, adjust your filters, or browse all recipes.',
        '<button class="btn" type="button" data-ec-all-crafts>Browse all recipes</button>' + reset)
      : empty('No matching crafts', 'Try a different search, adjust your limits or include unprofitable crafts.',reset);
  }
  const paged = pageSlice(ctx, rows);
  return `<div class="ec-table-wrap"><table class="ec-table ec-craft-table" aria-label="Craft profitability">
    <thead><tr>${['Craft', 'Craft cost', 'Sale proceeds', 'Est. profit', 'Profit %', 'Profit / hour'].map(s => `<th scope="col">${s}</th>`).join('')}</tr></thead>
    <tbody>${paged.map(c => {
      const roi = craftReturn(c);
      const id = `craft-detail-${ctx.esc(c.id)}`;
      return `<tr class="ec-craft-row"><th scope="row"><button type="button" class="ec-craft-trigger" aria-expanded="false" aria-controls="${id}" data-craft-detail>
        ${image(ctx, c)}<span class="ec-craft-title"><strong>${ctx.esc(c.name)}${c.count > 1 ? ` ×${ctx.esc(c.count)}` : ''}</strong>
        <small>${ctx.esc(c.station)} · Lv. ${ctx.esc(c.level ?? '—')} · ${duration(c.duration)}</small>${access.get(c.id).length ? '<small>Access required</small>' : ''}</span><span class="ec-craft-caret" aria-hidden="true"></span></button></th>
        <td class="mono" data-label="Craft cost">${money(ctx, c.cost)}</td><td class="mono" data-label="Sale proceeds">${money(ctx, c.revenue)}</td>
        <td class="mono ${signClass(c.profit)}" data-label="Est. profit">${signedMoney(ctx, c.profit)}</td>
        <td class="mono ${signClass(roi)}" data-label="Profit %">${c.cost === 0 ? 'N/A' : missing(roi) ? '—' : `${craftPercent.format(roi)}%`}</td>
        <td class="mono ${signClass(c.profitPerHour)}" data-label="Profit / hour">${signedMoney(ctx, c.profitPerHour)}</td></tr>
        <tr id="${id}" class="ec-craft-detail-row" hidden><td colspan="6">${craftDetail(ctx, c, access.get(c.id))}</td></tr>`;
    }).join('')}</tbody></table></div>${pagination(ctx, rows.length, 'crafts')}`;
}

function craftLimitCount(f) { return [f.maxLevel,f.maxCost,f.minRoi].filter(Boolean).length; }

let craftCharacter;
function crafts(ctx) {
  const f = filters.crafts;
  const key = ctx.characterKey || ctx.data.source?.mode;
  if (key !== craftCharacter) { craftCharacter = key; f.access = 'character'; f.page = 0; }
  const stations = [...new Set(ctx.data.crafts.map(c => c.station).filter(Boolean))].sort();
  const levels = [...new Set(ctx.data.crafts.map(c => c.level).filter(positive))].sort((a,b) => a - b);
  const limits = craftLimitCount(f);
  return `${pageHeader('Hideout crafts')}<div class="ec-index">
    <div class="ec-toolbar ec-craft-toolbar">${search(ctx, 'Search crafts or ingredients…')}
      ${select(ctx, 'access', 'Craft access', [['character','My hideout'],['all','All recipes']], f.access)}
      ${select(ctx, 'station', 'Station', [['', 'All stations'], ...stations.map(s => [s,s])], f.station)}
      ${select(ctx, 'sort', 'Sort crafts', craftSorts, f.sort)}
      <button type="button" class="ec-chip ${f.profitable ? 'is-on' : ''}" aria-pressed="${f.profitable}" data-ec-toggle="profitable">Profitable only</button>
    </div><details class="journal-disclosure ec-limits" data-craft-limits${f.limitsOpen ? ' open' : ''}><summary>Level, cost &amp; profit limits <span data-craft-limit-count>${limits ? '(' + limits + ')' : ''}</span></summary>
    <div class="filter-fields">
      ${select(ctx, 'maxLevel', 'Maximum station level', [['', 'All station levels'], ...levels.map(l => [l, `Up to level ${l}`])], f.maxLevel)}
      <label class="ec-craft-limit"><span>Max cost (₽)</span><input type="number" min="0" step="1" inputmode="numeric" placeholder="Any" data-craft-limit="maxCost" aria-describedby="ec-cost-error" value="${ctx.esc(f.maxCost)}"></label>
      <label class="ec-craft-limit"><span>Min profit (%)</span><input type="number" step="any" placeholder="Any" data-craft-limit="minRoi" aria-describedby="ec-roi-error" value="${ctx.esc(f.minRoi)}"></label>
      <small id="ec-cost-error" class="ec-craft-error" hidden>Enter a whole rouble amount of zero or more.</small>
      <small id="ec-roi-error" class="ec-craft-error" hidden>Enter a numeric profit percentage.</small>
    </div><p class="ec-note">Profit % is estimated profit divided by craft cost. Hourly profit uses the base craft duration.</p></details>
    <div data-ec-results>${craftResults(ctx)}</div></div>`;
}

function bindCrafts(ctx, container, opts) {
  const limits = container.querySelector('[data-craft-limits]');
  limits.addEventListener('toggle', () => { filters.crafts.limitsOpen = limits.open; }, opts);
  container.addEventListener('input', event => {
    const input = event.target;
    const key = input.dataset.craftLimit;
    if (key !== 'maxCost' && key !== 'minRoi') return;
    const value = input.valueAsNumber;
    const valid = !input.validity.badInput && (input.value === '' || (Number.isFinite(value) && (key !== 'maxCost' || (Number.isSafeInteger(value) && value >= 0))));
    input.setAttribute('aria-invalid', String(!valid));
    container.querySelector(key === 'maxCost' ? '#ec-cost-error' : '#ec-roi-error').hidden = valid;
    if (!valid) return;
    filters.crafts[key] = input.value;
    const count = craftLimitCount(filters.crafts);
    limits.querySelector('[data-craft-limit-count]').textContent = count ? '(' + count + ')' : '';
    filters.crafts.page = 0;
    container.querySelector('[data-ec-results]').innerHTML = craftResults(ctx);
  }, opts);
  container.addEventListener('toggle', event => {
    const disclosure = event.target;
    if (!disclosure.matches('[data-craft-chain]') || !disclosure.open || disclosure.dataset.loaded) return;
    const recipe = ctx.data.crafts.find(c => c.id === disclosure.dataset.craftChain);
    if (!recipe) return;
    disclosure.querySelector('[data-craft-chain-result]').innerHTML = renderCraftChain(ctx,recipe);
    disclosure.dataset.loaded = 'true';
  }, {...opts,capture:true});
  container.addEventListener('click', event => {
    const button = event.target.closest('[data-craft-detail]');
    if (!button || !container.contains(button)) return;
    const details = button.closest('tr').nextElementSibling;
    details.hidden = !details.hidden;
    button.setAttribute('aria-expanded', String(!details.hidden));
  }, opts);
}

function traderReturn(item) {
  const quotes = (item.sellOffers || []).filter(o => positive(o.price) && !/flea/i.test(o.vendor));
  return quotes.length ? Math.max(...quotes.map(o => o.price)) : null;
}
function plannerCandidates(ctx) {
  const bySlug = new Map(ctx.data.items.map(item => [item.slug, item]));
  return OFFERINGS.map(slug => bySlug.get(slug)).filter(item => item && positive(item.basePrice));
}
function savedOfferingIds(ctx, candidates) {
  const available = new Set(candidates.map(item => item.id));
  const saved = Array.isArray(ctx.state.cultistSlots) ? ctx.state.cultistSlots : [];
  return saved.filter(id => available.has(id)).slice(0, 5);
}
function plannerSearch(ctx, full) {
  if (full) return '<p class="ec-note">Remove an offering to free a slot.</p>';
  const q = filters.cultist.query.trim().toLowerCase();
  const rows = plannerCandidates(ctx).filter(item => `${item.name} ${item.shortName}`.toLowerCase().includes(q));
  if (!rows.length) return empty('No matching offerings', 'Try another item from the suggested offerings.');
  return `
    <div class="ec-offering-picks">${rows.map(item => `<button type="button" class="ec-pick"${ctx.readOnly ? ' disabled' : ''} data-ec-add="${ctx.esc(item.id)}" aria-label="Add ${ctx.esc(item.name)} · ${money(ctx, item.basePrice)} base">${image(ctx, item)}<span><strong>${ctx.esc(item.name)}</strong><small>${money(ctx, item.basePrice)} base</small></span>${ctx.icon('plus', 16)}</button>`).join('')}
    </div>`;
}
function offeringSlot(ctx, item, index, next) {
  const number = String(index + 1).padStart(2, '0');
  const marker = `<small aria-hidden="true">${number}</small>`;
  if (item) {
    const label = ctx.readOnly ? `Slot ${index + 1} · ${item.shortName}` : `Remove ${item.shortName} from slot ${index + 1}`;
    return `<button type="button" class="ec-slot filled" data-ec-remove="${index}"${ctx.readOnly ? ' disabled' : ''} aria-label="${ctx.esc(label)}" title="${ctx.esc(item.name)}">${marker}${image(ctx, item)}<b>${ctx.esc(item.shortName)}</b><span class="ec-slot-remove" aria-hidden="true">×</span></button>`;
  }
  if (index === next && !ctx.readOnly) {
    return `<button type="button" class="ec-slot is-next" data-ec-choose aria-label="Add item to offering slot ${index + 1}">${marker}${ctx.icon('plus', 20)}<b>Add item</b></button>`;
  }
  return `<div class="ec-slot vacant" aria-label="Slot ${index + 1} is empty">${marker}<span aria-hidden="true">·</span><b>Empty</b></div>`;
}
const sameOfferings = (left,right) => left?.length === right.length && right.every((id,index) => id === left[index]);

function cultist(ctx) {
  const modifiers = activeSeasonModifiers(ctx);
  const purchase = item => characterBuyPrice(item,modifiers,ctx.data.fleaMarket);
  const target = filters.cultist.target;
  const bySlug = new Map(ctx.data.items.map(i => [i.slug, i]));
  const candidates = plannerCandidates(ctx);
  const ids = savedOfferingIds(ctx, candidates);
  const undo = offeringUndo.get(offeringKey(ctx));
  const canUndo = !ctx.readOnly && undo && sameOfferings(ctx.state.cultistSlots,undo.replacement);
  const selected = ids.map(id => candidates.find(i => i.id === id)).filter(Boolean);
  const total = selected.reduce((sum, i) => sum + i.basePrice, 0);
  const cost = selected.every(i => positive(purchase(i))) ? selected.reduce((sum, i) => sum + purchase(i), 0) : null;
  const suggestions = candidates.map(item => ({ item, count: Math.ceil(target / item.basePrice), price: purchase(item) })).filter(s => s.count <= 5 && positive(s.price)).sort((a,b) => a.price * a.count - b.price * b.count).slice(0, 3);
  const trades = FIXED_RECIPES.map(([input, output]) => ({ input: bySlug.get(input), output: bySlug.get(output) })).filter(t => t.input && t.output).map(t => {
    const cost = purchase(t.input), proceeds = traderReturn(t.output);
    return { ...t, cost, proceeds, margin: positive(cost) && positive(proceeds) ? proceeds - cost : null };
  }).sort((a,b) => compared(a.margin,b.margin));
  const remaining = Math.max(0, target - total);
  const questTarget = target === 400000;
  return `<header class="ec-circle-header"><div><img src="/assets/cultist-station.webp" width="48" height="48" alt=""><h1>Cultist circle</h1></div>
      <a class="ec-source" href="${WIKI}" target="_blank" rel="noopener noreferrer">Circle mechanics ${ctx.icon('external-link', 14)}</a></header>
    <div class="ec-circle-grid">
      <section class="ec-ritual-table" aria-labelledby="offering-table-title">
        <header><h2 id="offering-table-title">Offering table</h2><span>${selected.length} / 5 slots</span></header>
        <div class="ec-slots" role="group" aria-label="Five offering slots">${Array.from({length: 5}, (_, index) => offeringSlot(ctx, selected[index], index, selected.length)).join('')}</div>
        ${canUndo ? '<p class="ec-note" role="status">Offerings replaced. <button type="button" class="btn" data-ec-undo-offerings>Undo replacement</button></p>' : ''}
      </section>
      <section class="ec-threshold" aria-labelledby="sacrifice-target-title">
        <div class="ec-section-heading"><h2 id="sacrifice-target-title">Sacrifice target</h2>
          ${select(ctx, 'target', 'Sacrifice target', [[350001, 'Rare items'], [400000, 'Quest / hideout items']], target)}</div>
        <div class="ec-threshold-value"><span>Offering base value</span><strong>${money(ctx, total)}</strong></div>
        <progress class="ec-target-progress${remaining ? '' : ' is-met'}" value="${Math.min(total, target)}" max="${target}" aria-label="Offering base value toward selected target"></progress>
        <div class="ec-target-status"><span class="${remaining ? '' : 'ec-up'}">${remaining ? `${money(ctx, remaining)} to go` : `${ctx.icon('circle-check', 15)} Target reached`}</span><b>${money(ctx, target)} target</b></div>
        <dl class="ec-ritual-totals"><div><dt>${ctx.icon('coins', 16)} Acquisition cost</dt><dd>${money(ctx, cost)}</dd></div>
          <div><dt>${ctx.icon('clock', 16)} Time at target</dt><dd>${questTarget ? '6h or 14h' : '14h'}</dd></div></dl>
        <p class="ec-note">${questTarget ? 'At this tier, the 6-hour quest or hideout reward has a 25% chance. Other rolls take 14 hours.' : 'This tier can return rare items after a 14-hour sacrifice.'} Values assume full-condition offerings and no amulet.</p>
      </section></div>
    <div class="ec-circle-library">
      <section class="ec-section ec-offering-library"><h2>Choose offerings</h2>${search(ctx, 'Search suggested offerings…')}
        <div data-ec-results>${plannerSearch(ctx, selected.length >= 5)}</div></section>
      <section class="ec-section ec-recommendations"><h2>Low-cost combinations</h2><p class="ec-note">Lowest quoted costs for reaching this target with a single item type. Selecting a combination replaces the table.</p>
        <div class="ec-suggestion-list">${suggestions.length ? suggestions.map(s => `<button type="button" class="ec-suggestion"${ctx.readOnly ? ' disabled' : ''} data-ec-use="${ctx.esc(s.item.id)}" data-ec-count="${s.count}">${image(ctx,s.item)}<span><strong>${s.count} × ${ctx.esc(s.item.shortName)}</strong><small>${money(ctx, s.count*s.item.basePrice)} base · ${ids.length ? 'Replace offerings' : 'Use combination'}</small></span><b>${money(ctx,s.count*s.price)}</b></button>`).join('') : empty('No priced combinations', 'Current quotes do not cover a suggested offering.')}
        </div><p class="ec-note">Random rewards have no guaranteed sale value.</p></section>
    </div>
    <section class="ec-section ec-fixed"><h2>One-time recipes</h2><p class="ec-note">Each recipe yields its listed reward on first use and takes 66 minutes. Margin uses the cheapest quoted input and the highest trader payout for the reward.</p>
      <div class="ec-table-wrap">
        <table class="ec-table ec-recipe-table" aria-label="One-time recipe margins">
          <thead>
            <tr><th>Offering</th><th>Reward</th><th>Input cost</th><th>Trader payout</th><th>Margin</th></tr></thead>
          <tbody>${trades.map(t => `
            <tr><td>${itemButton(ctx, t.input)}</td><td data-label="Reward"><button class="ec-text-btn" type="button" data-ec-item="${ctx.esc(t.output.id)}">${ctx.esc(t.output.shortName)}</button></td>
              <td class="mono" data-label="Input cost">${money(ctx,t.cost)}</td><td class="mono" data-label="Trader payout">${money(ctx,t.proceeds)}</td><td class="mono ${signClass(t.margin)}" data-label="Margin">${signedMoney(ctx,t.margin)}</td>
            </tr>`).join('')}</tbody></table></div><a class="ec-source" href="${RECIPES_URL}" target="_blank" rel="noopener noreferrer">Community recipe reference</a>
    </section>`;
}
export function renderEconomy(ctx) {
  let body;
  if (ctx.route === 'crafts') body = crafts(ctx);
  else if (ctx.route === 'cultist') body = cultist(ctx);
  else body = catalog(ctx);
  return `<div class="ec-view">${body}</div>`;
}
const activeBindings = new WeakMap();
export function bindEconomy(ctx, container) {
  activeBindings.get(container)?.abort();
  const controller = new AbortController();
  activeBindings.set(container, controller);
  const opts = {signal: controller.signal};
  bindKeepSell(ctx,container,opts);
  const history = container.querySelector('[data-ec-history]');
  history?.addEventListener('toggle', async () => {
    if (!history.open || history.dataset.loaded) return;
    history.dataset.loaded = 'true';
    const id = history.dataset.ecHistory;
    const item = ctx.data.items.find(row => row.id === id);
    const result = await loadPriceHistory(ctx.data,id,opts);
    if (!opts.signal.aborted && history.isConnected) {
      history.querySelector('[data-ec-history-results]').innerHTML = listingHistoryMarkup(result.points,Date.parse(item?.updatedAt));
    }
  },opts);
  container.addEventListener('error', event => {
    if (event.target.matches?.('.ec-image img')) event.target.hidden = true;
  }, {...opts,capture:true});
  if (ctx.route === 'crafts' && container.querySelector('[data-craft-limits]')) bindCrafts(ctx, container, opts);
  const f = filters[ctx.route];
  async function saveTarget(form, amount) {
    if (ctx.readOnly) return;
    const id = form.dataset.ecTargetForm;
    const summaryId = form.closest('details').querySelector('summary').id;
    const hadFocus = form.contains(container.ownerDocument.activeElement);
    await ctx.update(latest => setWatchTarget(latest,id,amount));
    if (hadFocus && container.ownerDocument.activeElement === container.ownerDocument.body) {
      (container.ownerDocument.getElementById(summaryId) || container.querySelector('[data-ec-toggle="metOnly"]'))?.focus({preventScroll:true});
    }
  }
  container.addEventListener('submit', event => {
    const form = event.target.closest('[data-ec-target-form]');
    if (!form) return;
    event.preventDefault();
    const price = form.elements.price.valueAsNumber;
    if (Number.isSafeInteger(price) && price > 0) void saveTarget(form,price);
    else form.reportValidity();
  }, opts);
  container.addEventListener('input', event => {
    if (!f || !event.target.matches('[data-ec-query]')) return;
    f.query = event.target.value;
    f.page = 0;
    const results = container.querySelector('[data-ec-results]');
    if (!results) return;
    if (ctx.route === 'crafts') results.innerHTML = craftResults(ctx);
    else if (ctx.route === 'cultist') results.innerHTML = plannerSearch(ctx, savedOfferingIds(ctx, plannerCandidates(ctx)).length >= 5);
    else results.innerHTML = catalogResults(ctx);
  }, opts);
  container.addEventListener('change', event => {
    const key = event.target.dataset.ecFilter;
    if (!f || !key || !Object.hasOwn(f,key)) return;
    f[key] = key === 'target' ? Number(event.target.value) : event.target.value;
    f.page = 0;
    if (ctx.route === 'crafts') f.limitsOpen = container.querySelector('[data-craft-limits]').open;
    ctx.rerender();
    container.querySelector(`[data-ec-filter="${key}"]`)?.focus({preventScroll:true});
  }, opts);
  container.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || !container.contains(button)) return;
    const d = button.dataset;
    if ('ecReset' in d) {
      Object.assign(f,defaults[ctx.route]);
      ctx.rerender();
      container.querySelector('[data-ec-query]')?.focus({preventScroll:true});
    } else if ('ecAllCrafts' in d) {
      f.access = 'all'; f.page = 0; ctx.rerender();
      container.querySelector('[data-ec-filter="access"]')?.focus({preventScroll:true});
    } else if ('econWatch' in d) {
      const watched = button.getAttribute('aria-pressed') !== 'true';
      const doc = container.ownerDocument;
      const hadFocus = doc.activeElement === button;
      const stars = hadFocus ? [...container.querySelectorAll('[data-econ-watch]')] : [];
      const position = stars.indexOf(button);
      const neighbor = stars[position + 1]?.dataset.econWatch || stars[position - 1]?.dataset.econWatch;
      const starById = id => container.querySelector(`[data-econ-watch="${CSS.escape(id)}"]`);
      await ctx.update(latest => setItemWatched(latest,d.econWatch,watched));
      if (hadFocus && doc.activeElement === doc.body) {
        (starById(d.econWatch) || (neighbor && starById(neighbor)) ||
          container.querySelector('[data-econ-watch], [data-ec-reset]') ||
          container.querySelector('[data-ec-toggle="watched"], [data-dismiss]'))?.focus({preventScroll:true});
      }
    } else if (d.ecClearTarget) {
      void saveTarget(button.closest('form'),null);
    } else if (d.ecItem) ctx.openItem(d.ecItem);
    else if (d.ecPage && f) {
      f.page = Math.max(0, f.page + Number(d.ecPage));
      ctx.rerender();
      (container.querySelector(`[data-ec-page="${d.ecPage}"]:enabled`) ||
        container.querySelector('[data-ec-page]:enabled'))?.focus();
    } else if (d.ecToggle && f && Object.hasOwn(f,d.ecToggle)) {
      f[d.ecToggle] = !f[d.ecToggle];
      if (d.ecToggle === 'watched' && !f.watched && ctx.route === 'market') f.metOnly = false;
      f.page = 0; ctx.rerender();
      container.querySelector(`[data-ec-toggle="${d.ecToggle}"]`)?.focus({preventScroll:true});
    } else if (ctx.route === 'cultist') {
      if ('ecChoose' in d) {
        container.querySelector('[data-ec-query]')?.focus();
        return;
      }
      const ids = savedOfferingIds(ctx, plannerCandidates(ctx));
      const key = offeringKey(ctx);
      if (d.ecAdd && ids.length < 5) {
        offeringUndo.delete(key);
        ctx.update({cultistSlots: [...ids, d.ecAdd]});
        const next = container.querySelector(`[data-ec-add="${CSS.escape(d.ecAdd)}"]`) || container.querySelector('[data-ec-remove="4"]');
        next?.focus();
      } else if ('ecRemove' in d) {
        offeringUndo.delete(key);
        ctx.update({cultistSlots: ids.filter((_, i) => i !== Number(d.ecRemove))});
        const next = container.querySelector(`[data-ec-remove="${Number(d.ecRemove)}"]`) || container.querySelector('[data-ec-choose]');
        next?.focus({preventScroll: true});
      } else if (d.ecUse) {
        await ctx.update(latest => {
          const previous = savedOfferingIds({...ctx,state:latest},plannerCandidates(ctx));
          const replacement = Array(Number(d.ecCount)).fill(d.ecUse);
          if (sameOfferings(previous,replacement)) return;
          if (previous.length) offeringUndo.set(key,{previous,replacement});
          else offeringUndo.delete(key);
          return {cultistSlots:replacement};
        });
        (container.querySelector('[data-ec-undo-offerings]') || container.querySelector('[data-ec-remove="0"]'))?.focus();
      } else if ('ecUndoOfferings' in d) {
        const undo = offeringUndo.get(key);
        await ctx.update(latest => {
          offeringUndo.delete(key);
          if (undo && sameOfferings(latest.cultistSlots,undo.replacement)) return {cultistSlots:undo.previous};
        });
        container.querySelector('[data-ec-remove="0"]')?.focus();
      }
    }
  }, opts);
}
