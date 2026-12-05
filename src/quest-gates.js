import { storyObjectiveRoute } from './story-choices.js';
import { MODES, providerMode } from './modes.js';

const tour = '68cbd33676fe74b1e80bfd91';
const boreas = '69d38381cea4b428690ea1d9';
const fallingSkies = '68cbcdc4c964ab83cc0c928e';

// TarkovTracker confirms this exact Boreas objective in all three tasks-core feeds.
// The Wiki's Boreas guide identifies the dialogue objective as the handover of all three drives.
// The provider also flags the missing story dependency:
// https://github.com/the-hideout/tarkov-data-manager/pull/847
// The four quests at the C-1 milestone are listed together here:
// https://tarkovforge.com/story-guide/boreas
const driveTasks = [
  '69ce1cfb298a6529b30d712b', // A Wedge Between Us
  '69ce21e990144e437802b1e0', // Fresh Stock
  '69ce1de03e15cd80bd06f6c9', // Oil Change
  '69ce204c8702b378f9091e4b', // War Never Changes
];
export function directStoryGrant(quest) { return driveTasks.includes(quest.id); }

const boreasDrives = [{
  unlockedTasks: driveTasks,
  id: 'boreas-c1-drives', chapterId: boreas, objectiveIds: ['69bc0b6069651f9af0993d2c'],
  label: 'Delivered the three Icebreaker compartment C-1 hard drives to Mechanic during Boreas',
  source: 'https://escapefromtarkov.fandom.com/wiki/Boreas#Guide',
}];

const stickToIt = [
  {
    id: 'boreas-scientist-intercom', chapterId: boreas,
    objectiveIds: ['69d4f17c837544d785bbd4ac', '69c6abd4808c26f357532e2a', '69ca6719ce155703cfb50cd7'],
    label: 'Spoke to the scientist using the level 1 intercom on Icebreaker',
    source: 'https://escapefromtarkov.fandom.com/wiki/Stick_to_It#Requirements',
  },
  {
    id: 'boreas-damaged-door', chapterId: boreas,
    objectiveIds: ['69ba8ef59b8dfa643e494308', '69bab557f31c7fb31a72591e', '69bbfae89ce356593c0e2f47'],
    label: 'Reached the damaged door on level 3 of Icebreaker during Boreas',
    source: 'https://escapefromtarkov.fandom.com/wiki/Stick_to_It#Requirements',
  },
];

// This purchase entitlement survives an upgrade to The Unheard Edition. The
// current Unheard edition alone cannot establish that purchase history.
// Quest list cross-checked against the Wiki, the provider IDs and
// https://github.com/sp-tarkov/server-csharp/issues/808
const edgeOfDarkness = [{
  id: 'edge-of-darkness-entitlement', profileField: 'eodEntitlement',
  label: 'This account has the Edge of Darkness entitlement, including an upgrade from EOD to The Unheard Edition',
  source: 'https://tarkov-market.com/progression/quests?quest=e1fad005-c3cc-48bf-8757-53a895eb3b49',
}];

const gatesByQuest = new Map([
  ...driveTasks.map(id => [id, boreasDrives]),
  ['666314a50aa5c7436c00908a', [{
    id:'old-patterns-edition', profileField:'edition', excludedEdition:'unheard',
    label:'Old Patterns is offered to editions other than The Unheard Edition',
    source:'https://escapefromtarkov.fandom.com/wiki/Old_Patterns',
  }]],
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

// TarkovTracker tasks-core v1.213 (December 4, 2026) resolves these specific tarkov.dev dialogue IDs
// to Tour objective IDs in regular, PvE and Kord Breach. A different dialogue with the same
// trader cannot substitute. Keep the provider's original confirmation key for existing profiles.
const tourDialogues = [
  ['Therapist', '68c81d6e82b7593afaa638e0', [
    ['657315ddab5a49b71f098853', '68dfd6d220b777b168d7ef72'], // First in Line
    ['59689fbd86f7740d137ebfc4', '6a541aee0f558b660e06709d'], // Operation Aquarius
    ['596a0e1686f7741ddf17dbee', '6a541bbff43cda8994db38b7'], // Supply Plans
  ]],
  ['Skier', '68c2c0907a45d1fc06b150a2', [
    ['657315e270bb0b8dba00cc48', '6917b4c8e0ec62f3d7a46246'], // Burning Rubber
    ['596b36c586f77450d6045ad2', '6a5a8e2360cf004801084b67'], // Supplier
  ]],
  ['Mechanic', '68c41dde2ddd4581cfc7531c', [
    ['657315e4a6af4ab4b50f3459', '68dfd865aaf6f3c722200252'], // Saving the Mole
    ['5ac23c6186f7741247042bad', '6a3bda9a408ef52190ac78ca'], // Gunsmith - MP-133
    ['5d2495a886f77425cd51e403', '6a3d2b4f3e1b25e87035d40a'], // Introduction
    ['675c1570526ff496850895d9', '6a3bee21f93d55d68c9bd900'], // Passion for Ergonomics
  ]],
  ['Ragman', '68c15e129c0090b717977bd4', [
    ['5ae448bf86f7744d733e55ee', '6a4b3845723a4707a0ad4420'], // Make ULTRA Great Again
    ['5ae448f286f77448d73c0131', '6a4b390edce9a13bbb6c6be6'], // Fuel Crisis
    ['5ae449c386f7744bde357697', '6a4b3757c4724593f07e762d'], // Pathfinder
  ]],
];
const tourContactKeys = new Map();
for (const [trader, objectiveId, tasks] of tourDialogues) {
  const keys = tasks.map(([id, dialogue]) => [id, 'dialogue', dialogue].join(':'));
  tourContactKeys.set(trader, keys);
  for (const [taskId, dialogueId] of tasks) {
    gatesByQuest.set(taskId, [{
      id: [taskId, 'dialogue', dialogueId].join(':'), dialogueId, chapterId: tour, objectiveIds: [objectiveId],
      unlockedTasks: tasks.map(([id]) => id), equivalentConfirmations: keys,
      label: 'Speak to ' + trader + ' during Tour',
    }]);
  }
}
// These per-task keys predate the unified Tour checklist. Each key in one
// group attests to the same named trader conversation on the same character.
export function confirmedTourContact(name, confirmed) {
  return tourContactKeys.get(name)?.some(key => confirmed.has(key)) || false;
}

const pveTutorial = [{
  id: 'tour-escape-ground-zero', chapterId: tour, coversMissingOther: true,
  unlockedTasks: ['6a763df2161e4b45b1015663', '6a764077161e4b45b101566e'], objectiveIds: ['6895bc04162304804bdc056e'],
  label: 'Complete the Ground Zero tutorial in Tour', modes: ['pve'],
}];
gatesByQuest.set('6a763df2161e4b45b1015663', pveTutorial);
gatesByQuest.set('6a764077161e4b45b101566e', pveTutorial);

gatesByQuest.set('placeholder_to_the_light_trust_but_verify', [{
  id: 'tour-lighthouse-access', chapterId: tour, objectiveIds: ['68c6a969f7d6765264b9c44f', '6895d2d18f186d19d54d102c'],
  label: 'Unlock Lighthouse during Tour', source: 'https://steamcommunity.com/games/3932890/announcements/detail/712285688032135503',
}]);

// Resolving either outcome of Falling Skies establishes what happened to the case.
// Obtaining the case alone leaves that decision open. Contact with Kerman is a separate step.
export const ticketCaseGate = {
  targetId: '68da33fe00868edcb6025ac4',
  id: 'falling-skies-armored-case-resolved', chapterId: fallingSkies,
  objectiveIds: ['679cdee4ce3a208fee0ad65b', '690177dcaaed5ef80cdcd1ef'], allowChapterCompletion: true,
  label: 'Resolve the armored case choice in Falling Skies',
  source: 'https://escapefromtarkov.fandom.com/wiki/The_Ticket',
};

// A gate can accept several outcomes. An absent objective leaves that alternative unresolved.
export function storyGateTargets(gate, chapter, state) {
  const targets = gate.objectiveIds.map(id => {
    const objective = chapter.objectives?.find(o => o.id === id);
    return {objective, route:objective && storyObjectiveRoute(state,chapter.id,objective)};
  });
  const firstOpen = targets.find(t => t.objective && !t.route.locked);
  const exclusion = targets.length && targets.every(t => t.route?.locked)
    ? targets.find(t => t.route.conflict)?.route || targets[0].route : null;
  return {objective:firstOpen?.objective, exclusion};
}

export function supplementalQuestGates(questId, mode, slug) {
  if (!Object.hasOwn(MODES, mode)) return [];
  const id = slug === 'to-the-light-trust-but-verify' ? 'placeholder_to_the_light_trust_but_verify' : questId;
  return (gatesByQuest.get(id) || []).filter(gate => !gate.modes || gate.modes.includes(mode)).map(gate =>
    gate.source ? gate : { ...gate, source: 'https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=' + providerMode(mode) });
}
