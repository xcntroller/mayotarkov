// A successful hand-in proves the earlier acceptance. Failure alone does not:
// quests can fail when another trader receives a hand-in, without ever being accepted.
export function matchesQuestRequirement(statuses, status, failedSibling = false) {
  return Boolean(statuses?.includes(status) || statuses?.includes('active')
    && (status === 'complete' || status === 'failed' && failedSibling));
}

export function matchesQuestExclusion(statuses, status) {
  return Boolean(statuses?.includes(status));
}

function failsOnCompletion(quest, id) {
  return quest?.gates?.excludes?.some(rule => rule.id === id && rule.statuses?.length === 1 && rule.statuses[0] === 'complete');
}

// Each side's native failConditions must name the other's successful hand-in.
// A one-way start exclusion, a retired or event task, and a self-edge are not choice pairs.
export function allowsFailedAcceptance(quest, other) {
  return Boolean(quest && other && quest.id !== other.id
    && (quest.kind ?? 'side') === 'side' && (other.kind ?? 'side') === 'side'
    && failsOnCompletion(quest,other.id) && failsOnCompletion(other,quest.id));
}

const indexes = new WeakMap();
function outcomeIndex(quests) {
  let index = indexes.get(quests);
  if (!index) {
    const byId = new Map(quests.map(quest => [quest.id,quest]));
    const siblingsById = new Map();
    const factions = {BEAR:new Set(),USEC:new Set()};
    for (const q of quests) {
      const siblings = (q.gates?.excludes || []).map(rule => byId.get(rule.id)).filter(other => allowsFailedAcceptance(q,other));
      if (siblings.length) siblingsById.set(q.id,siblings);
      if ((q.kind ?? 'side') === 'side' && Object.hasOwn(factions,q.faction)) factions[q.faction].add(q.id);
    }
    index = {siblingsById,factions};
    indexes.set(quests,index);
  }
  return index;
}

// Journal records survive identity edits. Only a known opposing side task is ineligible as evidence.
export function opposingFactionQuestIds(quests, faction) {
  if (!quests || (faction !== 'BEAR' && faction !== 'USEC')) return null;
  return outcomeIndex(quests).factions[faction === 'BEAR' ? 'USEC' : 'BEAR'];
}

export function choiceSiblings(quests, id) {
  return quests && outcomeIndex(quests).siblingsById.get(id) || [];
}

// Only the choice that was handed in is saved. Its direct siblings can be shown as
// failed even on old profiles. Reopening it reveals any independent active/failure record.
export function choiceOutcome(profile, quests, id) {
  const opposing = opposingFactionQuestIds(quests,profile.faction);
  if (opposing?.has(id)) return null;
  const winners = choiceSiblings(quests,id).filter(q => !opposing?.has(q.id) && profile.completedQuests?.includes(q.id));
  if (!winners.length) return null;
  if (profile.completedQuests?.includes(id) || winners.some((q,i) => winners.slice(i+1).some(other => allowsFailedAcceptance(q,other)))) {
    return {conflict:winners};
  }
  return {winner:winners[0]};
}
