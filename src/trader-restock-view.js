import { esc, formatMoney as money, icon } from './ui.js';
import { fetchTraderRestocks, restockClock, traderRestockGroups, RESTOCK_FRESHNESS } from './trader-restock.js';
import { marketState, quoteStatus } from './stonks-strategies.js';

const scope = ctx => ctx.mode + '/' + (ctx.data.source?.season?.id || '');
const stamp = new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const clockFeeds = new Map();
const panels = new WeakMap();
const retryInterval = 2 * 60_000;

// Keep one refresh state per mode's current season. Rebinding a Stonks view
// after a profile or catalogue edit must neither request duplicate clocks nor
// reset the two-minute automatic retry limit.
function clockFeed(ctx) {
  const key = scope(ctx);
  let feed = clockFeeds.get(ctx.mode);
  if (feed?.key !== key) {
    feed = {key,evidence:null,lastAttempt:-Infinity,inFlight:null,error:''};
    clockFeeds.set(ctx.mode,feed);
  }
  const initial = ctx.data.traderRestocks;
  const market = marketState(ctx,Date.now());
  const valid = initial?.mode === ctx.mode && initial.seasonId === (ctx.mode === 'seasonal' ? market.source.season?.id : null) &&
    Number.isFinite(initial.observedAt) && initial.observedAt <= market.now;
  if (valid && (!feed.evidence || initial.observedAt > feed.evidence.observedAt)) feed.evidence = initial;
  return feed;
}

function elapsed(time) {
  const seconds = Math.max(0,Math.ceil(time / 1000));
  const mins = Math.floor(seconds / 60);
  const hrs = Math.floor(mins / 60);
  return (hrs ? hrs + 'h ' : '') + String(mins % 60).padStart(2,'0') + 'm ' + String(seconds % 60).padStart(2,'0') + 's';
}

export function traderClockLabel(clock,now) {
  if (clock.kind === 'upcoming') return elapsed(clock.time-now);
  if (clock.kind === 'passed') return 'Reported reset passed';
  if (clock.kind === 'stale') return 'Clock update needed';
  return 'Clock unreported';
}

function clockTitle(clock) {
  return Number.isFinite(clock.time) ? 'Provider reset · '+stamp.format(clock.time) : 'No verified reset time';
}

function itemLine(row,detail) {
  return '<li><button type="button" class="st-refresh" data-st-item="'+esc(row.item.id)+'">'+esc(row.item.name)+'</button><small>'+esc(detail)+'</small></li>';
}

function traderCard(group,market,evidence) {
  const {id,name,profits,supplies} = group;
  const clock = restockClock(market,evidence,id);
  const opportunities = [...profits.values()].sort((a,b)=>b.margin-a.margin || a.item.name.localeCompare(b.item.name));
  const needed = [...supplies.values()].sort((a,b)=>Number(b.count != null)-Number(a.count != null) || a.offer.price-b.offer.price || a.item.name.localeCompare(b.item.name));
  return `<article class="st-restock-row" data-restock-trader="${esc(id)}">
    <header><h3>${esc(name)}</h3><div><b data-restock-clock="${esc(id)}" title="${esc(clockTitle(clock))}">${esc(traderClockLabel(clock,market.now))}</b>${clock.time ? '<small>'+esc(stamp.format(clock.time))+'</small>' : ''}</div></header>
    ${opportunities.length ? '<h4>Trader resale · '+opportunities.length+'</h4><ul>'+opportunities.slice(0,3).map(row=>itemLine(row,'+'+money(row.margin)+' per unit · '+quoteStatus(market,row.scan,row.item.lastOfferCount)+' · '+stamp.format(row.scan))).join('')+'</ul>' : ''}
    ${needed.length ? '<h4>Quest / sweep supplies · '+needed.length+'</h4><ul>'+needed.slice(0,4).map(row=>itemLine(row,
      money(row.offer.price)+' each · '+(row.count != null ? row.count+' uncovered in journal · ' : '')+row.label+' · '+quoteStatus(market,market.feedTime,2)+' · '+stamp.format(market.feedTime))).join('')+'</ul>' : ''}
    ${!opportunities.length && !needed.length ? '<small>No matching unlocked offers in this catalogue.</small>' : ''}
  </article>`;
}

export function renderTraderRestockWatch() {
  return `<details class="st-method st-restock" data-trader-restock-watch><summary>${icon('clock',15)} Trader restock watch</summary>
    <div class="st-restock-head"><p data-restock-source role="status">Open to check the trader clocks.</p><button type="button" class="btn" data-restock-refresh>Refresh timers</button></div>
    <p class="st-restock-note">Reset times are reported by tarkov.dev. Stock and your remaining purchase limit are unknown. Prices use the current journal catalogue. Quest items require an ordinary, purchasable copy; check your stash, gear and listing availability.</p>
    <div data-restock-results></div>
    </details>`;
}

export function refreshTraderRestockClocks(document,now) {
  if (document.hidden) return;
  for (const panel of document.querySelectorAll('[data-trader-restock-watch][open]')) panels.get(panel)?.tick(now);
}

export function bindTraderRestockWatch(ctx,root,analysis) {
  const panel = root.querySelector('[data-trader-restock-watch]');
  if (!panel) return;
  const status = panel.querySelector('[data-restock-source]');
  const button = panel.querySelector('[data-restock-refresh]');
  const results = panel.querySelector('[data-restock-results]');
  const feed = clockFeed(ctx);
  let groups, watchedRequest;
  function paint(now) {
    const active = results.contains(root.ownerDocument.activeElement) ? root.ownerDocument.activeElement : null;
    const activeId = active?.dataset.stItem;
    const activeTrader = active?.closest('[data-restock-trader]')?.dataset.restockTrader;
    const market = marketState(ctx,now);
    const evidence = feed.evidence;
    const ordered = (groups ||= traderRestockGroups(ctx,analysis,now)).map(group=>({group,clock:restockClock(market,evidence,group.id)}));
    const due = row => row.clock.kind === 'upcoming' ? row.clock.time : Infinity;
    ordered.sort((a,b)=>due(a)-due(b) || a.group.name.localeCompare(b.group.name));
    if (market.closed || market.modeMismatch) results.innerHTML = '<p>Current trader clocks are unavailable for this character.</p>';
    else results.innerHTML = ordered.length ? ordered.map(row=>traderCard(row.group,market,evidence)).join('')
      : '<p>No accessible trader catalogue.</p>';
    if (activeId && activeTrader) {
      const card = [...results.querySelectorAll('[data-restock-trader]')].find(row=>row.dataset.restockTrader===activeTrader);
      const replacement = [...(card?.querySelectorAll('[data-st-item]') || [])].find(item=>item.dataset.stItem===activeId);
      (replacement || panel.querySelector('summary')).focus({preventScroll:true});
    }
    tick(now,false);
  }
  function tick(now,auto = true) {
    const market = marketState(ctx,now);
    const evidence = feed.evidence;
    const loading = Boolean(feed.inFlight);
    if (loading && watchedRequest !== feed.inFlight) {
      watchedRequest = feed.inFlight;
      watchedRequest.then(() => {
        if (panel.isConnected && panel.open) paint(Date.now());
      });
    }
    const active = !market.closed && !market.modeMismatch;
    for (const el of panel.querySelectorAll('[data-restock-clock]')) {
      const clock = restockClock(market,evidence,el.dataset.restockClock);
      const label = traderClockLabel(clock,now);
      if (el.textContent !== label) el.textContent = label;
      el.title = clockTitle(clock);
    }
    const validDate = Number.isFinite(evidence?.observedAt) && evidence.observedAt <= now && evidence.mode === ctx.mode && evidence.seasonId === (ctx.mode === 'seasonal' ? ctx.data.source?.season?.id : null);
    const fresh = validDate && now-evidence.observedAt <= RESTOCK_FRESHNESS;
    const note = market.closed ? 'Season archive · clocks inactive.' : loading ? 'Refreshing trader clocks…' : [
      validDate ? 'Provider observation · '+stamp.format(evidence.observedAt) : 'No dated trader clock feed.',
      !fresh && validDate ? 'Refresh for current clocks.' : '',
      feed.error,
    ].filter(Boolean).join(' ');
    if (status.textContent !== note) status.textContent = note;
    button.disabled = loading || !active;
    const elapsedClock = panel.querySelectorAll('[data-restock-clock]').length &&
      [...panel.querySelectorAll('[data-restock-clock]')].some(el=>restockClock(market,evidence,el.dataset.restockClock).kind === 'passed');
    if (auto && active && panel.open && panel.isConnected && !loading && (!fresh || elapsedClock) && now-feed.lastAttempt >= retryInterval) {
      void request(now);
    }
  }
  function request(now) {
    const market = marketState(ctx,now);
    if (feed.inFlight || market.closed || market.modeMismatch) return;
    feed.lastAttempt = now;
    feed.error = '';
    feed.inFlight = fetchTraderRestocks(ctx.data).then(next => {
      if (!feed.evidence || next.observedAt >= feed.evidence.observedAt) feed.evidence = next;
    }).catch(() => {
      feed.error = 'Could not refresh; displaying dated observations only.';
    }).finally(() => { feed.inFlight = null; });
    tick(now,false);
  }
  panel.addEventListener('toggle',() => {
    if (!panel.open) return;
    paint(Date.now());
    tick(Date.now());
  });
  button.addEventListener('click',()=>void request(Date.now()));
  panels.set(panel,{tick});
  if (panel.open) { paint(Date.now()); tick(Date.now()); }
  return next => {
    analysis = next;
    groups = null;
    if (panel.open) paint(Date.now());
  };
}
