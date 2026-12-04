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
      assert.equal(evaluate(boreas, ['69bc102d23d5c5d97d6bdf42'], id, mode, { completedQuests: [boreas.id] }).status, 'needs-confirmation');
      assert.equal(evaluate(tour, [handover], id, mode).status, 'needs-confirmation');
    }
  }
});

test('the scientist and level-three door are independent gates and previous attestations still work', () => {
  const first = evaluate(boreas, [scientist], stick);
  assert.equal(first.status, 'needs-confirmation');
  assert.equal(first.reasons.find(r => r.objectiveId === damagedDoor || r.key === 'boreas-damaged-door').state, 'unknown');
  assert.equal(evaluate(boreas, [damagedDoor], stick).status, 'needs-confirmation');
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
    assert.equal(unsatisfied.status, 'needs-confirmation');
    assert.ok(unsatisfied.reasons.some(r => r.questId === tour.id && r.objectiveId === '68c81d6e82b7593afaa638e0'));
    assert.equal(evaluate(tour, [], saving, mode, { confirmedGates: [legacy] }).status, 'available');
    assert.equal(evaluate(tour, [], saving, mode, { completedQuests: [tour.id] }).status, 'needs-confirmation');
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
  assert.equal(evaluate(tour, ['6895daa6f935f3dbe1de0a9d'], falling.id).status, 'needs-confirmation');
  assert.equal(evaluate(falling, ['68dfa85efdedf14d640a6ee2'], falling.id, 'pve').status, 'available');
  assert.equal(evaluate(falling, ['retired'], falling.id, 'pve').reasons.find(r => r.key === 'pve-story-unlocked').state, 'unknown');
  const retrieved = evaluate(falling, ['679cdee4ce3a208fee0ad65a'], ticket.id);
  assert.equal(retrieved.reasons.find(r => r.key === caseKey).state, 'unknown');
  for (const decision of [personalCase, praporCase]) {
    const after = evaluate(falling, [decision], ticket.id);
    assert.equal(after.status, 'needs-confirmation');
    assert.ok(after.reasons.some(r => r.objectiveId === decision && r.state === 'met'));
    assert.ok(after.reasons.some(r => r.key === contactKey));
    assert.equal(evaluate(falling, [decision], ticket.id, 'regular', { confirmedGates: [contactKey] }).status, 'available');
  }
  assert.equal(evaluate(falling, [], ticket.id, 'regular', { confirmedGates: [contactKey] }).status, 'needs-confirmation');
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
    const quest = { ...base, gates: { ...base.gates, incomplete: true, missingFields } };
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
    assert.equal(evaluate(boreas, [], wedge, 'regular', { [field]: [freshStock] }).status, 'needs-confirmation');
  }
});
