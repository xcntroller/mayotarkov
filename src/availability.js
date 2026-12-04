import { countedMilestone, traderAccessReasons } from './quest-milestones.js';
import { MODES, providerMode } from './modes.js';
import { directStoryGrant, supplementalQuestGates, ticketCaseGate } from './quest-gates.js';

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
    const objective = (related.objectives || []).find(o => gate.objectiveIds.includes(o.id));
    if (objective) reason.objectiveId = objective.id;
    if (storyRulesVerified) {
      const match = checkedStory.get(related.id)?.find(o => gate.objectiveIds.includes(o.id));
      if (match) return { ...reason, objectiveId: match.id, state: 'met', evidenceLabel: related.name + ' · ' + match.description };
      if (gate.allowChapterCompletion && recorded.get(related.id) === 'complete') {
        return { ...reason, state: 'met', evidenceLabel: related.name + ' completed' };
      }
    }
  }
  // An accepted quest proves its shared one-time story milestone even when the
  // player hasn't recorded that specific dialogue or handover in the chapter.
  if (gate.unlockedTasks && storyRulesVerified) {
    const id = gate.unlockedTasks.find(id => byId.has(id) && ['active', 'complete'].includes(recorded.get(id)));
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
    const objective = checkedStory.get(quest.id)?.[0];
    const inJournal = ['active', 'complete'].includes(recorded.get(quest.id)) || Boolean(objective);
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

function evaluate(quest, context) {
  if (quest.kind === 'story') return evaluateStory(quest, context);
  const { profile, confirmed, recorded, byId, mode } = context;
  const reasons = [];
  function add(label, state, details) { reasons.push({ label, state, ...details }); }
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
    if (knownFaction) add(quest.faction + ' operatives only', ['USEC', 'BEAR'].includes(profile.faction) ? met(profile.faction === quest.faction) : 'unknown');
    else manual('The source does not identify an eligible faction. Confirm this quest is offered to your faction.', quest.id + ':faction', quest.wikiUrl || quest.url, { unknownKind: 'source' });
  }

  for (const [requirements, excluded] of [[prerequisites, false], [gates?.excludes || [], true]]) {
    for (const requirement of requirements) {
      const related = byId.get(requirement.id);
      const statuses = requirement.statuses || [];
      const names = statuses.map(s => taskStates[s] || s);
      const name = related?.name || 'Referenced quest';
      const label = name + (excluded ? ' must not be ' : ' must be ') + (names.join(' or ') || 'in the required state');
      const details = { ...(related ? { questId: requirement.id } : {}), ...(requirement.source ? { source: requirement.source } : {}) };
      const current = recorded.get(requirement.id);
      const satisfies = statuses.some(status => status === current);
      const alternative = !excluded && conflicts.find(c => c.kind === 'alternatePrerequisite'
        && c.nativeQuestId === requirement.id && byId.has(c.alternateQuestId)
        && statuses.length && statuses.every(status => c.nativeStatuses?.includes(status))
        && c.nativeStatuses.every(status => statuses.includes(status))
        && c.alternateStatuses?.length && c.alternateStatuses.every(status => Object.hasOwn(taskStates, status)));
      if (alternative && related) {
        const second = byId.get(alternative.alternateQuestId);
        disputed(alternative, met(satisfies), met(alternative.alternateStatuses.includes(recorded.get(second.id))),
          'Previous quest · tarkov.dev lists ' + related.name + ' (' + names.join(' or ') + '), TarkovTracker lists '
          + second.name + ' (' + alternative.alternateStatuses.map(status => taskStates[status]).join(' or ') + ')');
      } else if ((!related && !current) || !statuses.length || statuses.some(status => !Object.hasOwn(taskStates, status))) {
        manual(label, [quest.id, excluded ? 'exclude' : 'require', requirement.id, ...statuses].join(':'), requirement.source || quest.url, { ...details, unknownKind: 'source' });
      } else {
        add(label, met(excluded ? !satisfies : satisfies), details);
      }
    }
  }

  if (gates?.modes?.length) {
    const allowed = gates.modes.map(key => key === 'pvp-season' ? 'seasonal' : key);
    add('Game mode ' + allowed.map(key => MODES[key] || key).join(' or '), mode ? met(allowed.includes(mode)) : 'unknown');
  }
  const extra = supplementalQuestGates(quest.id, mode, quest.slug);
  const ownAccess = context.traderAccess.get(quest.trader);
  const hasLoyaltyGate = gates?.traders?.some(r => r.trader === quest.trader && r.type === 'level' && r.compare === '>=' && r.value >= 1);
  const alreadyRequiresAccess = hasLoyaltyGate || (ownAccess?.state !== 'unmet'
    && (extra.some(g => g.chapterId && g.dialogueId) || prerequisites.some(r => r.id === ownAccess?.questId && r.statuses?.includes('complete'))));
  // These optional quests are offered directly during Boreas. The nine To the Light
  // tasks have their own trader-access rules and a specific start conversation.
  if (ownAccess && !alreadyRequiresAccess && !directStoryGrant(quest) && quest.supplement !== 'lightkeeper') {
    reasons.push({ ...ownAccess });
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
    const value = req.type === 'level' ? profile.traderLevels?.[req.traderId] : profile.traderStanding?.[req.traderId];
    const valid = req.type === 'level' ? Number.isInteger(value) && value >= 0 && value <= 4 : Number.isFinite(value);
    const details = { traderId: req.traderId, traderMetric: req.type, ...(req.source ? { source: req.source } : {}) };
    let state = valid ? met(comparisons[req.compare](value, req.value)) : 'unknown';
    const access = context.traderAccess.get(req.traderId);
    if (!valid && req.type === 'level' && req.compare === '>=' && req.value > 0 && access?.state === 'unmet') {
      state = 'unmet';
      details.evidenceLabel = access.evidenceLabel;
    } else if (!valid && req.type === 'level' && req.compare === '>=' && req.value === 1 && access) {
      // Being able to trade establishes only LL1. A recorded turn-in or a high PMC
      // level never proves a higher loyalty level or a specific standing value.
      details.evidenceLabel = access.evidenceLabel;
      if (access.state === 'met') {
        state = 'met';
        details.evidenceLabel = access.evidenceLabel || access.label;
      } else if (req.trader === quest.trader) {
        const dialogue = extra.find(gate => gate.dialogueId && confirmed.has(gate.id));
        if (dialogue) { state = 'met'; details.evidenceLabel = dialogue.label; }
      }
    }
    if (!valid && req.type === 'level' && req.compare === '>=' && level !== null) {
      const floor = context.traderLevelFloors?.[req.traderId]?.[req.value];
      if (Number.isInteger(floor) && level < floor) {
        state = 'unmet';
        if (!details.source && Object.hasOwn(MODES, mode)) details.source = 'https://json.tarkov.dev/' + providerMode(mode) + '/traders';
        details.evidenceLabel = req.trader + ' loyalty level ' + req.value + ' requires PMC level ' + floor + '.';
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
      if (gate.coversMissingOther && reason.state !== 'met' && confirmed.has(offerKey)) {
        reasons.push(quest.startReference?.offerCheck ? { ...reason, key: undefined, state:'met', evidenceLabel:'In-game offer confirmed for this character' }
          : { ...reason, key: offerKey, state: 'met', label: quest.trader + ' offers this quest in game' });
      } else reasons.push(reason);
    } else if (gate.profileField === 'eodEntitlement') {
      const field = { profileField: gate.profileField };
      if (typeof profile.eodEntitlement === 'boolean') add(gate.label, met(profile.eodEntitlement), { ...field, source: gate.source });
      else if (context.eodProof) add(gate.label, 'met', { ...field, source: gate.source, evidenceLabel: context.eodProof.name + ' · ' + taskStates[recorded.get(context.eodProof.id)] });
      else manual(gate.label, gate.id, gate.source, field);
    } else manual(gate.label, gate.id, gate.source);
  }

  // A zero upstream minimum and empty conditions occur on known mid-story quests.
  // Never interpret that combination, or an incomplete legacy record, as a level-one unlock.
  const unlisted = !gates || !gates.minimumLevel && !prerequisites.length && !gates.traders?.length
    && !gates.other?.length && !gates.prestige && !extra.length;
  const coveredField = gates?.missingFields?.length === 1 && gates.missingFields[0] === 'otherRequirements'
    && extra.some(gate => gate.coversMissingOther);
  const eventOffer = quest.startReference?.offerCheck;
  if (eventOffer) {
    manual(eventOffer.label, eventOffer.id, eventOffer.source, { unknownKind: 'source' });
  } else if (!gates || (gates.incomplete && !coveredField) || unlisted) {
    manual('Confirm that ' + quest.trader + ' offers this quest in game (unlock conditions are incomplete)',
      quest.id + ':verify-offer', quest.wikiUrl || quest.url, { unknownKind: 'source' });
  }

  return availabilityResult(recorded.get(quest.id), reasons);
}

export function questAvailability(data, profile = {}, now = Date.now()) {
  const byId = new Map(data.quests.map(quest => [quest.id, quest]));
  const recorded = new Map();
  for (const [ids, value] of [[profile.activeQuests, 'active'], [profile.failedQuests, 'failed'], [profile.completedQuests, 'complete']]) {
    for (const id of ids || []) recorded.set(id, value);
  }
  const accepted = [...recorded].filter(([, state]) => state === 'active' || state === 'complete')
    .map(([id]) => byId.get(id)).filter(Boolean);
  const eodProof = accepted.find(q => supplementalQuestGates(q.id, data.source?.mode, q.slug).some(g => g.profileField === 'eodEntitlement'));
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
  const context = { profile, confirmed: new Set(profile.confirmedGates || []), recorded, byId, checkedStory, eodProof,
    traderLevelFloors: data.traderLevelFloors,
    mode, now, campaignStarted, storySeasonVerified, storyRulesVerified, seasonId };
  context.traderAccess = traderAccessReasons(context, accepted.filter(q => !directStoryGrant(q)));
  return new Map(data.quests.map(quest => [quest.id, evaluate(quest, context)]));
}
