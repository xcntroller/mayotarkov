import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { snapshotFile,questMapFile } from '../src/modes.js';
import { mapKeyValues,filterKeyPurchases } from '../src/key-value.js';
import { keyComparison } from '../src/key-comparison.js';

const now=Date.parse('2026-12-05T05:30:00Z');
function setup(mode) {
  const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const {maps}=JSON.parse(readFileSync(new URL('../public/data/'+questMapFile(mode),import.meta.url)));
  const items=new Map(data.items.map(item=>[item.id,item]));
  const ctx={mode,state:{level:50},data:{...data,quests:[]},availability:new Map(),esc:String,icon:()=>''};
  return {ctx,maps,items,rows:(map=null,order='loot')=>mapKeyValues(ctx,maps,map,items,now,order)};
}

for (const mode of ['regular','pve','seasonal']) {
  test(mode+' inventory includes the full key catalog, every surveyed lock on its own layout, and entries and exits',()=>{
    const app=setup(mode),all=app.rows(),byId=new Map(all.map(r=>[r.item.id,r]));
    const keys=[...app.items.values()].filter(i=>i.types.includes('keys'));
    assert.equal(all.length,keys.length);
    assert.ok(keys.every(i=>byId.has(i.id)));
    for (const map of app.maps) {
      const current=new Map(app.rows(map).map(r=>[r.item.id,r]));
      for (const lock of map.locks) {
        const selected=current.get(lock.keyId);
        assert.equal(selected.locations[0].id,map.id);
        assert.ok(selected.locations[0].locks.some(l=>l.type===lock.lockType));
      }
      for (const id of map.accessKeys.filter(id=>app.items.get(id)?.types.includes('keys'))) {
        assert.equal(current.get(id).locations[0].entry,true);
      }
      for (const e of map.extracts) for (const id of e.keyIds || []) {
        assert.ok(current.get(id).locations[0].extracts.includes(e.name));
      }
      assert.ok([...current.values()].every(r=>r.locations.every(l=>l.id===map.id)));
    }
    const duplicate=all.filter(r=>r.item.name==='Folding car key');
    assert.equal(duplicate.length,2);
    assert.equal(duplicate.filter(r=>r.locations.length).length,1);
    const wrong=byId.get('68e7d904aded99fd1a0624f2');
    assert.match(wrong.reference.note,/false leads/);
    assert.deepEqual(wrong.locations,[]);
    const shore=app.rows('Shoreline');
    assert.ok(shore.find(r=>r.item.name==='Cottage safe key').locations.length);
    assert.equal(shore.find(r=>r.item.name==='Weather station safe key').reference.kind,'Open access');
    const terminal=app.maps.find(m=>m.slug==='terminal');
    for (const id of terminal.accessKeys.filter(id=>!app.items.get(id)?.types.includes('keys'))) assert.ok(!byId.has(id));
    // Entry cards reported on a different game mode do not create an entry here.
    const reprogrammed=all.find(r=>r.item.name.includes("Mr. Kerman's hash"));
    assert.equal(reprogrammed.locations.some(l=>l.entry && l.slug==='terminal'),terminal.accessKeys.includes(reprogrammed.item.id));
  });
}
test('exact selected map ID separates equal map names and source-only guides from other variants',()=>{
  const {items,ctx,maps}=setup('regular'),lab=maps.find(m=>m.name==='The Lab');
  const copy={...lab,id:'temporary',slug:'alternate-layout',locks:[]};
  const black='5c1d0f4986f7744bb01837fa';
  assert.ok(!mapKeyValues(ctx,[copy,lab],copy,items,now).some(r=>r.item.id===black));
  assert.ok(mapKeyValues(ctx,[copy,lab],lab,items,now).some(r=>r.item.id===black && r.room));
  // A low-level player can also explicitly browse a known higher-level map's keys.
  ctx.state.level=1;
  const high=maps.find(m=>m.name==='Ground Zero 21+');
  assert.equal(mapKeyValues(ctx,[high],high,items,now).length,new Set(high.locks.map(l=>l.keyId)).size);
  assert.ok(mapKeyValues(ctx,[high],high,items,now).every(r=>!r.room));
});
test('gross loot and guide contents remain visible without any ask; split route sample never becomes an opening margin',()=>{
  const app=setup('seasonal'),id='5c1d0efb86f7744baf2e7b7b';
  const lab=app.maps.find(m=>m.slug==='the-lab');
  let red=app.rows(lab).find(r=>r.item.id===id);
  assert.ok(red.room.test.mean>0 && red.room.test.costCaveat);
  assert.equal(red.room.afterCost,null);
  app.items.get(id).price=null;
  red=app.rows(lab,'gross').find(r=>r.item.id===id);
  assert.equal(red.buyIn,null);
  assert.match(red.room.room.loot,/ammunition/);
  const html=keyComparison(app.ctx,{map:lab,items:app.items},app.maps,{keysOpen:true,keyOrder:'gross',keyLimit:40,keyRow:id});
  assert.match(html,/1,001,421 gross\/run/);
  assert.match(html,/separately keyed storage/);
  assert.match(html,/No eligible flea ask/);
  assert.ok(!app.rows('The Lab (Dark)').find(r=>r.item.id===id)?.room);
  const generic=app.rows('Reserve').find(r=>r.item.name==='RB-ORB2 key');
  assert.ok(generic.room.room.loot && !generic.room.test);
  assert.ok(filterKeyPurchases(app.rows('Reserve'),null,'weapon').some(r=>r.item.id===generic.item.id));
});

test('the raid-only Armory key has a named Terminal guide without a simulated item or purchase price',()=>{
  const {ctx,maps,items}=setup('pve'), view={keysOpen:true,keyLimit:6};
  const draw=(name,settings={})=>keyComparison(ctx,{map:maps.find(m=>m.name===name),items},maps,{...view,...settings});
  assert.match(draw('Terminal'),/Terminal · Armory key[\s\S]*confiscated equipment/);
  assert.doesNotMatch(draw('Terminal',{keyBudget:0}),/Terminal · Armory key/);
  assert.doesNotMatch(draw('The Lab'),/Terminal · Armory key/);
  const c3=draw('Icebreaker',{keySearch:'C-3'});
  assert.match(c3,/LEDX in the overlooking cabin/);
  assert.match(c3,/Unmeasured/);
});

test('three connected west wing rooms name the actual owned or lowest comparable key for the suite',()=>{
  const {ctx,maps,items,rows}=setup('regular');
  const [w218,w221,w222]=['5a13eebd86f7746fd639aa93','5a0ee37f86f774023657a86f','5a1452ee86f7746f33111763'];
  for (const [id,price] of [[w218,750000],[w221,400000],[w222,100000]]) {
    Object.assign(items.get(id),{price,updatedAt:new Date(now).toISOString(),lastOfferCount:2});
  }
  const map=maps.find(m=>m.name==='Shoreline');
  const suite=()=>rows(map).filter(r=>[w218,w221,w222].includes(r.item.id));
  const html=id=>keyComparison(ctx,{map,items},maps,{keysOpen:true,keyOrder:'loot',keyLimit:80,keyRow:id});
  assert.equal(suite()[0].item.id,w222);
  assert.equal(suite().find(r=>r.item.id===w218).room.cheaper,w222);
  assert.match(html(w218),/Lower cost per opening with Health Resort west wing room 222 key/);
  ctx.state.ownedKeys=[w221];
  for (const row of suite().filter(r=>r.item.id!==w221)) {
    assert.equal(row.room.coveredBy,w221);
    assert.equal(row.room.afterCost,null);
  }
  assert.match(html(w222),/Already accessible with Health Resort west wing room 221 key/);
  assert.doesNotMatch(html(w222),/Already accessible with Health Resort west wing room 218 key/);
});

test('resort ownership covers verified alternate entrances without pooling neighboring quest sightlines or all utility doors',()=>{
  const {ctx,maps,items,rows}=setup('regular'),map=maps.find(m=>m.name==='Shoreline');
  const entries=rows(map);
  const key=(wing,number)=>entries.find(r=>r.item.name==='Health Resort '+wing+' wing room '+number+' key').item.id;
  const pairs=[['east',205,206],['east',306,308],['east',313,314],['east',222,226],['west',203,205]];
  ctx.state.ownedKeys=pairs.map(([wing,first])=>key(wing,first));
  const target=new Map(rows(map).map(r=>[r.item.id,r]));
  for (const [wing,first,second] of pairs) assert.equal(target.get(key(wing,second)).room.coveredBy,key(wing,first));
  assert.equal(target.get(key('west',219)).room.room.access,undefined);
  assert.equal(target.get(key('west',220)).room.room.access,undefined);
  const e328=key('east',328),utility=entries.find(r=>r.item.name==='Health Resort universal utility room key').item.id;
  ctx.state.ownedKeys=[e328];
  const html=keyComparison(ctx,{map,items},maps,{keysOpen:true,keyLimit:80,keyRow:utility});
  assert.match(html,/Already accessible with Health Resort east wing room 328 key/);
  assert.match(html,/also opens separate utility doors in the west wing/);
  assert.ok(html.includes('also opens other doors'));
  const allQuests=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile('regular'),import.meta.url)))).quests;
  const q=allQuests.find(q=>q.name==='Wet Job - Part 5');
  ctx.data.quests=[q]; ctx.availability.set(q.id,{status:'active'});
  ctx.state.ownedKeys=[utility];
  const room328=rows(map).find(r=>r.item.id===e328);
  assert.equal(room328.now,0);
  assert.ok(room328.uses.some(u=>u.category==='covered' && u.alternatives.includes(utility)));
});
