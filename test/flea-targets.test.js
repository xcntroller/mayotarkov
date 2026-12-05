import test from 'node:test';
import assert from 'node:assert/strict';
import { KORD_SEASON_ID } from '../src/modes.js';
import { normalizeWatchTargets, setItemWatched, setWatchTarget, watchTargetObservation } from '../src/flea-targets.js';

test('buy targets accept positive integer roubles and survive removing the star until explicitly cleared',() => {
  const base = {watchlist:['key','bolts'], watchTargets:{key:40000}};
  const next = {...base,...setWatchTarget(base,'bolts',2500)};
  assert.deepEqual(next.watchTargets,{key:40000,bolts:2500});
  assert.deepEqual(base.watchTargets,{key:40000});
  for (const bad of [false,'10',0,1.1,-1,Infinity,Number.MAX_SAFE_INTEGER+1]) assert.deepEqual(setWatchTarget(next,'key',bad),{});
  assert.deepEqual(setWatchTarget(next,'bolts',null),{watchTargets:{key:40000}});
  const removed = {...next,...setItemWatched(next,'key',false)};
  assert.deepEqual(removed,{watchlist:['bolts'],watchTargets:{key:40000,bolts:2500}});
  assert.deepEqual(setWatchTarget(removed,'key',4000),{watchTargets:{key:4000,bolts:2500}});
  assert.deepEqual(setWatchTarget(removed,'key',null),{watchTargets:{bolts:2500}});
  assert.deepEqual(setWatchTarget(removed,'other',4000),{});
  assert.deepEqual(setItemWatched(removed,'key',false),{});
  assert.deepEqual({...removed,...setItemWatched(removed,'key',true)}, {watchlist:['bolts','key'],watchTargets:{key:40000,bolts:2500}});
  assert.deepEqual(normalizeWatchTargets(undefined),{});
  const raw = JSON.parse('{"bolts":1,"retired":2,"unexpected":true,"__proto__":9,"constructor":5}');
  assert.deepEqual(normalizeWatchTargets(raw),{bolts:1,retired:2});
});
const now = Date.parse('2026-12-10T12:15:00Z'), hour=3600000;
const date = value=>new Date(value).toISOString();
const item = {id:'key',price:40000,lastOfferCount:2,minFleaLevel:15,fleaEligible:true,updatedAt:date(now-hour)};
function context(mode='regular') {
  return {mode,data:{source:{mode,status:'live',updatedAt:date(now),fetchedAt:date(now)},fleaMarket:{enabled:true,minPlayerLevel:15}},state:{watchlist:['key'],watchTargets:{key:40000},level:20}};
}
test('a dated last ask meets a watch target at equality, preserving the age and availability of the observation',()=>{
  const ctx=context();
  const read=(patch={})=>watchTargetObservation({...item,...patch},ctx,now);
  assert.deepEqual(read(),{met:true,status:'Recent scan',time:now-hour});
  assert.equal(read({price:40000.5}).met,false);
  assert.equal(read({price:50000,averagePrice:12000}).met,false);
  assert.match(read({updatedAt:date(now-7*hour)}).status,/Older scan/);
  ctx.data.source.status='offline';
  assert.match(read().status,/Offline copy/);
  assert.equal(read().met,true);
  for (const updatedAt of [null,'','bad',date(now+hour)]) assert.deepEqual(read({updatedAt}),{met:null,status:'Scan date unverified',time:null});
  for (const missing of [{price:null},{price:0},{lastOfferCount:0},{fleaEligible:false},{types:['noFlea']}]) assert.equal(read(missing).met,null);
  ctx.data.fleaMarket.enabled=false;
  assert.match(read().status,/Flea closed/);
});
test('targets compare only the current mode and season; character restrictions and archive are explicit',()=>{
  const ctx=context('seasonal');
  ctx.data.source.season={id:'season-two',name:'UNTAR Control',start:now-5*hour,end:now+5*hour};
  ctx.state.seasonModifiers=['no-flea-market'];
  const read=(patch={})=>watchTargetObservation({...item,...patch},ctx,now);
  assert.deepEqual(read(),{met:true,status:'Recent scan · No Flea Market modifier',time:now-hour});
  assert.equal(read({updatedAt:date(now-24*hour)}).met,null);
  ctx.data.source.mode='pve';
  assert.equal(read().met,null);
  ctx.data.source.mode='seasonal';
  ctx.readOnly=true;
  assert.deepEqual(read(),{met:true,status:'Season archive',time:now-hour});
  ctx.data.source.season={...ctx.data.source.season,id:KORD_SEASON_ID,end:now-3*hour};
  assert.equal(read().met,null);
});
