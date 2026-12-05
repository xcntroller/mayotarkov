import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { snapshotFile,questMapFile } from '../src/modes.js';
import { mapKeyValues,filterKeyPurchases } from '../src/key-value.js';
import { mapEntryCostRule } from '../src/map-entry-cost.js';
import { keyComparison } from '../src/key-comparison.js';
import { esc,icon } from '../src/ui.js';

const now = Date.parse('2026-12-05T05:30:00Z');
const kit = '6a8c4c7999baf8bd5802f7fe', labrys = '679b9819a2f2dd4da9023512', knossos = '679b9716597ba2ed120c3d3f';
const cabin = '69bb3ec9f609db77390b0e1a', corpse = '679bab714e9ca6b3d80586b4';
function fixture(mode) {
  const data = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const {maps} = JSON.parse(readFileSync(new URL('../public/data/'+questMapFile(mode),import.meta.url)));
  const items = new Map(data.items.map(item => [item.id,item]));
  const ctx = {data:{...data,quests:[]},state:{level:50,seasonalNoFlea:false},availability:new Map(),traderProgress:new Map(),mode,esc,icon,update() {}};
  const getMap = slug => maps.find(m => m.slug === slug);
  const rows = slug => mapKeyValues(ctx,maps,getMap(slug),items,now);
  const detail = (slug,id) => keyComparison(ctx,{map:getMap(slug),items},maps,{keysOpen:true,keyLimit:100,keyRow:id});
  function price(id,value) {
    Object.assign(items.get(id),{fleaEligible:true,price:value,updatedAt:new Date(now).toISOString(),lastOfferCount:2,minFleaLevel:15});
  }
  return {ctx,items,getMap,rows,detail,price};
}

for (const mode of ['regular','pve','seasonal']) {
  test(mode+' Icebreaker unpriced mandatory consumable never supplies a zero-cost route',() => {
    const {ctx,items,rows,detail,price} = fixture(mode);
    const get = () => rows('icebreaker').find(r => r.item.id === cabin);
    price(cabin,10000);
    let row = get();
    assert.equal(items.get(kit).maxKeyUses,undefined,'the repair kit is not a key');
    assert.deepEqual(row.room.components.filter(c => c.entry).map(c => [c.id,c.kind]),[[kit,'admission']]);
    assert.equal(row.buyIn,null);
    assert.equal(row.room.cost,null);
    assert.equal(row.room.afterCost,null);
    assert.deepEqual(filterKeyPurchases([row],10000,''),[]);
    assert.match(detail('icebreaker',cabin),/Sudak-Tudak marine repair kit/);
    assert.match(detail('icebreaker',cabin),/Full route cost and net loot are unknown/);
    assert.doesNotMatch(detail('icebreaker',cabin),/paid Labs entry/);
    ctx.state.ownedKeys=[kit];
    row=get();
    assert.equal(row.buyIn,10000);
    assert.equal(row.room.cost,null);
    assert.equal(row.room.afterCost,null);
    price(kit,200000);
    row=get();
    assert.equal(row.room.cost,200000+10000/items.get(cabin).maxKeyUses);
    assert.equal(row.buyIn,10000);
    items.get(kit).updatedAt='2020-01-01T00:00:00Z';
    assert.equal(get().room.cost,null);
  });

  test(mode+' Labyrinth includes the consumable and the Shoreline transit door charge for each room',() => {
    const {ctx,items,rows,getMap,detail,price} = fixture(mode);
    assert.ok(getMap('shoreline').locks.some(lock => lock.keyId === knossos));
    const get = () => rows('the-labyrinth').find(r => r.item.id === corpse);
    const locations = rows('the-labyrinth');
    for (const {room} of locations.filter(r => r.locations.some(l=>l.locks.length))) {
      assert.deepEqual(room.components.filter(c=>c.entry).map(c=>c.id),[labrys,knossos]);
      assert.equal(room.cost,null);
    }
    const html = detail('the-labyrinth',corpse);
    assert.match(html,/one charge of the Knossos key/);
    assert.match(html,/one Labrys access keycard per PMC/);
    assert.match(html,/Full route cost and net loot are unknown/);
    assert.doesNotMatch(html,/paid Labs entry/);
    price(corpse,6000); price(labrys,25000); price(knossos,10000);
    assert.equal(get().buyIn,41000);
    assert.equal(get().room.cost,6000/items.get(corpse).maxKeyUses+25000+10000/10);
    ctx.state.ownedKeys=[labrys,knossos,corpse];
    let row=get();
    assert.equal(row.buyIn,0);
    assert.ok(row.room.cost>25000);
    items.get(labrys).price=null;
    row=get();
    assert.equal(row.buyIn,0);
    assert.equal(row.room.cost,null);
    assert.equal(row.room.afterCost,null);
  });
}

test('unexpected atlas entry lists and branching story entries cannot become a priced standard admission',() => {
  assert.equal(mapEntryCostRule({slug:'the-lab',accessKeys:[]}).verified,false);
  assert.equal(mapEntryCostRule({slug:'icebreaker',accessKeys:[kit,'other']}).verified,false);
  const terminal=mapEntryCostRule({slug:'terminal',accessKeys:['keyA','keyB'],accessNote:'Depends on the ending'});
  assert.equal(terminal.verified,false);
  assert.deepEqual(terminal.parts,[]);
  assert.equal(mapEntryCostRule({slug:'customs',accessKeys:[]}),null);
});
