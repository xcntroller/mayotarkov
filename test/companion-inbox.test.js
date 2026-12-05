import test from 'node:test';
import assert from 'node:assert/strict';
import { companionQuestIndex, readCompanionInbox } from '../src/companion-inbox.js';
import { createLogSync } from '../src/log-sync.js';

const profile = '123456789012345678901234';
const questId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const second = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const time = Date.now() - 3 * 86400000;
function character() {
  return {key:'pv',mode:'pve',data:{source:{mode:'pve'},quests:[{id:questId,name:'First',objectives:[]},{id:second,name:'Second',objectives:[]}]},state:{}};
}
const event = (id,status,at=time) => ({questId:id,status,time:at,timeSource:'message'});
const inbox = (events,patch={}) => new File([JSON.stringify({kind:'mayotarkov.quest-inbox',schemaVersion:1,profile,mode:'pve',seasonId:null,events,...patch})],'quest-inbox.json');
function controller(t, c) {
  const timers = new Map();
  const fakeWindow = {clearInterval:id => timers.delete(id),setInterval:fn => { timers.set(1,fn); return 1; }};
  const old=globalThis.window;
  globalThis.window = fakeWindow;
  t.after(() => { if (old) globalThis.window=old; else delete globalThis.window; });
  let beforeWrite;
  const sync = createLogSync({character:() => c, changed() {}, async commit(key,plan) {
    beforeWrite?.();
    const result = plan(c.state);
    if (result) Object.assign(c.state,result.patch);
    return result;
  }});
  return {sync,timers,race:fn=>{beforeWrite=fn;}};
}
test('inbox rejects another mode, season, EFT character, malformed receipt and wrong export', async () => {
  const c=character();
  for (const invalid of [inbox([],{mode:'regular'}),inbox([],{seasonId:'kord'}),inbox([event('x','active')]),inbox([event(questId,'success')]),
    inbox([{...event(questId,'completed'),profile:'other'}]),inbox([],{kind:'pack'})]) await assert.rejects(readCompanionInbox(invalid,c));
  await assert.rejects(readCompanionInbox(inbox([]),c,'dddddddddddddddddddddddd'));
});
test('approved inbox is previewed before any write, including earlier days, and remains replay-safe', async t => {
  const c=character(), {sync}=controller(t,c);
  const f=inbox([event(questId,'completed')]);
  await sync.actions.openInbox(f);
  assert.equal(sync.snapshot().counts.changes,1);
  assert.equal(c.state.completedQuests,undefined);
  await sync.actions.apply();
  assert.deepEqual(c.state.completedQuests,[questId]);
  assert.equal(c.state.questInboxProfile,profile);
  assert.equal(c.state.questCompletedAt[questId],time);
  const saved=JSON.stringify(c.state);
  await sync.actions.openInbox(f);
  assert.equal(sync.snapshot().counts.changes,0);
  await sync.actions.apply();
  assert.equal(JSON.stringify(c.state),saved);
  await sync.actions.openInbox(inbox([event(second,'active')],{profile:'dddddddddddddddddddddddd'}));
  assert.equal(sync.snapshot().phase,'error');
  assert.equal(sync.snapshot().canApply,false);
});
test('live approval inbox follows atomic replacement, preserves conflicts, and halts on a swapped identity', async t => {
  const c=character(), {sync}=controller(t,c);
  let file=inbox([]);
  const dir={async getFileHandle(name){assert.equal(name,'mayotarkov-pve-quest-inbox.json');return {getFile:async()=>file};}};
  await sync.actions.openInbox(dir,true);
  await sync.actions.apply(true);
  assert.equal(sync.watching,true);
  file=inbox([event(questId,'active')]);
  await sync.actions.refresh();
  assert.deepEqual(c.state.activeQuests,[questId]);
  c.state.failedQuests=[second];
  file=inbox([event(questId,'active'),event(second,'completed')]);
  await sync.actions.refresh();
  assert.equal(sync.snapshot().counts.conflicts,1);
  assert.deepEqual(c.state.failedQuests,[second]);
  file=inbox([event(second,'active')],{profile:'dddddddddddddddddddddddd'});
  await sync.actions.refresh();
  assert.equal(sync.watching,false);
  assert.equal(sync.snapshot().phase,'error');
  await sync.actions.forgetProfile(profile);
  assert.equal(c.state.questInboxProfile,'');
  assert.deepEqual(c.state.activeQuests,[questId]);
});
test('a concurrent binding change cannot apply an already previewed inbox', async t => {
  const c=character(), {sync,race}=controller(t,c);
  await sync.actions.openInbox(inbox([event(questId,'completed')]));
  race(()=>{c.state.questInboxProfile='dddddddddddddddddddddddd';});
  await sync.actions.apply();
  assert.equal(c.state.completedQuests,undefined);
  assert.equal(c.state.questInboxProfile,'dddddddddddddddddddddddd');
});
test('desktop quest index includes game aliases and statuses and leaves reissued IDs ambiguous', () => {
  const c=character();
  c.data.quests=[{id:'a',providerId:questId,name:'A'},{id:'b',providerId:questId,name:'Reissued A'},{id:second,name:'B'}];
  c.state.completedQuests=[second];
  c.state.questInboxProfile=profile;
  assert.deepEqual(companionQuestIndex(c),{quests:{[second]:'B'},statuses:{[second]:'completed'},profile});
});
test('a live inbox cannot re-pair itself after another tab unpairs the character', async t => {
  const c=character(), {sync}=controller(t,c);
  let file=inbox([]);
  await sync.actions.openInbox({getFileHandle:async()=>({getFile:async()=>file})},true);
  await sync.actions.apply(true);
  c.state.questInboxProfile='';
  file=inbox([event(questId,'completed')]);
  await sync.actions.refresh();
  assert.equal(sync.watching,false);
  assert.equal(c.state.questInboxProfile,'');
  assert.equal(c.state.completedQuests,undefined);
});
