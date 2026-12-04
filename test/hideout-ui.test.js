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
  const { ctx, container, find } = page(t);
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
  const { ctx,find,record } = page(t);
  find('[data-ho-build="bench"]').click();
  assert.equal(ctx.state.hideoutLevels.bench,1);
  assert.equal(find('[data-ho-level]').value,'1');
  assert.match(find('.ho-upgrade-head').textContent,/Level 2.*Prerequisites missing/s);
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
  assert.match(find('.ho-conditions').textContent,/wall stage.*visible/i);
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
