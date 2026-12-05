import { canReportUnlistedLock, keyLootHistory, personalLootOrder, personalRoomRows, playerReportedRooms, roomJournals } from './key-loot-journal.js';
import { datedKeyQuote, fullKeyOpening, roomComparisons } from './locked-room-loot.js';
import { atlasMatches, mapKeyInventory } from './map-key-inventory.js';
import { storyObjectiveRoute } from './story-choices.js';
import { currentQuest } from './event-catalog.js';
import { editionObjectiveWaiver } from './editions.js';
import { questScopes } from './needed-items.js';
import { objectiveKeyEvidence, questMapLayout } from './quest-access.js';
import { recordedQuestStates } from './quest-milestones.js';
import { objectiveDone } from './quests.js';
import { fleaGates, marketState, quoteStatus } from './stonks-strategies.js';

function timing(quest, objective, result, scope, checked, locked) {
  if (scope || !result || result.status === 'needs-confirmation' || result.reasons?.some(r => r.state === 'unknown') && result.status !== 'active') {
    return ['uncertain',scope || 'Quest availability needs confirmation'];
  }
  if (result.status === 'blocked') return ['later', result.reasons?.find(r => r.state === 'unmet')?.label || 'Quest prerequisites remain'];
  if (!['active','available'].includes(result.status)) return ['uncertain','Quest availability unverified'];
  if (objective.raid?.unverified) return ['uncertain','Verify the objective’s raid conditions'];
  if (quest.kind === 'story') {
    if (objective.section || objective.endingId || objective.parentObjectiveId) return ['uncertain','Depends on the chapter route'];
    if (Array.isArray(objective.raidPrerequisiteIds)) {
      if (!objective.raidPrerequisiteIds.every(id => checked.has(id))) return ['later','An earlier chapter step is still open'];
    } else {
      const first = quest.objectives.find(o => o.type !== 'section' && !o.optional && !checked.has(o.id) && !locked.has(o.id));
      if (quest.branching || quest.referenceCoverage?.partial) return ['uncertain','Confirm the current chapter step'];
      if (first !== objective) return ['later','An earlier chapter step is still open'];
    }
    if (result.status !== 'active') return ['later','Start the chapter first'];
  }
  return ['now', result.status === 'available' ? 'Accept the available quest first' : 'Active quest'];
}

function mapMatches(name, selected, level) {
  if (selected && name !== (typeof selected === 'string' ? selected : selected.name)) return false;
  return !(name === 'Ground Zero' && level >= 21 || name === 'Ground Zero 21+' && level < 21);
}

// A key's value is its marginal coverage: another owned key may already open
// this door, or buying this key may still leave a second locked door in the way.
export function mapKeyValues(ctx, maps, selected, items, now = Date.now(), order = 'loot') {
  const {data,state} = ctx, owned = new Set(state.ownedKeys || []);
  const market = marketState(ctx,now);
  if (market.modeMismatch) return [];
  const history=keyLootHistory(state.keyLootRuns,ctx.mode || 'regular',data.source?.season?.id);
  if (personalLootOrder(order) && !selected) {
    // All-map reports need each recorded layout's own route costs.
    const mapIds=new Set([...history.keys()].map(id=>id.split('/')[0]));
    const relevant=maps.filter(m=>mapIds.has(m.id));
    return personalRoomRows(relevant.flatMap(m=>mapKeyValues(ctx,maps,m,items,now)),order);
  }
  const statuses = recordedQuestStates(state,data.quests);
  const quests = (data.quests || []).filter(q => currentQuest(q,data,now));
  const scopes = questScopes(quests,state,statuses,ctx.mode || 'regular',data.storySeasonVerified,ctx.availability,data.source?.season?.id);
  const mapNames = new Set(maps.map(m => m.name));
  const assigned = new Map();
  for (const map of maps) {
    if (!atlasMatches(map,selected) || !mapMatches(map.name,selected,state.level)) continue;
    for (const p of [...map.locations || [], ...map.unpositioned || []]) {
      const key = p.questId + '/' + p.objectiveId;
      if (!assigned.has(key)) assigned.set(key, new Set());
      assigned.get(key).add(map.name);
    }
  }
  const keys = new Map();
  function record(id,quest,objective,map,category,reason,alternatives,source,otherLocks = []) {
    if (!items.has(id)) return;
    if (!keys.has(id)) keys.set(id,{item:items.get(id),owned:owned.has(id),uses:new Map()});
    const uses = keys.get(id).uses, token = quest.id + '/' + (objective?.id || '');
    const previous = uses.get(token);
    if (previous) { previous.maps.add(map); return; }
    uses.set(token,{quest,objective,maps:new Set([map]),category,reason,alternatives,source,otherLocks});
  }
  for (const q of quests) {
    const scope = scopes.get(q.id), result = ctx.availability?.get(q.id);
    const mode = ctx.mode || 'regular';
    if (scope === null || ['completed','failed'].includes(result?.status) ||
      q.gates?.modes?.length && !q.gates.modes.some(m => (m === 'pvp-season' ? 'seasonal' : m) === mode)) continue;
    const checked = new Set(state.completedObjectives?.[q.id] || []);
    const described = new Map();
    const locked = new Set();
    for (const o of q.objectives || []) {
      if (q.kind === 'story' && storyObjectiveRoute(state,q.id,o).locked) {
        locked.add(o.id);
        checked.delete(o.id);
      } else if (editionObjectiveWaiver(state,q.id,o.id)) checked.add(o.id);
    }
    for (const o of q.objectives || []) {
      const names = o.maps?.length ? o.maps : assigned.get(q.id + '/' + o.id) || [];
      for (const name of names) {
        if (!mapNames.has(name) || !mapMatches(name,selected,state.level)) continue;
        const {groups,options,correction} = objectiveKeyEvidence(items,q,o,name);
        if (!groups.length && !options.length && !correction) continue;
        if (!described.has(name)) described.set(name,new Set());
        const used = described.get(name);
        if (correction?.remove) used.add(correction.remove);
        for (const group of [...groups,...options]) for (const id of group.itemIds) used.add(id);
        if (locked.has(o.id) || checked.has(o.id) || objectiveDone(state,q.id,o,q.kind)) continue;
        const [stage,why] = ctx.readOnly ? ['uncertain','Archived character'] : timing(q,o,result,scope,checked,locked);
        const multipleLayouts = new Set([...names].map(questMapLayout)).size > 1;
        for (const group of groups) for (const id of group.itemIds) {
          const alternatives = group.itemIds.filter(other => other !== id);
          const missing = groups.filter(other => !other.condition && !other.itemIds.includes(id) && !other.itemIds.some(key => owned.has(key)));
          let category = stage, reason = why;
          if (multipleLayouts) { category = 'uncertain'; reason = 'Objective spans multiple maps; exact access route unconfirmed'; }
          else if (o.optional || o.route || group.condition) { category = 'optional'; reason = group.condition || 'Optional objective or route'; }
          else if (alternatives.some(key => owned.has(key))) { category = 'covered'; reason = 'An owned alternative already opens this route'; }
          else if ((group.count || 1) > 1 && group.consumed !== false) { category = 'partial'; reason = 'Needs ' + group.count + ' units or uses; verify quantity'; }
          else if (missing.length) {
            category = 'partial';
            reason = 'Also needs ' + missing.map(g => g.itemIds.map(key => items.get(key)?.name || 'unidentified key').join(' or ')).join(' and ');
          }
          if (category !== stage && stage !== 'now') reason += ' · ' + why;
          const source = correction?.source || q.wikiUrl || q.url;
          record(id,q,o,name,category,reason,alternatives,source,missing.map(g => g.itemIds));
        }
        for (const option of options) for (const id of option.itemIds) {
          record(id,q,o,name,'optional',option.note,[],option.sourceUrl);
        }
      }
    }
    // Broad quest-level key lists cannot identify which objective is behind a door.
    // Suppress keys already accounted for, including those for completed objectives.
    for (const group of q.neededKeys || []) {
      if (!mapNames.has(group.map) || !mapMatches(group.map,selected,state.level)) continue;
      for (const id of group.itemIds || []) if (!described.get(group.map)?.has(id)) {
        record(id,q,null,group.map,'unverified','Quest-level reference; no objective confirmed',[],q.wikiUrl || q.url);
      }
    }
  }
  const quotes = new Map();
  function quoteFor(id) {
    if (!quotes.has(id)) quotes.set(id,keyQuote(ctx,items.get(id),now));
    return quotes.get(id);
  }
  const inventory=mapKeyInventory(maps,items,selected);
  const layouts=maps.filter(m => atlasMatches(m,selected));
  const rooms = roomComparisons(ctx,layouts,items,owned,quoteFor,market,inventory);
  const reported=playerReportedRooms(history,layouts);
  for (const id of new Set([...rooms.keys(),...inventory.keys(),...reported.keys()])) if (items.has(id) && !keys.has(id)) keys.set(id,{item:items.get(id),owned:owned.has(id),uses:new Map()});
  const rows=[...keys.values()].map(row => {
    const uses = [...row.uses.values()], quote = quoteFor(row.item.id);
    const count = category => uses.filter(u => u.category === category).length;
    const room = rooms.get(row.item.id);
    const purchase = room ? {cost:room.upfront,gates:room.gates} : questPurchase(row,uses,quoteFor,now);
    const {locations=[],reference=null}=inventory.get(row.item.id) || {};
    const journals=roomJournals(row.item,locations,reference,room,history).concat(reported.get(row.item.id) || []);
    const canReport=!selected && !room && !reference && !locations.length && canReportUnlistedLock(row.item.id);
    return {...row,uses,locations,reference,journals,canReport,now:count('now'),later:count('later'),room,quote,buyIn:purchase.cost,gates:purchase.gates,archived:market.closed,
      openingCost:fullKeyOpening(quote,row.item)};
  });
  return personalLootOrder(order) ? personalRoomRows(rows,order) : rows.sort((a,b)=>compareKeys(a,b,order));
}

const cheapestRoute = (a,b) => Number(Boolean(a.gates.length)) - Number(Boolean(b.gates.length)) || a.cost-b.cost;

function questPurchase(row,uses,quoteFor,now) {
  function purchase(id) {
    const quote = quoteFor(id);
    return {cost:datedKeyQuote(quote,now) ? quote.price : null,gates:quote?.gates || []};
  }
  const own = row.owned ? {cost:0,gates:[]} : purchase(row.item.id);
  if (!uses.length || own.cost === null || !uses.every(use => use.category === 'partial')) return own;
  // When every known objective has another lock, retain distinct alternatives
  // within each required group. An unresolved quantity cannot price a route.
  const routes = [];
  for (const use of uses) {
    if (!use.otherLocks.length) continue;
    const groups = use.otherLocks.map(ids => ids.map(purchase).filter(q => q.cost !== null).sort(cheapestRoute)[0]);
    if (groups.every(Boolean)) routes.push({cost:own.cost+groups.reduce((sum,g) => sum+g.cost,0),
      gates:[...new Set(own.gates.concat(...groups.map(g => g.gates)))]});
  }
  return routes.sort(cheapestRoute)[0] || {cost:null,gates:own.gates};
}

function purchaseGroup(row) {
  if (!row.locations.length && !row.uses.length && !row.room) return 4;
  if ((row.room?.covered || row.room?.cheaper) && !row.room.room.extraAccess?.[row.item.id]) return 3;
  if (!row.room && row.uses.length && row.uses.every(u => u.category === 'covered')) return 3;
  if (row.buyIn === null) return 2;
  if (row.gates.length || row.archived) return 1;
  return 0;
}

function compareKeys(a,b,order) {
  if (order === 'name') return a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
  if (order === 'gross') {
    const gross=(b.room?.test?.mean ?? -1)-(a.room?.test?.mean ?? -1);
    if (gross) return gross;
  }
  const ownership = Number(a.owned) - Number(b.owned);
  if (ownership) return ownership;
  const questOrder = b.now-a.now || b.later-a.later || Number(Boolean(b.uses.length))-Number(Boolean(a.uses.length));
  const price = (a.buyIn ?? Infinity)-(b.buyIn ?? Infinity);
  if (order === 'quests' && questOrder) return questOrder;
  const actionable = purchaseGroup(a)-purchaseGroup(b);
  if (actionable) return actionable;
  if (order === 'loot') {
    const left = a.room?.afterCost, right = b.room?.afterCost;
    if (Number.isFinite(left) !== Number.isFinite(right)) return Number.isFinite(left) ? -1 : 1;
    if (Number.isFinite(left) && left !== right) return right-left;
    // Without a measured room value prefer useful objectives, then lower costs.
    if (questOrder) return questOrder;
  }
  return price || questOrder || a.item.name.localeCompare(b.item.name);
}

export function filterKeyPurchases(rows, budget, query = '') {
  const limit = Number.isSafeInteger(budget) && budget >= 0 ? budget : null;
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (limit !== null && (row.buyIn === null || row.buyIn > limit)) return false;
    if (!words.length) return true;
    const room = row.room;
    const text = [row.item.name,row.item.shortName,...row.journals.filter(j=>j.reported).flatMap(j=>[j.map,j.name]),row.reference?.note,row.reference?.kind,row.reference?.map,
      ...row.locations.flatMap(l=>[l.name,l.contents,...l.extracts,...l.locks.flatMap(d=>[d.type,...d.floors])]),room?.room.name,room?.room.map,room?.room.loot,
      ...(room?.examples || []).map(f => f.item.name),
      ...row.uses.map(use => use.quest.name + ' ' + [...use.maps].join(' '))].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function keyQuote(ctx, item, now = Date.now()) {
  const market = marketState(ctx,now);
  if (market.modeMismatch || market.rules.enabled !== true || !item || item.fleaEligible !== true || !(item.price > 0) || item.lastOfferCount === 0) return null;
  const at = Date.parse(item.updatedAt);
  return {price:item.price, at, quality:quoteStatus(market,at,item.lastOfferCount), gates:fleaGates(ctx,market,item)};
}
