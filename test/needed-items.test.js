import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { collectNeededItems, groupNeededItems, renderNeededItems, bindNeededItems } from '../src/needed-items.js';
import { esc, icon } from '../src/ui.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { questAvailability } from '../src/availability.js';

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

test('partial collection and handover remain one batch, with only the undelivered quantity outstanding', () => {
  const state = {objectiveCounts:{shortage:{find:2,give:1}}};
  const group = item(groups(state,{}, {...data,quests:[shortage]}),'salewa');
  assert.equal(group.required,2);
  assert.equal(group.rows.length,1);
  assert.deepEqual(group.rows[0].steps.map(step => [step.need.role,step.count]),[['handover',2],['find',1]]);
});

test('supplies for an acceptance-gated offer stay on the list after the prerequisite is handed in', () => {
  const first = {...shortage,id:'first',objectives:[],gates:{minimumLevel:1}};
  const later = {...shortage,id:'later',gates:{minimumLevel:1},requirements:[{id:'first',statuses:['active']}]};
  const catalog = {...data,quests:[first,later]};
  assert.equal(item(groups({completedQuests:['first']},{},catalog),'salewa').required,3);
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
  assert.deepEqual(c.fir, new Set(['quest']));
  assert.ok(groups({},{fir:'quest'}).some(g => g.name === 'Sealed case'));
  assert.ok(!groups({},{fir:'unknown'}).some(g => g.name === 'Sealed case'));
  assert.ok(groups({},{fir:'unknown'}).some(g => g.rows.some(r => r.need.role === 'handover')));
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
    const rows = collectNeededItems(catalog,{}).filter(row => row.quest);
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

test('the three construction catalogues use the recorded level, edition baseline and mode-specific FiR rule', async () => {
  for (const suffix of ['', '-pve', '-seasonal']) {
    const raw = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot' + suffix + '.json.gz',import.meta.url))));
    const catalog = withHideoutCatalog(raw);
    const station = slug => catalog.hideoutStations.find(s => s.slug === slug).id;
    const bench = station('workbench'), stash = station('stash'), circle = station('cultist-circle');
    const base = {edition:'standard',hideoutLevels:{[bench]:1}};
    const rows = collectNeededItems(catalog, base);
    const workbench = groupNeededItems(rows, {kind:'hideout',station:bench,scope:'next'});
    assert.equal(workbench.length,5);
    assert.ok(workbench.every(g => g.rows.every(r => r.level === 2 && r.next)));
    const kits = workbench.find(g => g.name === 'Toolset');
    assert.equal(kits.required,3, 'Toolset is a consumed construction material even though its item category is Tools');
    assert.equal(kits.reusable,0);
    const elite = groupNeededItems(rows,{kind:'hideout',station:bench,search:'Pliers Elite'})[0];
    assert.equal(elite.required,2);
    assert.deepEqual([...elite.fir], [suffix === '-seasonal' ? 'unrestricted' : 'required']);
    assert.ok(rows.some(r => r.station?.id === stash && r.level === 2 && r.next));
    assert.ok(rows.some(r => r.station?.id === circle && r.next));
    const upgraded = collectNeededItems(catalog,{edition:'unheard',hideoutLevels:{[bench]:2}});
    assert.ok(!upgraded.some(r => [stash,circle].includes(r.station?.id)));
    assert.ok(upgraded.some(r => r.station?.id === bench && r.level === 3 && r.next));
    const corrected = collectNeededItems(catalog,{edition:'unheard',hideoutLevels:{[stash]:2}});
    assert.ok(corrected.some(r => r.station?.id === stash && r.level === 3 && r.next));
    assert.ok(!corrected.some(r => r.station?.id === stash && r.level < 3));
  }
});

const roubles = {id:'roubles', name:'Roubles', category:'Money'};
const material = (itemId,count,foundInRaid,extra={}) => ({id:itemId,itemId,count,foundInRaid,...extra});
const depot = {id:'depot',name:'Depot',slug:'depot',levels:[
  {level:1,itemRequirements:[material('salewa',2,false),material('roubles',1000,false),material('bandage',2,false,{consumed:false})]},
  {level:2,itemRequirements:[material('salewa',4,true),material('bandage',1,false,{consumed:false})]},
]};
const storage = {id:'storage',name:'Storage',slug:'storage',levels:[{level:1,itemRequirements:[material('salewa',1,null)]}]};
const combined = {...data, items:[...data.items,roubles], hideoutStations:[depot,storage]};

test('a shared quest and construction item shows quantities by source, level, usage, and FiR', () => {
  const rows = collectNeededItems(combined,{});
  const all = item(groupNeededItems(rows),'salewa');
  assert.equal(all.required,12);
  assert.deepEqual([...all.upgrades],['depot/1','depot/2','storage/1']);
  assert.deepEqual(all.quests,new Set(['shortage','supplies']));
  assert.equal(item(groupNeededItems(rows,{kind:'quests'}),'salewa').required,5);
  assert.equal(item(groupNeededItems(rows,{kind:'hideout'}),'salewa').required,7);
  assert.equal(item(groupNeededItems(rows,{scope:'next'}),'salewa').required,3);
  assert.equal(item(groupNeededItems(rows,{kind:'hideout',fir:'unknown'}),'salewa').required,1);
  assert.equal(item(groupNeededItems(rows,{search:'Depot level 2'}),'salewa').required,4);
  const updated = collectNeededItems(combined,{hideoutLevels:{depot:1},completedQuests:['supplies']});
  assert.equal(item(groupNeededItems(updated),'salewa').required,8);
  assert.equal(item(groupNeededItems(updated,{kind:'hideout',station:'depot',scope:'next'}),'salewa').required,4);
  const tools = item(groupNeededItems(rows,{kind:'hideout'}),'bandage');
  assert.equal(tools.required,0); assert.equal(tools.reusable,2);
});

test('edition-incompatible quest needs and their dependent quests are excluded, with uncertain entitlement kept conditional', () => {
  const gated = {...shortage,id:'666314b4d7f171c4c20226c3'};
  const followup = {...shortage,id:'later',requirements:[{id:gated.id,statuses:['complete']}]};
  const editionCatalog = {...combined, quests:[gated,followup]};
  assert.equal(groups({edition:'standard'},{kind:'quests'},editionCatalog).length,0);
  assert.equal(item(groups({edition:'edge-of-darkness'},{kind:'quests'},editionCatalog),'salewa').required,6);
  assert.equal(item(groups({edition:'unheard'},{kind:'quests'},editionCatalog),'salewa').conditional,2);
  assert.equal(item(groups({edition:'unheard',eodEntitlement:false},{},editionCatalog),'salewa').required,7);
});

test('Quality Standard uses the same EoD ownership evidence as its dossier when planning the US-version LEDX', async () => {
  const snapshot = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot.json.gz',import.meta.url))));
  const goodTimes = snapshot.quests.find(q => q.slug === 'the-good-times-part-1');
  const quality = snapshot.quests.find(q => q.slug === 'quality-standard');
  const airmail = snapshot.quests.find(q => q.slug === 'airmail');
  const catalog = {source:snapshot.source,items:snapshot.items,quests:[goodTimes,quality,airmail]};
  function compare(state, expected, proof) {
    const gate = questAvailability(catalog,state).get(quality.id).reasons.find(r => r.profileField === 'eodEntitlement');
    assert.equal(gate.state,expected);
    assert.equal(gate.evidenceLabel,proof);
    const demands = collectNeededItems(catalog,state).filter(r => r.quest.id === quality.id);
    if (expected === 'unmet') return assert.equal(demands.length,0);
    const [item] = groupNeededItems(demands);
    assert.equal(item.name,'LEDX Skin Transilluminator (US Version)');
    assert.equal(item.required,expected === 'met' ? 1 : 0);
    assert.equal(item.conditional,expected === 'unknown' ? 1 : 0);
  }
  compare({edition:'unheard',activeQuests:[goodTimes.id]},'met',goodTimes.name + ' · active');
  compare({edition:'unheard',completedQuests:[goodTimes.id]},'met',goodTimes.name + ' · completed');
  compare({edition:'unheard',trackedQuests:[goodTimes.id],failedQuests:[airmail.id]},'unknown');
  compare({edition:'unheard',eodEntitlement:false,activeQuests:[goodTimes.id]},'unmet');
  compare({edition:'standard',eodEntitlement:true,activeQuests:[goodTimes.id]},'unmet');
});

test('standalone ledger restores source links and stations, keeps edits on rerender, and links to the correct payment and upgrade', t => {
  const window = new Window(), root = window.document.body;
  t.after(() => window.happyDOM.close());
  let route;
  const ctx = {data:combined,state:{},mode:'hideout-ledger-test',esc,icon,neededItemsEntry:1,
    neededItemsParams:new URLSearchParams('source=hideout&station=depot&scope=next'),
    setNeededItemsParams(params) { route = params; }};
  const render = () => {root.innerHTML = renderNeededItems(ctx); bindNeededItems(ctx,root);};
  const field = name => root.querySelector(`[data-ni-filter="${name}"]`);
  function filter(name,value) {
    const el = field(name); el.value = value;
    el.dispatchEvent(new window.Event(name === 'search' ? 'input' : 'change',{bubbles:true}));
  }
  render();
  assert.equal(root.querySelector('h1').textContent,'Needed items');
  assert.equal(field('kind').value,'hideout'); assert.equal(field('station').value,'depot'); assert.equal(field('scope').value,'next');
  filter('search','Roubles'); root.querySelector('[data-ni-expand]').click();
  assert.equal(root.querySelector('.ni-upgrade [data-ni-station]').getAttribute('href'),'#hideout?station=depot');
  assert.match(root.querySelector('.ni-upgrade').textContent,/Next upgrade[\s\S]*Depot · Level 1[\s\S]*1,000 ×[\s\S]*Construction payment/);
  assert.equal(root.querySelector('[data-ni-item]').dataset.niItem,'roubles');
  filter('search',''); filter('station','storage');
  assert.deepEqual(route,{source:'hideout',scope:'next',station:'storage'});
  render();
  assert.equal(field('station').value,'storage');
  filter('kind','quests');
  assert.ok(field('station').closest('label').hidden);
  assert.equal(field('scope').value,'all');
  assert.deepEqual(route,{source:'quests',scope:'all',station:''});
  ctx.neededItemsEntry = 2; ctx.neededItemsParams = new URLSearchParams();
  render();
  filter('search','Salewa'); root.querySelector('[data-ni-expand]').click();
  assert.match(root.querySelector('.ni-summary .ni-count').textContent,/2 quests · 3 upgrades/);
  assert.equal(root.querySelectorAll('[data-ni-station]').length,3);
  assert.equal(root.querySelectorAll('[data-ni-quest]').length,2);
});
