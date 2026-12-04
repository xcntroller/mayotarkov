import test from 'node:test';
import assert from 'node:assert/strict';
import { questAvailability } from '../src/availability.js';

const startsAt = '2026-10-05T12:00:00Z';
const endsAt = '2026-10-09T12:00:00Z';
const event = { id:'fixture', name:'Event', startsAt, endsAt, modes:['regular'], sourceUrl:'https://example.test/event' };
const quest = { id:'offer', kind:'event', eventId:event.id, name:'Offer', level:1, faction:'Any', trader:'Fence', gates:{minimumLevel:1} };
const data = { source:{ mode:'regular' }, events:[event], quests:[quest] };
const opens = Date.parse(startsAt);
const closes = Date.parse(endsAt);
const result = (time, state = {}, catalog = data) => questAvailability(catalog,state,time).get(quest.id);

test('current event eligibility follows exact start and end and schedules the next catalogue update', () => {
  const upcoming = result(opens - 1);
  assert.equal(upcoming.status,'blocked');
  assert.equal(upcoming.eventStatus,'upcoming');
  assert.equal(upcoming.reasons[0].nextCheckAt,opens);
  const live = result(opens);
  assert.equal(live.status,'available');
  assert.equal(live.eventStatus,'active');
  assert.equal(live.reasons[0].nextCheckAt,closes);
  assert.equal(live.reasons[0].source,event.sourceUrl);
  const ended = result(closes);
  assert.equal(ended.status,'blocked');
  assert.equal(ended.eventStatus,'archived');
  assert.equal(ended.reasons[0].nextCheckAt,undefined);
});

test('recorded event history survives archive independently of current offer eligibility', () => {
  for (const [field,status] of [['activeQuests','active'],['completedQuests','completed'],['failedQuests','failed']]) {
    const historical = result(closes + 2000,{[field]:[quest.id]});
    assert.equal(historical.status,status);
    assert.equal(historical.eventStatus,'archived');
    assert.equal(historical.reasons[0].state,'unmet');
  }
  assert.equal(result(closes,{trackedQuests:[quest.id]}).status,'blocked');
});

test('unknown, missing and out-of-mode event windows cannot produce available offers', () => {
  for (const events of [[],[{...event, endsAt:null}]]) {
    const uncertain = result(opens,{}, {...data,events});
    assert.equal(uncertain.status,'needs-confirmation');
    assert.equal(uncertain.eventStatus,'unknown');
    assert.equal(uncertain.reasons[0].unknownKind,'source');
    assert.equal(uncertain.reasons[0].key,undefined);
  }
  assert.equal(result(opens,{}, {...data,source:{mode:'pve'}}).status,'blocked');
  const withLevel = { ...data,quests:[{...quest,level:12,gates:{minimumLevel:12}}] };
  assert.equal(result(opens,{level:1},withLevel).status,'blocked');
});
