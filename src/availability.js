import { allowsFailedAcceptance, choiceOutcome, matchesQuestRequirement, matchesQuestExclusion } from './quest-outcomes.js';
import { retiredQuestIds } from './quest-retirements.js';
import { storyObjectiveRoute } from './story-choices.js';
import { eventStatus, nextEventBoundary } from './event-catalog.js';
import { eodQuestEntitlement, isEdition, traderStanding } from './editions.js';
import { countedMilestone, questGiverAccess, recordedQuestStates, traderProgress } from './quest-milestones.js';
import { MODES, providerMode } from './modes.js';
import { storyGateTargets, supplementalQuestGates, ticketCaseGate } from './quest-gates.js';

const taskStates = { complete: 'completed', active: 'active', failed: 'failed' };
const operators = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '==': '=', '=': '=', '!=': '≠' };
const comparisons = {
  '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '<': (a, b) => a < b,
  '=': (a, b) => a === b, '==': (a, b) => a === b, '!=': (a, b) => a !== b,
};

function duration(seconds) {
  if (seconds % 3600 === 0) return seconds / 3600 + ' h';
  if (seconds % 60 === 0) return seconds / 60 + ' min';
  return seconds + ' s';
}

function timerReason(quest, prerequisites, { recorded, profile, confirmed, now }) {
  const minimum = quest.gates.delayMin || 0;
  const maximum = Math.max(minimum, quest.gates.delayMax || minimum);
  const wait = minimum === maximum ? duration(maximum) : duration(minimum) + '–' + duration(maximum);
  const reason = { label: wait + ' unlock wait after the prerequisite' };
  const only = prerequisites.length === 1 ? prerequisites[0] : null;
  const anchor = only?.statuses?.length === 1 && only.statuses[0] === 'complete' ? only.id : null;

  if (anchor) {
    // Removing and re-accepting a prerequisite starts a new wait. An old attestation cannot start it.
    if (recorded.get(anchor) !== 'complete') return { ...reason, state: 'unmet' };
    reason.completedPrerequisiteId = anchor;
  }
  const timestamp = anchor ? profile.questCompletedAt?.[anchor] : null;
  const knownTime = Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= now;
  if (knownTime) {
    const earliest = timestamp + minimum * 1000;
    const latest = timestamp + maximum * 1000;
    if (now < earliest) return { ...reason, state: 'unmet', nextCheckAt: earliest };
    if (now >= latest) return { ...reason, state: 'met' };
    // The server can unlock the task at any time within this window.
    reason.nextCheckAt = latest;
  }

  const key = ['delay', anchor || quest.id, quest.id, minimum, maximum, knownTime ? timestamp : 'unknown'].join(':');
  return { ...reason, state: confirmed.has(key) ? 'met' : 'unknown', key, source: quest.url };
}

function availabilityResult(recordedState, reasons) {
  for (const reason of reasons) {
    if (reason.state === 'unknown') reason.unknownKind ??= 'character';
  }
  if (reasons.some(reason => reason.permanent)) return { status: 'unavailable', reasons };
  if (recordedState) return { status: taskStates[recordedState], reasons };
  if (reasons.some(reason => reason.state === 'unmet')) return { status: 'blocked', reasons };
  if (reasons.some(reason => reason.state === 'unknown')) return { status: 'needs-confirmation', reasons };
  return { status: 'available', reasons };
}

// Only checklist IDs that still belong to this character's chapter and mode can supply evidence.
// Completing a chapter records the outcome independently of its optional routes.
function storyGateReason(gate, context) {
  const { byId, checkedStory, confirmed, recorded, storyRulesVerified } = context;
  const chapter = byId.get(gate.chapterId);
  const related = chapter?.kind === 'story' ? chapter : null;
  const reason = { label: gate.label, source: gate.source };
  if (related) {
    reason.questId = related.id;
    const {objective,exclusion} = storyGateTargets(gate,related,context.profile);
    if (storyRulesVerified && exclusion) {
      return {...reason, storyPath:exclusion.conflict ? 'conflict' : 'locked', state:exclusion.conflict ? 'unknown' : 'unmet',
        evidenceLabel:exclusion.reason};
    }
    if (objective) reason.objectiveId = objective.id;
    if (storyRulesVerified) {
      const match = checkedStory.get(related.id)?.find(o => gate.objectiveIds.includes(o.id) && !storyObjectiveRoute(context.profile,related.id,o).locked);
      if (match) return { ...reason, objectiveId: match.id, state: 'met', evidenceLabel: related.name + ' · ' + match.description };
      if (gate.allowChapterCompletion && recorded.get(related.id) === 'complete') {
        return { ...reason, state: 'met', evidenceLabel: related.name + ' completed' };
      }
    }
  }
  // An accepted quest proves its shared one-time story milestone even when the
  // player hasn't recorded that specific dialogue or handover in the chapter.
  if (gate.unlockedTasks && storyRulesVerified) {
    const id = gate.unlockedTasks.find(id => byId.has(id) && byId.get(id).kind !== 'event' && ['active', 'complete'].includes(recorded.get(id)));
    if (id) return { ...reason, state: 'met', evidenceLabel: byId.get(id).name + ' · ' + taskStates[recorded.get(id)] };
  }
  if (storyRulesVerified && !confirmed.has(gate.id) && gate.equivalentConfirmations?.some(key => confirmed.has(key))) {
    return { ...reason, state:'met', evidenceLabel:'This Tour conversation is recorded on this character.' };
  }
  // These rules have their own published sources. Even an older catalogue
  // without a chapter checklist can record the named milestone directly.
  if (confirmed.has(gate.id)) return { ...reason, key:gate.id, state:'met' };
  return storyRulesVerified ? { ...reason, key:gate.id, state:'unmet' }
    : { ...reason, key:gate.id, state:'unknown', unknownKind:'source' };
}

function evaluateStory(quest, context) {
  const { mode, recorded, confirmed, checkedStory, campaignStarted, storySeasonVerified, storyRulesVerified, seasonId } = context;
  const reasons = [];
  if (mode === 'pve') {
    const key = 'pve-story-unlocked';
    const reason = { label: 'The storyline is unlocked on this PvE character',
      source: 'https://www.escapefromtarkov.com/news/id/411' };
    reasons.push(campaignStarted ? { ...reason, state: 'met' }
      : { ...reason, state: confirmed.has(key) ? 'met' : 'unknown', key });
  }
  if (mode === 'seasonal' && !storySeasonVerified) {
    const key = 'seasonal-story-unlocked:' + (seasonId || 'unknown');
    const label = 'Confirm that the campaign has opened for this seasonal character';
    reasons.push(campaignStarted ? { label, state: 'met' }
      : { label, key, state: confirmed.has(key) ? 'met' : 'unknown' });
  }
  if (quest.autoStart) {
    reasons.push({ label: 'Opens at the start of the campaign', state: 'met', source: quest.url });
  } else {
    // Preceding chapters identify story context. A dialogue or choice can open the next
    // chapter before the preceding chapter is complete.
    const previousKey = quest.id + ':story-start';
    let key = previousKey;
    const entries = checkedStory.get(quest.id) || [];
    const objective = entries.find(o => !storyObjectiveRoute(context.profile,quest.id,o).locked);
    const inJournal = ['active', 'complete'].includes(recorded.get(quest.id)) || entries.length > 0;
    let label = quest.unlockLabel || 'Confirm that ' + quest.name + ' has opened in your in-game journal';
    if (quest.id === ticketCaseGate.targetId) {
      // The old checkbox attested to the full chapter start, including resolving the case.
      // Keep that attestation useful even when an older profile has no objective checklist.
      if (confirmed.has(previousKey)) {
        label = 'The Ticket has opened in this character’s journal';
      } else {
        if (!inJournal) reasons.push(storyGateReason(ticketCaseGate, context));
        key = quest.id + ':kerman-contact';
        label = 'Contact Mr. Kerman through the Intelligence Center laptop';
      }
    }
    const reason = { label, source: quest.url };
    if (inJournal) {
      reasons.push({ ...reason, state: 'met', ...(objective ? { evidenceLabel: 'Recorded objective · ' + objective.description } : {}) });
    } else {
      const unrecorded = storyRulesVerified && (quest.unlockLabel || quest.id === ticketCaseGate.targetId) ? 'unmet' : 'unknown';
      reasons.push({ ...reason, key, state: confirmed.has(key) ? 'met' : unrecorded });
    }
  }
  return availabilityResult(recorded.get(quest.id), reasons);
}

const eventLabels = {
  active:'The event is currently active', upcoming:'The event has not started yet',
  archived:'The event has ended', unknown:'The current event window is unconfirmed',
};

function eventWindow(quest, context) {
  const event = context.events.get(quest.eventId);
  const inMode = !event?.modes || event.modes.includes(context.mode);
  const status = inMode ? eventStatus(event, context.now) : 'unknown';
  const next = inMode && nextEventBoundary(event, context.now);
  const reason = {
    label:inMode ? eventLabels[status] : 'This event is unavailable in the selected mode',
    state:!inMode ? 'unmet' : status === 'active' ? 'met' : status === 'unknown' ? 'unknown' : 'unmet',
    source:status === 'archived' ? event?.endSourceUrl || event?.extensionSourceUrl || event?.archiveUrl || event?.sourceUrl : event?.sourceUrl,
  };
  if (reason.state === 'unknown') reason.unknownKind = 'source';
  if (next) reason.nextCheckAt = next;
  return { status, reason };
}

function evaluate(quest, context) {
  if (quest.kind === 'story') return evaluateStory(quest, context);
  const { profile, confirmed, recorded, byId, mode } = context;
  const window = quest.kind === 'event' ? eventWindow(quest,context) : null;
  const reasons = window ? [window.reason] : [];
  function add(label, state, details) { reasons.push({ label, state, ...details }); }
  // Only permanent side quests belong to the character's completion denominator.
  // An undocumented rule or a changeable requirement cannot rule a task out.
  function characterRule(label, state, details) {
    add(label, state, {...details, ...(quest.kind !== 'event' && state === 'unmet' && {permanent:true})});
  }
  function manual(label, key, source = quest.url, details = {}) {
    add(label, confirmed.has(key) ? 'met' : 'unknown', { key, source, ...details });
  }
  const met = value => value ? 'met' : 'unmet';
  const conflicts = quest.startReference?.conflicts || [];
  function disputed(conflict, primary, alternative, label) {
    if (primary === alternative) add(label, primary, { source: conflict.source });
    else manual(label + '. Confirm the offer in game.', quest.id + ':' + conflict.id, conflict.source, { unknownKind: 'source' });
  }
  const gates = quest.gates;
  const prerequisites = quest.requirements ?? (quest.prerequisites || []).map(id => ({ id, statuses: ['complete'] }));
  const level = Number.isInteger(profile.level) && profile.level >= 1 && profile.level <= 79 ? profile.level : null;
  if (quest.level > 0) {
    const alternate = conflicts.find(c => c.kind === 'alternateLevel' && c.nativeLevel === quest.level && c.alternateLevel > 0);
    if (alternate) {
      const label = 'Minimum PMC level · tarkov.dev ' + quest.level + ', TarkovTracker ' + alternate.alternateLevel;
      disputed(alternate, level === null ? 'unknown' : met(level >= quest.level), level === null ? 'unknown' : met(level >= alternate.alternateLevel), label);
    } else add('PMC level ' + quest.level + ' or higher', level !== null ? met(level >= quest.level) : quest.level === 1 ? 'met' : 'unknown');
  }
  if (quest.faction !== 'Any') {
    const knownFaction = ['USEC', 'BEAR'].includes(quest.faction);
    if (knownFaction) characterRule(quest.faction + ' operatives only',
      ['USEC', 'BEAR'].includes(profile.faction) ? met(profile.faction === quest.faction) : 'unknown', {profileField:'faction'});
    else manual('The source does not identify an eligible faction. Confirm this quest is offered to your faction.', quest.id + ':faction', quest.wikiUrl || quest.url, { unknownKind: 'source' });
  }

  for (const [requirements, excluded] of [[prerequisites, false], [gates?.excludes || [], true]]) {
    for (const requirement of requirements) {
      const related = byId.get(requirement.id);
      const statuses = requirement.statuses || [];
      const names = statuses.map(s => !excluded && s === 'active' ? 'accepted' : taskStates[s] || s);
      const name = related?.name || 'Referenced quest';
      const label = name + (excluded ? ' must not be ' : ' must be ') + (names.join(' or ') || 'in the required state');
      const details = { excludedQuest:excluded, allowedStatuses:statuses, ...(related ? { questId: requirement.id } : {}), ...(requirement.source ? { source: requirement.source } : {}) };
      const current = recorded.get(requirement.id);
      const satisfies = excluded ? matchesQuestExclusion(statuses,current) : matchesQuestRequirement(statuses,current,allowsFailedAcceptance(quest,related));
      if (!related && retiredQuestIds(mode,context.seasonId).has(requirement.id)) {
        if (!excluded) add('Current prerequisite unverified. The source lists a retired quest.', 'unknown', {unknownKind:'source',source:requirement.source || quest.url});
        else if (satisfies) add('Your recorded outcome on a retired alternative conflicts with this task.', 'unmet', details);
        continue;
      }
      const alternative = !excluded && conflicts.find(c => c.kind === 'alternatePrerequisite'
        && c.nativeQuestId === requirement.id && byId.has(c.alternateQuestId)
        && statuses.length && statuses.every(status => c.nativeStatuses?.includes(status))
        && c.nativeStatuses.every(status => statuses.includes(status))
        && c.alternateStatuses?.length && c.alternateStatuses.every(status => Object.hasOwn(taskStates, status)));
      if (alternative && related) {
        const second = byId.get(alternative.alternateQuestId);
        disputed(alternative, met(satisfies), met(matchesQuestRequirement(alternative.alternateStatuses,recorded.get(second.id),allowsFailedAcceptance(quest,second))),
          'Previous quest · tarkov.dev lists ' + related.name + ' (' + names.join(' or ') + '), TarkovTracker lists '
          + second.name + ' (' + alternative.alternateStatuses.map(status => taskStates[status]).join(' or ') + ')');
      } else if ((!related && !current) || !statuses.length || statuses.some(status => !Object.hasOwn(taskStates, status))) {
        manual(label, [quest.id, excluded ? 'exclude' : 'require', requirement.id, ...statuses].join(':'), requirement.source || quest.url, { ...details, unknownKind: 'source' });
      } else {
        add(label, met(excluded ? !satisfies : satisfies), details);
      }
    }
  }

  if (gates?.anyOfTasks?.length) {
    const options = gates.anyOfTasks;
    const done = options.find(r => matchesQuestRequirement(r.statuses, recorded.get(r.id)));
    const ids = options.map(r => r.id);
    const availableOptions = options.filter(r => byId.has(r.id));
    const names = availableOptions.map(r => byId.get(r.id).name);
    const state = done ? 'met' : availableOptions.length === options.length ? 'unmet' : 'unknown';
    add('Complete ' + (names.join(' or ') || 'one of the alternative quests'), state, {
      anyOfTasks:options, qualifyingQuestIds:ids, requiredCount:1, completedCount:done ? 1 : 0, source:options[0].source,
      ...(done ? {questId:done.id} : {}), ...(state === 'unknown' ? {unknownKind:'source'} : {}),
    });
  }
  if (gates?.modes?.length) {
    const allowed = gates.modes.map(key => key === 'pvp-season' ? 'seasonal' : key);
    const known = Object.hasOwn(MODES, mode) && allowed.every(key => Object.hasOwn(MODES, key));
    characterRule('Game mode ' + allowed.map(key => MODES[key] || key).join(' or '),
      allowed.includes(mode) ? 'met' : known ? 'unmet' : 'unknown');
  }
  const extra = supplementalQuestGates(quest.id, mode, quest.slug);
  const giver = questGiverAccess(quest, context.data, context.progress);
  const ownAccess = giver?.row;
  const hasLoyaltyGate = gates?.traders?.some(r => r.traderId === ownAccess?.id && r.type === 'level'
    && ((['>=','=','=='].includes(r.compare) && r.value >= 1) || (r.compare === '>' && r.value >= 0)));
  if (ownAccess && !ownAccess.accessible && !giver.direct && !hasLoyaltyGate) {
    add(ownAccess.name + ' trader access', 'unmet', {
      traderId:ownAccess.id, traderMetric:'level', accessRequirement:true, evidenceLabel:ownAccess.evidenceLabel,
      source:ownAccess.source, questId:ownAccess.questId, objectiveId:ownAccess.objectiveId,
    });
  }
  for (const req of gates?.traders || []) {
    const metric = req.type === 'level' ? 'loyalty level' : req.type === 'reputation' ? 'standing' : req.type;
    const label = req.trader + ' ' + metric + ' ' + (operators[req.compare] || req.compare || '') + ' ' + req.value;
    const structured = (req.type === 'level' || req.type === 'reputation') && typeof req.traderId === 'string'
      && req.traderId.length > 0 && Number.isFinite(req.value) && Object.hasOwn(comparisons, req.compare);
    if (!structured) {
      manual(label, [quest.id, 'trader', req.id, req.type, req.compare, req.value].join(':'), req.source || quest.url, { unknownKind: 'source' });
      continue;
    }
    const loyalty = context.progress.get(req.traderId);
    const standing = req.type === 'reputation' ? loyalty?.standing ?? traderStanding(profile,req.traderId,mode,0,context.data) : null;
    const value = standing ? standing.value : loyalty?.level;
    const state = Number.isFinite(value) ? met(comparisons[req.compare](value, req.value)) : 'unknown';
    const details = { traderId: req.traderId, traderMetric: req.type, comparison:req.compare, threshold:req.value, source:req.source || quest.url };
    if (standing && standing.value !== null) {
      details.evidenceLabel = standing.evidenceLabel;
      if (standing.source && !req.source) details.source = standing.source;
    }
    if (req.type === 'level' && loyalty) {
      Object.assign(details, { evidenceLabel:loyalty.evidenceLabel, questId:loyalty.questId, objectiveId:loyalty.objectiveId });
      if (loyalty.source && !req.source) details.source = loyalty.source;
      const tier = context.data.traderLoyalty?.[req.traderId]?.levels?.find(row => row.level === req.value);
      const floor = tier?.requiredPlayerLevel ?? context.data.traderLevelFloors?.[req.traderId]?.[req.value];
      if (state === 'unmet' && loyalty.manualLevel === null && req.compare === '>=' && level !== null && Number.isInteger(floor) && level < floor) {
        details.evidenceLabel = req.trader + ' loyalty level ' + req.value + ' requires PMC level ' + floor + '.';
        if (!req.source && Object.hasOwn(MODES, mode)) details.source = context.data.traderLoyaltySource?.url || 'https://json.tarkov.dev/' + providerMode(mode) + '/traders';
      } else if (state === 'unmet' && loyalty.accessible && loyalty.manualLevel === null && req.compare === '>=' && Number.isFinite(tier?.requiredReputation)) {
        const amount = loyalty.standing?.value;
        details.evidenceLabel = 'LL' + req.value + ' needs ' + tier.requiredReputation.toFixed(2) + ' standing · ' + (amount == null ? 'current standing unknown' : amount.toFixed(2) + ' recorded');
        if (!req.source && context.data.traderLoyaltySource?.url) details.source = context.data.traderLoyaltySource.url;
      }
    }
    add(label, state, details);
  }

  for (const req of gates?.other || []) {
    if (req.type === 'dialogue' && extra.some(gate => gate.dialogueId === req.id)) continue;
    const key = [quest.id, req.type, req.id, req.variableId, req.compare, req.value].filter(value => value != null).join(':');
    if (req.type === 'dialogue') {
      if (quest.supplement === 'lightkeeper' && req.label && context.storyRulesVerified) {
        add(req.label, confirmed.has(key) ? 'met' : 'unmet', { key, source: quest.wikiUrl || quest.url });
      } else manual(req.label || 'Complete the required dialogue with ' + ((req.traders || []).join(' or ') || quest.trader), key);
    } else if (req.type === 'globalVariable') {
      const compare = Object.hasOwn(comparisons, req.compare) && comparisons[req.compare];
      const criterion = countedMilestone(quest, req, context, compare, operators[req.compare]);
      if (criterion) reasons.push(criterion);
      else {
        const pool = req.taskPool;
        const label = pool ? 'The qualifying ' + quest.trader + ' LL' + pool.loyaltyLevel + ' quest list is unverified.'
          : 'The source does not explain this progression condition.';
        manual(label + ' Confirm that ' + quest.trader + ' offers ' + quest.name + ' in game.', key, req.source || quest.url, { unknownKind: 'source' });
      }
    } else {
      manual('Verify the additional ' + (req.type || 'quest') + ' requirement in game', key, req.source || quest.url, { unknownKind: 'source' });
    }
  }
  if (gates?.prestige != null) {
    const numeric = Number.isInteger(gates.prestige);
    const label = numeric ? 'Prestige ' + gates.prestige + ' required' : 'Verify the required prestige rank';
    if (numeric && Number.isInteger(profile.prestige) && profile.prestige >= 0) {
      add(label, met(profile.prestige >= gates.prestige), { profileField: 'prestige' });
    } else manual(label, 'prestige:' + gates.prestige, quest.wikiUrl || quest.url, numeric ? { profileField: 'prestige' } : { unknownKind: 'source' });
  }

  if (gates?.delayMax > 0 || gates?.delayMin > 0) reasons.push(timerReason(quest, prerequisites, context));

  for (const gate of extra) {
    if (gate.chapterId) {
      const reason = storyGateReason(gate, context);
      // Older PvE profiles could attest to the whole offer before its missing condition was identified.
      const offerKey = quest.id + ':verify-offer';
      if (gate.coversMissingOther && !reason.storyPath && reason.state !== 'met' && confirmed.has(offerKey)) {
        reasons.push(quest.startReference?.offerCheck ? { ...reason, key: undefined, state:'met', evidenceLabel:'In-game offer confirmed for this character' }
          : { ...reason, key: offerKey, state: 'met', label: quest.trader + ' offers this quest in game' });
      } else reasons.push(reason);
    } else if (gate.excludedEdition) {
      const known = isEdition(profile.edition);
      characterRule(gate.label, known ? met(profile.edition !== gate.excludedEdition) : 'unknown', { profileField:'edition', source:gate.source });
    } else if (gate.profileField === 'eodEntitlement') {
      const field = { profileField: gate.profileField };
      const { value, evidenceLabel } = context.entitlement;
      if (value === null) manual(gate.label, gate.id, gate.source, field);
      else characterRule(gate.label, met(value), { ...field, source:gate.source, ...(evidenceLabel && { evidenceLabel }) });
    } else manual(gate.label, gate.id, gate.source);
  }

  // A zero upstream minimum and empty conditions occur on known mid-story quests.
  // Never interpret that combination, or an incomplete legacy record, as a level-one unlock.
  const unlisted = !gates || !gates.minimumLevel && !prerequisites.length && !gates.traders?.length
    && !gates.other?.length && !gates.anyOfTasks?.length && !gates.prestige && !extra.length;
  const coveredField = gates?.missingFields?.length === 1 && gates.missingFields[0] === 'otherRequirements'
    && (quest.startReference?.coversMissingOther || extra.some(gate => gate.coversMissingOther));
  const eventOffer = quest.startReference?.offerCheck;
  if (eventOffer) {
    manual(eventOffer.label, eventOffer.id, eventOffer.source, { unknownKind: 'source' });
  } else if (!gates || (gates.incomplete && !coveredField) || unlisted) {
    manual('Confirm that ' + quest.trader + ' offers this quest in game (unlock conditions are incomplete)',
      quest.id + ':verify-offer', quest.wikiUrl || quest.url, { unknownKind: 'source' });
  }

  const result = availabilityResult(recorded.get(quest.id), reasons);
  const outcome = choiceOutcome(profile,context.data.quests,quest.id);
  if (outcome?.winner) result.choiceFailure = {id:outcome.winner.id,name:outcome.winner.name};
  if (outcome?.conflict) {
    result.choiceConflict = outcome.conflict.map(q => ({id:q.id,name:q.name}));
    result.reasons.push({state:'unknown', unknownKind:'character',
      label:'Conflicting hand-ins are recorded. Reopen the incorrect completion in your journal.',
      evidenceLabel:outcome.conflict.map(q => q.name).join(' / ')});
  }
  if (window) result.eventStatus = window.status;
  return result;
}

function classifyUnreachable(results, {byId, recorded}) {
  // A failed quest may be restartable. A completed hand-in or a known
  // winning sibling proves its recorded outcome cannot change in game.
  function terminalOutcome(id) {
    const parent = results.get(id);
    if (!parent || parent.choiceConflict || byId.get(id).repeatable === true) return '';
    const name = byId.get(id).name;
    if (parent.status === 'completed') return name + ' was completed on this character.';
    if (parent.status === 'failed' && parent.choiceFailure) {
      return name + ' failed when ' + parent.choiceFailure.name + ' was completed.';
    }
    return '';
  }

  function impossibleRequirement(id, excluded) {
    const final = terminalOutcome(id);
    if (final) return final;
    if (!excluded && results.get(id)?.status === 'unavailable') {
      return byId.get(id).name + ' is unavailable on this character.';
    }
    return '';
  }

  // Work from established outcomes through the dependency graph until no new
  // tasks are ruled out. Cycles alone cannot establish unavailability.
  let changed;
  do {
    changed = false;
    for (const [id, result] of results) {
      if (result.status !== 'blocked' || (byId.get(id).kind ?? 'side') !== 'side') continue;
      for (const reason of result.reasons) {
        if (reason.state !== 'unmet') continue;
        let evidence;
        if (reason.anyOfTasks) {
          const options = reason.anyOfTasks;
          // Published alternatives each have their own set of acceptable statuses.
          // An unresolved or still possible option keeps the offer reachable.
          const closed = options.every(option => option.statuses?.length
            && option.statuses.every(status => Object.hasOwn(taskStates,status))
            && !matchesQuestRequirement(option.statuses, recorded.get(option.id))
            && impossibleRequirement(option.id, false));
          if (closed) evidence = 'Every listed prerequisite is unavailable or has a different final outcome.';
        } else if (reason.questId && typeof reason.excludedQuest === 'boolean') {
          evidence = impossibleRequirement(reason.questId, reason.excludedQuest);
        }
        if (evidence) {
          Object.assign(reason, {permanent:true, evidenceLabel:evidence});
          result.status = 'unavailable';
          changed = true;
        }
      }
    }
  } while (changed);
}

export function questAvailability(data, profile = {}, now = Date.now(), progress = traderProgress(data, profile)) {
  const byId = new Map(data.quests.map(quest => [quest.id, quest]));
  const recorded = recordedQuestStates(profile,data.quests);
  const accepted = [...recorded].filter(([, state]) => state === 'active' || state === 'complete')
    .map(([id]) => byId.get(id)).filter(Boolean);
  const entitlement = eodQuestEntitlement(profile, byId, recorded, data.source?.mode);
  const chapters = data.quests.filter(quest => quest.kind === 'story');
  const checkedStory = new Map();
  for (const chapter of chapters) {
    const saved = new Set(profile.completedObjectives?.[chapter.id] || []);
    if (!saved.size) continue;
    const known = (chapter.objectives || []).filter(objective => saved.has(objective.id));
    if (known.length) checkedStory.set(chapter.id, known);
  }
  const campaignStarted = checkedStory.size > 0 || accepted.some(quest => quest.kind === 'story');
  const seasonId = data.source?.season?.id;
  const storySeasonVerified = data.storySeasonVerified === true;
  const mode = data.source?.mode;
  const storyRulesVerified = mode === 'regular' || mode === 'pve' || (mode === 'seasonal' && storySeasonVerified);
  const events = new Map((data.events || []).map(event => [event.id,event]));
  const context = { events, profile, confirmed: new Set(profile.confirmedGates || []), recorded, byId, checkedStory, entitlement,
    data, progress,
    mode, now, campaignStarted, storySeasonVerified, storyRulesVerified, seasonId };
  const results = new Map(data.quests.map(quest => [quest.id, evaluate(quest, context)]));
  classifyUnreachable(results, context);
  return results;
}
