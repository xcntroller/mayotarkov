import { choiceOutcome, choiceSiblings, opposingFactionQuestIds } from './quest-outcomes.js';
import { eventStatus } from './event-catalog.js';
import { MODES } from './modes.js';
import { chaptersForChoice, storyCompletionBlock, storyProfileMode } from './story-choices.js';
import { questStatusPatch } from './quests.js';

const fields = { completed:'completedQuests', failed:'failedQuests', active:'activeQuests' };
const validStatus = status => typeof status === 'string' && Object.hasOwn(fields,status);
const validTime = value => Number.isSafeInteger(value) && value > 0;
const validKey = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(id)
  && id !== 'prototype' && !Object.hasOwn(Object.prototype,id);

function statusOf(state, id) {
  for (const [status,field] of Object.entries(fields)) if (state[field]?.includes(id)) return status;
  return '';
}

// A delayed desktop approval must respect a newer change made in the web journal.
export function manualQuestTimes(raw) {
  return Object.fromEntries(Object.entries(raw || {}).filter(([id,time])=>validKey(id) && validTime(time)));
}
export function recordManualQuestTimes(previous,next,patch,now = Date.now()) {
  const edited = new Set();
  if (Object.values(fields).some(field=>Object.hasOwn(patch,field))) {
    const ids = new Set(Object.values(fields).flatMap(field=>[...(previous[field] || []),...(next[field] || [])]));
    for (const id of ids) if (statusOf(previous,id) !== statusOf(next,id)) edited.add(id);
  }
  for (const field of ['objectiveCounts','completedObjectives']) {
    if (!Object.hasOwn(patch,field)) continue;
    const ids = new Set([...Object.keys(previous[field] || {}),...Object.keys(next[field] || {})]);
    for (const id of ids) {
      if (JSON.stringify(previous[field]?.[id]) !== JSON.stringify(next[field]?.[id])) edited.add(id);
    }
  }
  if (patch.storyChoices) {
    const groups = new Set([...Object.keys(previous.storyChoices || {}),...Object.keys(next.storyChoices || {})]);
    for (const id of groups) if (previous.storyChoices?.[id] !== next.storyChoices?.[id]) {
      for (const chapter of chaptersForChoice(id)) edited.add(chapter);
    }
  }
  if (patch.questCompletedAt) {
    const cleared = {...previous.clearedQuestTimes};
    for (const id of Object.keys(previous.questCompletedAt || {})) {
      if (!next.questCompletedAt?.[id] && statusOf(previous,id) === 'completed' && statusOf(next,id) === 'completed') cleared[id] = now;
    }
    for (const id of Object.keys(cleared)) if (next.questCompletedAt?.[id] || statusOf(next,id) !== 'completed') delete cleared[id];
    next.clearedQuestTimes = cleared;
  }
  if (edited.size) next.manualQuestTimes = {...previous.manualQuestTimes,...Object.fromEntries([...edited].map(id=>[id,now]))};
}

export function normalizeQuestLogReceipts(raw) {
  const valid = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return valid;
  for (const [id,r] of Object.entries(raw)) {
    if (!validKey(id) || !r || !validTime(r.time) || !validStatus(r.status) || typeof r.owned !== 'boolean') continue;
    const reversible = r.status === 'failed' && r.owned && validTime(r.failureAt) && r.failureAt <= r.time && typeof r.priorActive === 'boolean';
    valid[id] = { time:r.time, status:r.status, owned:r.owned, ...(validKey(r.eventId) ? {eventId:r.eventId} : {}),
      ...(reversible ? {failureAt:r.failureAt,priorActive:r.priorActive} : {}) };
  }
  return valid;
}

// Record that the journal has been corrected even if the player later returns
// to the same status. Other profile edits leave an import's ownership intact.
export function protectManualQuestLogEdits(previous, patch) {
  if (patch.questLogReceipts || !Object.values(fields).some(field => Object.hasOwn(patch,field))) return patch;
  const next = { ...previous,...patch };
  let receipts;
  for (const [id,receipt] of Object.entries(previous.questLogReceipts || {})) {
    if (receipt.owned && statusOf(previous,id) !== statusOf(next,id)) {
      receipts ??= { ...previous.questLogReceipts };
      receipts[id] = { ...receipt,owned:false };
    }
  }
  return receipts ? { ...patch,questLogReceipts:receipts } : patch;
}

function catalogueIndex(quests) {
  const index = new Map();
  for (const q of quests || []) {
    if (!validKey(q.id) || !['side','story','event'].includes(q.kind ?? 'side') || q.repeatable === true) continue;
    for (const id of new Set([q.id,q.providerId,q.providerQuestId].filter(validKey))) {
      if (!index.has(id)) index.set(id,[]);
      index.get(id).push(q);
    }
  }
  return index;
}

function journalQuest(candidates, events, mode, time, now) {
  if (!candidates?.length) return null;
  const possible = [];
  let everyRunEnded = true;
  for (const q of candidates) {
    if (q.kind !== 'event') continue;
    const event = events.get(q.eventId);
    if (!event || (event.modes && !event.modes.includes(mode))) return null;
    const atObservation = eventStatus(event,time);
    if (atObservation === 'unknown') return null;
    if (atObservation !== 'archived') everyRunEnded = false;
    if (atObservation === 'active') possible.push(q);
  }
  // An old event and a reissued permanent offer may share the same game ID.
  // Never send an observation from the event's run to the new side task.
  if (!possible.length && everyRunEnded) possible.push(...candidates.filter(q => q.kind !== 'event'));
  if (possible.length !== 1) return null;
  const quest = possible[0];
  return quest.kind !== 'event' || eventStatus(events.get(quest.eventId),now) === 'active' ? quest : null;
}

function selectObservation(observations) {
  const byMessage = new Map();
  const ordered = [];
  for (const event of observations) {
    if (!validKey(event.eventId)) { ordered.push(event); continue; }
    const earlier = byMessage.get(event.eventId);
    if (earlier && earlier.status !== event.status) {
      return { event,ambiguous:'One notification ID has conflicting quest states.' };
    }
    // A redelivery can have a newer log header. Retain the original message
    // time where available, or otherwise the first observed delivery time.
    if (!earlier || (event.timeSource === 'message' && earlier.timeSource !== 'message')
      || (event.timeSource === earlier.timeSource && event.time < earlier.time)) byMessage.set(event.eventId,event);
  }
  ordered.push(...byMessage.values());
  ordered.sort((a,b) => a.time - b.time);
  const latest = ordered.at(-1);
  const tied = ordered.filter(e => e.time === latest.time);
  if (tied.some(e => e.status !== latest.status)) {
    return { event:latest,ambiguous:'Different quest states have the same latest timestamp.' };
  }
  const event = tied.find(e => e.timeSource === 'message') || latest;
  // Multiple deliveries of a completion can have different log times or IDs.
  // Only game message timestamps in the latest completed state can date a hand-in.
  let completionTime;
  if (event.status === 'completed') {
    const previous = ordered.findLast(e => e.status !== 'completed')?.time ?? 0;
    completionTime = ordered.find(e => e.status === 'completed' && e.time > previous && e.timeSource === 'message')?.time;
  }
  return { event, completionTime, reversesTerminal:ordered.some(e => e.status !== 'active' && e.status !== event.status) };
}

function decision(id, current, receipt, selected, resolve, approved, manualAt) {
  const { event, ambiguous, reversesTerminal } = selected;
  if (ambiguous) return ['conflict',ambiguous,false];
  if (receipt && (event.time < receipt.time || (event.status === receipt.status
    && (event.time === receipt.time || (event.eventId && event.eventId === receipt.eventId))))) {
    return ['unchanged','This notification was already processed or superseded.'];
  }
  if (receipt && event.status !== receipt.status && (event.time === receipt.time || (event.eventId && event.eventId === receipt.eventId))) {
    return ['conflict','The observation contradicts a previously processed notification.',false];
  }
  if (current === event.status) return ['unchanged','Your journal already has this status.'];
  const manual = (current || receipt) && !(receipt?.owned && current === receipt.status);
  const terminal = reversesTerminal || (current && current !== 'active');
  if (approved && manualAt && event.time <= manualAt) {
    const reason = 'The journal has a manual edit made after this observation.';
    return resolve?.has(id) ? ['apply',reason,true] : ['conflict',reason,true];
  }
  // Approval on the desktop covers ordinary forward progress on an active task.
  // Ambiguous messages and reversals of terminal outcomes still need review.
  if (approved && current === 'active' && !terminal && event.timeSource === 'message') {
    return ['apply','Approved game notification advances your active quest.'];
  }
  if (manual || terminal) {
    const reason = manual ? 'The log differs from your manually recorded status.' : 'The log would replace a completed or failed status.';
    return resolve?.has(id) ? ['apply',reason,true] : ['conflict',reason,true];
  }
  return ['apply',current ? 'A later notification advances the recorded quest.' : 'The quest has no recorded status.'];
}

export function planQuestLogImport(data,state,events,{ mode,profile,since = 0,now = Date.now(),resolve,approved = false } = {}) {
  const rows = [], patch = {}, counts = { apply:0,unchanged:0,conflict:0,ignored:0 };
  const observations = Array.isArray(events) ? events : [];
  const season = data.source?.season;
  const seasonOpen = mode !== 'seasonal' || (season?.id && validTime(season.start) && validTime(season.end) && season.start <= now && now < season.end);
  if (!Object.hasOwn(MODES,mode) || data.source?.mode !== mode || typeof profile !== 'string' || !profile.trim()
    || !validTime(now) || !Number.isSafeInteger(since) || since < 0 || !seasonOpen) {
    counts.ignored = observations.length;
    return { rows,patch,counts };
  }
  const index = catalogueIndex(data.quests);
  const runs = new Map((data.events || []).map(event => [event.id,event]));
  const grouped = new Map();
  for (const e of observations) {
    if (!e || e.profile !== profile || e.mode !== mode || !validTime(e.time) || e.time > now || e.time < since
      || !validKey(e.questId) || !validStatus(e.status)
      || (mode === 'seasonal' && (e.time < season.start || e.time >= season.end || (e.seasonId && e.seasonId !== season.id)))) {
      counts.ignored++;
      continue;
    }
    const q = journalQuest(index.get(e.questId),runs,mode,e.time,now);
    if (!q) { counts.ignored++; continue; }
    if (!grouped.has(q)) grouped.set(q,[]);
    grouped.get(q).push(e);
  }

  const opposing = opposingFactionQuestIds(data.quests,state.faction);
  const receipts = normalizeQuestLogReceipts(state.questLogReceipts);
  let draft = {...state,[storyProfileMode]:mode};
  // Resolve the status and exact hand-in dates of any side quests first. Each chapter
  // is then checked at its own game-message completion time, not the file scan time.
  const selectedById = new Map([...grouped].map(([q,group]) => [q.id,selectObservation(group)]));
  const ordered = [...grouped.keys()].sort((a,b) => {
    const left = selectedById.get(a.id).event, right = selectedById.get(b.id).event;
    return Number(a.kind === 'story') - Number(b.kind === 'story') || left.time - right.time
      || Number(right.status === 'completed') - Number(left.status === 'completed');
  });
  for (const quest of ordered) {
    const id = quest.id;
    const selected = selectedById.get(id);
    const {event} = selected;
    if (opposing?.has(id)) {
      counts.conflict++;
      rows.push({questId:id,name:quest.name,status:event.status,previous:statusOf(state,id),time:event.time,
        action:'conflict',reason:quest.name + ' is for ' + quest.faction + '. Check this character’s faction to import its progress.',resolvable:false});
      continue;
    }
    const winner = choiceOutcome(draft,data.quests,id)?.winner;
    const winningTime = winner && draft.questCompletedAt?.[winner.id];
    const beforeHandIn = Number.isSafeInteger(winningTime) && event.time < winningTime && event.timeSource === 'message';
    const current = winner && !beforeHandIn ? 'failed' : statusOf(state,id);
    const old = receipts[id];
    let [action,reason,resolvable = false] = decision(id,current,old,selected,resolve,approved,state.manualQuestTimes?.[id]);
    const otherCompletion = event.status === 'completed' && choiceSiblings(data.quests,id)
      .find(q => !opposing?.has(q.id) && selectedById.get(q.id)?.event.status === 'completed');
    if (otherCompletion) {
      [action,reason,resolvable] = ['conflict','The logs report two exclusive hand-ins. Check the completed trader in your journal.',false];
    } else if (winner && event.status !== 'failed' && !(beforeHandIn && event.status === 'active')) {
      [action,reason,resolvable] = ['conflict','Reopen ' + winner.name + ' in the journal before changing this alternative.',false];
    } else if (winner && !beforeHandIn && event.status === 'failed' && action !== 'conflict') {
      [action,reason,resolvable] = ['unchanged','Already failed as a result of completing ' + winner.name + '.',false];
    }
    let manualAt = state.manualQuestTimes?.[id] || 0;
    const clearedAt = state.clearedQuestTimes?.[id];
    if (approved && current === 'completed' && event.status === current && selected.completionTime &&
      !draft.questCompletedAt?.[id] && (!old || old.status !== 'completed' && event.time > old.time) &&
      clearedAt >= selected.completionTime && action === 'unchanged') {
      manualAt = Math.max(manualAt,clearedAt);
      reason = 'You cleared the hand-in time after this notification.';
      resolvable = true;
      action = resolve?.has(id) ? 'apply' : 'conflict';
    }
    if (approved && event.status === 'completed' && current !== 'completed' && (action === 'apply' || resolvable)) {
      const newer = choiceSiblings(data.quests,id).filter(q => !opposing?.has(q.id) &&
        (state.manualQuestTimes?.[q.id] || 0) >= event.time && !state.failedQuests?.includes(q.id) &&
        (state.activeQuests?.includes(q.id) || state.completedObjectives?.[q.id]?.length || Object.keys(state.objectiveCounts?.[q.id] || {}).length));
      if (newer.length) {
        manualAt = Math.max(manualAt,...newer.map(q=>state.manualQuestTimes[q.id]));
        reason = 'This hand-in would fail ' + newer.map(q=>q.name).join(', ') + ', which you updated more recently.';
        action = resolve?.has(id) ? 'apply' : 'conflict';
        resolvable = true;
      }
    }
    if ((action === 'apply' || resolvable) && quest.kind === 'story' && event.status === 'completed' && current !== 'completed') {
      const block = storyCompletionBlock(draft,id,selected.completionTime);
      if (block) [action,reason,resolvable] = ['conflict',block,false];
    }
    const fresh = !old || event.time > old.time;
    const matchingReceipt = old && event.eventId && old.eventId === event.eventId;
    if (action !== 'conflict' && fresh && !matchingReceipt) {
      const owned = action === 'apply' || Boolean(old?.owned && current === old.status && current === event.status);
      const next = action === 'apply' && current !== event.status ? questStatusPatch(draft,quest,event.status,selected.completionTime) : {};
      if (selected.completionTime && (action === 'apply' || old?.status !== 'completed') && !draft.questCompletedAt?.[id]) {
        next.questCompletedAt = { ...draft.questCompletedAt,[id]:selected.completionTime };
        if (action === 'unchanged') { action = 'apply'; reason = 'Add the game notification’s completion time.'; }
      } else if (action === 'apply' && event.status !== 'completed' && draft.questCompletedAt?.[id]) {
        next.questCompletedAt = { ...draft.questCompletedAt };
        delete next.questCompletedAt[id];
      }
      const receipt = { time:event.time,status:event.status,owned,...(validKey(event.eventId) ? {eventId:event.eventId} : {}) };
      if (owned && event.status === 'failed' && choiceSiblings(data.quests,id).length) {
        if (action === 'apply' && (!current || current === 'active') && event.timeSource === 'message') {
          Object.assign(receipt,{failureAt:event.time,priorActive:current === 'active'});
        } else if (old?.owned && old.failureAt) {
          Object.assign(receipt,{failureAt:old.failureAt,priorActive:old.priorActive});
        }
      }
      receipts[id] = receipt;
      if (event.status === 'completed' && selected.completionTime) {
        // A watch scan may see the failure before the matching hand-in. Convert only a log-owned,
        // reliably dated failure into a derived one; keep earlier or manually corrected records.
        for (const sibling of choiceSiblings(data.quests,id)) {
          if (opposing?.has(sibling.id)) continue;
          const prior = receipts[sibling.id];
          if (!prior?.owned || prior.status !== 'failed' || !(prior.failureAt >= selected.completionTime)
            || !draft.failedQuests?.includes(sibling.id)) continue;
          next.failedQuests = (next.failedQuests || draft.failedQuests).filter(failed => failed !== sibling.id);
          if (prior.priorActive) next.activeQuests = [...new Set([...(next.activeQuests || draft.activeQuests || []),sibling.id])];
          const {failureAt,priorActive,...original} = prior;
          receipts[sibling.id] = {...original,owned:false};
        }
      }
      Object.assign(patch,next,{questLogReceipts:receipts});
      draft = { ...draft,...next };
    }
    counts[action]++;
    rows.push({ questId:id,name:quest.name,status:event.status,previous:current,time:event.time,action,reason,resolvable,...(approved && {manualAt}) });
  }
  rows.sort((a,b) => b.time - a.time || a.questId.localeCompare(b.questId));
  return { rows,patch,counts };
}
