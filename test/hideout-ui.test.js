import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { bindHideout, renderHideout } from '../src/hideout.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { esc, icon, formatMoney } from '../src/ui.js';

const rub = '5449016a4bdc2d6f028b456f';
function page(t, overrides = {}) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.createElement('main');
  window.document.body.append(container);
  const items = [
    {id:rub,name:'Roubles',slug:'roubles'}, {id:'bolt',name:'Bolts',buyOffers:[{vendor:'Flea market',price:1200,level:15},{vendor:'Trader',price:3000}]},
    {id:'fir',name:'Raid supplies',buyOffers:[{vendor:'Trader',price:25000}]},
  ];
  const upgrade = { id:'w1', level:1, constructionTime:0, description:'Basic workbench.', bonuses:[{type:'UnlockWeaponRepair',name:'Weapon repair',value:1}],
    itemRequirements:[{itemId:'bolt',count:3,foundInRaid:false},{itemId:'fir',count:2,foundInRaid:true},{itemId:rub,count:500,foundInRaid:false}] };
  const ctx = { esc,icon,formatMoney,mode:'regular',state:{hideoutLevels:{}},hideoutParams:new URLSearchParams(),data:{
    hideoutStations:[{id:'bench',slug:'workbench',name:'Workbench',levels:[upgrade,{id:'w2',level:2,constructionTime:3600,stationRequirements:[{stationId:'security',level:1}]}]},
      {id:'security',slug:'security',name:'Security',levels:[{id:'s1',level:1}]}],items,source:{mode:'regular'},hideoutSource:{url:'https://example.test/hideout'}},
    openItem(id){ctx.lastItem=id;},update(patch){Object.assign(ctx.state,patch);render();},...overrides,
  };
  function render(){container.innerHTML=renderHideout(ctx); bindHideout(ctx,container);}
  function find(sel){return container.querySelector(sel);}
  function record(value){
    const select = find('[data-ho-level]');
    select.value = value;
    select.dispatchEvent(new window.Event('change',{bubbles:true}));
  }
  render();
  return { ctx,container,find,render,record,window };
}

test('station view prices sourced quantities, preserves raid requirements and links to the scoped ledger', t => {
  const { ctx, container, find } = page(t,{hideoutParams:new URLSearchParams({station:'bench'})});
  assert.equal(find('.ho-title h2').textContent,'Workbench');
  assert.equal(find('[data-ho-station="bench"]').getAttribute('aria-current'),'true');
  assert.equal(find('[data-ho-choose]').value,'bench');
  assert.equal(find('[data-ho-level]').value,'');
  assert.match(find('.ho-materials').textContent,/Priced subtotal ₽4,100/);
  const materials = [...container.querySelectorAll('.ho-materials tbody tr')].map(tr=>tr.textContent);
  assert.match(materials[0],/₽3,600/);
  assert.match(materials[0],/Flea market · PMC 15 · ₽1,200 each/);
  assert.match(materials[1],/Found in raid/);
  assert.doesNotMatch(materials[1],/₽/);
  assert.match(materials[2],/₽500/);
  assert.match(find('.ho-time').textContent,/Instant/);
  assert.match(find('.ho-effects').textContent,/Weapon repair/);
  assert.equal(find('[data-ho-needed]').getAttribute('href'),'#needed-items?source=hideout&station=bench&scope=next');
  find('[data-ho-item="bolt"]').click();
  assert.equal(ctx.lastItem,'bolt');
});

test('recorded construction updates the next tier, manual overrides reflect actual progress, and Auto restores the baseline', t => {
  const { ctx,find,record } = page(t,{hideoutParams:new URLSearchParams({station:'bench'})});
  find('[data-ho-build="bench"]').click();
  assert.equal(ctx.state.hideoutLevels.bench,1);
  assert.equal(find('[data-ho-level]').value,'1');
  assert.match(find('.ho-upgrade-head').textContent,/Level 2.*Prerequisites missing/s);
  assert.equal(find('.ho-upgrade-grid').firstElementChild,find('.ho-conditions'));
  assert.equal(find('.ho-conditions a').getAttribute('href'),'#hideout?station=security&level=1');
  assert.equal(find('[data-ho-build]'),null);
  record('2');
  assert.equal(ctx.state.hideoutLevels.bench,2);
  assert.match(find('.ho-title').textContent,/Maximum level/);
  record('');
  assert.deepEqual(ctx.state.hideoutLevels,{});
  assert.equal(find('[data-ho-level]').value,'');
});

test('station browsing, linked tiers, item details and search remain available in read-only profiles', t => {
  const { ctx,find,render,record,window } = page(t,{readOnly:true,hideoutParams:new URLSearchParams({station:'bench',level:'2'})});
  assert.match(find('.ho-upgrade-head').textContent,/Level 2/);
  assert.ok(find('[data-ho-level]').disabled);
  record('2');
  assert.deepEqual(ctx.state.hideoutLevels,{});
  ctx.hideoutParams.set('level','1');
  render();
  assert.ok(find('[data-ho-build]').disabled);
  const input = find('[data-ho-search]');
  input.value='sec';
  input.dispatchEvent(new window.Event('input'));
  assert.ok(find('[data-ho-station="bench"]').hidden);
  assert.equal(find('[data-ho-station="security"]').hidden,false);
  render();
  assert.equal(find('[data-ho-search]').value,'sec');
  assert.ok(find('[data-ho-station="bench"]').hidden);
  assert.equal(find('[data-ho-station="security"]').hidden,false);
  find('[data-ho-search]').value = '';
  find('[data-ho-search]').dispatchEvent(new window.Event('input'));
  find('[data-ho-item="bolt"]').click();
  assert.equal(ctx.lastItem,'bolt');
  ctx.hideoutParams.set('station','missing');
  render();
  assert.match(find('[role=status].ho-missing').textContent,/station is unavailable/);
  assert.equal(find('[data-ho-level]'),null);
});

test('real edition stash levels and actual passive effects resolve in the bundled station records', t => {
  const data = withHideoutCatalog({items:[],source:{mode:'regular'}});
  const stash = data.hideoutStations.find(s => s.slug === 'stash');
  const { ctx,find,render,container } = page(t,{data,state:{edition:'edge-of-darkness',hideoutLevels:{}},hideoutParams:new URLSearchParams({station:stash.id,level:4})});
  assert.equal(container.querySelectorAll('[data-ho-station]').length,26);
  assert.match(find('.ho-evidence').textContent,/Edge of Darkness/i);
  assert.match(find('.ho-title p').textContent,/Built level 4 of 4/);
  assert.match(find('.ho-effects').textContent,/680 cells/);
  ctx.state.edition = 'unheard';
  render();
  assert.match(find('.ho-title').textContent,/Construction level 4 of 4/);
  assert.match(find('.ho-evidence').textContent,/10 × 72 slots \(edition level 5\)/);
  assert.equal(find('.ho-evidence a').href,'https://store.steampowered.com/app/4090980/');
  assert.equal(container.querySelectorAll('.ho-tiers a').length,4);
  assert.match(find(`[data-ho-station="${stash.id}"]`).textContent,/10×72/);
  assert.match(find('.ho-effects').textContent,/Level 4 effects.*680 cells/s);
  const wall = data.hideoutStations.find(s => s.slug === 'defective-wall');
  ctx.hideoutParams = new URLSearchParams({station:wall.id,level:1});
  render();
  assert.match(find('.ho-conditions').textContent,/0 \/ 2 met/);
  assert.match(find('.ho-timing-note').textContent,/about 30 minutes after both rooms/);
  assert.equal(find('[data-ho-build]'),null);
});

test('Air Filtering Unit identifies its operating-only Physical skill bonus separately from passive bonuses', t => {
  const data = withHideoutCatalog({items:[],source:{mode:'regular'}});
  const air = data.hideoutStations.find(s => s.slug === 'air-filtering-unit');
  const library = data.hideoutStations.find(s => s.slug === 'library');
  const { ctx, render, container, find } = page(t,{data,hideoutParams:new URLSearchParams({station:air.id})});
  const effects = [...container.querySelectorAll('.ho-effects li')];
  assert.match(effects.find(li => li.textContent.includes('Physical')).textContent,/While operating.*\+40%/);
  assert.doesNotMatch(effects.find(li => li.textContent.includes('Additional slots')).textContent,/While operating/);
  ctx.hideoutParams.set('station',library.id);
  render();
  assert.match(find('.ho-effects').textContent,/Practical.*\+30%/);
  assert.doesNotMatch(find('.ho-effects').textContent,/While operating/);
});

test('desktop and mobile station lists prioritize the next upgrade, then station name, and reorder without losing the selection',t => {
  const prerequisite = {stationRequirements:[{stationId:'generator',level:1}]};
  const station = (id,name,rule = {}) => ({id,slug:id,name,levels:[{level:1,...rule}]});
  const data = {source:{mode:'regular'},items:[],hideoutStations:[
    station('range','Shooting Range',{incomplete:true}), station('vents','Vents'),
    station('heat','Heating',prerequisite), station('bench','Workbench'),
    station('generator','Generator'), station('cultist','Cultist Circle'),
    station('air','Air Filtering Unit',prerequisite), station('bitcoin','Bitcoin Farm',{incomplete:true}),
  ]};
  const state = {hideoutLevels:{vents:1,cultist:1}};
  const {find,container,record} = page(t,{data,state,hideoutEntry:Symbol()});
  const available = 'Available to build', locked = 'Locked', unknown = 'Needs confirmation', built = 'Fully built';
  function assertBothLists(expected) {
    for (const [selector,id] of [
      ['[data-ho-station]',link => link.dataset.hoStation],
      ['[data-ho-choose] option',option => option.value],
    ]) {
      const rows = [...container.querySelectorAll(selector)];
      assert.deepEqual(rows.map(id),expected.map(([stationId]) => stationId));
      for (const [i,[stationId,label]] of expected.entries()) {
        assert.ok(rows[i].textContent.includes(label),stationId + ' should show ' + label + ' in ' + selector);
      }
    }
  }
  assertBothLists([
    ['generator',available],['bench',available],['air',locked],['heat',locked],
    ['bitcoin',unknown],['range',unknown],['cultist',built],['vents',built],
  ]);
  assert.equal(find('.ho-title h2').textContent,'Generator');
  assert.equal(find('[data-ho-choose]').value,'generator');
  record('1');
  assertBothLists([
    ['air',available],['heat',available],['bench',available],['bitcoin',unknown],
    ['range',unknown],['cultist',built],['generator',built],['vents',built],
  ]);
  assert.equal(find('[data-ho-station][aria-current="true"]').dataset.hoStation,'generator');
  assert.equal(find('[data-ho-choose]').value,'generator');
  assert.equal(find('.ho-title h2').textContent,'Generator');
});

test('level tabs stay in numeric order and show each tier’s status while station search and deep-link selection survive edits',t => {
  const levels = Array.from({length:10},(_,i) => ({level:10-i, incomplete:10-i === 3}));
  const data = {source:{mode:'regular'},items:[],hideoutStations:[
    {id:'bench',slug:'workbench',name:'Workbench',levels},
    {id:'security',slug:'security',name:'Security',levels:[{level:1}]},
  ]};
  const {find,container,record,window} = page(t,{data,state:{hideoutLevels:{bench:1}},
    hideoutEntry:Symbol(),hideoutParams:new URLSearchParams({station:'bench',level:'3'})});
  const tabs = () => [...container.querySelectorAll('.ho-tiers a')];
  const numbers = () => tabs().map(a => Number(new URLSearchParams(a.hash.split('?')[1]).get('level')));
  const labels = () => tabs().map(a => a.textContent);
  assert.deepEqual(numbers(),[1,2,3,4,5,6,7,8,9,10]);
  assert.match(labels()[0],/Built/);
  assert.match(labels()[1],/Available to build/);
  assert.match(labels()[2],/Locked/);
  assert.equal(tabs()[2].getAttribute('aria-current'),'true');
  const search = find('[data-ho-search]');
  search.value = 'sec';
  search.dispatchEvent(new window.Event('input'));
  try {
    record('2');
    assert.match(labels()[1],/Built/);
    assert.match(labels()[2],/Needs confirmation/);
    assert.match(labels()[3],/Locked/);
    assert.equal(tabs()[2].getAttribute('aria-current'),'true');
    assert.equal(find('[data-ho-choose]').value,'bench');
    assert.equal(find('.ho-title h2').textContent,'Workbench');
    assert.equal(find('[data-ho-search]').value,'sec');
    assert.ok(find('[data-ho-station="bench"]').hidden);
    assert.equal(find('[data-ho-station="security"]').hidden,false);
    record('10');
    assert.ok(labels().every(label => label.includes('Built')));
    assert.match(find('[data-ho-station="bench"]').textContent,/Fully built/);
  } finally {
    const field = find('[data-ho-search]');
    field.value = '';
    field.dispatchEvent(new window.Event('input'));
  }
});

test('Wall displays an approximate appearance and separates an immediate upgrade start from its construction time', t => {
  const data = withHideoutCatalog({items:[],source:{mode:'pve'}});
  const station = slug => data.hideoutStations.find(row => row.slug === slug).id;
  const wall = station('defective-wall');
  const {ctx,find} = page(t,{data,mode:'pve',hideoutParams:new URLSearchParams({station:wall}),
    state:{hideoutLevels:{[station('medstation')]:1,[station('water-collector')]:1}}});
  assert.match(find('.ho-conditions').textContent,/2 \/ 2 met/);
  assert.match(find('.ho-time').textContent,/Appears after ~30 min/);
  assert.match(find('[data-ho-build]').textContent,/Record wall appearance/);
  find('[data-ho-build]').click();
  assert.equal(ctx.state.hideoutLevels[wall],1);
  assert.match(find('.ho-time').textContent,/Build time 12h/);
  assert.match(find('.ho-timing-note').textContent,/Construction can start as soon as the previous wall stage/);
  assert.match(find('[data-ho-build]').textContent,/Mark level 2 built/);
});

test('station materials show qualified stock and missing counts, with pinned copies allocated only once', t => {
  const state = {hideoutLevels:{},materialStock:{bolt:{total:2,fir:0},fir:{total:10,fir:1},[rub]:{total:501,fir:0}}};
  const {ctx,find,container,render,record} = page(t,{state,hideoutParams:new URLSearchParams({station:'bench',level:1})});
  const quantities = () => [...container.querySelectorAll('td.ho-qty')].map(td => td.textContent);
  assert.match(find('.ho-materials thead').textContent,/On hand \/ required/);
  assert.match(quantities()[0],/2 \/ 3.*1 missing/);
  assert.match(quantities()[1],/1 \/ 2.*1 missing/);
  assert.match(quantities()[2],/501 \/ 500.*Covered/);
  const security = ctx.data.hideoutStations.find(s => s.id === 'security');
  security.levels[0].itemRequirements = [{itemId:'bolt',count:1,foundInRaid:false}];
  state.hideoutPins = ['security/1','bench/1'];
  render();
  assert.match(find('.ho-materials thead').textContent,/Allocated \/ required/);
  assert.match(quantities()[0],/1 \/ 3.*2 missing/);
  record('1');
  assert.match(find('.ho-materials thead').textContent,/ItemRequiredListed cost/);
  assert.doesNotMatch(quantities().join(' '),/missing|Covered/);
});

test('internal station and tier links retain list scroll and keyboard focus across render', t => {
  const {ctx,find,render,window} = page(t,{hideoutEntry:Symbol(),hideoutParams:new URLSearchParams({station:'bench'})});
  const doc = window.document;
  find('.ho-stations').scrollTop = 168;
  const security = find('[data-ho-station="security"]');
  security.dispatchEvent(new window.MouseEvent('click',{button:0,bubbles:true}));
  ctx.hideoutEntry=Symbol(); ctx.hideoutParams.set('station','security'); render();
  assert.equal(find('.ho-stations').scrollTop,168);
  assert.equal(doc.activeElement,find('[data-ho-station="security"]'));
  const tier = find('.ho-tiers a');
  tier.dispatchEvent(new window.MouseEvent('click',{button:0,bubbles:true}));
  ctx.hideoutEntry=Symbol(); ctx.hideoutParams.set('level',1); render();
  assert.equal(find('.ho-stations').scrollTop,168);
  assert.equal(doc.activeElement,find('.ho-tiers a'));
  const chooser = find('[data-ho-choose]');
  chooser.value = 'bench'; chooser.dispatchEvent(new window.Event('change'));
  ctx.hideoutEntry=Symbol(); ctx.hideoutParams=new URLSearchParams({station:'bench'}); render();
  assert.equal(doc.activeElement,find('[data-ho-choose]'));
});

test('unpinned UNTAR station uses the same character purchase price as its shopping list', t => {
  const {ctx,render,find} = page(t,{hideoutParams:new URLSearchParams({station:'bench'})});
  const now=Date.now();
  ctx.mode=ctx.data.source.mode='seasonal';
  ctx.data.source.season={id:'season-two',name:'UNTAR Control',start:now-3600000,end:now+3600000};
  ctx.data.fleaMarket={enabled:true,minPlayerLevel:15};
  const item=ctx.data.items.find(i=>i.id==='bolt');
  const therapist='54cb57776803fa99248b456e';
  Object.assign(item,{price:1,updatedAt:new Date(now).toISOString(),lastOfferCount:4,minFleaLevel:15,conditionSensitive:false,fleaEligible:true,
    buyOffers:[{vendor:'Therapist',traderId:therapist,price:200,nativePrice:200,currency:'RUB',level:1}]});
  ctx.traderProgress=new Map([[therapist,{accessible:true,level:1}]]);
  ctx.state.seasonModifiers=['third-leg','no-flea-market'];
  render();
  assert.match(find('.ho-materials tbody tr').textContent,/₽190 each/);
  ctx.state.seasonModifiers.push('personality-vacuum');
  render();
  assert.match(find('.ho-materials tbody tr').textContent,/Unpriced/);
  ctx.state.seasonModifiers=[];
  ctx.data.fleaMarket.enabled=false;
  render();
  assert.match(find('.ho-materials tbody tr').textContent,/₽200 each/);
});
