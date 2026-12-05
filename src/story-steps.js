import reference from './story-step-reference.json' with { type: 'json' };
import { editionObjectiveWaiver } from './editions.js';
import { chapterChoices, storyObjectiveRoute } from './story-choices.js';

const rulesByChapter = new Map(Object.entries(reference.chapters).map(([id, chapter]) => [
  id, new Map(chapter.rules.flatMap(rule => rule.objectives.map(objective => [objective, rule]))),
]));

const sharedDeployments = [
  ['68e784b7fa3f1fa3770094ba', '67dc0086b21e6bd940578ced'],
  ['69d38381cea4b428690ea1d9', '69bbd7d580a1ca5ec83a0da5'],
];

function result(status, reasons = [], extra = {}) {
  return { status, available:status === 'available', reasons, ...extra };
}

// Each inner list is a set of alternatives. Every set needs one completed receipt.
// Chapter order, display indentation and the presence of a map never establish an edge.
export function storyStepAvailability(chapter, profile = {}, chapterAvailability) {
  const objectives = chapter.objectives || [];
  const byId = new Map(objectives.map(o => [o.id, o]));
  const rules = rulesByChapter.get(chapter.id);
  const receipts = new Set(profile.completedObjectives?.[chapter.id] || []);
  const waived = new Set(objectives.filter(o => editionObjectiveWaiver(profile, chapter.id, o.id)).map(o => o.id));
  const shared = new Set();
  for (const [chapterId, objectiveId] of sharedDeployments) {
    if (chapterId !== chapter.id || !byId.has(objectiveId)) continue;
    const localRequirements = rules?.get(objectiveId)?.after;
    if (localRequirements?.every(group => group.some(id => receipts.has(id) || waived.has(id)))
      && sharedDeployments.some(([other,id]) => other !== chapter.id && profile.completedObjectives?.[other]?.includes(id))) shared.add(objectiveId);
  }
  const actionChoices = new Set(chapterChoices(profile,chapter.id).flatMap(group =>
    group.options.filter(option => !option.locked && option.recordsObjectiveId).map(option => option.recordsObjectiveId)));
  const status = chapterAvailability?.status ?? (profile.activeQuests?.includes(chapter.id) ? 'active' : undefined);
  const chapterClosed = ['completed','failed','unavailable'].includes(status)
    || profile.completedQuests?.includes(chapter.id) || profile.failedQuests?.includes(chapter.id);
  const recorded = id => receipts.has(id) || waived.has(id) || shared.has(id);
  const receiptLabel = id => byId.get(id)?.description || 'an objective outside this character’s chapter reference';
  const decisions = new Map();
  function choiceFor(rule) {
    if (!decisions.has(rule.groupId)) {
      decisions.set(rule.groupId,chapterChoices(profile,rule.chapterId).find(g => g.id === rule.groupId));
    }
    return decisions.get(rule.groupId);
  }
  return new Map(objectives.map(o => {
    const route = storyObjectiveRoute(profile,chapter.id,o);
    let assessment;
    if (receipts.has(o.id)) assessment = result('completed');
    else if (waived.has(o.id)) assessment = result('waived',['Waived by this character’s edition.']);
    else if (shared.has(o.id)) assessment = result('completed',['The same Lab deployment was recorded in the other chapter.'],{ creditedElsewhere:true });
    else if (chapterClosed) assessment = result('excluded',['This chapter is closed for this character.']);
    else if (route.locked) assessment = result(route.conflict ? 'unknown' : 'excluded',[route.reason]);
    else if (!['active','available'].includes(status)) {
      const reasons = chapterAvailability?.reasons?.filter(r => r.state === 'unmet' || r.state === 'unknown').map(r => r.label);
      assessment = result(status === 'blocked' ? 'blocked' : 'unknown',reasons?.length ? reasons : ['Confirm that the chapter is open in your journal.']);
    } else if (route.pendingPath && !actionChoices.has(o.id)) {
      assessment = result('unknown',['Choose “' + route.pendingPath + '” to follow this path.']);
    } else {
      const rule = rules?.get(o.id);
      const clauses = o.storyStepRequirements ?? rule?.after;
      const decision = rule?.afterChoice && choiceFor(rule.afterChoice);
      // A local raid predecessor can prove a step is still locked. Alone it does
      // not prove that the game has no other unpublished start conditions.
      const checks = clauses ?? (o.raidPrerequisiteIds || []).map(id => [id]);
      const pathChecks = decision?.selected ? rule.afterChoice.options[decision.selected] || [] : [];
      const missing = [...checks,...pathChecks].filter(group => !group.some(recorded));
      const key = 'story-step:' + chapter.id + ':' + o.id;
      if (missing.length) {
        const present = missing.map(group => group.filter(id => byId.has(id)));
        assessment = result(present.some(group => group.length) ? 'blocked' : 'unknown',
          present.map(group => group.length ? group.map(receiptLabel).join(' or ') : 'The prerequisite is absent from this mode’s chapter reference.'));
      } else if (rule?.afterChoice && !decision?.selected) {
        assessment = result('unknown',[decision?.conflict ? 'Resolve the conflicting earlier story choices.' : 'Record the earlier decision “' + (decision?.label || rule.afterChoice.groupId) + '”.']);
      } else if (clauses === undefined || rule?.unverified) {
        const confirmed = profile.confirmedGates?.includes(key);
        assessment = result(confirmed ? 'available' : 'unknown',
          [confirmed ? 'Confirmed in your in-game journal.' : (rule?.unverified || 'The sources do not establish when this step opens.')],{ confirmationKey:key });
      } else assessment = result('available');
    }
    return [o.id, { ...assessment, requiredOnPath:Boolean(route.requiredOnPath) }];
  }));
}

export function storyStepSources(chapter) {
  return reference.chapters[chapter.id]?.sources || [];
}
