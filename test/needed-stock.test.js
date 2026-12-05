import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { neededStock } from '../src/needed-stock.js';
import { materialStockFor, normalizeMaterialStock, stockEditPatch } from '../src/material-stock.js';
import { bindNeededItems, collectNeededItems, groupNeededItems, renderNeededItems } from '../src/needed-items.js';
import { normalizeHideoutShopping } from '../src/hideout-shopping.js';
import { renderHideoutShopping } from '../src/hideout-shopping-view.js';
import { renderKeepSell } from '../src/keep-sell-view.js';
import { esc, icon } from '../src/ui.js';

const row = (count, fir='unrestricted', extra={}) => ({count,fir,need:{},...extra});
const group = (id,optionIds,...rows) => ({id,options:optionIds.map(id=>({id})),rows});
const state = rows => ({materialStock:Object.fromEntries(rows.map(([id,total,fir=0])=>[id,{total,fir}]))});

test('one shared stash covers mixed quest and upgrade demand after partial hand-ins, independently in filtered plans', () => {
  const objective = role => ({id:role, description:role, itemNeeds:[{itemIds:['kit'],count:3,role,foundInRaid:true}]});
  const data = {source:{mode:'regular'},items:[{id:'kit',name:'Kit'}],quests:[{id:'aid',name:'Aid',
    objectives:[objective('find'),objective('handover')]}],
    hideoutStations:[{id:'bench',slug:'bench',name:'Workbench',levels:[{level:1,itemRequirements:[
      {id:'m',itemId:'kit',count:3,foundInRaid:false}]}]}]};
  const profile = {...state([['kit',8,1]]),objectiveCounts:{aid:{handover:1}}};
  const demand = collectNeededItems(data,profile);
  const plan = filters => {
    const groups = groupNeededItems(demand,filters);
    return neededStock(groups,profile).get(groups[0].id);
  };
  assert.deepEqual(plan({}),{owned:8,ownedFir:1,required:5,missing:1,missingFir:1,verify:0,used:4,recordable:true});
  assert.equal(plan({kind:'hideout'}).missing,0);
  assert.equal(plan({kind:'quests'}).required,2);
  assert.equal(plan({kind:'quests'}).missingFir,1);
  assert.deepEqual(profile.materialStock.kit,{total:8,fir:1});
  assert.deepEqual(profile.objectiveCounts,{aid:{handover:1}});
});

test('overlapping choice pools reassign to alternatives and never reuse a consumed copy', () => {
  const alternatives = [group('1',['a','b'],row(1)),group('2',['a','c'],row(1))];
  const summary = neededStock(alternatives,state([['a',1],['b',1]]));
  assert.deepEqual([...summary.values()].map(s=>[s.owned,s.used,s.missing]),[[2,1,0],[1,1,0]]);
  const scarce = neededStock([...alternatives,group('exact',['a'],row(1,'required'))],state([['a',1,1],['b',1]]));
  assert.deepEqual([...scarce.values()].map(s=>s.missing),[0,1,0]);
});

test('reusable sets, optional branches, shared batches and unknown item restrictions retain distinct meanings', () => {
  const tool = {need:{consumed:false}}, shared = {need:{batchId:'story-shared/case'}};
  const g = group('hardware',['a'],row(1,'required',tool),row(3,'unrestricted',tool),row(3,'unrestricted',tool),
    row(2,'unrestricted',shared),row(2,'unrestricted',shared),row(10,'required',{conditional:'If you go this way'}),
    row(null),row(1,'unknown'),row(1,'unrestricted',{restrictions:['At least 90% durability']}));
  const s = neededStock([g],state([['a',7,1]])).get(g.id);
  assert.equal(s.required,7);
  assert.equal(s.used,7);
  assert.equal(s.missing,0);
  assert.equal(s.verify,2);
  const strictUnknown = neededStock([group('u',['a'],row(1,'unknown'))],state([['a',1,1]])).get('u');
  assert.equal(strictUnknown.verify,0);
  const conditional = group('choice',['a'],row(500,'required',{conditional:'Other ending'}));
  const nonMarket = group('case',[undefined],row(1));
  assert.equal(neededStock([conditional],state([['a',100]])).get('choice').required,0);
  assert.equal(neededStock([nonMarket],{}).get('case').recordable,false);
});

test('stock validation matches the shared profile schema and preserves unrelated changes', () => {
  const profile = {materialStock:{kit:{total:9,fir:3},bolt:{total:2,fir:0}}};
  assert.deepEqual(materialStockFor({},'kit'),{total:0,fir:0});
  assert.equal(stockEditPatch(profile,'kit',{total:2}),null);
  assert.equal(stockEditPatch(profile,'kit',{fir:-1}),null);
  assert.equal(stockEditPatch(profile,'__proto__',{total:1}),null);
  assert.deepEqual(stockEditPatch(profile,'kit',{fir:4}).materialStock,{kit:{total:9,fir:4},bolt:{total:2,fir:0}});
  assert.deepEqual(stockEditPatch(profile,'kit',{total:0,fir:0}).materialStock,{bolt:profile.materialStock.bolt});
  const dirty = {...profile.materialStock,fraction:{total:1.5,fir:0},bad:{total:1,fir:2},empty:{total:0,fir:0}};
  assert.deepEqual(normalizeMaterialStock(dirty),profile.materialStock);
  assert.deepEqual(normalizeHideoutShopping({materialStock:dirty}).materialStock,profile.materialStock);
});

function ledger(t,data,state,mode,readOnly=false) {
  const win = new Window(), root = win.document.body;
  t.after(() => win.happyDOM.close());
  const queued = [];
  const ctx = {data,state,mode,characterKey:mode,readOnly,icon,esc,update(fn) {
    return new Promise(resolve=>queued.push(() => {
      Object.assign(ctx.state,fn(ctx.state));
      render(); resolve();
    }));
  }};
  function render() { root.innerHTML=renderNeededItems(ctx); bindNeededItems(ctx,root); }
  render();
  const get = selector => root.querySelector(selector);
  return {ctx,root,get,render,submit:form=>form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true})),
    settle:async () => {for (const action of queued.splice(0)) action(); await Promise.resolve();}};
}

const kits = {source:{mode:'regular'},items:[{id:'kit',name:'Kits',shortName:'Kit'},{id:'med',name:'Medicine'}],
  quests:[{id:'help',name:'Help',objectives:[{id:'handover',description:'Give kits',itemNeeds:[{itemIds:['kit'],count:3,role:'handover',foundInRaid:true}]}]}]};
test('Needed items saves shared stock, validates edits, preserves concurrent increments and reloads by character',async t => {
  const page=ledger(t,kits,{completedObjectives:{},objectiveCounts:{},...state([['kit',2,1]])},'stock-ui-test');
  page.get('[data-ni-expand]').click();
  const form=()=>page.get('[data-ni-stock="kit"]');
  const add=page.get('[data-ni-add="fir"]');
  add.click(); add.click(); await page.settle();
  assert.deepEqual(page.ctx.state.materialStock.kit,{total:4,fir:3});
  assert.equal(page.get('.ni-left').textContent,'0');
  assert.equal(page.root.ownerDocument.activeElement,page.get('[data-ni-add="fir"]'));
  form().elements.namedItem('total').value='6';
  page.ctx.state.materialStock={kit:{total:5,fir:4},other:{total:1,fir:1}};
  page.submit(form()); await page.settle();
  assert.deepEqual(page.ctx.state.materialStock,{kit:{total:6,fir:4},other:{total:1,fir:1}});
  form().elements.namedItem('total').value='5';
  page.ctx.state.materialStock.kit={total:10,fir:7};
  page.submit(form()); await page.settle();
  assert.deepEqual(page.ctx.state.materialStock.kit,{total:10,fir:7});
  assert.match(page.get('[data-ni-stock-status]').textContent,/stash changed/i);
  form().elements.namedItem('fir').value='20';
  page.submit(form()); await page.settle();
  assert.equal(form().elements.namedItem('fir').validity.customError,true);
  assert.equal(page.ctx.state.materialStock.kit.fir,7);
  assert.deepEqual(page.ctx.state.completedObjectives,{});
  assert.deepEqual(page.ctx.state.objectiveCounts,{});
  const persisted=JSON.parse(JSON.stringify(page.ctx.state));
  const reload=ledger(t,kits,normalizeHideoutShopping(persisted),'stock-ui-test');
  assert.equal(reload.get('[data-ni-stock="kit"] [name="fir"]').value,'7');
  assert.match(renderKeepSell({...reload.ctx,mode:'regular'},'kit'),/data-ks-count="ordinary" value="3"/);
  assert.match(renderHideoutShopping({...reload.ctx,mode:'regular'}),/name="ordinary" value="3"/);
  const other=ledger(t,kits,{},'stock-other-test');
  other.get('[data-ni-expand]').click(); assert.equal(other.get('[name="total"]').value,'0');
  const archive=ledger(t,kits,persisted,'stock-readonly-test',true);
  archive.get('[data-ni-expand]').click();
  assert.equal(archive.get('[data-ni-stock]'),null);
  assert.match(archive.get('.ni-stored').textContent,/10 owned · 7 FiR/);
});

test('choice-group edits store individual item IDs and show the FiR shortfall',async t => {
  const data={...kits,quests:[{id:'choose',name:'Choose',objectives:[{id:'give',description:'Give supplies',
    itemNeeds:[{itemIds:['kit','med'],count:3,role:'handover',foundInRaid:true}]}]}]};
  const page=ledger(t,data,state([['kit',1,1]]),'stock-choice-test');
  page.get('[data-ni-expand]').click();
  page.get('[data-ni-edit-stock="med"]').click();
  page.get('[data-ni-add="ordinary"]').click(); await page.settle();
  assert.deepEqual(page.ctx.state.materialStock,{kit:{total:1,fir:1},med:{total:1,fir:0}});
  assert.equal(page.get('.ni-left').getAttribute('aria-label'),'Left to collect: 2');
  assert.match(page.get('.ni-left small').textContent,/2 FiR/);
  page.get('[data-ni-add="fir"]').click(); await page.settle();
  assert.equal(page.get('.ni-left').getAttribute('aria-label'),'Left to collect: 1');
});

test('one optional route previews only spare eligible stock and leaves other routes uncommitted', () => {
  const branch = id => ({...group(id,['kit','med'],row(3,'required',{conditional:'If selected'})),conditional:1,conditionalCount:3});
  const result = neededStock([group('required',['kit'],row(2,'required')),branch('one'),branch('two')],state([['kit',3,2],['med',2,1]]));
  assert.equal(result.get('required').missing,0);
  for (const id of ['one','two']) {
    assert.equal(result.get(id).required,0);
    assert.deepEqual(result.get(id).ifChosen,{missing:2,missingFir:2,verify:0});
  }
});

test('a dedicated quest item needs no stock origin check and an ordinary unverified item still does', () => {
  const demand = [
    group('pouch',['case'],row(1,'unknown',{need:{role:'quest-handover'}})),
    group('blank',['card'],row(1,'unknown',{need:{role:'find'}})),
  ];
  const coverage = neededStock(demand,state([['case',1],['card',1]]));
  assert.equal(coverage.get('pouch').verify,0);
  assert.equal(coverage.get('blank').verify,1);
});
