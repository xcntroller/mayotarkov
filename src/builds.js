// Base item IDs are stable across translations and preset name changes.
const featuredPlatforms = [
  '5447a9cd4bdc2dbd208b4567', // M4A1
  '58948c8e86f77409493f7266', // MPX
  '5644bd2b4bdc2d3b4c8b4572', // AK-74N
  '5df8ce05b11454561e39243b', // SR-25
  '5cc82d76e24e8d00134b4b83', // P90
  '5aafa857e5b5b00018480968', // M1A
];

const rankings = {
  recoil: 'Lowest recoil',
  ergo: 'Highest ergonomics',
  price: 'Lowest price',
};

// These are player submissions. Dates and stats come from each linked build record.
const communityGuides = [
  { title: 'm4a1 meta', author: 'peoplehate88', platform: 'M4A1', date: '21 Nov 2026', recoil: 62, ergo: 57,
    slug: 'colt-m4a1-5-56x45-assault-rifle-m4a1-meta' },
  { title: 'Full Ergo', author: 'zyrox39', platform: 'M4A1', date: '1 Dec 2026', recoil: 70, ergo: 97,
    slug: 'colt-m4a1-5-56x45-assault-rifle-full-ergo' },
  { title: 'Meta Mutant', author: 'tarkovkit', platform: 'Mk47', date: '23 Jun 2026', recoil: 65, ergo: 55,
    slug: 'cmmg-mk47-mutant-7-62x39-assault-rifle-meta-mutant' },
];

function renderCommunityGuides() {
  return `<section class="build-guides" aria-labelledby="community-builds-title">
    <header class="build-section-head"><h2 id="community-builds-title">Community meta builds</h2>
      <p>TarkovKit guides <span aria-hidden="true">·</span> Stats checked 2 Dec 2026</p></header>
    <table class="build-guide-table" aria-labelledby="community-builds-title"><thead><tr>
      <th scope="col">Build</th><th scope="col">Platform</th><th scope="col">Vertical recoil</th><th scope="col">Ergonomics</th>
    </tr></thead><tbody>${communityGuides.map(guide => `<tr><th scope="row">
      <a href="https://tarkovkit.com/en/builds/${guide.slug}" aria-label="View ${guide.title} on TarkovKit">${guide.title}</a>
      <span class="build-guide-author">${guide.author} · ${guide.date}</span></th><td>${guide.platform}</td>
      <td>${guide.recoil}</td><td>${guide.ergo}</td></tr>`).join('')}</tbody></table>
  </section>`;
}

let ranking = 'recoil';
let selectedPlatform = '';
const expandedPlatforms = new Set();
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

function priceOf(item) {
  let cheapest = Infinity;
  for (const offer of item.buyOffers ?? []) {
    if (Number.isFinite(offer.price) && offer.price > 0) {
      cheapest = Math.min(cheapest, offer.price);
    }
  }
  return cheapest;
}

function familiesOf(items) {
  const byId = new Map(items.map(item => [item.id, item]));
  const families = new Map();
  for (const item of items) {
    const preset = item.preset;
    if (!preset || !Number.isFinite(preset.recoilVertical) || preset.recoilVertical <= 0 || !Number.isFinite(preset.ergonomics)) continue;
    const base = byId.get(preset.baseItem);
    if (!base?.types?.includes('gun')) continue;
    if (!families.has(base.id)) families.set(base.id, { base, variants: [] });
    families.get(base.id).variants.push({ item, cost: priceOf(item) });
  }
  return [...families.values()]
    .filter(family => family.variants.length > 1)
    .sort((a, b) => a.base.name.localeCompare(b.base.name));
}

function rankVariants(variants) {
  return [...variants].sort((a, b) => {
    const recoil = a.item.preset.recoilVertical - b.item.preset.recoilVertical;
    const ergo = b.item.preset.ergonomics - a.item.preset.ergonomics;
    const cost = Number.isFinite(a.cost) || Number.isFinite(b.cost) ? a.cost - b.cost : 0;
    const tie = a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
    if (ranking === 'ergo') return ergo || recoil || cost || tie;
    if (ranking === 'price') return cost || recoil || ergo || tie;
    return recoil || ergo || cost || tie;
  });
}

function variantName(item, base) {
  // Upstream usually prefixes every variant with the complete base weapon name.
  const suffix = item.name.startsWith(base.name) ? item.name.slice(base.name.length).trim() : '';
  return suffix.replace(/^[\s(“"]+|[\s)”"]+$/g, '') || item.name;
}

function displayedPrice(ctx, cost) {
  return Number.isFinite(cost) ? ctx.formatMoney(cost) : 'No offer';
}

function renderFamily(ctx, { base, variants }) {
  const { esc } = ctx;
  const sorted = rankVariants(variants);
  const { item, cost } = sorted[0];
  const displayName = variantName(item, base);
  const listed = sorted.some(variant => Number.isFinite(variant.cost));
  const image = item.inspectImage || item.image;
  const tabs = sorted.map(variant => `<tr>
    <th scope="row"><button type="button" class="build-item-link" data-build-item="${esc(variant.item.id)}">${esc(variantName(variant.item, base))}</button></th>
    <td>${number.format(variant.item.preset.recoilVertical)}</td><td>${number.format(variant.item.preset.ergonomics)}</td>
    <td>${esc(displayedPrice(ctx, variant.cost))}</td>
  </tr>`).join('');
  return `<article class="build-card">
    <div class="build-image">${image ? `<img loading="lazy" src="${esc(image)}" alt="${esc(item.name)} in-game render">` : ''}</div>
    <div class="build-info">
      <div class="build-family">${esc(base.shortName || base.name)}</div>
      <h3>${esc(displayName)}</h3>
      <dl class="build-stats"><div><dt>Vertical recoil</dt><dd>${number.format(item.preset.recoilVertical)}</dd></div>
        <div><dt>Ergonomics</dt><dd>${number.format(item.preset.ergonomics)}</dd></div>
        <div><dt>Buy price</dt><dd class="build-price">${esc(displayedPrice(ctx, cost))}</dd></div></dl>
      ${ranking === 'price' && !listed ? '<p class="build-note">No purchase price reported for this platform.</p>' : ''}
      <button type="button" class="build-inspect" data-build-item="${esc(item.id)}" aria-label="Inspect preset ${esc(item.name)}">Inspect preset</button>
    </div>
    <details class="build-variants" data-platform="${esc(base.id)}"${expandedPlatforms.has(base.id) ? ' open' : ''}>
      <summary aria-label="Compare ${sorted.length} presets for ${esc(base.name)}">Compare ${sorted.length} presets</summary>
      <div class="build-table-scroll"><table><thead><tr><th scope="col">Preset</th><th scope="col">Recoil</th><th scope="col">Ergo</th><th scope="col">Buy price</th></tr></thead><tbody>${tabs}</tbody></table></div>
    </details>
  </article>`;
}

export function renderBuilds(ctx) {
  const { esc } = ctx;
  const families = familiesOf(ctx.data.items);
  const byPlatform = new Map(families.map(family => [family.base.id, family]));
  const featured = featuredPlatforms.map(id => byPlatform.get(id)).filter(Boolean);
  const selection = byPlatform.get(selectedPlatform);
  const displayed = selection ? [selection] : featured.length ? featured : families.slice(0, 6);
  return `<section class="builds-page">
    <header class="page-heading"><h1>Weapon builds</h1></header>
    ${renderCommunityGuides()}
    <section aria-labelledby="ranked-builds-title"><header class="build-section-head"><h2 id="ranked-builds-title">Ranked game presets</h2></header>
    ${families.length ? `<div class="build-controls">
      <fieldset class="build-ranking"><legend>Rank each platform by</legend><div class="build-options">${Object.entries(rankings).map(([key, label]) => `<button type="button" data-build-rank="${key}" aria-pressed="${ranking === key}">${label}</button>`).join('')}</div></fieldset>
      <label class="build-select-label">Weapon platform<select class="build-select"><option value="">Featured platforms</option>${families.map(({ base }) => `<option value="${esc(base.id)}"${selection?.base.id === base.id ? ' selected' : ''}>${esc(base.name)}</option>`).join('')}</select></label>
    </div>
    <div class="build-grid">${displayed.map(family => renderFamily(ctx, family)).join('')}</div>
    <p class="build-source">Buy prices use the lowest reported flea or trader offer for the complete preset. Trader unlocks may apply.</p>` : '<div class="build-empty">No comparable weapon presets are available in this data set.</div>'}
    </section>
  </section>`;
}

export function bindBuilds(ctx, container) {
  for (const button of container.querySelectorAll('[data-build-rank]')) {
    button.addEventListener('click', () => {
      ranking = button.dataset.buildRank;
      ctx.rerender();
      container.querySelector(`[data-build-rank="${ranking}"]`)?.focus();
    });
  }
  container.querySelector('.build-select')?.addEventListener('change', event => {
    selectedPlatform = event.currentTarget.value;
    ctx.rerender();
    container.querySelector('.build-select')?.focus();
  });
  for (const details of container.querySelectorAll('.build-variants')) {
    details.addEventListener('toggle', () => {
      if (details.open) expandedPlatforms.add(details.dataset.platform);
      else expandedPlatforms.delete(details.dataset.platform);
    });
  }
  for (const button of container.querySelectorAll('[data-build-item]')) {
    button.addEventListener('click', () => ctx.openItem(button.dataset.buildItem));
  }
}
