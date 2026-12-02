import { MODES } from './modes.js';

// The task IDs occur in all three mode feeds. The community references describe
// the milestones without distinguishing modes. Confirm each with this character.
// The provider also flags the missing story dependency:
// https://github.com/the-hideout/tarkov-data-manager/pull/847
// The four quests at the C-1 milestone are listed together here:
// https://tarkovforge.com/story-guide/boreas
const boreasDrives = [{
  id: 'boreas-c1-drives',
  label: 'Delivered the three Icebreaker compartment C-1 hard drives to Mechanic during Boreas',
  source: 'https://escapefromtarkov.fandom.com/wiki/Boreas#Guide',
}];

const stickToIt = [
  {
    id: 'boreas-scientist-intercom',
    label: 'Spoke to the scientist using the level 1 intercom on Icebreaker',
    source: 'https://escapefromtarkov.fandom.com/wiki/Stick_to_It#Requirements',
  },
  {
    id: 'boreas-damaged-door',
    label: 'Reached the damaged door on level 3 of Icebreaker during Boreas',
    source: 'https://escapefromtarkov.fandom.com/wiki/Stick_to_It#Requirements',
  },
];

// This purchase entitlement survives an upgrade to The Unheard Edition. The
// current edition alone can't establish it. The source lists both variants.
// Quest list cross-checked against the Wiki, the provider IDs and
// https://github.com/sp-tarkov/server-csharp/issues/808
const edgeOfDarkness = [{
  id: 'edge-of-darkness-entitlement',
  label: 'This account has the Edge of Darkness entitlement, including an upgrade from EOD to The Unheard Edition',
  source: 'https://tarkov-market.com/progression/quests?quest=e1fad005-c3cc-48bf-8757-53a895eb3b49',
}];

const gatesByQuest = new Map([
  ['69ce1cfb298a6529b30d712b', boreasDrives], // A Wedge Between Us
  ['69ce21e990144e437802b1e0', boreasDrives], // Fresh Stock
  ['69ce1de03e15cd80bd06f6c9', boreasDrives], // Oil Change
  ['69ce204c8702b378f9091e4b', boreasDrives], // War Never Changes
  ['69c26c07683c9831020018c7', stickToIt],
  ['666314b4d7f171c4c20226c3', edgeOfDarkness], // The Good Times - Part 1
  ['666314bafd5ca9577902e03a', edgeOfDarkness], // The Good Times - Part 2
  ['666314b0acf8442f8b0531a1', edgeOfDarkness], // Hell on Earth - Part 1
  ['666314b2a9290f9e0806cca3', edgeOfDarkness], // Hell on Earth - Part 2
  ['666314b696a9349baa021bac', edgeOfDarkness], // Quality Standard
  ['666314b8312343839d032d24', edgeOfDarkness], // Airmail
  ['666314bc1d3ec95634095e77', edgeOfDarkness], // Minute of Fame
  ['666314bd920800278d0f6748', edgeOfDarkness], // Viewer
  ['666314bf1cd52e3d040a2e78', edgeOfDarkness], // Serious Allegations
  ['666314c10aa5c7436c00908c', edgeOfDarkness], // Camera, Action!
  ['666314c3acf8442f8b0531a3', edgeOfDarkness], // Proper Comeback
  ['666314c5a9290f9e0806cca5', edgeOfDarkness], // Key to the City
]);

export function supplementalQuestGates(questId, mode) {
  if (!Object.hasOwn(MODES, mode)) return [];
  return gatesByQuest.get(questId) ?? [];
}
