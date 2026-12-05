const publishers = {
  'escapefromtarkov.fandom.com':'Tarkov Wiki', 'tarkovforge.com':'Tarkov Forge',
  'tarkov.aquapado.com':'Tarkov Guide', 'tarkov.help':'Tarkov Help',
  'steamcommunity.com':'Steam', 'store.steampowered.com':'Steam',
};

export function referenceUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

function providerFeed(url) {
  return url.hostname === 'json.tarkov.dev' && /^\/(?:regular|pve|pvp-season)\/(?:items|tasks|traders|barters|crafts|hideout|maps|season)\/?$/.test(url.pathname)
    || url.hostname === 'tarkovtracker.org' && /^\/api\/tarkov\/(?:editions|tasks-core)\/?$/.test(url.pathname);
}

function referenceLabel(url) {
  const host = url.hostname.replace(/^www\./, '');
  const slug = url.pathname.split('/').filter(Boolean).at(-1) || '';
  let title = slug;
  try { title = decodeURIComponent(slug); } catch { /* Keep malformed slugs readable. */ }
  title = title.replace(/[_-]/g, ' ');
  if (host === 'steamcommunity.com' && url.pathname.includes('/announcements/detail/')) return 'Battlestate Games announcement on Steam';
  if (!title) return publishers[host] || host;
  return title.charAt(0).toUpperCase() + title.slice(1) + ' · ' + (publishers[host] || host);
}

// Generic feeds live in Sources & data. Keep specific guides and evidence beside the quest.
export function questReferenceLinks(ctx, sources, primary) {
  const primaryUrl = referenceUrl(primary);
  const links = [...new Set(sources.map(referenceUrl))].filter(href => href && href !== primaryUrl)
    .map(href => new URL(href)).filter(url => !providerFeed(url));
  return links.length ? '<ul class="q-choice-sources">' + links.map(url =>
    `<li><a href="${ctx.esc(url.href)}" target="_blank" rel="noopener noreferrer">${ctx.esc(referenceLabel(url))}</a></li>`).join('') + '</ul>' : '';
}
