// Reviewed map actions. A map name on a chapter, a free-text mention of a location,
// and an item's FiR requirement alone do not establish an in-raid objective there.
// Each chapter's supporting walkthrough is recorded in its plannerReference.
import assert from 'node:assert/strict';

const streets = 'Streets of Tarkov';
const lab = 'The Lab';
const labyrinth = 'The Labyrinth';

// The listed map is the location of the action. Keep other valid alternatives
// only where the guide identifies them, e.g. the four Bogatyr patch spawns.
const visits = {
  tour: [
    ['extract', 'Ground Zero', ['6895bc04162304804bdc056e']],
    ['extract', 'Interchange', ['69bd6bcb78ea678bd3d84907']],
    ['extract', 'Customs', ['69bd7ff06c31a244742b1775']],
    ['extract', 'Factory', ['69bd8255791d79ab057be056']],
    ['extract', 'Woods', ['69bd84d0e08ef0a8d3a85950']],
    ['extract', 'Shoreline', ['69bd8757c588aa8f204f8ef8']],
    ['kill', 'Woods', ['68c42742aba9a345346af424']],
    ['visit', 'Shoreline', ['68c6a5ed545269faf1c4b157', '68dd032d41e6616f5303a146']],
    ['use', 'Shoreline', ['68de73eb5084448b61a168df']],
    ['visit', 'Factory', ['68c7e87321acda56046a7f4f']],
    ['visit', streets, ['68c7e86ff945792cfd97edfe']],
    ['visit', lab, ['68c6aa469b0217ce22d6fb0b', '68c6aa43498b4da977128b3c', '68c6aa4040bb6d7ff66c0abb']],
  ],
  'falling-skies': [
    ['visit', 'Woods', ['68dfa85efdedf14d640a6ee2']],
    ['visit', 'Shoreline', ['678f6edd6b76b693d0f62654']],
    ['find', 'Shoreline', ['678f6eae2ed26c2110cb9909', '68fd39472a6fa09d4555bdc8', '679cde2cf433587bbd608420']],
    ['find', 'Woods', ['678fa00a09dd512f7d493bd0', '679cdee4ce3a208fee0ad65a']],
    ['plant', 'Shoreline', ['678fa01c06932e11d6741b80']],
  ],
  batya: [
    ['find', ['Customs', 'Woods', 'Reserve', 'Lighthouse'], ['68cad2c2abcd16d97906a2d2']],
    ['find', 'Woods', ['68cad2d7ab591bad52125950', '68cad2e086e6f96ff175b95d', '68cd72da971ca7fba504335a']],
    ['find', 'Interchange', ['68cad2ddd5ccb3a7be444363', '68cad2e142b4aa16844f4544', '68f9eed31dbc7a9f81001a49']],
    ['visit', 'Interchange', ['68cd423a99a8769285aa4a30', '68cd76423e506353c08a0b71', '68dbed24038b894e38a30aa1']],
    ['visit', 'Woods', ['68cd71414bff4d23910fa1f7', '68cd75f985759834cdb8077e', '68dc05109075f2e13953ebec']],
    ['visit', 'Lighthouse', ['68dbed28d01c49f4ed397cea']],
    ['visit', 'Reserve', ['68dbed2b5268b9d311f2d2d2', '68dc0513d9f293e66c05c459']],
    ['visit', 'Customs', ['690f8a20c616b5a85666d054']],
    ['visit', 'Shoreline', ['68fac653495c7aedaef6cd69']],
  ],
  'the-unheard': [
    ['visit', streets, ['67e560b517db48126aa3489b', '67e562960f167ed6145e0c93', '67e56349cefdf8b088f2edc9']],
    ['find', streets, ['68ec65ef83e462b8d58bd965']],
    ['find', 'Factory', ['68ec664b7c14902b2619508d']],
    ['find', 'Shoreline', ['68ec68e1137e88d6f94cf1fa', '68ec690864eb5ad29037c8ca', '68ec69814fb1c1a2389383ce']],
    ['visit', 'Shoreline', ['67e561c8975a2620b00b388f']],
  ],
  'blue-fire': [
    ['find', streets, ['67dbffc1b68b82b75762d7f9', '68e8da01fdb6719b81d22ab9']],
    ['plant', lab, ['67dc0086b21e6bd940578ced']],
    ['visit', streets, ['68e8d86c4164b921197ef0af', '68e8d8c79a957773413b115f']],
  ],
  'they-are-already-here': [
    ['visit', 'Lighthouse', ['68bc19ad0be47ffe301db8a0', '68bc6bb66bdc2ed0e15d1762']],
    ['find', 'Lighthouse', ['68bc4228fb3735a6fc5897dc', '690413d50750895a590a3bc0']],
    ['find', streets, ['68e2f412da3da7800550bcca', '68e2f43f658e1944967717d6']],
    ['visit', streets, ['68bc344f639c10be50558d6a', '68e2f41bf02c52291042a3aa']],
    ['visit', 'Shoreline', ['68bc4e7c6152f6fbaa4f1201', '68e3bb8a6e6d760057339232']],
    ['use', 'Shoreline', ['68bc5954ea85c1ca2df2c19c']],
    ['visit', 'Woods', ['68bc683e2e2cb4ecf0c534e8']],
    ['use', 'Interchange', ['68e67b3b562f8478deb450af', '68bea19153b3d0eb64d2003a']],
    ['plant', 'Interchange', ['68e57f11020d1274f717efaf']],
    ['find', 'Interchange', ['6914d59b1bd36f988e0d95be', '6932f2bc6527b555a335e292']],
    ['extract', 'Interchange', ['68bc7f690038ec4d99ec7a77', '691509592ce11cbec81adf13']],
  ],
  'accidental-witness': [
    ['visit', 'Customs', ['68f0f7d9a3fa68269236e047', '68f0ff6bb0c5f1c1e59ee772', '68f3c3b9840a2e65ebc7fee1', '68f3c48fd6712209faa7b385']],
    ['visit', streets, ['68f117d2c52671056c769396', '68f3c0bd71c8131919a831b9']],
    ['extract', streets, ['68f11af4fdaaf4ef0473e514']],
    ['kill', 'Customs', ['68f3c51a829dc8fbee1f3651']],
    ['find', 'Customs', ['68f3c46286136e291b3decea']],
    ['visit', 'Shoreline', ['68f3c5703dba2961fcf0fa76']],
    ['find', 'Shoreline', ['68f3c5983d4d0d0bb462815c']],
  ],
  'the-labyrinth': [
    ['visit', 'Shoreline', ['68e4dc6ce8f4a928b9c97683']],
    ['use', 'Shoreline', ['6907cf0a8bade80b86f79c5d']],
    ['visit', labyrinth, ['68e4e3eca3ce127ce890ec2f', '68e4e506dbb7abb1bc047018', '68e4e5235f8c749cfca48679', '68ffe508dcb52296aa8a4006']],
    ['use', labyrinth, ['68e4e8b45fae2c907a1c4343']],
    ['find', 'Shoreline', ['68ffd68b52fa44fe7cb35762']],
  ],
  'the-ticket': [
    ['visit', 'Lighthouse', ['67bc700fbbf2563b14c50abc']],
    ['use', 'Interchange', ['67bc7aeb828af7a5f180b291']],
    ['kill', 'Interchange', ['67bc7afbff2e9e386993ea66', '69247e3953de0941eff6df58']],
    ['kill', 'Shoreline', ['6924820dbf8cf5498b05dac2']],
    ['extract', 'Woods', ['szepiz:wiki-the-ticket-1s27h1l']],
    ['extract', 'Reserve', ['szepiz:wiki-the-ticket-1snh2j9']],
    ['find', lab, ['67bc885febc1b9a2446146c2']],
    ['visit', 'Shoreline', ['67bdafe5be7a35664013f1ad', '67bdf920f72ddfffed2b9b8d']],
    ['use', 'Shoreline', ['68e6b9b1ecabcb4c973b2cf4', '68efcc353316ee1b07b4b2ba']],
    ['find', 'Terminal', ['68f7ec206cb96fcd5e730c2a', '68f7ef835b65e040bc7a1317', '68f8bac80d780029e9a1e4bb']],
  ],
  boreas: [
    ['visit', 'Woods', ['69e7706fa8d4414fc6625f92']],
    ['use', 'Woods', ['69e7713495d0cd5e8bea7be6']],
    ['find', 'Lighthouse', ['69aaf8f00bd9f1f0803617c6']],
    ['find', 'Reserve', ['69b2b139114270cbf48bcff4']],
    ['use', ['Shoreline', 'Lighthouse'], ['69ba8d651b499fbada0cd5ae']],
    ['find', 'Icebreaker', ['69ba8edc64dd474d456ab839', '69bab5121a15490f84594dcb', '69bbfd92150877f45d94dbe1']],
    ['visit', 'Icebreaker', ['69ba8dcbd7922704ff3ed3e2', '69baae00923698875e7b2941', '69bbfae89ce356593c0e2f39', '69bbfe405997a15939caf7c4']],
    ['plant', 'Icebreaker', ['69bab5811e7544b19ccd5e90', '69bbfae89ce356593c0e2f45']],
    ['use', 'Icebreaker', ['69bbfae89ce356593c0e2f4f', '69bbfeb12980c03df915aa69']],
    ['plant', lab, ['69bbd7d580a1ca5ec83a0da5']],
    ['kill', 'Icebreaker', ['69c15642d2d74180f90e78bb']],
  ],
};

// These are local predecessor edges supported by the narrative walkthroughs, not an
// inferred total ordering. Parallel child objectives and unrelated dialogues add no edge.
const predecessors = {
  tour: {
    '69bd6bcb78ea678bd3d84907': ['68c15e129c0090b717977bd4'],
    '69bd7ff06c31a244742b1775': ['68c2c0907a45d1fc06b150a2'],
    '69bd8255791d79ab057be056': ['68c41dde2ddd4581cfc7531c'],
    '68c42742aba9a345346af424': ['68c427c12529fc8fe8d2ded6'],
    '68de73eb5084448b61a168df': ['68c6a5ed545269faf1c4b157'],
  },
  'falling-skies': {
    '678fa01c06932e11d6741b80': ['678fa00a09dd512f7d493bd0'],
    '678fa00a09dd512f7d493bd0': ['68bdb2dca55fc9decb4551a2'],
    '679cdee4ce3a208fee0ad65a': ['68cc07e96a6359b02109da1a'],
  },
  batya: {
    '68cd71414bff4d23910fa1f7': ['6915bb41efc107ce960110e3'],
    '68f9eed31dbc7a9f81001a49': ['68cd76423e506353c08a0b71'],
  },
  'the-unheard': {
    '68ec65ef83e462b8d58bd965': ['67e560b517db48126aa3489b'],
    '68ec69814fb1c1a2389383ce': ['67e561c8975a2620b00b388f'],
    '67e56349cefdf8b088f2edc9': ['68ef9d464d1064a1491ca10f', '67e562960f167ed6145e0c93'],
  },
  'blue-fire': {
    '67dbffc1b68b82b75762d7f9': ['68e79075869625375c90c382'],
    '68e8da01fdb6719b81d22ab9': ['68e8d8c79a957773413b115f'],
  },
  'they-are-already-here': {
    '68e2f43f658e1944967717d6': ['68bc344f639c10be50558d6a'],
    '68bc5954ea85c1ca2df2c19c': ['68e3bb8a6e6d760057339232'],
  },
  'accidental-witness': {
    '68f117d2c52671056c769396': ['68f115c333e89b83374fe8c9'],
    '68f3c0bd71c8131919a831b9': ['68f3c0757ce65108fed2f60d'],
    '68f3c3b9840a2e65ebc7fee1': ['68f3c383821de27bfba5655d'],
    '68f3c48fd6712209faa7b385': ['68f3c3b9840a2e65ebc7fee1'],
    '68f3c5983d4d0d0bb462815c': ['68f3c5703dba2961fcf0fa76'],
  },
  boreas: {
    '69e7713495d0cd5e8bea7be6': ['69e7706fa8d4414fc6625f92'],
    '69aaf8f00bd9f1f0803617c6': ['69a9bc08babf5c053607fefc'],
  },
};

// The September boarding change applies to the original objectives; retaining their
// IDs keeps existing character progress attached to the right chapter steps.
const patchText = {
  '69ba8d651b499fbada0cd5ae': ['Board the smuggler hovercraft on Shoreline', 'Board the smuggler hovercraft on Shoreline or Lighthouse'],
};
for (const id of ['69e7871c5088efad039bac2a', '69e7888de4ffa7159fc3ec35', '69e78b09e728378a9d0f4925']) {
  patchText[id] = ['Bring Roubles to pay for the insertion onto the icebreaker', 'Bring a Sudak-Tudak marine repair kit to board the hovercraft'];
}

export function attachStoryRaidSteps(chapter) {
  const objectives = new Map(chapter.objectives.map(objective => [objective.id, objective]));
  if (chapter.slug === 'boreas') {
    for (const [id, [oldLabel, currentLabel]] of Object.entries(patchText)) {
      const row = objectives.get(id);
      assert.ok(row && [oldLabel, currentLabel].includes(row.description), 'Review updated hovercraft objective: ' + id);
      row.description = currentLabel;
    }
  }
  for (const [action, maps, ids] of visits[chapter.slug] || []) {
    for (const id of ids) {
      const row = objectives.get(id);
      assert.ok(row, 'Missing story raid objective: ' + id);
      row.inRaid = true;
      row.raidAction = action;
      row.maps = Array.isArray(maps) ? [...maps] : [maps];
      assert.ok((row.points || []).every(point => row.maps.includes(point.map)), 'Review conflicting geometry: ' + id);
    }
  }
  // The parent Tour objectives also allow a single successful extraction. Only the
  // separate three-visit alternatives have a repeat count. Fence's kills are in one raid.
  for (const [id,action,count] of {
    tour: [
      ['69bd75c3338353fb98d95b78','visit',3], ['69bd80ade532cba53e0ae707','visit',3],
      ['69bd8290da9b3f505b1baac9','visit',3], ['69bd84e421fa07eadaa652b5','visit',3],
      ['69bd87733dc0daa202d06cb9','visit',3], ['68c42742aba9a345346af424','kill',3],
    ],
    'the-ticket': [['69247e3953de0941eff6df58','kill',5], ['6924820dbf8cf5498b05dac2','kill',5]],
  }[chapter.slug] || []) {
    const row = objectives.get(id);
    assert.ok(row?.description.includes(String(count)), 'Review changed story count: ' + id);
    row.progressType = action;
    row.count = count;
  }
  for (const [id, required] of Object.entries(predecessors[chapter.slug] || {})) {
    assert.ok(objectives.get(id)?.inRaid && required.every(prior => objectives.has(prior)), 'Invalid story predecessor: ' + id);
    objectives.get(id).raidPrerequisiteIds = required;
  }
}
