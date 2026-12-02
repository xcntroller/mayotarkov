const PAGE_SIZE = 24;
const filters = {
  market: { query: '', category: '', sort: 'name', watched: false, page: 0 },
  items: { query: '', category: '', sort: 'name', watched: false, page: 0 },
  crafts: { query: '', station: '', sort: 'profitPerHour', profitable: true, page: 0 },
  cultist: { query: '', target: 400000 },
};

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
const fleaPrice = item => fleaAllowed(item) && positive(item.price) ? item.price : null;

function image(ctx, item, extra = '') {
  return `<span class="ec-image ${extra}">${item?.image ? `<img loading="lazy" src="${ctx.esc(item.image)}" alt="">` : ctx.icon('package', 20)}</span>`;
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
function empty(title, detail) {
  return `<div class="ec-empty"><strong>${title}</strong><p>${detail}</p></div>`;
}
function questUnlock(ctx, id) {
  if (!id) return '';
  const name = ctx.data.quests?.find(quest => quest.id === id)?.name;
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
  return `<button type="button" class="ec-watch ${active ? 'is-on' : ''}"${ctx.readOnly ? ' disabled' : ''} data-econ-watch="${ctx.esc(item.id)}" aria-label="Watch ${ctx.esc(item.name)}" title="${active ? 'Remove from' : 'Add to'} watchlist" aria-pressed="${active}">${ctx.icon('star', 17)}</button>`;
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
function catalogResults(ctx) {
  const f = filters[ctx.route];
  const market = ctx.route === 'market';
  const query = f.query.trim().toLowerCase();
  const watch = new Set(ctx.state.watchlist);
  const items = ctx.data.items.filter(item => (!f.watched || watch.has(item.id)) && (!f.category || item.category === f.category) && (!query || `${item.name} ${item.shortName}`.toLowerCase().includes(query)) && (!market || fleaAllowed(item)));
  items.sort((a, b) => {
    if (f.sort === 'priceHigh') return compared(fleaPrice(a), fleaPrice(b));
    if (f.sort === 'priceLow') return compared(fleaPrice(a), fleaPrice(b), 1);
    if (f.sort === 'change') return compared(a.change, b.change);
    return a.name.localeCompare(b.name);
  });
  const paged = pageSlice(ctx, items);
  if (!paged.length) return empty('No matching items', f.watched ? 'Star an item to add it to your watchlist, or adjust the filters.' : 'Try a different search or category.');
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
          <tr><th>Item</th><th>Latest flea low</th><th>24h average</th><th>48h change</th><th><span class="ec-sr">Watch</span></th>
          </tr></thead>
        <tbody>${paged.map(item => `
          <tr><td>${itemButton(ctx, item)}</td><td class="mono" data-label="Latest flea low">${money(ctx, fleaPrice(item))}</td><td class="mono" data-label="24h average">${money(ctx, positive(item.averagePrice) ? item.averagePrice : null)}</td>
            <td class="mono" data-label="48h change">${change(item.change)}</td><td>${watchButton(ctx, item)}</td></tr>`).join('')}</tbody></table>
    </div>${pagination(ctx, items.length, 'items')}`;
}
function catalog(ctx) {
  const f = filters[ctx.route];
  const market = ctx.route === 'market';
  const categories = [...new Set(ctx.data.items.filter(i => !market || fleaAllowed(i)).map(i => i.category).filter(Boolean))].sort();
  return `${pageHeader(market ? 'Flea market' : 'Item database')}
    <div class="ec-index">
      <div class="ec-toolbar">${search(ctx, 'Search items…')}${select(ctx, 'category', 'Category', [['', 'All categories'], ...categories.map(c => [c,c])], f.category)}${select(ctx, 'sort', 'Sort items', [['name', 'Name A–Z'], ['priceHigh', 'Highest price'], ['priceLow', 'Lowest price'], ['change', 'Largest gain']], f.sort)}
        <button type="button" class="ec-chip ${f.watched ? 'is-on' : ''}" data-ec-toggle="watched" aria-pressed="${f.watched}">${ctx.icon('star', 15)}Watchlist</button>
      </div>
      <div data-ec-results>${catalogResults(ctx)}</div></div>`;
}
export function renderItem(ctx, id) {
  const item = ctx.data.items.find(i => i.id === id);
  if (!item) return empty('Item unavailable', 'This item is missing from the current data.');
  const offers = (list, title) => {
    const rows = (list || []).filter(o => !/flea/i.test(o.vendor) && positive(o.price));
    return `
      <section class="ec-offers"><h3>${title}</h3>${rows.length ? rows.map(o => `
        <div><span>${ctx.esc(o.vendor)}${o.level ? ` <small>LL${ctx.esc(String(o.level))}</small>` : ''}${o.taskUnlock ? `<small class="ec-unlock">${questUnlock(ctx, o.taskUnlock)}</small>` : ''}</span><b class="mono">${money(ctx, o.price)}</b>
        </div>`).join('') : '<p>No trader quotes available.</p>'}</section>`;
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
      <dl class="ec-metrics">${[['Flea price', fleaAllowed(item) ? money(ctx, fleaPrice(item)) : 'Restricted'], ['24h average', money(ctx, fleaAllowed(item) && positive(item.averagePrice) ? item.averagePrice : null)], ['48h change', fleaAllowed(item) ? change(item.change) : '—'], ['Base value', money(ctx, item.basePrice)], ['Dimensions', `${item.width ?? '—'} × ${item.height ?? '—'}`], ['Weight', missing(item.weight) ? '—' : `${item.weight} kg`]].map(([k,v]) => `
        <div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
      <div class="ec-offer-grid">${offers(item.buyOffers, 'Buy from traders')}${offers(item.sellOffers, 'Sell to traders')}
      </div>${presetParts(ctx, item)}${quoteTime ? `<p class="ec-note">Last flea scan · ${ctx.esc(quoteTime)}</p>` : ''}<a class="ec-source" href="${url}" target="_blank" rel="noopener noreferrer">View item on tarkov.dev</a>
    </div>`;
}
function duration(seconds) {
  if (!positive(seconds)) return '—';
  const mins = Math.ceil(seconds / 60);
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
function craftResults(ctx) {
  const f = filters.crafts;
  const q = f.query.trim().toLowerCase();
  const rows = ctx.data.crafts.filter(c => (!q || c.name.toLowerCase().includes(q) || c.inputs.some(i => i.name.toLowerCase().includes(q))) && (!f.station || c.station === f.station) && (!f.profitable || c.profit > 0));
  rows.sort((a,b) => compared(a[f.sort], b[f.sort], f.sort === 'duration' ? 1 : -1));
  if (!rows.length) return empty('No matching crafts', 'Change the station or search, or include crafts without a positive margin.');
  const paged = pageSlice(ctx, rows);
  return `
    <div class="ec-craft-list"><div class="ec-craft-columns" aria-hidden="true"><span>Output</span><span>Per craft</span><span>Per hour</span></div>${paged.map(c => `
      <details class="ec-craft">
        <summary>${image(ctx, c)}<span class="ec-craft-title"><strong>${ctx.esc(c.name)}${c.count > 1 ? ` ×${c.count}` : ''}</strong><small>${ctx.esc(c.station)} · Level ${c.level} · ${duration(c.duration)}</small></span><span class="ec-profit ${signClass(c.profit)}"><span class="ec-value-label">Per craft</span>${signedMoney(ctx, c.profit)}</span><span class="ec-profit"><span class="ec-value-label">Per hour</span>${money(ctx, c.profitPerHour)}</span><span class="ec-caret" aria-hidden="true"></span>
        </summary>
        <div class="ec-craft-details">
          <div><h3>Ingredients</h3>${c.inputs.map(i => `
            <div class="ec-ingredient"><button type="button" data-ec-item="${ctx.esc(i.itemId)}">${ctx.esc(i.name)}</button><small>${i.tool ? 'Reusable tool' : `×${i.count}`}</small>
            </div>`).join('')}</div>
          <div><h3>Craft estimate</h3>${c.taskUnlock ? `<p class="ec-note">${questUnlock(ctx, c.taskUnlock)}</p>` : ''}
            <div class="ec-ingredient"><span>Ingredient cost</span><strong class="mono">${money(ctx, c.cost)}</strong></div>
            <div class="ec-ingredient"><span>Sale proceeds${c.saleVendor ? ` · ${ctx.esc(c.saleVendor)}` : ''}</span><strong class="mono">${money(ctx, c.revenue)}</strong>
            </div><button class="ec-source" type="button" data-ec-item="${ctx.esc(c.itemId)}">View output item</button></div>
        </div></details>`).join('')}</div>${pagination(ctx, rows.length, 'crafts')}`;
}
function crafts(ctx) {
  const f = filters.crafts;
  const stations = [...new Set(ctx.data.crafts.map(c => c.station).filter(Boolean))].sort();
  return `${pageHeader('Hideout crafts')}
    <div class="ec-index">
      <div class="ec-toolbar">${search(ctx, 'Search crafts or ingredients…')}${select(ctx, 'station', 'Station', [['', 'All stations'], ...stations.map(s => [s,s])], f.station)}${select(ctx, 'sort', 'Sort crafts', [['profitPerHour', 'Profit per hour'], ['profit', 'Total profit'], ['duration', 'Shortest time']], f.sort)}
        <button type="button" class="ec-chip ${f.profitable ? 'is-on' : ''}" aria-pressed="${f.profitable}" data-ec-toggle="profitable">Profitable only</button>
      </div>
      <div data-ec-results>${craftResults(ctx)}</div></div><p class="ec-note">Costs use the lowest quoted purchase price for each consumed ingredient. Proceeds use the higher of trader payout and flea sale after the base fee. Estimates exclude reusable tools, fuel, and skill or Intelligence Center bonuses. Trader offers depend on unlocks.</p>`;
}
function purchase(item) {
  const quotes = [fleaPrice(item), ...(item.buyOffers || []).filter(o => !/flea/i.test(o.vendor)).map(o => o.price)].filter(positive);
  return quotes.length ? Math.min(...quotes) : null;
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
    <div class="ec-offering-picks">${rows.map(item => `<button type="button" class="ec-pick"${ctx.readOnly ? ' disabled' : ''} data-ec-add="${ctx.esc(item.id)}">${image(ctx, item)}<span><strong>${ctx.esc(item.shortName)}</strong><small>${money(ctx, item.basePrice)} base</small></span>${ctx.icon('plus', 15)}</button>`).join('')}
    </div>`;
}
function cultist(ctx) {
  const target = filters.cultist.target;
  const bySlug = new Map(ctx.data.items.map(i => [i.slug, i]));
  const candidates = plannerCandidates(ctx);
  const ids = savedOfferingIds(ctx, candidates);
  const selected = ids.map(id => candidates.find(i => i.id === id)).filter(Boolean);
  const total = selected.reduce((sum, i) => sum + i.basePrice, 0);
  const cost = selected.every(i => positive(purchase(i))) ? selected.reduce((sum, i) => sum + purchase(i), 0) : null;
  const suggestions = candidates.map(item => ({ item, count: Math.ceil(target / item.basePrice), price: purchase(item) })).filter(s => s.count <= 5 && positive(s.price)).sort((a,b) => a.price * a.count - b.price * b.count).slice(0, 3);
  const trades = FIXED_RECIPES.map(([input, output]) => ({ input: bySlug.get(input), output: bySlug.get(output) })).filter(t => t.input && t.output).map(t => {
    const cost = purchase(t.input), proceeds = traderReturn(t.output);
    return { ...t, cost, proceeds, margin: positive(cost) && positive(proceeds) ? proceeds - cost : null };
  }).sort((a,b) => compared(a.margin,b.margin));
  const slot = (item, index) => item ? `<button type="button" class="ec-slot filled"${ctx.readOnly ? ' disabled' : ''} data-ec-remove="${index}" aria-label="Remove ${ctx.esc(item.name)} from slot ${index + 1}"><small>Slot ${index + 1}</small>${image(ctx, item)}<b>${ctx.esc(item.shortName)}</b><span aria-hidden="true">×</span></button>` : `
    <div class="ec-slot"><small>Slot ${index + 1}</small><span class="ec-slot-plus">+</span><b>Empty</b></div>`;
  return `${pageHeader('Cultist circle')}
    <div class="ec-circle-grid">
      <section class="ec-section">
        <div class="ec-section-heading"><h2>Offering planner</h2>${select(ctx, 'target', 'Sacrifice target', [[350001, 'Rare item target'], [400000, 'Quest item target']], target)}
        </div>
        <div class="ec-slots">${Array.from({length:5}, (_,i) => slot(selected[i], i)).join('')}</div>
        <dl class="ec-metrics">
          <div><dt>Base value</dt><dd>${money(ctx, total)}</dd></div>
          <div><dt>Remaining to target</dt><dd class="${total >= target ? 'ec-up' : ''}">${money(ctx, Math.max(0, target-total))}</dd>
          </div>
          <div><dt>Acquisition cost</dt><dd>${money(ctx, cost)}</dd></div></dl><p class="ec-note">${target === 400000 ? 'At ₽400,000 base value, the 6-hour quest or hideout reward has a 25% chance. Other rolls take 14 hours.' : 'At ₽350,001 base value, a 14-hour sacrifice can return rare items.'} Estimates assume full-condition items and no amulet.</p>${search(ctx, 'Search suggested offerings…')}
        <div data-ec-results>${plannerSearch(ctx, selected.length >= 5)}</div></section>
      <section class="ec-section ec-recommendations"><h2>Low-cost offerings</h2><p class="ec-note">Lowest acquisition costs among the suggested single-item combinations that reach your target.</p>
        <div class="ec-suggestion-list">${suggestions.length ? suggestions.map(s => `<button type="button" class="ec-suggestion"${ctx.readOnly ? ' disabled' : ''} data-ec-use="${ctx.esc(s.item.id)}" data-ec-count="${s.count}" title="Use this combination in the planner">${image(ctx,s.item)}<span><strong>${s.count} × ${ctx.esc(s.item.shortName)}</strong><small>${money(ctx, s.count*s.item.basePrice)} base</small></span><b>${money(ctx,s.count*s.price)}</b></button>`).join('') : empty('No priced combinations', 'Current quotes do not cover a suggested offering.')}
        </div><p class="ec-note">Random reward values vary. Compare the cost of reaching a tier before committing items.</p>
        <a class="ec-source" href="${WIKI}" target="_blank" rel="noopener noreferrer">Cultist Circle mechanics</a></section>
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
  const f = filters[ctx.route];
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
    if (!f || !key || !(key in f)) return;
    f[key] = key === 'target' ? Number(event.target.value) : event.target.value;
    f.page = 0;
    ctx.rerender();
  }, opts);
  container.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || !container.contains(button)) return;
    const d = button.dataset;
    if ('econWatch' in d) {
      const watchlist = ctx.state.watchlist || [];
      ctx.update({watchlist: watchlist.includes(d.econWatch) ? watchlist.filter(id => id !== d.econWatch) : [...watchlist, d.econWatch]});
    } else if (d.ecItem) ctx.openItem(d.ecItem);
    else if (d.ecPage && f) {
      f.page = Math.max(0, f.page + Number(d.ecPage));
      ctx.rerender();
      document.querySelector('.ec-toolbar')?.scrollIntoView({block: 'nearest'});
    } else if (d.ecToggle && f && d.ecToggle in f) {
      f[d.ecToggle] = !f[d.ecToggle]; f.page = 0; ctx.rerender();
    } else if (ctx.route === 'cultist') {
      const ids = savedOfferingIds(ctx, plannerCandidates(ctx));
      if (d.ecAdd && ids.length < 5) ctx.update({cultistSlots: [...ids, d.ecAdd]});
      else if ('ecRemove' in d) ctx.update({cultistSlots: ids.filter((_, i) => i !== Number(d.ecRemove))});
      else if (d.ecUse) ctx.update({cultistSlots: Array(Number(d.ecCount)).fill(d.ecUse)});
    }
  }, opts);
}
