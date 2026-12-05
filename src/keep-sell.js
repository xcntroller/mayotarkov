import { retiredUnlockNotice } from './market-data.js';
import { questAvailability } from './availability.js';
import { storyObjectiveRoute } from './story-choices.js';
import { collectNeededItems, questScopes } from './needed-items.js';
import { recordedQuestStates } from './quest-milestones.js';
import { editionObjectiveWaiver } from './editions.js';
import { objectiveKeyEvidence } from './quest-access.js';
import { currentQuest } from './event-catalog.js';
import { fleaFee } from './data.js';
import { KORD_FINALE_START, KORD_FINALE_END } from './modes.js';
import { marketState, fleaGates, quoteStatus } from './stonks-strategies.js';
import { hideoutProgress } from './hideout-progress.js';
import { companionReservations } from './keep-sell-reservations.js';

const keys = ['foundInRaid','ordinary','unknown'];
const quantity = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => Number.isFinite(value) && value > 0;
const emptyReserve = () => ({total:0,foundInRaid:0,any:0,unverified:0});
const emptyStock = () => ({foundInRaid:0,ordinary:0,unknown:0});

function reasonFor(row) {
  const {station, quest} = row;
  const pinned = row.pinned;
  const scope = row.active || row.next || pinned ? 'now' : 'future';
  const alternatives = row.options.length > 1;
  const findOnly = !station && row.steps.filter(step => !step.checked && (row.conditional || !step.conditional))
    .every(step => step.need.role === 'find' || step.need.role === 'quest-find');
  const uncertain = row.conditional || alternatives || findOnly || !quantity(row.count);
  const notes = [station ? (pinned ? 'Pinned upgrade' : row.next ? 'Next upgrade' : 'Later upgrade') : row.active ? 'Active quest' : 'Future quest'];
  if (row.conditional) notes.push(row.conditional);
  if (row.requiredPath) notes.push('Required for “' + row.requiredPath + '”');
  if (alternatives) {
    const description = row.options.length <= 3 ? row.options.map(item => item.name).join(' / ') : row.need.groupLabel;
    notes.push('One of ' + row.options.length + ' eligible items' + (description ? ' · ' + description : ''));
  }
  if (findOnly) notes.push('Collection step only');
  if (!quantity(row.count)) notes.push('Quantity unlisted');
  if (row.need.consumed === false) notes.push('Reusable');
  notes.push(...(row.restrictions || []));
  return {scope:uncertain ? 'conditional' : scope, source:station ? 'hideout' : 'quest',
    id:station?.id || quest.id, label:station ? station.name + ' · level ' + row.level : quest.name,
    ...(station ? {level:row.level} : {objective:row.objective.description}),
    ...(alternatives ? {choiceId:row.id} : {}),
    count:quantity(row.count) ? row.count : null, fiR:row.fir, note:notes.join(' · '),
    nearTerm:scope==='now', reusable:row.need.consumed === false, ...(row.need.batchId ? {batch:row.need.batchId.startsWith('story-shared/') ? row.need.batchId : quest.id+'/'+row.need.batchId} : {})};
}

function indexClaims(data,state,now,items,availability,recorded) {
  const claims = new Map(), sales = new Map(), choices = new Map();
  const add = (index,id,reason) => {
    if (!index.has(id)) index.set(id,[]);
    index.get(id).push(reason);
  };
  const mode = data.source?.mode || 'regular';
  const inMode = quest => !quest?.gates?.modes?.length || quest.gates.modes.some(m => (m === 'pvp-season' ? 'seasonal' : m) === mode);
  for (const row of collectNeededItems(data,state,now,availability)) {
    if (!inMode(row.quest)) continue;
    if (row.need.role === 'sell' || row.objective?.type === 'sellItem') {
      // Generic sale objectives publish the trader's entire assortment. Require
      // an explicit item or category in the instruction before suggesting a sale.
      const instruction = row.objective.description?.trim().toLowerCase();
      if (!row.active || row.conditional || !instruction || !quantity(row.count) || row.count === 0 || row.restrictions?.length
          || /\b(?:any|some) (?:items?|goods|loot)\s*(?:to\b|[.!]?\s*$)/.test(instruction)) continue;
      const namedTarget = row.options.some(item => [item.name,item.shortName,item.category,row.need.groupLabel].some(label =>
        typeof label === 'string' && label.length > 2 && !['item','items'].includes(label.toLowerCase()) && instruction.includes(label.toLowerCase())));
      if (!namedTarget) continue;
      const notice = {id:row.quest.id,label:row.quest.name,objective:row.objective.description,count:row.count,fiR:row.fir};
      for (const item of row.options) if (!item.unlisted) add(sales,item.id,notice);
      continue;
    }
    const ids = row.options.filter(item => !item.unlisted).map(item => item.id);
    const reason = reasonFor(row);
    if (reason.choiceId) choices.set(reason.choiceId,ids);
    for (const id of ids) add(claims,id,reason);
  }
  // An access key can be shared by a squad or used for several doors. A listed
  // lock is a reason to consider a key, not another consumable hand-in.
  const quests = (data.quests || []).filter(quest => currentQuest(quest,data,now));
  const scopes = questScopes(quests,state,recorded,mode,data.storySeasonVerified,availability,data.source?.season?.id);
  for (const quest of quests) {
    const scope = scopes.get(quest.id);
    if (scope === null || !inMode(quest)) continue;
    const active = recorded.get(quest.id) === 'active';
    const complete = new Set(state.completedObjectives?.[quest.id] || []);
    const seen = new Set();
    for (const obj of quest.objectives || []) {
      if (complete.has(obj.id) || editionObjectiveWaiver(state,quest.id,obj.id) || quest.kind === 'story' && storyObjectiveRoute(state,quest.id,obj).locked) continue;
      for (const map of obj.maps?.length ? obj.maps : [null]) {
        const {groups,options} = objectiveKeyEvidence(items,quest,obj,map);
        for (const group of [...groups,...options]) {
          // A structured use already contributes its exact quantity and restrictions above.
          if (group.role === 'use') continue;
          const note = group.note || group.condition || (obj.optional ? 'Optional objective access' :
            group.itemIds.length > 1 ? 'One of several keys for access' : 'Reusable key for access');
          const eligible = [...group.itemIds].sort();
          const choiceId = eligible.length > 1 ? quest.id + '/' + obj.id + '/keys/' + eligible.join('+') : '';
          if (choiceId) choices.set(choiceId,eligible);
          for (const id of group.itemIds) {
            const use = id + '/' + choiceId;
            if (seen.has(use)) continue;
            seen.add(use);
            add(claims,id,{scope:'conditional',source:'quest',id:quest.id,label:quest.name,count:1,fiR:'unrestricted',...(choiceId && {choiceId}),
              nearTerm:active,reusable:true,objective:obj.description,note:[active ? 'Active quest' : 'Future quest',scope,note].filter(Boolean).join(' · ')});
          }
        }
      }
    }
  }
  return {claims,sales,choices};
}

// The same tool can serve several steps. Keep the largest reusable set in addition
// to consumed copies so a hand-in cannot remove equipment needed by a later task.
function reserveFor(claims) {
  const consumed = emptyReserve(), tools = emptyReserve(), batches = new Set();
  for (const claim of claims) {
    if (claim.scope === 'conditional' || !quantity(claim.count)) continue;
    if (claim.batch && batches.has(claim.batch)) continue;
    if (claim.batch) batches.add(claim.batch);
    const kind = claim.fiR === 'required' ? 'foundInRaid' : claim.fiR === 'unknown' ? 'unverified' : 'any';
    if (claim.reusable) tools[kind] = Math.max(tools[kind],claim.count);
    else consumed[kind] += claim.count;
  }
  const verifiedOrUnknown = Math.max(tools.foundInRaid,tools.unverified);
  const toolCount = Math.max(verifiedOrUnknown,tools.any);
  return {total:consumed.foundInRaid+consumed.unverified+consumed.any+toolCount,
    foundInRaid:consumed.foundInRaid+tools.foundInRaid, unverified:consumed.unverified+verifiedOrUnknown-tools.foundInRaid,
    any:consumed.any+toolCount-verifiedOrUnknown};
}

export function allocateHoldings(reserve, entered) {
  if (!entered || !keys.some(key => entered[key] != null && entered[key] !== '')) return null;
  const stock = emptyStock();
  for (const key of keys) {
    if (entered[key] == null || entered[key] === '') continue;
    if (!quantity(entered[key])) return null;
    stock[key]=entered[key];
  }
  const surplus={...stock}, keep=emptyStock();
  function use(pool,count) {
    const used=Math.min(surplus[pool],count);
    keep[pool]+=used; surplus[pool]-=used;
    return used;
  }
  let fir = reserve.foundInRaid - use('foundInRaid',reserve.foundInRaid);
  const verify = use('unknown',fir);
  fir -= verify;
  let uncertain = reserve.unverified;
  for (const pool of ['foundInRaid','unknown','ordinary']) uncertain -= use(pool,uncertain);
  let any = reserve.any;
  for (const pool of ['ordinary','unknown','foundInRaid']) any -= use(pool,any);
  keep.total=keys.reduce((sum,key)=>sum+keep[key],0);
  surplus.total=keys.reduce((sum,key)=>sum+surplus[key],0);
  return {keep,surplus,verifyFiR:verify,missing:fir+uncertain+any};
}

function bestPayout(item, traders, market, recorded) {
  if (market.modeMismatch || market.closed || (market.kord && market.finaleActive !== market.finaleFeed)) return null;
  let best = null;
  for (const offer of item.sellOffers || []) {
    if (!offer.traderId || !positive(offer.price) || !positive(offer.nativePrice) || !['RUB','USD','EUR'].includes(offer.currency)) continue;
    if (!market.finaleFeed && (!traders?.get(offer.traderId)?.accessible || offer.taskUnlock && (retiredUnlockNotice(offer.taskUnlock,market.source.mode,market.source.season?.id) || recorded.get(offer.taskUnlock) !== 'complete'))) continue;
    if (!best || offer.price > best.net || offer.price === best.net && offer.currency === 'RUB') {
      best={vendor:offer.vendor,net:offer.price,currency:offer.currency,nativePrice:offer.nativePrice,quotedAt:market.source.updatedAt || null};
    }
  }
  return best;
}

function saleFor(ctx, market, item, traders,recorded) {
  const gross = positive(item.price) && item.lastOfferCount !== 0 ? item.price : null;
  const scan = Date.parse(item.updatedAt);
  const quality = quoteStatus(market,scan,item.lastOfferCount);
  let reason = '';
  if (market.modeMismatch) reason = 'Mode-specific market data unavailable';
  else if (market.closed) reason = 'Season closed';
  else if (market.rules.enabled === false || item.fleaEligible === false || item.types?.includes('noFlea')) reason = 'Flea trading restricted';
  else if (market.rules.enabled !== true || item.fleaEligible !== true) reason = 'Flea eligibility unverified';
  else if (item.preset || item.types?.includes('preset')) reason = 'No quote for this exact preset';
  else if (market.kord && (market.finaleActive !== market.finaleFeed || !Number.isFinite(scan) ||
    market.finaleFeed !== (scan >= KORD_FINALE_START && scan < KORD_FINALE_END))) reason = 'Quotes from a different event period';
  else reason = fleaGates(ctx,market,item).join(' · ');
  const fee = gross === null ? null : fleaFee(item.basePrice,gross,market.rules,1,1 - market.reduction);
  const net = fee !== null && gross !== null ? gross-fee : null;
  if (!reason && typeof market.rules.foundInRaidRequired !== 'boolean') reason = 'FiR selling rule unverified';
  if (!reason && !gross) reason='No observed offers';
  if (!reason && fee===null) reason='Listing fee unavailable';
  const requiresFiR = market.rules.foundInRaidRequired ?? null;
  return {trader:bestPayout(item,traders,market,recorded),
    flea:{gross,fee,net,access:!reason,reason:reason || (requiresFiR ? 'FiR copies only' : ''),requiresFiR,scannedAt:item.updatedAt || null,quality},
    caution:item.conditionSensitive ? 'Condition, remaining uses or installed parts can change the payout.' : ''};
}

function publicReason({batch,reusable,...reason}) { return reason; }

export function createKeepSellPlanner(ctx, now = Date.now()) {
  const {data,state} = ctx;
  const items = new Map((data.items || []).map(item=>[item.id,item]));
  const recorded = recordedQuestStates(state,data.quests);
  const availability = ctx.availability || (data.quests?.length ? questAvailability(data,state,now) : new Map());
  const {claims:indexed,sales,choices} = indexClaims(data,state,now,items,availability,recorded), market = marketState(ctx,now), traders=ctx.traderProgress;
  function advice(itemId,holdings,includeFuture=false,compact=false) {
    const item=items.get(itemId);
    if (!item) return null;
    const claims=indexed.get(itemId) || [];
    const current=claims.filter(c=>c.scope==='now'), future=claims.filter(c=>c.scope==='future');
    const conditionalNow=claims.filter(c=>c.scope==='conditional' && c.nearTerm);
    const conditionalFuture=claims.filter(c=>c.scope==='conditional' && !c.nearTerm);
    const conditional=[...conditionalNow,...conditionalFuture];
    const reserve=reserveFor(current), all=reserveFor(claims);
    const examples=conditionalNow.length && conditionalFuture.length ? [conditionalNow[0],conditionalFuture[0]] : conditional.slice(0,2);
    const list=compact ? [...current.slice(0,2),...future.slice(0,2),...examples] : [...current,...future,...conditional];
    const reasonCounts={now:current.length,future:future.length,conditional:conditional.length,
      conditionalNow:conditionalNow.length,conditionalFuture:conditionalFuture.length};
    return {reserve,future:reserveFor(future),all,reasons:list.map(publicReason),reasonCounts,
      stock:allocateHoldings(includeFuture ? all : reserve,holdings),sale:{...saleFor(ctx,market,item,traders,recorded),
        ...(!ctx.readOnly && !market.closed && !market.modeMismatch && sales.has(itemId) && {taskSales:sales.get(itemId)})}};
  }
  const summary = itemId => advice(itemId,null,false,true);
  let stations;
  function companionSummary(itemId) {
    stations ??= ctx.hideoutProgress || hideoutProgress(data,state,traders);
    const plan = companionReservations(indexed.get(itemId) || [],stations);
    return {...summary(itemId),reservationPlan:plan};
  }
  return {advice,summary,companionSummary,choices};
}

export function keepSellAdvice(ctx,itemId,holdings,includeFuture=false) {
  return createKeepSellPlanner(ctx).advice(itemId,holdings,includeFuture);
}
