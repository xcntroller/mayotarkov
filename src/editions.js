import { activeSeasonModifiers, untarCard } from './season-modifiers.js';
import { MODES, providerMode } from './modes.js';
import { supplementalQuestGates } from './quest-gates.js';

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

// An accepted or completed EoD-only quest can confirm otherwise unknown account history.
export function eodQuestEntitlement(profile, byId, recorded, mode) {
  const value = eodEntitlement(profile);
  if (value !== null) return { value };
  for (const [id, status] of recorded) {
    if (status !== 'active' && status !== 'complete') continue;
    const quest = byId.get(id);
    if (!quest || quest.kind === 'event') continue;
    if (supplementalQuestGates(id,mode,quest.slug).some(gate => gate.profileField === 'eodEntitlement')) {
      return { value:true, evidenceLabel:quest.name + ' · ' + (status === 'complete' ? 'completed' : 'active') };
    }
  }
  return { value:null };
}

export const roundStanding = value => Math.round(value * 1_000_000) / 1_000_000;
export const signedStanding = value => (value > 0 ? '+' : '') + value.toFixed(2);

export function traderStanding(profile, traderId, mode, questDelta = 0, data) {
  const edition = byId.get(profile.edition);
  const supported = Object.hasOwn(MODES, mode);
  let source;
  let baseline = supported && traderId === FENCE_ID ? 0 : null;
  if (supported && edition && hasEditionStanding(traderId)) {
    if (traderId === FENCE_ID && edition.id === 'unheard') {
      baseline = 0.5;
      source = 'https://www.escapefromtarkov.com/support/knowledge/537';
    } else {
      baseline = premium.has(edition.id) ? 0.2 : 0;
      source = 'https://tarkovtracker.org/api/tarkov/editions?gameMode=' + providerMode(mode);
    }
  }
  const noLove = traderId === FENCE_ID && activeSeasonModifiers({mode,data,state:profile})?.has('no-love-from-fence');
  if (noLove) {
    baseline = -7;
    source = untarCard.source;
  }
  const saved = profile.traderStanding?.[traderId];
  const manual = Number.isFinite(saved) ? saved : null;
  // A measured in-game value already includes all quest gains recorded when it
  // was entered. Only subsequent differences should change that measurement.
  const anchor = profile.traderStandingAtQuestDelta?.[traderId];
  const sinceCalibration = roundStanding(questDelta - (Number.isFinite(anchor) ? anchor : questDelta));
  const automatic = baseline === null ? null : roundStanding(baseline + questDelta);
  const value = manual === null ? automatic : roundStanding(manual + sinceCalibration);
  let evidenceLabel = 'Starting standing is unlisted';
  if (manual !== null) evidenceLabel = 'Recorded standing · ' + manual;
  else if (noLove) evidenceLabel = 'No Love from Fence starting standing · −7.00';
  else if (baseline !== null) {
    evidenceLabel = edition ? edition.name + ' starting standing · ' + baseline.toFixed(2) : 'Default standing · 0.00';
  }
  const change = manual === null ? questDelta : sinceCalibration;
  if (change) evidenceLabel += ' · ' + signedStanding(change) + ' from recorded quests';
  return { value, automatic, baseline, manual, questDelta, sinceCalibration, evidenceLabel, source:manual === null && baseline !== null ? source : undefined };
}
