import { peaceMarketNote } from './season-market.js';
import { bindTraderRestockWatch, renderTraderRestockWatch } from './trader-restock-view.js';
import { cashShopReward, shopRewards, transferSource } from './shop-rewards.js';
import { offerQuestRule, purchasePaths, retiredUnlockNotice } from './market-data.js';
import { questLink } from './quest-workspace.js';
import { MODES, providerMode, KORD_FINALE_URL } from './modes.js';
import { esc, formatMoney as money, icon, thumb } from './ui.js';
import { enrichDiscountHistory } from './market-history.js';
import { recentlyRetrieved, selectStonks, stonksAnalysis, strategies } from './stonks-strategies.js';

const pageSize = 15;
const dateFormat = new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'UTC'});
const percent = new Intl.NumberFormat('en-US',{maximumFractionDigits:1,style:'percent'});
const whole = new Intl.NumberFormat('en-US');
const date = value => Number.isFinite(value) ? dateFormat.format(value) + ' UTC' : 'Date unavailable';
const calculations = new WeakMap();
const histories = new WeakMap();
const filtersByCharacter = new Map();

function filtersFor(ctx) {
  const key = ctx.characterKey || ctx.mode + '/' + (ctx.data.source?.season?.id || '');
  if (!filtersByCharacter.has(key)) filtersByCharacter.set(key,{strategy:'all',access:'character',sort:'rank',search:'',budget:'',budgetDraft:null,page:0});
  return filtersByCharacter.get(key);
}

function nativeQuote(offer) {
  if (!offer || offer.currency === 'RUB') return '';
  return whole.format(offer.nativePrice) + ' ' + offer.currency;
}

function sourceName(status) {
  return ({live:'Provider feed',snapshot:'Bundled snapshot',bundled:'Bundled snapshot',cached:'Cached snapshot',offline:'Offline snapshot'})[status] || 'Saved snapshot';
}

function quoteEvidence(row, ctx, market) {
  const {item, offer, benchmark} = row;
  const slug = providerMode(ctx.mode);
  const external = (url,label,id) => `<a id="st-${id}-${row.strategy}-${esc(item.id)}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)} ${icon('external-link',12)}</a>`;
  const history = benchmark ? external('https://json.tarkov.dev/'+slug+'/prices/'+encodeURIComponent(item.id),'Price history','history') : '';
  let explanation = '';
  if (row.strategy === 'trader') {
    explanation = 'Buy from ' + offer.vendor + (nativeQuote(offer) ? ' for ' + nativeQuote(offer) + ' (' + money(row.buy) + ' equivalent)' : ' for ' + money(row.buy)) +
      '. List at ' + money(row.sell) + ', the lowest of the current ask and available market references.';
  } else if (row.strategy === 'discount') {
    explanation = 'Look for an ask at ' + money(row.buy) + ' or less. The resale target uses the lower of the seven-day benchmark and the available 24h mean.';
  } else {
    explanation = 'Look for an ask at ' + money(row.buy) + ' or less. ' + offer.vendor + ' quotes ' + money(row.sell) + ' in roubles per unit.';
  }
  if (offer?.adjustment) explanation += ' ' + offer.adjustment + ' applied to the purchase estimate.';
  const access = row.gates.length ? row.gates.join(' · ') :
    market.closed ? 'Season closed. Your character meets the quoted requirements' : 'Character meets recorded requirements';
  const cap = row.strategy === 'trader' ? (row.finaleQuote ? 'No purchase cap during the finale.' :
    (Number.isSafeInteger(offer.buyLimit) && offer.buyLimit > 0 ? 'Personal cap ' + whole.format(offer.buyLimit) + ' per restock.' : 'Personal cap unlisted.')) : '';
  let unlock = '';
  if (row.strategy === 'trader' && !row.finaleQuote) {
    const tier = Number.isInteger(offer.level) && offer.level >= 1 && offer.level <= 4;
    const earned = ctx.traderProgress?.get(offer.traderId);
    const tierName = tier ? offer.vendor + ' LL' + offer.level : offer.vendor + ' · loyalty unverified';
    const tierPlan = questLink('unlock',{trader:offer.traderId,level:offer.level});
    const levels = tier ? `<a id="st-tier-${esc(item.id)}" href="${esc(tierPlan)}">${esc(tierName)}</a>` : esc(tierName);
    const current = Number.isInteger(earned?.level) ? ' · Character LL' + earned.level : '';
    const paths = purchasePaths(offer).filter(path => !retiredUnlockNotice(path.taskUnlock,ctx.mode,market.source?.season?.id));
    const links = paths.map(path => {
      const q = ctx.data.quests?.find(q => q.id === path.taskUnlock);
      if (!q) return 'Quest unlock unverified';
      const params = {item:item.id,trader:offer.traderId,level:offer.level,quest:q.id};
      const verb = offerQuestRule(path).action || 'Verify';
      const note = path.verificationSource ? ' (<a href="'+esc(path.verificationSource)+'" target="_blank" rel="noopener noreferrer">sources disagree</a>)' : '';
      return `<a id="st-unlock-${esc(item.id)}-${esc(q.id)}" href="${esc(questLink('unlock',params))}">${esc(verb + ' ' + q.name)}</a>` + note;
    });
    unlock = `<p class="st-links">${levels}${current}</p>${links.length ? '<p class="st-links">' + links.join(' or ') + '</p>' : ''}`;
  }
  const reward = row.strategy === 'trader' && cashShopReward(item.id,offer,ctx.mode);
  if (reward) {
    const claimed = ctx.shopRewards?.has(reward.id);
    const status = claimed ? 'Recorded as unlocked on this account.' : 'Permanent account unlock unconfirmed.';
    unlock += '<p><a href="'+esc(reward.source)+'" target="_blank" rel="noopener noreferrer">'+esc(reward.label)+'</a> · '+status+'</p>';
    if (row.finaleQuote) unlock += '<p>This seasonal quote uses the temporary finale shop rules.</p>';
    if (ctx.setShopReward) unlock += '<button type="button" class="st-refresh" data-st-show-reward="'+esc(reward.id)+'">Review account reward</button>';
  }
  const trend = Number.isFinite(item.change) ? (item.change > 0 ? '+' : '') + whole.format(item.change) + '% over 48h' : '';
  return `<div class="st-detail-body"><div><h4>Trade calculation</h4><p>${esc(explanation)}</p>
    <dl><div><dt>Listing fee</dt><dd>${row.strategy === 'vendor' ? 'No flea listing' : money(row.fee)}</dd></div>
    <div><dt>Break-even buy price</dt><dd>${money(row.sell - row.fee)}</dd></div>
    <div><dt>Return on buy + fee</dt><dd>${percent.format(row.roi)}</dd></div></dl></div>
    <div><h4>Market evidence</h4><p>Scanned ${date(row.scan)}. ${Number.isSafeInteger(item.lastOfferCount) ? whole.format(item.lastOfferCount) + ' offers observed.' : 'Offer count unreported.'}</p>
    <dl><div><dt>Latest lowest ask</dt><dd>${money(item.price)}</dd></div>
    ${item.averagePrice > 0 ? `<div><dt>24h mean ask</dt><dd>${money(item.averagePrice)}</dd></div>` : ''}
    ${benchmark ? `<div><dt>7d benchmark</dt><dd>${money(benchmark.target)}</dd></div><div><dt>History sample</dt><dd>${benchmark.days} days · ${benchmark.scans} scans</dd></div>` : ''}
    ${trend ? `<div><dt>Price change</dt><dd>${esc(trend)}</dd></div>` : ''}</dl>${history ? '<p class="st-links">' + history + '</p>' : ''}</div>
    <div><h4>Character access</h4><p>${esc(access)}.</p>${unlock}
    ${cap ? '<p>'+esc(cap)+(market.closed ? '' : ' Check trader stock at purchase.')+'</p>' : ''}</div></div>`;
}

function signalRow(row, ctx, market) {
  const {item, strategy, offer} = row;
  const deal = strategies[strategy];
  const key = strategy + '-' + item.id;
  const buyFrom = strategy === 'trader' ? offer.vendor : 'Flea ask';
  const sellTo = strategy === 'vendor' ? offer.vendor : 'Flea target';
  const listings = Number.isSafeInteger(item.lastOfferCount) ? whole.format(item.lastOfferCount) + (item.lastOfferCount === 1 ? ' listing' : ' listings') : 'Listings unreported';
  const dateShort = Number.isFinite(row.scan) ? new Date(row.scan).toISOString().slice(0,10) : 'Undated';
  return `<article class="st-signal"><div class="st-quote">
    <div class="st-item">${thumb(item.image,'')}<div><button id="st-item-${esc(key)}" class="st-item-link" data-st-item="${esc(item.id)}" type="button">${esc(item.name)}</button>
    <div class="st-route">${icon(deal.icon,13)} ${deal.route}</div></div></div>
    <div class="st-value"><span>${esc(buyFrom)}</span><strong>${money(row.buy)}</strong></div>
    <div class="st-value"><span>${esc(sellTo)}</span><strong>${money(row.sell)}</strong></div>
    <div class="st-value st-return ${row.actionable ? 'st-qualified' : ''}"><span>Net per unit</span><strong>+${money(row.margin)}</strong><small>${percent.format(row.roi)} ROI</small></div>
    <div class="st-quality"><span class="st-scan ${row.actionable ? 'st-recent' : ''}">${row.gates.length ? 'Access required' : row.speculative ? 'Speculative spread' : row.quality}</span><small>${row.gates.length ? esc(row.quality + ' · ' + dateShort) : esc(dateShort)} · ${listings}</small></div>
    <button id="st-expand-${esc(key)}" class="st-expand" data-st-expand type="button" aria-expanded="false" aria-label="Quote details for ${esc(item.name)}" aria-controls="st-detail-${esc(key)}">${icon('chevron-down',18)}</button>
    </div> ${row.gates.length ? `<div class="st-access">${icon('lock-keyhole',12)} ${esc(row.gates.join(' · '))}</div>` : ''}
    ${row.speculative ? '<div class="st-access">Finale traders offered this stock to all characters without a purchase limit.</div>' : ''}
    <div class="st-details" id="st-detail-${esc(key)}" hidden>${quoteEvidence(row,ctx,market)}</div></article>`;
}

function results(ctx, analysis, filters) {
  const rows = selectStonks(analysis.rows,filters);
  const pages = Math.ceil(rows.length / pageSize);
  const page = Math.max(0,Math.min(filters.page,pages - 1));
  filters.page = page;
  const selection = rows.slice(page * pageSize,(page+1) * pageSize);
  const summary = rows.length ? `${whole.format(page * pageSize+1)}–${whole.format(page * pageSize+selection.length)} of ${whole.format(rows.length)}` : '0 comparisons';
  const locked = !rows.length && filters.access === 'character' && selectStonks(analysis.rows,{...filters,access:'locked'}).length;
  const canReset = analysis.rows.length && !analysis.market.modeMismatch && analysis.market.rules.enabled === true &&
    (filters.search || filters.budget !== '' || filters.access !== 'character' || filters.strategy !== 'all');
  let empty = locked ? 'Your character has no unlocked matches.' : 'Try another strategy, search term, or access filter.';
  if (analysis.market.modeMismatch || typeof analysis.market.rules.enabled !== 'boolean') empty = 'Market rules and prices for this mode are unavailable.';
  else if (!analysis.market.rules.enabled) empty = 'The provider reports that the flea market is closed for this mode.';
  else if (!analysis.rows.length) empty = 'No comparable positive margins in this feed. A comparison needs a usable flea quote and a supported buy and sell price.';
  else if (filters.strategy === 'discount' && !analysis.totals.discount) empty = 'No sampled item clears both the historical discount and listing fee at its last observed ask.';
  return `<div class="st-result-heading"><h2 id="st-results-title" tabindex="-1">${filters.strategy === 'all' ? 'All opportunities' : strategies[filters.strategy].name}</h2><span aria-live="polite">${summary}</span></div>
    ${selection.length ? `<div class="st-list">${selection.map(row => signalRow(row,ctx,analysis.market)).join('')}</div>` :
    `<div class="st-empty">${icon('search',25)}<div><strong>No matching opportunities</strong><p>${empty}</p>${locked ? '<button class="btn" type="button" data-st-locked>Show locked offers and requirements</button>' : ''}${canReset ? '<button class="btn" type="button" data-st-reset>Reset filters</button>' : ''}</div></div>`}
    ${pages > 1 ? `<nav class="st-pages" aria-label="Stonks results pages"><button class="btn" type="button" id="st-prev-page" data-st-page="-1" ${page === 0 ? 'disabled' : ''}>${icon('chevron-left',15)} Previous</button>
    <span>Page ${page+1} of ${pages}</span><button class="btn" id="st-next-page" data-st-page="1" type="button" ${page + 1 >= pages ? 'disabled' : ''}>Next ${icon('chevron-right',15)}</button></nav>` : ''}`;
}

function choices(values,selected) {
  return Object.entries(values).map(([v,label]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${label}</option>`).join('');
}

function marketControls(ctx, market) {
  if (market.untar) return '<p class="st-notice">' + esc(peaceMarketNote(market.untar,market.rules)) + ' <a href="#modifiers">Season modifiers</a></p>';
  if (!market.kord) return '';
  const current = market.seasonalNoFlea === true ? 'on' : market.seasonalNoFlea === false ? 'off' : 'unknown';
  return `<div class="st-season"><label>Seasonal modifier <select data-st-modifier ${market.closed ? 'disabled' : ''}>
    ${choices({unknown:'Confirm flea access',off:'Flea market enabled',on:'No Flea Market selected'},current)}</select></label>
    ${market.finaleActive ? '<span>Finale shop prices and LL4 access through 7 Dec, 12:00 UTC. Personality Vacuum lists a 20% trader surcharge. Check your shop price. <a href="'+KORD_FINALE_URL+'" target="_blank" rel="noopener noreferrer">Event details</a></span>' : ''}</div>`;
}

// This is a display preference on this browser, independent of character progress.
const noticePreference = 'mayotarkov.stonks.hide-season-notice';
let sessionNoticeHidden;

function bindSeasonNotice(root) {
  const button = root.querySelector('[data-st-toggle-notice]');
  if (!button) return;
  const notice = root.querySelector('#st-season-notice');
  const view = root.ownerDocument.defaultView;
  function show(hidden) {
    notice.hidden = hidden;
    button.textContent = hidden ? 'Show seasonal notice' : 'Hide seasonal notice';
    button.setAttribute('aria-expanded', String(!hidden));
  }
  let hidden = sessionNoticeHidden;
  if (hidden === undefined) {
    try { hidden = view.localStorage.getItem(noticePreference) === '1'; }
    catch { hidden = false; }
  }
  show(hidden);
  button.addEventListener('click', () => {
    const next = !notice.hidden;
    show(next);
    try {
      if (next) view.localStorage.setItem(noticePreference, '1');
      else view.localStorage.removeItem(noticePreference);
      sessionNoticeHidden = undefined;
    } catch { sessionNoticeHidden = next; }
  });
}

function analyze(ctx) {
  const extra = histories.get(ctx.data);
  if (!extra) return stonksAnalysis(ctx);
  // Retain the app's lazy getters for the active character.
  const enriched = Object.create(ctx);
  enriched.data = {...ctx.data,priceHistory:{...ctx.data.priceHistory,...extra}};
  return stonksAnalysis(enriched);
}

function rewardControls(ctx) {
  const claimed = ctx.shopRewards;
  return `<details class="st-method st-rewards" data-st-rewards><summary>Account shop rewards</summary>
    <p>Check rewards you already unlocked in game. Mayotarkov applies these records to all characters in this browser.
    <a href="${transferSource}" target="_blank" rel="noopener noreferrer">BSG reward carryover</a></p>
    <div class="st-reward-list">${shopRewards.map(r=>`<div><label><input type="checkbox" data-st-reward="${r.id}" ${claimed?.has(r.id) ? 'checked' : ''} ${ctx.setShopReward ? '' : 'disabled'}>
      <strong>${esc(r.label)}</strong></label><p>${esc(r.details)} <a href="${esc(r.source)}" target="_blank" rel="noopener noreferrer">Reward source</a></p></div>`).join('')}</div>
    <p data-st-reward-status role="status"></p></details>`;
}

function strategyCounts(rows, filters) {
  const counts = {all:0,trader:0,discount:0,vendor:0};
  for (const row of selectStonks(rows,{...filters,strategy:'all'})) {
    counts.all++;
    counts[row.strategy]++;
  }
  return counts;
}

export function renderStonks(ctx) {
  const analysis = analyze(ctx);
  calculations.set(ctx,analysis);
  const {market} = analysis, filters = filtersFor(ctx);
  const label = MODES[ctx.mode] || 'Mode unavailable';
  const counts = strategyCounts(analysis.rows,filters);
  const buttons = Object.entries(strategies).map(([id,strategy]) => `<button data-st-strategy="${id}" type="button" aria-pressed="${filters.strategy === id}">
    ${icon(strategy.icon,18)}<span>${strategy.name}<small>${strategy.route}</small></span><b>${whole.format(counts[id])}</b></button>`).join('');
  const notice = marketControls(ctx,market);
  const modeName = market.source.season?.name ? label + ' · ' + market.source.season.name : label;
  const closed = market.closed ? '<p class="st-notice">Season archive. These dated comparisons are available for reference.</p>' : '';
  return `<section class="st-workspace" aria-labelledby="st-name"><header class="st-header"><div><h1 id="st-name">Stonks</h1>
    ${notice ? '<button type="button" class="st-refresh st-notice-toggle" id="st-toggle-season-notice" data-st-toggle-notice aria-controls="st-season-notice" aria-expanded="true">Hide seasonal notice</button>' : ''}
    </div>
    <div class="st-source">${icon('radio',16)}<div><strong>${esc(modeName)}</strong><span>tarkov.dev · ${sourceName(market.source.status)}</span><small>${date(market.feedTime)}</small><button type="button" class="st-refresh" data-st-refresh>${icon('refresh-cw',12)} Refresh prices</button></div></div></header>
    ${closed}${!market.closed && !market.untar && !market.finaleActive && Number.isInteger(market.rules.minPlayerLevel) && (ctx.state.level || 1) < market.rules.minPlayerLevel ? `<p class="st-notice">Flea unlocks at PMC level ${market.rules.minPlayerLevel}. Record your current level to check access. <button data-st-profile class="st-refresh" type="button">Edit character</button></p>` : ''}
    ${notice ? `<div id="st-season-notice">${notice}</div>` : ''}${renderTraderRestockWatch(ctx.openRestock)}${rewardControls(ctx)}
    <div class="st-strategies" aria-label="Trading strategy"><button data-st-strategy="all" type="button" aria-pressed="${filters.strategy === 'all'}">${icon('layers',18)}<span>All strategies</span><b>${whole.format(counts.all)}</b></button>${buttons}</div>
    <div class="st-toolbar"><label class="st-search">${icon('search',16)}<input data-st-search type="search" value="${esc(filters.search)}" aria-label="Search opportunities" placeholder="Search items or traders"></label>
    <label>Access<select data-st-select="access">${choices({character:'My character',unlocked:'Unlocked only',actionable:'Recent + unlocked',locked:'Locked or unverified',all:'All'},filters.access)}</select></label>
    <label>Sort<select data-st-select="sort">${choices({rank:'Recommended',margin:'Highest net per unit',roi:'Highest ROI',cost:'Lowest buy price',listingsHigh:'Most listings',listingsLow:'Fewest listings'},filters.sort)}</select></label><details class="st-budget"${filters.budget || filters.budgetDraft !== null ? ' open' : ''}><summary>Budget${filters.budget ? ' · '+money(Number(filters.budget)) : ''}</summary><label>Max buy + fee (₽)<input type="text" inputmode="numeric" placeholder="Unlimited" data-st-budget aria-describedby="st-budget-error"${filters.budgetDraft !== null ? ' aria-invalid="true"' : ''} value="${esc(filters.budgetDraft ?? filters.budget)}"></label>
    <small id="st-budget-error" role="status"${filters.budgetDraft === null ? ' hidden' : ''}>Enter a whole rouble amount of zero or more.</small></details></div>
    <div data-st-results>${results(ctx,analysis,filters)}</div>
    <details class="st-method"><summary>${icon('circle-help',15)} How margins are calculated</summary>
    <p>Values are per unit in roubles. Flea prices are observed asking prices. Listing counts show competing offers in the last scan. The provider does not publish sales volume or time to sell. Compare the in-game listing and trader stock before buying. The recent filter requires provider data updated within 24 hours (live or retrieved into this browser within 15 minutes), a scan within 6 hours and at least two observed offers. Saved copies and thin markets are labeled.</p>
    <p>Trader resale uses the lowest of the latest ask, available 24h mean and historical benchmark. Flea discounts require an ask at least 10% below the lower of the benchmark and available 24h mean. The benchmark uses the lower quartile of daily median lowest asks over the preceding seven UTC dates, with at least three sampled dates and coverage in the last two. The trader cash-out compares an observed ask with a published rouble payout.</p>
    <p>Net = sale price − buy price − listing fee. ROI divides net by buy price plus fee. Fees use this mode’s rates and handbook price.${market.reduction ? ' Your recorded Intelligence Center and Hideout Management reduce the fee by '+percent.format(market.reduction)+'.' : ' The full listing fee applies.'} An unsold listing can still cost its posting fee. USD and EUR purchases use the provider’s rouble conversion. The desk excludes restricted items, presets and items whose condition or remaining uses affect value.</p>
    <p class="st-links"><a href="https://github.com/the-hideout/tarkov-api/blob/92f40c6ecc32dcfab67cb2ff9a00c864c54b79a3/resolvers/itemResolver.mjs#L177-L209" target="_blank" rel="noopener noreferrer">Fee formula ${icon('external-link',12)}</a></p></details></section>`;
}

// Keep the inspected quote in place during both a history update and a full market refresh.
export function preserveStonksResults(container, render, preserveFocus = true) {
  const before = container.querySelector('[data-st-results]');
  if (!before) { render(); return; }
  const doc = container.ownerDocument;
  const active = doc.activeElement;
  const restoreFocus = preserveFocus && before.contains(active);
  const expanded = [...before.querySelectorAll('[data-st-expand][aria-expanded=true]')].map(button => button.id);
  render();
  const after = container.querySelector('[data-st-results]');
  if (!after) return;
  for (const id of expanded) {
    const button = doc.getElementById(id);
    if (!button || !after.contains(button)) continue;
    button.setAttribute('aria-expanded','true');
    button.closest('.st-signal').querySelector('.st-details').hidden = false;
  }
  if (restoreFocus) {
    const replacement = doc.getElementById(active.id);
    const focus = replacement && after.contains(replacement) && !replacement.disabled ? replacement : after.querySelector('h2');
    focus.focus({preventScroll:true});
  }
}

export function bindStonks(ctx, container) {
  const root = container.querySelector('.st-workspace');
  if (!root) return;
  bindSeasonNotice(root);
  const filters = filtersFor(ctx);
  let analysis = calculations.get(ctx) || analyze(ctx);
  const updateRestockWatch = bindTraderRestockWatch(ctx,root,analysis);
  for (const select of root.querySelectorAll('[data-st-select]')) select.value = filters[select.dataset.stSelect];
  const modifier = root.querySelector('[data-st-modifier]');
  if (modifier) modifier.value = ctx.state.seasonalNoFlea === true ? 'on' : ctx.state.seasonalNoFlea === false ? 'off' : 'unknown';
  const paint = (preserveFocus = false) => preserveStonksResults(root,() => {
    const counts = strategyCounts(analysis.rows,filters);
    for (const button of root.querySelectorAll('[data-st-strategy]')) {
      button.querySelector('b').textContent = whole.format(counts[button.dataset.stStrategy]);
    }
    root.querySelector('[data-st-results]').innerHTML = results(ctx,analysis,filters);
  },preserveFocus);
  const budget = root.querySelector('[data-st-budget]');
  const budgetError = root.querySelector('#st-budget-error');
  const budgetSummary = root.querySelector('.st-budget summary');
  root.addEventListener('input',event => {
    if (event.target === budget) {
      const value = budget.value.trim();
      const valid = value === '' || (/^\d+$/.test(value) && Number.isSafeInteger(Number(value)));
      filters.budgetDraft = valid ? null : budget.value;
      budgetError.hidden = valid;
      if (!valid) { budget.setAttribute('aria-invalid','true'); return; }
      budget.removeAttribute('aria-invalid');
      filters.budget = value;
      budgetSummary.textContent = filters.budget ? 'Budget · '+money(Number(filters.budget)) : 'Budget';
    } else if (event.target.matches('[data-st-search]')) filters.search = event.target.value;
    else return;
    filters.page = 0;
    paint();
  });
  root.addEventListener('change',event => {
    const rewardId = event.target.dataset.stReward;
    if (rewardId) {
      const status = root.querySelector('[data-st-reward-status]');
      if (!ctx.setShopReward?.(rewardId,event.target.checked)) {
        event.target.checked = Boolean(ctx.shopRewards?.has(rewardId));
        status.textContent = 'Browser storage is unavailable. The account reward was not changed.';
        return;
      }
      status.textContent = event.target.checked ? 'Account unlock recorded.' : 'Account unlock record removed.';
      analysis = analyze(ctx);
      updateRestockWatch?.(analysis);
      paint();
      return;
    }
    if (event.target === modifier && !analysis.market.closed) {
      ctx.update({seasonalNoFlea:modifier.value === 'on' ? true : modifier.value === 'off' ? false : null});
      return;
    }
    const key = event.target.dataset.stSelect;
    if (!key) return;
    filters[key] = event.target.value;
    filters.page = 0;
    paint();
  });
  root.addEventListener('click',event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-st-reset')) {
      Object.assign(filters,{strategy:'all',access:'character',sort:'rank',search:'',budget:'',budgetDraft:null,page:0});
      for (const select of root.querySelectorAll('[data-st-select]')) select.value = filters[select.dataset.stSelect];
      for (const tab of root.querySelectorAll('[data-st-strategy]')) tab.setAttribute('aria-pressed',String(tab.dataset.stStrategy === 'all'));
      budget.value = '';
      budget.removeAttribute('aria-invalid');
      budgetError.hidden = true;
      budgetSummary.textContent = 'Budget';
      const search = root.querySelector('[data-st-search]');
      search.value = '';
      paint();
      search.focus();
      return;
    }
    if (button.dataset.stShowReward) {
      root.querySelector('[data-st-rewards]').open = true;
      root.querySelector('[data-st-reward="'+button.dataset.stShowReward+'"]')?.focus();
      return;
    }
    if (button.hasAttribute('data-st-refresh')) {
      button.disabled = true;
      button.textContent = 'Refreshing…';
      Promise.resolve(ctx.refreshMarket?.()).finally(() => {
        if (button.isConnected) { button.disabled = false; button.textContent = 'Refresh prices'; }
      });
      return;
    }
    if (button.hasAttribute('data-st-locked')) {
      filters.access = 'locked'; filters.page = 0;
      const select = root.querySelector('[data-st-select="access"]');
      select.value = filters.access;
      paint(); select.focus();
      return;
    }
    if (button.hasAttribute('data-st-profile')) { ctx.openProfile?.('level'); return; }
    if (button.dataset.stItem) { ctx.openItem(button.dataset.stItem); return; }
    if (button.hasAttribute('data-st-expand')) {
      const open = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded',String(open));
      button.closest('.st-signal').querySelector('.st-details').hidden = !open;
      return;
    }
    if (button.dataset.stStrategy) {
      filters.strategy = button.dataset.stStrategy;
      filters.page = 0;
      for (const tab of root.querySelectorAll('[data-st-strategy]')) tab.setAttribute('aria-pressed',String(tab.dataset.stStrategy === filters.strategy));
    } else if (button.dataset.stPage) {
      filters.page += Number(button.dataset.stPage);
    } else return;
    paint();
    if (button.dataset.stPage) {
      const heading = root.querySelector('.st-result-heading h2');
      heading.tabIndex = -1;
      heading.focus();
    }
  });
  if (analysis.market.closed || analysis.market.modeMismatch || analysis.market.rules.enabled !== true ||
      analysis.market.rules.foundInRaidRequired !== false || !recentlyRetrieved(analysis.market.source,Date.now()) || histories.has(ctx.data)) return;
  const abort = new AbortController();
  const Observer = root.ownerDocument.defaultView.MutationObserver;
  const observer = new Observer(() => { if (!root.isConnected) { abort.abort(); observer.disconnect(); } });
  observer.observe(container,{childList:true});
  enrichDiscountHistory(ctx.data,{signal:abort.signal}).then(extra => {
    if (abort.signal.aborted || !root.isConnected || !Object.keys(extra).length) return;
    histories.set(ctx.data,extra);
    analysis = analyze(ctx);
    updateRestockWatch?.(analysis);
    paint(true);
  }).finally(() => observer.disconnect());
}
