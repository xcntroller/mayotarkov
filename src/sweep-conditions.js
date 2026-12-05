const unique = values => [...new Set(values)];

export function allowedAt(window, hour) {
  if (!window || window.from === window.to) return true;
  return window.from < window.to ? hour >= window.from && hour < window.to : hour >= window.from || hour < window.to;
}

function actionOf(objective) {
  const type = objective.raidAction || objective.type;
  if (['shoot','kill'].includes(type)) return 'shoot';
  if (['plant','plantItem','plantQuestItem','mark'].includes(type)) return 'plant';
  return ['use','useItem'].includes(type) ? 'use' : type;
}

function targetIds(ids) {
  return unique((ids || []).flatMap(id => id.toLowerCase() === 'anypmc' ? ['usec','bear'] : id.toLowerCase()));
}

function items(row) {
  return unique((row.itemNeeds || []).flatMap(need => need.itemIds || []));
}

export function relevantRules(quest,map) {
  return (quest.raidFailureRules || []).filter(rule => !rule.maps?.length || rule.maps.includes(map));
}

export function ruleLabel(rule) {
  const raid = rule.raid || {}, action = actionOf(rule);
  if (raid.unverified) return 'Unverified raid condition';
  if (action === 'shoot' && raid.targets?.length) {
    return (raid.shotType === 'kill' ? 'Eliminating ' : 'Hitting ') + raid.targets.join(' / ');
  }
  if (action === 'use') return 'Using an item covered by the failure rule';
  if (action === 'plant') return 'Placing an item in the listed failure area';
  if (action === 'visit') return 'Entering the listed failure area';
  if (action === 'extract') return ['Extraction',raid.exitLabel,...(raid.exitStatuses || [])].filter(Boolean).join(' · ');
  return 'Unverified raid condition';
}

export function dependsOnLoadout(rule) {
  const r = rule.raid || {};
  return Boolean(r.time || r.weaponIds?.length || r.wearingGroups?.length || r.weaponModGroups?.length
    || r.notWearingIds?.length || r.exitName || r.exitStatusIds?.length);
}
function matchesBundle(groups,value) {
  const items = (value || '').split('|');
  return !groups?.length || groups.some(group => group.length && group.every(id => items.includes(id)));
}
function covers(required,forbidden) {
  return forbidden.length === 0 || (required.length > 0 && required.every(value => forbidden.includes(value)));
}
function zones(facts,map) {
  return (facts.zones || []).filter(z => !z.map || z.map === map).map(z => z.id).filter(Boolean);
}

// A failure trigger must cover the action actually needed. A list of acceptable
// targets or items is a choice: one safe member is sufficient for the objective.
function matches(row,rule,map,alternative,choices) {
  const event = actionOf(row.o), action = actionOf(rule);
  const target = row.o.raid || {}, fail = rule.raid || {};
  if (fail.unverified || action !== event) return false;
  if (fail.time && !allowedAt(fail.time,choices.hour)) return false;
  if (fail.weaponIds?.length && !fail.weaponIds.includes(choices.weapon)) return false;
  if (!covers(zones(target,map),zones(fail,map))) return false;
  if (!covers(target.bodyParts || [],fail.bodyParts || [])) return false;
  if (!matchesBundle(fail.wearingGroups,choices.outfit) || !matchesBundle(fail.weaponModGroups,choices.mods)) return false;
  const equipped = [choices.weapon,...(choices.outfit || '').split('|'),...(choices.mods || '').split('|')];
  if (fail.notWearingIds?.some(id => equipped.includes(id))) return false;
  // Further unmodelled conditions cannot establish a definite clash.
  if (fail.distance || fail.conditions?.length) return false;
  if (action === 'shoot') {
    if (fail.shotType === 'kill' && target.shotType === 'hit') return false;
    const forbidden = targetIds(fail.targetIds);
    return forbidden.includes('any') || forbidden.includes(alternative);
  }
  if (action === 'extract') {
    if (fail.exitName && choices.exit !== fail.exitName) return false;
    return fail.exitStatusIds?.includes(alternative) || false;
  }
  if (action === 'use' || action === 'plant') {
    const ids = items(rule);
    return ids.length ? ids.includes(alternative) : zones(fail,map).length > 0;
  }
  return action === 'visit' && zones(fail,map).length > 0;
}

function eventAlternatives(row) {
  const raid = row.o.raid || {};
  switch (actionOf(row.o)) {
    case 'shoot': return targetIds(raid.targetIds);
    case 'plant':
    case 'use': return items(row.o);
    case 'extract': return raid.exitStatusIds?.length ? raid.exitStatusIds : ['ExpBonusSurvived','ExpBonusRunner'];
    default: return [''];
  }
}

// Each result is one possible way to do the requested action, including all
// protected quests that action would put at risk. An empty set is a safe way.
export function riskOptions(row,map,guards,choices = {}) {
  if (!guards.length) return [[]];
  const alternatives = eventAlternatives(row);
  const options = new Map();
  for (const value of alternatives.length ? alternatives : ['']) {
    const conflicts = [];
    if (actionOf(row.o) === 'extract' && choices.outcome) {
      const raid = row.o.raid || {}, index = raid.exitStatusIds?.indexOf(value) ?? -1;
      const name = raid.exitStatuses?.[index] || {ExpBonusSurvived:'Survived',ExpBonusRunner:'Run Through'}[value];
      if (name !== choices.outcome) continue;
    }
    for (const q of guards) {
      const rule = relevantRules(q,map).find(rule => matches(row,rule,map,value,choices));
      if (rule) conflicts.push({protectedQuest:q,rule,trigger:ruleLabel(rule),map});
    }
    if (!conflicts.length) return [[]];
    const key = conflicts.map(c => c.protectedQuest.id).sort().join('/');
    options.set(key,conflicts);
  }
  return [...options.values()];
}
