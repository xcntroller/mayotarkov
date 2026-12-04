import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { esc, icon } from '../src/ui.js';

async function setup(t, maps, quests, availability, query = '', items = [], mode = 'regular', seasonId) {
  const ui = await import('../src/maps.js?' + encodeURIComponent(t.name));
  t.mock.method(globalThis,'fetch',async () => ({ok:true,json:async () => ({maps,mode,seasonId})}));
  await ui.loadMaps(mode,seasonId);
  const window = new Window(), body = window.document.body;
  let params;
  let opened;
  const ctx = {data:{quests,items,source:{season:{id:seasonId}}}, mode, availability, esc, icon, mapEntry:1, mapParams:new URLSearchParams(query),
    state:{trackedQuests:quests.map(q => q.id),completedObjectives:{},completedQuests:[]},
    setMapParams:value => {params = value;}, openItem:id => {opened = id;}};
  function render() {body.innerHTML = ui.renderMaps(ctx); ui.bindMaps(ctx,body);}
  function navigate(query) {ctx.mapEntry++; ctx.mapParams = new URLSearchParams(query); render();}
  const find = selector => body.querySelector(selector);
  function select(key,value) {
    const field = find('[data-qm-select="' + key + '"]');
    field.value = value;
    field.dispatchEvent(new window.Event('change',{bubbles:true}));
  }
  render();
  return {body,ctx,ui,find,select,render,navigate,params:() => params,opened:() => opened};
}
const blank = {id:'g',slug:'ground-zero',name:'Ground Zero',baseFloor:'base',image:'/ground.svg',height:400,width:400,locations:[]};
const city = { ...blank,id:'city',slug:'streets-of-tarkov',name:'Streets of Tarkov' };

test('confirmation status hides quest map links, default map choice, polygons, pins, tracked rows and stale selection',async t => {
  const unconfirmed = {id:'chapter',kind:'story',name:'Unconfirmed chapter',objectives:[{id:'secret',description:'Unconfirmed shape'}]};
  const side = {id:'side',name:'Unconfirmed task',objectives:[{id:'hidden',description:'Unconfirmed pin'}]};
  const confirmed = {id:'known',name:'Confirmed task',objectives:[{id:'public',description:'Public pin'}]};
  const quests = [unconfirmed,side,confirmed];
  const availability = new Map(quests.map(q => [q.id,{status:q === confirmed ? 'blocked' : 'needs-confirmation'}]));
  const map = {...city, locations:[
    {questId:'chapter',objectiveId:'secret',x:10,y:15,vertices:[{x:10,y:10},{x:20,y:10},{x:10,y:20}]},
    {questId:'side',objectiveId:'hidden',x:40,y:40},
    {questId:'known',objectiveId:'public',x:40,y:40},
  ],unpositioned:[{questId:'side',objectiveId:'hidden'}]};
  const app = await setup(t,[blank,map],quests,availability,'quest=chapter');
  assert.equal(app.params().map,'ground-zero');
  assert.equal(app.params().quest,'');
  assert.equal(app.ui.hasQuestMap('chapter','regular',undefined,quests,availability),false);
  assert.equal(app.ui.hasQuestMap('known','regular',undefined,quests,availability),true);
  for (const scope of ['all','tracked']) {
    app.navigate('map=streets-of-tarkov&quest=side&scope=' + scope);
    assert.equal(app.params().quest,'');
    assert.doesNotMatch(app.body.textContent,/Unconfirmed/);
    assert.equal(app.find('[data-qm-area]'),null);
    assert.equal(app.find('[data-qm-pin]').getAttribute('aria-label'),'Confirmed task · Public pin');
    assert.equal(app.find('.qm-cluster'),null);
  }
  availability.set('chapter',{status:'active'});
  app.navigate('quest=chapter');
  assert.equal(app.params().map,map.slug);
  assert.ok(app.find('[data-qm-area].is-selected'));
  assert.ok(app.find('.qm-picked'));
  availability.set('chapter',{status:'needs-confirmation'});
  app.render();
  assert.equal(app.params().quest,'');
  assert.equal(app.find('.qm-picked'),null);
  assert.equal(app.find('[data-qm-area]'),null);
  assert.doesNotMatch(app.body.textContent,/Unconfirmed/);
  availability.set('side',{status:'completed'});
  app.render();
  assert.equal(app.find('[data-qm-quest="side"]'),null);
  app.find('[data-qm-scope="all"]').click();
  assert.match(app.find('[data-qm-quest="side"]').textContent,/Unconfirmed task/);
});

test('extracts and doors show their own keys, floor positions, source conditions and faction choices',async t => {
  const map = {...blank,floors:[{id:'base',name:'Ground',image:'/base.svg'},{id:'down',name:'Garage',image:'/garage.svg'}],
    accessKeys:['entry'],accessKeysMinPlayerLevel:21,extracts:[
      {id:'garage',name:'Garage exit',faction:'pmc',x:25,y:40,floorIds:['down'],conditions:['Drop your backpack.'],switchRequired:true,keyIds:['door'],sourceUrl:'https://example.test/exit'},
      {id:'car',name:'Vehicle',faction:'shared',x:52,y:20,floorIds:['base'],transfer:{itemId:'rub',count:5000}},
      {id:'off',name:'Scav checkpoint',faction:'scav'},
      {id:'unknown',name:'Surveyed exit',faction:null}
    ],locks:[{id:'d',keyId:'door',lockType:'door',needsPower:true,x:52,y:20,floorIds:['base']}]};
  const items = [{id:'entry',name:'Map entry card'},{id:'door',name:'Garage key'},{id:'rub',name:'Roubles'}];
  const app = await setup(t,[map],[],new Map(),'map=ground-zero&layer=extracts&faction=pmc',items);
  assert.equal(app.find('[data-qm-layer="extracts"]').getAttribute('aria-pressed'),'true');
  assert.match(app.body.textContent,/Listed map entry items from player level 21/);
  assert.match(app.body.textContent,/Drop your backpack/);
  assert.match(app.body.textContent,/switch must be activated/);
  assert.match(app.body.textContent,/Base payment · 5,000 Roubles/);
  assert.doesNotMatch(app.body.textContent,/Scav checkpoint|Surveyed exit/);
  assert.match(app.body.textContent,/1 exit has no published faction/);
  app.find('[data-qm-all-factions]').click();
  assert.match(app.body.textContent,/Surveyed exit/);
  assert.equal(app.find('[data-qm-select="faction"]').value,'all');
  app.select('faction','pmc');
  assert.equal(app.find('[data-qm-ref-pin]').getAttribute('aria-label'),'Extract · Vehicle');
  const garage = [...app.body.querySelectorAll('.qm-reference')].find(row => row.textContent.includes('Garage exit'));
  assert.equal(garage.querySelector('a').href,'https://example.test/exit');
  garage.querySelector('[data-qm-item]').click();
  assert.equal(app.opened(),'door');
  garage.querySelector('[data-qm-locate]').click();
  assert.equal(app.params().floor,'down');
  assert.equal(app.find('.qm-sheet img').getAttribute('src'),'/garage.svg');
  assert.equal(app.find('.qm-ref-pin.is-selected').getAttribute('aria-label'),'Extract · Garage exit');
  assert.ok(app.find('.qm-reference.is-selected').open);
  app.select('faction','scav');
  assert.equal(app.params().faction,'scav');
  assert.equal(app.find('.qm-reference.is-selected'),null);
  assert.doesNotMatch(app.body.textContent,/Garage exit/);
  const checkpoint = [...app.body.querySelectorAll('.qm-reference')].find(row => row.textContent.includes('Scav checkpoint'));
  assert.match(checkpoint.textContent,/No published position/);
  assert.equal(checkpoint.querySelector('[data-qm-locate]'),null);
  app.find('[data-qm-layer="locks"]').click();
  assert.equal(app.params().faction,'');
  assert.equal(app.params().layer,'locks');
  assert.match(app.body.textContent,/Unlock with Garage key/);
  assert.match(app.body.textContent,/Power must be on/);
  assert.doesNotMatch(app.body.textContent,/Scav checkpoint/);
  app.find('[data-qm-locate]').click();
  assert.equal(app.find('.qm-ref-pin.is-selected').getAttribute('aria-label'),'Locked door · Garage key');
  app.find('[data-qm-layer="objectives"]').click();
  assert.equal(app.params().layer,'');
  assert.equal(app.find('.qm-reference'),null);
});

test('map dossier distinguishes alternative objective keys, quantities, quest keys and story item uses',async t => {
  const items = ['a','b','c','other'].map(id => ({id,name:'Key ' + id,types:['keys']}));
  const quest = {id:'q',name:'Door check',neededKeys:[{map:'Ground Zero',itemIds:['a','b','c']},{map:'Customs',itemIds:['other']}],
    objectives:[{id:'pick',description:'Check the locked room',raid:{keyGroups:[['a','b'],['c']]},itemNeeds:[{itemIds:['a','b'],role:'use',count:2,consumed:true}]}]};
  const map = {...blank,locations:[{questId:'q',objectiveId:'pick',x:10,y:20}]};
  const app = await setup(t,[map],[quest],new Map([['q',{status:'active'}]]),'quest=q',items);
  const picked = app.find('.qm-picked');
  assert.match(picked.textContent,/2 × Key a or Key b/);
  assert.match(picked.textContent,/Consumed/);
  assert.match(picked.textContent,/Quest keys on Ground Zero/);
  assert.match(picked.textContent,/Key c/);
  assert.doesNotMatch(picked.textContent,/Key other/);
  assert.equal(app.find('[data-qm-objective] .qm-keys li:nth-child(2)').textContent,'Key c');
  app.find('[data-qm-item="b"]').click();
  assert.equal(app.opened(),'b');
});

test('co-located exits keep distinct faction details, click targets and keyboard focus', async t => {
  const common = {faction:'scav',x:52,y:20,floorIds:['base']};
  const map = {...blank,extracts:[
    {...common,id:'one',name:'North checkpoint',conditions:['Bring the pass.']},
    {...common,id:'two',name:'South checkpoint',faction:'pmc',conditions:['Turn on power.']}
  ]};
  const app = await setup(t,[map],[],new Map(),'layer=extracts');
  assert.equal(app.body.querySelectorAll('[data-qm-ref-pin]').length,1);
  assert.match(app.find('[data-qm-ref-pin]').getAttribute('aria-label'),/North checkpoint \/ South checkpoint/);
  app.find('[data-qm-ref-pin]').click();
  assert.match(app.find('.qm-reference.is-selected').textContent,/Bring the pass/);
  assert.equal(app.body.ownerDocument.activeElement,app.find('.qm-ref-pin.is-selected'));
  app.find('[data-qm-ref-pin]').click();
  assert.match(app.find('.qm-reference.is-selected').textContent,/Turn on power/);
  app.select('faction','scav');
  assert.equal(app.find('.qm-ref-pin small'), null);
  assert.doesNotMatch(app.find('.qm-reference-list').textContent,/South checkpoint/);
});

test('Cargo X shows either room key, Provocation lists both Kiba door keys, and Saving the Mole explains optional entry',async t => {
  const {maps} = JSON.parse(await readFile(new URL('../public/data/quest-maps.json',import.meta.url)));
  const data = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot.json.gz',import.meta.url))));
  const get = name => data.quests.find(q => q.name === name).id;
  const availability = new Map(['Cargo X','Provocation','Saving the Mole'].map(name => [get(name),{status:'active'}]));
  const app = await setup(t,maps,data.quests,availability,'quest=' + get('Cargo X'),data.items);
  const cargo = app.find('[data-qm-objective="5a28183186f774398675d127"] .qm-keys');
  assert.match(cargo.textContent,/room 306 key or Health Resort east wing room 308 key/);
  assert.equal(cargo.querySelectorAll('li').length,1);
  app.navigate('quest=' + get('Provocation'));
  const kiba = app.find('[data-qm-objective="639a77b97cb1a8023d49f683"] .qm-keys');
  assert.deepEqual([...kiba.querySelectorAll('li')].map(li=>li.textContent),['Kiba Arms outer door key','Kiba Arms inner grate door key']);
  app.navigate('quest=' + get('Saving the Mole'));
  const office = app.find('[data-qm-objective="6575a64d3fc09bdfb38b713d"] .qm-keys');
  assert.match(office.textContent,/Optional access/);
  assert.match(office.textContent,/TerraGroup science office key/);
  assert.match(office.textContent,/window from office 3/);
});

test('mode-specific extract panel resolves published Police Cordon payment, Factory keys and Customs RUAF coverage', async t => {
  for (const [mode,suffix] of [['regular',''],['pve','-pve'],['seasonal','-seasonal']]) {
    await t.test(mode,async t => {
      const atlas = JSON.parse(await readFile(new URL('../public/data/quest-maps' + suffix + '.json',import.meta.url)));
      const data = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot' + suffix + '.json.gz',import.meta.url))));
      const app = await setup(t,atlas.maps,[],new Map(),'map=ground-zero&layer=extracts&faction=pmc',data.items,mode,atlas.seasonId);
      const findByName = name => [...app.body.querySelectorAll('.qm-reference')].find(row => row.querySelector('summary strong').textContent === name);
      assert.match(findByName('Police Cordon V-Ex').textContent,mode === 'pve' ? /Base payment · 5,000 Roubles/ : /Base payment · 20,000 Roubles/);
      app.navigate('map=factory&layer=extracts');
      assert.match(findByName('Cellars').textContent,/Factory emergency exit key/);
      app.navigate('map=customs&layer=extracts');
      assert.equal(Boolean(findByName('RUAF Roadblock')),mode === 'pve');
      assert.match(findByName('ZB-1013').textContent,/power in Warehouse 4/);
      assert.match(findByName('ZB-1013').textContent,/Factory emergency exit key/);
      app.navigate('map=ground-zero&layer=locks');
      assert.match(app.find('.qm-reference-list').textContent,/Locked trunk/);
    });
  }
});

test('quest scopes filter pins, polygons, unplaced rows, and quest choices by the character’s evaluated statuses',async t => {
  const cases = [
    ['available','available'], ['running','active'], ['locked','blocked'], ['finished','completed'],
    ['lost','failed'], ['unresolved','needs-confirmation'], ['missing',null]
  ];
  const quests = cases.map(([id]) => ({id,kind:'story',name:id,objectives:['pin','area','unplaced'].map(type => ({id:type,description:type}))}));
  const availability = new Map(cases.filter(([,status])=>status).map(([id,status])=>[id,{status}]));
  const map = {...blank,locations:quests.flatMap((q,i) => {
    const x = 5 + i * 10;
    return [
      {questId:q.id,objectiveId:'pin',x,y:20},
      {questId:q.id,objectiveId:'area',x,y:40,vertices:[{x,y:40},{x:x+2,y:40},{x,y:42}]}
    ];
  }),unpositioned:quests.map(q => ({questId:q.id,objectiveId:'unplaced'}))};
  const app = await setup(t,[map],quests,availability);
  app.ctx.state.trackedQuests = ['running','locked','missing','unresolved'];
  app.render();
  function check(scope, expected) {
    const elements = selector => [...app.body.querySelectorAll(selector)];
    const ids = nodes => nodes.map(e => e.closest('[data-qm-quest]').dataset.qmQuest).sort();
    const shown = [...expected].sort();
    assert.equal(app.params().scope,scope);
    assert.equal(app.find('[data-qm-scope="' + scope + '"]').getAttribute('aria-pressed'),'true');
    assert.deepEqual(ids(elements('[data-qm-quest]')),shown);
    assert.deepEqual(ids(elements('.qm-unplaced [data-qm-objective]')),shown);
    assert.deepEqual(elements('[data-qm-select="quest"] option').map(o=>o.value).filter(Boolean).sort(),shown);
    assert.deepEqual(elements('[data-qm-pin]').map(p=>map.locations[Number(p.dataset.qmPin)].questId).sort(),shown);
    assert.deepEqual(elements('[data-qm-area]').map(p=>map.locations[Number(p.dataset.qmArea)].questId).sort(),shown);
  }
  check('available',['available']);
  app.find('[data-qm-scope="active"]').click();
  check('active',['running']);
  const saved = new URLSearchParams(app.params());
  app.find('[data-qm-scope="playable"]').click();
  check('playable',['available','running']);
  app.find('[data-qm-scope="tracked"]').click();
  check('tracked',['running','locked']);
  app.find('[data-qm-scope="all"]').click();
  check('all',['available','running','locked','finished','lost']);
  app.navigate(saved);
  check('active',['running']);
  app.navigate('scope=unknown-scope');
  check('available',['available']);
  assert.equal(app.ui.hasQuestMap('missing','regular',undefined,quests,availability),false);
  assert.equal(app.ui.hasQuestMap('unresolved','regular',undefined,quests,availability),false);
  availability.set('available',{status:'active'});
  app.render();
  check('available',[]);
  app.find('[data-qm-scope="active"]').click();
  check('active',['available','running']);
});

test('direct quest links reveal a known quest in its matching scope and respect an explicit conflicting filter',async t => {
  const cases = [['available','available'],['running','active'],['locked','blocked'],['finished','completed'],['unknown','needs-confirmation'],['missing',null]];
  const quests = cases.map(([id])=>({id,name:id,objectives:[{id:'p',description:'Go here'}]}));
  const availability = new Map(cases.filter(([,s])=>s).map(([id,status])=>[id,{status}]));
  const map = {...city,locations:quests.map((q,i)=>({questId:q.id,objectiveId:'p',x:i*10+5,y:30}))};
  const app = await setup(t,[blank,map],quests,availability);
  for (const [id,scope] of [['available','available'],['running','active'],['locked','all'],['finished','all']]) {
    app.navigate('quest=' + id);
    assert.equal(app.params().map,map.slug);
    assert.equal(app.params().scope,scope);
    assert.equal(app.params().quest,id);
    assert.equal(app.find('[data-qm-select="quest"] option[selected]').value,id);
    assert.equal(app.find('.qm-picked h3').textContent,id);
  }
  app.navigate('map=' + map.slug + '&scope=available&quest=running');
  assert.equal(app.params().scope,'available');
  assert.equal(app.params().quest,'');
  assert.equal(app.find('[data-qm-select="quest"] option[selected]').value,'');
  assert.equal(app.find('.qm-picked'),null);
  assert.equal(app.find('[data-qm-quest="running"]'),null);
  assert.ok(app.find('[data-qm-quest="available"]'));
  for (const id of ['unknown','missing','not-in-catalog']) {
    app.navigate('quest=' + id);
    assert.equal(app.params().map,blank.slug);
    assert.equal(app.params().scope,'available');
    assert.equal(app.params().quest,'');
  }
});
