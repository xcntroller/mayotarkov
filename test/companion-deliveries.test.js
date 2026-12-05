import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeliveryJournal,describeDelivery } from '../src/companion-deliveries.js';
import {storyChoicePatch} from '../src/story-choices.js';
import {recordManualQuestTimes} from '../src/quest-log-progress.js';

const stream = 'f7d1b4be-d353-4363-b345-c46106eb76d2';
const batch = 'ae83bb18-1e43-49b0-872f-51a40010f6c0';
const profile = '1234567890abcdef12345678';
const quest = '111111111111111111111111', other = '222222222222222222222222';
const time=Date.now()-40000;
const event=(questId,status)=>({questId,status,time,timeSource:'message'});
const inbox=(...events)=>({kind:'mayotarkov.quest-inbox',schemaVersion:1,profile,mode:'regular',seasonId:null,events});
function setup(statePatch) {
  const state={companionStreamId:stream,companionReview:[],questLogReceipts:{},activeQuests:[],completedQuests:[],failedQuests:[],questCompletedAt:{},...statePatch};
  const ctx={characterKey:'regular-personal',state,mode:'regular',data:{source:{mode:'regular'},quests:[quest,other].map(id=>({id,name:id,objectives:[]}))}};
  let hook=()=>{}, w=0;
  const commit=async(key,make)=>{hook();assert.equal(key,ctx.characterKey);const p=make(state);if(p && Object.keys(p.patch).length){w++;Object.assign(state,p.patch);}return p;};
  const receiver=createDeliveryJournal({current:()=>ctx,commit});
  const scope={ctx,streamId:stream,batchId:batch,eftProfile:profile,isCurrent:()=>true};
  return {state,ctx,receiver,scope,writes:()=>w,onWrite:f=>{hook=f;}};
}
test('approved forward transition applies once even when task was manually active and an ack was lost',async()=>{
  const c=setup({activeQuests:[quest],manualQuestTimes:{[quest]:time-5000}});
  const payload=inbox(event(quest,'completed'));
  assert.equal((await c.receiver.receive(payload,c.scope)).acked,true);
  assert.deepEqual(c.state.completedQuests,[quest]);assert.equal(c.state.questInboxProfile,profile);
  await c.receiver.receive(payload,c.scope);assert.equal(c.writes(),1);
});
test('mixed batch keeps manual conflict on disk before ACK and lets the user retain their choice through redelivery',async()=>{
  const c=setup({failedQuests:[other]});
  const payload=inbox(event(quest,'active'),event(other,'completed'));
  assert.equal((await c.receiver.receive(payload,c.scope)).acked,true);
  assert.deepEqual(c.state.activeQuests,[quest]);assert.deepEqual(c.state.failedQuests,[other]);
  const review=describeDelivery(c.ctx,c.state,c.state.companionReview[0]);
  assert.equal(review.conflicts[0].questId,other);
  await c.receiver.resolve(c.ctx,review,true);
  assert.equal(c.state.companionReview[0].settled,true);
  await c.receiver.receive(payload,c.scope);assert.equal(c.state.companionReview[0].settled,true);
  await c.receiver.acknowledged(batch,c.scope);assert.deepEqual(c.state.companionReview,[]);
});
test('a newer manual change holds an old approved receipt; stale conflict choices are rechecked',async()=>{
  const c=setup({activeQuests:[quest]});
  recordManualQuestTimes({activeQuests:[]},c.state,{activeQuests:[quest]},time+1000);
  const payload=inbox(event(quest,'completed'));
  await c.receiver.receive(payload,c.scope);await c.receiver.acknowledged(batch,c.scope);
  const review=describeDelivery(c.ctx,c.state,c.state.companionReview[0]);
  c.state.activeQuests=[];c.state.failedQuests=[quest];
  await c.receiver.resolve(c.ctx,review,false);assert.deepEqual(c.state.failedQuests,[quest]);
  const updated=describeDelivery(c.ctx,c.state,c.state.companionReview[0]);
  await c.receiver.resolve(c.ctx,updated,false);assert.deepEqual(c.state.companionReview,[]);
  assert.deepEqual(c.state.completedQuests,[quest]);
});
test('expired season, mismatched EFT, storage failure, and scope swap inside the write lock do not acknowledge',async()=>{
  const c=setup();const payload=inbox(event(quest,'active'));
  assert.equal((await c.receiver.receive(payload,{...c.scope,eftProfile:'ab'.repeat(12)})).acked,false);
  c.state.questInboxProfile='ff'.repeat(12);
  await assert.rejects(c.receiver.receive(payload,c.scope));delete c.state.questInboxProfile;
  c.ctx.readOnly=true;assert.equal((await c.receiver.receive(payload,c.scope)).acked,false);c.ctx.readOnly=false;
  c.onWrite(()=>{throw Error('QuotaExceeded');});await assert.rejects(c.receiver.receive(payload,c.scope),/QuotaExceeded/);
  c.onWrite(()=>{c.state.companionStreamId='';});assert.equal((await c.receiver.receive(payload,c.scope)).acked,false);assert.equal(c.writes(),0);
});

test('a delayed completion preserves a manually corrected partial count or checklist',async()=>{
  const row=event(quest,'completed');
  for (const [field,before,after] of [['objectiveCounts',{counter:2},{counter:1}],['completedObjectives',['side'],[]]]) {
    const c=setup({activeQuests:[quest],[field]:{[quest]:after}});
    recordManualQuestTimes({...c.state,[field]:{[quest]:before}},c.state,{[field]:c.state[field]},time+1000);
    await c.receiver.receive(inbox(row),c.scope);
    assert.deepEqual(c.state.completedQuests,[]);assert.deepEqual(c.state[field][quest],after);
    assert.match(describeDelivery(c.ctx,c.state,c.state.companionReview[0]).conflicts[0].reason,/manual edit/);
  }
});

test('an older choice hand-in cannot silently fail its more recently edited sibling',async()=>{
  const c=setup({activeQuests:[other],manualQuestTimes:{[other]:time+5000}});
  for (const q of c.ctx.data.quests) q.gates={excludes:[{id:q.id===quest ? other : quest,statuses:['complete']}]};
  await c.receiver.receive(inbox(event(quest,'completed')),c.scope);
  const review=describeDelivery(c.ctx,c.state,c.state.companionReview[0]);
  assert.match(review.conflicts[0].reason,/which you updated more recently/);assert.deepEqual(c.state.completedQuests,[]);
  c.state.manualQuestTimes[other]++;
  await c.receiver.resolve(c.ctx,review,false);assert.deepEqual(c.state.completedQuests,[]);
  await c.receiver.resolve(c.ctx,describeDelivery(c.ctx,c.state,c.state.companionReview[0]),false);
  assert.deepEqual(c.state.completedQuests,[quest]);
});

test('changing an actual story choice records the time on its owning chapter',()=>{
  const chapter='6903d779fdfc4078740a4bd0', group='arrs-retrieval';
  const before={completedObjectives:{},objectiveCounts:{},storyChoices:{}};
  const patch=storyChoicePatch(before,chapter,group,'take-first');
  assert.equal(patch.storyChoices[group],'take-first');
  const after={...before,...patch};recordManualQuestTimes(before,after,patch,time);
  assert.equal(after.manualQuestTimes[chapter],time);assert.equal(after.manualQuestTimes[group],undefined);
});

test('honors an explicitly cleared hand-in date while filling an untouched missing time',async()=>{
  const c=setup({completedQuests:[quest,other],completedObjectives:{[quest]:['manual step']},questCompletedAt:{},
    questLogReceipts:{[quest]:{time:time-2000,status:'active',owned:false}}});
  recordManualQuestTimes({...c.state,questCompletedAt:{[quest]:time-100}},c.state,{questCompletedAt:{}},time+1000);
  await c.receiver.receive(inbox(event(quest,'completed'),event(other,'completed')),c.scope);
  assert.equal(c.state.questCompletedAt[quest],undefined);assert.equal(c.state.questCompletedAt[other],time);
  const review=describeDelivery(c.ctx,c.state,c.state.companionReview[0]);
  assert.match(review.conflicts[0].reason,/cleared the hand-in time/);
  await c.receiver.resolve(c.ctx,review,false);assert.equal(c.state.questCompletedAt[quest],time);
  assert.deepEqual(c.state.completedObjectives[quest],['manual step']);
});
