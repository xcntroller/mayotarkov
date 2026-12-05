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
