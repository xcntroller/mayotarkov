import { recordedQuestStates } from './quest-milestones.js';

const gameId = /^[a-f0-9]{24}$/i;
const notification = /^(?:[a-f0-9]{24,64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const validTime = n => Number.isSafeInteger(n) && n > 0 && n < 253402300800000;
const own = (value,key) => Object.hasOwn(value,key);

export function eftProfile(value) {
  return typeof value === 'string' && gameId.test(value) ? value.toLowerCase() : '';
}

export function companionQuestIndex(ctx) {
  const names = new Map(), ambiguous = new Set(), statuses = {};
  const recorded = recordedQuestStates(ctx.state,ctx.data.quests || []);
  for (const q of ctx.data.quests || []) {
    if (q.repeatable || !q.name) continue;
    for (const field of new Set([q.id,q.providerId,q.providerQuestId])) {
      const id = eftProfile(field);
      if (!id) continue;
      if (names.has(id)) ambiguous.add(id);
      names.set(id,q.name);
      const status = recorded.get(q.id);
      if (status) statuses[id] = status === 'complete' ? 'completed' : status;
    }
  }
  for (const id of ambiguous) { names.delete(id); delete statuses[id]; }
  const profile = eftProfile(ctx.state.questInboxProfile);
  const start = ctx.data.source.season?.start;
  return {quests:Object.fromEntries(names),statuses,...(profile && {profile}),
    ...(ctx.mode === 'seasonal' && validTime(start) && {since:start})};
}

// Only normalized, approved quest receipts cross from the desktop to the journal.
export async function readCompanionInbox(file, character, connectedProfile) {
  if (!file || file.size > 16 * 1024 * 1024) throw new Error('Choose a companion quest inbox under 16 MB.');
  let value;
  try { value = JSON.parse(await file.text()); } catch { throw new Error('Could not read the quest inbox. Retry after the companion finishes saving.'); }
  return parseCompanionInbox(value,character,connectedProfile);
}

export function parseCompanionInbox(value,character,connectedProfile) {
  if (value?.kind !== 'mayotarkov.quest-inbox' || value.schemaVersion !== 1 || !Array.isArray(value.events) || value.events.length > 100000) {
    throw new Error('Choose the quest inbox saved by the desktop companion. The character export is a different file.');
  }
  const season = character.data.source?.season?.id || null;
  if (value.mode !== character.mode || value.seasonId !== season) throw new Error('This inbox belongs to another mode or season. Switch to its journal to import it.');
  const profile = eftProfile(value.profile);
  if (!profile || (connectedProfile && connectedProfile !== profile) ||
      (character.state.questInboxProfile && character.state.questInboxProfile !== profile)) {
    throw new Error('This inbox belongs to a different EFT character. Check the source character before linking it.');
  }
  const malformed = () => { throw new Error('The quest inbox contains an invalid receipt. Reopen or rebuild it in the companion.'); };
  const events = value.events.map(row => {
    if (!row || typeof row !== 'object' || !eftProfile(row.questId) || !validTime(row.time) ||
        !['active','failed','completed'].includes(row.status) || !['log','message'].includes(row.timeSource) ||
        (own(row,'observedAt') && !validTime(row.observedAt)) ||
        (own(row,'eventId') && (typeof row.eventId !== 'string' || !notification.test(row.eventId))) ||
        (own(row,'mode') && row.mode !== value.mode) || (own(row,'seasonId') && row.seasonId !== season) ||
        (own(row,'profile') && eftProfile(row.profile) !== profile)) malformed();
    return {questId:row.questId.toLowerCase(),status:row.status,time:row.time,timeSource:row.timeSource,mode:value.mode,seasonId:season,profile,
      ...(row.eventId && {eventId:row.eventId.toLowerCase()}),...(row.observedAt && {observedAt:row.observedAt})};
  });
  return {events,profiles:[{mode:value.mode,profile,time:events.reduce((latest,e) => Math.max(latest,e.time),0) || Date.now()}],files:1,profile};
}
