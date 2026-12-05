import { createKeepSellPlanner } from './keep-sell.js';
import { companionQuestIndex } from './companion-inbox.js';
import { nextEventBoundary } from './event-catalog.js';
import { KORD_SEASON_ID, KORD_FINALE_START, KORD_FINALE_END } from './modes.js';

export function makeCompanionPack(ctx, now = Date.now()) {
  const planner = createKeepSellPlanner(ctx,now);
  const season = ctx.data.source.season;
  return {schemaVersion:1,capabilities:{reservationPlan:1},profile:{name:ctx.state.name,mode:ctx.mode,seasonId:season?.id || null,seasonName:season?.name || null},
    seasonEndsAt:Number.isFinite(season?.end) ? new Date(season.end).toISOString() : null,
    generatedAt:new Date(now).toISOString(),dataAsOf:ctx.data.source.updatedAt,sourceStatus:ctx.data.source.status,readOnly:ctx.readOnly,
    questLog:companionQuestIndex(ctx),choices:Object.fromEntries(planner.choices),
    items:ctx.data.items.map(item => ({
      id:item.id,name:item.name,shortName:item.shortName,width:item.width,height:item.height,stackMaxSize:item.stackMaxSize ?? null,
      types:Array.isArray(item.types) ? item.types.filter(type => typeof type === 'string') : [],
      image:item.image?.startsWith('/data/images/') ? 'https://assets.tarkov.dev/' + item.image.split('/').pop() : item.image,
      advice:planner.companionSummary(item.id),
    }))};
}

// These journal fields never contribute to a scanner price, allocation or log
// binding. New profile fields invalidate conservatively until audited here.
const localOnly = new Set(['progressRecap','watchlist','watchTargets','keyLootRuns','raidPlan','raidReport','unlockGoal','cultistSlots','questLogReceipts','manualQuestTimes','clearedQuestTimes','companionReview','companionStreamId']);
const minute = 60_000;

// Keep arrays in order: they include displayed examples and ordered allocations.
// Sort object keys so storage insertion order cannot change a revision on reload.
function canonicalJson(value) {
  return JSON.stringify(value, (_key, entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
    const keys = Object.keys(entry).sort();
    const ordered = Object.create(null);
    for (const key of keys) ordered[key] = entry[key];
    return ordered;
  });
}

function stateSignature(ctx) {
  const profile = Object.fromEntries(Object.entries(ctx.state).filter(([key]) => !localOnly.has(key)));
  return canonicalJson([ctx.characterKey,ctx.mode,ctx.readOnly,ctx.data.source,profile]);
}

// Availability and sale quotes can change without a journal write or a feed
// refresh. Compute the next boundary only when building, never on a cache hit.
function nextBoundary(ctx, now) {
  let next = Infinity;
  const after = time => { if (time > now && time < next) next = time; };
  const {source} = ctx.data;
  const season = source.season;
  if (ctx.mode === 'seasonal') {
    after(season?.start); after(season?.end);
    if (season?.id === KORD_SEASON_ID) { after(KORD_FINALE_START); after(KORD_FINALE_END); }
  }
  for (const event of ctx.data.events || []) after(nextEventBoundary(event,now));
  for (const record of ctx.availability?.values() || []) {
    for (const reason of record.reasons || []) after(reason.nextCheckAt);
  }
  const fetched = Date.parse(source.fetchedAt), published = Date.parse(source.updatedAt);
  if (source.status === 'cached') { after(fetched); after(fetched + 15 * minute + 1); }
  if (source.status === 'live' || (source.status === 'cached' && now <= fetched + 15 * minute)) {
    after(published); after(published + 1440 * minute + 1);
    if (now <= published + 1440 * minute) {
      for (const item of ctx.data.items || []) {
        const scanned = Date.parse(item.updatedAt);
        after(scanned); after(scanned + 360 * minute + 1);
      }
    }
  }
  return next;
}

async function encode(pack, expiresAt) {
  const {generatedAt,...content} = pack;
  const body = canonicalJson(content);
  const bytes = new TextEncoder().encode(body);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const revision = Array.from(hash, byte => byte.toString(16).padStart(2,'0')).join('');
  // generatedAt is always a UTC ISO timestamp. Reuse the already serialized
  // multi-megabyte payload; this small suffix is entirely ASCII.
  const suffix = ',"generatedAt":' + JSON.stringify(generatedAt) + '}';
  return {pack, json:body.slice(0,-1) + suffix, revision, byteLength:bytes.length - 1 + suffix.length, expiresAt};
}

// Mode data is replaced as a unit when the app refreshes its feed. Retain one
// immutable dataset/character at a time; link and API requests share the same
// in-flight calculation. A failed digest can be retried on the next request.
export function createCompanionSnapshots({build = makeCompanionPack, clock = Date.now} = {}) {
  let last;
  return function snapshot(ctx) {
    const now = clock(), signature = stateSignature(ctx);
    if (last?.data === ctx.data && last.signature === signature && now >= last.created && now < last.expiresAt) return last.result;
    const entry = {data:ctx.data,signature,created:now,expiresAt:nextBoundary(ctx,now)};
    last = entry;
    entry.result = Promise.resolve().then(() => encode(build(ctx,now),entry.expiresAt)).catch(error => {
      if (last === entry) last = null;
      throw error;
    });
    return entry.result;
  };
}

export const companionSnapshot = createCompanionSnapshots();
