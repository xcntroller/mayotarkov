import {
  backupJson,
  characterKey,
  emptyBackup,
  hasProgress,
  installBackup,
  mergeJournals,
  readBackup,
  signatures,
  validateBackup
} from './profile-backup.js';

const baselineKey = 'mayotarkov.host.profile-baseline.v1';
export async function hostRequest(path, method = 'GET', body) {
  const response = await fetch('/api/v2' + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000)
  });
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    const error = new Error(details.message || 'The journal host could not complete this request.');
    error.status = response.status;
    error.code = details.error;
    throw error;
  }
  return response.json();
}
const defaultLock = (name, work) =>
  globalThis.navigator?.locks ? navigator.locks.request(name, work) : work();
const validRevision = (n) => Number.isSafeInteger(n) && n >= 0;
const validDigest = (revision, value) =>
  revision === 0 ? value === null : typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function createHostedProfile({
  api = hostRequest,
  storage = () => localStorage,
  changed,
  installed,
  lock = defaultLock,
  canInstall = () => true,
  lockJournals = (_keys, work) => work(),
  schedule = setTimeout,
  cancel = clearTimeout
} = {}) {
  let status = {
    hosted: false,
    authenticated: false,
    phase: 'local',
    revision: 0,
    digest: null,
    message: '',
    conflicts: []
  };
  let running,
    timer,
    conflict,
    session = 0,
    lastSaved = '',
    probing;
  const paint = (fields) => {
    status = { ...status, ...fields };
    changed?.({ ...status });
  };
  function queued(delay = 650) {
    if (!status.authenticated) return;
    cancel(timer);
    timer = schedule(() => {
      timer = null;
      void flush();
    }, delay);
    timer?.unref?.();
  }
  function baseline() {
    try {
      const b = JSON.parse(storage().getItem(baselineKey));
      return validRevision(b?.revision) && validDigest(b.revision, b.digest) && b?.hashes?.characters
        ? b
        : null;
    } catch {
      return null;
    }
  }
  function unchanged(revision, digest = status.digest) {
    return (
      status.authenticated &&
      status.phase === 'saved' &&
      status.revision === revision &&
      status.digest === digest &&
      lastSaved === backupJson(readBackup(storage()))
    );
  }
  function fail(error) {
    lastSaved = '';
    if (error.status === 401) {
      session++;
      paint({ authenticated: false, phase: 'signed-out', message: 'Sign in to sync this browser.' });
    } else if (error.status === 409) {
      paint({ phase: 'pending', message: 'Another device saved changes. Checking both copies…' });
      queued(300);
    } else
      paint({ phase: 'offline', message: 'Changes are on this device. The host will retry when available.' });
  }
  async function synchronize(ticket, choice) {
    if (ticket !== session || !status.authenticated) return 0;
    const db = storage(),
      local = readBackup(db),
      written = backupJson(local),
      base = baseline();
    const localHashes =
      base && lastSaved === written && base.revision === status.revision && base.digest === status.digest
        ? base.hashes
        : await signatures(local);
    const missing =
      base && Object.keys(base.hashes.characters).some((scope) => !Object.hasOwn(local.characters, scope));
    const response = await api(
      '/profile' +
        (base && !missing ? '?since=' + base.revision + (base.digest ? '&digest=' + base.digest : '') : '')
    );
    if (ticket !== session) return 0;
    if (!validRevision(response.revision) || !validDigest(response.revision, response.digest))
      throw new Error('Unrecognized journal revision');
    // Another tab/edit may change storage while the request is in flight. Reconcile again against it.
    const stillCurrent = () => ticket === session && written === backupJson(readBackup(db));
    if (!stillCurrent()) {
      queued();
      return 0;
    }
    let next = local,
      nextHashes = localHashes;
    let remoteChanged = false;
    if (!response.unchanged) {
      if (response.profile === null && response.revision !== 0) throw new Error('Empty saved journal');
      const remote = response.profile ? validateBackup(response.profile) : emptyBackup();
      const remoteHashes = await signatures(remote);
      if (!stillCurrent()) {
        queued();
        return 0;
      }
      const validChoice =
        choice &&
        conflict?.revision === response.revision &&
        conflict?.digest === response.digest &&
        written === conflict?.written
          ? choice
          : null;
      const divergent =
        base &&
        (response.revision < base.revision ||
          (response.revision === base.revision && response.digest !== base.digest));
      const merged = mergeJournals(
        local,
        remote,
        divergent ? undefined : base?.hashes,
        localHashes,
        remoteHashes,
        validChoice
      );
      if (merged.conflicts.length && !validChoice) {
        conflict = { written, revision: response.revision, digest: response.digest };
        lastSaved = '';
        paint({
          phase: 'conflict',
          conflicts: merged.conflicts,
          message: 'Both copies contain edits to the same character.'
        });
        return 0;
      }
      next = merged.backup;
      nextHashes = await signatures(next);
      remoteChanged = backupJson(next) !== backupJson(remote);
    } else {
      if (!base || response.revision !== base.revision || response.digest !== base.digest)
        throw new Error('Invalid host revision');
      remoteChanged = backupJson(localHashes) !== backupJson(base.hashes);
    }
    if (!stillCurrent()) {
      queued();
      return 0;
    }
    const serialized = backupJson(next);
    if (serialized !== written && !canInstall()) {
      queued(3000);
      return 0;
    }
    let rev = response.revision,
      digest = response.digest;
    if (remoteChanged && hasProgress(next)) {
      const result = await api('/profile', 'PUT', { baseRevision: rev, baseDigest: digest, profile: next });
      if (
        !validRevision(result.revision) ||
        result.revision < rev ||
        !validDigest(result.revision, result.digest)
      )
        throw new Error('Invalid saved revision');
      rev = result.revision;
      digest = result.digest;
    }
    if (ticket !== session) return 0;
    if (!stillCurrent()) {
      // A newer local edit still needs sending. Save evidence of what the host accepted,
      // only if all of it was already local; otherwise re-merge the remote side as well.
      if (serialized === written)
        db.setItem(baselineKey, JSON.stringify({ revision: rev, digest, hashes: nextHashes }));
      queued();
      return 0;
    }
    if (serialized !== written) {
      const applied = await lockJournals(Object.keys(next.characters).map(characterKey), () => {
        if (!stillCurrent() || !canInstall()) return false;
        const keys = installBackup(db, next);
        installed?.(keys);
        return true;
      });
      if (!applied) {
        queued();
        return 0;
      }
    }
    db.setItem(baselineKey, JSON.stringify({ revision: rev, digest, hashes: nextHashes }));
    conflict = null;
    lastSaved = serialized;
    paint({ phase: 'saved', revision: rev, digest, message: '', conflicts: [] });
    return rev;
  }
  async function flush(choice) {
    if (!status.authenticated) return 0;
    if (running) {
      await running;
      if (choice) return flush(choice);
      return status.phase === 'saved' && unchanged(status.revision) ? status.revision : 0;
    }
    const ticket = session;
    running = Promise.resolve()
      .then(() => lock('mayotarkov.host-profile-write', () => synchronize(ticket, choice)))
      .catch((error) => {
        if (ticket === session) fail(error);
        return 0;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }
  async function detect() {
    const ticket = session;
    if (probing) return probing;
    probing = (async () => {
      try {
        const info = await api('/status');
        if (ticket !== session || info?.hosted !== true) return;
        if (status.authenticated && !info.authenticated) session++;
        paint({
          hosted: true,
          authenticated: info.authenticated === true,
          phase: info.authenticated ? 'pending' : 'signed-out',
          message: ''
        });
        if (info.authenticated) await flush();
      } catch {
        /* Static installations still have portable journal files. */
      } finally {
        probing = null;
      }
    })();
    return probing;
  }
  async function login(key) {
    try {
      if (globalThis.isSecureContext === false)
        throw new Error('Open the journal over HTTPS before entering the owner key.');
      await api('/session', 'POST', { key });
      session++;
      paint({ authenticated: true, hosted: true, phase: 'pending', message: '' });
      await flush();
      return true;
    } catch (e) {
      paint({
        message:
          e.status === 401
            ? 'The owner key was declined.'
            : e.status === 429
              ? 'Too many attempts. Try again later.'
              : e.message
      });
      return false;
    }
  }
  async function logout() {
    try {
      await api('/session', 'DELETE');
      session++;
      cancel(timer);
      conflict = null;
      lastSaved = '';
      paint({
        authenticated: false,
        phase: 'signed-out',
        revision: 0,
        conflicts: [],
        message: 'Signed out. This device keeps its local journal.'
      });
      return true;
    } catch {
      paint({ message: 'Could not sign out. Reconnect to the host and retry.' });
      return false;
    }
  }
  async function previous() {
    const result = await api('/profile/previous');
    if (!result.profile) throw new Error('The host has no earlier revision yet.');
    return validateBackup(result.profile);
  }
  return { status: () => ({ ...status }), detect, login, logout, flush, unchanged, queue: queued, previous };
}
