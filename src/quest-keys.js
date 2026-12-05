import { objectiveKeyEvidence, questMapLayout } from './quest-access.js';
import { objectiveMapNames } from './objective-maps.js';

// A grant belongs to one acceptance. Spending or losing its key must survive
// reloads, reopening a quest, and re-importing the same log notification.
export function questKeyGrants(quests, state) {
  const received = new Set(state.receivedQuestKeys);
  const owned = new Set(state.ownedKeys);
  const accepted = new Set([...(state.activeQuests || []), ...(state.completedQuests || [])]);
  let changed = false;
  for (const q of quests) {
    if (!q.startingKeys?.length || !accepted.has(q.id) || received.has(q.id)) continue;
    if (['USEC','BEAR'].includes(q.faction) && state.faction && q.faction !== state.faction) continue;
    for (const id of q.startingKeys) owned.add(id);
    received.add(q.id);
    changed = true;
  }
  return changed ? {ownedKeys:[...owned], receivedQuestKeys:[...received]} : {};
}

export function questKeyRows(quest, items) {
  const rows = new Map(), corrected = new Set();
  const add = (id, map, note) => {
    if (!items.has(id)) return;
    if (!rows.has(id)) rows.set(id, {item:items.get(id), maps:new Set(), notes:new Set(), supplied:false});
    const row = rows.get(id);
    if (map) row.maps.add(questMapLayout(map));
    if (note) row.notes.add(note);
  };
  for (const o of quest.objectives || []) {
    const maps = objectiveMapNames(quest,o);
    for (const map of maps.length ? maps : [null]) {
      const {groups, options, correction} = objectiveKeyEvidence(items,quest,o,map);
      if (correction?.remove) corrected.add(correction.remove);
      for (const group of [...groups,...options]) {
        for (const id of group.itemIds) {
          const others = group.itemIds.filter(other => other !== id).map(other => items.get(other)?.shortName || items.get(other)?.name).filter(Boolean);
          add(id, map, group.condition || group.note || (others.length ? 'Alternative to ' + others.join(' / ') : ''));
        }
      }
    }
  }
  // Some keys are only published at task level. Preserve objective corrections
  // when the task-level flat list still describes an older door.
  for (const group of quest.neededKeys || []) {
    for (const id of group.itemIds || []) if (!corrected.has(id)) add(id,group.map);
  }
  for (const id of quest.startingKeys || []) {
    add(id);
    if (rows.has(id)) rows.get(id).supplied = true;
  }
  return [...rows.values()].sort((a,b) => a.item.name.localeCompare(b.item.name,'en'));
}

const itemIndexes = new WeakMap();
export function renderQuestKeys(ctx, quest) {
  const items = ctx.data.items;
  if (!items?.length) return '';
  if (!itemIndexes.has(items)) itemIndexes.set(items,new Map(items.map(item=>[item.id,item])));
  const rows = questKeyRows(quest,itemIndexes.get(items));
  if (!rows.length) return '';
  const owned = new Set(ctx.state.ownedKeys);
  return `<section class="q-quest-keys"><div class="q-section-head"><h3>Quest keys</h3><span>${rows.filter(r=>owned.has(r.item.id)).length} / ${rows.length} on keyring</span></div>
    ${rows.map(({item,maps,notes,supplied}) => `<label><input type="checkbox" data-quest-key="${ctx.esc(item.id)}"${owned.has(item.id) ? ' checked' : ''}${ctx.readOnly ? ' disabled' : ''}><span><b>${ctx.esc(item.name)}</b><small>${[...maps, ...(supplied ? ['Issued on acceptance'] : []), ...notes].map(ctx.esc).join(' · ')}</small></span></label>`).join('')}</section>`;
}
