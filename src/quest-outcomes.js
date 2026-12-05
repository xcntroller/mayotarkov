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
export function choiceSiblings(quests, id) {
  if (!quests) return [];
  let index = indexes.get(quests);
  if (!index) {
    const byId = new Map(quests.map(quest => [quest.id,quest]));
    index = new Map();
    for (const q of quests) {
      const siblings = (q.gates?.excludes || []).map(rule => byId.get(rule.id)).filter(other => allowsFailedAcceptance(q,other));
      if (siblings.length) index.set(q.id,siblings);
    }
    indexes.set(quests,index);
  }
  return index.get(id) || [];
}

// Only the choice that was handed in is saved. Its direct siblings can be shown as
// failed even on old profiles. Reopening it reveals any independent active/failure record.
export function choiceOutcome(profile, quests, id) {
  const winners = choiceSiblings(quests,id).filter(q => profile.completedQuests?.includes(q.id));
  if (!winners.length) return null;
  if (profile.completedQuests?.includes(id) || winners.some((q,i) => winners.slice(i+1).some(other => allowsFailedAcceptance(q,other)))) {
    return {conflict:winners};
  }
  return {winner:winners[0]};
}
