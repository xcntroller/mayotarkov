import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { normalizeGameAmmo, gameAmmoSource } from '../src/game-ammo-data.js';
import { gameAmmoRows, filterGameAmmo, renderGameAmmo, bindGameAmmo } from '../src/game-ammo.js';

const now=Date.parse('2026-12-05T20:00Z');
const stamp='2026-12-05T19:00:00Z';
const season={id:'sample',name:'Example',start:now-86_400_000,end:now+86_400_000};
const props={propertiesType:'ItemPropertiesAmmo',caliber:'Caliber12g',damage:20,penetrationPower:0,armorDamage:15,projectileCount:2};
const raw=(id,fields={})=>({id,types:['ammo'],properties:{...props,...fields}});
const offer={traderId:'trader',vendor:'Trader',level:1,price:100,nativePrice:100,currency:'RUB',buyLimit:5,restockAmount:100};
const item=(id,fields={})=>({id,name:'Game item '+id,shortName:id,types:['ammo'],price:200,updatedAt:stamp,
  buyOffers:[offer],fleaEligible:true,minFleaLevel:15,conditionSensitive:false,lastOfferCount:10,...fields});
function ctx(){
  const items=[item('A'),item('B',{buyOffers:[{...offer,level:3}],minFleaLevel:30}),item('C',{price:null,buyOffers:[]})];
  const records=normalizeGameAmmo([raw('A'),raw('B',{caliber:'Caliber20g',damage:15}),raw('C',{damage:null})]);
  return {mode:'regular',data:{items,quests:[],source:{mode:'regular',status:'live',updatedAt:stamp,fetchedAt:stamp},
    gameAmmo:{mode:'regular',updatedAt:stamp,records},fleaMarket:{enabled:true,minPlayerLevel:15}},state:{level:15,completedQuests:[]},
    traderProgress:new Map([['trader',{accessible:true,level:1}]]),availability:new Map()};
}

test('normalization includes only provider game-ammo values and preserves a measured zero',()=>{
  const stats=normalizeGameAmmo([raw('one',{damage:0,armorDamage:null,projectileCount:-1,initialSpeed:999}),raw('pack',{propertiesType:'Other'}),{id:'other',types:['mods'],properties:props}]);
  assert.deepEqual(stats,{one:{caliber:'Caliber12g',damage:0,armorDamage:null,penetrationPower:0,projectileCount:null}});
});

test('catalogue fallback covers all bundled mode records, is dated separately, and never carries over to a new season',()=>{
  for (const [mode,file] of [['regular','snapshot'],['pve','snapshot-pve'],['seasonal','snapshot-seasonal']]) {
    const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+file+'.json.gz',import.meta.url))));
    delete data.gameAmmo;
    const source=gameAmmoSource(data,now);
    assert.equal(source.mode,mode);
    assert.equal(Object.keys(source.records).length,200);
    const ids=new Set(data.items.filter(item=>item.types?.includes('ammo')).map(item=>item.id));
    assert.ok(Object.keys(source.records).every(id=>ids.has(id)));
    if(mode==='seasonal') assert.equal(gameAmmoSource({...data,source:{...data.source,season}},now),null);
  }
  const character=ctx();
  assert.equal(gameAmmoSource({...character.data,gameAmmo:{...character.data.gameAmmo,mode:'pve'}},now),null);
  assert.equal(gameAmmoSource({...character.data,gameAmmo:{...character.data.gameAmmo,updatedAt:'2030-01-01'}},now),null);
});

test('direct quotes reflect existing character access and preserve mode and date safety',()=>{
  const character=ctx();
  const {rows}=gameAmmoRows(character,now);
  assert.deepEqual(rows.map(r=>[r.item.id,r.access,r.quote?.total]),[['A','open',100],['B','locked',100],['C','missing',undefined]]);
  const filter={query:'',caliber:'',access:'all',sort:'damage'};
  assert.deepEqual(filterGameAmmo(rows,filter).map(r=>r.item.id),['A','B','C']);
  assert.deepEqual(filterGameAmmo(rows,{...filter,access:'open',caliber:'Caliber12g',query:'12 gauge'}).map(r=>r.item.id),['A']);
  assert.equal(gameAmmoRows({...character,mode:'pve'},now).rows.length,0);
  assert.ok(gameAmmoRows({...character,readOnly:true},now).rows.every(row=>row.quote===null));
});

test('ammo reference filters in place and opens the existing item detail using a keyboard-usable button',t=>{
  t.mock.method(Date,'now',()=>now);
  const window=new Window();
  t.after(()=>window.happyDOM.close());
  let opened='';
  const character={...ctx(),openItem:id=>opened=id};
  const root=window.document.body;
  root.innerHTML=renderGameAmmo(character);
  bindGameAmmo(character,root);
  assert.equal(root.querySelectorAll('tbody tr').length,3);
  const access=root.querySelector('[data-ammo-access]');
  access.value='open'; access.dispatchEvent(new window.Event('change',{bubbles:true}));
  assert.equal(root.querySelectorAll('tbody tr').length,1);
  root.querySelector('[data-ammo-item="A"]').click();
  assert.equal(opened,'A');
  const search=root.querySelector('[data-ammo-search]');
  search.value='unknown'; search.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.match(root.textContent,/No matching ammunition records/);
  assert.equal(root.querySelector('[data-ammo-count]').textContent,'0 / 3 game items');
});
