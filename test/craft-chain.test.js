import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { Window } from 'happy-dom';
import { chainRestriction } from '../src/craft-chain-requirements.js';
import { planCraftChain } from '../src/craft-chain.js';
import { esc, formatMoney, icon } from '../src/ui.js';

const now = Date.parse('2026-12-05T12:00Z');
const stamp = new Date(now-60000).toISOString();
const item = (id,price,extra={}) => ({id,name:id,price,buyOffers:[],fleaEligible:true,minFleaLevel:15,conditionSensitive:false,lastOfferCount:20,updatedAt:stamp,...extra});
const material = (itemId,count,tool=false) => ({itemId,name:itemId,count,tool,price:100});
const recipe = (id,itemId,count,duration,inputs,extra={}) => ({id,name:itemId,itemId,stationId:'bench',station:'Workbench',level:1,gameEditions:[],
  count,duration,inputs,chainRestricted:false,unlockPaths:[],cost:200,revenue:1000,profit:800,profitPerHour:800,...extra});
function ctx(items,crafts) {
  return {mode:'regular',state:{level:32,hideoutLevels:{bench:1},edition:'standard'},data:{items,crafts,quests:[],
    source:{mode:'regular',updatedAt:stamp,fetchedAt:stamp,status:'live'},fleaMarket:{enabled:true,minPlayerLevel:15},
    hideoutStations:[{id:'bench',name:'Workbench',levels:[{level:1},{level:2}]}]},
    traderProgress:new Map([['t',{accessible:true,level:4}]])};
}
const trader = (price,extra={}) => ({vendor:'Therapist',traderId:'t',level:1,price,nativePrice:price,currency:'RUB',buyLimit:100,restockAmount:100,...extra});

function basic() {
  // Produce four Boards for three needed upfront; the final Gasket
  // recipe can reuse the fourth without purchasing another Board.
  const end = recipe('root','Cabinet',1,3600,[material('Board',3),material('Gasket',1),material('Tool',2,true)]);
  const board = recipe('board','Board',2,600,[material('Timber',2),material('Tool',1,true)]);
  const gasket = recipe('gasket','Gasket',1,300,[material('Board',1),material('Tool',2,true)]);
  return {end,character:ctx([item('Board',50),item('Gasket',100),item('Timber',10),item('Tool',5000),item('Cabinet',200)], [end,board,gasket])};
}

test('whole batches are charged, extra output reused in the chain, tools are reused and base production time is sequential',()=>{
  const {end,character} = basic();
  const before = structuredClone(character.data);
  const result = planCraftChain(character,end,now);
  assert.equal(result.direct.cost,250);
  assert.equal(result.chain.cost,40);
  assert.equal(result.chain.seconds,5100);
  assert.deepEqual(result.chain.steps.map(s=>[s.recipeId,s.batches,s.quantity]),[['board',2,4],['gasket',1,1],['root',1,1]]);
  assert.deepEqual(result.chain.purchases.map(p=>[p.itemId,p.quantity,p.total]),[['Timber',4,40]]);
  assert.deepEqual(result.chain.tools,[{itemId:'Tool',name:'Tool',quantity:2}]);
  assert.deepEqual(result.chain.surplus,[]);
  assert.deepEqual(character.data,before);
});

test('shared purchase quantities respect the entire chain cap and eligibility gates',()=>{
  const end = recipe('root','Product',1,3600,[material('A',1),material('B',1)]);
  const a = recipe('a','A',1,600,[material('Common',1)]);
  const b = recipe('b','B',1,600,[material('Common',1)]);
  const data = ctx([item('A',100),item('B',100),item('Common',30,{buyOffers:[trader(1,{buyLimit:1})]}),item('Product',200)],[end,a,b]);
  const chain=planCraftChain(data,end,now).chain;
  assert.deepEqual(chain.purchases.map(p=>[p.itemId,p.quantity,p.total]),[['Common',2,60]]);
  data.data.crafts[2].level=2;
  assert.deepEqual(planCraftChain(data,end,now).chain.steps.map(s=>s.recipeId),['a','root']);
  data.data.crafts[0].level=2;
  assert.match(planCraftChain(data,end,now).reason,/Build Workbench to level 2/);
});

test('missing direct prices may be recovered with verified recipes; cycles and unverifiable old requirements are excluded',()=>{
  const end=recipe('root','Product',1,100,[material('A',1)],{cost:null});
  const a=recipe('a','A',1,100,[material('B',1)]);
  const b=recipe('b','B',1,100,[material('A',1)]);
  const data=ctx([item('A',null),item('B',100),item('Product',300)],[end,a,b]);
  const result=planCraftChain(data,end,now);
  assert.equal(result.direct,null);
  assert.equal(result.chain.cost,100);
  assert.deepEqual(result.chain.steps.map(s=>s.recipeId),['a','root']);
  data.data.items[1].price=null;
  assert.match(planCraftChain(data,end,now).reason,/No complete source/);
  delete end.chainRestricted;
  assert.match(planCraftChain(data,end,now).reason,/unknown/);
  end.chainRestricted=true;
  assert.match(planCraftChain(data,end,now).reason,/quest-only/);
  end.chainRestricted=false;
  end.inputs[0].count=0.66;
  assert.match(planCraftChain(data,end,now).reason,/resource/);
});

test('the dated native rule supplement verifies exact bundled shapes, including omitted special requirements',()=>{
  for (const suffix of ['', '-pve','-seasonal']) {
    const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/snapshot'+suffix+'.json.gz',import.meta.url))));
    const flags=data.crafts.map(c=>chainRestriction(data,c));
    assert.equal(flags.length,213);
    assert.equal(flags.filter(flag=>flag === true).length,15);
    assert.equal(flags.filter(flag=>flag === false).length,198);
    const functional=data.crafts.find(c=>c.id==='6a564745aac5d6632d0757bc');
    assert.ok(functional.inputs.some(i=>i.name==='Toolset'));
    assert.equal(chainRestriction(data,functional),true);
    const ordinary=data.crafts.find(c=>chainRestriction(data,c)===false);
    assert.equal(chainRestriction(data,{...ordinary,count:ordinary.count+1}),null);
    assert.equal(chainRestriction(data,{...ordinary,inputs:[{...ordinary.inputs[0],tool:undefined}]}),null);
    assert.equal(chainRestriction({...data,source:{...data.source,fetchedAt:'2026-12-05T10:00:00Z'}},ordinary),null);
    assert.equal(chainRestriction({...data,source:{...data.source,season:{id:'different'}}},ordinary),null);
    assert.equal(chainRestriction({...data,source:{...data.source,status:'cached'}},ordinary),false);
    assert.equal(chainRestriction(data,{...ordinary,chainRestricted:true}),true);
  }
});

test('seasonal costs honor blocked flea, trader eligibility and accessible ingredient prices',()=>{
  const end=recipe('root','Product',1,600,[material('Ingredient',2)]);
  const data=ctx([item('Ingredient',1,{buyOffers:[trader(100)]}),item('Product',300)],[end]);
  data.mode='seasonal';
  data.data.source.mode='seasonal';
  data.data.source.season={id:'next',name:'UNTAR Control',start:now-600000,end:now+600000};
  data.state.seasonModifiers=['no-flea-market','third-leg'];
  assert.equal(planCraftChain(data,end,now).chain.cost,190);
  data.state.seasonModifiers=['no-flea-market','personality-vacuum'];
  assert.equal(planCraftChain(data,end,now).chain.cost,300);
  data.traderProgress.get('t').accessible=false;
  assert.match(planCraftChain(data,end,now).reason,/No complete source/);
  data.readOnly=true;
  assert.match(planCraftChain(data,end,now).reason,/unavailable/);
});

test('craft disclosure renders a compact plan lazily and opens the intermediate item sheet',async t=>{
  const {end,character} = basic();
  t.mock.method(Date,'now',()=>now);
  const window=new Window({settings:{enableImageFileLoading:false}});
  t.after(()=>window.happyDOM.close());
  const root=window.document.createElement('main');
  window.document.body.append(root);
  const {renderEconomy,bindEconomy}=await import('../src/economy.js?craft-chain-test');
  const opened=[];
  Object.assign(character,{route:'crafts',esc,formatMoney,icon,openItem:id=>opened.push(id),rerender(){
    root.innerHTML=renderEconomy(character);
    bindEconomy(character,root);
  }});
  character.rerender();
  const disclosure=root.querySelector('[data-craft-chain="root"]');
  assert.ok(disclosure);
  assert.equal(disclosure.querySelector('[data-craft-chain-result]').textContent,'');
  root.querySelector('.ec-craft-trigger[aria-controls="craft-detail-root"]').click();
  disclosure.open=true;
  disclosure.dispatchEvent(new window.Event('toggle'));
  assert.match(disclosure.textContent,/Save ₽210/);
  assert.match(disclosure.textContent,/1h 25m/);
  assert.match(disclosure.textContent,/2 batches · produces 4/);
  disclosure.querySelector('[data-ec-item="Timber"]').click();
  assert.deepEqual(opened,['Timber']);
});
