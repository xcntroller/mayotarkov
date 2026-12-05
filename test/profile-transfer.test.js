import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import {
  backupJson,
  characterKey,
  emptyBackup,
  installBackup,
  readBackup,
  validateBackup
} from '../src/profile-backup.js';
import { createHostedProfile } from '../src/hosted-profile.js';

class Storage {
  entries = new Map();
  get length() {
    return this.entries.size;
  }
  key(i) {
    return [...this.entries.keys()][i];
  }
  getItem(key) {
    return this.entries.get(key) ?? null;
  }
  setItem(key, value) {
    this.entries.set(key, String(value));
  }
  removeItem(key) {
    this.entries.delete(key);
  }
}
const char = (db, scope, name, level) => db.setItem(characterKey(scope), JSON.stringify({ name, level }));
function service() {
  let value = null,
    previous = null,
    rev = 0;
  const digest = () => (value ? createHash('sha256').update(backupJson(value)).digest('hex') : null);
  async function api(path, method = 'GET', body) {
    if (path === '/status') return { hosted: true, authenticated: true };
    if (path === '/profile/previous') return { revision: rev - 1, profile: previous };
    if (path.startsWith('/profile') && method === 'GET')
      return path.endsWith('?since=' + rev + (digest() ? '&digest=' + digest() : ''))
        ? { revision: rev, digest: digest(), unchanged: true }
        : { revision: rev, digest: digest(), profile: structuredClone(value) };
    if (method === 'PUT') {
      if (body.baseRevision !== rev || body.baseDigest !== digest())
        throw Object.assign(new Error('Conflict'), { status: 409 });
      previous = value;
      value = structuredClone(body.profile);
      return { revision: ++rev, digest: digest() };
    }
    throw Error(path);
  }
  return {
    api,
    get profile() {
      return value;
    },
    get rev() {
      return rev;
    }
  };
}
const host = (db, svc, overrides = {}) =>
  createHostedProfile({
    api: svc.api,
    storage: () => db,
    lock: (_name, fn) => fn(),
    schedule: () => 0,
    cancel: () => {},
    ...overrides
  });

test('portable journal includes every character and reward and excludes browser/device credentials and caches', () => {
  const db = new Storage();
  char(db, 'regular', 'A', 12);
  char(db, 'pve', 'B', 24);
  char(db, 'seasonal.1', 'Old', 31);
  db.setItem('mayotarkov.account.shop-reward.v1.kord-pass-qbz', '1');
  db.setItem('mayotarkov.companion.api.v1.' + characterKey('pve'), 'secret');
  db.setItem('tarkov-buddy.mode.v1', 'pve');
  const out = readBackup(db);
  assert.deepEqual(Object.keys(out.characters), ['regular', 'pve', 'seasonal.1']);
  assert.deepEqual(out.shopRewards, ['kord-pass-qbz']);
  assert.doesNotMatch(backupJson(out), /secret|mode\.v1/);
  const destination = new Storage();
  char(destination, 'seasonal.2', 'Current', 2);
  installBackup(destination, out);
  assert.equal(readBackup(destination).characters['seasonal.2'].level, 2);
  assert.throws(() => validateBackup({ ...out, characters: { other: { name: 'bad' } } }));
  assert.throws(() => validateBackup({ schemaVersion: 1, items: [] }));
});
test('failed file restore rolls back previously written journals and leaves device settings intact', () => {
  const db = new Storage();
  char(db, 'regular', 'One', 3);
  char(db, 'pve', 'Two', 4);
  const original = readBackup(db);
  db.setItem = (key, value) => {
    if (key === characterKey('pve') && value.includes('New')) throw Error('quota');
    db.entries.set(key, String(value));
  };
  assert.throws(
    () =>
      installBackup(db, {
        ...emptyBackup(),
        characters: { regular: { name: 'New A' }, pve: { name: 'New B' } }
      }),
    /quota/
  );
  assert.deepEqual(readBackup(db), original);
});
test('new device recovers all saves, independent modes merge and missing local characters do not delete hosted progress', async () => {
  const service1 = service(),
    first = new Storage(),
    second = new Storage(),
    a = host(first, service1),
    b = host(second, service1);
  char(first, 'regular', 'One', 3);
  await a.detect();
  char(second, 'pve', 'Two', 4);
  await b.detect();
  await a.flush();
  assert.deepEqual(readBackup(first), service1.profile);
  assert.deepEqual(readBackup(second), service1.profile);
  char(first, 'regular', 'One', 14);
  char(second, 'pve', 'Two', 12);
  await b.flush();
  await a.flush();
  await b.flush();
  assert.equal(service1.profile.characters.pve.level, 12);
  assert.equal(service1.profile.characters.regular.level, 14);
  first.removeItem(characterKey('pve'));
  await a.flush();
  assert.equal(readBackup(first).characters.pve.level, 12);
  const empty = new Storage(),
    third = host(empty, service1);
  await third.detect();
  assert.deepEqual(readBackup(empty), service1.profile);
});
test('simultaneous offline edits to the same character require a current explicit choice and retain separate characters', async () => {
  const api = service(),
    one = new Storage(),
    two = new Storage(),
    a = host(one, api),
    b = host(two, api);
  char(one, 'regular', 'Old', 3);
  await a.detect();
  await b.detect();
  char(one, 'regular', 'On PC', 5);
  char(two, 'regular', 'On tablet', 4);
  char(two, 'pve', 'Other', 2);
  await a.flush();
  assert.equal(await b.flush(), 0);
  assert.deepEqual(b.status().conflicts, ['regular']);
  assert.equal(api.profile.characters.regular.name, 'On PC');
  char(one, 'regular', 'PC edited again', 7);
  await a.flush();
  assert.equal(await b.flush('remote'), 0);
  assert.equal(b.status().phase, 'conflict');
  await b.flush('remote');
  assert.equal(readBackup(two).characters.regular.level, 7);
  assert.equal(api.profile.characters.pve.name, 'Other');
  assert.ok(await b.previous());
});
test('a local edit during upload is not rolled back; the next sync includes it and stale remote updates are retried', async () => {
  const api = service(),
    db = new Storage();
  char(db, 'regular', 'One', 2);
  let race = true;
  const a = host(db, api, {
    api: async (path, method, body) => {
      const result = await api.api(path, method, body);
      if (method === 'PUT' && race) {
        race = false;
        char(db, 'regular', 'New', 8);
      }
      return result;
    }
  });
  await a.detect();
  assert.equal(readBackup(db).characters.regular.level, 8);
  await a.flush();
  assert.equal(api.profile.characters.regular.level, 8);
});

test('a replaced Pi volume with the same revision cannot overwrite an unrelated local character or accept a stale comparison', async () => {
  const first = service(),
    replacement = service(),
    db = new Storage(),
    separate = new Storage();
  char(db, 'regular', 'Original', 15);
  char(separate, 'regular', 'Replacement', 4);
  let target = first;
  const a = host(db, first, { api: (...args) => target.api(...args) });
  await a.detect();
  await host(separate, replacement).detect();
  target = replacement;
  assert.equal(await a.flush(), 0);
  assert.equal(a.status().phase, 'conflict');
  assert.equal(readBackup(db).characters.regular.name, 'Original');
  await a.flush('local');
  assert.equal(replacement.profile.characters.regular.name, 'Original');
});

test('partial historical journals survive restore and every invalid sample preserves the current character', async () => {
  const { readFile } = await import('node:fs/promises');
  const cases = JSON.parse(await readFile(new URL('./fixtures/profile-backup-cases.json', import.meta.url)));
  for (const sample of cases) {
    const db = new Storage();
    char(db, 'pve', 'Existing operator', 45);
    const before = readBackup(db),
      backup = { ...emptyBackup(), characters: { [sample.scope]: sample.character } };
    if (sample.valid) {
      installBackup(db, backup);
      assert.deepEqual(readBackup(db).characters[sample.scope], sample.character, sample.label);
    } else {
      assert.throws(() => validateBackup(backup), undefined, sample.label);
      assert.throws(() => installBackup(db, backup), undefined, sample.label);
      assert.deepEqual(readBackup(db), before, sample.label);
    }
  }
});
