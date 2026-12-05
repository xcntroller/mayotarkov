import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { planSweep, renderSweep, bindSweep, sweepSupplies, sweepAccess } from '../src/sweep.js';
import { icon } from '../src/ui.js';
import { objectiveAccessOptions } from '../src/quest-access.js';

const snapshot = async mode => JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot' + (mode === 'regular' ? '' : '-' + mode) + '.json.gz',import.meta.url))));
function selected(data, slug, map, completed = []) {
  const q = data.quests.find(q => q.slug === slug);
  assert.ok(q,slug);
  const state = {level:10,completedObjectives:{[q.id]:completed}};
  const ctx = {data:{...data,quests:[q]},state,mode:data.source.mode,availability:new Map([[q.id,{status:'active'}]]),icon};
  const plan = planSweep(ctx,false).plans.find(p => p.map === map);
  assert.ok(plan,slug + ' on ' + map);
  return {ctx,q,plan,kit:sweepSupplies(plan,state)};
}
const names = (data,group) => group.ids.map(id=>data.items.find(i=>i.id===id)?.name);
const collectNames = (data,groups) => groups.map(group=>[group.count,group.name || names(data,group).join(' or ')]);
const questRow = (q,o) => ({q,o,pickups:[],forbidden:new Set(),exit:[]});

test('native mode-specific plans pack exact marker, jammer, food and drink quantities', async () => {
  for (const mode of ['regular','pve','seasonal']) {
    const data = await snapshot(mode);
    const signals = selected(data,'signal-part-3','Shoreline');
    assert.deepEqual(collectNames(data,signals.kit.pack),[[3,'Signal Jammer']]);
    const oneDone = selected(data,'signal-part-3','Shoreline',[signals.plan.rows[0].o.id]);
    assert.deepEqual(collectNames(data,oneDone.kit.pack),[[2,'Signal Jammer']]);
    assert.deepEqual(collectNames(data,selected(data,'a-fuel-matter','Reserve').kit.pack),[[2,'MS2000 Marker']]);
    const woods = selected(data,'the-survivalist-path-thrifty','Woods');
    assert.deepEqual(collectNames(data,woods.kit.pack).sort(),[[2,'Bottle of water (0.6L)'],[2,'Iskra ration pack']]);
  }
});

test('all modes retain real access alternatives, sequential keys and optional objectives on their assigned map', async () => {
  for (const mode of ['regular','pve','seasonal']) {
    const data = await snapshot(mode);
    const cargo = selected(data,'cargo-x','Shoreline');
    assert.equal(cargo.kit.keys.length,1);
    assert.deepEqual(names(data,cargo.kit.keys[0]).sort(),['Health Resort east wing room 306 key','Health Resort east wing room 308 key']);
    assert.equal(cargo.kit.pack.length,0);
    assert.equal(cargo.kit.collect[0].name,'Toughbook reinforced laptop');
    const provocation = selected(data,'provocation','Interchange');
    assert.equal(provocation.kit.keys.length,4);
    assert.ok(provocation.kit.keys.every(g=>g.ids.length===1));
    const gate = selected(data,'shaking-up-the-teller-usec','Customs');
    assert.deepEqual(names(data,gate.kit.keys[0]),['Dorm room 203 key']);
    assert.deepEqual(names(data,gate.kit.optional[0]),['Dorm room 214 key']);
    assert.equal(gate.kit.references.length,0);
    const done = gate.q.objectives.filter(o=>o.optional).map(o=>o.id);
    assert.equal(selected(data,gate.q.slug,'Customs',done).kit.optional.length,0);
    const customs = selected(data,'delivery-from-the-past','Customs');
    const factory = selected(data,'delivery-from-the-past','Factory',[customs.plan.rows[0].o.id]);
    assert.equal(factory.kit.keys.length,0); assert.equal(factory.kit.references.length,0);
    assert.deepEqual(collectNames(data,factory.kit.pack),[[1,'Secure Folder 0022']]);
    const mole = selected(data,'saving-the-mole','Ground Zero');
    assert.equal(mole.kit.keys.length,0); assert.equal(mole.kit.optional.length,1);
    assert.deepEqual(names(data,mole.kit.optional[0]),['TerraGroup science office key']);
    assert.deepEqual(collectNames(data,mole.kit.collect),[[1,"TerraGroup scientist's hard drive"]]);
    assert.equal(objectiveAccessOptions(mole.q,mole.plan.rows[0].o,'Woods').length,0);
  }
});

test('uses one count for an allowed pool and keeps collected items apart from brought consumables or reusable tools', () => {
  const item = (role,ids,count,extra={}) => ({role,itemIds:ids,count,...extra});
  const objectives = [
    {id:'a',itemNeeds:[item('quest-find',['file'],1,{batchId:'story/1',questItemName:'File'})]},
    {id:'b',itemNeeds:[item('quest-plant',['file'],1,{batchId:'story/1',questItemName:'File'})]},
    {id:'c',itemNeeds:[item('plant',['tea','coffee'],2,{foundInRaid:true,minDurability:75})]},
    {id:'d',itemNeeds:[item('plant',['coffee','tea'],1,{foundInRaid:true,minDurability:75})]},
    {id:'e',itemNeeds:[item('use',['tool'],1,{consumed:false})]}, {id:'f',itemNeeds:[item('use',['tool'],1,{consumed:false})]},
    {id:'g',itemNeeds:[item('use',['tool'],1,{consumed:true})]}, {id:'h',itemNeeds:[item('use',['a','b'],2)]}
  ];
  const q={id:'q',name:'Chapter',objectives};
  const plan={map:'Woods',rows:objectives.map(o=>questRow(q,o))};
  const kit=sweepSupplies(plan);
  assert.equal(kit.collect.length,1); assert.ok(kit.collect[0].shared); assert.equal(kit.collect[0].count,1);
  assert.ok(kit.pack.every(g=>!g.ids.includes('file')));
  const alternatives = kit.pack.find(g=>g.ids.includes('coffee'));
  assert.equal(alternatives.count,3); assert.equal(alternatives.ids.length,2);
  assert.deepEqual(alternatives.rules,['Found in raid required','At least 75% durability']);
  assert.deepEqual(kit.pack.filter(g=>g.ids.includes('tool')).map(g=>[g.unit,g.count]),[['reusable',1],['units',1]]);
  assert.equal(kit.pack.find(g=>g.ids.includes('b')).unit,'uses');
});

test('untied whole-task key references have no fabricated group and already-covered access options need no extra key', () => {
  const objectives=[
    {id:'one',maps:['Woods'],raid:{keyGroups:[['a'],['a','b']]}},
    {id:'outside',maps:['Customs'],raid:{keyGroups:[['c']]}},
    {id:'optional',maps:['Woods'],optional:true,raid:{keyGroups:[['a','d']]}}
  ];
  const q={id:'q',name:'Task',objectives,neededKeys:[{map:'Woods',itemIds:['a','b','c','d','unassigned']},{map:'Customs',itemIds:['another']}]};
  const kit=sweepSupplies({map:'Woods',rows:[questRow(q,objectives[0])]});
  assert.deepEqual(kit.keys.map(g=>g.ids),[['a']]); assert.equal(kit.optional.length,0);
  assert.deepEqual(kit.references.map(g=>g.ids),[['unassigned']]);
});

test('the sweep packs and collects only the remaining units of a partially completed raid step', () => {
  const objectives=[
    {id:'place',type:'plantItem',count:3,itemNeeds:[{role:'plant',itemIds:['tea'],count:3}]},
    {id:'find',type:'findItem',count:5,itemNeeds:[{role:'find',itemIds:['file'],count:5}]},
  ];
  const q={id:'q',kind:'side',name:'Supplies',objectives};
  const plan={map:'Woods',rows:objectives.map(o=>questRow(q,o))};
  const kit=sweepSupplies(plan,{objectiveCounts:{q:{place:1,find:4}}});
  assert.equal(kit.pack[0].count,2);
  assert.equal(kit.collect[0].count,1);
});

test('the checklist opens actual item details and hydrates the selected extract by its internal ID', async t => {
  const load = await snapshot('pve');
  const view=selected(load,'burning-rubber','Ground Zero');
  const map={id:'gz',name:'Ground Zero',accessKeys:[],extracts:[
    {nameKey:'Other',name:'Police Cordon V-Ex',transfer:{itemId:'wrong',count:1}},
    {nameKey:'Sandbox_VExit',name:'Police Cordon V-Ex',transfer:{itemId:'5449016a4bdc2d6f028b456f',count:5000}}]};
  assert.equal(sweepAccess(view.plan,map).exit.transfer.count,5000);
  assert.equal(sweepAccess(view.plan,{...map,name:'Ground Zero 21+'}).exit,undefined);
  const window=new Window(),root=window.document.body, visits=[];
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({mode:'pve',maps:[map]})}));
  view.ctx.openItem=id=>visits.push(id);
  root.innerHTML=renderSweep(view.ctx);bindSweep(view.ctx,root);
  await new Promise(resolve=>setTimeout(resolve,0));
  const section=root.querySelector('[data-sweep-group="access"]');
  assert.match(section.textContent,/5,000 × Roubles/);
  assert.match(section.textContent,/Scav karma/);
  let shared;
  t.mock.method(window.navigator.clipboard,'writeText',async value=>{shared=value;});
  root.querySelector('[data-copy-raid-checklist]').click();
  await Promise.resolve();
  assert.match(shared,/Entry and extraction[\s\S]*5,000 × Roubles/);
  assert.match(shared,/Police Cordon V-Ex/);
  assert.doesNotMatch(shared,/Verify entry and extraction requirements/);
  section.querySelector('[data-sweep-item]').click();
  assert.deepEqual(visits,['5449016a4bdc2d6f028b456f']);
});

test('the shipped atlases match the extraction fare to mode and Ground Zero level bracket', async () => {
  for (const mode of ['regular','pve','seasonal']) {
    const data = await snapshot(mode);
    const atlas = JSON.parse(await readFile(new URL('../public/data/quest-maps' + (mode === 'regular' ? '' : '-' + mode) + '.json',import.meta.url)));
    const starter = selected(data,'burning-rubber','Ground Zero');
    for (const [level,mapName] of [[10,'Ground Zero'],[22,'Ground Zero 21+']]) {
      starter.ctx.state.level = level;
      const plan = planSweep(starter.ctx,false).plans.find(p => p.map === mapName);
      const map = atlas.maps.find(m => m.name === mapName);
      const {exit} = sweepAccess(plan,map);
      assert.equal(exit.nameKey,'Sandbox_VExit');
      assert.deepEqual(exit.transfer,{itemId:'5449016a4bdc2d6f028b456f',count:mode === 'pve' ? 5000 : 20000});
    }
  }
});

test('packing a row survives rendering the same plan and does not change character objectives', async t => {
  const data = await snapshot('regular');
  const {ctx} = selected(data,'signal-part-3','Shoreline');
  const window = new Window(),root = window.document.body;
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  const draw=()=>{root.innerHTML=renderSweep(ctx); bindSweep(ctx,root);}; draw();
  const packed = root.querySelector('[data-sweep-group="pack"] input');
  assert.match(packed.getAttribute('aria-label'),/3 × Signal Jammer/);
  packed.click(); draw();
  assert.ok(root.querySelector('[data-sweep-group="pack"] input').checked);
  assert.deepEqual(Object.values(ctx.state.completedObjectives),[[]]);
  ctx.state.completedObjectives[ctx.data.quests[0].id]=[ctx.data.quests[0].objectives.find(o=>o.type==='mark').id]; draw();
  assert.equal(root.querySelector('[data-sweep-group="pack"] input').checked,false);
});
