import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, snapshotFile } from '../src/modes.js';
import { questAvailability } from '../src/availability.js';

const journal = {};
for (const mode of Object.keys(MODES)) {
  const snapshot = JSON.parse(gunzipSync(await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url))));
  journal[mode] = { quests: snapshot.quests, source: snapshot.source };
}
const records = journal.regular.quests;
const find = slug => records.find(q => q.slug === slug);
const evaluate = (quest, profile, data = journal.regular, now) => questAvailability(data, profile, now).get(quest.id);

test('Boreas drives gate A Wedge in every mode; a bookmark and a high level cannot unlock it', () => {
  for (const data of Object.values(journal)) {
    const quest = data.quests.find(q => q.slug === 'a-wedge-between-us');
    assert.equal(quest.level, null);
    const profile = { level: 79, trackedQuests: [quest.id] };
    const pending = evaluate(quest, profile, data);
    // The raw Seasonal feed has no chapter-version attestation until hydrated.
    assert.equal(pending.status, data.source.mode === 'seasonal' ? 'needs-confirmation' : 'blocked');
    assert.equal(pending.reasons.some(r => r.key === 'boreas-c1-drives' && r.source), true);
    assert.equal(evaluate(quest, { ...profile, confirmedGates: ['boreas-c1-drives'] }, data).status, 'available');
    assert.ok(quest.maps.includes('Icebreaker'));
  }
});

test('faction, player level and trader standing distinguish blocked, unknown and met gates', () => {
  const quest = find('the-huntsman-path-administrator-bear');
  const req = quest.gates.traders[0];
  const profile = { level: 79, traderLevels: { [req.traderId]: 4 } };
  assert.equal(evaluate(quest, profile).status, 'needs-confirmation');
  assert.equal(evaluate(quest, { ...profile, faction: 'USEC' }).status, 'blocked');
  assert.equal(evaluate(quest, { ...profile, faction: 'BEAR', level: quest.level - 1 }).status, 'blocked');
  assert.equal(evaluate(quest, { ...profile, faction: 'BEAR' }).status, 'available');

  const lowStanding = records.find(q => q.gates.traders.some(r => r.type === 'reputation' && r.compare === '<='));
  const rep = lowStanding.gates.traders.find(r => r.type === 'reputation' && r.compare === '<=');
  const criterion = result => result.reasons.find(r => r.label.includes('standing ≤')).state;
  assert.equal(criterion(evaluate(lowStanding, { level: 79 })), 'unmet', 'Fence defaults to neutral before an edition is set');
  assert.equal(criterion(evaluate(lowStanding, { level: 79, traderStanding: { [rep.traderId]: rep.value + 0.1 } })), 'unmet');
  assert.equal(criterion(evaluate(lowStanding, { level: 79, traderStanding: { [rep.traderId]: rep.value } })), 'met');
});

test('quest requirements use the recorded status and exclude a completed competing branch', () => {
  const out = find('out-of-curiosity');
  const loyalty = find('loyalty-buyout');
  const chemical = find('chemical-part-4');
  const customer = find('big-customer');
  const base = { level: 79, trackedQuests: [chemical.id], traderLevels:{'58330581ace78e27b8b10cee':1} };
  assert.equal(evaluate(out, base).status, 'blocked');
  assert.equal(evaluate(out, { ...base, activeQuests: [chemical.id] }).status, 'available');
  assert.equal(evaluate(out, { ...base, activeQuests: [chemical.id], completedQuests: [customer.id] }).status, 'blocked');
  assert.equal(evaluate(loyalty, { ...base, completedQuests: [chemical.id] }).status, 'blocked');
  assert.equal(evaluate(loyalty, { ...base, failedQuests: [chemical.id] }).status, 'available');
  const mixed = find('chemical-part-3');
  const req = mixed.requirements[0].id;
  for (const key of ['activeQuests', 'completedQuests']) {
    assert.equal(evaluate(mixed, { level: 79, [key]: [req] }).reasons.find(r => r.questId === req).state, 'met');
  }
  assert.equal(evaluate(out, { activeQuests: [out.id] }).status, 'active');
  assert.equal(evaluate(out, { failedQuests: [out.id] }).status, 'failed');
  assert.equal(evaluate(out, { completedQuests: [out.id] }).status, 'completed');
});

test('a documented dialogue locks its task while unresolved variables, prestige, time and missing fields can be confirmed', () => {
  assert.equal(evaluate(find('saving-the-mole'), { level:79 }).status, 'blocked');
  for (const slug of ['shortage', 'new-beginning-2', 'capturing-outposts']) {
    const result = evaluate(find(slug), { level: 79, faction: 'USEC', traderLevels:{'54cb50c76803fa8b248b4571':1} });
    assert.equal(result.status, 'needs-confirmation', slug);
    assert.ok(result.reasons.some(r => r.state === 'unknown' && r.key), slug);
  }
  assert.equal(evaluate(find('new-beginning-2'), { level: 79 }, { ...journal.regular, source: { mode: 'pve' } }).status, 'blocked');
  const old = { id: 'legacy', name: 'Legacy', trader: 'Therapist', prerequisites: ['prior'] };
  const legacyData = { source: { mode: 'regular' }, quests: [old, { id: 'prior', name: 'Prior', trader: 'Therapist' }] };
  const legacy = evaluate(old, { completedQuests: ['prior'] }, legacyData);
  assert.equal(legacy.status, 'needs-confirmation');
  assert.equal(legacy.reasons.find(r => r.questId === 'prior').state, 'met');

  const quest = find('sensory-analysis-part-1');
  const prior = quest.requirements[0].id;
  const profile = { level: 79, completedQuests: [prior] };
  assert.equal(evaluate(quest, profile).status, 'needs-confirmation');
  const now = 1_000_000_000;
  function after(minutes) {
    return evaluate(quest, { ...profile, questCompletedAt: { [prior]: now - minutes * 60_000 } }, journal.regular, now).status;
  }
  assert.equal(after(28), 'blocked');
  assert.equal(after(32), 'needs-confirmation');
  assert.equal(after(36), 'available');
});

test('a time gate exposes its edit target and precise transition boundaries', () => {
  const quest = find('sensory-analysis-part-1');
  const id = quest.requirements[0].id;
  const profile = { level: 79, completedQuests: [id] };
  const completed = 1_000_000_000;
  const minute = 60_000;
  const timed = { ...profile, questCompletedAt: { [id]: completed } };
  const timerAt = (state, now) => evaluate(quest, state, journal.regular, now)
    .reasons.find(reason => reason.label.includes('unlock wait'));

  const undated = timerAt(profile, completed + minute);
  assert.equal(undated.completedPrerequisiteId, id);
  assert.equal(undated.state, 'unknown');
  assert.equal(undated.nextCheckAt, undefined);
  assert.ok(undated.key.startsWith('delay:' + id + ':'));

  const early = timerAt(timed, completed + 29 * minute);
  assert.equal(early.completedPrerequisiteId, id);
  assert.equal(early.state, 'unmet');
  assert.equal(early.nextCheckAt, completed + 30 * minute);
  assert.equal(early.key, undefined);
  const window = timerAt(timed, early.nextCheckAt);
  assert.equal(window.state, 'unknown');
  assert.equal(window.nextCheckAt, completed + 35 * minute);
  assert.notEqual(window.key, undated.key);
  assert.equal(timerAt({ ...timed, confirmedGates: [window.key] }, completed + 32 * minute).state, 'met');

  const matured = timerAt(timed, window.nextCheckAt);
  assert.equal(matured.state, 'met');
  assert.equal(matured.completedPrerequisiteId, id);
  assert.equal(matured.nextCheckAt, undefined);
  const future = timerAt(timed, completed - minute);
  assert.equal(future.state, 'unknown');
  assert.equal(future.completedPrerequisiteId, id);
  assert.equal(future.nextCheckAt, undefined);

  const reopened = timerAt({ ...timed, confirmedGates: [window.key], completedQuests: [] }, completed + 90 * minute);
  assert.equal(reopened.state, 'unmet');
  assert.equal(reopened.key, undefined);
  assert.equal(reopened.completedPrerequisiteId, undefined);
  const edited = { ...profile, confirmedGates: [window.key], questCompletedAt: { [id]: completed + minute } };
  assert.equal(timerAt(edited, completed + 32 * minute).state, 'unknown');
});

test('a fixed ten-hour wait has a single automatic boundary', () => {
  const quest = find('missing-informant');
  const id = quest.requirements[0].id;
  const completed = 1_000_000_000;
  const profile = { level: 79, completedQuests: [id], questCompletedAt: { [id]: completed } };
  const at = now => evaluate(quest, profile, journal.regular, now).reasons.find(r => r.completedPrerequisiteId === id);
  const unlocks = completed + 10 * 3600_000;
  assert.equal(at(unlocks - 1).nextCheckAt, unlocks);
  assert.equal(at(unlocks).state, 'met');
  assert.equal(at(unlocks + 100_000).nextCheckAt, undefined);
});

test('one trader record evaluates all loyalty thresholds and signed reputation gates consistently', () => {
  const traderId = 'trader-a';
  const base = find('shooting-cans');
  function questWith(id, type, compare, value) {
    return { ...base, id, gates: { ...base.gates, traders: [{ traderId, trader: 'Trader', type, compare, value }] } };
  }
  const quests = [
    questWith('ll2', 'level', '>=', 2), questWith('ll3', 'level', '>=', 3), questWith('ll4', 'level', '>=', 4),
    questWith('rep-low', 'reputation', '<=', -0.5), questWith('rep-positive', 'reputation', '>=', 0.1),
    questWith('rep-strict', 'reputation', '<', -0.5),
  ];
  const data = { source: { mode: 'regular' }, quests };
  function reasons(profile) {
    const index = questAvailability(data, profile);
    return quests.map(q => index.get(q.id).reasons.find(reason => reason.traderId === traderId));
  }
  const stale = ['trader:trader-a:level:>=:4', 'trader:trader-a:reputation:>=:0.1'];
  const unknown = reasons({ confirmedGates: stale });
  assert.ok(unknown.every(reason => reason.key === undefined));
  assert.deepEqual(unknown.map(reason => reason.state), ['unmet','unmet','unmet','unknown','unknown','unknown']);
  assert.deepEqual(unknown.map(reason => reason.traderMetric), ['level', 'level', 'level', 'reputation', 'reputation', 'reputation']);

  const entered = reasons({ confirmedGates: stale, traderLevels: { [traderId]: 3 }, traderStanding: { [traderId]: -0.5 } });
  assert.deepEqual(entered.map(reason => reason.state), ['met', 'met', 'unmet', 'met', 'unmet', 'unmet']);
  assert.ok(entered.every(reason => reason.key === undefined));
  const updated = reasons({ traderLevels: { [traderId]: 4 }, traderStanding: { [traderId]: 0.1 } });
  assert.deepEqual(updated.map(reason => reason.state), ['met', 'met', 'met', 'unmet', 'met', 'unmet']);
});
