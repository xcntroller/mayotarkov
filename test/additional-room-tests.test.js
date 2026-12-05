import test from 'node:test';
import assert from 'node:assert/strict';
import { additionalRoomTests } from '../src/additional-room-tests.js';
import { KORD_SEASON_ID } from '../src/modes.js';

test('room observations identify the exact lock, map, season and sample size', () => {
  const redCard = '5c1d0efb86f7744baf2e7b7b';
  const [red] = additionalRoomTests('The Lab',redCard);
  assert.equal(red.seasonId,KORD_SEASON_ID);
  assert.equal(red.mode,'seasonal');
  assert.equal(red.mean,1001421);
  assert.equal(red.openings,10);
  assert.match(red.costCaveat,/arsenal/i);
  assert.deepEqual(additionalRoomTests('The Lab (Dark)',redCard),[]);
  // A featured LEDX was one of the recorded finds. It is not the key to this room.
  assert.deepEqual(additionalRoomTests('The Lab','5c0530ee86f774697952d952'),[]);
  const [cottage] = additionalRoomTests('Shoreline','5a0eb6ac86f7743124037a28');
  assert.equal(cottage.openings,11);
});

test('the Woods stash retains the original PvP gross per opening', () => {
  const stashKey = '5d08d21286f774736e7c94c3';
  const [sample] = additionalRoomTests('Woods',stashKey);
  assert.equal(sample.mode,'regular');
  assert.equal(sample.mean,390617);
  assert.equal(sample.url,'https://raidsignal.com/keys/shturmans-stash-pvp');
  assert.equal(sample.seasonId,undefined);
  assert.deepEqual(additionalRoomTests('Customs',stashKey),[]);
});
