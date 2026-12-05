const unique = values => [...new Set(values.filter(Boolean))];
const refId = ref => typeof ref === 'string' ? ref : ref?.id;
const ids = refs => unique((refs || []).map(refId));
const groups = refs => (refs || []).map(group => ids(Array.isArray(group) ? group : [group])).filter(group => group.length);

function localized(feeds, key) {
  return feeds.tasks_en?.[key] || feeds.maps_en?.[key] || feeds.items_en?.[key];
}

function readableName(feeds, ref) {
  const name = typeof ref === 'object' && ref?.name;
  if (!name) return '';
  return localized(feeds, name) || (/^(?:@tt:|[a-f0-9]{24} (?:Name|ShortName)$)/.test(name) ? '' : name);
}

function mapName(feeds, ref) {
  const id = refId(ref);
  return id ? feeds.maps_en?.[id + ' Name'] || readableName(feeds, ref) || '' : '';
}

// These zones or item spawn IDs are shared with unrelated locations in the feed.
// Match the English objective as well as its ID so a changed quest can use new provider assignments.
const mapCorrections = {
  // https://escapefromtarkov.fandom.com/wiki/Vitamins
  '5b478f6886f774464201225a': { description: 'Locate and obtain the chemical container on Factory', maps: ['Factory', 'Night Factory'] },
  // https://escapefromtarkov.fandom.com/wiki/Work_Smarter
  '675c1cf4a757ddd00404f0a6': { description: 'Locate the secret exfil on Customs', maps: ['Customs'] },
};

export function matchesObjectiveMap(objectiveId, description, name) {
  const correction = mapCorrections[objectiveId];
  return !correction || correction.description !== description || correction.maps.includes(name);
}

export function missingGateFields(raw) {
  return ['otherRequirements', 'taskRequirements', 'traderRequirements'].filter(key => !Array.isArray(raw[key]));
}

function raidFailureRule(raw, feeds) {
  const facts = objectiveFacts(raw, feeds, localized(feeds, raw.description) || '');
  // Unpublished targets, zones or outcome predicates cannot establish a definite match.
  const comparable = {
    shoot: facts.raid.targetIds.length && ['hit', 'kill'].includes(facts.raid.shotType),
    extract: facts.raid.exitStatusIds.length || facts.raid.exitName,
    visit: facts.raid.zones.length,
    useItem: facts.itemNeeds.length,
    plantItem: facts.raid.zones.length && facts.itemNeeds.length,
  };
  if (!comparable[raw.type]) facts.raid.unverified = true;
  return { id: raw.id, count: Number.isFinite(raw.count) ? raw.count : null, ...facts,
    ...(raw.compareMethod ? { compareMethod: raw.compareMethod } : {}) };
}

export function questFacts(raw, feeds) {
  const flag = name => typeof raw[name] === 'boolean' ? raw[name] : null;
  const failures = Array.isArray(raw.failConditions)
    ? raw.failConditions.filter(rule => rule.type !== 'taskStatus').map(rule => raidFailureRule(rule, feeds)) : null;
  return {
    kappaRequired: flag('kappaRequired'),
    lightkeeperRequired: flag('lightkeeperRequired'),
    hasRaidFailureConditions: failures ? failures.length > 0 : null, raidFailureRules: failures,
    startingKeys: unique((raw.startRewards?.items || []).filter(r => r.count > 0 && feeds.items?.items?.[refId(r.item)]?.types?.includes('keys')).map(r => refId(r.item))),
    neededKeys: (raw.neededKeys || []).map(group => ({ map: mapName(feeds, group.map), itemIds: ids(group.keys) })),
  };
}

const itemRoles = {
  findItem: 'find', giveItem: 'handover', plantItem: 'plant', mark: 'marker',
  useItem: 'use', sellItem: 'sell', buildWeapon: 'build',
  findQuestItem: 'quest-find', giveQuestItem: 'quest-handover', plantQuestItem: 'quest-plant',
};

// These are equipment actions in the provider schema. Buying a marker, using
// a trader flare, or assembling a weapon from purchased parts is allowed.
// A future explicit item-origin condition always takes precedence.
const raidSupplies = new Set([
  '5991b51486f77447b112d44f', '5ac78a9b86f7741cca0bbd8d', // MS2000, Signal Jammer
  '62178c4d4ecf221597654e3d', '62389be94d5d474bf712e709', // red flares
  '624c0b3340357b5f566e8766', '62389ba9a63f32501b1b4451', // yellow flares
]);
export function objectiveItemOrigin(role, itemIds, given) {
  if (typeof given === 'boolean') return given;
  if (given != null) return null;
  if (role === 'build' || (role === 'marker' || role === 'use') && itemIds.length && itemIds.every(id=>raidSupplies.has(id))) return false;
  return null;
}

function itemNeeds(raw, feeds) {
  const role = itemRoles[raw.type];
  if (!role || !Number.isInteger(raw.count) || raw.count <= 0) return [];
  let refs = raw.items || [];
  if (raw.questItem) refs = [raw.questItem];
  else if (role === 'marker' && raw.markerItem) refs = [raw.markerItem];
  else if (role === 'build') refs = [raw.item];
  else if (role === 'use') refs = raw.useAny;
  const itemIds = ids(refs);
  if (!itemIds.length) return [];
  // One count is shared by the entire allowed-item group.
  const need = { role, itemIds, count: raw.count, foundInRaid: objectiveItemOrigin(role,itemIds,raw.foundInRaid) };
  for (const field of ['minDurability', 'maxDurability', 'dogTagLevel']) {
    if (Number.isFinite(raw[field])) need[field] = raw[field];
  }
  if (raw.questItem) {
    const item = feeds.tasks?.questItems?.[refId(raw.questItem)];
    const name = readableName(feeds, item) || readableName(feeds, raw.questItem);
    if (name) need.questItemName = name;
  }
  return [need];
}

function comparison(raw) {
  return raw && Number.isFinite(raw.value) && ['<', '<=', '==', '=', '>=', '>'].includes(raw.compareMethod)
    ? { compareMethod: raw.compareMethod, value: raw.value } : null;
}

function nontrivialComparison(raw) {
  const rule = comparison(raw);
  return rule?.value === 0 && rule.compareMethod === '>=' ? null : rule;
}

function labelList(feeds, values) {
  return unique((values || []).map(ref => {
    const key = refId(ref);
    return key && (localized(feeds, key) || readableName(feeds, ref) || key);
  }));
}

function effectConditions(raw, feeds) {
  const labels = [];
  for (const [key, owner] of [['enemyHealthEffect', 'Target'], ['playerHealthEffect', 'Player'], ['healthEffect', 'Player']]) {
    const effect = raw[key];
    if (!effect?.effects?.length) continue;
    const names = labelList(feeds, effect.effects).join(' / ');
    const duration = nontrivialComparison(effect.time);
    labels.push(owner + ' status · ' + names + (duration ? ' (' + duration.compareMethod + ' ' + duration.value + ' s)' : ''));
  }
  if (!labels.length && raw.effects?.length) labels.push('Status · ' + labelList(feeds, raw.effects).join(' / '));
  return unique(labels);
}

// Undescribed fields and prose-only restrictions cannot be certified compatible across a sweep.
const understoodKeys = new Set((
  'id description type optional count maps zones possibleLocations requiredKeys items dogTagLevel maxDurability '
  + 'minDurability foundInRaid shotType bodyParts usingWeapon usingWeaponMods distance timeFromHour timeUntilHour '
  + 'wearing notWearing enemyHealthEffect targetNames playerHealthEffect effects healthEffect exitName exitStatus '
  + 'questItem markerItem task status level trader item containsAll containsCategory buildAttributes useAny '
  + 'compareMethod skill globalVariable value traders __typename'
).split(' '));

function raidFacts(raw, feeds, description) {
  const weaponIds = ids(raw.usingWeapon);
  const weaponModGroups = groups(raw.usingWeaponMods);
  const wearingGroups = groups(raw.wearing);
  const notWearingIds = ids(raw.notWearing);
  const keyGroups = groups(raw.requiredKeys);
  const targetIds = ids(raw.targetNames);
  const targets = unique(targetIds.map(key => key === 'Any' ? 'Any target' : localized(feeds, key) || key));
  const bodyParts = labelList(feeds, raw.bodyParts);
  const { timeFromHour: from, timeUntilHour: to } = raw;
  const validHour = hour => Number.isInteger(hour) && hour >= 0 && hour <= 24;
  const time = validHour(from) && validHour(to) && from !== to ? { from, to } : null;
  const distance = nontrivialComparison(raw.distance);
  const zones = (raw.zones || []).filter(zone => matchesObjectiveMap(raw.id, description, mapName(feeds, zone.map))).map(zone => {
    const name = readableName(feeds, zone);
    return { id: zone.id, map: mapName(feeds, zone.map), ...(name ? { name } : {}) };
  });
  const exitName = raw.exitName || null;
  const exitLabel = exitName ? localized(feeds, exitName) || exitName : null;
  const exitStatusIds = ids(raw.exitStatus);
  const exitStatuses = labelList(feeds, raw.exitStatus);
  const conditions = effectConditions(raw, feeds);
  // https://escapefromtarkov.fandom.com/wiki/Offensive_Reconnaissance
  const labyrinthTransit = raw.id === '67dbe0f532ff08bfa13237a8'
    && description === 'Find out what is behind the Health Resort bunker door on Shoreline';
  if (labyrinthTransit) conditions.push('Requires the transit from Shoreline to The Labyrinth');
  const proseRestriction = /\b(?:in (?:one|a single|the same) raid|without|in a row|consecutive|daytime|nighttime|excluding|except|transit|while completing|that is using|iron sights)\b/i.test(description);
  const missingModRule = raw.type === 'shoot' && !weaponModGroups.length && /\b(?:suppressed|suppressor|scope|sight)\b/i.test(description);
  const unrecognized = Object.keys(raw).some(key => !understoodKeys.has(key) && raw[key] != null);
  const malformedTime = Boolean((from || to) && !time);
  // Different objectives encode "A and B" and "A or B" with identically nested equipment arrays.
  const unverified = labyrinthTransit || proseRestriction || missingModRule || unrecognized || malformedTime || wearingGroups.length > 1 || weaponModGroups.length > 1
    || Boolean(raw.distance && !comparison(raw.distance));
  const conditional = Boolean(unverified || time || distance || weaponIds.length || weaponModGroups.length || wearingGroups.length
    || notWearingIds.length || keyGroups.length || targets.some(target => target !== 'Any target') || bodyParts.length
    || zones.length || exitName || exitStatuses.length || conditions.length);
  const anyMap = /\b(?:on|at|in) any (?:map|location)\b/i.test(description) && !/\b(?:excluding|except)\b/i.test(description);
  return { weaponIds, weaponModGroups, wearingGroups, notWearingIds, keyGroups, time, targetIds, targets, bodyParts, distance, zones,
    conditions, conditional, unverified, exitName, exitLabel, exitStatusIds, exitStatuses, shotType: raw.shotType || null, anyMap };
}

export function objectiveFacts(raw, feeds, description = '') {
  const maps = [...(raw.maps || []), ...(raw.zones || []).map(zone => zone.map),
    ...(raw.possibleLocations || []).map(location => location.map)];
  const facts = {
    type: raw.type, maps: unique(maps.map(ref => mapName(feeds, ref))).filter(name => matchesObjectiveMap(raw.id, description, name)),
    itemNeeds: itemNeeds(raw, feeds), raid: raidFacts(raw, feeds, description),
  };
  if (raw.questItem) facts.questItemId = refId(raw.questItem);
  if (raw.type === 'buildWeapon') {
    facts.build = { itemIds: ids(raw.containsAll), categoryIds: ids(raw.containsCategory), attributes: {} };
    for (const [attribute, rule] of Object.entries(raw.buildAttributes || {})) {
      const bound = nontrivialComparison(rule);
      if (bound) facts.build.attributes[attribute] = bound;
    }
  }
  if (raw.type === 'taskStatus' && raw.task) facts.taskRequirement = { id: refId(raw.task), statuses: raw.status || [] };
  return facts;
}
