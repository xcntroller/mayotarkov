import { esc, icon, formatMoney, thumb } from './ui.js';

function sectionHead(title, count, route, link) {
  return `<header class="journal-heading"><h2>${title}${count != null ? `<sup aria-label="${count} total">${count}</sup>` : ''}</h2><a href="#${route}">${link}</a></header>`;
}

function empty(text, route, label) {
  return `<div class="overview-empty"><p>${text}</p><a href="#${route}">${label}</a></div>`;
}

function questRow(quest, state) {
  const objectives = quest.objectives.filter(o => !o.optional);
  const checked = state.completedObjectives[quest.id] || [];
  const count = objectives.filter(o => checked.includes(o.id)).length;
  return `<li><button class="journal-quest" data-open-quest="${esc(quest.id)}">
    ${thumb(quest.traderImage, '', 'trader')}
    <span class="quest-body"><strong>${esc(quest.name)}</strong><small>${esc(quest.trader)}<i>·</i>${esc(quest.map || 'Any location')}</small></span>
    <span class="quest-progress" aria-label="${count} of ${objectives.length} objectives"><span>${count}<i> / </i>${objectives.length}</span><progress max="${objectives.length || 1}" value="${count}" aria-label="Objectives completed"></progress></span>
  </button></li>`;
}

function itemRow(item) {
  const change = item.change;
  const dir = change > 0 ? 'up' : change < 0 ? 'down' : '';
  const percent = Number.isFinite(change) ? new Intl.NumberFormat('en-US', {maximumFractionDigits:2,signDisplay:'exceptZero'}).format(change) + '%' : '—';
  return `<tr><th scope="row"><button class="market-item" data-open-item="${esc(item.id)}">${thumb(item.image, '')}<span>${esc(item.name)}</span></button></th>
    <td>${formatMoney(item.price)}</td><td class="change ${dir}">${percent}</td></tr>`;
}

function craftRow(craft) {
  return `<tr><th scope="row"><a href="#crafts">${thumb(craft.image, '')}<strong>${esc(craft.name)}</strong></a></th>
    <td>${esc(craft.station)} <small>Lv. ${esc(craft.level)}</small></td>
    <td>${Math.ceil(craft.duration / 60).toLocaleString('en-US')} min</td><td class="change up">+${formatMoney(craft.profitPerHour)}</td></tr>`;
}

export function renderOverview({data, state}) {
  const tracked = state.trackedQuests.map(id => data.quests.find(q => q.id === id)).filter(q => q && !state.completedQuests.includes(q.id));
  const watch = state.watchlist.map(id => data.items.find(i => i.id === id)).filter(Boolean);
  const profitable = data.crafts.filter(c => c.profitPerHour > 0).sort((a,b) => b.profitPerHour - a.profitPerHour);
  const date = new Intl.DateTimeFormat('en-GB',{weekday:'long', day:'numeric', month:'long', year:'numeric'}).format(new Date());
  return `<header class="journal-cover" aria-labelledby="journal-title">
    <div class="journal-copy"><p class="journal-date">${esc(date)}</p>
    <h1 id="journal-title">Raid <em>journal</em></h1>
    <a class="map-link" href="#maps">${icon('map',17)} Open quest map</a></div>
    <span class="photo-caption">${icon('map-pin',14)} Ground Zero</span>
  </header>
  <div class="journal-spread">
    <section class="quest-column">${sectionHead('Tracked quests',tracked.length,'quests','Quest tracker')}
      <ul class="journal-quest-list">${tracked.slice(0,4).map(q => questRow(q,state)).join('')}</ul>
      ${tracked.length ? '' : empty('No quests tracked.','quests','Choose a quest')}
      ${state.completedQuests.length ? `<p class="completed-note">${icon('check',14)} ${state.completedQuests.length} ${state.completedQuests.length === 1 ? 'quest' : 'quests'} completed</p>` : ''}
    </section>
    <section class="market-column">${sectionHead('Flea watchlist',watch.length,'market','Flea market')}
      ${watch.length ? `<table class="journal-market"><thead><tr><th scope="col">Item</th><th scope="col">Price</th><th scope="col">48h change</th></tr></thead><tbody>${watch.slice(0,5).map(itemRow).join('')}</tbody></table>` : empty('Your watchlist is empty.','market','Choose an item')}</section>
  </div>
  <section class="craft-ledger">${sectionHead('Profitable crafts',profitable.length,'crafts','Craft calculator')}
    ${profitable.length ? `<div class="ledger-scroll"><table><thead><tr><th scope="col">Product</th><th scope="col">Station</th><th scope="col">Duration</th><th scope="col">Profit / hr</th></tr></thead><tbody>${profitable.slice(0,3).map(craftRow).join('')}</tbody></table></div>` : empty('No profitable recipes at current prices.','crafts','Browse crafts')}
  </section>`;
}
