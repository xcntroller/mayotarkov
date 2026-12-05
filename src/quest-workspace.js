import { esc, icon } from './ui.js';

export const questTabs = {
  overview: 'Task overview',
  storyline: 'Storyline',
  side: 'Side tasks',
  map: 'Quest map',
  keyring: 'Keyring',
  sweep: 'Optimal Next Sweep',
  unlock: 'Plan an unlock',
  events: 'Events',
};

export function questLink(tab, params) {
  const path = tab === 'overview' ? '#quests' : '#quests/' + tab;
  const query = new URLSearchParams(params).toString();
  return query ? path + '?' + query : path;
}

export function questLocation(hash) {
  const [path, query] = hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  if (path === 'quests/items') return { route:'needed-items', tab:'', href:'#needed-items' + (query ? '?' + query : '') };
  if (path === 'maps') return { tab: 'map', href: questLink('map', params) };
  if (path !== 'quests' && !path.startsWith('quests/')) return null;
  let tab = path.slice('quests/'.length) || 'overview';
  const legacyKind = params.get('kind');
  if (path === 'quests' && (legacyKind === 'story' || legacyKind === 'side')) {
    tab = legacyKind === 'story' ? 'storyline' : 'side';
  }
  params.delete('kind');
  if (!Object.hasOwn(questTabs, tab)) tab = 'overview';
  return { tab, href: questLink(tab, params) };
}

export function questHeader(ctx) {
  const tabs = Object.entries(questTabs).map(([id,label]) =>
    `<a href="${questLink(id)}" data-quest-tab="${id}"${ctx.questTab === id ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  return `<header class="quest-workspace-head"><h1>Quests</h1>
    <button type="button" class="quest-character" data-q-profile data-overlay="profile" aria-label="Level ${ctx.state.level} · ${esc(ctx.state.faction || 'Set faction')} · View character profile">
    ${icon('user-round',16)} Level ${ctx.state.level} · ${esc(ctx.state.faction || 'Set faction')} ${icon('chevron-down',13)}</button></header>
    <label class="quest-view-picker"><span>Quest view</span><select data-quest-view>${Object.entries(questTabs).map(([id,label]) => `<option value="${id}"${ctx.questTab === id ? ' selected' : ''}>${label}</option>`).join('')}</select>${icon('chevron-down',15)}</label>
    <nav class="quest-workspace-nav" aria-label="Quest tools">${tabs}</nav>`;
}
