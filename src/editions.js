import { MODES, providerMode } from './modes.js';

export const EDITIONS = Object.freeze([
  { id:'standard', name:'Standard Edition' },
  { id:'left-behind', name:'Left Behind Edition' },
  { id:'prepare-for-escape', name:'Prepare for Escape Edition' },
  { id:'edge-of-darkness', name:'Edge of Darkness Limited Edition' },
  { id:'unheard', name:'The Unheard Edition' },
]);
const byId = new Map(EDITIONS.map(edition => [edition.id, edition]));
export const isEdition = id => byId.has(id);

// The three TarkovTracker editions feeds identify these eight traders by name.
// Ref and in-raid contacts have no published starting standing in that table.
export const FENCE_ID = '579dc571d53a0658a154fbec';
const startingTraders = new Set([
  '54cb50c76803fa8b248b4571', '54cb57776803fa99248b456e', FENCE_ID, '58330581ace78e27b8b10cee',
  '5935c25fb3acc3127c3d8cd9', '5a7c2eca46aef81a7ca2145d', '5ac3b934156ae10c4430e83c', '5c0647fdd443bc2504c2d371',
]);
export const hasEditionStanding = traderId => startingTraders.has(traderId);
const premium = new Set(['prepare-for-escape','edge-of-darkness','unheard']);

const fallingSkiesWaiver = {
  label:'Your edition waives the Prapor loyalty requirement',
  source:'https://escapefromtarkov.fandom.com/wiki/Falling_Skies',
};

export function editionObjectiveWaiver(profile, questId, objectiveId) {
  return questId === '68cbcdc4c964ab83cc0c928e' && objectiveId === '68f3e4d558b556716299f8de' && premium.has(profile.edition)
    ? fallingSkiesWaiver : null;
}

export function eodEntitlement(profile) {
  if (profile.edition === 'edge-of-darkness') return true;
  if (isEdition(profile.edition) && profile.edition !== 'unheard') return false;
  if (typeof profile.eodEntitlement === 'boolean') return profile.eodEntitlement;
  if (profile.confirmedGates?.includes('edge-of-darkness-entitlement')) return true;
  return null;
}

export function traderStanding(profile, traderId, mode) {
  const edition = byId.get(profile.edition);
  const supported = Object.hasOwn(MODES, mode);
  const tracker = supported ? 'https://tarkovtracker.org/api/tarkov/editions?gameMode=' + providerMode(mode) : undefined;
  let source = tracker;
  let baseline = supported && !edition && traderId === FENCE_ID ? 0 : null;
  if (supported && edition && hasEditionStanding(traderId)) {
    baseline = premium.has(edition.id) ? 0.2 : 0;
    if (edition.id === 'unheard' && traderId === FENCE_ID) {
      baseline = 0.5;
      source = 'https://www.escapefromtarkov.com/support/knowledge/537';
    }
  }
  const saved = profile.traderStanding?.[traderId];
  const manual = Number.isFinite(saved) ? saved : null;
  const value = manual ?? baseline;
  let evidenceLabel = 'Starting standing is unlisted';
  if (manual !== null) evidenceLabel = 'Recorded standing · ' + manual;
  else if (baseline !== null) {
    evidenceLabel = edition ? edition.name + ' starting standing · ' + baseline.toFixed(2) : 'Default standing · edition not set';
  }
  return { value, baseline, manual, evidenceLabel, source:manual === null && baseline !== null ? source : undefined };
}
