import { east328, utilityKey } from './resort-suites.js';

// Reviewed access routes for quest locations where the native objective omitted the key.
const scienceOffice = {
  itemIds:['658199aa38c79576a2569e13'],
  note:'The scientist carries this key in the TerraGroup building. The window from office 3 also leads into the science office.',
  sourceUrl:'https://escapefromtarkov.fandom.com/wiki/TerraGroup_science_office_key',
};

export function objectiveAccessOptions(quest, objective, mapName) {
  if (quest.id === '657315e4a6af4ab4b50f3459' && ['Ground Zero','Ground Zero 21+'].includes(mapName)
    && ['6575a64d3fc09bdfb38b713d','65817fbbb454159976c91917'].includes(objective.id)) return [scienceOffice];
  return [];
}

// These old native associations survived the quest rework. Match both the exact
// objective and its current wording so a future version can carry different data.
const reviewed = new Map([
  ['5a2e958d86f77416be092111', {
    quest:'5a27bc6986f7741c7358402b', text:'Locate and obtain any information on Artyom’s work on Shoreline',
    key:east328, alternative:utilityKey,
    source:'https://escapefromtarkov.fandom.com/wiki/Health_Resort_east_wing_room_328_key',
  }],
  ['64f6a9e6dd44b6417729b535', {
    quest:'64f5e20652fc01298e2c61e3', text:'Locate and obtain information on culinary secrets at the Beluga restaurant on Streets of Tarkov',
    conditionalKey:'64ccc1fe088064307e14a6f7', condition:'The diary can spawn outside the locked director’s office.',
    source:'https://tarkov.aquapado.com/guide/en/quest/beyond-the-red-meat/',
  }],
  ['64f6aafd67e11a7c6206e0d1', {
    quest:'64f6aafd67e11a7c6206e0d0', text:'Locate and obtain the red vial at the TerraGroup office on Streets of Tarkov',
    conditionalKey:'64ccc206793ca11c8f450a38', condition:'The vial can spawn outside the locked meeting room.',
    source:'https://tarkov.aquapado.com/guide/en/quest/the-secret-recipe/',
  }],
  ['5979ef7986f77431307dc514', {
    quest:'5979eee086f774311955e614', text:'Stash a regular Zibbo lighter at Dorm room 303 on Customs',
    remove:'5913611c86f77479e0084092', add:'593aa4be86f77457f56379f8',
    source:'https://tarkov.aquapado.com/guide/en/quest/golden-swag/',
  }],
  ['5979fc2686f77426d702a0f2', {
    quest:'5979f9ba86f7740f6c3fe9f2', text:'Locate and obtain any information about the deputy chief’s past life on Customs',
    remove:'5780cfa52459777dfb276eb1', source:'https://escapefromtarkov.fandom.com/wiki/Chemical_-_Part_1',
  }],
  ['5b478f6886f774464201225a', {
    quest:'5b478eca86f7744642012254', text:'Locate and obtain the chemical container on Factory',
    remove:'5a0dc95c86f77452440fc675', source:'https://escapefromtarkov.fandom.com/wiki/Vitamins',
  }],
]);

const sharedLayout = new Map([
  ['Ground Zero 21+','Ground Zero'], ['Night Factory','Factory'], ['The Lab (Dark)','The Lab'],
]);
export const questMapLayout = name => sharedLayout.get(name) || name;

export function objectiveKeyEvidence(items, quest, objective, mapName) {
  const candidate = reviewed.get(objective.id);
  const correction = candidate?.quest === quest.id && candidate.text === objective.description ? candidate : null;
  const groups = new Map();
  const maps = new Set((objective.maps || []).map(questMapLayout));
  function add(raw, extra = {}) {
    let itemIds = [...new Set(raw || [])];
    if (correction && itemIds.includes(correction.remove)) {
      itemIds = itemIds.filter(id => id !== correction.remove);
      if (correction.add) itemIds.push(correction.add);
    }
    if (correction?.alternative && itemIds.includes(correction.key) && items.has(correction.alternative) && !itemIds.includes(correction.alternative)) itemIds.push(correction.alternative);
    if (correction?.conditionalKey && itemIds.includes(correction.conditionalKey)) extra = {...extra,condition:correction.condition};
    // A task can span several locations. A key explicitly assigned to another
    // location cannot be used here just because the objective lists both.
    if (maps.size > 1) {
      itemIds = itemIds.filter(id => {
        const listed = (quest.neededKeys || []).filter(g => g.itemIds?.includes(id));
        return !listed.length || listed.some(g => questMapLayout(g.map) === questMapLayout(mapName));
      });
    }
    if (itemIds.length) groups.set([...itemIds].sort().join(','), {...extra,itemIds});
  }
  for (const ids of objective.raid?.keyGroups || []) add(ids);
  for (const need of objective.itemNeeds || []) {
    if (need.role === 'use' && need.itemIds?.length && need.itemIds.every(id => items.get(id)?.types?.includes('keys'))) add(need.itemIds,need);
  }
  return {groups:[...groups.values()], options:objectiveAccessOptions(quest,objective,mapName), correction};
}
