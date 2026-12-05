import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { unlockImpact } from '../src/unlock-impact.js';
import { renderUnlockPlan, bindUnlockPlan } from '../src/unlock-plan.js';
import { questAvailability } from '../src/availability.js';
import { traderProgress } from '../src/quest-milestones.js';
import { icon } from '../src/ui.js';

const now = Date.now();
const therapist = '54cb57776803fa99248b456e';
const req = (id,statuses=['complete']) => ({id,statuses});
const task = (id,extra={})=>({id,name:id,trader:'Therapist',kind:'side',level:1,faction:'Any',gates:{minimumLevel:1},objectives:[],...extra});
const offer = (taskUnlock,unlockStages=['finish'])=>({traderId:therapist,vendor:'Therapist',level:1,price:100,nativePrice:100,currency:'RUB',taskUnlock,unlockStages});
const item = (id,buyOffers)=>({id,name:id,buyOffers});
const recipe = (id,taskUnlock,extra={})=>({id,name:id,stationId:'station',station:'Station',level:1,gameEditions:[],unlockPaths:[{taskUnlock,unlockStages:['finish']}],...extra});
function context(extra={},profile={}) {
  const data={source:{mode:'regular'}, quests:[
    task('root'), task('direct',{requirements:[req('root')]}),
    task('later',{requirements:[req('direct')]}),
    task('other',{faction:'BEAR',requirements:[req('root')]}),
    task('unknown',{requirements:[req('root'),req('unlisted')]}),
    task('locked',{level:30,requirements:[req('root')]}),
    task('choice-a',{gates:{minimumLevel:1,excludes:[req('choice-b')]}}),
    task('choice-b',{gates:{minimumLevel:1,excludes:[req('choice-a')]}}),
    task('b-child',{requirements:[req('choice-b')]}),
    task('already'),task('alternative',{gates:{anyOfTasks:[req('root'),req('already')]}}),
  ],
    items:[item('confirmed',[offer('root')]),item('unverified',[offer('root',[])]),item('other-tier',[{...offer('root'),level:4}]),
      item('duplicate',[offer('root'),offer('already')]),item('alternative-offer',[{...offer('root'),unlockAlternatives:[{taskUnlock:'already',unlockStages:['finish']}]}])],
    crafts:[recipe('confirmed craft','root'),recipe('unverified craft','root',{unlockUnverified:true}),
      recipe('high station','root',{level:2}),recipe('duplicate craft','root',{unlockPaths:[{taskUnlock:'already',unlockStages:['finish']},{taskUnlock:'root',unlockStages:['finish']}]})],
    traderLoyalty:{[therapist]:{name:'Therapist',levels:[{level:1,requiredPlayerLevel:1,requiredReputation:0,requiredCommerce:0}]}},
    hideoutStations:[{id:'station',name:'Station',levels:[{level:1,requirements:[]}]}],...extra};
  const state={level:10,edition:'standard',faction:'USEC',completedQuests:['already'],hideoutLevels:{station:1},...profile};
  const traders=traderProgress(data,state);
  return {data,state,mode:data.source.mode,traderProgress:traders,availability:questAvailability(data,state,now,traders),icon};
}

test('single hand-in opens known quests, excludes unknown/alternative routes, and verifies full purchase and recipe access',()=>{
  const ctx=context();
  const before=JSON.stringify(ctx.state);
  const result=unlockImpact(ctx,now).find(row=>row.quest.id==='root');
  assert.deepEqual(result.quests.map(q=>q.id),['direct']);
  assert.deepEqual(result.later.map(q=>q.id),['later','locked']);
  assert.deepEqual(result.offers.map(o=>o.id),['confirmed']);
  assert.deepEqual(result.crafts.map(c=>c.id),['confirmed craft']);
  assert.equal(JSON.stringify(ctx.state),before);
});
test('hand-in standing crosses a known loyalty tier while timed prerequisites stay later',()=>{
  const ctx=context({
    quests:[task('root',{traderStandingRewards:[{traderId:therapist,value:.3,stage:'finish'}]}),
      task('delayed',{requirements:[req('root')],gates:{minimumLevel:1,delayMin:3600,delayMax:3600}}),
      task('already')],
    items:[item('loyalty item',[{...offer(undefined),level:2}])],
    crafts:[],
    traderLoyalty:{[therapist]:{name:'Therapist',levels:[{level:1,requiredPlayerLevel:1,requiredReputation:0,requiredCommerce:0},
      {level:2,requiredPlayerLevel:5,requiredReputation:.2,requiredCommerce:0}]}}
  });
  const result=unlockImpact(ctx,now).find(row=>row.quest.id==='root');
  assert.deepEqual(result.tiers.map(t=>[t.id,t.level]),[[therapist,2]]);
  assert.deepEqual(result.offers.map(o=>o.id),['loyalty item']);
  assert.equal(result.quests.length,0);
  assert.deepEqual(result.later.map(q=>q.id),['delayed']);
});

test('positive resale indicators use only recent Stonks quotes on the newly unlocked path',()=>{
  const iso = new Date(now-1_000).toISOString();
  const market = {enabled:true,foundInRaidRequired:false,minPlayerLevel:1,sellOfferFeeRate:.05,sellRequirementFeeRate:.05};
  const priced = (id,buyOffers)=>({...item(id,buyOffers),fleaEligible:true,minFleaLevel:1,conditionSensitive:false,
    price:1000,averagePrice:1000,basePrice:500,lastOfferCount:6,updatedAt:iso,types:['barter']});
  const ctx=context({source:{mode:'regular',status:'live',updatedAt:iso,fetchedAt:iso}, fleaMarket:market,
    items:[priced('gain',[offer('root')]),priced('locked gain',[{...offer('root'),price:2000,nativePrice:2000},offer('choice-b')])]});
  const row=unlockImpact(ctx,now).find(entry=>entry.quest.id==='root');
  assert.deepEqual(row.offers.map(o=>[o.id,o.positiveResale]),[['gain',true],['locked gain',false]]);
  ctx.data.source={...ctx.data.source,status:'offline'};
  const saved=unlockImpact(ctx,now).find(entry=>entry.quest.id==='root');
  assert.ok(saved.offers.every(o=>!o.positiveResale));
});

test('a mutually exclusive hand-in reports lost routes without counting their downstream chain',()=>{
  const ctx=context();
  const result=unlockImpact(ctx,now).find(row=>row.quest.id==='choice-a');
  assert.deepEqual(result.closes.map(q=>q.id),['b-child','choice-b']);
  assert.equal(result.later.length,0);
  assert.equal(result.quests.length,0);
});
test('accepted starts are considered earned while a new hand-in can satisfy a required start',()=>{
  const ctx=context({}, {activeQuests:['root']});
  ctx.data.items.push(item('start-only',[offer('root',['start'])]));
  const result=unlockImpact(ctx,now).find(row=>row.quest.id==='root');
  assert.ok(!result.offers.some(offer=>offer.id==='start-only'));
  assert.equal(unlockImpact({...ctx,readOnly:true},now).length,0);
});
test('Plan an unlock exposes a searchable impact ranking with quest/plan links and item inspection',async()=>{
  const window=new Window(),container=window.document.createElement('main');window.document.body.append(container);
  const ctx=context();ctx.characterKey='impact-test';ctx.unlockParams=new URLSearchParams('view=impact');
  let opened;ctx.openItem=id=>{opened=id;};
  container.innerHTML=renderUnlockPlan(ctx);bindUnlockPlan(ctx,container);
  assert.equal(container.querySelector('h2').textContent,'Quest unlock impact');
  assert.equal(container.querySelector('.up-impact-title strong').textContent,'root');
  const search=container.querySelector('[data-impact-search]');
  search.value='root';search.dispatchEvent(new window.Event('input'));
  assert.equal(container.querySelectorAll('.up-impact-row').length,1);
  container.querySelector('[data-impact-item="confirmed"]').click();
  assert.equal(opened,'confirmed');
  assert.ok(container.querySelector('a[href="#quests/side?quest=root"]'));
  assert.ok(container.querySelector('a[href="#quests/unlock?quest=root"]'));
  await window.happyDOM.abort();
});
