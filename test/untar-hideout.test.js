import test from 'node:test';
import assert from 'node:assert/strict';
import { FENCE_ID, traderStanding } from '../src/editions.js';
import { hideoutProgress, remainingHideoutMaterials } from '../src/hideout-progress.js';
import { KORD_SEASON_ID } from '../src/modes.js';

const season = {id:'second-season-fixture',name:'UNTAR Control'};
const source = {mode:'seasonal',season};
const item = {itemId:'tool',count:1};
function station(slug,levels = [1]) {
  return {id:slug,name:slug,slug,levels:levels.map(level => ({level,itemRequirements:[item]}))};
}
const hideoutStations = [station('bitcoin-farm',[1,2,3]),station('gym'),station('scav-case'),station('workbench')];
const profile = {edition:'unheard',seasonModifiers:['advanced-hideout','no-love-from-fence']};

test('UNTAR supplies named hideout rooms, keeps corrections and omits built tiers from shopping',() => {
  const data = {source,hideoutStations};
  const rows = hideoutProgress(data,profile);
  assert.deepEqual([...rows.values()].map(row => row.level),[1,1,1,0]);
  assert.match(rows.get('bitcoin-farm').evidenceLabel,/higher tier/);
  assert.deepEqual(remainingHideoutMaterials(data,profile).map(row => [row.station.id,row.level]),[
    ['bitcoin-farm',2],['bitcoin-farm',3],['workbench',1],
  ]);
  assert.equal(hideoutProgress(data,{...profile,hideoutLevels:{'bitcoin-farm':3}}).get('bitcoin-farm').level,3);
  assert.equal(hideoutProgress(data,{...profile,hideoutLevels:{gym:0}}).get('gym').level,0);
  assert.equal(profile.hideoutLevels,undefined);
});

test('Fence uses the advertised starting reputation, subsequent quest delta and recorded calibration',() => {
  const data = {source};
  const start = traderStanding(profile,FENCE_ID,'seasonal',.2,data);
  assert.equal(start.value,-6.8);
  assert.match(start.evidenceLabel,/No Love from Fence/);
  const measured = {...profile,traderStanding:{[FENCE_ID]:-3.1},traderStandingAtQuestDelta:{[FENCE_ID]:.1}};
  assert.equal(traderStanding(measured,FENCE_ID,'seasonal',.25,data).value,-2.95);
  for (const other of [{mode:'pve',season},{mode:'regular',season},
      {mode:'seasonal',season:{id:KORD_SEASON_ID,name:'Kord Breach'}},{mode:'seasonal',season:{id:'future',name:'Next'}}]) {
    const catalogue = {source:other,hideoutStations};
    assert.equal(traderStanding(profile,FENCE_ID,other.mode,0,catalogue).value,.5);
    assert.equal(hideoutProgress(catalogue,profile).get('gym').level,0);
  }
});

test('UNTAR hideout checks effective skill levels and leaves ambiguous starting levels for confirmation',() => {
  const data = {source,skills:[{id:'Strength',name:'Strength'}],hideoutStations:[
    {id:'test',slug:'test',levels:[{level:1,skillRequirements:[{skillId:'Strength',level:10}]}]},
  ]};
  const gate = state => hideoutProgress(data,state).get('test').next.requirements[0];
  assert.equal(gate({seasonModifiers:['hercules']}).current,20);
  assert.equal(gate({seasonModifiers:['hercules','average']}).state,'unknown');
  assert.equal(gate({seasonModifiers:['hercules','average'],skillLevels:{Strength:14}}).current,14);
});
