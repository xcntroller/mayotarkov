import { traderProgress } from './quest-milestones.js';
import { EDITIONS, traderStanding } from './editions.js';
import { MODES, providerMode } from './modes.js';

// TarkovTracker publishes defaultStashLevel and defaultCultistCircleLevel per
// edition. Unheard's larger storage capacity exceeds the four buildable grades.
const stashByEdition = { standard:1, 'left-behind':2, 'prepare-for-escape':3, 'edge-of-darkness':4, unheard:5 };
const editionNames = new Map(EDITIONS.map(edition => [edition.id,edition.name]));
const compares = new Map([
  ['>=',(a,b) => a >= b], ['>',(a,b) => a > b], ['<=',(a,b) => a <= b], ['<',(a,b) => a < b],
  ['=',(a,b) => a === b], ['==',(a,b) => a === b], ['!=',(a,b) => a !== b],
]);
const operatorLabels = { '>=':'≥', '<=':'≤', '==':'=', '!=':'≠' };

function stationRows(data, state) {
  const rows = new Map();
  const mode = data.source?.mode;
  const source = Object.hasOwn(MODES, mode) ? 'https://tarkovtracker.org/api/tarkov/editions?gameMode=' + providerMode(mode) : '';
  const edition = editionNames.get(state.edition);
  for (const station of data.hideoutStations || []) {
    const upgrades = (station.levels || []).filter(u => Number.isSafeInteger(u.level) && u.level > 0).sort((a,b) => a.level - b.level);
    const maxLevel = upgrades.at(-1)?.level || 0;
    let automaticLevel = 0;
    let editionStash = null;
    let automaticEvidenceLabel = 'No construction recorded';
    if (station.slug === 'stash') {
      const editionLevel = edition ? stashByEdition[state.edition] : 1;
      automaticLevel = Math.min(editionLevel,maxLevel);
      automaticEvidenceLabel = edition ? edition + ' starting stash' : 'Base stash included with every edition';
      if (state.edition === 'unheard') {
        editionStash = { level:editionLevel, columns:10, rows:72,
          source:'https://store.steampowered.com/app/4090980/', levelSource:source };
      }
    } else if (station.slug === 'cultist-circle' && state.edition === 'unheard') {
      automaticLevel = Math.min(1,maxLevel);
      automaticEvidenceLabel = edition + ' starting Cultist Circle';
    }
    const saved = state.hideoutLevels?.[station.id];
    const manualLevel = saved === 0 || upgrades.some(upgrade => upgrade.level === saved) ? saved : null;
    const level = manualLevel ?? automaticLevel;
    rows.set(station.id, {
      station, upgrades, level, maxLevel, automaticLevel, manualLevel, automaticEvidenceLabel,
      evidenceLabel:manualLevel === null ? automaticEvidenceLabel : 'Recorded station level ' + manualLevel,
      source:automaticLevel > 0 ? source : '', ...(editionStash ? { editionStash } : {}),
    });
  }
  return rows;
}

function condition(kind, targetId, label, current, required, compare = '>=') {
  const test = compares.get(compare);
  const known = Number.isFinite(current) && Number.isFinite(required) && test;
  return { kind, targetId, label, current, required, compare, state:known ? (test(current,required) ? 'met' : 'unmet') : 'unknown' };
}

function stationCondition(req, rows) {
  const target = rows.get(req.stationId);
  const name = target?.station.name || 'Unlisted station';
  const required = Number.isInteger(req.level) && req.level >= 0 ? req.level : null;
  // A referenced tier absent from this mode's data cannot establish an upgrade.
  const current = target && (required === 0 || target.upgrades.some(u => u.level === required)) ? target.level : null;
  return condition('station',req.stationId,name + ' level ' + (required ?? 'unlisted'),current,required);
}

function skillCondition(req, skills, state) {
  const skill = skills.get(req.skillId);
  const saved = state.skillLevels?.[req.skillId];
  const known = Number.isInteger(saved) && saved >= 0 && saved <= 51;
  const current = skill ? (known ? saved : 0) : null;
  const required = Number.isInteger(req.level) && req.level >= 0 ? req.level : null;
  return condition('skill',req.skillId,(skill?.name || 'Unlisted skill') + ' level ' + (required ?? 'unlisted'),current,required);
}

function traderCondition(req, traders, state, mode) {
  const trader = traders.get(req.traderId);
  let current = null;
  if (req.type === 'level') {
    const manual = state.traderLevels?.[req.traderId];
    current = trader?.level ?? (Number.isInteger(manual) && manual >= 0 && manual <= 4 ? manual : null);
  } else if (req.type === 'reputation') {
    current = (trader?.standing ?? traderStanding(state,req.traderId,mode)).value;
  }
  const metric = req.type === 'level' ? 'loyalty level' : req.type === 'reputation' ? 'standing' : 'requirement';
  const compare = req.compare || '';
  const label = (trader?.name || req.trader || 'Unlisted trader') + ' ' + metric + ' ' + (operatorLabels[compare] || compare) + ' ' + (req.value ?? 'unlisted');
  return { ...condition('trader',req.traderId,label,current,req.value,compare), metric:req.type };
}

function upgradeInfo(row, upgrade, rows, skills, traders, data, state) {
  const stationRules = upgrade.stationRequirements || [];
  const requirements = stationRules.map(req => stationCondition(req,rows));
  if (upgrade.level > 1 && !stationRules.some(req => req.stationId === row.station.id && req.level === upgrade.level - 1)) {
    requirements.push(stationCondition({ stationId:row.station.id, level:upgrade.level - 1 },rows));
  }
  for (const rule of upgrade.skillRequirements || []) requirements.push(skillCondition(rule,skills,state));
  for (const rule of upgrade.traderRequirements || []) requirements.push(traderCondition(rule,traders,state,data.source?.mode));
  // The wall appears and deteriorates in-game. A construction record has no
  // timestamp from which to infer that a later wall stage is already visible.
  if (row.station.slug === 'defective-wall' && upgrade.level <= 3) {
    requirements.push({ kind:'observation', label:'Check whether this wall stage is visible in your hideout',
      state:row.level >= upgrade.level ? 'met' : 'unknown', source:'https://escapefromtarkov.fandom.com/wiki/Hideout#Defective_Wall' });
  }
  if (upgrade.incomplete) requirements.push({ kind:'source', label:'Some upgrade requirements are unlisted', state:'unknown' });
  let status = 'eligible';
  if (row.level >= upgrade.level) status = 'built';
  else if (requirements.some(r => r.state === 'unmet')) status = 'locked';
  else if (requirements.some(r => r.state === 'unknown')) status = 'unverified';
  return { level:upgrade.level, upgrade, requirements, materials:upgrade.itemRequirements || [], status };
}

// Eligibility covers construction order and the journal's known prerequisites.
// Item requirements remain a shopping list until the player records construction.
export function hideoutProgress(data, state = {}, traders) {
  const rows = stationRows(data,state);
  const skills = new Map((data.skills || []).map(skill => [skill.id,skill]));
  const traderLevels = traders ?? (Array.isArray(data.quests) ? traderProgress(data,state) : new Map());
  for (const row of rows.values()) {
    row.levels = row.upgrades.map(upgrade => upgradeInfo(row,upgrade,rows,skills,traderLevels,data,state));
    row.next = row.levels.find(info => info.level > row.level) || null;
  }
  return rows;
}

export function remainingHideoutMaterials(data, state = {}, { scope = 'all' } = {}) {
  const result = [];
  for (const row of stationRows(data,state).values()) {
    const remaining = row.upgrades.filter(upgrade => upgrade.level > row.level);
    const next = remaining[0];
    for (const upgrade of scope === 'next' ? remaining.slice(0,1) : remaining) {
      for (const material of upgrade.itemRequirements || []) {
        result.push({ station:row.station, level:upgrade.level, material, next:upgrade === next });
      }
    }
  }
  return result;
}
