import { esc, icon, formatMoney, thumb } from './ui.js';

function sectionHead(iconName, title, route, link) {
  return `<div class="dash-panel-head"><h2>${icon(iconName,20)}${title}</h2><a class="section-link" href="#${route}">${link}${icon('chevron-right',14)}</a></div>`;
}

function metric(route, iconName, color, label, value, note) {
  return `<a class="metric" href="#${route}">
    <div class="metric-top"><span class="metric-icon ${color}">${icon(iconName,17)}</span><span>${label}</span></div>
    <div class="metric-bottom"><strong>${value}</strong><span>${note}</span></div></a>`;
}

function empty(text, route, label) {
  return `<div class="overview-empty"><p>${text}</p><a class="btn" href="#${route}">${label}</a></div>`;
}

function questRow(quest, state) {
  const objectives = quest.objectives.filter(o => !o.optional);
  const checked = state.completedObjectives[quest.id] || [];
  const count = objectives.filter(o => checked.includes(o.id)).length;
  return `<button class="dash-quest" data-open-quest="${esc(quest.id)}">
    ${thumb(quest.traderImage, quest.trader, 'trader')}
    <span class="quest-body"><strong>${esc(quest.name)}</strong><small>${esc(quest.trader)}<i>·</i>${esc(quest.map || 'Any location')}</small></span>
    <span class="quest-progress" aria-label="${count} of ${objectives.length} objectives"><span>${count}<i> / </i>${objectives.length}</span><span class="progress-rail"><b style="width:${objectives.length ? count / objectives.length * 100 : 0}%"></b></span></span></button>`;
}

function itemRow(item) {
  const change = item.change;
  const dir = change > 0 ? 'up' : change < 0 ? 'down' : '';
  return `<tr><td><button class="market-item" data-open-item="${esc(item.id)}">${thumb(item.image, '')}<span>${esc(item.shortName && item.name.length > 27 ? item.shortName : item.name)}</span></button></td>
    <td>${formatMoney(item.price)}</td><td><span class="change ${dir}">${dir ? icon(dir === 'up' ? 'arrow-up-right' : 'arrow-down-right',13) : ''}${Number.isFinite(change) ? Math.abs(change).toLocaleString('en-US', {maximumFractionDigits:1})+'%' : '—'}</span></td></tr>`;
}

export function renderOverview({data, state}) {
  const {items, quests, crafts} = data;
  const tracked = state.trackedQuests.map(id => quests.find(q => q.id === id)).filter(q => q && !state.completedQuests.includes(q.id));
  const watch = state.watchlist.map(id => items.find(i => i.id === id)).filter(Boolean);
  const profitable = crafts.filter(c => c.profitPerHour > 0).sort((a,b) => b.profitPerHour - a.profitPerHour);
  const skills = Object.values(state.skillLevels).filter(n => n > 0).length;
  const date = new Intl.DateTimeFormat('en-US',{weekday:'short', day:'2-digit', month:'short', year:'numeric'}).format(new Date());
  return `<section class="hero" aria-labelledby="dashboard-title">
    <div class="hero-copy"><div class="hero-kicker"><span></span>OPERATIONS CENTER</div>
    <h1 id="dashboard-title">RAID DASHBOARD</h1>
    <p>Your quests, market intel, and hideout at a glance.</p>
    <div class="hero-date">${icon('calendar',14)} ${esc(date)}</div></div>
    <span class="location-tag">${icon('map-pin',14)} CUSTOMS</span>
  </section>
  <section class="summary" aria-label="At a glance"><div class="section-caption"><h2><i></i>At a glance</h2><span class="mode-label"><b></b> PVP MODE</span></div>
    <div class="metrics">
    ${metric('quests','clipboard-list','gold','Active quests',tracked.length,'tracked quests')}
    ${metric('market','trending-up','sage','Flea watchlist',watch.length,'watched items')}
    ${metric('crafts','hammer','copper','Profitable crafts',profitable.length,'available recipes')}
    ${metric('skills','activity','blue','Skill progress',skills,'leveled skills')}
    </div>
  </section>
  <div class="dash-grid">
    <section class="dash-panel">${sectionHead('clipboard-list','Tracked quests','quests','All quests')}
      <div class="quest-subline"><span>QUEST / TRADER</span><span>OBJECTIVES</span></div>
      <div class="quest-rows">${tracked.slice(0,3).map(q => questRow(q,state)).join('') || empty('No active quests tracked.','quests','Track a quest')}</div>
      <div class="panel-foot">${icon('circle-check',14)}${state.completedQuests.length} ${state.completedQuests.length === 1 ? 'quest' : 'quests'} completed</div>
    </section>
    <section class="dash-panel">${sectionHead('trending-up','Flea watchlist','market','Open market')}
    ${watch.length ? `<table class="dash-market"><thead><tr><th>ITEM</th><th>FLEA PRICE</th><th>48H</th></tr></thead><tbody>${watch.slice(0,4).map(itemRow).join('')}</tbody></table>` : empty('Your watchlist is empty.','market','Browse market')}</section>
  </div>
  <section class="dash-panel crafts-panel">${sectionHead('hammer','Top hideout crafts','crafts','All crafts')}
    <div class="top-crafts">${profitable.slice(0,3).map(c => `<a href="#crafts" class="craft-preview">${thumb(c.image,'')}<div><strong>${esc(c.name)}</strong><span>${esc(c.station)} · Lv. ${esc(c.level)}</span></div><b>+${formatMoney(c.profitPerHour)}<small>/hr</small></b></a>`).join('') || empty('No profitable crafts at the current prices.','crafts','Browse crafts')}</div>
  </section>`;
}
