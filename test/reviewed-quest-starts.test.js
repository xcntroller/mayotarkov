import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, snapshotFile } from '../src/modes.js';
import { questAvailability } from '../src/availability.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import story from '../src/story-chapters.json' with { type:'json' };

for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  const data = withTaskCatalog(JSON.parse(gunzipSync(blob)), story);
  const quests = new Map(data.quests.map(q => [q.slug,q]));
  const q = slug => quests.get(slug);
  const base = {level:43, traderLevels:Object.fromEntries(Object.keys(data.traderLoyalty).map(id => [id,4]))};
  const states = (patch = {}) => questAvailability(data,{...base,...patch});
  const prapor = ['regulated-materials','getting-some-air'].map(s => q(s).id);
  const mechanic = q('calibration').id;
  const jaeger = q('stray-dogs').id;

  test(mode + ' Health Care Privacy 1 needs three distinct completed Therapist LL1 quests', () => {
    const target = q('health-care-privacy-part-1').id;
    const eligible = ['operation-aquarius','pharmacist','first-in-line'].map(slug => q(slug).id);
    const two = {completedQuests:[eligible[0],eligible[0],eligible[1],prapor[0]], activeQuests:[eligible[2]]};
    const blocked = states(two).get(target);
    assert.equal(blocked.status,'blocked');
    const counter = blocked.reasons.find(reason => reason.qualifyingQuestIds);
    assert.match(counter.label,/Therapist LL1/);
    assert.equal(counter.requiredCount,3);
    assert.equal(counter.completedCount,2);
    assert.ok(eligible.every(id => counter.qualifyingQuestIds.includes(id)));
    assert.ok(!counter.qualifyingQuestIds.includes(target));
    assert.equal(states({failedQuests:eligible}).get(target).status,'blocked');
    assert.equal(states({completedQuests:eligible}).get(target).status,'available');
  });

  test(mode + ' LL4 hand-ins unlock the right tasks without obsolete character levels or credit from another trader', () => {
    const listed = ['shooter-born-in-heaven','goals-and-means','best-job-in-the-world','intimidator',
      'unique-experience','escort','the-huntsman-path-relentless'];
    const none = states();
    const wrong = states({trackedQuests:[mechanic,...prapor],activeQuests:[mechanic,prapor[1]],failedQuests:[prapor[0]]});
    for (const slug of listed) {
      const row = q(slug);
      const unmet = none.get(row.id);
      assert.equal(unmet.status, 'blocked',slug);
      assert.ok(!unmet.reasons.some(r => r.state === 'unknown'),slug);
      assert.equal(wrong.get(row.id).status, 'blocked',slug);
      assert.ok(!unmet.reasons.find(r => r.qualifyingQuestIds)?.qualifyingQuestIds.includes(row.id));
    }
    const first = states({completedQuests:[prapor[0]]});
    for (const slug of ['unique-experience','intimidator','best-job-in-the-world']) assert.equal(first.get(q(slug).id).status,'available',slug);
    for (const slug of ['shooter-born-in-heaven','goals-and-means','escort']) assert.equal(first.get(q(slug).id).status,'blocked',slug);
    const all = states({completedQuests:[mechanic,...prapor,jaeger]});
    for (const slug of listed) assert.equal(all.get(q(slug).id).status,'available',slug);
    for (const slug of ['escort','unique-experience','the-huntsman-path-relentless']) {
      assert.equal(q(slug).level,null);
      assert.equal(q(slug).gates.minimumLevel,0);
      assert.ok(!all.get(q(slug).id).reasons.some(r => /PMC level/.test(r.label)));
    }
    const noRank = states({level:1, traderLevels:{'5a7c2eca46aef81a7ca2145d':3},completedQuests:[mechanic]});
    assert.equal(noRank.get(q('shooter-born-in-heaven').id).status,'blocked');
    const two = none.get(q('escort').id).reasons.find(r => r.requiredCount === 2);
    const manual = states({confirmedGates:[two.key]});
    assert.equal(manual.get(q('escort').id).status,'available');
    assert.equal(manual.get(q('intimidator').id).status,'available');
    assert.equal(manual.get(q('goals-and-means').id).status,'blocked');
    const escort = q('escort');
    const rule = escort.gates.other.find(r => r.knownCreditIds);
    const oldKey = [escort.id,rule.type,rule.id,rule.variableId,rule.compare,rule.value].join(':');
    const former = states({confirmedGates:[oldKey]});
    assert.equal(former.get(escort.id).status, 'available');
    assert.equal(former.get(q('intimidator').id).status, 'blocked');
  });

  test(mode + ' BTR starts require the actual hand-in on either branch and distinguish it from failure', () => {
    const swift = q('swift-retribution').id;
    const inevitable = q('inevitable-response').id;
    const targets = ['building-foundations','the-higher-they-fly'].map(q).filter(Boolean);
    assert.equal(targets.length, mode === 'seasonal' ? 1 : 2);
    const none = states({failedQuests:[swift],activeQuests:[inevitable,q('building-foundations').id]});
    for (const target of targets) {
      assert.deepEqual(target.gates.anyOfTasks.map(r => r.id),[swift,inevitable]);
      assert.equal(none.get(target.id).reasons.find(r => r.qualifyingQuestIds).state,'unmet');
    }
    for (const winner of [swift,inevitable]) {
      const actual = states({completedQuests:[winner]});
      for (const target of targets) assert.equal(actual.get(target.id).status,'available',target.name);
    }
    const hot = q('hot-wheels').id;
    assert.equal(states({completedQuests:[q('a-helping-hand').id]}).get(hot).status,'blocked');
    assert.equal(states({completedQuests:[q('shipping-delay-part-1').id]}).get(hot).status,'available');
  });

  test(mode + ' Ref’s offer uses only the Easy Money Part 2 variant of this character', () => {
    const id = q('provide-viewership').id;
    assert.equal(q('provide-viewership').level,null);
    if (mode === 'seasonal') {
      assert.equal(states({completedQuests:['66058cb5ae4719735349b9e8','6834158f2f0e2a7eb90b62c8']}).get(id).status,'needs-confirmation');
      assert.ok(states().get(id).reasons.some(r => /seasonal catalogue/.test(r.label)));
      return;
    }
    const active = mode === 'pve' ? '6834158f2f0e2a7eb90b62c8' : '66058cb5ae4719735349b9e8';
    const other = mode === 'pve' ? '66058cb5ae4719735349b9e8' : '6834158f2f0e2a7eb90b62c8';
    assert.equal(states({activeQuests:[other],trackedQuests:[active]}).get(id).status, 'blocked');
    assert.equal(states({level:1, activeQuests:[active]}).get(id).status, 'available');
    assert.equal(states({completedQuests:[active]}).get(id).status, 'available');
  });
}
