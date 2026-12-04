import { providerMode } from './modes.js';
import bundled from './hideout-reference.json' with { type: 'json' };

const positiveInteger = n => Number.isInteger(n) && n > 0;
const idString = value => typeof value === 'string' && value.length > 0;
const upgradeFields = ['itemRequirements', 'stationLevelRequirements', 'skillRequirements', 'traderRequirements'];
const comparisons = ['>=', '>', '<=', '<', '=', '==', '!='];

export function hideoutSource(mode, updatedAt, localizedAt, seasonId) {
  return { mode, url: 'https://json.tarkov.dev/' + providerMode(mode) + '/hideout', updatedAt, localizedAt,
    ...(mode === 'seasonal' && seasonId ? { seasonId } : {}) };
}

function normalizeLevel(raw, lang) {
  let incomplete = Object.keys(raw).some(key => /requirements$/i.test(key) && !upgradeFields.includes(key)
    && (!Array.isArray(raw[key]) || raw[key].length > 0));
  function requirements(field, read) {
    if (!Array.isArray(raw[field])) {
      incomplete = true;
      return [];
    }
    const result = [];
    for (const row of raw[field]) {
      const requirement = row && idString(row.id) && read(row);
      if (requirement) result.push({ id: row.id, ...requirement });
      else incomplete = true;
    }
    return result;
  }
  const itemRequirements = requirements('itemRequirements', row => {
    if (!idString(row.item) || !positiveInteger(row.count)) return null;
    const foundInRaid = row.attributes?.foundInRaid;
    if (typeof foundInRaid !== 'boolean' || Object.keys(row.attributes || {}).some(key => key !== 'foundInRaid')) incomplete = true;
    return { itemId: row.item, count: row.count, foundInRaid: typeof foundInRaid === 'boolean' ? foundInRaid : null };
  });
  const stationRequirements = requirements('stationLevelRequirements', row =>
    idString(row.station) && positiveInteger(row.level) && { stationId: row.station, level: row.level });
  const skillRequirements = requirements('skillRequirements', row =>
    idString(row.skill) && positiveInteger(row.level) && { skillId: row.skill, level: row.level });
  const traderRequirements = requirements('traderRequirements', row => {
    if (!idString(row.trader) || !idString(row.requirementType) || !Number.isFinite(row.value)) return null;
    if (row.requirementType !== 'level' || !comparisons.includes(row.compareMethod)) incomplete = true;
    return { traderId: row.trader, type: row.requirementType, compare: row.compareMethod ?? null, value: row.value };
  });
  const bonuses = (Array.isArray(raw.bonuses) ? raw.bonuses : []).filter(bonus => bonus && idString(bonus.type)).map(bonus => ({
    type: bonus.type, name: lang[bonus.name] || '', value: Number.isFinite(bonus.value) ? bonus.value : null,
    ...(typeof bonus.passive === 'boolean' ? { passive: bonus.passive } : {}),
    ...(typeof bonus.production === 'boolean' ? { production: bonus.production } : {}),
    ...(bonus.skill ? { skill: bonus.skill } : {}), ...(Array.isArray(bonus.slotItems) ? { slotItems: bonus.slotItems } : {}),
  }));
  return { id: raw.id, level: raw.level, description: lang[raw.description] || '',
    constructionTime: Number.isFinite(raw.constructionTime) && raw.constructionTime >= 0 ? raw.constructionTime : null,
    itemRequirements, stationRequirements, skillRequirements, traderRequirements, bonuses, ...(incomplete ? { incomplete: true } : {}) };
}

export function normalizeHideout(stations, lang = {}, images = bundled.images) {
  return Object.values(stations || {}).flatMap(raw => {
    if (!raw || !idString(raw.id) || !idString(raw.normalizedName) || !Array.isArray(raw.levels)) return [];
    const levels = raw.levels.filter(level => level && idString(level.id) && positiveInteger(level.level))
      .map(level => normalizeLevel(level, lang)).sort((a, b) => a.level - b.level);
    if (!levels.length) return [];
    const name = lang[raw.name] || raw.normalizedName.replaceAll('-', ' ');
    const image = typeof raw.imageLink === 'string' && raw.imageLink.startsWith('https://assets.tarkov.dev/')
      ? images[raw.imageLink] || raw.imageLink : '';
    return [{ id: raw.id, slug: raw.normalizedName, name, image, levels }];
  });
}

function matching(source, mode, seasonId) {
  return source?.mode === mode && (mode !== 'seasonal' || Boolean(seasonId && source.seasonId === seasonId));
}

// The static reference backfills previously cached markets without another network request.
// A new seasonal character can only use construction data published for its own season.
export function withHideoutCatalog(data) {
  const { mode, season } = data.source;
  if (matching(data.hideoutSource, mode, season?.id) && data.hideoutStations?.length) return data;
  const entry = bundled.modes[mode];
  if (entry && matching(entry.source, mode, season?.id)) {
    return { ...data, hideoutSource: { ...entry.source, status: 'bundled' }, hideoutStations: bundled.catalogs[entry.catalog] };
  }
  return { ...data, hideoutStations: [], hideoutSource: { ...hideoutSource(mode, null, null, season?.id), status: 'unavailable' } };
}
