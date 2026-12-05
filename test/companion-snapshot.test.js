import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createCompanionSnapshots, makeCompanionPack } from '../src/companion-snapshot.js';
import { createPackLink } from '../src/desktop-companion.js';
import { KORD_FINALE_END, KORD_SEASON_ID } from '../src/modes.js';

const start = Date.parse('2026-12-05T00:00:00Z');
const hours = n => n * 3_600_000;
const quest = '111111111111111111111111', binding = '222222222222222222222222';
const iso = ms => new Date(ms).toISOString();
function character() {
  return {characterKey:'regular',mode:'regular',state:{name:'Squad ₽',level:20},readOnly:false,
    availability:new Map(), hideoutProgress:new Map(), traderProgress:new Map(), data:{
      source:{mode:'regular',updatedAt:iso(start),fetchedAt:iso(start),status:'live'},
      quests:[{id:quest,name:'Secure the bolts',objectives:[{id:'give-bolts',description:'Give the bolts',itemNeeds:[{itemIds:['bolts'],count:2,role:'handover',foundInRaid:true}]}]}],
      fleaMarket:{enabled:true,minPlayerLevel:15,foundInRaidRequired:false,sellOfferFeeRate:.05,sellRequirementFeeRate:.05},
      items:[{id:'bolts',name:'Bolts',shortName:'Bolts',updatedAt:iso(start),price:10000,basePrice:1000,types:[],lastOfferCount:2,minFleaLevel:0,fleaEligible:true}]}};
}

test('irrelevant journal edits and simultaneous publishers reuse one calculation; semantic hashes are canonical and timestamp independent',async () => {
  let now=start, builds=0;
  const ctx=character();
  const snapshot=createCompanionSnapshots({clock:()=>now,build(_ctx,ms) {
    builds++;
    return {z:3,sub:{y:true,a:'₽'},generatedAt:iso(ms),counter:'stable'};
  }});
  const a=snapshot(ctx);
  assert.equal(snapshot({...ctx,state:{...ctx.state,watchlist:['bolts'],watchTargets:{bolts:40000},progressRecap:[{at:start,metric:'task',id:'test',delta:1}],keyLootRuns:[{amount:10}],questLogReceipts:{neverExport:'private'}}}),a);
  const first=await a;
  assert.equal(builds,1);
  assert.deepEqual(JSON.parse(first.json),first.pack);
  assert.equal(first.byteLength,Buffer.byteLength(first.json));
  assert.equal(first.revision,createHash('sha256').update('{"counter":"stable","sub":{"a":"₽","y":true},"z":3}').digest('hex'));
  now += 1000;
  const reload=createCompanionSnapshots({clock:()=>now,build:()=>({sub:{a:'₽',y:true},counter:'stable',z:3,generatedAt:iso(now)})});
  const second=await reload(ctx);
  assert.equal(second.revision,first.revision);
  assert.notEqual(second.pack.generatedAt,first.pack.generatedAt);
});

test('real pack updates include log binding, quest allocations, replacement market data, and character scope', async () => {
  const ctx=character(), snapshot=createCompanionSnapshots({clock:()=>start});
  const first=await snapshot(ctx);
  assert.equal(first.pack.items[0].advice.future.total,2);
  const active=await snapshot({...ctx,state:{...ctx.state,questInboxProfile:binding,activeQuests:[quest]}});
  assert.notEqual(active.revision, first.revision);
  assert.equal(active.pack.questLog.profile,binding);
  assert.equal(active.pack.questLog.statuses[quest],'active');
  assert.equal(active.pack.items[0].advice.reserve.foundInRaid,2);
  const price=await snapshot({...ctx,data:{...ctx.data,items:[{...ctx.data.items[0],price:14123}]}});
  assert.equal(price.pack.items[0].advice.sale.flea.gross,14123);
  assert.notEqual(price.revision,first.revision);
  const alternate={...ctx,mode:'pve',characterKey:'pve',data:{...ctx.data,source:{...ctx.data.source,mode:'pve'}}};
  const pve=await snapshot(alternate);
  assert.equal(pve.pack.profile.mode,'pve');
  assert.notEqual(pve.revision,first.revision);
  assert.notEqual((await snapshot({...ctx,state:{...ctx.state,questInboxProfile:binding}})).revision,first.revision);
});

test('cached sale quality switches at the actual item, cache and seasonal boundaries without profile edits', async () => {
  let now=start;
  const ctx=character(), snapshot=createCompanionSnapshots({clock:()=>now});
  ctx.data.items[0].updatedAt=iso(now-hours(6)+4);
  const current=await snapshot(ctx);
  assert.equal(current.pack.items[0].advice.sale.flea.quality,'Recent scan');
  assert.equal(current.expiresAt,now+5);
  now+=5;
  const older=await snapshot(ctx);
  assert.equal(older.pack.items[0].advice.sale.flea.quality,'Older scan');
  assert.notEqual(older.revision,current.revision);
  const saved={...ctx,data:{...ctx.data,source:{...ctx.data.source,status:'cached'}}};
  const retrieved=await snapshot(saved);
  now=retrieved.expiresAt;
  assert.equal(now,start+15*60_000+1);
  assert.equal((await snapshot(saved)).pack.items[0].advice.sale.flea.quality,'Saved copy');
  now=KORD_FINALE_END-1;
  const seasonal={...ctx,mode:'seasonal',data:{...ctx.data,source:{mode:'seasonal',status:'offline',season:{id:KORD_SEASON_ID,start,end:KORD_FINALE_END},updatedAt:iso(start)}}};
  const finale=await snapshot(seasonal);
  now++;
  assert.equal(finale.expiresAt,now);
  const archive=await snapshot(seasonal);
  assert.equal(archive.pack.items[0].advice.sale.flea.quality,'Season archive');
  assert.notEqual(finale.revision,archive.revision);
});

test('a timed event updates the real reservation plan without rebuilding for ordinary visits inside its window',async () => {
  const ctx=character(); let now=start;
  ctx.data.quests[0]={...ctx.data.quests[0],kind:'event',eventId:'holiday'};
  ctx.data.events=[{id:'holiday',startsAt:iso(start+1000),endsAt:iso(start+2000)}];
  const snapshot=createCompanionSnapshots({clock:()=>now});
  const upcoming=await snapshot(ctx);
  assert.equal(upcoming.expiresAt,start+1000);
  assert.equal(upcoming.pack.items[0].advice.future.total,0);
  now+=1000;
  const active=await snapshot(ctx);
  assert.equal(active.expiresAt,start+2000);
  assert.equal(active.pack.items[0].advice.future.total,2);
  now+=1000;
  assert.equal((await snapshot(ctx)).pack.items[0].advice.future.total,0);
});

test('linked file and API share their snapshot; unchanged data leaves the file alone and a newly selected file gets its own copy',async () => {
  const ctx=character(); let builds=0;
  const snapshot=createCompanionSnapshots({clock:()=>start, build(...args){builds++;return makeCompanionPack(...args);}});
  const api=await snapshot(ctx), writes=[];
  const bridge=createPackLink({current:()=>ctx,snapshot});
  const choose=()=>bridge.choose(async()=>({name:'character.json',createWritable:async()=>({write:async data=>writes.push(data),close:async()=>{},abort:async()=>{}})}));
  await choose(); assert.deepEqual(writes,[api.json]);
  ctx.state={...ctx.state,raidPlan:{map:'Customs'}};
  bridge.queue(); await delay(400);
  assert.deepEqual(writes,[api.json]);
  await choose(); assert.deepEqual(writes,[api.json,api.json]);
  assert.equal(builds,1);
  bridge.disconnect();
});
