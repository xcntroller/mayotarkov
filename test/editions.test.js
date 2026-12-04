import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { EDITIONS, eodEntitlement, isEdition, traderStanding, editionObjectiveWaiver } from '../src/editions.js';
import { questAvailability } from '../src/availability.js';
import { traderProgress } from '../src/quest-milestones.js';
import { MODES, snapshotFile } from '../src/modes.js';

const ragman = '5ac3b934156ae10c4430e83c';
const jaeger = '5c0647fdd443bc2504c2d371';
const fence = '579dc571d53a0658a154fbec';
const ref = '6617beeaa9cfa777ca915b7c';
const dark = 'edge-of-darkness';
const catalogs = {};
for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  catalogs[mode] = JSON.parse(gunzipSync(blob));
}

test('edition determines Fence and other trader standing across all character modes', () => {
  assert.deepEqual(EDITIONS.map(e => e.id), ['standard','left-behind','prepare-for-escape',dark,'unheard']);
  for (const [mode,data] of Object.entries(catalogs)) {
    for (const [edition, ordinary, karma] of [
      ['standard',0,0],['left-behind',0,0],['prepare-for-escape',0.2,0.2],[dark,0.2,0.2],['unheard',0.2,0.5],
    ]) {
      assert.equal(isEdition(edition),true);
      const ragmanDefault = traderStanding({edition},ragman,mode);
      assert.equal(ragmanDefault.value,ordinary);
      assert.match(ragmanDefault.source,/tarkovtracker\.org\/api\/tarkov\/editions/);
      const fenceDefault = traderStanding({edition},fence,mode);
      assert.deepEqual([fenceDefault.value,fenceDefault.baseline,fenceDefault.manual],[karma,karma,null]);
      assert.equal(traderStanding({edition,eodEntitlement:true},fence,mode).value,karma);
      assert.equal(traderStanding({edition,eodEntitlement:false},fence,mode).value,karma);
      assert.equal(traderStanding({edition,traderStanding:{[fence]:0.45}},fence,mode).value,0.45);
      assert.equal(traderStanding({edition},ref,mode).value,null);
      assert.equal(traderProgress(data,{edition}).get(jaeger).level,0);
    }
    assert.equal(traderStanding({},fence,mode).value,0);
    assert.equal(traderStanding({edition:'other'},ragman,mode).value,null);
  }
  assert.equal(isEdition('__proto__'),false);
});

test('zero, negative and positive manual current standing override rather than add to starting standing', () => {
  const data = catalogs.regular;
  const quest = data.quests.find(q => q.slug === 'compensation-for-damage-wager');
  const profile = { edition:'unheard' };
  const criterion = state => questAvailability(data,state).get(quest.id).reasons.find(r => r.traderMetric === 'reputation');
  for (const [value,state] of [[-1,'met'],[0,'unmet'],[2.2,'unmet']]) {
    const entered = { ...profile,traderStanding:{[fence]:value} };
    const standing = traderStanding(entered,fence,'regular');
    assert.deepEqual([standing.value,standing.manual,standing.baseline],[value,value,0.5]);
    assert.equal(criterion(entered).state,state);
    assert.match(criterion(entered).evidenceLabel,/Recorded/);
  }
  const reset = { ...profile,traderStanding:{} };
  assert.equal(criterion(reset).state,'unmet');
  assert.match(criterion(reset).evidenceLabel,/\b0\.50?\b/);
  assert.equal(traderStanding(reset,fence,'regular').value,0.5);
  const unknown = { ...profile,traderStanding:{ [ref]:-0.1 } };
  assert.equal(traderStanding(unknown,ref,'regular').value,-0.1);
});

test('retained EoD ownership differs from the current Unheard edition and old attestations survive', () => {
  const legacy = { confirmedGates:['edge-of-darkness-entitlement'] };
  for (const data of Object.values(catalogs)) {
    const eod = data.quests.find(q => q.slug === 'the-good-times-part-1');
    const old = data.quests.find(q => q.slug === 'old-patterns');
    function facts(profile) {
      const tasks = questAvailability(data,profile);
      return [tasks.get(eod.id).reasons.find(r => r.profileField === 'eodEntitlement').state,
        tasks.get(old.id).reasons.find(r => r.profileField === 'edition').state];
    }
    assert.deepEqual(facts({edition:dark}),['met','met']);
    assert.deepEqual(facts({edition:'standard'}),['unmet','met']);
    assert.deepEqual(facts({edition:'standard', eodEntitlement:true, ...legacy}),['unmet','met']);
    assert.deepEqual(facts({edition:'unheard',eodEntitlement:true}),['met','unmet']);
    assert.deepEqual(facts({edition:'unheard',eodEntitlement:false}),['unmet','unmet']);
    assert.deepEqual(facts({edition:'unheard'}),['unknown','unmet']);
    assert.deepEqual(facts(legacy),['met','unknown']);
    assert.deepEqual(facts({edition:'unheard',...legacy}),['met','unmet']);
    assert.deepEqual(facts({edition:'unheard',...legacy,eodEntitlement:false}),['unmet','unmet']);
    assert.deepEqual(facts({activeQuests:[eod.id]}),['met','unknown']);
  }
  assert.equal(eodEntitlement({edition:dark,eodEntitlement:false}),true);
});

test('only the documented Falling Skies step receives the higher-edition waiver', () => {
  const chapter = '68cbcdc4c964ab83cc0c928e';
  const step = '68f3e4d558b556716299f8de';
  for (const edition of ['prepare-for-escape',dark,'unheard']) {
    assert.match(editionObjectiveWaiver({edition},chapter,step).source,/Falling_Skies/);
  }
  assert.equal(editionObjectiveWaiver({edition:'standard'},chapter,step),null);
  assert.equal(editionObjectiveWaiver({edition:'left-behind'},chapter,step),null);
  assert.equal(editionObjectiveWaiver({edition:dark},chapter,'another-step'),null);
  assert.equal(editionObjectiveWaiver({edition:dark},'another-chapter',step),null);
});
