import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { questAvailability } from '../src/availability.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { supplementalQuestGates } from '../src/quest-gates.js';
import { MODES, snapshotFile } from '../src/modes.js';
import story from '../src/story-chapters.json' with { type: 'json' };

const catalogs = {};
for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  catalogs[mode] = withTaskCatalog(JSON.parse(gunzipSync(blob)), story);
}
const tour = story.chapters.find(q => q.slug === 'tour');
const boreas = story.chapters.find(q => q.slug === 'boreas');
const falling = story.chapters.find(q => q.slug === 'falling-skies');
const ticket = story.chapters.find(q => q.slug === 'the-ticket');
const wedge = '69ce1cfb298a6529b30d712b';
const stick = '69c26c07683c9831020018c7';
const handover = '69bc0b6069651f9af0993d2c';
const scientist = '69d4f17c837544d785bbd4ac';
const damagedDoor = '69bab557f31c7fb31a72591e';
const evaluate = (chapter, ids, key, mode = 'regular', extra) =>
  questAvailability(catalogs[mode], { level: 79, completedObjectives: { [chapter.id]: ids }, ...extra }).get(key);

test('the C-1 handover unlocks all four related tasks, while searching C-1 or completing Boreas alone cannot attest to it', () => {
  for (const mode of Object.keys(MODES)) {
    for (const id of [wedge, '69ce21e990144e437802b1e0', '69ce1de03e15cd80bd06f6c9', '69ce204c8702b378f9091e4b']) {
      const completed = evaluate(boreas, [handover], id, mode);
      assert.equal(completed.status, 'available');
      assert.ok(completed.reasons.some(r => r.questId === boreas.id && r.objectiveId === handover && r.evidenceLabel && !r.key));
      assert.equal(evaluate(boreas, ['69bc102d23d5c5d97d6bdf42'], id, mode, { completedQuests: [boreas.id] }).status, 'blocked');
      assert.equal(evaluate(tour, [handover], id, mode).status, 'blocked');
    }
  }
});

test('the scientist and level-three door are independent gates and previous attestations still work', () => {
  const first = evaluate(boreas, [scientist], stick);
  assert.equal(first.status, 'blocked');
  assert.equal(first.reasons.find(r => r.objectiveId === damagedDoor || r.key === 'boreas-damaged-door').state, 'unmet');
  assert.equal(evaluate(boreas, [damagedDoor], stick).status, 'blocked');
  assert.equal(evaluate(boreas, [scientist, damagedDoor], stick).status, 'available');
  assert.equal(evaluate(boreas, [scientist], stick, 'regular', { confirmedGates: ['boreas-damaged-door'] }).status, 'available');
});

test('published Tour dialogues resolve only the specified conversation and preserve existing confirmation keys', () => {
  for (const mode of Object.keys(MODES)) {
    const first = '657315ddab5a49b71f098853';
    const saving = '657315e4a6af4ab4b50f3459';
    const mechanic = '68c41dde2ddd4581cfc7531c';
    const legacy = '657315e4a6af4ab4b50f3459:dialogue:68dfd865aaf6f3c722200252';
    assert.equal(evaluate(tour, [mechanic], saving, mode).status, 'available');
    const unsatisfied = evaluate(tour, [mechanic], first, mode);
    assert.equal(unsatisfied.status, 'blocked');
    assert.ok(unsatisfied.reasons.some(r => r.questId === tour.id && r.objectiveId === '68c81d6e82b7593afaa638e0'));
    assert.equal(evaluate(tour, [], saving, mode, { confirmedGates: [legacy] }).status, 'available');
    assert.equal(evaluate(tour, [], saving, mode, { completedQuests: [tour.id] }).status, 'blocked');
  }
  assert.equal(supplementalQuestGates('6a763df2161e4b45b1015663', 'pve')[0].objectiveIds[0], '6895bc04162304804bdc056e');
  assert.deepEqual(supplementalQuestGates('6a763df2161e4b45b1015663', 'regular'), []);
});

test('recorded objectives establish chapter access without inventing conversations or case outcomes', () => {
  const personalCase = '690177dcaaed5ef80cdcd1ef';
  const praporCase = '679cdee4ce3a208fee0ad65b';
  const caseKey = 'falling-skies-armored-case-resolved';
  const contactKey = ticket.id + ':kerman-contact';
  const legacyStart = ticket.id + ':story-start';
  assert.equal(evaluate(tour, ['6895daa6f935f3dbe1de0a9d'], falling.id).status, 'blocked');
  assert.equal(evaluate(falling, ['68dfa85efdedf14d640a6ee2'], falling.id, 'pve').status, 'available');
  assert.equal(evaluate(falling, ['retired'], falling.id, 'pve').reasons.find(r => r.key === 'pve-story-unlocked').state, 'unknown');
  const retrieved = evaluate(falling, ['679cdee4ce3a208fee0ad65a'], ticket.id);
  assert.equal(retrieved.reasons.find(r => r.key === caseKey).state, 'unmet');
  for (const decision of [personalCase, praporCase]) {
    const after = evaluate(falling, [decision], ticket.id);
    assert.equal(after.status, 'blocked');
    assert.ok(after.reasons.some(r => r.objectiveId === decision && r.state === 'met'));
    assert.ok(after.reasons.some(r => r.key === contactKey));
    assert.equal(evaluate(falling, [decision], ticket.id, 'regular', { confirmedGates: [contactKey] }).status, 'available');
  }
  assert.equal(evaluate(falling, [], ticket.id, 'regular', { confirmedGates: [contactKey] }).status, 'blocked');
  assert.equal(evaluate(falling, [], ticket.id, 'regular', { confirmedGates: [legacyStart] }).status, 'available');
});

test('an unverified future season retains the explicit character confirmation for cross-chapter conditions', () => {
  const future = { ...catalogs.seasonal, storySeasonVerified: false };
  const state = { completedObjectives: { [boreas.id]: [handover] } };
  assert.equal(questAvailability(future, state).get(wedge).status, 'needs-confirmation');
  assert.equal(questAvailability(future, { ...state, confirmedGates: ['boreas-c1-drives'] }).get(wedge).status, 'available');
});

test('PvE tutorial evidence replaces only the documented missing field and preserves an old offer confirmation', () => {
  const id = '6a763df2161e4b45b1015663';
  const base = catalogs.pve.quests.find(q => q.id === id);
  const evaluateFields = (missingFields, profile) => {
    const quest = { ...base, startReference: undefined, gates: { ...base.gates, incomplete: true, missingFields } };
    const catalog = { source: { mode: 'pve' }, quests: [quest, { ...tour, kind: 'story' }] };
    return questAvailability(catalog, { level: 79, traderLevels: { '58330581ace78e27b8b10cee': 2 }, ...profile }).get(id);
  };
  const tracked = { completedObjectives: { [tour.id]: ['6895bc04162304804bdc056e'] } };
  assert.equal(evaluateFields(['otherRequirements'], tracked).status, 'available');
  assert.equal(evaluateFields(['otherRequirements'], { confirmedGates: [id + ':verify-offer'] }).status, 'available');
  assert.equal(evaluateFields(['otherRequirements', 'taskRequirements'], tracked).status, 'needs-confirmation');
});

test('To the Light requires the Lighthouse milestone and keeps its separate Mechanic dialogue', () => {
  const id = 'placeholder_to_the_light_trust_but_verify';
  const base = catalogs.regular.quests.find(q => q.slug === 'first-in-line');
  const dialog = { id: 'to-the-light', type: 'dialogue', traders: ['Mechanic'] };
  const task = { ...base, id, gates: { ...base.gates, other: [dialog] } };
  const catalog = { quests: [task, { ...tour, kind: 'story' }], source: { mode: 'regular' } };
  const profile = { level: 79, completedObjectives: { [tour.id]: ['68c6a969f7d6765264b9c44f'] } };
  const result = questAvailability(catalog, profile).get(id);
  assert.equal(result.status, 'needs-confirmation');
  assert.ok(result.reasons.some(r => r.questId === tour.id && r.state === 'met'));
  assert.ok(result.reasons.some(r => r.key === id + ':dialogue:to-the-light'));
});

test('accepting a task with the shared C-1 gate establishes that handover for its three siblings', () => {
  const freshStock = '69ce21e990144e437802b1e0';
  for (const field of ['activeQuests', 'completedQuests']) {
    assert.equal(evaluate(boreas, [], wedge, 'regular', { [field]: [freshStock] }).status, 'available');
  }
  for (const field of ['trackedQuests', 'failedQuests']) {
    assert.equal(evaluate(boreas, [], wedge, 'regular', { [field]: [freshStock] }).status, 'blocked');
  }
});

test('accepting a quest conditioned on a Tour conversation proves that conversation for its siblings only', () => {
  const saving = '657315e4a6af4ab4b50f3459';
  const introduction = '5d2495a886f77425cd51e403';
  const therapist = '657315ddab5a49b71f098853';
  for (const mode of Object.keys(MODES)) {
    const availability = questAvailability(catalogs[mode], { activeQuests:[saving] });
    const mechanic = availability.get(introduction).reasons.find(r => r.objectiveId === '68c41dde2ddd4581cfc7531c');
    assert.equal(mechanic.state, 'met');
    assert.match(mechanic.evidenceLabel, /Saving the Mole · active/);
    const unrelated = availability.get(therapist).reasons.find(r => r.objectiveId === '68c81d6e82b7593afaa638e0');
    assert.equal(unrelated.state, 'unmet');
  }
});

test('permanent Prapor LL2 needs PMC level 6 in each mode even when Kord’s temporary shop drops its floor', () => {
  const traderId = '54cb50c76803fa8b248b4571';
  const req = { id:'ll2', type:'level', traderId, trader:'Prapor', compare:'>=', value:2 };
  const task = { id:'test-ll2', name:'Prapor assignment', trader:'Prapor', level:1, faction:'Any', gates:{minimumLevel:1,traders:[req]} };
  for (const mode of Object.keys(MODES)) {
    const catalog = catalogs[mode];
    const reason = questAvailability({ ...catalog, quests:[task] }, { level:1 }).get(task.id).reasons.find(r => r.traderMetric === 'level');
    assert.equal(reason.state, 'unmet', mode);
    assert.match(reason.evidenceLabel, /requires PMC level 6/, mode);
    assert.equal(catalog.traderLoyalty[traderId].levels.find(tier => tier.level === 2).requiredPlayerLevel,6);
    assert.equal(catalog.traderLevelFloors[traderId][2], mode === 'seasonal' ? 0 : 6);
  }
});

test('fresh and existing characters report trader access from this character’s Tour, explicit LL or accepted ordinary work', () => {
  const shooting = '657315df034d76585f032e01';
  const prapor = '54cb50c76803fa8b248b4571';
  const factoryStage = ['69bd8255791d79ab057be056','6895daa6f935f3dbe1de0a9d'];
  for (const mode of Object.keys(MODES)) {
    const status = state => questAvailability(catalogs[mode],state).get(shooting).status;
    const fresh = 'blocked';
    assert.equal(status({ level:1 }), fresh, mode);
    assert.equal(status({ level:1, trackedQuests:[shooting] }), fresh);
    assert.equal(status({ level:1, confirmedGates:['pve-story-unlocked'] }), 'blocked');
    assert.equal(status({ level:1, traderLevels:{[prapor]:1} }), 'available');
    const locked = { level:1, traderLevels:{[prapor]:0}, completedObjectives:{[tour.id]:factoryStage} };
    assert.equal(status(locked), 'blocked');
    assert.equal(status({ ...locked, activeQuests:[shooting] }), 'active', 'Explicit quest status stays authoritative');
    assert.equal(status({ level:1, completedObjectives:{[tour.id]:factoryStage} }), 'available');
    assert.equal(status({ level:1, activeQuests:['5936d90786f7742b1420ba5b'] }), 'available');
    assert.equal(status({ level:1, confirmedGates:['trader-access:'+prapor] }), 'available');
  }
});

test('Shifting Balance has independent historical and reissued quest starts and progress', () => {
  const id = '6a763df2161e4b45b1015663', tutorial = '6895bc04162304804bdc056e';
  const afterClosure = Date.parse('2026-12-05T00:00:00Z');
  for (const data of Object.values(catalogs)) {
    const current = data.quests.find(q => q.id === id);
    const archived = data.quests.find(q => q.kind === 'event' && q.providerQuestId === id);
    const support = data.quests.find(q => q.id === '6a763c7bd31fb1191903fc15' || q.providerQuestId === '6a763c7bd31fb1191903fc15');
    assert.equal(current.kind,'side');
    assert.equal(current.requirements.length,0);
    assert.ok(current.gates.traders.some(r => r.trader === 'Skier' && r.value === 2));
    assert.equal(current.startReference.offerCheck,undefined);
    assert.ok(archived && support);
    assert.notEqual(archived.id,current.id);
    assert.ok(archived.requirements.some(r => r.id === support.id && r.statuses.includes('complete')));
    const state = {level:20,traderLevels:{ '58330581ace78e27b8b10cee':2 },
      completedObjectives:{[tour.id]:[tutorial]},completedQuests:[support.id],
      confirmedGates:[id + ':verify-offer',archived.id + ':verify-offer']};
    const result = questAvailability(data,state,afterClosure);
    assert.equal(result.get(id).status,'available');
    const historical = result.get(archived.id);
    assert.equal(historical.eventStatus,'archived');
    assert.equal(historical.status,'blocked');
    if (data.source.mode === 'pve') {
      const byTutorial = questAvailability(data,{...state,confirmedGates:[]},afterClosure).get(id);
      assert.equal(byTutorial.status,'available');
      assert.ok(byTutorial.reasons.some(r => r.objectiveId === tutorial && r.state === 'met'));
    }
    const recorded = questAvailability(data,{...state,completedQuests:[archived.id]},afterClosure);
    assert.equal(recorded.get(archived.id).status,'completed');
    assert.equal(recorded.get(id).status,'available');
  }
});

test('an active Introduction blocks higher Jaeger loyalty until character evidence establishes access', () => {
  const prior = '5d2495a886f77425cd51e403';
  const jaeger = '5c0647fdd443bc2504c2d371';
  for (const data of Object.values(catalogs)) {
    const task = data.quests.find(q => q.name === 'The Survivalist Path - Thrifty');
    const check = state => questAvailability(data,{ level:43, ...state }).get(task.id).reasons
      .find(r => r.traderId === jaeger && r.traderMetric === 'level');
    assert.equal(check({}).state, 'unmet');
    const notYet = check({activeQuests:[prior]});
    assert.equal(notYet.state, 'unmet');
    assert.match(notYet.evidenceLabel,/Introduction is still active/);
    assert.equal(check({activeQuests:[prior],traderLevels:{[jaeger]:2}}).state, 'met');
    assert.equal(check({activeQuests:[prior], confirmedGates:['trader-access:'+jaeger]}).state, 'unmet',
      'Knowing Jaeger is accessible does not establish loyalty level 2');
  }
});

test('the actual Lighthouse hand-in and Mechanic conversation unlock Trust but Verify only with the required trader levels', () => {
  for (const data of Object.values(catalogs)) {
    const quest = data.quests.find(q => q.slug === 'to-the-light-trust-but-verify');
    const ranks = Object.fromEntries(quest.gates.traders.map(rule => [rule.traderId, rule.value]));
    const get = (steps, confirm = [], traderLevels = ranks) => questAvailability(data, {
      traderLevels, confirmedGates:confirm, completedObjectives:{ [tour.id]:steps },
    }).get(quest.id);
    const wrongHandIn = '6895c24ec097ed522295a05d'; // Roubles for Streets, not dollars for Lighthouse.
    const payment = '6895d2d18f186d19d54d102c';
    const contact = get([]).reasons.find(r => r.label === 'Ask Mechanic about working with Lightkeeper');
    assert.equal(contact.state,'unmet');
    assert.equal(get([wrongHandIn],[contact.key]).status,'blocked');
    assert.equal(get([payment]).status,'blocked');
    assert.equal(get([payment],[contact.key]).status,'available');
    const low = { ...ranks, [quest.gates.traders[0].traderId]:1 };
    assert.equal(get([payment],[contact.key],low).status,'blocked');
  }
});

test('recorded quest states remain authoritative without inferring optional handovers or choices from failure', () => {
  for (const data of Object.values(catalogs)) {
    for (const [field, expected] of [['activeQuests','active'],['completedQuests','completed'],['failedQuests','failed']]) {
      const result = questAvailability(data,{ [field]:[wedge,ticket.id] });
      assert.equal(result.get(wedge).status,expected);
      assert.equal(result.get(ticket.id).status,expected);
    }
    const result = questAvailability(data, { trackedQuests:[wedge], failedQuests:['69ce21e990144e437802b1e0',falling.id] });
    assert.equal(result.get(wedge).status,'blocked');
    assert.equal(result.get(ticket.id).status,'blocked');
  }
  const failedOnly = questAvailability(catalogs.pve,{ failedQuests:[ticket.id] });
  assert.equal(failedOnly.get(tour.id).status,'needs-confirmation');
  assert.equal(failedOnly.get(ticket.id).reasons.find(r => r.key === ticket.id + ':kerman-contact').state,'unmet');
});

test('a saved Tour conversation attestation carries between exact published matches only', () => {
  for (const data of Object.values(catalogs)) {
    const saving = data.quests.find(q => q.slug === 'saving-the-mole');
    const confirmedKey = supplementalQuestGates(saving.id,data.source.mode)[0].id;
    const result = questAvailability(data,{ level:79, confirmedGates:[confirmedKey] });
    const introduction = result.get('5d2495a886f77425cd51e403');
    const shared = introduction.reasons.find(r => r.objectiveId === '68c41dde2ddd4581cfc7531c');
    assert.equal(shared.state,'met');
    assert.ok(shared.evidenceLabel);
    assert.equal(result.get('657315ddab5a49b71f098853').status,'blocked');
  }
});
