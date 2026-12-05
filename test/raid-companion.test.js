import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { createPackLink, makeCompanionPack, packFilename } from '../src/desktop-companion.js';
import { normalizeRaidPlan, questCargo, saveSweep } from '../src/raid-debrief.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import story from '../src/story-chapters.json' with {type:'json'};
import { questAvailability } from '../src/availability.js';
import { hideoutProgress } from '../src/hideout-progress.js';
import { traderProgress } from '../src/quest-milestones.js';

test('a saved sweep captures objective identities, and recorded cargo leaves the reminder once placed or turned in',()=>{
  const q = {id:'delivery',name:'Delivery from the Past',objectives:[
    {id:'find',type:'findQuestItem',questItemId:'folder'},
    {id:'plant',type:'plantQuestItem',questItemId:'folder',maps:['Factory'],itemNeeds:[{itemIds:['folder'],questItemName:'Secure folder'}]}]};
  const plan=saveSweep({map:'Factory',rows:[{q,o:q.objectives[1]},{q,o:q.objectives[1]}]},100);
  assert.deepEqual(normalizeRaidPlan(JSON.parse(JSON.stringify(plan))),{map:'Factory',at:100,rows:[{quest:'delivery',objective:'plant'}]});
  const state={activeQuests:['delivery'],completedObjectives:{delivery:['find']}};
  assert.equal(questCargo([q],state)[0].name,'Secure folder');
  const handover={...q,objectives:[q.objectives[0],{...q.objectives[1],type:'giveQuestItem',id:'handover'}]};
  assert.equal(questCargo([handover],state)[0].o.id,'handover');
  assert.deepEqual(questCargo([handover],{...state,completedObjectives:{delivery:['find','handover']}}),[]);
  assert.deepEqual(questCargo([q],{...state,activeQuests:[]}),[]);
  assert.deepEqual(questCargo([q],{...state,completedObjectives:{delivery:['find','plant']}}),[]);
});

test('exported scanner prices and reserves belong to the selected character, and the pack omits private journal receipts',async ()=>{
  const data=withTaskCatalog(JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot-pve.json.gz',import.meta.url)))),story);
  const state={name:'Nikita',level:35,faction:'USEC',edition:'standard',completedQuests:[],activeQuests:[],trackedQuests:[],
    hideoutLevels:{},completedObjectives:{},questLogReceipts:{secret:'hidden'}};
  const progress=traderProgress(data,state);
  const ctx={data,state,mode:'pve',traderProgress:progress,availability:questAvailability(data,state),hideoutProgress:hideoutProgress(data,state,progress),readOnly:false};
  const pack=makeCompanionPack(ctx,Date.parse(data.source.updatedAt));
  assert.equal(pack.profile.mode,'pve');
  assert.deepEqual(pack.capabilities,{reservationPlan:1});
  assert.equal(pack.seasonEndsAt,null);
  assert.equal(pack.items.length,data.items.length);
  const pistol=pack.items.find(item => item.id==='602a9740da11d6478d5a06dc');
  const magazine=pack.items.find(item => item.id==='602286df23506e50807090c6');
  assert.equal(pistol.shortName,magazine.shortName);
  assert.ok(pistol.types.includes('gun'));
  assert.ok(magazine.types.includes('mods'));
  const drill=pack.items.find(i=>i.name==='Electric drill');
  assert.equal(drill.stackMaxSize,1);
  assert.ok(drill.advice.reserve && drill.advice.sale.trader && drill.advice.sale.flea);
  assert.ok(pack.items.some(i=>i.stackMaxSize>1));
  assert.doesNotMatch(JSON.stringify(pack),/questLogReceipts|"secret"/);
  assert.equal(packFilename(ctx),'mayotarkov-pve.json');
});

test('a pending file picker or write cannot attach the next character to the previous file',async ()=>{
  let current={characterKey:'pvp',mode:'regular',data:{source:{}}}, revision=1;
  const bridge=createPackLink({current:()=>current,changed:()=>{},makePack:ctx=>({profile:ctx.characterKey,revision})});
  const writes=[];
  const file={name:'pvp.json',async createWritable(){return {write:async data=>writes.push(JSON.parse(data)),close:async()=>{},abort:async()=>{}};}};
  const deferred=Promise.withResolvers();
  const choosing=bridge.choose(()=>deferred.promise);
  bridge.disconnect();
  current={...current,characterKey:'pve',mode:'pve'}; deferred.resolve(file);
  await choosing;
  assert.equal(bridge.status().linked,false); assert.deepEqual(writes,[]);
  await bridge.choose(async()=>file);
  revision++; bridge.queue(); bridge.queue(); await delay(430);
  assert.deepEqual(writes,[{profile:'pve',revision:1},{profile:'pve',revision:2}]);
  bridge.queue(); bridge.disconnect(); current={...current,characterKey:'pvp'}; await delay(420);
  assert.equal(writes.length,2);
});
