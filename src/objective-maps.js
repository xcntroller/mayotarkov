import { matchesObjectiveMap } from './quest-objectives.js';

// Some objective IDs lack structured maps even though their own in-game text
// names the location. Match the entire instruction so a revised task can take
// precedence. A location mentioned as a transit destination is not the start.
const publishedLocations = new Map([
  ['675c3507a06634b5110e3c1a', ['Survive and extract from Customs through Railroad Passage (Flare)', 'Customs']],
  ['67e6b531ca71d03c35350b31', ["Locate and obtain the key at the smugglers' base on Shoreline", 'Shoreline']],
  ['66aba85403e0ee3101042878', ['Locate the passage leading to The Lab on Streets of Tarkov (In one raid)', 'Streets of Tarkov']],
]);

export function objectiveMapNames(quest, objective, atlasNames = []) {
  const valid = names => [...new Set(names.filter(name => typeof name === 'string' && name
    && !/^(?:Various maps|Any location)$/i.test(name)
    && matchesObjectiveMap(objective.id,objective.description,name)))];
  const listed = valid(objective.maps || []);
  if (listed.length) return listed;
  const geometry = valid([...(objective.raid?.zones || []), ...(objective.points || [])].map(point => point.map));
  if (geometry.length) return geometry;
  const exact = publishedLocations.get(objective.id);
  if (exact && objective.description === exact[0]) return [exact[1]];
  const indexed = valid(atlasNames);
  if (indexed.length) return indexed;
  // A generic follow-up extraction refers to the same location only when the
  // quest and its map-specific objectives all name that single location.
  if (objective.type === 'extract' && objective.description === 'Survive and extract from the location'
    && quest.map && quest.maps?.length === 1 && quest.maps[0] === quest.map
    && quest.objectives.some(o => o.id !== objective.id && o.maps?.includes(quest.map))) return valid([quest.map]);
  return [];
}
