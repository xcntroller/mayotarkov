import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lootSlotQuote, lootNeed } from '../src/loot-priority.js';

const now=Date.parse('2026-12-05T16:00Z'), stamp=new Date(now).toISOString();
const item={width:2,height:1,stackMaxSize:30};
const sale={caution:'',trader:{net:4000,quotedAt:stamp},flea:{net:9000,access:true,requiresFiR:true,scannedAt:stamp}};

test('per-slot estimates divide known footprints, respect FiR and select accessible net quotes',()=>{
  assert.deepEqual(lootSlotQuote(item,sale,false,now),{value:2000,source:'Trader quote',at:now});
  assert.deepEqual(lootSlotQuote(item,sale,true,now),{value:4500,source:'Flea net',at:now});
  assert.equal(lootSlotQuote(item,{...sale,flea:{...sale.flea,requiresFiR:false}},false,now).value,4500);
  assert.equal(lootSlotQuote(item,{...sale,trader:null},false,now),null);
  assert.equal(lootSlotQuote(item,{...sale,flea:{...sale.flea,access:false}},true,now).value,2000);
  assert.equal(lootSlotQuote(item,{...sale,trader:{net:4000}},false,now),null);
  assert.equal(lootSlotQuote(item,sale,true,now-1),null);
  assert.equal(lootSlotQuote({...item,width:0},sale,true,now),null);
  assert.equal(lootSlotQuote(item,{...sale,caution:'Condition varies'},true,now),null);
});

test('priority follows incomplete reservations and entered qualifying holdings',()=>{
  const advice={reserve:{total:2},all:{total:7},reasonCounts:{conditional:1,conditionalNow:0}};
  assert.equal(lootNeed(advice,null,false).type,'reserve');
  assert.match(lootNeed(advice,{missing:1},true).label,/1 more qualifying copy/);
  assert.equal(lootNeed(advice,{missing:0,verifyFiR:1},true).type,'review');
  assert.equal(lootNeed(advice,{missing:0},false).type,'sale');
  assert.equal(lootNeed(advice,{missing:0},true).type,'review');
});
