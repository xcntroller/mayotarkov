import { KORD_SEASON_ID } from './modes.js';

// The Wiki's Boreas equipment table identifies these as required FiR hand-ins.
// Tracker currently publishes only the Ultralink hand-in. Journal IDs below are
// local receipts. They do not purport to be game or log event identifiers.
const materials = [
  { item:'69bb424e99f3fda8f107247d', name:'Memento Server RAM Module', count:4, matches:/\bMemento\b/i },
  { item:'69bb4203f94327bc0f0230cd', name:'IBX Gigachad cryptographic processor', count:2, matches:/\bGigachad\b/i },
];
const actions = { find:/^(?:find|obtain|collect)\b/i, handover:/^(?:hand over|deliver|give|turn in)\b/i };
const decodedDrives = '69bc0b6069651f9af0993d2c';
const ultralinkHandover = '69bc1373ceb4678a2e393625';
const source = 'https://escapefromtarkov.fandom.com/wiki/Boreas';

function matchesMaterial(objective, material, role) {
  if (objective.itemNeeds?.length) {
    return objective.itemNeeds.length === 1 && objective.itemNeeds[0].role === role
      && objective.itemNeeds[0].itemIds?.length === 1 && objective.itemNeeds[0].itemIds[0] === material.item;
  }
  const description = objective.description || '';
  return actions[role].test(description) && material.matches.test(description)
    && !/\bor\b|\band\b/i.test(description) && !materials.some(m => m !== material && m.matches.test(description));
}

export function boreasMaterialObjectives(chapter, objectives, mode, season) {
  if (chapter.slug !== 'boreas' || (mode === 'seasonal' && season !== KORD_SEASON_ID)) return objectives;
  let previous = ultralinkHandover;
  const rows = [...objectives], aliases = new Map();
  for (const material of materials) {
    const id = 'mayotarkov:boreas:handover:' + material.item;
    const batchId = 'boreas/' + material.item;
    const handovers = rows.filter(o => matchesMaterial(o,material,'handover'));
    const finds = rows.filter(o => matchesMaterial(o,material,'find'));
    // Multiple upstream deliveries can represent distinct batches. Keep their
    // individual receipts and avoid imposing the older, single-hand-in model.
    if (handovers.length > 1 || finds.length > 1) continue;
    const published = handovers[0];
    const hand = published?.itemNeeds?.[0];
    const count = hand?.count ?? (published?.count > 1 ? published.count : material.count);
    const origin = typeof hand?.foundInRaid === 'boolean' ? hand.foundInRaid : true;
    const rule = {itemIds:[material.item], role:'handover', count, foundInRaid:origin, batchId};
    const row = published
      ? {...published, id, ...(published.id !== id && {providerId:published.id}), count, itemNeeds:[{...hand,...rule}]}
      : {id, description:'Hand over ' + material.name + ' to Mechanic', maps:[], type:'giveItem', optional:false,
          count, itemNeeds:[rule], source, section:'Mechanic’s electronics', raidPrerequisiteIds:[decodedDrives]};
    if (published) {
      rows[rows.indexOf(published)] = row;
      if (published.id !== id) aliases.set(published.id,id);
    } else {
      const index = rows.findIndex(o => o.id === previous);
      rows.splice(index < 0 ? rows.length : index + 1, 0, row);
    }
    previous = id;
    if (finds.length) {
      const find = finds[0], need = find.itemNeeds?.[0];
      rows[rows.indexOf(find)] = {...find, itemNeeds:[{...rule, ...need, role:'find', batchId}]};
    }
  }
  // Keep the existing journal receipt and translate a later publisher's edges
  // to it, including branches that introduce parents or published prerequisites.
  if (!aliases.size) return rows;
  const target = id => aliases.get(id) || id;
  return rows.map(o => ({...o,
    ...(o.parentObjectiveId && {parentObjectiveId:target(o.parentObjectiveId)}),
    ...(o.storyStepRequirements && {storyStepRequirements:o.storyStepRequirements.map(group => group.map(target))}),
    ...(o.raidPrerequisiteIds && {raidPrerequisiteIds:o.raidPrerequisiteIds.map(target)}),
  }));
}
