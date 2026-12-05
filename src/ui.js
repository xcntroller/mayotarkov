const aliases = { ammo:'package', squad:'user-round', modifiers:'list-checks', companion:'binoculars', hideout: 'factory', 'needed-items': 'list-checks', dashboard: 'book-open', maps: 'map', quests: 'clipboard-list', skills: 'activity', market: 'shopping-cart', stonks: 'trending-up', items: 'package', crafts: 'hammer', cultist: 'circle-dot' };
export const routes = {
  dashboard: 'Raid journal', squad:'Squad', companion:'Desktop companion', maps: 'Quest map', quests: 'Quests', skills: 'Skills', market: 'Flea market', stonks:'Stonks',
  modifiers:'Season modifiers', hideout: 'Hideout', 'needed-items': 'Needed items', items: 'Item database', ammo:'Ammo reference', crafts: 'Craft calculator', cultist: 'Cultist circle'
};
export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export const icon = (name, size = 18) => `<svg class="icon" width="${Number(size)}" height="${Number(size)}" aria-hidden="true" focusable="false"><use href="/icons/lucide.svg#${esc(aliases[name] || name)}"></use></svg>`;
const currency = new Intl.NumberFormat('en-US', {maximumFractionDigits:0});
export const formatMoney = value => Number.isFinite(value) ? `₽${currency.format(value)}` : '—';
export const raidClockRate = 7;
export function raidClockSlots(date = Date.now()) {
  // Tarkov uses a 7× clock, anchored to UTC+3, with raid times 12 hours apart.
  const raid = new Date(date * raidClockRate + 3 * 3600000);
  const hh = raid.getUTCHours();
  const fraction = (raid.getUTCMinutes() * 60000 + raid.getUTCSeconds() * 1000 + raid.getUTCMilliseconds()) / 3600000;
  const mm = String(raid.getUTCMinutes()).padStart(2, '0');
  return [hh, (hh + 12) % 24].map(h => ({hour:h + fraction, time: `${String(h).padStart(2, '0')}:${mm}`, icon: h >= 6 && h < 18 ? 'sun' : 'moon'}));
}
export function clockTimes(date = Date.now()) {
  return raidClockSlots(date).map(({time,icon}) => ({time,icon}));
}
export function thumb(url, label, cls = '') {
  return `<span class="thumb ${cls}">${icon(cls === 'trader' ? 'user-round' : 'package', 19)}${url ? `<img src="${esc(url)}" alt="${esc(label)}" loading="lazy">` : ''}</span>`;
}
