import { objectiveDone } from './objective-progress.js';
import { reviewedRaidRoute } from './reviewed-raid-routes.js';
import { validPoint } from './map-reference.js';

const keyFor = (quest,objective) => quest.id + '/' + objective.id;

const reviewed = new Map([
  // Office 4 is where the hard drive spawns.
  // https://escapefromtarkov.fandom.com/wiki/Saving_the_Mole#Guide
  ['657315e4a6af4ab4b50f3459/65817fbbb454159976c91917',['6575a64d3fc09bdfb38b713d']],
  // The three houses must be visited before the successful extraction.
  // https://dotesports.com/escape-from-tarkov/news/how-to-complete-the-courtesy-visit-quest-in-escape-from-tarkov
  ['5d25e48186f77443e625e386/629f4f080f57046e362e6e9e',[
    '5d357b6c86f774588d4d7e25','5d357b9586f7745b422d653f','5d357bb786f774588d4d7e27']],
  // Find the crew before leaving Woods.
  // https://consolepcgaming.com/escape-from-tarkov-another-shipping-delay-quest-guide/
  ['6740b60c60a98cad1b0e0aa0/6740b66079ff8ea717dad584',['6740b64f024f0e44fbed2c48']],
]);

export function withRouteRequirements(stops,entries,state,map,scavAccess) {
  const selected = new Map(stops.map(stop => [stop.key,stop]));
  const eligibleExits = (map.extracts || []).filter(exit => exit.faction !== 'scav' || scavAccess?.has(exit.id));
  return stops.map(stop => {
    const {quest,objective} = entries.get(stop.key);
    const step = reviewedRaidRoute(quest,objective);
    if (step) return {...stop,x:null,y:null,reason:step.label};
    if (objective.type === 'extract' || objective.raidAction === 'extract') {
      const key = objective.raid?.exitName?.trim();
      const statuses = objective.raid?.exitStatuses || [];
      const transit = statuses.length && statuses.every(status => status === 'Transition')
        || /\btransit from\b/i.test(objective.description || '');
      const unknown = !key && !statuses.length && objective.raid?.unverified;
      const matched = transit || unknown ? [] : eligibleExits.filter(exit => !key || exit.nameKey?.trim() === key);
      const reason = transit ? 'This objective requires a transit between raids.' : unknown
        ? 'Verify this objective’s extraction conditions in game.' : 'The required exit is missing from this map’s published extraction list.';
      stop = {...stop,requiredExitIds:matched.map(exit => exit.id),...(!matched.length && {reason})};
      if (!matched.length) return stop;
    }

    const afterIds = [];
    const requirements = [...new Set([...(objective.raidPrerequisiteIds || []),...(reviewed.get(stop.key) || [])])];
    const clauses = requirements.map(id => quest.objectives.filter(other => other.id === id));
    if (objective.type === 'plantQuestItem') {
      clauses.push(quest.objectives.filter(other => other.type === 'findQuestItem' && other.questItemId && other.questItemId === objective.questItemId));
    }
    for (const choices of clauses) {
      if (choices.some(other => objectiveDone(state,quest.id,other,quest.kind))) continue;
      const available = choices.map(other => selected.get(keyFor(quest,other))).filter(Boolean);
      const before = available.find(validPoint) || available[0];
      if (before) { afterIds.push(before.id); continue; }
      const pickup = objective.type === 'plantQuestItem' && choices.some(other => other.type === 'findQuestItem');
      const missing = choices[0];
      const maps = missing?.maps || [];
      const away = maps.length && !maps.includes(map.name) ? ' on ' + maps.join(' or ') : '';
      const advice = away ? '' : ' Include a surveyed ' + (pickup ? 'pickup location' : 'prerequisite') + ' or record ' + (pickup ? 'the pickup' : 'the step') + ' in your journal.';
      const reason = missing ? (pickup ? 'Collect first' : 'Complete first') + away + ' · ' + missing.description + '.' + advice
        : objective.type === 'plantQuestItem' ? 'Confirm you have the matching quest item. Its pickup is unpublished.'
          : 'An earlier step is missing from the task reference.';
      return {...stop,x:null,y:null,reason,...(stop.requiredExitIds && {requiredExitIds:[]})};
    }
    return afterIds.length ? {...stop,afterIds} : stop;
  });
}
