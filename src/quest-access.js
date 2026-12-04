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
