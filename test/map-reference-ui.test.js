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
  const historyRequests = [];
  let opened;
  const ctx = {data:{quests,items,source:{season:{id:seasonId}}}, mode, availability, esc, icon, mapEntry:1, mapParams:new URLSearchParams(query),
    state:{trackedQuests:quests.map(q => q.id),completedObjectives:{},completedQuests:[]},
    setMapParams:(value,options) => {params = value; historyRequests.push({value,options});}, openItem:id => {opened = id;}};
  function render() {body.innerHTML = ui.renderMaps(ctx); ui.bindMaps(ctx,body);}
  function navigate(query) {ctx.mapEntry++; ctx.mapParams = new URLSearchParams(query); render();}
  const find = selector => body.querySelector(selector);
  function select(key,value) {
    const field = find('[data-qm-select="' + key + '"]');
    field.value = value;
    field.dispatchEvent(new window.Event('change',{bubbles:true}));
  }
  render();
  return {body,ctx,ui,find,select,render,navigate,historyRequests,params:() => params,opened:() => opened};
}
const blank = {id:'g',slug:'ground-zero',name:'Ground Zero',baseFloor:'base',image:'/ground.svg',height:400,width:400,locations:[]};
const city = { ...blank,id:'city',slug:'streets-of-tarkov',name:'Streets of Tarkov' };

test('confirmation status hides quest map links, default map choice, polygons, pins, tracked rows and stale selection',async t => {
  const unconfirmed = {id:'chapter',kind:'story',name:'Unconfirmed chapter',objectives:[{id:'secret',description:'Unconfirmed shape',storyStepRequirements:[]}]};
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

test('the combined map shows extract conditions, floor positions and operator choices, and retires the standalone key directory',async t => {
  const map = {...blank,floors:[{id:'base',name:'Ground',image:'/base.svg'},{id:'down',name:'Garage',image:'/garage.svg'}],
    accessKeys:['entry'],accessKeysMinPlayerLevel:21,extracts:[
      {id:'garage',name:'Garage exit',faction:'pmc',x:25,y:40,floorIds:['down'],conditions:['Drop your backpack.'],switchRequired:true,keyIds:['door'],sourceUrl:'https://example.test/exit'},
      {id:'car',name:'Vehicle',faction:'shared',x:52,y:20,floorIds:['base'],transfer:{itemId:'5449016a4bdc2d6f028b456f',count:5000}},
      {id:'off',name:'Scav checkpoint',faction:'scav'},
      {id:'unknown',name:'Surveyed exit',faction:null}
    ],locks:[{id:'d',keyId:'door',lockType:'door',needsPower:true,x:52,y:20,floorIds:['base']}]};
  const items = [{id:'entry',name:'Map entry card'},{id:'door',name:'Garage key'},{id:'5449016a4bdc2d6f028b456f',name:'Roubles'}];
  const app = await setup(t,[map],[],new Map(),'map=ground-zero&layer=extracts&faction=pmc',items);
  assert.ok(app.find('.qm-extract-directory').open,'An old extract link expands its directory');
  assert.equal(app.find('[data-qm-layer]'),null);
  assert.doesNotMatch(app.body.textContent,/Map entry card|Listed map entry items|Locked doors and trunks/);
  assert.ok(app.find('.qm-objectives'));
  assert.match(app.body.textContent,/Drop your backpack/);
  assert.match(app.body.textContent,/switch must be activated/);
  assert.match(app.body.textContent,/Base payment · 5,000 Roubles/);
  assert.doesNotMatch(app.body.textContent,/Scav checkpoint|Surveyed exit/);
  assert.match(app.body.textContent,/1 exit has no published operator/);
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
  app.navigate('map=ground-zero&layer=locks&faction=all');
  assert.equal(app.params().map,'ground-zero');
  assert.equal(app.params().layer,undefined);
  assert.equal(app.find('[data-qm-select="faction"]').value,'all');
  assert.equal(app.find('.qm-locks-pin'),null);
  assert.doesNotMatch(app.body.textContent,/Unlock with Garage key|Locked doors and trunks/);
  assert.ok(app.find('[data-qm-ref-pin]'));
  assert.ok(app.find('.qm-objectives'));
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

test('a fresh map uses PMC exits; explicit All and Scav survive a copied link and an invalid value resets to PMC', async t=>{
  const map={...blank,extracts:[
    {id:'p',name:'PMC only',faction:'pmc',x:10,y:15},
    {id:'s',name:'Scav only',faction:'scav',x:20,y:25},
    {id:'h',name:'Shared exit',faction:'shared',x:30,y:35},
  ]};
  const app=await setup(t,[map],[],new Map(),'');
  const names=()=>[...app.body.querySelectorAll('[data-qm-ref-pin]')].map(pin=>pin.getAttribute('aria-label'));
  assert.equal(app.find('[data-qm-select="faction"]').value,'pmc');
  assert.deepEqual(names(),['Extract · PMC only','Extract · Shared exit']);
  for (const [faction,count] of [['all',3],['scav',2]]) {
    app.select('faction',faction);
    const query=new URLSearchParams(app.params());
    assert.equal(query.get('faction'),faction);
    app.navigate(query.toString());
    assert.equal(app.find('[data-qm-select="faction"]').value,faction);
    assert.equal(names().length,count);
    assert.ok(names().includes('Extract · Scav only'));
  }
  app.navigate('map=ground-zero&faction=bogus');
  assert.equal(app.find('[data-qm-select="faction"]').value,'pmc');
});

test('co-located exits keep distinct faction details, click targets and keyboard focus', async t => {
  const common = {faction:'scav',x:52,y:20,floorIds:['base']};
  const map = {...blank,extracts:[
    {...common,id:'one',name:'North checkpoint',conditions:['Bring the pass.']},
    {...common,id:'two',name:'South checkpoint',faction:'pmc',conditions:['Turn on power.']}
  ]};
  const app = await setup(t,[map],[],new Map(),'layer=extracts&faction=all');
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

test('objectives and extracts share the canvas, with independent actions at coincident floor positions',async t => {
  const floors = [{id:'base',name:'Ground',image:'/base.svg'},{id:'down',name:'Garage',image:'/garage.svg'}];
  const positions = {x:38,y:61};
  const map = {...blank,floors,locations:[
    {...positions,questId:'survey',objectiveId:'look',floorIds:['base']},
    {...positions,questId:'survey',objectiveId:'downstairs',floorIds:['down']},
  ],extracts:[{...positions,id:'gate',name:'North gate',faction:'pmc',floorIds:['base']}]};
  const quest = {id:'survey',name:'Survey the site',objectives:[{id:'look',description:'Look around'},{id:'downstairs',description:'Reach the garage'}]};
  const app = await setup(t,[map],[quest],new Map([['survey',{status:'available'}]]));
  const exit = () => app.find('[data-qm-ref-pin]');
  const objective = () => app.find('[data-qm-pin]');
  const ghost = () => app.find('[data-qm-other-floor]');
  assert.ok(exit().classList.contains('is-coincident'));
  assert.ok(ghost().classList.contains('is-coincident'));
  assert.notEqual(ghost().style.getPropertyValue('--qm-other-x'),exit().style.getPropertyValue('--qm-other-x'));
  assert.equal(objective().getAttribute('aria-label'),'Survey the site · Look around');
  assert.match(app.find('.qm-legend').textContent,/Objective.*Extract.*Other floor/);
  exit().click();
  assert.ok(app.find('.qm-reference.is-selected').open);
  const directory = app.find('.qm-extract-directory');
  assert.equal(directory.open,true);
  directory.open = false;
  app.find('[data-qm-info]').click();
  assert.ok(directory.open);
  assert.equal(app.body.ownerDocument.activeElement,app.find('.qm-reference.is-selected summary'));
  assert.ok(objective());
  objective().click();
  assert.match(app.find('.qm-picked').textContent,/Look around/);
  assert.equal(app.find('.qm-reference.is-selected'),null);
  assert.ok(exit());
  app.select('faction','scav');
  assert.equal(exit(),null);
  assert.ok(objective().classList.contains('is-selected'));
  app.select('faction','all');
  app.find('[data-qm-scope="active"]').click();
  assert.equal(objective(),null);
  assert.ok(exit());
  assert.equal(exit().classList.contains('is-coincident'),false);
  app.find('[data-qm-scope="available"]').click();
  ghost().click();
  assert.equal(app.params().floor,'down');
  assert.match(app.find('.qm-picked').textContent,/Reach the garage/);
  assert.equal(exit(),null,'Extract locations respect the active floor');
  app.select('floor','base');
  assert.ok(exit());
});

test('nearby exits remain separate click targets on a narrow map and return to their source positions as you zoom',async t => {
  const pos = {faction:'shared',floorIds:['base'],y:50};
  const map = {...blank,extracts:[{...pos,id:'one',name:'First exit',x:51},{...pos,id:'two',name:'Second exit',x:54}],
    labels:[{...pos,name:'Crossroads',x:51}]};
  const app = await setup(t,[map],[],new Map());
  t.mock.method(app.find('.qm-canvas'),'getBoundingClientRect',() => ({width:390,height:330,left:0,top:0}));
  app.find('[data-qm-camera="reset"]').click();
  assert.equal(app.body.querySelectorAll('[data-qm-ref-pin]').length,2);
  assert.equal(app.body.querySelectorAll('.qm-ref-pin.is-offset').length,1);
  assert.ok(app.find('.qm-landmark').hidden);
  for (let i=0; i<5; i++) app.find('[data-qm-camera="in"]').click();
  assert.equal(app.find('.qm-ref-pin.is-offset'),null);
  assert.deepEqual([...app.body.querySelectorAll('[data-qm-ref-pin]')].map(pin=>pin.style.left),['51%','54%']);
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
      assert.match(findByName('ZB-1013').textContent,/ZB-1013 key/i);
      app.navigate('map=ground-zero&layer=locks&faction=all');
      assert.doesNotMatch(app.find('.qm-reference-list').textContent,/Locked trunk/);
      assert.ok(findByName('Police Cordon V-Ex'));
    });
  }
});

test('quest scopes filter pins, polygons, unplaced rows, and quest choices by the character’s evaluated statuses',async t => {
  const cases = [
    ['available','available'], ['running','active'], ['locked','blocked'], ['finished','completed'],
    ['lost','failed'], ['unresolved','needs-confirmation'], ['missing',null]
  ];
  const quests = cases.map(([id]) => ({id,kind:'story',name:id,objectives:['pin','area','unplaced'].map(type => ({id:type,description:type,storyStepRequirements:[]}))}));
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
  check('tracked',['running']);
  app.find('[data-qm-scope="all"]').click();
  check('all',['available','running']);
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

test('the map key comparison recalculates per-character purchases, links to the dossier, and keeps ownership separate from markers',async t => {
  const items = ['one','two','later'].map((id,index) => ({id,name:'Key '+id,price:1000*(index+1),fleaEligible:true,types:['keys'],
    lastOfferCount:4,minFleaLevel:15,updatedAt:'2026-12-01T04:00:00Z'}));
  const q = {id:'q',name:'Two keys required',objectives:[{id:'door',description:'Reach the office',maps:['Ground Zero'],
    raid:{keyGroups:[['one'],['two']]}}]};
  const later = {id:'later',name:'Later quest',objectives:[{id:'later-door',description:'Enter another door',maps:[city.name],raid:{keyGroups:[['later']]}}]};
  const map = {...blank,locations:[{questId:'q',objectiveId:'door',x:10,y:15}]};
  const app = await setup(t,[map,city],[q,later],new Map([['q',{status:'active'}],['later',{status:'blocked'}]]),'map=ground-zero&scope=active',items,'pve');
  Object.assign(app.ctx.data,{source:{mode:'pve',status:'snapshot'},fleaMarket:{enabled:true,minPlayerLevel:15}});
  Object.assign(app.ctx.state,{level:18,activeQuests:['q']});
  app.ctx.update=patch=>{Object.assign(app.ctx.state,patch);app.render();};
  app.render();
  const panel='.qm-key-comparison';
  app.find(panel+' > summary').click();
  assert.ok(app.find(panel).open);
  assert.equal(app.find('[data-qm-key-row="later"]'),null);
  app.find('[data-qm-key-row="one"]').click();
  assert.match(app.find('.qm-key-detail').textContent,/Needs another key[\s\S]*Also needs Key two/);
  assert.match(app.find('.qm-key-detail').textContent,/PvE flea · Saved copy/);
  assert.equal(app.find('.qm-key-detail a[href*="json.tarkov.dev"]'),null);
  assert.equal(app.find('.qm-key-detail li a').getAttribute('href'),'#quests/side?quest=q');
  app.find('.qm-key-detail [data-qm-item]').click();
  assert.equal(app.opened(),'one');
  app.find('[data-qm-own="one"]').click();
  assert.deepEqual(app.ctx.state.ownedKeys,['one']);
  assert.match(app.find('[data-qm-key-row="two"]').textContent,/1 now · 0 later/);
  assert.equal(app.body.querySelectorAll('[data-qm-pin]').length,1);
  assert.equal(app.find('.qm-locks-pin'),null);
  const scope=app.find('[data-qm-key-scope]');
  scope.value='all';
  scope.dispatchEvent(new app.body.ownerDocument.defaultView.Event('change',{bubbles:true}));
  assert.match(app.find('[data-qm-key-row="later"]').textContent,/0 now · 1 later/);
  app.find('[data-qm-key-row="one"]').click();
  app.find('[data-qm-own="one"]').click();
  assert.deepEqual(app.ctx.state.ownedKeys,[]);
  app.ctx.readOnly=true;
  app.render();
  assert.equal(app.find('[data-qm-own="one"]').disabled,true);
});

test('extract directory shares a map wiki once and keeps a unique exit guide beside its own conditions', async t => {
  const wiki = 'https://escapefromtarkov.fandom.com/wiki/Customs';
  const specific = 'https://tarkov-market.com/maps/customs?obj=0ca39f6d-aa57-6ec8-ada6-f235a6d19ea8';
  const map = {...blank,id:'customs',slug:'customs',name:'Customs',extracts:[
    {id:'a',name:'First reviewed exit',sourceUrl:wiki},
    {id:'b',name:'Second reviewed exit',sourceUrl:wiki},
    {id:'c',name:'Exit with a separate guide',sourceUrl:specific},
  ]};
  const {find} = await setup(t,[map],[],new Map(),'map=customs&faction=all');
  const dir = find('.qm-extract-directory');
  const shared = dir.querySelectorAll('a[href="' + wiki + '"]');
  assert.equal(shared.length,1);
  assert.equal(shared[0].closest('.qm-reference'),null);
  assert.match(shared[0].textContent,/Customs extraction guide/);
  assert.match(dir.querySelector('a[href="' + specific + '"]').closest('.qm-reference').textContent,/Exit with a separate guide/);
});

test('key badges describe applicable objectives and shared markers support immediate hover dismissal, explicit pinning and click-away',async t => {
  const pos = (questId,objectiveId,x,y) => ({questId,objectiveId,x,y,floorIds:['base']});
  const map = {...blank,locations:[pos('q','door',10,20),pos('q','other',10,20),pos('q','choice',70,60),pos('q','free',30,20)],
    locks:[{id:'survey',keyId:'kc',lockType:'door',needsPower:true,x:48,y:32,floorIds:['base']}]};
  const items = [{id:'ka',name:'Key A'},{id:'kb',name:'Key B'},{id:'kc',name:'Archive key'},{id:'parcel',name:'Parcel'}];
  const q = {id:'q',name:'Records',trader:'Therapist',neededKeys:[{map:map.name,itemIds:['kc']}],objectives:[
    {id:'door',description:'Visit the archive',maps:[map.name],raid:{keyGroups:[['kc']]}},
    {id:'other',description:'Collect a parcel',optional:true,itemNeeds:[{itemIds:['parcel'],count:2,foundInRaid:true}]},
    {id:'choice',description:'Find the case',raid:{keyGroups:[['ka','kb']]}},
    {id:'free',description:'Read the sign'},
  ]};
  const app = await setup(t,[map],[q],new Map([['q',{status:'active'}]]),'scope=active',items);
  const win = app.body.ownerDocument.defaultView;
  const panel = () => app.find('.qm-marker-preview'), copy = () => app.find('#qm-marker-copy');
  function pointer(node,pointerType) { node.dispatchEvent(new win.PointerEvent('pointerover',{pointerType,bubbles:true})); }
  function key(node,value) { node.dispatchEvent(new win.KeyboardEvent('keydown',{key:value,bubbles:true})); }
  const cluster = app.find('[data-qm-pin="0"]'), oneOf = app.find('[data-qm-pin="2"]'), free = app.find('[data-qm-pin="3"]');
  assert.match(cluster.getAttribute('aria-label'),/Some objectives require a key/);
  assert.ok(oneOf.classList.contains('qm-keyed-pin'));
  assert.ok(oneOf.querySelector('.qm-lock-chip'));
  assert.ok(!free.classList.contains('qm-keyed-pin'),'A broad quest key cannot gate the sign');
  assert.equal(app.find('[data-qm-door]'),null);
  assert.ok(app.find('#qm-directory').hidden);
  assert.deepEqual([cluster.style.left,cluster.style.top],['10%','20%']);
  assert.ok(panel().hidden);
  pointer(cluster,'mouse');
  assert.equal(app.find('[data-qm-pin="0"]'),cluster);
  assert.equal(app.find('.qm-picked'),null,'Hover must not change the selection');
  assert.match(copy().textContent,/Shared location · 2 objectives/);
  assert.match(copy().textContent,/Archive key/);
  assert.match(copy().textContent,/2 × Parcel · Found in raid/);
  assert.match(copy().textContent,/Optional/);
  assert.match(copy().textContent,/Requires power/);
  cluster.dispatchEvent(new win.PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:panel()}));
  assert.ok(panel().hidden,'Hover ends immediately even when the pointer enters the preview');
  pointer(cluster,'mouse');
  key(app.body,'Escape');
  assert.ok(panel().hidden,'A hover preview is dismissible from outside the stage');
  oneOf.focus();
  assert.equal(oneOf.getAttribute('aria-describedby'),'qm-marker-copy');
  assert.match(copy().textContent,/Key A or Key B/);
  key(oneOf,'ArrowDown');
  assert.equal(win.document.activeElement,copy());
  key(copy(),'Escape');
  assert.equal(win.document.activeElement,oneOf);
  assert.ok(panel().hidden);
  pointer(cluster,'touch');
  assert.ok(panel().hidden);
  cluster.click();
  const selected = app.find('[data-qm-pin="0"]');
  assert.equal(selected,win.document.activeElement);
  assert.equal(panel().dataset.pinned,'true');
  selected.dispatchEvent(new win.PointerEvent('pointerout',{bubbles:true,pointerType:'mouse',relatedTarget:panel()}));
  assert.ok(!panel().hidden);
  assert.ok(app.find('#qm-directory').hidden,'Tapping a point keeps the full map in place');
  app.body.click();
  assert.ok(panel().hidden,'Outside click dismisses a pinned reader');
  app.find('[data-qm-pin="3"]').click();
  app.find('[data-qm-info]').click();
  assert.ok(panel().hidden);
  assert.ok(!app.find('#qm-directory').hidden);
  assert.match(app.find('.qm-picked').textContent,/Read the sign/);
  const next = app.find('[data-qm-pin="2"]');
  next.focus();
  key(next,'ArrowDown');
  app.find('[data-qm-info]').click();
  assert.match(app.find('.qm-picked').textContent,/Find the case/);
  assert.equal(win.document.activeElement,app.find('.qm-picked'));
});

test('map tools and directory expand independently and only explicit map/floor changes request history entries',async t => {
  const floors = [{id:'base',name:'Ground',image:'/base.svg'},{id:'down',name:'Garage',image:'/garage.svg'}];
  const app = await setup(t,[blank,{...city,floors}],[],new Map());
  const toggle = name => app.find('[data-qm-panel="' + name + '"]');
  const panel = name => app.find('#qm-' + name);
  assert.equal(panel('filters').hidden,true);
  assert.equal(panel('directory').hidden,true);
  toggle('filters').click();
  assert.equal(toggle('filters').getAttribute('aria-expanded'),'true');
  assert.equal(panel('filters').hidden,false);
  assert.equal(panel('directory').hidden,true);
  app.select('map','city');
  app.select('floor','down');
  assert.deepEqual(app.historyRequests.filter(entry => entry.options.push).map(entry => [entry.value.map,entry.value.floor]),[
    ['streets-of-tarkov',''],['streets-of-tarkov','down'],
  ]);
  assert.equal(panel('filters').hidden,false);
  toggle('directory').click();
  assert.equal(panel('directory').hidden,false);
  app.find('[data-qm-close-directory]').click();
  assert.equal(panel('directory').hidden,true);
  assert.equal(app.body.ownerDocument.activeElement,toggle('directory'));
  app.navigate('map=streets-of-tarkov&layer=extracts');
  assert.equal(panel('directory').hidden,false);
  assert.equal(app.find('.qm-extract-directory').open,true);
});

test('marker reader gives standard, usable and conditional extract details for the selected operator',async t => {
  const roubles = '5449016a4bdc2d6f028b456f';
  const map = {...blank,extracts:[
    {id:'ordinary',name:'Nakatani Basement Stairs',faction:'shared',floorIds:['base'],x:15,y:25},
    {id:'car',name:'Police Cordon V-Ex',faction:'pmc',floorIds:['base'],x:40,y:20,transfer:{itemId:roubles,count:20000}},
    {id:'note',name:'Secret exit',faction:'scav',floorIds:['base'],x:70,y:20,transfer:{itemId:'note',count:1}},
  ]};
  const app = await setup(t,[map],[],new Map(),'faction=all',[{id:roubles,name:'Roubles'},{id:'note',name:'Passage note'}]);
  const pin = name => [...app.body.querySelectorAll('[data-qm-ref-pin]')].find(node => node.getAttribute('aria-label').includes(name));
  const read = name => {pin(name).focus(); return app.find('#qm-marker-copy').textContent;};
  assert.match(read('Nakatani'),/PMC and Scav[\s\S]+Standard extract[\s\S]*Shared exit/);
  assert.doesNotMatch(read('Nakatani'),/Co-op required/);
  assert.match(read('Police'),/PMC[\s\S]+Single use per raid[\s\S]+Base payment · 20,000 Roubles/);
  assert.match(pin('Police').textContent,/1×/);
  assert.match(read('Secret'),/Scav[\s\S]+Required item · 1 Passage note/);
  assert.doesNotMatch(read('Secret'),/Base payment/);
});

test('the real Saving the Mole window remains an optional marker route while Golden Swag marks the objective itself with its required key',async t => {
  const {readFile} = await import('node:fs/promises');
  const {gunzipSync} = await import('node:zlib');
  const atlas = JSON.parse(await readFile(new URL('../public/data/quest-maps.json',import.meta.url)));
  const data = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot.json.gz',import.meta.url))));
  const mole = data.quests.find(q => q.name === 'Saving the Mole');
  const swag = data.quests.find(q => q.name === 'Golden Swag');
  const quests = [mole,swag];
  const app = await setup(t,atlas.maps,quests,new Map(quests.map(q => [q.id,{status:'active'}])),
    'map=ground-zero&quest='+mole.id+'&scope=active&floor=2nd-floor',data.items);
  const office = app.find('[data-qm-pin]');
  office.focus();
  assert.match(app.find('#qm-marker-copy').textContent,/Optional access[\s\S]+window/);
  assert.equal(app.find('[data-qm-pin].qm-keyed-pin'),null);
  assert.equal(app.find('[data-qm-door]'),null);
  app.navigate('map=customs&quest='+swag.id+'&scope=active&floor=3rd-floor');
  const point = app.find('[data-qm-pin].qm-keyed-pin');
  assert.ok(point);
  assert.match(point.getAttribute('aria-label'),/Keyed access/);
  point.focus();
  assert.match(app.find('#qm-marker-copy').textContent,/Dorm room 303 key/i);
  assert.ok(point.querySelector('.qm-lock-chip'));
  assert.equal(app.find('[data-qm-door]'),null);
});

test('loot-only rooms enter the purchase ranking, while quest ordering, both guides and ownership remain actionable',async t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-12-05T05:30:00Z'));
  const snapshot = JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot.json.gz',import.meta.url))));
  const atlas = JSON.parse(await readFile(new URL('../public/data/quest-maps.json',import.meta.url)));
  const map = atlas.maps.find(m => m.name === 'Shoreline');
  const west='5a13ef7e86f7741290491063', east='5a13f24186f77410e57c5626', substitute='5a13f35286f77413ef1436b0';
  const quest={id:'q',name:'Resort visit',wikiUrl:'https://example.test/one-guide',objectives:['visit-a','visit-b'].map(id=>({
    id,description:'Visit room '+id,maps:['Shoreline'],raid:{keyGroups:[[west]]},
  }))};
  const app=await setup(t,[map],[quest],new Map([[quest.id,{status:'active'}]]),'map=shoreline',snapshot.items);
  Object.assign(app.ctx.data,{source:snapshot.source,fleaMarket:snapshot.fleaMarket});
  Object.assign(app.ctx.state,{level:50,activeQuests:[quest.id]});
  app.ctx.traderProgress=new Map(snapshot.items.flatMap(item=>item.sellOffers).map(offer=>[offer.traderId,{accessible:true}]));
  app.ctx.update=patch=>{Object.assign(app.ctx.state,patch);app.render();};
  app.render();
  app.find('.qm-key-comparison > summary').click();
  assert.equal(app.find('[data-qm-key-order]').value,'loot');
  const showAll=()=>{ while (app.find('[data-qm-more-keys]')) app.find('[data-qm-more-keys]').click(); };
  showAll();
  const target=id=>app.find('[data-qm-key-row="'+id+'"]');
  assert.match(target(substitute).textContent,/cheaper key opens the same room/);
  assert.match(target(east).textContent,/10 openings, 15 Jul 2026[\s\S]*No outstanding objectives/);
  target(east).click();
  assert.match(app.find('.qm-room-intel').textContent,/222 and 226[\s\S]*LEDX[\s\S]*464,184 average loot per opening/);
  assert.ok(app.find('a[href="https://raidsignal.com/keys/double-room-e222226-pvp"]'));
  const sort=app.find('[data-qm-key-order]');
  sort.value='quests';
  sort.dispatchEvent(new app.body.ownerDocument.defaultView.Event('change',{bubbles:true}));
  assert.equal(app.find('[data-qm-key-row]').dataset.qmKeyRow,west);
  showAll();
  target(west).click();
  assert.equal(app.body.querySelectorAll('a[href="https://example.test/one-guide"]').length,1);
  assert.equal(app.body.querySelectorAll('.qm-key-detail ul a[href="#quests/side?quest=q"]').length,2);
  target(east).click();
  app.find('[data-qm-own="'+east+'"]').click();
  assert.match(target(substitute).textContent,/Same room as your owned key/);
});

test('key buyer applies an upfront budget and named-loot search, compares recorded values by mode and preserves keyboard focus',async t => {
  t.mock.method(Date,'now',()=>Date.parse('2026-12-05T05:30:00Z'));
  const data=JSON.parse(gunzipSync(await readFile(new URL('../public/data/snapshot-pve.json.gz',import.meta.url))));
  const atlas=JSON.parse(await readFile(new URL('../public/data/quest-maps-pve.json',import.meta.url)));
  const map=atlas.maps.find(m=>m.name==='Streets of Tarkov');
  const app=await setup(t,[map],[],new Map(),'map='+map.slug,data.items,'pve');
  Object.assign(app.ctx.data,{source:data.source,fleaMarket:data.fleaMarket});
  app.ctx.state.level=50;
  app.render();
  app.find('.qm-key-comparison > summary').click();
  const id='63a3a93f8a56922e82001f5d',price=data.items.find(i=>i.id===id).price;
  const form='[data-qm-key-search-form]',row='[data-qm-key-row="'+id+'"]';
  const apply=(budget,q)=>{
    app.find(form+' [name=budget]').value=String(budget);
    app.find(form+' [name=q]').value=q;
    app.find(form).dispatchEvent(new app.body.ownerDocument.defaultView.Event('submit',{bubbles:true,cancelable:true}));
  };
  apply(price-1,'Abandoned red keycard');
  assert.equal(app.find(row),null);
  assert.match(app.find('.qm-key-empty').textContent,/No matching keys/);
  apply(price,'Abandoned red keycard');
  assert.equal(app.body.querySelectorAll('[data-qm-key-row]').length,1);
  assert.equal(app.body.ownerDocument.activeElement,app.find('[data-qm-key-apply]'));
  assert.ok(app.find(row));
  assert.match(app.find(row).textContent,/Room guide only/);
  app.find(row).click();
  assert.match(app.find('.qm-room-intel').textContent,/TerraGroup Labs keycard \(Red\)/);
  assert.match(app.find('.qm-room-intel').textContent,/Injector case/);
  assert.match(app.find('.qm-room-intel').textContent,/No published opening sample for this mode/);
  assert.equal(app.find('.qm-key-math'),null,'A pricey trophy does not generate an opening payout');
  app.find('[data-qm-key-clear]').click();
  assert.equal(app.find(form+' [name=budget]').value,'');
  assert.equal(app.find(form+' [name=q]').value,'');
  const sort=app.find('[data-qm-key-order]');
  sort.value='price';
  sort.dispatchEvent(new app.body.ownerDocument.defaultView.Event('change',{bubbles:true}));
  assert.equal(app.find('[data-qm-key-order]').value,'price');
});
