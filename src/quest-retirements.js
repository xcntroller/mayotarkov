import { KORD_SEASON_ID, MODES } from './modes.js';

// Patch 1.1 side-task changes. Each identity below was checked against the three
// native mode feeds. taskRequirements, restartable and trader level cannot
// distinguish these old definitions from quests that are currently offered.
export const retirementSource = Object.freeze({
  checkedAt: '2026-12-05',
  modes: Object.keys(MODES),
  archive: 'https://github.com/szepiz/tarkov-quest-data/blob/26e334a29f68743eedce4bd175a6e608354afb59/api/quests/core.json',
  observedShooter: 'https://github.com/szepiz/tarkov-quest-data/blob/26e334a29f68743eedce4bd175a6e608354afb59/observed/jaeger.json#L387-L412',
  reworked: 'https://github.com/szepiz/tarkov-quest-data/blob/26e334a29f68743eedce4bd175a6e608354afb59/FINDINGS.md#L79-L89',
  formerTitles: 'https://github.com/sp-tarkov/server-csharp/blob/fe74b07c6361e2c6d1532dc21ba1c3b981d88d93/Libraries/SPTarkov.Server.Assets/SPT_Data/database/locales/global/en.json',
  standing: 'https://json.tarkov.dev/endpoints',
  capacityCheck: 'https://wikiwiki.jp/eft/Mechanic/Capacity%20Check',
  forkliftCertified: 'https://wikiwiki.jp/eft/Mechanic/Forklift%20Certified',
});

// [quest ID, finish standing with its giver]. For these specific quests the
// three mode feeds agree on recipient, amount and stage. Two rows absent from
// all current feeds use their historical reward records linked above.
const byTrader = {
  '5c0647fdd443bc2504c2d371': [ // Jaeger
    ['675c1ec7a46173572a0bf20a', 0.03], // Rite of Passage
    ['5d25e48d86f77408251c4bfb', 0.02], // Shady Business
    ['5d25e2a986f77409dd5cdf2a', 0.02], // The Survivalist Path - Combat Medic
    ['5bc4826c86f774106d22d88b', 0.02], // The Tarkov Shooter - Part 5
  ],
  '5a7c2eca46aef81a7ca2145d': [ // Mechanic
    ['669fa3a1c26f13bd04030f37', 0.02], // Capacity Check
    ['5ac3460c86f7742880308185', 0.02], // Farming - Part 2
    ['669fa394e0c9f9fafa082897', 0.02], // Forklift Certified
    ['5ac3479086f7742880308199', 0.02], // Insider
    ['5ac346cf86f7741d63233a02', 0.02], // Signal - Part 3
    ['5ac346e886f7741d6118b99b', 0.01], // Signal - Part 4
  ],
  '5935c25fb3acc3127c3d8cd9': [ // Peacekeeper
    ['5a27bb5986f7741dfb660900', 0.03], // Cargo X - Part 3
    ['5d6fbc2886f77449d825f9d3', 0], // Mentor
    ['5a03173786f77451cb427172', 0.02], // Spa Tour - Part 2
    ['5a27ba9586f7741b543d8e85', 0.04], // Spa Tour - Part 6
  ],
  '54cb50c76803fa8b248b4571': [ // Prapor
    ['6179acbdc760af5ad2053585', 0.02], // Easy Job - Part 2
    ['64e7b99017ab941a6f7bf9d7', 0.02], // Gendarmerie - Mall Cop
    ['64e7b9a4aac4cd0a726562cb', 0.03], // Gendarmerie - Tickets, Please
    ['639135b04ed9512be67647d7', 0.02], // Glory to CPSU - Part 1
    ['5c12452c86f7744b83469073', 0.02], // Perfect Mediator
    ['5ede567cfa6dc072ce15d6e3', 0.03], // The Bunker - Part 2
  ],
  '5ac3b934156ae10c4430e83c': [ // Ragman
    ['5ae4499a86f77449783815db', 0.03], // Charisma Brings Success
    ['5ae449a586f7744bde357696', 0.03], // No Fuss Needed
    ['5ae448a386f7744d3730fff0', 0.02], // Only Business
    ['5b47876e86f7744d1c353205', 0.03], // The Blood of War - Part 2
  ],
  '58330581ace78e27b8b10cee': [ // Skier
    ['5c0bdb5286f774166e38eed4', 0.05], // Flint
    ['5a27d2af86f7744e1115b323', 0.05], // Friend From the West - Part 2
    ['639135cd8ba6894d155e77cb', 0.03], // House Arrest - Part 2
    ['596a101f86f7741ddb481582', 0.04], // Kind of Sabotage
    ['59c93e8e86f7742a406989c4', 0.25], // Loyalty Buyout
  ],
  '54cb57776803fa99248b456e': [ // Therapist
    ['5d6fb2c086f77449da599c24', 0], // An Apple a Day Keeps the Doctor Away
    ['5c0d0d5086f774363760aef2', 0.04], // Athlete
    ['675c04f4db8807b75d0f38e8', 0.02], // Closer to the People
    ['63ab180c87413d64ae0ac20a', 0.01], // Dangerous Road
    ['6573387d0b26ed4fde798de3', 0.02], // Pets Won't Need It - Part 2
    ['5c0be5fc86f774467a116593', 0.05], // Private Clinic
    ['596a204686f774576d4c95de', 0.03], // Sanitary Standards - Part 2
  ],
};

const history = Object.fromEntries(Object.entries(byTrader).flatMap(([traderId, records]) =>
  records.map(([id, value]) => [id, {
    traderId,
    traderStandingRewards: value ? [{ stage: 'finish', traderId, value }] : [],
  }])));

const ids = new Set(Object.keys(history));
const empty = new Set();

export function retirementApplies(mode, season = KORD_SEASON_ID) {
  return retirementSource.modes.includes(mode) && (mode !== 'seasonal' || season === KORD_SEASON_ID);
}

export function retiredQuestIds(mode = 'regular', season) {
  return retirementApplies(mode, season) ? ids : empty;
}

export function retiredQuestHistory(mode, season) {
  return retirementApplies(mode, season) ? history : {};
}

// Unlike the IDs above these were repurposed by the game. Keep the current
// definition and journal ID. Reject only a positively identified old version.
const formerVersions = new Map([
  ['5a27bb1e86f7741f27621b7e', 'cargo-x-part-1'], // Cargo X
  ['5a27bb3d86f77411ea361a21', 'cargo-x-part-2'], // Tracker
  ['61958c366726521dd96828ec', 'cargo-x-part-4'], // Gifts from Tarkov
  ['6179ac7511973d018217d0b9', 'easy-job-part-1'], // Easy Job
  ['5ac345dc86f774288030817f', 'farming-part-1'], // Playing the Market
  ['5ac3462b86f7741d6118b983', 'farming-part-3'], // Farming
  ['5ac3464c86f7741d651d6877', 'farming-part-4'], // Semiconductor Crisis
  ['5a27c99a86f7747d2c6bdd8e', 'friend-from-the-west-part-1'], // Friend From the West
  ['64f5aac4b63b74469b6c14c2', 'glory-to-cpsu-part-2'], // Glory to CPSU
  ['639135c3744e452011470807', 'house-arrest-part-1'], // House Arrest
  ['64f731ab83cfca080a361e42', 'pets-wont-need-it-part-1'], // Pets Won't Need It
  ['59689ee586f7740d1570bbd5', 'sanitary-standards-part-1'], // Sanitary Standards
  ['5ac3467986f7741d6224abc2', 'signal-part-1'], // Ill-Wisher
  ['5ac346a886f7744e1b083d67', 'signal-part-2'], // Rat Hunting
  ['5a03153686f77442d90e2171', 'spa-tour-part-1'], // One-Way Ticket
  ['5a0327ba86f77456b9154236', 'spa-tour-part-3'], // Fuel Shortage
  ['5a03296886f774569778596a', 'spa-tour-part-4'], // I Need More Power
  ['5a0449d586f77474e66227b7', 'spa-tour-part-5'], // Master Key
  ['5a27bafb86f7741c73584017', 'spa-tour-part-7'], // Chemical Experiments
  ['5ae448f286f77448d73c0131', 'the-blood-of-war-part-1'], // Fuel Crisis
  ['5c10f94386f774227172c572', 'the-blood-of-war-part-3'], // Small Things, Big Help
  ['5ede55112c95834b583f052a', 'the-bunker-part-1'], // The Bunker
  ['5bc4836986f7740c0152911c', 'the-tarkov-shooter-part-6'], // The Tarkov Shooter - Part 5
  ['5bc4856986f77454c317bea7', 'the-tarkov-shooter-part-7'], // The Tarkov Shooter - Part 6
  ['5bc4893c86f774626f5ebf3e', 'the-tarkov-shooter-part-8'], // The Tarkov Shooter - Part 7
]);

export function outdatedQuestVersion(quest) {
  const former = formerVersions.get(quest.id);
  if (!former) return false;
  const title = String(quest.name || quest.slug || '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return title === former;
}
