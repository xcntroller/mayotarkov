import test from 'node:test';
import assert from 'node:assert/strict';
import { clockTimes } from '../src/ui.js';

test('raid time uses the sevenfold UTC clock and the Moscow offset', () => {
  assert.deepEqual(clockTimes(0).map(c => c.time), ['03:00','15:00']);
  assert.deepEqual(clockTimes(4 * 3_600_000).map(c => c.time), ['07:00','19:00']);
});
