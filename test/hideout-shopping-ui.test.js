import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { renderHideout, bindHideout } from '../src/hideout.js';
import { collectNeededItems, groupNeededItems, renderNeededItems, bindNeededItems } from '../src/needed-items.js';
import { esc, formatMoney, icon } from '../src/ui.js';

function setup(t,readOnly=false) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.createElement('main');
  window.document.body.append(container);
  const levels = [{level:1,itemRequirements:[{id:'a',itemId:'bolt',count:3,foundInRaid:false}]},
    {level:2,itemRequirements:[{id:'b',itemId:'bolt',count:4,foundInRaid:true}]}];
  const ctx={mode:'regular',state:{hideoutPins:[],materialStock:{},hideoutBudget:null,completedQuests:[],hideoutLevels:{}},readOnly,
    data:{source:{mode:'regular'},quests:[],skills:[],items:[{id:'bolt',name:'Bolts'}],hideoutStations:[{id:'bench',name:'Workbench',slug:'bench',levels},
      {id:'med',name:'Medstation',slug:'med',levels:levels.slice(0,1)}]},
    esc,formatMoney,icon,hideoutParams:new URLSearchParams({station:'bench',level:'2'}),
    update(patch) { Object.assign(ctx.state,typeof patch === 'function' ? patch(ctx.state) : patch); render(); }};
  function render() {container.innerHTML=renderHideout(ctx); bindHideout(ctx,container);}
  function visit(params) {ctx.hideoutParams=new URLSearchParams(params); render();}
  function submit(form) {form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));}
  const get = selector => container.querySelector(selector);
  render();
  return {ctx,container,visit,get,render,submit};
}

test('station tier pin opens a combined ledger, priority and stock changes persist, and construction uses allocated stock', t => {
  const {ctx,container,visit,get,submit,render}=setup(t);
  get('[data-ho-pin="bench/2"]').click();
  assert.deepEqual(ctx.state.hideoutPins,['bench/2']);
  assert.equal(get('[data-ho-pin]').getAttribute('aria-pressed'),'true');
  assert.match(get('a[href="#hideout?view=shopping"]').textContent,/Shopping list \(1\)/);
  visit({view:'shopping'});
  const add=()=>get('[data-shop-add]');
  add().elements.namedItem('pin').value='med/1'; submit(add());
  assert.deepEqual(ctx.state.hideoutPins,['bench/2','med/1']);
  get('[data-shop-pin="med/1"] [data-shop-move="up"]').click();
  assert.deepEqual(ctx.state.hideoutPins,['med/1','bench/2']);
  assert.match(get('[data-shop-pin="bench/2"]').textContent,/Workbench level 1.*Unmet/);
  const form=get('[data-shop-stock="bolt"]');
  form.elements.namedItem('ordinary').value='3'; form.elements.namedItem('fir').value='4';
  submit(form);
  assert.deepEqual(ctx.state.materialStock,{bolt:{total:7,fir:4}});
  assert.equal(get('[data-shop-item="bolt"]').open,true);
  assert.equal(container.ownerDocument.activeElement,get('[data-shop-stock="bolt"] button'));
  const budget=get('[data-shop-budget]');
  budget.elements.namedItem('budget').value='0'; submit(budget);
  assert.equal(ctx.state.hideoutBudget,0);
  get('[data-shop-build="med/1"]').click();
  assert.match(get('[data-shop-feedback]').textContent,/Medstation · Level 1 recorded/);
  assert.deepEqual(ctx.state.hideoutLevels,{med:1});
  assert.deepEqual(ctx.state.hideoutPins,['bench/2']);
  assert.deepEqual(ctx.state.materialStock,{bolt:{total:4,fir:4}});
  assert.ok(get('a[href="#needed-items?source=hideout&scope=pinned"]'));
  const demands=collectNeededItems(ctx.data,ctx.state);
  assert.equal(groupNeededItems(demands,{scope:'pinned'})[0].rows.length,1);
  assert.equal(groupNeededItems(demands,{scope:'pinned'})[0].rows[0].level,2);
  const ledger = container.ownerDocument.createElement('main');
  ctx.neededItemsParams = new URLSearchParams({source:'hideout',scope:'pinned'});
  ledger.innerHTML = renderNeededItems(ctx);
  bindNeededItems(ctx,ledger);
  ledger.querySelector('[data-ni-expand]').click();
  assert.equal(ledger.querySelector('[data-ni-station]').getAttribute('href'),'#hideout?station=bench&level=2');
  get('[data-shop-move="remove"]').click();
  assert.deepEqual(ctx.state.hideoutPins,[]);
  render();
  assert.ok(get('.shop-other [data-shop-stock="bolt"]'),'Unused stock can still be corrected after removing a pin');
  ctx.neededItemsParams = new URLSearchParams({source:'hideout',scope:'pinned'});
  assert.match(renderNeededItems(ctx),/Hideout shopping list/);
});

test('read-only pages keep the saved targets and inventory inspectable without edit controls', t => {
  const {ctx,visit,get,submit}=setup(t,true);
  assert.ok(get('[data-ho-pin]').disabled);
  ctx.state.hideoutPins=['bench/1'];
  ctx.state.materialStock={bolt:{total:4,fir:0}};
  visit({view:'shopping'});
  assert.ok(get('[data-shop-add] select').disabled);
  assert.ok(get('[data-shop-stock] input').disabled);
  assert.ok(get('[data-shop-budget] input').disabled);
  assert.ok(get('[data-shop-move="remove"]').disabled);
  assert.equal(get('[data-shop-build]'),null);
  const form=get('[data-shop-stock]');
  form.elements.namedItem('ordinary').value='0'; submit(form);
  assert.equal(ctx.state.materialStock.bolt.total,4);
});

test('editing one origin in Hideout shopping preserves newer Needed items stock in the other origin', t => {
  const {ctx,visit,get,submit}=setup(t);
  ctx.state.hideoutPins=['bench/1'];
  ctx.state.materialStock={bolt:{total:3,fir:1}};
  visit({view:'shopping'});
  const form=get('[data-shop-stock="bolt"]');
  form.elements.namedItem('ordinary').value='4';
  ctx.state.materialStock={bolt:{total:5,fir:3},wire:{total:8,fir:1}};
  submit(form);
  assert.deepEqual(ctx.state.materialStock,{bolt:{total:7,fir:3},wire:{total:8,fir:1}});
});
