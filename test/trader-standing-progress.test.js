import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrateTraderMeasurements, questStandingTotals, traderProgress, initializeTraderCalibrations } from '../src/quest-milestones.js';
import { FENCE_ID, traderStanding } from '../src/editions.js';
import { questAvailability } from '../src/availability.js';
import { questStatusPatch } from '../src/quests.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { hideoutProgress } from '../src/hideout-progress.js';
import { planQuestLogImport } from '../src/quest-log-progress.js';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, snapshotFile } from '../src/modes.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import chapters from '../src/story-chapters.json' with {type:'json'};

const therapist = '54cb57776803fa99248b456e';
const jaeger = '5c0647fdd443bc2504c2d371';
const btr = '656f0f98d80a697f855d34b1';
const ref = '6617beeaa9cfa777ca915b7c';
const tier = (level, requiredPlayerLevel, requiredReputation) => ({level,requiredPlayerLevel,requiredReputation,requiredCommerce:0});
const reward = (traderId,value,stage = 'finish') => ({traderId,value,stage});
const task = (id,rewards,extra = {}) => ({id,kind:'side',name:id,trader:'Therapist',traderId:therapist,
  gates:{minimumLevel:1},objectives:[],traderStandingRewards:rewards,...extra});
const first = task('first',[reward(therapist,0.3),reward(FENCE_ID,-0.15)]);
const second = task('second',[reward(therapist,0.3),reward(btr,-0.3)]);
const third = task('third',[reward(therapist,0.8)]);
const gate = task('gate',[],{gates:{traders:[{trader:'Therapist',traderId:therapist,type:'level',compare:'>=',value:2}]}});
const phase = task('phase',[reward(therapist,0.02,'start'),reward(therapist,0.1,'finish'),reward(therapist,-0.1,'failure')]);
const data = {source:{mode:'regular'},quests:[first,second,third,phase,gate],
  traderLoyalty:{[therapist]:{levels:[tier(1,1,0),tier(2,5,0.6),tier(3,18,1.4)]},[FENCE_ID]:{levels:[tier(1,1,0),tier(2,1,6)]}},
  traderLevelFloors:{[therapist]:{1:1,2:5,3:18},[FENCE_ID]:{1:1,2:1},[jaeger]:{1:1}}};
const blank = {edition:'standard',level:18,activeQuests:[],completedQuests:[],failedQuests:[]};
const change = (profile,quest,status) => ({...profile,...questStatusPatch(profile,quest,status)});
const current = (profile,id=therapist,ds=data) => traderProgress(ds,profile).get(id);
const read = profile => current(profile).standing.value;

test('manual and log-synced completions use the same signed rewards; replay and reopening preserve the journal', () => {
  const active = change(blank,first,'active');
  assert.equal(read(active),0);
  const a = change(active,first,'completed');
  assert.equal(read(a),0.3);
  assert.equal(current(a,FENCE_ID).standing.value,-0.15);
  const event = {questId:'second',status:'completed',time:100,mode:'regular',profile:'a',timeSource:'message'};
  const scope = {mode:'regular',profile:'a',now:200};
  const applied = planQuestLogImport(data,a,[event],scope);
  const b = {...a,...applied.patch};
  assert.equal(applied.counts.apply,1);
  assert.equal(read(b),0.6);
  assert.equal(current(b).level,2);
  assert.equal(questAvailability(data,b).get('gate').reasons.find(r => r.traderMetric === 'level').state,'met');
  assert.equal(questStandingTotals(data,b).get(btr),-0.3);
  assert.deepEqual(planQuestLogImport(data,b,[event],scope).patch,{});
  const reopened = change(b,first,'active');
  assert.equal(read(reopened),0.3);
  assert.equal(current(reopened).level,1);
  assert.equal(current(reopened,FENCE_ID).standing.value,0);
  assert.equal(current({...b,level:4}).level,1);
  assert.equal(read({...b,completedQuests:['first','second','first']}),0.6);
});

test('recorded outcomes count the published stage once, including third-party recipients and former events', () => {
  assert.equal(read(change(blank,phase,'active')),0.02);
  assert.equal(read(change(blank,phase,'completed')),0.12);
  assert.equal(read(change(blank,phase,'failed')),-0.1);
  assert.equal(read({...blank,trackedQuests:[phase.id]}),0);
  const archive = task('old-run',[reward(therapist,0.2)],{kind:'event',eventId:'former'});
  assert.equal(questStandingTotals({...data,quests:[archive]},change(blank,archive,'completed')).get(therapist),0.2);
  assert.equal(traderStanding({edition:'unheard'},FENCE_ID,'regular',-0.15).value,0.35);
  const unknown = traderStanding({},btr,'regular',-0.3);
  assert.equal(unknown.value,null);
  assert.equal(unknown.questDelta,-0.3);
});

test('legacy measured standing is calibrated against already-recorded quests, then follows gains, losses and reset', () => {
  const old = {...blank,completedQuests:['first'],traderStanding:{[therapist]:0.4,[FENCE_ID]:0,[btr]:-0.2}};
  const upgraded = initializeTraderCalibrations(data,old);
  assert.deepEqual(upgraded.traderStandingAtQuestDelta,{[therapist]:0.3,[FENCE_ID]:-0.15,[btr]:0});
  assert.equal(read(upgraded),0.4);
  const later = change(upgraded,second,'completed');
  assert.equal(read(later),0.7);
  assert.equal(current(later).level,2);
  assert.equal(traderStanding(later,btr,'regular',questStandingTotals(data,later).get(btr)).value,-0.5);
  const undoFirst = change(later,first,'active');
  assert.equal(read(undoFirst),0.4);
  assert.equal(current(undoFirst,FENCE_ID).standing.value,0.15);
  assert.equal(read({...later,edition:'unheard'}),0.7,'A measured absolute standing survives an edition correction');
  assert.equal(read({...later,traderStanding:{},traderStandingAtQuestDelta:{},edition:'unheard'}),0.8);
});

test('retiring a side quest preserves earned standing, calibrated readings and prior trader contact', () => {
  const former = task('retired',[reward(jaeger,0.03)],{trader:'Jaeger',traderId:jaeger});
  const before = {...data,quests:[...data.quests, former]};
  const after = {...data,retiredQuestHistory:{[former.id]:former}};
  const profile = {...blank,completedQuests:[former.id]};
  const measured = initializeTraderCalibrations(before,{...profile,traderStanding:{[jaeger]:0.23}});
  assert.equal(current(profile,jaeger,after).standing.value,current(profile,jaeger,before).standing.value);
  assert.equal(current(measured,jaeger,after).standing.value,0.23);
  const accepted = current({...blank,activeQuests:[former.id]},jaeger,after);
  assert.equal(accepted.accessible,true);
  assert.equal(accepted.automaticQuestId,undefined);
  assert.equal(accepted.standing.value,0);
  assert.equal(current({...blank,failedQuests:[former.id]},jaeger,after).accessible,false);
  assert.equal(current(blank,jaeger,after).accessible,false);
});

test('recorded loyalty stays as entered on migration, and can rise only when a new higher tier is earned', () => {
  const all = {...blank,completedQuests:['first','second'],traderLevels:{[therapist]:1}};
  const oldLower = initializeTraderCalibrations(data,all);
  assert.equal(current(oldLower).level,1);
  assert.equal(current(oldLower).automaticLevel,2);
  assert.equal(current(change(oldLower,third,'completed')).level,3);
  assert.equal(current({...oldLower,traderLevels:{}}).level,2);
  const oldHigher = initializeTraderCalibrations(data,{...blank,traderLevels:{[therapist]:2}});
  assert.equal(current(oldHigher).level,2);
  assert.equal(current(oldHigher).automaticLevel,1);
  assert.equal(current({...oldHigher,completedQuests:['first','second','third']}).level,3);
  const locked = {...blank,traderLevels:{[therapist]:0},completedQuests:['first','second','third']};
  assert.equal(current(locked).level,0);
});

test('a new reading anchors both standing and rank to the merged journal, including progress recorded in another tab', () => {
  const merged = {...blank,completedQuests:[first.id],traderStanding:{[therapist]:0.65},traderLevels:{[therapist]:1}};
  let state = calibrateTraderMeasurements(data,merged,{standingIds:[therapist],rankIds:[therapist]});
  assert.equal(read(state),0.65);
  assert.equal(state.traderStandingAtQuestDelta[therapist],0.3);
  assert.equal(state.traderLoyaltyAtCalibration[therapist],2);
  assert.equal(current(state).level,1);
  state = change(state,third,'completed');
  assert.equal(read(state),1.45);
  assert.equal(current(state).level,3);
  const cleared = calibrateTraderMeasurements(data,{...state,traderStanding:{},traderLevels:{}},{standingIds:[therapist],rankIds:[therapist]});
  assert.deepEqual(cleared.traderStandingAtQuestDelta,{});
  assert.deepEqual(cleared.traderLoyaltyAtCalibration,{});
});

test('promotion cannot supply missing trader access or ignore incomplete and nonzero prerequisites', () => {
  const levels = [tier(1,1,0),tier(2,1,0.1)];
  const ds = {...data,traderLoyalty:{[jaeger]:{levels}}};
  assert.equal(current({...blank,traderStanding:{[jaeger]:0.9}},jaeger,ds).level,0);
  for (const changed of [{requiredReputation:null},{requiredPlayerLevel:null},{requiredCommerce:null},{requiredCommerce:10},{level:3}]) {
    const ds = {...data,traderLoyalty:{[therapist]:{levels:[levels[0],{...levels[1],...changed}]}}};
    assert.equal(current({...blank,traderStanding:{[therapist]:0.9}},therapist,ds).level,1);
  }
  assert.equal(current({...blank,traderStanding:{[FENCE_ID]:6}},FENCE_ID).level,2);
});

for (const mode of Object.keys(MODES)) {
  test(mode + ' snapshot carries real signed recipient rewards and permanent loyalty requirements',async () => {
    const snapshot = JSON.parse(gunzipSync(await readFile(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
    const ds = withTaskCatalog(withHideoutCatalog(snapshot),chapters);
    const two = ds.quests.find(q => q.slug === 'choose-your-friends-wisely');
    const gain = ds.quests.find(q => q.traderStandingRewards?.some(r => r.traderId === therapist && r.value > 0));
    assert.ok(gain);
    const proven = gain.traderStandingRewards.filter(r => r.traderId === therapist && ['start','finish'].includes(r.stage)).reduce((acc,r) => acc + r.value,0);
    assert.equal(current({...blank,completedQuests:[gain.id]},therapist,ds).standing.value,proven);
    if (mode === 'seasonal') {
      assert.equal(two,undefined);
      assert.equal(questStandingTotals(ds,{completedQuests:['67460662d0fbbc74ca0f7229']}).has(btr),false);
    } else assert.equal(questStandingTotals(ds,{completedQuests:[two.id]}).get(btr),-0.3);
    const requirements = ds.traderLoyalty[therapist].levels.find(t => t.level === 2);
    assert.deepEqual([requirements.requiredPlayerLevel,requirements.requiredReputation,requirements.requiredCommerce],[5,0.6,0]);
    const measured = current({...blank,level:5,traderStanding:{[therapist]:0.6}},therapist,ds);
    assert.equal(measured.level,2);
    const rack = ds.hideoutStations.find(station => station.slug === 'gear-rack');
    const ragman = '5ac3b934156ae10c4430e83c';
    const outfit = ds.quests.find(q => q.traderStandingRewards?.some(r => r.traderId === ragman && r.stage === 'finish' && r.value > 0));
    const rep = outfit.traderStandingRewards.find(r => r.traderId === ragman && r.stage === 'finish').value;
    const profile = initializeTraderCalibrations(ds,{...blank,level:12,traderStanding:{[ragman]:0.5 - rep}});
    const rackGate = player => hideoutProgress(ds,player).get(rack.id).next.requirements.find(r => r.targetId === ragman).state;
    assert.equal(rackGate(profile),'unmet');
    assert.equal(rackGate(change(profile,outfit,'completed')),'met');
    if (mode !== 'seasonal') {
      const decisions = ds.quests.find(q => q.slug.startsWith('decisions-decisions'));
      const totals = questStandingTotals(ds,{completedQuests:[decisions.id]});
      assert.deepEqual([totals.get(ref),totals.get(FENCE_ID)],[0.15,-0.15]);
    }
  });
}
