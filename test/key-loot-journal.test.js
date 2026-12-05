import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { changeKeyLootRun, keyLootHistory, reportedLootRoomId, keyLootRoomId, normalizeKeyLootRuns } from '../src/key-loot-journal.js';
import { lootJournal } from '../src/key-loot-journal-ui.js';
import { mapKeyValues } from '../src/key-value.js';
import { questMapFile,snapshotFile } from '../src/modes.js';

const now=Date.parse('2026-12-05T05:30:00Z');
const room='map/keya+keyb';
const raw=(id,gross,openings=1)=>({id,room,mode:'regular',at:now,gross,openings});
const save=(state,change)=>changeKeyLootRun(state,'regular',null,change);

test('normalization isolates mode and season; incomplete, duplicate, nonfinite and negative observations are excluded',()=>{
  const base=raw('valid',0),season={...base,id:'winter',mode:'seasonal',seasonId:'winter-1'};
  const rows=[base,{...base,gross:100},season,{...base,mode:'pve',id:'pve'},...[
    {mode:'seasonal'},{id:null},{id:'invalid',room:'bad'},{id:'bad_at',at:0},
    {id:'negative',gross:-1},{id:'fractional',openings:1.5},{id:'none',openings:0},{id:'inf',gross:Infinity},
  ].map(p=>({...base,...p}))];
  assert.deepEqual(normalizeKeyLootRuns(rows,'regular'),[base]);
  assert.deepEqual(normalizeKeyLootRuns(rows,'seasonal','winter-1'),[season]);
  assert.deepEqual(normalizeKeyLootRuns(rows,'seasonal','next'),[]);
  assert.deepEqual(normalizeKeyLootRuns(rows,'seasonal'),[]);
  assert.equal(normalizeKeyLootRuns(rows,'pve').length,1);
});

test('retry-safe writes preserve independent runs, compare against edited values before deleting, and the mean weights all openings including zero',()=>{
  const a={...raw('a',1000,4),type:'add'},b={...raw('b',0,1),type:'add'};
  let state=save({},a); state=save(state,b);
  assert.equal(save(state,b),null);
  const stats=keyLootHistory(state.keyLootRuns,'regular').get(room);
  assert.equal(stats.gross,1000); assert.equal(stats.openings,5); assert.equal(stats.mean,200);
  const edit={...a,type:'edit',gross:600,openings:3,previousGross:1000,previousOpenings:4};
  state=save(state,edit);
  assert.equal(save(state,{...edit,type:'delete'}),null);
  assert.equal(save(state,{...edit,gross:500}),null);
  assert.equal(save(state,{...edit,type:'delete',room:'other/map',previousGross:600,previousOpenings:3}),null);
  state=save(state,{...edit,type:'delete',previousGross:600,previousOpenings:3});
  assert.deepEqual(state.keyLootRuns.map(r=>r.id),['b']);
  assert.equal(keyLootHistory(state.keyLootRuns,'regular').get(room).mean,0);
});

function market(mode) {
  const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const {maps}=JSON.parse(readFileSync(new URL('../public/data/'+questMapFile(mode),import.meta.url)));
  data.quests=[];
  const items=new Map(data.items.map(item=>[item.id,item])),state={level:50,keyLootRuns:[]};
  const ctx={mode,state,data};
  const rows=(scope,order='loot')=>mapKeyValues(ctx,maps,scope,items,now,order);
  function log(target,gross,count=1) {
    state.keyLootRuns.push({...raw('entry-'+(state.keyLootRuns.length+1),gross,count),mode,room:target.id,
      ...(mode==='seasonal'&&{seasonId:data.source.season.id})});
  }
  return {data,maps,items,ctx,state,rows,log};
}
test('real PvE KIBA and east 222/226 produce one personal report per loot area with weighted amounts and both KIBA charges; published figures stay separate',()=>{
  const {rows,items,log}=market('pve');
  const shore=rows('Shoreline'),inter=rows('Interchange');
  const first=shore.find(r=>r.item.name.includes('east wing room 222')),second=shore.find(r=>r.item.name.includes('east wing room 226'));
  assert.equal(first.journals[0].id,second.journals[0].id);
  const kiba=inter.filter(r=>r.room?.room.access==='all');
  assert.equal(kiba.length,2);
  assert.equal(kiba[0].journals[0].id,kiba[1].journals[0].id);
  log(first.journals[0],250000,2); log(second.journals[0],0);
  log(kiba[0].journals[0],300000,1);
  const all=rows(null,'personal');
  assert.equal(all.length,2); assert.equal(all[0].personal.history.mean,300000);
  const suite=all.find(r=>r.personal.id===first.journals[0].id);
  assert.equal(suite.personal.history.openings,3); assert.equal(suite.personal.history.mean,250000/3);
  assert.equal(suite.room.test,null);
  assert.equal(all[0].personal.net,300000-kiba.reduce((v,r)=>v+items.get(r.item.id).price/r.item.maxKeyUses,0));
  for (const r of kiba) items.get(r.item.id).price=null;
  const sorted=rows(null,'personal-net');
  assert.equal(sorted[0].personal.id,suite.personal.id);
  assert.equal(sorted[1].personal.net,null);
});

test('map variants keep independent observations, route costs stay unknown without verified prices, and a published study never contributes to personal counts',()=>{
  const {rows,maps,log}=market('regular');
  const key='658199972dc4e60f6d556a2f';
  const low=rows('Ground Zero').find(r=>r.item.id===key),high=rows('Ground Zero 21+').find(r=>r.item.id===key);
  assert.notEqual(low.journals[0].id,high.journals[0].id);
  log(low.journals[0],50000);log(high.journals[0],10000);
  const all=rows(null,'personal');
  assert.equal(all.length,2); assert.notEqual(all[0].listId,all[1].listId);
  assert.equal(all[1].personal.net,null);
  const medical=rows('Interchange').find(r=>r.item.name==='ULTRA medical storage key');
  log(medical.journals[0],2000,2);
  const price=rows('Interchange','personal')[0];
  assert.equal(price.room.test.mean,687465); assert.equal(price.personal.history.mean,1000);
  assert.ok(maps.some(m=>keyLootRoomId(m.id,[key])===low.journals[0].id));
});

test('archived reports remain readable without edit controls, hazardous route assumptions withhold net, and large entered totals are represented exactly',()=>{
  const large=Number.MAX_SAFE_INTEGER;
  const histories=keyLootHistory([raw('x',large,large),raw('y',3,2)],'regular');
  const h=histories.get(room);
  assert.equal(h.gross,BigInt(large)+3n); assert.equal(h.openings,BigInt(large)+2n);
  const html=lootJournal({esc:String,readOnly:true,update(){throw Error('Archive is read-only');}},{
    journals:[{id:room,map:'Shoreline',name:'Room 123',history:h,net:null}],
  });
  assert.match(html,/9,007,199,254,740,994 total/);
  assert.doesNotMatch(html,/<form|Delete entry|Save changes/);
  const app=market('seasonal');
  const red=app.rows('The Lab').find(r=>r.item.name==='TerraGroup Labs keycard (Red)');
  app.log(red.journals[0],1000000);
  const report=app.rows('The Lab','personal-net')[0].personal;
  assert.equal(report.net,null); assert.match(report.netReason,/separately keyed/);
});

test('other uses of the universal utility key do not inherit the 328 suite ledger or its projected after-cost result',()=>{
  const app=market('regular');
  const utility=app.rows('Shoreline').find(r=>r.item.name==='Health Resort universal utility room key');
  const [suite,other]=utility.journals;
  assert.notEqual(suite.id,other.id);
  app.log(other,123);
  const own=app.rows(null,'personal')[0];
  assert.equal(own.journals[0].name,other.name);
  assert.equal(own.room,null);
  assert.equal(own.personal.net,null);
  const east328=app.rows('Shoreline').find(r=>r.item.name.includes('east wing room 328'));
  assert.equal(east328.journals[0].history,undefined);
});

test('PvE unlisted keys remain unassigned until a player records an exact map, separate from each variant and future verified room',()=>{
  const app=market('pve'),id='63a39ddda3a2b32b5f6e007a';
  const low=app.maps.find(m=>m.name==='Ground Zero'),high=app.maps.find(m=>m.name==='Ground Zero 21+');
  assert.deepEqual(app.rows(null).filter(r=>r.canReport).map(r=>r.item.id).sort(),[
    id,'63a39e6acd6db0635c1975fe','63a39e5b234195315d4020bf','6582dc63cafcd9485374dbc5',
  ].sort());
  assert.equal(app.rows(low).some(r=>r.item.id===id),false);
  const target=reportedLootRoomId(high.id,id);
  app.log({id:target},45000,2);
  assert.equal(app.rows(low).some(r=>r.item.id===id),false);
  const scoped=app.rows(high,'personal-net'),all=app.rows(null,'personal');
  assert.equal(scoped.length,1); assert.equal(all.length,1);
  assert.equal(scoped[0].personal.id,target);
  assert.equal(all[0].personal.map,high.name);
  assert.equal(all[0].personal.history.mean,22500);
  assert.equal(all[0].personal.net,null);
  assert.equal(all[0].personal.reported,true);
  assert.deepEqual(all[0].locations,[]);
  assert.deepEqual(normalizeKeyLootRuns(app.state.keyLootRuns,'regular'),[]);
  assert.equal(save({},{...raw('invalid',1),type:'add',room:reportedLootRoomId(low.id,'67c031b79320f644db06f456')}),null);
  const first=app.state.keyLootRuns[0];
  const edit={...first,type:'edit',previousRoom:first.room,previousGross:first.gross,previousOpenings:first.openings,room:reportedLootRoomId(low.id,id)};
  assert.equal(changeKeyLootRun(app.state,'pve',null,{...edit,room:low.id+'/'+id}),null);
  const moved=changeKeyLootRun(app.state,'pve',null,edit);
  assert.equal(moved.keyLootRuns.length,1);
  assert.equal(moved.keyLootRuns[0].room,edit.room);
  assert.equal(changeKeyLootRun(moved,'pve',null,{...edit,type:'delete',room:first.room}),null);
  high.locks.push({id:'later-survey',keyId:id,lockType:'door'});
  const later=app.rows(high).find(r=>r.item.id===id);
  assert.ok(later.journals.some(j=>j.reported && j.history.mean===22500 && j.net===null));
  assert.ok(later.journals.some(j=>!j.reported && !j.history));
});
