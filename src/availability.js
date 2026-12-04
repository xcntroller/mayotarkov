import { MODES } from './modes.js';
import { supplementalQuestGates, ticketCaseGate } from './quest-gates.js';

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
  if (recordedState) return { status: taskStates[recordedState], reasons };
  if (reasons.some(reason => reason.state === 'unmet')) return { status: 'blocked', reasons };
  if (reasons.some(reason => reason.state === 'unknown')) return { status: 'needs-confirmation', reasons };
  return { status: 'available', reasons };
}

// Only checklist IDs that still belong to this character's chapter and mode can supply evidence.
// Completing a chapter records the outcome independently of its optional routes.
function storyGateReason(gate, context) {
  const { byId, checkedStory, confirmed, mode, recorded, storySeasonVerified } = context;
  const chapter = byId.get(gate.chapterId);
  const related = chapter?.kind === 'story' ? chapter : null;
  const reason = { label: gate.label, source: gate.source };
  if (related) {
    reason.questId = related.id;
    const objective = (related.objectives || []).find(o => gate.objectiveIds.includes(o.id));
    if (objective) reason.objectiveId = objective.id;
    if (mode !== 'seasonal' || storySeasonVerified) {
      const match = checkedStory.get(related.id)?.find(o => gate.objectiveIds.includes(o.id));
      if (match) return { ...reason, objectiveId: match.id, state: 'met', evidenceLabel: related.name + ' · ' + match.description };
      if (gate.allowChapterCompletion && recorded.get(related.id) === 'complete') {
        return { ...reason, state: 'met', evidenceLabel: related.name + ' completed' };
      }
    }
  }
  // These four optional tasks share the same one-time handover. Accepting one proves
  // it took place even if the player tracks side tasks without checking story objectives.
  if (gate.unlockedTasks && (mode !== 'seasonal' || storySeasonVerified)) {
    const id = gate.unlockedTasks.find(id => byId.has(id) && ['active', 'complete'].includes(recorded.get(id)));
    if (id) return { ...reason, state: 'met', evidenceLabel: byId.get(id).name + ' · ' + taskStates[recorded.get(id)] };
  }
  return { ...reason, key: gate.id, state: confirmed.has(gate.id) ? 'met' : 'unknown' };
}

function evaluateStory(quest, context) {
  const { mode, recorded, confirmed, checkedStory, campaignStarted, storySeasonVerified, seasonId } = context;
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
    const inJournal = recorded.has(quest.id) || Boolean(objective);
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
      reasons.push({ ...reason, key, state: confirmed.has(key) ? 'met' : 'unknown' });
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
  const gates = quest.gates;
  const prerequisites = quest.requirements ?? (quest.prerequisites || []).map(id => ({ id, statuses: ['complete'] }));
  const level = Number.isInteger(profile.level) && profile.level >= 1 && profile.level <= 79 ? profile.level : null;
  if (quest.level > 0) {
    add('PMC level ' + quest.level + ' or higher', level !== null ? met(level >= quest.level) : quest.level === 1 ? 'met' : 'unknown');
  }
  if (quest.faction !== 'Any') {
    const knownFaction = ['USEC', 'BEAR'].includes(quest.faction);
    if (knownFaction) add(quest.faction + ' operatives only', ['USEC', 'BEAR'].includes(profile.faction) ? met(profile.faction === quest.faction) : 'unknown');
    else manual('Verify your faction is eligible for this quest', quest.id + ':faction');
  }

  for (const [requirements, excluded] of [[prerequisites, false], [gates?.excludes || [], true]]) {
    for (const requirement of requirements) {
      const related = byId.get(requirement.id);
      const statuses = requirement.statuses || [];
      const names = statuses.map(s => taskStates[s] || s);
      const name = related?.name || 'Referenced quest';
      const label = name + (excluded ? ' must not be ' : ' must be ') + (names.join(' or ') || 'in the required state');
      const details = related ? { questId: requirement.id } : {};
      const current = recorded.get(requirement.id);
      const satisfies = statuses.some(status => status === current);
      if ((!related && !current) || !statuses.length || statuses.some(status => !Object.hasOwn(taskStates, status))) {
        manual(label, [quest.id, excluded ? 'exclude' : 'require', requirement.id, ...statuses].join(':'), quest.url, details);
      } else {
        add(label, met(excluded ? !satisfies : satisfies), details);
      }
    }
  }

  if (gates?.modes?.length) {
    const allowed = gates.modes.map(key => key === 'pvp-season' ? 'seasonal' : key);
    add('Game mode ' + allowed.map(key => MODES[key] || key).join(' or '), mode ? met(allowed.includes(mode)) : 'unknown');
  }
  for (const req of gates?.traders || []) {
    const metric = req.type === 'level' ? 'loyalty level' : req.type === 'reputation' ? 'standing' : req.type;
    const label = req.trader + ' ' + metric + ' ' + (operators[req.compare] || req.compare || '') + ' ' + req.value;
    const structured = (req.type === 'level' || req.type === 'reputation') && typeof req.traderId === 'string'
      && req.traderId.length > 0 && Number.isFinite(req.value) && Object.hasOwn(comparisons, req.compare);
    if (!structured) {
      manual(label, [quest.id, 'trader', req.id, req.type, req.compare, req.value].join(':'));
      continue;
    }
    const value = req.type === 'level' ? profile.traderLevels?.[req.traderId] : profile.traderStanding?.[req.traderId];
    const valid = req.type === 'level' ? Number.isInteger(value) && value >= 1 && value <= 4 : Number.isFinite(value);
    add(label, valid ? met(comparisons[req.compare](value, req.value)) : 'unknown',
      { traderId: req.traderId, traderMetric: req.type });
  }

  const extra = supplementalQuestGates(quest.id, mode, quest.slug);
  for (const req of gates?.other || []) {
    if (req.type === 'dialogue' && extra.some(gate => gate.dialogueId === req.id)) continue;
    const key = [quest.id, req.type, req.id, req.variableId, req.compare, req.value].filter(value => value != null).join(':');
    if (req.type === 'dialogue') {
      manual(req.label || 'Complete the required dialogue with ' + ((req.traders || []).join(' or ') || quest.trader), key);
    } else if (req.type === 'globalVariable') {
      // The public API identifies the server flag and threshold but does not publish its player-facing meaning.
      manual('Verify the server progression requirement for ' + quest.name + ' in game', key);
    } else {
      manual('Verify the additional ' + (req.type || 'quest') + ' requirement in game', key);
    }
  }
  if (gates?.prestige != null) {
    const numeric = Number.isInteger(gates.prestige);
    const label = numeric ? 'Prestige ' + gates.prestige + ' required' : 'Verify the required prestige rank';
    if (numeric && Number.isInteger(profile.prestige)) add(label, met(profile.prestige >= gates.prestige));
    else manual(label, 'prestige:' + gates.prestige);
  }

  if (gates?.delayMax > 0 || gates?.delayMin > 0) reasons.push(timerReason(quest, prerequisites, context));

  for (const gate of extra) {
    if (gate.chapterId) {
      const reason = storyGateReason(gate, context);
      // Older PvE profiles could attest to the whole offer before its missing condition was identified.
      const offerKey = quest.id + ':verify-offer';
      if (gate.coversMissingOther && reason.state === 'unknown' && confirmed.has(offerKey)) {
        reasons.push({ ...reason, key: offerKey, state: 'met', label: quest.trader + ' offers this quest in game' });
      } else reasons.push(reason);
    } else manual(gate.label, gate.id, gate.source);
  }

  // A zero upstream minimum and empty conditions occur on known mid-story quests.
  // Never interpret that combination, or an incomplete legacy record, as a level-one unlock.
  const unlisted = !gates || !gates.minimumLevel && !prerequisites.length && !gates.traders?.length
    && !gates.other?.length && !gates.prestige && !extra.length;
  const coveredField = gates?.missingFields?.length === 1 && gates.missingFields[0] === 'otherRequirements'
    && extra.some(gate => gate.coversMissingOther);
  if (!gates || (gates.incomplete && !coveredField) || unlisted) {
    manual('Confirm that ' + quest.trader + ' offers this quest in game (unlock conditions are incomplete)',
      quest.id + ':verify-offer', quest.wikiUrl || quest.url);
  }

  return availabilityResult(recorded.get(quest.id), reasons);
}

export function questAvailability(data, profile = {}, now = Date.now()) {
  const byId = new Map(data.quests.map(quest => [quest.id, quest]));
  const recorded = new Map();
  for (const [ids, value] of [[profile.activeQuests, 'active'], [profile.failedQuests, 'failed'], [profile.completedQuests, 'complete']]) {
    for (const id of ids || []) recorded.set(id, value);
  }
  const chapters = data.quests.filter(quest => quest.kind === 'story');
  const checkedStory = new Map();
  for (const chapter of chapters) {
    const saved = new Set(profile.completedObjectives?.[chapter.id] || []);
    if (!saved.size) continue;
    const known = (chapter.objectives || []).filter(objective => saved.has(objective.id));
    if (known.length) checkedStory.set(chapter.id, known);
  }
  const campaignStarted = checkedStory.size > 0 || chapters.some(quest => recorded.has(quest.id));
  const seasonId = data.source?.season?.id;
  const storySeasonVerified = data.storySeasonVerified === true;
  const context = { profile, confirmed: new Set(profile.confirmedGates || []), recorded, byId, checkedStory,
    mode: data.source?.mode, now, campaignStarted, storySeasonVerified, seasonId };
  return new Map(data.quests.map(quest => [quest.id, evaluate(quest, context)]));
}
