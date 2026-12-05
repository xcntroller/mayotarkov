import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHideoutShopping, hideoutShopping, shoppingBuildPatch } from '../src/hideout-shopping.js';
import { KORD_SEASON_ID } from '../src/modes.js';

const now = Date.parse('2026-12-05T13:00:00Z');
const material = (id,count,foundInRaid=false,extra={}) => ({itemId:id,count,foundInRaid,...extra});
const level = (ingredients,number=1,extra={}) => ({id:'l'+number,level:number,itemRequirements:ingredients,...extra});
const station = (id,...levels) => ({id,name:id,slug:id,levels});
const trader = (price,extra={}) => ({vendor:'Mechanic',traderId:'mechanic',currency:'RUB',nativePrice:price,level:1,price,...extra});
const flea = price => ({vendor:'Flea market',price});
const item = (id,offers,extra={}) => ({id,name:id,buyOffers:offers,conditionSensitive:false,fleaEligible:true,minFleaLevel:15,lastOfferCount:4,updatedAt:new Date(now-60000).toISOString(),...extra});
function context(stations,items,state={},settings={}) {
  return {mode:'regular',data:{quests:[],hideoutStations:stations,items,source:{mode:'regular',status:'snapshot',updatedAt:new Date(now).toISOString()},fleaMarket:{enabled:true,minPlayerLevel:15}},
    state:{level:16,hideoutLevels:{},completedQuests:[],hideoutPins:stations.map(s => s.id+'/1'),...state},
    traderProgress:new Map([['mechanic',{accessible:true,level:1}]]),...settings};
}

test('invalid saved inputs are dropped, pin order is stable, zero is a valid budget', () => {
  assert.deepEqual(normalizeHideoutShopping({hideoutPins:['a/1','b/2','a/1','bad/00','a/1/6','constructor/1',null],
    materialStock:{bolt:{total:2,fir:1},bad:{total:-1,fir:0},over:{total:1,fir:2},zero:{total:0,fir:0}},hideoutBudget:0}),
    {hideoutPins:['a/1','b/2'],materialStock:{bolt:{total:2,fir:1}},hideoutBudget:0});
  assert.deepEqual(normalizeHideoutShopping(null),{hideoutPins:[],materialStock:{},hideoutBudget:null});
});

test('one shared stock pool reserves strict raid finds first, spends ordinary copies by pin order and isolates unknown FiR', () => {
  const ctx = context([station('a',level([material('bolt',4)])),station('b',level([material('bolt',3,true)])),
    station('c',level([material('bolt',1,null)]))],[item('bolt',[trader(5)])],{materialStock:{bolt:{total:5,fir:3}},hideoutBudget:10});
  const p = hideoutShopping(ctx,now);
  assert.deepEqual(p.targets.map(t => [t.missing,t.readyNow,t.fitsBudget]), [[2,false,true],[0,true,false],[1,false,false]]);
  assert.equal(p.budgetLeft,0);
  assert.deepEqual([p.items.get('bolt').allocated,p.items.get('bolt').requiredFir,p.items.get('bolt').missingUnknown],[5,3,1]);
  assert.equal(p.targets[2].fullyQuoted,false);
  const patch = shoppingBuildPatch(ctx,'b/1');
  assert.deepEqual(patch,{hideoutLevels:{b:1},hideoutPins:['a/1','c/1'],materialStock:{bolt:{total:2,fir:0}}});
  Object.assign(ctx.state,patch);
  assert.equal(shoppingBuildPatch(ctx,'b/1'),null);
  assert.equal(hideoutShopping(ctx,now).targets[0].missing,2);
});

test('stock and funds can cover only one competing upgrade, and reordering chooses the beneficiary', () => {
  const ctx = context([station('a',level([material('wire',3)])),station('b',level([material('wire',3)]))],
    [item('wire',[trader(100)])],{materialStock:{wire:{total:1,fir:0}},hideoutBudget:300});
  const one = hideoutShopping(ctx,now);
  assert.deepEqual(one.targets.map(t => [t.key,t.cost,t.fitsBudget]),[['a/1',200,true],['b/1',300,false]]);
  assert.equal(one.quoted,500);
  assert.equal(one.budgetLeft,100);
  ctx.state.hideoutPins.reverse();
  const two = hideoutShopping(ctx,now);
  assert.deepEqual(two.targets.map(t => [t.key,t.cost,t.fitsBudget]),[['b/1',200,true],['a/1',300,false]]);
  assert.equal(shoppingBuildPatch(ctx,'b/1'),null,'A price estimate cannot substitute for stock');
});

test('separate tier pins preserve progression gates, cash cannot replace raid finds, and read-only characters cannot build', () => {
  const ctx = context([station('bench',level([material('fir',1,true)]),level([material('wire',1)],2))],
    [item('fir',[trader(20)]),item('wire',[trader(3)])],{hideoutPins:['bench/2','bench/1','unknown/3'],materialStock:{wire:{total:2,fir:0}},hideoutBudget:300});
  const p = hideoutShopping(ctx,now);
  assert.equal(p.targets[0].prerequisites[0].state,'unmet');
  assert.equal(p.targets[0].readyNow,false);
  assert.equal(p.targets[1].fullyQuoted,false);
  assert.equal(p.items.get('fir').cost,0);
  assert.equal(p.targets[2].tier,undefined);
  assert.equal(shoppingBuildPatch(ctx,'bench/2'),null);
  ctx.state.hideoutLevels = {bench:1};
  ctx.readOnly = true;
  assert.equal(shoppingBuildPatch(ctx,'bench/2'),null);
});

test('only accessible, mode-correct and comparable quotes price a shopping gap', () => {
  const goods=[item('one',[flea(1),trader(10,{level:3}),trader(20)]),item('bad',[trader(5,{taskUnlock:'missing',unlockStages:['finish']}),flea(6)],{fleaEligible:false}),
    item('unknown',[flea(4)],{conditionSensitive:true}),item('usd',[trader(150,{currency:'USD',nativePrice:2})])];
  const ctx=context([station('w',level(goods.map(i=>material(i.id,1))))],goods,{level:1});
  let p=hideoutShopping(ctx,now);
  assert.equal(p.items.get('one').quote.price,20);
  assert.match(p.items.get('bad').quote.reason,/Verify the in-game offer linked to/);
  assert.equal(p.items.get('unknown').quote.price,undefined);
  assert.equal(p.quoted,170);
  assert.equal(p.targets[0].fullyQuoted,false);
  ctx.mode='pve';
  p=hideoutShopping(ctx,now);
  assert.equal(p.quoted,0);
});

test('Kord requires a compatible season window, matching finale quotes and a known flea modifier', () => {
  const ctx=context([station('w',level([material('wire',2)]))],[item('wire',[flea(50)])],{level:1});
  ctx.mode='seasonal';
  Object.assign(ctx.data.source,{mode:'seasonal',season:{id:KORD_SEASON_ID,start:Date.parse('2026-09-10'),end:Date.parse('2026-12-07T12:00Z')}});
  assert.match(hideoutShopping(ctx,now).items.get('wire').quote.reason,/Confirm seasonal/);
  ctx.state.seasonalNoFlea=false;
  assert.equal(hideoutShopping(ctx,now).quoted,100);
  ctx.data.items[0].updatedAt='2026-12-01T00:00:00Z';
  assert.equal(hideoutShopping(ctx,now).quoted,0);
});

test('recording a ready build preserves unconsumed tools and ordinary surplus', () => {
  const ctx=context([station('tools',level([material('tool',1,false,{consumed:false}),material('wire',1)]))],[],
    {materialStock:{tool:{total:1,fir:0},wire:{total:3,fir:0}}});
  assert.deepEqual(shoppingBuildPatch(ctx,'tools/1').materialStock,{tool:{total:1,fir:0},wire:{total:2,fir:0}});
});

test('missing material data and a mismatched catalogue cannot authorize a build', () => {
  const ctx = context([station('a',{level:1})],[]);
  const target = hideoutShopping(ctx,now).targets[0];
  assert.ok(target.unknown);
  assert.equal(target.readyNow,false);
  assert.equal(target.fullyQuoted,false);
  assert.equal(shoppingBuildPatch(ctx,'a/1'),null);
  ctx.data.hideoutStations[0].levels[0].itemRequirements=[];
  ctx.data.source.mode='pve';
  assert.equal(hideoutShopping(ctx,now).targets[0].status,'unavailable');
  assert.equal(shoppingBuildPatch(ctx,'a/1'),null);
});

test('shopping offers use their published quest stage, including accepted and failed offers', () => {
  const goods=[item('start',[trader(15,{taskUnlock:'q',unlockStages:['start']})]),
    item('fail',[trader(30,{taskUnlock:'r',unlockStages:['failure']})]),
    item('unverified',[trader(40,{taskUnlock:'q',unlockStages:[]})])];
  const ctx=context([station('a',level(goods.map(i=>material(i.id,1))))],goods,{activeQuests:['q'],failedQuests:['r']});
  ctx.data.quests = [{id:'q',name:'Start quest'},{id:'r',name:'Failure quest'}];
  const p=hideoutShopping(ctx,now);
  assert.equal(p.quoted,45);
  assert.match(p.items.get('unverified').quote.reason,/Verify/);
});

test('UNTAR construction budget uses adjusted trader quotes and gates every flea quote', () => {
  const therapist = trader(100,{traderId:'54cb57776803fa99248b456e',vendor:'Therapist'});
  const supply = item('saline',[therapist,trader(140)]);
  const ctx = context([station('clinic',level([material('saline',2)]))],[supply],{hideoutBudget:200});
  ctx.traderProgress.set(therapist.traderId,{accessible:true,level:1});
  ctx.mode = ctx.data.source.mode = 'seasonal';
  ctx.data.source.season = {id:'season-two',name:'UNTAR Control',start:now-86400000,end:now+86400000};
  function budget(ids) {
    ctx.state.seasonModifiers = ids;
    const plan = hideoutShopping(ctx,now);
    return [plan.quoted,plan.targets[0].fitsBudget,plan.targets[0].fullyQuoted];
  }
  assert.deepEqual(budget(['third-leg']),[190,true,true]);
  assert.deepEqual(budget(['personality-vacuum']),[300,false,true]);
  assert.deepEqual(budget(['third-leg','personality-vacuum']),[420,false,true],'try another trader for the unverified combined Therapist price');
  supply.buyOffers=[therapist];
  assert.deepEqual(budget(['third-leg','personality-vacuum']),[0,false,false]);
  supply.buyOffers=[];
  supply.price=20;
  assert.deepEqual(budget([]),[40,true,true],'a dated flea ask with no duplicate buy-offer entry');
  assert.deepEqual(budget(['no-flea-market']),[0,false,false]);
  ctx.data.fleaMarket.enabled=false;
  assert.deepEqual(budget([]),[0,false,false]);
  supply.buyOffers=[therapist];
  ctx.mode=ctx.data.source.mode='regular';
  assert.deepEqual(budget(['third-leg','personality-vacuum']),[200,true,true]);
});
