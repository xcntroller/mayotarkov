import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { lockedRooms } from '../src/locked-room-loot.js';
import { filterKeyPurchases, mapKeyValues } from '../src/key-value.js';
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
    assert.equal(all.length,items.values().filter(item=>item.types.includes('keys')).toArray().length);
    const authored=all.filter(row=>row.room?.authored);
    assert.equal(authored.length,lockedRooms.flatMap(room=>room.keys).length);
    assert.deepEqual(new Set(authored.map(row=>row.room.room)),new Set(lockedRooms));
    assert.ok(all.every(row=>!row.uses.length && !row.now && !row.later));
    for (const room of lockedRooms) if (room.example) assert.ok(byId.get(room.keys[0]).room.examples.some(e=>e.item.id===room.example));
    const medical=byId.get(ultra);
    assert.equal(medical.item.maxKeyUses,40);
    assert.equal(medical.openingCost,medical.quote.price/40);
    assert.equal(medical.room.test?.mean,mode === 'regular' ? 687465 : mode === 'pve' ? 838564 : 640832);
    const first = all[0];
    assert.ok(first.room.test && Number.isFinite(first.room.afterCost) && !first.room.cheaper);
    assert.equal(first.room.afterCost,Math.max(...all.filter(r=>Number.isFinite(r.room?.afterCost) && !r.gates.length).map(r=>r.room.afterCost)));
    assert.equal(first.room.afterCost,first.room.test.mean-first.room.cost);
    const east = [byId.get(east222),byId.get(east226)].sort((a,b)=>a.openingCost-b.openingCost);
    assert.equal(east[0].room.cheaper,undefined);
    assert.equal(east[1].room.cheaper,east[0].item.id);
    assert.equal(east[1].room.afterCost,null);
    ctx.state.ownedKeys=[east[1].item.id];
    assert.equal(rows('Shoreline').find(r=>r.item.id===east[0].item.id).room.covered,true);
    const k=byId.get(kibaInner);
    assert.deepEqual(k.room.missing,[kibaOuter]);
    assert.equal(k.room.cost,k.openingCost+byId.get(kibaOuter).openingCost);
    ctx.state.ownedKeys=[kibaOuter];
    assert.deepEqual(rows('Interchange').find(r=>r.item.id===kibaInner).room.missing,[]);
    const chek=byId.get(chek15);
    assert.equal(chek.room.test?.mean,mode==='regular' ? 214276 : undefined);
    assert.ok(!byId.get('63a39fd1c9b3aa4b61683efb')?.room?.test,'The neighboring stair landing does not acquire the apartment loot');
    assert.equal(byId.get(rbGn).room.examples[0].item.name,'6-STEN-140-M military battery');
    assert.equal(items.get('6582dbf0b8d7830efc45016f').maxKeyUses,2);
  });
}

test('mode, current season, market evidence, door identity and player access bound the comparison',() => {
  const {ctx,rows,items,atlas}=saved('seasonal');
  ctx.data.source={...ctx.data.source,season:{...ctx.data.source.season,id:'later-season'}};
  assert.ok(rows().every(r=>!r.room?.test),'Kord measurements never carry to a later season');
  ctx.mode='regular';
  assert.deepEqual(rows(),[],'Wrong-mode geometry and items cannot be joined for a room estimate');
  ctx.mode='seasonal';
  const map=atlas.find(m=>m.name==='The Lab');
  assert.ok(mapKeyValues(ctx,[{...map,name:'The Lab (Dark)',slug:'the-lab-dark'}],null,items,now).every(r=>!r.room));
  assert.ok(mapKeyValues(ctx,[{...map,locks:[]}],null,items,now).every(r=>!r.room));

  const regular=saved('regular');
  regular.items.get(rbGn).lastOfferCount=0;
  let row=regular.rows('Reserve').find(r=>r.item.id===rbGn);
  assert.equal(row.room.afterCost,null);
  assert.equal(row.openingCost,null);
  regular.items.get(rbGn).lastOfferCount=3;
  delete regular.items.get(rbGn).maxKeyUses;
  assert.equal(regular.rows('Reserve').find(r=>r.item.id===rbGn).room.afterCost,null);
  regular.items.get(rbGn).maxKeyUses=40;
  regular.items.get(rbGn).updatedAt='2020-01-01T00:00:00Z';
  assert.equal(regular.rows('Reserve').find(r=>r.item.id===rbGn).room.afterCost,null);
  regular.items.get(rbGn).updatedAt=new Date(now).toISOString();
  regular.ctx.state.level=1;
  row=regular.rows('Reserve').find(r=>r.item.id===rbGn);
  assert.ok(row.gates.length && row.quote.gates.includes('PMC level ' + regular.items.get(rbGn).minFleaLevel));
  regular.ctx.state.level=50;
  regular.ctx.traderProgress.clear();
  row=regular.rows('Reserve').find(r=>r.item.id===rbGn);
  assert.equal(row.gates.length,0);
  assert.ok(row.room.examples[0].bid.gates.length);
});

test('recorded full-key uses come only from the native key property and a positive, finite whole number',() => {
  const from = (propertiesType,uses) => itemMarket({id:'i',types:[],properties:{propertiesType,uses}}, {},{enabled:false}).maxKeyUses;
  assert.equal(from('ItemPropertiesKey',1),1);
  assert.equal(from('ItemPropertiesKey',40),40);
  for(const unknown of [0,null,-1,Infinity,1.5,'40']) assert.equal(from('ItemPropertiesKey',unknown),undefined);
  assert.equal(from('ItemPropertiesMedKit',40),undefined);
});

test('budget covers missing KIBA locks, while a Labs visit accounts for both its single-use access card and room key',() => {
  const {ctx,items,rows,atlas}=saved('seasonal');
  const black='5c1d0f4986f7744bb01837fa', entry='5c94bbff86f7747ee735c08f';
  const buy=id=>items.get(id).price;
  const filtered=(map,budget,query)=>filterKeyPurchases(rows(map),budget,query).map(r=>r.item.id);
  assert.deepEqual(filtered('Interchange',buy(kibaInner)+buy(kibaOuter)-1,'KIBA'),[]);
  assert.deepEqual(new Set(filtered('Interchange',buy(kibaInner)+buy(kibaOuter),'KIBA')),new Set([kibaInner,kibaOuter]));
  ctx.state.ownedKeys=[kibaOuter];
  assert.ok(filtered('Interchange',buy(kibaInner),'KIBA').includes(kibaInner));
  ctx.state.ownedKeys=[entry];
  let lab=rows('The Lab').find(r=>r.item.id===black);
  assert.equal(lab.buyIn,buy(black));
  assert.equal(lab.room.cost,buy(black)/items.get(black).maxKeyUses+buy(entry));
  assert.equal(lab.room.afterCost,lab.room.test.mean-lab.room.cost);
  ctx.state.ownedKeys=[];
  assert.equal(rows('The Lab').find(r=>r.item.id===black).buyIn,buy(black)+buy(entry));
  items.get(entry).lastOfferCount=0;
  lab=rows('The Lab').find(r=>r.item.id===black);
  assert.equal(lab.room.afterCost,null);
  assert.equal(lab.buyIn,null);
  assert.deepEqual(filtered('The Lab',99999999,'Black'),[]);
  const map=atlas.find(m=>m.name==='The Lab');
  assert.equal(mapKeyValues(ctx,[{...map,accessKeys:[]}],null,items,now).find(r=>r.item.id===black).room.afterCost,null);
});

test('named finds are searchable without generating a numeric payout; Kord-only evidence stays tied to that season',() => {
  const factory='63a3a93f8a56922e82001f5d',pharmacy='5ad5d64486f774079b080af8';
  const regular=saved('regular'),pve=saved('pve'),season=saved('seasonal');
  for(const [app,average] of [[regular,423053],[pve,1185115],[season,749547]]) {
    const row=app.rows('Interchange').find(r=>r.item.id===pharmacy);
    assert.equal(row.room.test.mean,average);
    assert.ok(!row.room.examples.some(e=>e.item.shortName==='LEDX'));
    assert.ok(filterKeyPurchases(app.rows('Streets of Tarkov'),null,'red keycard').some(r=>r.item.id===factory));
  }
  const pveFactory=pve.rows('Streets of Tarkov').find(r=>r.item.id===factory);
  assert.equal(pveFactory.room.test,null);
  assert.equal(pveFactory.room.afterCost,null);
  pveFactory.room.examples.forEach(e=>assert.ok(e.source.startsWith('https://')));
  assert.ok(!filterKeyPurchases(pve.rows('Streets of Tarkov'),null,'red rebel').length);
  assert.ok(filterKeyPurchases(season.rows('Streets of Tarkov'),null,'red rebel').some(r=>r.item.id===factory));
  season.ctx.data.source.season={...season.ctx.data.source.season,id:'later'};
  assert.ok(!filterKeyPurchases(season.rows('Streets of Tarkov'),null,'red rebel').length);
});

test('a budget buys whole keys, and absolute after-cost sample value can favor a less efficient but better-paying room',() => {
  const {rows,items}=saved('regular');
  // Preserve actual 10-opening samples, choose comparable asking prices.
  const id='63a3a93f8a56922e82001f5d',m='61aa5b518f5e7a39b41416e2';
  items.get(id).price=1000000;items.get(m).price=10000;
  const all=rows();
  const factory=all.find(r=>r.item.id===id),merin=all.find(r=>r.item.id===m);
  assert.ok(factory.room.test.mean/factory.room.cost < merin.room.test.mean/merin.room.cost);
  assert.ok(factory.room.afterCost > merin.room.afterCost && all.indexOf(factory)<all.indexOf(merin));
  assert.ok(!filterKeyPurchases(all,200000).includes(factory));
  const cheapest=rows(null,'price').filter(r=>r.buyIn!==null && !r.gates.length && r.locations.length && !r.room?.cheaper);
  assert.deepEqual(cheapest.map(r=>r.buyIn),cheapest.map(r=>r.buyIn).sort((a,b)=>a-b));
  items.get(id).price=50000000;
  assert.ok(rows('Streets of Tarkov').find(r=>r.item.id===id).room.afterCost<0);
});
