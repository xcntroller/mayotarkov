import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { icon, raidClockRate, clockTimes } from '../src/ui.js';
import { sweepClockStatus, renderSweepClock, refreshSweepClocks, ordinaryRaidClock } from '../src/sweep-clock.js';
import { sweepTime, sweepTimeSpans, planSweep, renderSweep } from '../src/sweep.js';

function at(hour) {
  // Choose the nearest real millisecond at which the first lobby clock
  // has entered this Tarkov game hour.
  return Math.ceil((24 + hour - 3) * 3600000 / raidClockRate);
}

test('sweep follows the same lobby clocks and shows when a night window closes across midnight',()=>{
  const spans=[[0,5],[23,24]];
  const now=at(23.5);
  const result=sweepClockStatus('Woods',spans,now);
  assert.equal(result.summary,'Use slot 1');
  assert.deepEqual(result.slots.map(slot=>slot.time),clockTimes(now).map(slot=>slot.time));
  assert.deepEqual(result.slots.map(slot=>slot.fits),[true,false]);
  assert.equal(result.slots[0].note,'Window closes in 47 min');
  assert.equal(result.slots[1].note,'Window opens in 99 min');
  const after=sweepClockStatus('Woods',spans,at(5));
  assert.equal(after.slots[0].fits,false,'the end is exclusive');
  assert.equal(after.slots[1].fits,false);
  assert.equal(after.summary,'Next window in 52 min');
});
test('the closer of the two slots is recommended; both fit for unrestricted and overlapping windows',()=>{
  const narrow=[[1,2]];
  let result=sweepClockStatus('Customs',narrow,at(12.5));
  assert.equal(result.summary,'Next window in 5 min');
  assert.equal(result.slots[1].note,'Window opens in 5 min');
  result=sweepClockStatus('Customs',narrow,at(13));
  assert.equal(result.summary,'Use slot 2');
  assert.equal(result.slots[1].note,'Window closes in 8 min');
  result=sweepClockStatus('Reserve',[[0,24]],at(5));
  assert.equal(result.summary,'Both raid slots fit now');
  assert.deepEqual(result.slots.map(slot=>slot.note),['Fits','Fits']);
  result=sweepClockStatus('Shoreline',[[1,3],[12,15]],at(1.5));
  assert.equal(result.summary,'Both raid slots fit now');
});

test('no common time, instance-specific clocks and subminute windows never create a false lobby recommendation',()=>{
  assert.equal(sweepClockStatus('Woods',[],at(0)).summary,'No common raid time window');
  for (const map of ['Factory','Night Factory','The Lab','The Lab (Dark)','Icebreaker','Unknown future map']) {
    assert.equal(ordinaryRaidClock(map),false);
    for (const spans of [[[0,24]],[[1,2]]]) {
      const status=sweepClockStatus(map,spans,at(0));
      assert.equal(status.summary,spans[0][1]===24 ? 'No raid time restriction' : 'Check the instance clock in game');
      assert.deepEqual(status.slots,[]);
    }
  }
  assert.equal(sweepClockStatus('Woods',[[1,2]],at(.99)).slots[0].note,'Window opens in under 1 min');
  assert.equal(sweepClockStatus('Woods',[[1,2]],at(1.99)).slots[0].note,'Window closes in under 1 min');
});
test('sweep label and clock use the same intersected windows',()=>{
  const rows=[{time:{from:22,to:5}},{time:{from:23,to:7}}];
  assert.deepEqual(sweepTimeSpans(rows),[[0,5],[23,24]]);
  assert.equal(sweepTime(rows),'23:00–05:00');
  assert.deepEqual(sweepTimeSpans([{time:{from:22,to:5}},{time:{from:8,to:19}}]),[]);
  assert.deepEqual(sweepTimeSpans([{time:{from:5,to:5}}]),[[0,24]]);
});
test('live clock refresh changes the recommendation without rerendering other sweep controls',async t=>{
  const win=new Window();
  t.after(()=>win.happyDOM.close());
  win.document.body.innerHTML='<button>Save raid plan</button>'+renderSweepClock('Woods',[[1,2]]);
  const button=win.document.querySelector('button');
  button.focus();
  refreshSweepClocks(win.document,at(12.5));
  assert.match(win.document.body.textContent,/Next window in 5 min/);
  refreshSweepClocks(win.document,at(13.1));
  assert.match(win.document.body.textContent,/Use slot 2/);
  assert.match(win.document.body.textContent,/Allow time for matching, travel and the raid itself/);
  assert.equal(win.document.activeElement,button);
  assert.equal(win.document.querySelector('button'),button);
});
test('changing the selected sweep renders that plan’s time requirements',()=>{
  const q={id:'night',name:'Night task',trader:'Prapor',kind:'side',
    objectives:[{id:'night-1',description:'Night task',type:'visit',maps:['Woods'],raid:{time:{from:22,to:5}}}]};
  const ctx={data:{quests:[q],items:[]},state:{level:10},icon,availability:new Map([[q.id,{status:'active'}]])};
  const [plan]=planSweep(ctx).plans;
  assert.deepEqual(sweepTimeSpans(plan.rows,plan),[[0,5],[22,24]]);
  assert.ok(renderSweep(ctx).includes('data-sw-clock="Woods" data-sw-clock-spans="[[0,5],[22,24]]"'));
});
