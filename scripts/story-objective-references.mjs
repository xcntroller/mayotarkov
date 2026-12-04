// Reviewed joins between the published story objective IDs and tarkov.dev item IDs.
// Counts and conditions are from the linked chapter guides. A nullable FiR flag
// distinguishes an unspecified inventory requirement from the place of a pickup.
import assert from 'node:assert/strict';
import { icebreakerPatch } from './story-map-references.mjs';

const roubles = '5449016a4bdc2d6f028b456f';
const dollars = '5696686a4bdc2da3298b456a';
const toolset = '590c2e1186f77425357b6124';
const hackingDevice = '68e63a53371639e1e4004b6e';
const labsCard = '5c94bbff86f7747ee735c08f';
const ticketRecovery = 'If you gave the armored case to Prapor in Falling Skies';
const ticketPayment = 'If you agreed to work with Mr. Kerman';
const marineKit = '6a8c4c7999baf8bd5802f7fe';
const sharedHacking = 'story-shared/lab-server-hacking-device';
const icebreakerCharge = '69a0174087a75d2cbd0842e8';

// These IDs belong to the separate quest-inventory catalogue in /tasks.
// Several have identically named counterparts in the ordinary /items catalogue.
const questItems = {
  '67bde1dc5678472f2a0e6167': 'G-Wagon flash drive',
  '67bde22566ca1d79a202462f': "Crashed plane's flight recorder",
  '67bde548cf0cc29475092192': "Elektronik's flash drive",
  '689b4d39987b304021088e8d': 'Plane crew transcript',
  '67bde59edb4b617a6c0d69f8': 'Armored case',
  '68dbc04cd700686fbf0d77bd': 'Bogatyrs patch',
  '68da4fa81ddecb1cc0077aee': "Moreman's dogtag",
  '68da4fe6f0e86677fe06bfe4': "Strelets' amulet",
  '68da51d8f0e86677fe06c9b7': "Taran's postcard",
  '68fd5aa1c85d51c0130623c9': "Voevoda's audio recorder",
  '68d271fc17de6a40270d5657': "Moreman's phone",
  '68e7d35483bb1cc4ac02d8c7': "Hard drive from Rzhevsky's car",
  '67ee77389fcc485cf10615f3': 'Sliderkey flash drive marked with A.P.',
  '68e638cf85c63c556c0272db': 'Unknown device fragment',
  '68c721ef980898142c0b3c5a': 'Station 14-4 KORD Arshavin K. pass (Damaged)',
  '68c725b516027530a50f0d4b': 'Flash drive for ARRS station',
  '67bdea3ecf0cc29475092196': 'Experimental signal jammer',
  '67bdf097600629c8f20322e5': 'TerraGroup Labs master keycard',
  '67c0324acc87f341720274b6': 'RFID keycard encryption device',
  '68ea998f01b9ce77ac07081c': 'Electrical panel layout',
  '699f09767852da66a7003061': 'AMG-10 hydraulic fluid',
};

// All class >= 5 allowedPlates in the standard Kirasa-N armorSlots at the review date.
// The normalized local item snapshot omits armorClass and armorSlots.
const kirasaPlates = new Set([
  '64afc71497cf3a403c01ff38', '64afdcb83efdfea28601d041', '65573fa5655447403702a816',
  '655746010177119f4a097ff7', '656fa53d94b480b8a500c0e4', '656fa61e94b480b8a500c0e8',
  '656fa76500d62bcd2e024080', '656fa8d700d62bcd2e024084', '656fa99800d62bcd2e024088',
  '656fae5f7c2d57afe200c0d7', '656faf0ca0dce000a2020f77', '656fafe3498d1b7e3e071da4',
]);
const groupFilters = {
  'Kirasa-N compatible class 5+ plates': item => kirasaPlates.has(item.id),
  'Respirators or gas masks for the BTR driver': item =>
    ['Respirator', 'Gentex Ops-Core SOTR respirator', 'GP-5 gas mask', 'GP-7 gas mask', 'Avon M53A1 gas mask'].includes(item.name),
  'Keys to the device fragment': item => ['63a397d3af870e651d58e65b', '64ccc25f95763a1ae376e447'].includes(item.id),
  'Building materials or tools': item => ['Building materials', 'Tools'].includes(item.category),
  'Any firearm': item => item.types?.includes('gun'),
  'PMC dogtags': item => ['Dogtag USEC', 'Dogtag BEAR'].includes(item.name),
};

function need(item, count, foundInRaid, steps, details = {}) {
  return { item, count, foundInRaid, steps, ...details };
}

const chapters = {
  tour: [
    need(roubles, 250000, false, { find: '68ccffb395ec3bc6eddfc3e3', handover: '6895c24ec097ed522295a05d' }),
    need('Building materials or tools', 5, true, { find: '68cd000e66cfbf075021bbb4', handover: '6895c4a6b9a96237b73e15a1' }),
    need('Any firearm', 2, true, { find: '68cd03317ad9451d1d306448', handover: '6895daa6f935f3dbe1de0a9d' }),
    // The optional find step says "in raid"; the actual handover accepts non-FiR dogtags.
    need('PMC dogtags', 5, false, { find: '68cd008705dec39938e316d1', handover: '6896020e3af3adc94b263d60' }, { findInRaid: true }),
    need(dollars, 8000, false, { find: '68cd005720baf6092be731c8', handover: '6895d2d18f186d19d54d102c' }),
  ],
  'falling-skies': [
    need(dollars, 2000, false, { find: '68b5758c09b1506a5cd4e3a3', handover: '678fa1b62f3482f90842ff2f' }, { condition: 'Optional payment to Therapist for the SUV lead' }),
    need('67bde1dc5678472f2a0e6167', 1, null, { find: '678f6eae2ed26c2110cb9909', handover: '678f6ec00199b227bbf61473' }),
    need('67bde22566ca1d79a202462f', 1, null, { find: '678fa00a09dd512f7d493bd0', plant: '678fa01c06932e11d6741b80' }),
    need(toolset, 2, true, { find: '68b95c8cf26f696276119422', handover: '678fa38cc5377951addd369f' }),
    need('590a3b0486f7743954552bdb', 5, true, { find: '68b95cad7b5e2749d0f9bd46', handover: '678fa3a6a65842dba9d420f8' }),
    need('590a358486f77429692b2790', 3, true, { find: '68b95cca591ec8a847687a27', handover: '678fa3bd675748f2b6d98c7e' }),
    need('67bde548cf0cc29475092192', 1, null, { find: '679cde2cf433587bbd608420', handover: '679cde277d312130eefb88e7' }),
    need('689b4d39987b304021088e8d', 1, null, { find: '68fd39472a6fa09d4555bdc8', handover: '69017129b491f9fe2c6d2d8f' }),
    need('67bde59edb4b617a6c0d69f8', 1, null, { find: '679cdee4ce3a208fee0ad65a' }),
    need('67bde59edb4b617a6c0d69f8', 1, null, { handover: '679cdee4ce3a208fee0ad65b' }, { batchId: '679cdee4ce3a208fee0ad65a', condition: 'If you choose to give the armored case to Prapor' }),
  ],
  batya: [
    need('68dbc04cd700686fbf0d77bd', 1, null, { find: '68cad2c2abcd16d97906a2d2', handover: '692468924fa2da123ec3f441' }),
    need('68da4fa81ddecb1cc0077aee', 1, null, { find: '68cad2d7ab591bad52125950', handover: '692468bd1b012d5d716fd1f7' }),
    need('68da4fe6f0e86677fe06bfe4', 1, null, { find: '68cad2e086e6f96ff175b95d', handover: '692468bfc4613b982af2d8de' }),
    need('68da51d8f0e86677fe06c9b7', 1, null, { find: '68cad2ddd5ccb3a7be444363', handover: '692468c0d971a358ede70ad8' }),
    need('68fd5aa1c85d51c0130623c9', 1, null, { find: '68cad2e142b4aa16844f4544', handover: '692468c2fd540f50d7e5558a' }),
    need('68d271fc17de6a40270d5657', 1, null, { find: '68cd72da971ca7fba504335a' }),
  ],
  'the-unheard': [
    need('66acd6702b17692df20144c0', 1, null, { use: '68ec664b7c14902b2619508d' }, { consumed: false }),
    need('68c14b734a7e0bada00f8fd4', 1, null, { use: '67e56349cefdf8b088f2edc9' }, { consumed: false }),
    need('68e7d35483bb1cc4ac02d8c7', 1, null, { find: '68ec65ef83e462b8d58bd965' }),
    need('689b5187665c386d9c007a43', 1, null, { find: '68ec664b7c14902b2619508d' }),
    need('67ee77389fcc485cf10615f3', 1, null, { find: '68ec69814fb1c1a2389383ce' }),
    need('67ee77389fcc485cf10615f3', 1, null, { handover: '68ec6a093473fe8fe28b8543' }, { batchId: '68ec69814fb1c1a2389383ce', condition: 'If you ask Mechanic to decrypt the drive' }),
    need(roubles, 5000000, false, { find: '68feac1954fb4abc26e3cc22', handover: '68ec69e3234c86444b09d2f2' }, { condition: 'If you ask Mechanic to decrypt the drive' }),
    need('67ee7680562d5057e60ccc3a', 1, null, { use: '67e562960f167ed6145e0c93' }, { consumed: false }),
  ],
  'blue-fire': [
    need('Keys to the device fragment', 1, null, { use: '67dbffc1b68b82b75762d7f9' }, { consumed: false }),
    need('68e638cf85c63c556c0272db', 1, null, { find: '67dbffc1b68b82b75762d7f9', handover: '67dbffd3805e26244091af8e' }),
    need(hackingDevice, 1, null, { plant: '67dc0086b21e6bd940578ced' }, { sharedBatchId: sharedHacking, condition: 'If you have not already planted it during Boreas' }),
    need('68e63b56ad8cba49190ea529', 1, null, { use: '68e8da01fdb6719b81d22ab9' }, { consumed: false }),
    need('689b52d6886e9848a4085917', 1, null, { find: '68e8da01fdb6719b81d22ab9' }),
  ],
  'they-are-already-here': [
    need('68e96180901b9b10270f1eed', 1, null, { find: '68bc4228fb3735a6fc5897dc' }),
    need('6811e9119b009e592c07a59e', 1, null, { find: '68e2f43f658e1944967717d6' }),
    need(toolset, 1, null, { use: '68bc5954ea85c1ca2df2c19c' }, { consumed: true }),
    need('68c721ef980898142c0b3c5a', 1, null, { find: '690413d50750895a590a3bc0' }),
    need('590c621186f774138d11ea29', 1, null, { find: '690b27c818894cbda1b19399', plant: '68e57f11020d1274f717efaf' }),
    need('68c725b516027530a50f0d4b', 1, null, { find: '6914d59b1bd36f988e0d95be', handover: '68bc802a6df67927e13893a7' }),
  ],
  'accidental-witness': [
    need('59136e1e86f774432f15d133', 1, null, { use: '68f0ff6bb0c5f1c1e59ee772' }, { consumed: false }),
    need('68e960db934bf7b02d005dab', 1, null, { find: '68f118992b0bc88a2b4f1f61', use: '68f117d2c52671056c769396' }, { consumed: false }),
    need('68e95f4fa4a577e907015787', 1, null, { find: '68f3c46286136e291b3decea', use: '68f3c48fd6712209faa7b385' }, { consumed: false }),
    need('688897e094cca0a80b070aed', 1, null, { find: '68f3c5983d4d0d0bb462815c' }),
  ],
  'the-labyrinth': [
    need('679b9716597ba2ed120c3d3f', 1, null, { use: '6907cf0a8bade80b86f79c5d' }, { consumed: false }),
    need('679b9819a2f2dd4da9023512', 1, null, { use: '6907cf0a8bade80b86f79c5d' }, { consumed: true }),
    need('679baace4e9ca6b3d80586b2', 1, null, { use: '68e4e8b45fae2c907a1c4343' }, { consumed: false }),
    need('688897992f6b5b76380e6af9', 1, null, { handover: '68ffe3c1a2925d6e5d85cc40' }),
    need('68d2fdbbf8817df4690db3d5', 1, null, { find: '68ffd68b52fa44fe7cb35762' }),
  ],
  'the-ticket': [
    need('6389c8c5dbfd5e4b95197e6b', 3, false, { find: '67bc79d9d5807d6fa5b18466', handover: '67bc79ed0e70fe1ee20ca3eb' }, { condition: ticketRecovery }),
    need('624c0b3340357b5f566e8766', 1, null, { use: '67bc7aeb828af7a5f180b291' }, { consumed: true, condition: ticketRecovery }),
    need(labsCard, 1, null, { find: '67bc886390e71643f037a60f' }),
    need('67bdea3ecf0cc29475092196', 1, null, { find: '67bc885febc1b9a2446146c2' }),
    need('59faff1d86f7746c51718c9c', 40, false, { find: '68e6aa67ad4bcfc1a03333c9', handover: '67bc9f527b52304e9e27ee5a' }, { condition: ticketPayment }),
    need('67c031b79320f644db06f456', 1, null, { find: '68efcba85c7ddd51e1857a01' }, { condition: ticketPayment }),
    need('67bdf097600629c8f20322e5', 1, null, { find: '67bc9970a23671dbdd023d3a' }, { condition: ticketPayment }),
    // The earlier "Obtain" objective is scripted to fail. Only the later physical pickup needs a device.
    need('67c0324acc87f341720274b6', 1, null, { find: '67bca0d332f7486973bcabbb' }, { condition: ticketPayment }),
    need('68ea998f01b9ce77ac07081c', 1, null, { find: '68f8bac80d780029e9a1e4bb' }),
  ],
  boreas: [
    need(toolset, 1, null, { use: '69e7713495d0cd5e8bea7be6' }, { consumed: true }),
    need('Respirators or gas masks for the BTR driver', 5, false, { find: '69c15a0fb61d78c89b5fe307', handover: '69c159ad1ba493f9f60a66fb' }),
    need('5b44d22286f774172b0c9de8', 1, false, { find: '69c159db45b0d4bd6f227777', handover: '69c1586cffdda1085a41cded' }),
    need('Kirasa-N compatible class 5+ plates', 2, false, { find: '69c159ef9fa4c0e8f7d74a8e', handover: '69c158cd9e33113cb865839b' }),
    need(marineKit, 1, false, { find: '69e7871c5088efad039bac2a', use: '69ba8d651b499fbada0cd5ae' }, { consumed: true }),
    need(marineKit, 1, false, { find: '69e7888de4ffa7159fc3ec35' }, { consumed: true, condition: 'If you return to the Icebreaker for this stage' }),
    need(marineKit, 1, false, { find: '69e78b09e728378a9d0f4925' }, { consumed: true, condition: 'If you return to the Icebreaker for this stage' }),
    need('699f09767852da66a7003061', 1, null, { find: '69b2b139114270cbf48bcff4', handover: '69b2b143b6449f7050b302ed' }),
    need('69bb3e54d6c67f6265004ab9', 1, null, { find: '69ba8edc64dd474d456ab839' }, { consumed: false }),
    need(icebreakerCharge, 1, null, { find: '69bab56d31d685e0bb03223d', plant: '69bab5811e7544b19ccd5e90' }),
    need(hackingDevice, 1, null, { plant: '69bbd7d580a1ca5ec83a0da5' }, { sharedBatchId: sharedHacking, condition: 'If you have not already planted it during Blue Fire' }),
    need('67ab3d4b83869afd170fdd3f', 1, null, { find: '69bbfe997ac0792bddc9e8f8', use: '69bbfeb12980c03df915aa69' }, { condition: 'If you use the frozen hatch to reach the bridge' }),
    need('69bb41c03b5fb75517065960', 3, true, { find: '69bc1365df7ea56ae5b7ec73', handover: '69bc1373ceb4678a2e393625' }),
  ],
};

export const storyPlannerSources = {
  coverage: 'Reviewed item quantities, alternate inputs and raid steps for each chapter. Unverified requirements are omitted. An unspecified FiR flag is distinct from an in-raid pickup.',
  itemCatalogue: 'https://json.tarkov.dev/regular/items',
  questInventoryCatalogue: 'https://json.tarkov.dev/regular/tasks',
  guides: 'https://tarkovforge.com/story-guide/',
  boardingUpdate: icebreakerPatch,
  reviewed: '2026-12-04',
};

export function attachStoryItemNeeds(chapter, items) {
  const objectives = new Map(chapter.objectives.map(objective => [objective.id, objective]));
  const availableItems = new Set(items.map(item => item.id));
  for (const { item, count, foundInRaid, steps, batchId, sharedBatchId, findInRaid, condition, consumed } of chapters[chapter.slug] || []) {
    const groupFilter = groupFilters[item];
    const questItemName = questItems[item];
    const itemIds = groupFilter ? items.filter(groupFilter).map(option => option.id).sort() : [item];
    assert.ok(itemIds.length && itemIds.every(id => availableItems.has(id) || id === item && questItemName), 'Unknown item: ' + item);
    for (const [step, id] of Object.entries(steps)) {
      const objective = objectives.get(id);
      assert.ok(objective, 'Missing story item objective: ' + id);
      const role = questItemName ? 'quest-' + step : step;
      const itemNeed = { itemIds, count, role, foundInRaid: step === 'find' && findInRaid !== undefined ? findInRaid : foundInRaid };
      itemNeed.batchId = sharedBatchId || chapter.slug + '/' + (batchId || Object.values(steps)[0]) + '/' + item;
      if (groupFilter) itemNeed.groupLabel = item;
      if (questItemName) itemNeed.questItemName = questItemName;
      if (condition) itemNeed.condition = condition;
      if (consumed !== undefined) itemNeed.consumed = consumed;
      const prior = (objective.itemNeeds || []).filter(entry => entry.batchId !== itemNeed.batchId || entry.role !== role);
      objective.itemNeeds = [...prior, itemNeed];
    }
  }
  chapter.plannerReference = {
    itemCoverage: 'partial',
    chapterGuide: storyPlannerSources.guides + chapter.slug,
    chapterWiki: chapter.url,
    ...(chapter.slug === 'boreas' && { boardingUpdate: icebreakerPatch }),
  };
}
