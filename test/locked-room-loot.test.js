import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { lockedRooms } from '../src/locked-room-loot.js';
import { mapKeyValues } from '../src/key-value.js';
import { itemMarket } from '../src/market-data.js';
import { snapshotFile,questMapFile } from '../src/modes.js';

const now = Date.parse('2026-12-05T05:30:00Z');
const east222 = '5a13f24186f77410e57c5626', east226 = '5a13f35286f77413ef1436b0';
const ultra = '5e42c71586f7747f245e1343', kibaOuter = '5ad5d7d286f77450166e0a89', kibaInner = '5addaffe86f77470b455f900';
const rbGn = '5d8e3ecc86f774414c78d05e', chek15 = '63a39fc0af870e651d58e6ae';
function saved(mode) {
  const data = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const atlas = JSON.parse(readFileSync(new URL('../public/data/'+questMapFile(mode),import.meta.url))).maps;
  const items = new Map(data.items.map(item => [item.id,item]));
  const traders = new Map(data.items.flatMap(item => item.sellOffers).map(offer => [offer.traderId,{accessible:true}]));
  const ctx = {mode,data:{...data,quests:[]},state:{level:50,seasonalNoFlea:false},availability:new Map(),traderProgress:traders};
  const rows = (name=null,order='loot') => mapKeyValues(ctx,atlas,name,items,now,order);
  return {ctx,items,rows,atlas};
}

for (const mode of ['regular','pve','seasonal']) {
  test(mode+' joins every reviewed room to surveyed locks and ranks mode-specific loot against an individual full-key cost',() => {
    const {ctx,rows,items} = saved(mode);
    const all = rows(), byId = new Map(all.map(row=>[row.item.id,row]));
    assert.equal(all.length,lockedRooms.flatMap(room=>room.keys).length);
    assert.deepEqual(new Set(all.map(row=>row.room.room)),new Set(lockedRooms));
    assert.ok(all.every(row=>!row.uses.length && !row.now && !row.later));
    for (const room of lockedRooms) if (room.example) assert.ok(byId.get(room.keys[0]).room.example?.item.id===room.example);
    const medical=byId.get(ultra);
    assert.equal(medical.item.maxKeyUses,40);
    assert.equal(medical.openingCost,medical.quote.price/40);
    assert.equal(medical.room.test?.mean,mode === 'regular' ? 687465 : mode === 'pve' ? 838564 : undefined);
    const first = all[0];
    assert.ok(first.room.test && first.room.ratio && !first.room.cheaper);
    assert.equal(first.room.ratio,Math.max(...all.filter(r=>r.room.test && !r.room.gated).map(r=>r.room.ratio || 0)));
    const east = [byId.get(east222),byId.get(east226)].sort((a,b)=>a.openingCost-b.openingCost);
    assert.equal(east[0].room.cheaper,undefined);
    assert.equal(east[1].room.cheaper,east[0].item.id);
    assert.equal(east[1].room.ratio,null);
    ctx.state.ownedKeys=[east[1].item.id];
    assert.equal(rows('Shoreline').find(r=>r.item.id===east[0].item.id).room.covered,true);
    const k=byId.get(kibaInner);
    assert.deepEqual(k.room.missing,[kibaOuter]);
    assert.equal(k.room.cost,k.openingCost+byId.get(kibaOuter).openingCost);
    ctx.state.ownedKeys=[kibaOuter];
    assert.deepEqual(rows('Interchange').find(r=>r.item.id===kibaInner).room.missing,[]);
    const chek=byId.get(chek15);
    assert.equal(chek.room.test?.mean,mode==='regular' ? 214276 : undefined);
    assert.ok(!byId.has('63a39fd1c9b3aa4b61683efb'),'The neighboring stair landing does not acquire the apartment loot');
    assert.equal(byId.get(rbGn).room.example.item.name,'6-STEN-140-M military battery');
    assert.equal(items.get('6582dbf0b8d7830efc45016f').maxKeyUses,2);
  });
}

test('mode, current season, market evidence, door identity and player access bound the comparison',() => {
  const {ctx,rows,items,atlas}=saved('seasonal');
  ctx.data.source={...ctx.data.source,season:{...ctx.data.source.season,id:'later-season'}};
  assert.ok(rows().every(r=>!r.room.test),'Kord measurements never carry to a later season');
  ctx.mode='regular';
  assert.deepEqual(rows(),[],'Wrong-mode geometry and items cannot be joined for a room estimate');
  ctx.mode='seasonal';
  const map=atlas.find(m=>m.name==='The Lab');
  assert.deepEqual(mapKeyValues(ctx,[{...map,name:'The Lab (Dark)'}],null,items,now),[]);
  assert.deepEqual(mapKeyValues(ctx,[{...map,locks:[]}],null,items,now),[]);

  const regular=saved('regular');
  regular.items.get(rbGn).lastOfferCount=0;
  let row=regular.rows('Reserve').find(r=>r.item.id===rbGn);
  assert.equal(row.room.ratio,null);
  assert.equal(row.openingCost,null);
  regular.items.get(rbGn).lastOfferCount=3;
  delete regular.items.get(rbGn).maxKeyUses;
  assert.equal(regular.rows('Reserve').find(r=>r.item.id===rbGn).room.ratio,null);
  regular.items.get(rbGn).maxKeyUses=40;
  regular.items.get(rbGn).updatedAt='2020-01-01T00:00:00Z';
  assert.equal(regular.rows('Reserve').find(r=>r.item.id===rbGn).room.ratio,null);
  regular.items.get(rbGn).updatedAt=new Date(now).toISOString();
  regular.ctx.state.level=1;
  row=regular.rows('Reserve').find(r=>r.item.id===rbGn);
  assert.ok(row.room.gated && row.quote.gates.includes('PMC level ' + regular.items.get(rbGn).minFleaLevel));
  regular.ctx.state.level=50;
  regular.ctx.traderProgress.clear();
  row=regular.rows('Reserve').find(r=>r.item.id===rbGn);
  assert.ok(row.room.gated && row.room.example.bid.gates.length);
});

test('recorded full-key uses come only from the native key property and a positive, finite whole number',() => {
  const from = (propertiesType,uses) => itemMarket({id:'i',types:[],properties:{propertiesType,uses}}, {},{enabled:false}).maxKeyUses;
  assert.equal(from('ItemPropertiesKey',1),1);
  assert.equal(from('ItemPropertiesKey',40),40);
  for(const unknown of [0,null,-1,Infinity,1.5,'40']) assert.equal(from('ItemPropertiesKey',unknown),undefined);
  assert.equal(from('ItemPropertiesMedKit',40),undefined);
});
