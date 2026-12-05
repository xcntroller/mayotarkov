import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostedCompanion } from '../src/hosted-companion.js';

const sid = '188a4444-aabc-44cf-8db5-000000000001';
const batch = '188a4444-aabc-44cf-8db5-000000000002';
const hash = 'f'.repeat(64);
function fixture() {
  const map = new Map(),
    storage = {
      get length() {
        return map.size;
      },
      key: (i) => [...map.keys()][i],
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k)
    };
  const f = {
    ctx: { characterKey: 'pve', state: { companionStreamId: sid }, mode: 'pve', data: { source: {} } },
    remote: {
      streamId: sid,
      mode: 'pve',
      seasonId: null,
      paired: true,
      revision: 1,
      snapshotProfileRevision: 2,
      snapshotFingerprint: hash,
      batches: [],
      eftProfile: 'a'.repeat(24)
    },
    received: 0,
    cleanup: 0,
    uploads: 0,
    acks: 0,
    failAck: false,
    hostSaved: true,
    retained: true
  };
  const anchor = {
    status: () => ({ authenticated: true, digest: hash }),
    flush: async () => (f.hostSaved ? 2 : 0),
    unchanged: (n) => n === 2
  };
  const deliveries = {
    receive: async (_inbox, opts) => {
      assert.equal(opts.requireMarker, true);
      f.received++;
      return { acked: f.retained };
    },
    acknowledged: () => {
      f.cleanup++;
    }
  };
  f.init = () =>
    createHostedCompanion({
      host: anchor,
      current: () => f.ctx,
      storage: () => storage,
      snapshot: async () => ({ revision: hash, pack: {}, expiresAt: Infinity }),
      deliveries,
      api: async (path, method, body) => {
        if (path.endsWith('/state')) return structuredClone(f.remote);
        if (path.endsWith('/snapshot')) {
          f.uploads++;
          return { revision: ++f.remote.revision };
        }
        if (path.endsWith('/ack')) {
          assert.equal(body.profileRevision, 2);
          assert.equal(body.profileDigest, hash);
          f.acks++;
          if (f.failAck) throw Error('response lost');
          f.remote.batches = [];
          return { ok: true };
        }
        throw Error(path);
      }
    });
  return f;
}
test('idle tabs leave the current hosted scanner pack on the Pi', async () => {
  const f = fixture(),
    link = f.init();
  await link.poll();
  assert.equal(f.uploads, 0);
  await link.poll();
  assert.equal(f.uploads, 0);
  f.remote.revision++;
  f.remote.snapshotFingerprint = 'd'.repeat(64);
  await link.poll();
  assert.equal(f.uploads, 0);
});
test('when an ACK is lost the browser replays the still-pending payload after a profile restore, never acknowledges a declined event', async () => {
  const f = fixture();
  f.remote.batches = [{ id: batch, inbox: {} }];
  f.failAck = true;
  await f.init().poll();
  assert.equal(f.acks, 1);
  assert.equal(f.received, 1);
  assert.equal(f.cleanup, 0);
  f.failAck = false;
  f.retained = false;
  await f.init().poll();
  assert.equal(f.received, 2);
  assert.equal(f.acks, 1);
  f.retained = true;
  await f.init().poll();
  assert.equal(f.received, 3);
  assert.equal(f.acks, 2);
  assert.equal(f.cleanup, 1);
});
test('a lost success response is confirmed on retry without replaying an absent payload', async () => {
  const f = fixture();
  f.remote.batches = [{ id: batch, inbox: {} }];
  f.failAck = true;
  await f.init().poll();
  f.remote.batches = [];
  f.failAck = false;
  await f.init().poll();
  assert.equal(f.received, 1);
  assert.equal(f.cleanup, 1);
  assert.equal(f.acks, 2);
});
test('waiting desktop approvals stay on the host while the journal cannot confirm its revision', async () => {
  const f = fixture();
  f.remote.batches = [{ id: batch, inbox: {} }];
  f.hostSaved = false;
  await f.init().poll();
  assert.equal(f.acks, 0);
  assert.equal(f.cleanup, 0);
});
