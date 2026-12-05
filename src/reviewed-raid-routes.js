// The Wiki guide describes a single expedition, including the direction of the transit.
// Match the actual game objectives so a changed count, map or exit is reviewed again.
const streets = 'Streets of Tarkov';
const interchange = 'Interchange';
const knowYourPlace = {
  questId: '66aa61663aa37705c5024277',
  from: streets,
  to: interchange,
  label: 'Eliminate 5 targets on Streets of Tarkov, transit to Interchange, then eliminate 5 targets there in the same raid.',
  source: 'https://escapefromtarkov.fandom.com/wiki/Know_Your_Place!#Guide',
  stages: [
    { id: '66aa61663aa37705c5024278', map: streets, type: 'shoot', count: 5 },
    { id: '66aa61663aa37705c502427c', map: streets, type: 'extract', count: 1 },
    { id: '66aa61663aa37705c502427e', map: interchange, type: 'shoot', count: 5 },
  ],
};

function matchesStage(objective, stage) {
  if (objective?.id !== stage.id || objective.type !== stage.type || objective.count !== stage.count
    || objective.maps?.length !== 1 || objective.maps[0] !== stage.map) return false;
  if (stage.type === 'extract') return objective.raid?.exitName === 'STR_TRANSIT_4';
  return objective.raid?.shotType === 'kill'
    && objective.raid.targetIds?.length === 1 && objective.raid.targetIds[0] === 'Any';
}

export function reviewedRaidRoute(quest, objective) {
  if (quest?.id !== knowYourPlace.questId || !objective
    || quest.objectives?.length !== knowYourPlace.stages.length) return null;
  const index = knowYourPlace.stages.findIndex(stage => matchesStage(objective, stage));
  if (index < 0 || !knowYourPlace.stages.every(stage => quest.objectives.some(o => matchesStage(o,stage)))) return null;
  const { from, to, label, source } = knowYourPlace;
  return { from, to, label, source, stage: index + 1 };
}
