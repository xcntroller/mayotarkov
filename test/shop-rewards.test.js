import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {snapshotFile,KORD_FINALE_START,KORD_FINALE_END} from '../src/modes.js';
import {shopRewards,cashShopReward,readShopRewards,recordShopReward,isShopRewardStorageKey} from '../src/shop-rewards.js';
import {selectStonks,stonksAnalysis,traderGates} from '../src/stonks-strategies.js';

const barrel = '69fb18608a19a890b70a6ba4';
const shortBarrel = '69f9ebf07596e93e340c0a16';
const skier = '58330581ace78e27b8b10cee';
const rewardId = 'kord-pass-qbz';
const modes = ['regular','pve','seasonal'];
const load = mode => JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
const search = (rows,access='character') => selectStonks(rows,{strategy:'trader',search:'QBZ-191 5.8x42 368mm',access,sort:'rank'});
function context(data) {
  return {mode:data.source.mode,data,state:{level:79,seasonalNoFlea:false,completedQuests:data.quests.map(q=>q.id)},shopRewards:new Set(),
    traderProgress:new Map([[skier,{accessible:true,level:4}]])};
}

for (const mode of modes) {
  test(mode+' published cash rewards match each exact trader, currency, tier and configuration',() => {
    const data=load(mode);
    for (const reward of shopRewards) for (const [id,traderId,level,currency] of reward.offers) {
      const item=data.items.find(row=>row.id===id);
      const offer=item?.buyOffers.find(o=>o.traderId===traderId && o.level===level && o.currency===currency);
      assert.ok(offer,reward.name+' '+id);
      assert.equal(cashShopReward(id,offer,mode),reward);
      assert.equal(cashShopReward(id,{...offer,currency:currency==='EUR'?'RUB':'EUR'},mode),undefined);
      assert.equal(cashShopReward(id,{...offer,traderId:'other'},mode),undefined);
      assert.equal(cashShopReward(id,{...offer,level:0},mode),undefined);
      assert.equal(cashShopReward(id,offer,'unknown'),undefined);
    }
    const shorter=data.items.find(item=>item.id===shortBarrel);
    assert.ok(shorter.buyOffers.some(o=>o.traderId===skier));
    assert.ok(shorter.buyOffers.every(o=>!cashShopReward(shorter.id,o,mode)));
    // These Battle Pass entries grant barter access at the named trader.
    for (const [id,traderId] of [['689479cb47e5acd1e10be986','5ac3b934156ae10c4430e83c'],
      ['689479eb30cc5ba7be00f5ff','5935c25fb3acc3127c3d8cd9'],['68947a8ce4bf255d1b0ca759','5ac3b934156ae10c4430e83c']]) {
      assert.equal(cashShopReward(id,{traderId,level:3,currency:'RUB'},mode),undefined);
    }
  });
}

for (const mode of ['regular','pve']) {
  test(mode+' search ranks the actual LL4 barrel only with the recorded equipment bundle',()=>{
    const data=load(mode);
    const item=data.items.find(i=>i.id===barrel), offer=item.buyOffers.find(o=>o.traderId===skier);
    assert.equal(offer.taskUnlock,undefined);
    assert.equal(offer.level,4);
    const ctx=context(data);
    ctx.data={...data,items:[item]};
    ctx.shopRewards.add('kord-task-qbz192');
    const analysis=()=>stonksAnalysis(ctx).rows;
    assert.equal(search(analysis()).length,0,'regular quest history and the separate rifle unlock do not open the barrel');
    const [locked]=search(analysis(),'locked');
    assert.match(locked.gates.join(),/Kord Breach Battle Pass page 12/);
    assert.equal(locked.actionable,false);
    ctx.shopRewards.add(rewardId);
    assert.deepEqual(search(analysis())[0].gates,[]);
    ctx.traderProgress.get(skier).level=3;
    assert.deepEqual(search(analysis(),'locked')[0].gates,['Skier LL4']);
    ctx.traderProgress.get(skier).level=4;
    ctx.shopRewards.delete(rewardId);
    assert.equal(search(analysis()).length,0);
    const env={market:{source:data.source},traders:ctx.traderProgress,shopRewards:ctx.shopRewards,quests:new Map(),recorded:new Map()};
    assert.deepEqual(traderGates(offer,true,env,barrel),[],'a trader payout is independent of the right to buy');
  });
}

test('temporary Kord sale opens the barrel only on dated Kord prices and never confirms permanent progression',()=>{
  const data=load('seasonal'), item=data.items.find(i=>i.id===barrel);
  const ctx=context(data);
  ctx.data={...data,items:[item]};
  const [sale]=search(stonksAnalysis(ctx,KORD_FINALE_START+86400000).rows);
  assert.ok(sale.finaleQuote && sale.speculative);
  assert.equal(sale.actionable,false);
  assert.equal(sale.gates.length,0);
  const [archived]=search(stonksAnalysis(ctx,KORD_FINALE_END).rows);
  assert.equal(archived.quality,'Season archive');
  assert.equal(archived.actionable,false);
  const before=KORD_FINALE_START-3600000, date=new Date(before).toISOString();
  ctx.data={...data,source:{...data.source,updatedAt:date},items:[{...item,updatedAt:date}]};
  assert.equal(search(stonksAnalysis(ctx,before).rows).length,0);
  assert.match(search(stonksAnalysis(ctx,before).rows,'locked')[0].gates.join(),/Kord Breach Battle Pass page 12/);
  ctx.data={...data,source:{...data.source,season:{...data.source.season,id:'later-season'}},items:[item]};
  assert.match(search(stonksAnalysis(ctx,KORD_FINALE_START+86400000).rows,'locked')[0].gates.join(),/Kord Breach Battle Pass page 12/);
  assert.equal(ctx.shopRewards.size,0);
});

test('account claims are reversible, independent and fail closed for unavailable storage',()=>{
  const entries=new Map();
  const store={getItem:k=>entries.get(k),setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
  assert.equal(recordShopReward(rewardId,true,store),true);
  assert.equal(recordShopReward('kord-task-qbz192',true,store),true);
  assert.ok([...entries.keys()].every(isShopRewardStorageKey));
  assert.deepEqual(readShopRewards(store),new Set([rewardId,'kord-task-qbz192']));
  assert.equal(recordShopReward(rewardId,false,store),true);
  assert.deepEqual(readShopRewards(store),new Set(['kord-task-qbz192']));
  assert.equal(recordShopReward('unknown',true,store),false);
  assert.equal(recordShopReward(rewardId,'false',store),false);
  assert.equal(recordShopReward(rewardId,true,{}),false);
  assert.deepEqual(readShopRewards({}),new Set());
});
