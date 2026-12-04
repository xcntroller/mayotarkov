import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import story from '../src/story-chapters.json' with { type:'json' };
import { MODES, snapshotFile } from '../src/modes.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { questAvailability } from '../src/availability.js';
import { traderProgress, traderUnlockQuest, traderUnlockRewards } from '../src/quest-milestones.js';

const catalogs = {};
for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  catalogs[mode] = withTaskCatalog(JSON.parse(gunzipSync(blob)), story);
}
const jaeger = '5c0647fdd443bc2504c2d371';
const fence = '579dc571d53a0658a154fbec';
const ref = '6617beeaa9cfa777ca915b7c';
const peacekeeper = '5935c25fb3acc3127c3d8cd9';
const lightkeeper = '638f541a29ffd1183d187f57';
const introduction = '5d2495a886f77425cd51e403';
const terminal = '625d700cc48e6c62a440fab5';
const easyMoney = { regular:'66058cb22cee99303f1ba067', pve:'6834145ebc1f443d7603c8a7' };
const tour = story.chapters.find(q => q.slug === 'tour').id;
const steps = list => ({ completedObjectives:{ [tour]:list } });
const bySlug = (data, slug) => data.quests.find(q => q.slug === slug);

test('fresh rosters contain ten persistent traders; only the three campaign starters are open', () => {
  for (const data of Object.values(catalogs)) {
    const rows = [...traderProgress(data).values()];
    assert.equal(rows.length,10);
    assert.deepEqual(rows.filter(r => r.accessible).map(r => r.name).sort(), ['Fence','Ragman','Therapist']);
    assert.ok(rows.every(r => r.manualLevel === null && r.level === r.automaticLevel && r.evidenceLabel));
    assert.ok(rows.every(r => r.level === (r.accessible ? 1 : 0)));
    const state = { traderLevels:{ [jaeger]:0, [fence]:0 }, completedQuests:[introduction] };
    const manual = traderProgress(data,state);
    assert.equal(manual.get(jaeger).automaticLevel,1);
    assert.equal(manual.get(jaeger).automaticQuestId,introduction);
    assert.equal(manual.get(jaeger).accessible,false);
    assert.equal(manual.get(fence).level,0);
    assert.equal(manual.get(fence).accessible,true);
    const availability = questAvailability(data,state,Date.now(),manual);
    assert.ok(!availability.get(bySlug(data,'collector').id).reasons.some(r => r.traderId === fence && r.traderMetric === 'level'));
    assert.equal(availability.get(bySlug(data,'acquaintance').id).reasons.find(r => r.traderId === jaeger).state,'unmet');
  }
});

test('Jaeger opens on the Introduction finish reward, higher ranks remain separate, and corrections are reversible', () => {
  for (const data of Object.values(catalogs)) {
    const interest = bySlug(data,'acquaintance');
    const higher = data.quests.find(q => q.name === 'The Survivalist Path - Thrifty');
    const row = state => traderProgress(data,state).get(jaeger);
    for (const field of ['trackedQuests','activeQuests','failedQuests']) assert.equal(row({ [field]:[introduction] }).level,0);
    const completed = { level:43, completedQuests:[introduction] };
    assert.deepEqual([row(completed).level,row(completed).questId], [1,introduction]);
    const noRank = questAvailability(data,completed);
    assert.equal(noRank.get(interest.id).status,'available');
    assert.equal(noRank.get(higher.id).reasons.find(r => r.traderId === jaeger).state,'unmet');
    const manual = { ...completed, traderLevels:{ [jaeger]:2 } };
    assert.equal(row(manual).level,2);
    assert.equal(questAvailability(data,manual).get(higher.id).reasons.find(r => r.traderId === jaeger).state,'met');
    assert.equal(row({ ...manual, traderLevels:{} }).level,1);
    assert.equal(row({ ...completed, completedQuests:[] }).level,0);
    for (const field of ['activeQuests','completedQuests']) assert.equal(row({ [field]:[interest.id] }).level,1);
    assert.equal(row({ failedQuests:[interest.id] }).level,0);
    assert.equal(questAvailability(data,{ failedQuests:[interest.id] }).get(interest.id).status,'failed');
  }
});

test('a direct Boreas offer can become available while Jaeger’s other offers remain locked', () => {
  for (const data of Object.values(catalogs)) {
    const wedge = bySlug(data,'a-wedge-between-us');
    const normal = bySlug(data,'acquaintance');
    const handover = { confirmedGates:['boreas-c1-drives'] };
    assert.equal(questAvailability(data).get(wedge.id).status,'blocked');
    assert.equal(questAvailability(data,handover).get(wedge.id).status,'available');
    for (const state of [handover,{ activeQuests:[wedge.id] },{ completedQuests:[wedge.id] }]) {
      assert.equal(traderProgress(data,state).get(jaeger).level,0);
      assert.equal(questAvailability(data,state).get(normal.id).reasons.find(r => r.traderId === jaeger).state,'unmet');
    }
  }
});

test('the Woods Tour unlock requires both combat and exploration, and appears only for documented campaigns', () => {
  const kills = '68c42742aba9a345346af424';
  const extraction = '69bd84d0e08ef0a8d3a85950';
  const visits = '69bd84e421fa07eadaa652b5';
  for (const data of Object.values(catalogs)) {
    const row = ids => traderProgress(data,steps(ids)).get(peacekeeper);
    assert.equal(row([kills]).level,0);
    assert.equal(row([extraction]).level,0);
    assert.equal(row([visits]).level,0);
    assert.equal(row([kills,extraction]).level,1);
    assert.equal(row([kills,visits]).level,1);
    assert.equal(row([kills,visits]).questId,tour);
  }
  assert.equal(traderProgress({ ...catalogs.seasonal, storySeasonVerified:false },steps([kills,extraction])).get(peacekeeper).level,0);
});

test('Ref requires the selected mode’s published reward; the Lightkeeper terminal grants access independently', () => {
  for (const [mode,data] of Object.entries(catalogs)) {
    const all = { completedQuests:[easyMoney.regular,easyMoney.pve,terminal] };
    const earned = traderProgress(data,all);
    assert.equal(earned.get(ref).level,mode === 'seasonal' ? 0 : 1);
    assert.equal(earned.get(ref).questId,easyMoney[mode]);
    assert.equal(traderUnlockQuest('Ref',data),easyMoney[mode] ?? null);
    assert.equal(earned.get(lightkeeper).level,1);
    assert.equal(earned.get(lightkeeper).questId,terminal);
    assert.match(earned.get(lightkeeper).source,/steamcommunity/);
    const started = traderProgress(data,{activeQuests:[terminal]});
    assert.equal(started.get(lightkeeper).level,0);
    const ordinary = data.quests.find(q => q.trader === 'Lightkeeper');
    const before = questAvailability(data,{activeQuests:[terminal]}).get(ordinary.id);
    assert.equal(before.reasons.find(r => r.traderId === lightkeeper).state,'unmet');
    const after = questAvailability(data,all).get(ordinary.id);
    assert.ok(!after.reasons.some(r => r.traderId === lightkeeper && r.state === 'unmet'));
    const mechanic = '5a7c2eca46aef81a7ca2145d';
    const terminalOffer = questAvailability(data,{traderLevels:{ [mechanic]:1 }}).get(terminal);
    assert.ok(!terminalOffer.reasons.some(r => r.traderId === mechanic && r.state === 'unmet'));
  }
});

test('only published permanent grant stages and prior accepted work establish access, including future trader IDs', () => {
  const quest = (id, grants, more = {}) => ({ id, name:id, trader:'Fence', level:1, faction:'Any', gates:{minimumLevel:1}, traderUnlockRewards:grants, ...more });
  const first = quest('start',[{traderId:'A',stage:'start'}], {kind:'story', autoStart:true});
  const second = quest('finish',[{traderId:'B',stage:'finish'}], {traderId:'B',trader:'B'});
  const third = quest('failed',[{traderId:'C',stage:'failure'}]);
  const wrong = quest('standing',[{traderId:'D',stage:'standing'}]);
  const replaced = quest(introduction,[]);
  const data = { source:{mode:'regular'}, quests:[first,second,third,wrong,replaced] };
  assert.deepEqual(traderUnlockRewards(replaced,data),[]);
  assert.equal(traderUnlockQuest(jaeger,data),null);
  const levels = state => ['A','B','C','D'].map(id => traderProgress(data,state).get(id)?.level);
  assert.deepEqual(levels({}),[0,0,0,undefined]);
  assert.deepEqual(levels({activeQuests:['start','finish','failed']}),[1,0,0,undefined]);
  assert.deepEqual(levels({completedQuests:['start','finish','failed']}),[1,1,0,undefined]);
  assert.deepEqual(levels({failedQuests:['start','finish','failed']}),[0,0,1,undefined]);
  const launch = questAvailability(data);
  assert.equal(launch.get('finish').status,'available', 'A self-unlock offer does not require the shop it unlocks');
});

test('Customs and Factory unlocks each require their own raid stage and the handover, or an actual later trader contact', () => {
  const cases = [
    { trader:'5a7c2eca46aef81a7ca2145d', extract:'69bd7ff06c31a244742b1775', visits:'69bd80ade532cba53e0ae707',
      handIn:'6895c4a6b9a96237b73e15a1', pickup:'68cd000e66cfbf075021bbb4', contact:'68c41dde2ddd4581cfc7531c' },
    { trader:'54cb50c76803fa8b248b4571', extract:'69bd8255791d79ab057be056', visits:'69bd8290da9b3f505b1baac9',
      handIn:'6895daa6f935f3dbe1de0a9d', pickup:'68cd03317ad9451d1d306448', contact:'6896020e3af3adc94b263d60' },
  ];
  for (const data of Object.values(catalogs)) {
    for (const c of cases) {
      const row = ids => traderProgress(data,steps(ids)).get(c.trader);
      for (const partial of [[c.handIn],[c.extract],[c.visits],[c.extract,c.pickup]]) assert.equal(row(partial).level,0);
      assert.equal(row([c.handIn]).objectiveId,c.extract);
      assert.equal(row([c.visits]).objectiveId,c.handIn);
      assert.equal(row([c.extract,c.handIn]).level,1);
      assert.equal(row([c.visits,c.handIn]).level,1);
      assert.equal(row([c.contact]).level,1);
      assert.equal(row([c.contact]).objectiveId,c.contact);
    }
    const skier = '58330581ace78e27b8b10cee';
    const skierLevel = ids => traderProgress(data,steps(ids)).get(skier).level;
    assert.equal(skierLevel(['68c15e129c0090b717977bd4','69bd6bcb78ea678bd3d84907']),0);
    assert.equal(skierLevel(['68cc123af7f4373ce2365213']),1, 'The return report is the post-recon unlock conversation');
    assert.equal(skierLevel(['68c2c0907a45d1fc06b150a2']),1);
    const [customs,factory] = cases;
    assert.equal(traderProgress(data,steps([customs.extract,factory.handIn])).get(factory.trader).level,0);
  }
});
