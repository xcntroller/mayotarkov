import { questAvailability } from './availability.js';
import { craftAccess } from './craft-access.js';
import { currentQuest } from './event-catalog.js';
import { recordedQuestStates, traderProgress } from './quest-milestones.js';
import { questStatusPatch } from './quests.js';
import { fleaGates, marketState, stonksAnalysis, traderGates, validOffer } from './stonks-strategies.js';

const ready = result => ['available','active'].includes(result?.status) && !result.choiceConflict;
const open = result => result?.status === 'available' && !result.choiceConflict;
const reachable = result => Boolean(result) && !['unavailable','failed','completed'].includes(result.status) && !result.choiceConflict;
const collate = (a,b) => a.name.localeCompare(b.name,'en');

function purchaseEnvironment(ctx, market, quests, traders, availability, state) {
  return {market,quests,traders,availability,recorded:recordedQuestStates(state,ctx.data.quests),shopRewards:ctx.shopRewards};
}

function laterLinks(root, available, after, dependencies) {
  const seen = new Set([root]), pending = [root,...available];
  const immediate = new Set(available);
  available.forEach(id => seen.add(id));
  const later = [];
  for (let i=0; i<pending.length; i++) {
    for (const child of dependencies.get(pending[i]) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const result = after.get(child);
      if (!result || !reachable(result) || result.reasons.some(reason=>reason.state === 'unknown')) continue;
      pending.push(child);
      if (!immediate.has(child) && !ready(result)) later.push(child);
    }
  }
  return later;
}

// Preview one hand-in, using the same progress and gate evaluators as the journal.
// No profile mutation, objective confirmations, future levels or purchases are
// assumed. Longer chains are named prerequisite links, not a completion forecast.
export function unlockImpact(ctx, now=Date.now()) {
  if (ctx.readOnly || ctx.data.source?.mode !== ctx.mode) return [];
  const {data,state} = ctx;
  const market = marketState(ctx,now);
  const traders = ctx.traderProgress || traderProgress(data,state);
  const baseline = ctx.availability || questAvailability(data,state,now,traders);
  const catalogue = new Map(data.quests.filter(q=>currentQuest(q,data,now)).map(q=>[q.id,q]));
  const names = new Map(data.quests.map(q=>[q.id,q.name]));
  const candidates = [...catalogue.values()].filter(q=>ready(baseline.get(q.id)));
  if (!candidates.length) return [];
  const original = purchaseEnvironment(ctx,market,names,traders,baseline,state);
  const blockedOffers = [], accessibleOfferKeys = new Set();
  if (!market.closed && (!market.kord || market.finaleActive === market.finaleFeed)) {
    for (const item of data.items || []) {
      for (const offer of item.buyOffers || []) {
        if (!validOffer(offer,false)) continue;
        const key = [item.id,offer.traderId,offer.level].join('/');
        if (traderGates(offer,false,original,item.id).length) blockedOffers.push({item,offer,key});
        else accessibleOfferKeys.add(key);
      }
    }
  }
  const resale = new Map();
  if (blockedOffers.length && !market.closed) {
    const analysis = stonksAnalysis({...ctx,traderProgress:traders,availability:baseline},now);
    for (const row of analysis.rows) {
      if (row.strategy !== 'trader') continue;
      for (const candidate of [row,...(row.otherQuotes || [])]) {
        if (candidate.quality !== 'Recent scan' || candidate.speculative || fleaGates(ctx,market,candidate.item).length) continue;
        const key = [candidate.item.id,candidate.offer.traderId,candidate.offer.level].join('/');
        if (!resale.has(key)) resale.set(key,[]);
        resale.get(key).push(candidate.offer);
      }
    }
  }
  const originalCrafts = craftAccess({...ctx,traderProgress:traders,availability:baseline});
  const blockedCrafts = (data.crafts || []).filter(c=>originalCrafts.get(c.id)?.length);
  const dependencies = new Map();
  // An explicit unmet prerequisite with complete/accepted as an allowed state
  // establishes a forward dependency. Pools and OR gates have their own actual
  // eligibility checks; they are only counted if the hand-in opens them now.
  for (const target of catalogue.values()) {
    const result = baseline.get(target.id);
    if (result?.status !== 'blocked') continue;
    for (const reason of result.reasons) {
      if (reason.state !== 'unmet' || reason.excludedQuest !== false || reason.anyOfTasks ||
          reason.unknownKind === 'source' || !catalogue.has(reason.questId) ||
          !reason.allowedStatuses?.some(status=>status === 'complete' || status === 'active')) continue;
      if (!dependencies.has(reason.questId)) dependencies.set(reason.questId,new Set());
      dependencies.get(reason.questId).add(target.id);
    }
  }
  const result = [];
  for (const quest of candidates) {
    const patch = questStatusPatch(state,quest,'completed',now,data.quests);
    if (!patch.completedQuests?.includes(quest.id)) continue;
    const future = {...state,...patch,questCompletedAt:{...state.questCompletedAt,[quest.id]:now}};
    const nextTraders = traderProgress(data,future);
    const next = questAvailability(data,future,now,nextTraders);
    if (next.get(quest.id)?.status !== 'completed' || next.get(quest.id)?.choiceConflict) continue;
    const quests = [], closes = [];
    for (const child of catalogue.values()) {
      if (child.id === quest.id) continue;
      const before = baseline.get(child.id), after = next.get(child.id);
      if (['blocked','needs-confirmation'].includes(before?.status) && open(after)) quests.push(child);
      if (reachable(before) && ['unavailable','failed'].includes(after?.status)) closes.push(child);
    }
    const afterEnvironment = purchaseEnvironment(ctx,market,names,nextTraders,next,future);
    const offers = new Map();
    for (const {item,offer,key} of blockedOffers) {
      if (accessibleOfferKeys.has(key) || traderGates(offer,false,afterEnvironment,item.id).length) continue;
      offers.set(key,{id:item.id,name:item.name,vendor:offer.vendor,level:offer.level,positiveResale:Boolean(resale.get(key)?.some(quote=>!traderGates(quote,false,afterEnvironment,item.id).length))});
    }
    const newCrafts = craftAccess({data,state:future,mode:ctx.mode,availability:next,traderProgress:nextTraders});
    const crafts = blockedCrafts.filter(recipe=>newCrafts.get(recipe.id)?.length === 0);
    const tiers = [...nextTraders.values()].filter(trader=>{
      const before = traders.get(trader.id);
      return before && trader.accessible && (!before.accessible || trader.level > before.level);
    });
    const later = laterLinks(quest.id,quests.map(q=>q.id),next,dependencies).map(id=>catalogue.get(id)).sort(collate);
    result.push({quest,status:baseline.get(quest.id).status,quests:quests.sort(collate),later,
      offers:[...offers.values()].sort(collate),crafts:crafts.sort(collate),tiers:tiers.sort(collate),closes:closes.sort(collate)});
  }
  return result;
}
