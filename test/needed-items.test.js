import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { collectNeededItems, groupNeededItems, renderNeededItems, bindNeededItems } from '../src/needed-items.js';
import { esc, icon } from '../src/ui.js';
import { withTaskCatalog } from '../src/task-catalog.js';

const salewa = {id:'salewa', name:'Salewa first aid kit', shortName:'Salewa', category:'Medkits'};
const bandage = {id:'bandage', name:'Aseptic bandage', shortName:'Bandage'};
const marker = {id:'marker', name:'MS2000 Marker', shortName:'Marker'};
const objective = (id, description, itemId, count, role, fir, extra={}, rule={}) => ({
  id, description, itemNeeds:[{itemIds:Array.isArray(itemId) ? itemId : [itemId],count,role,foundInRaid:fir,...rule}],...extra
});
const shortage = {id:'shortage',kind:'side',name:'Shortage',trader:'Therapist',objectives:[
  objective('find','Find three Salewa kits in raid','salewa',3,'find',true),
  objective('give','Hand the kits to Therapist','salewa',3,'handover',true)
]};
const supplies = {id:'supplies',kind:'side',name:'Field supplies',objectives:[
  objective('give','Hand over 2 kits','salewa',2,'handover',false),
  objective('place1','Mark the first tanker','marker',1,'marker',false),
  objective('place2','Mark the second tanker','marker',1,'marker',false),
  objective('choice','Deliver 2 of the listed supplies',['bandage','salewa'],2,'handover',null,{},{groupLabel:'Medical supplies'})
]};
const chapter = {id:'chapter',kind:'story',name:'Tour test',branching:true,objectives:[
  objective('find','Retrieve the case',[],1,'quest-find',null,{sourceQuestId:'one'},{batchId:'case',questItemName:'Sealed case'}),
  objective('give','Deliver the case',[],1,'quest-handover',null,{sourceQuestId:'two'},{batchId:'case',questItemName:'Sealed case'}),
  objective('a','Hand over one marker','marker',1,'handover',null,{endingId:'a',section:'Savior ending'}),
  objective('b','Hand over two markers','marker',2,'handover',null,{endingId:'b',section:'Fallen ending'})
]};
const data = {items:[salewa,bandage,marker],quests:[shortage,supplies,chapter],source:{mode:'regular'}};
function groups(state={}, filters={}, catalog=data) {
  return groupNeededItems(collectNeededItems(catalog,state),filters);
}
const item = (g,id) => g.find(row => row.options.length === 1 && row.options[0].id === id);

test('one find and handover batch survives finding it and is settled by recorded delivery', () => {
  const before = item(groups(),'salewa');
  assert.equal(before.required,5);
  assert.deepEqual(before.fir, new Set(['required','unrestricted']));
  assert.equal(before.rows.length,2);
  assert.equal(before.rows.find(row=> row.quest.id === shortage.id).steps.length,2);
  assert.equal(item(groups({completedObjectives:{shortage:['find']}}),'salewa').required,5);
  assert.equal(item(groups({completedObjectives:{shortage:['give']}}),'salewa').required,2);
  assert.equal(item(groups({completedQuests:['supplies']}),'salewa').required,3);
  assert.equal(item(groups({failedQuests:['shortage']}),'salewa').required,2);
});

test('same item groups quantities across quests and keeps conditionals and alternative choices separate', () => {
  const all = groups();
  const markers = item(all,'marker');
  assert.equal(markers.required,2);
  assert.equal(markers.conditional,2);
  assert.equal(markers.rows.length,4);
  assert.deepEqual(markers.rows.filter(r => r.quest.id === 'chapter').map(r => r.conditional),['Savior ending','Fallen ending']);
  const options = all.find(g => g.name === 'Medical supplies');
  assert.equal(options.required,2);
  assert.deepEqual(options.options.map(o => o.id),['bandage','salewa']);
  // A candidate in an alternative pool does not increase its individual guaranteed demand.
  assert.equal(item(all,'salewa').required,5);
  assert.equal(item(all,'bandage'),undefined);
  assert.equal(groups({},{search:'Salewa'})[0].name,salewa.name);
});

test('particular story items can span subquests, preserve unknown FiR, and disappear when a chapter closes', () => {
  const needs = groups({},{kind:'story'});
  const c = needs.find(g => g.name === 'Sealed case');
  assert.equal(c.rows.length,1);
  assert.equal(c.rows[0].count,1);
  assert.equal(c.rows[0].fir,'unknown');
  assert.equal(c.rows[0].steps.length,2);
  assert.equal(groups({completedQuests:['chapter']},{kind:'story'}).length,0);
  assert.equal(groups({failedQuests:['chapter']},{kind:'story'}).length,0);
  assert.equal(groups({completedObjectives:{chapter:['give']}},{kind:'story'}).some(g => g.name === 'Sealed case'),false);
});

test('optional FiR collection and reusable gear preserve the actual handover and use rules', () => {
  const q = {id:'route',kind:'story',name:'Route',branching:true,objectives:[
    objective('collect','Find in raid','bandage',5,'find',true,{optional:true},{batchId:'tags'}),
    objective('deliver','Hand over','bandage',5,'handover',false,{},{batchId:'tags'}),
    objective('find-radio','Find radio','marker',1,'find',null,{},{batchId:'radio',consumed:false}),
    objective('use-radio','Use radio','marker',1,'use',null,{},{batchId:'radio',consumed:false}),
    objective('second-use','Use radio again','marker',1,'use',null,{},{consumed:false})]};
  const catalog = {items:data.items,quests:[q]};
  const rows = groups({}, {}, catalog);
  assert.equal(item(rows,'bandage').required,5);
  assert.deepEqual([...item(rows,'bandage').fir],['unrestricted']);
  const after = item(groups({completedObjectives:{route:['deliver']}},{},catalog),'bandage');
  assert.equal(after.required,0); assert.equal(after.conditional,1); assert.deepEqual([...after.fir],['required']);
  assert.equal(item(rows,'marker').reusable,1); assert.equal(item(rows,'marker').required,0);
  assert.equal(item(rows,'marker').rows.length,2);
});

test('one chapter can satisfy the other chapter’s verified shared placement', () => {
  const rule = {batchId:'story-shared/plant',condition:'If the other chapter has not placed it'};
  const one = {id:'one',name:'One',kind:'story',objectives:[objective('plant1','Place device','marker',1,'plant',null,{},rule)]};
  const two = {id:'two',name:'Two',kind:'story',objectives:[objective('plant2','Place device','marker',1,'plant',null,{},rule)]};
  const catalog = {items:data.items,quests:[one,two]}, group = groups({}, {}, catalog)[0];
  assert.equal(group.quests.size,2); assert.equal(group.conditional,1); assert.equal(group.conditionalCount,1);
  assert.equal(groups({completedObjectives:{two:['plant2']}},{},catalog).length,0);
  assert.equal(groups({completedQuests:['two']},{},catalog).length,1);
});

test('filters quest state, type and per-requirement FiR before summing and skips incompatible branches', () => {
  assert.equal(item(groups({},{fir:'required'}),'salewa').required,3);
  assert.equal(item(groups({},{fir:'unrestricted'}),'salewa').required,2);
  assert.equal(item(groups({},{kind:'story'}),'marker').rows.length,2);
  assert.equal(item(groups({activeQuests:['shortage']},{scope:'active'}),'salewa').required,3);
  assert.equal(item(groups({trackedQuests:['supplies']},{scope:'tracked'}),'salewa').required,2);
  const x = {...supplies,id:'choice',gates:{excludes:[{id:'other',statuses:['complete']}]}};
  const faction = {...shortage,id:'faction',faction:'BEAR'};
  const later = {...shortage,id:'later',requirements:[{id:'other',statuses:['failed']}]};
  const downstream = {...supplies,id:'downstream',requirements:[{id:'choice',statuses:['complete']}]};
  const catalog = {items:data.items,quests:[x,faction,later,downstream]};
  assert.equal(groups({faction:'USEC',completedQuests:['other']},{},catalog).length,0);
  assert.ok(groups({faction:'USEC'},{},catalog).every(g => !g.required));
});

test('preserves differing durability conditions, dogtag restrictions, and independent deliveries', () => {
  const q = {id:'q',name:'Q',objectives:[
    objective('f','Find used kits','salewa',2,'find',false,{},{maxDurability:60}),
    objective('g','Turn in fresh kits','salewa',2,'handover',false,{},{minDurability:90}),
    objective('d','Turn in tags','bandage',1,'handover',false,{},{dogTagLevel:30})]};
  const rows = groups({}, {}, {items:data.items,quests:[q]});
  assert.equal(item(rows,'salewa').required,4);
  assert.deepEqual(item(rows,'salewa').rows.map(r=>r.restrictions),[['At most 60% durability'],['At least 90% durability']]);
  assert.deepEqual(item(rows,'bandage').rows[0].restrictions,['Dogtag level 30+']);
});

test('item ledger supports search, FiR filtering, accessible expansion and links to the item and quest', () => {
  const window = new Window(), root = window.document.body, visited = [];
  const ctx = {data,state:{},mode:'ledger-test',esc,icon,openQuest:id=>visited.push('quest/'+id),openItem:id=>visited.push('item/'+id)};
  root.innerHTML = renderNeededItems(ctx); bindNeededItems(ctx,root);
  const input = root.querySelector('[data-ni-filter="search"]');
  input.value = 'Salewa'; input.dispatchEvent(new window.Event('input',{bubbles:true}));
  const rule = root.querySelector('[data-ni-filter="fir"]');
  rule.value = 'required'; rule.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(root.querySelectorAll('.ni-record').length,1);
  root.querySelector('[data-ni-expand]').click();
  assert.equal(root.querySelector('[data-ni-expand]').getAttribute('aria-expanded'),'true');
  assert.match(root.querySelector('.ni-breakdown').textContent,/Find three Salewa kits in raid/);
  root.querySelector('[data-ni-quest]').click(); root.querySelector('[data-ni-item]').click();
  assert.deepEqual(visited,['quest/shortage','item/salewa']);
  input.value = 'No match'; input.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.ok(root.querySelector('[data-ni-clear]')); root.querySelector('[data-ni-clear]').click();
  assert.equal(input.value,''); assert.equal(rule.value,'all'); assert.ok(root.querySelectorAll('.ni-record').length>1);
});

test('large choice pools open a limited set of buttons and let the player find any eligible item', () => {
  const items = Array.from({length:42},(_,i) => ({id:'med'+i,name:'Medicine '+String(i).padStart(2,'0')}));
  const q = {id:'aid',name:'Aid',objectives:[objective('give','Hand over any 3 medicines',items.map(i=>i.id),3,'handover',true)]};
  const window = new Window(), root = window.document.body;
  const ctx = {data:{items,quests:[q]},state:{},mode:'choice-test',esc,icon};
  root.innerHTML = renderNeededItems(ctx); bindNeededItems(ctx,root); root.querySelector('[data-ni-expand]').click();
  assert.equal(root.querySelectorAll('[data-ni-item]').length,20);
  root.querySelector('[data-ni-more]').click();
  assert.equal(root.querySelectorAll('[data-ni-item]').length,40);
  const input = root.querySelector('[data-ni-option-search]');
  input.value = 'Medicine 41'; input.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(root.querySelectorAll('[data-ni-item]').length,1);
  assert.equal(root.querySelector('[data-ni-item]').dataset.niItem,'med41');
  assert.equal(root.querySelector('.ni-total').textContent,'3');
});

test('the three bundled character catalogs include real side supplies and reviewed story batches', async () => {
  const reference = JSON.parse(await readFile(new URL('../src/story-chapters.json', import.meta.url)));
  for (const suffix of ['', '-pve', '-seasonal']) {
    const raw = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot' + suffix + '.json.gz',import.meta.url))));
    const catalog = withTaskCatalog(raw,reference);
    const rows = collectNeededItems(catalog,{});
    assert.ok(rows.every(r => r.options.every(o => o.name && (!o.unlisted || r.need.questItemName))));
    assert.equal(new Set(rows.filter(r => r.quest.kind === 'story').map(r => r.quest.id)).size,reference.chapters.length);
    const shortage = rows.filter(r => r.quest.name === 'Shortage');
    assert.equal(shortage.length,1); assert.equal(shortage[0].count,3); assert.equal(shortage[0].fir,'required');
    const choice = rows.find(r => r.quest.name === 'First in Line' && r.options.length > 1);
    assert.equal(choice.count,3); assert.equal(choice.fir,'required');
    const disk = rows.find(r => r.quest.name === 'Saving the Mole' && r.need.role === 'quest-handover');
    assert.equal(disk.steps.length,2); assert.equal(disk.count,1);
    const dogtags = rows.find(r => r.quest.name === 'Tour' && r.need.groupLabel === 'PMC dogtags');
    assert.equal(dogtags.fir,'unrestricted'); assert.equal(dogtags.count,5);
    assert.ok(dogtags.steps.some(s => s.need.foundInRaid && s.objective.optional));
    const kits = rows.find(r => r.quest.name === 'Falling Skies' && r.options[0].name === 'Toolset');
    assert.equal(kits.count,2); assert.equal(kits.fir,'required'); assert.equal(kits.conditional,'');
    const shared = rows.filter(r => r.need.batchId === 'story-shared/lab-server-hacking-device');
    assert.equal(shared.length,2);
    const group = groupNeededItems(shared)[0];
    assert.equal(group.conditionalCount,1); assert.equal(group.conditional,1); assert.equal(group.quests.size,2);
    assert.equal(collectNeededItems(catalog,{completedObjectives:{[shared[0].quest.id]:[shared[0].objective.id]}}).some(
      r => r.need.batchId === shared[0].need.batchId),false);
  }
});
