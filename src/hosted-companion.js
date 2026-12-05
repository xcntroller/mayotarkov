import { streamId } from './companion-deliveries.js';
import { hostRequest } from './hosted-profile.js';
import { esc } from './ui.js';

const initial = () => ({
  character: '',
  known: false,
  paired: false,
  code: '',
  expires: 0,
  message: '',
  busy: false,
  pending: 0
});
export function createHostedCompanion({
  host,
  current,
  snapshot,
  deliveries,
  api = hostRequest,
  changed,
  storage = () => localStorage
}) {
  let state = initial(),
    running = false,
    stamp,
    version = 0,
    dirty = true,
    timer;
  const paint = (fields) => {
    state = { ...state, ...fields };
    changed?.(state);
  };
  const context = () => (host.status().authenticated ? current() : null);
  const keyOf = (ctx) => ctx && [ctx.characterKey, ctx.state.companionStreamId].join('|');
  function ackKey(sid, id) {
    return 'mayotarkov.host.ack.v1.' + sid + '.' + id;
  }
  function pendingAcks(sid) {
    const db = storage(),
      prefix = ackKey(sid, ''),
      ids = [];
    for (let i = 0; i < db.length; i++) {
      const key = db.key(i);
      if (key?.startsWith(prefix) && streamId(key.slice(prefix.length))) ids.push(key.slice(prefix.length));
    }
    return ids;
  }
  function reset() {
    version++;
    stamp = null;
    dirty = true;
    clearTimeout(timer);
    state = initial();
    changed?.(state);
  }
  function queue() {
    dirty = true;
    if (!running && context()?.state?.companionStreamId) {
      clearTimeout(timer);
      timer = setTimeout(() => void poll(), 700);
      timer.unref?.();
    }
  }
  async function poll() {
    if (running) return;
    const ctx = context(),
      sid = streamId(ctx?.state.companionStreamId),
      key = keyOf(ctx);
    if (!sid || !key) {
      if (state.character) reset();
      return;
    }
    if (state.character !== key) {
      reset();
      paint({ character: key });
    }
    const ticket = version,
      live = () => ticket === version && keyOf(context()) === key;
    const path = '/streams/' + sid;
    running = true;
    try {
      const remote = await api(path + '/state');
      if (!live()) return;
      if (
        remote.streamId !== sid ||
        remote.mode !== ctx.mode ||
        remote.seasonId !== (ctx.data.source.season?.id || null) ||
        !Array.isArray(remote.batches)
      )
        throw new Error('The saved connection belongs to another character.');
      paint({
        known: Boolean(remote.paired || remote.codeExpiresAt),
        paired: remote.paired,
        message: '',
        pending: remote.batches.length,
        ...(!remote.codeExpiresAt || Date.now() >= state.expires ? { code: '', expires: 0 } : {})
      });
      const savedAcks = pendingAcks(sid);
      if (!remote.paired && !remote.batches.length && !savedAcks.length) return;
      // A replacement code may coexist with the old device until it is redeemed or expires.
      let revision = await host.flush(),
        digest = host.status().digest;
      if (!live() || !revision || !host.unchanged(revision, digest)) return;
      const now = context();
      if (remote.paired && (dirty || stamp?.revision !== remote.revision || Date.now() >= stamp?.expiresAt)) {
        dirty = false;
        const built = await snapshot(now);
        if (!live() || dirty || !host.unchanged(revision, digest)) return;
        // Another signed-in browser may just have refreshed the same character. A timestamp
        // difference in its pack must not make idle tabs repeatedly upload megabytes.
        const peerCurrent = remote.revision > 0 && remote.snapshotProfileRevision === revision;
        if (
          peerCurrent &&
          (remote.snapshotFingerprint === built.revision ||
            (stamp?.digest === built.revision && stamp.revision !== remote.revision))
        ) {
          stamp = { revision: remote.revision, digest: built.revision, expiresAt: built.expiresAt };
        } else if (stamp?.digest !== built.revision || stamp?.revision !== remote.revision) {
          const result = await api(
            path + '/snapshot',
            'PUT',
            `{"baseRevision":${remote.revision},"profileRevision":${revision},"profileDigest":${JSON.stringify(digest)},"snapshotFingerprint":${JSON.stringify(built.revision)},"pack":${built.json || JSON.stringify(built.pack)}}`
          );
          if (!live()) return;
          stamp = { revision: result.revision, digest: built.revision, expiresAt: built.expiresAt };
        } else stamp.expiresAt = built.expiresAt;
      }
      if ((!remote.batches.length && !savedAcks.length) || now.readOnly) return;
      // Only skip the HTTP receive when the server no longer has the payload. A browser
      // or database restore can undo progress after a lost acknowledgment response.
      const available = new Set(remote.batches.map((batch) => batch.id));
      const accepted = new Set(savedAcks.filter((id) => !available.has(id)));
      for (const batch of remote.batches) {
        if (!live()) return;
        const result = await deliveries.receive(batch.inbox, {
          ctx: context(),
          batchId: batch.id,
          streamId: sid,
          eftProfile: remote.eftProfile,
          isCurrent: live,
          requireMarker: true
        });
        if (result?.acked) accepted.add(batch.id);
      }
      if (!live() || !accepted.size) return;
      revision = await host.flush();
      digest = host.status().digest;
      if (!live() || !revision || !host.unchanged(revision, digest)) return;
      const ids = [...accepted].slice(0, 100);
      for (const id of ids) storage().setItem(ackKey(sid, id), '1');
      let ack;
      try {
        ack = await api(path + '/ack', 'POST', {
          batchIds: ids,
          profileRevision: revision,
          profileDigest: digest
        });
      } catch (error) {
        if (error.code === 'ack_missing') for (const id of ids) storage().removeItem(ackKey(sid, id));
        throw error;
      }
      if (ack.ok !== true) throw new Error('The host could not acknowledge the approved updates.');
      for (const id of ids) {
        if (!live()) return;
        await deliveries.acknowledged(id, { ctx: context(), streamId: sid });
        if (live()) storage().removeItem(ackKey(sid, id));
      }
      if (live()) paint({ pending: Math.max(0, remote.batches.filter((b) => !accepted.has(b.id)).length) });
    } catch (e) {
      if (live()) {
        dirty = true;
        if (e.status === 404) {
          stamp = null;
          paint({ known: false, paired: false, code: '', message: '' });
        } else if (e.status === 409) {
          void host.flush();
          paint({ message: 'Checking the latest journal before retrying…' });
        } else
          paint({
            message:
              e.status === 401
                ? 'Sign in under Journal backups to sync.'
                : 'Host sync paused. Your changes will retry.'
          });
      }
    } finally {
      running = false;
    }
  }
  async function issue() {
    if (state.busy) return;
    const ctx = context();
    if (!ctx || ctx.readOnly) return;
    const expected = ctx.characterKey;
    paint({ busy: true, message: '' });
    try {
      const sid = await ctx.ensureCompanionStream();
      if (!sid || context()?.characterKey !== expected) return;
      const rev = await host.flush();
      if (!rev || !host.unchanged(rev))
        throw new Error('Sync this character in Journal backups before pairing.');
      const key = keyOf(context());
      const answer = await api('/links', 'POST', {
        streamId: sid,
        mode: ctx.mode,
        seasonId: ctx.data.source.season?.id || null
      });
      if (keyOf(context()) !== key || key !== [expected, sid].join('|')) return;
      if (!/^[A-Z2-7]{16}$/.test(answer.code)) throw new Error('The host returned an invalid pairing code.');
      version++;
      paint({
        character: key,
        known: true,
        code: answer.code,
        expires: answer.expiresAt * 1000,
        message: ''
      });
    } catch (e) {
      if (context()?.characterKey === expected) paint({ message: e.message });
    } finally {
      paint({ busy: false });
    }
  }
  async function revoke() {
    const ctx = context(),
      sid = streamId(ctx?.state.companionStreamId),
      key = keyOf(ctx);
    if (!sid || state.busy) return;
    paint({ busy: true });
    try {
      await api('/streams/' + sid, 'DELETE');
      if (keyOf(context()) === key) {
        reset();
        paint({ character: key, message: 'Device disconnected.' });
      }
    } catch (e) {
      if (keyOf(context()) === key) paint({ message: e.message });
    } finally {
      paint({ busy: false });
    }
  }
  return { status: () => ({ ...state }), poll, queue, issue, revoke, reset };
}
export function renderHostedLink() {
  return `<section data-hosted-companion hidden><h2>Connect to this host</h2><p data-hc-status role="status"></p>
    <button class="btn" data-hc-backup>Open journal backups</button>
    <div class="rb-actions" data-hc-actions hidden><button class="btn primary" data-hc-code>Get desktop pairing code</button><button class="btn" data-hc-revoke hidden>Disconnect device…</button></div>
    <div data-hc-confirm hidden><p>Disconnect this character’s desktop companion?</p><button class="btn" data-hc-confirm-revoke>Disconnect</button> <button class="btn" data-hc-cancel>Cancel</button></div>
    <div data-hc-issued hidden><p>Open <strong>Link journal… → Hosted journal</strong> on the gaming PC. Enter this site address and the code.</p>
    <p><code>${esc(location.origin)}</code><br><strong data-hc-value></strong></p></div></section>`;
}
export function paintHostedLink(container, host, link, readOnly = false) {
  const box = container?.querySelector('[data-hosted-companion]');
  if (!box) return;
  const get = (sel) => box.querySelector(sel);
  box.hidden = !host.hosted;
  const legacy = container.querySelector('[data-host-legacy]');
  if (legacy) legacy.hidden = host.hosted;
  get('[data-hc-backup]').hidden = host.authenticated && host.phase !== 'conflict';
  get('[data-hc-backup]').textContent = host.authenticated ? 'Open journal backups' : 'Sign in to get a pairing code';
  get('[data-hc-actions]').hidden = !host.authenticated;
  get('[data-hc-code]').disabled = link.busy || readOnly || host.phase === 'conflict';
  get('[data-hc-code]').textContent = link.paired ? 'Get replacement code' : 'Get desktop pairing code';
  get('[data-hc-revoke]').hidden = !link.known;
  get('[data-hc-confirm-revoke]').disabled = link.busy;
  const valid = Boolean(host.authenticated && link.code && link.expires > Date.now());
  get('[data-hc-issued]').hidden = !valid;
  get('[data-hc-value]').textContent = valid ? link.code.match(/.{4}/g).join(' ') : '';
  if (!link.known || !host.authenticated) get('[data-hc-confirm]').hidden = true;
  get('[data-hc-status]').textContent = host.authenticated
    ? link.message ||
      (host.phase === 'conflict'
        ? 'Resolve the journal copies to resume syncing.'
        : link.paired
          ? link.pending
            ? `${link.pending} desktop update batches waiting.`
            : 'Desktop connected to this character.'
          : valid
            ? 'Pairing code ready for five minutes.'
            : 'Pair the desktop companion on your gaming PC with this character.')
    : 'Sign in to your journal host to connect a desktop.';
}
export function bindHostedLink(ctx, container) {
  if (!ctx.hostedProfile || !ctx.hostedCompanion) return;
  const box = container.querySelector('[data-hosted-companion]'),
    get = (sel) => box.querySelector(sel);
  get('[data-hc-backup]').onclick = ctx.openVault;
  get('[data-hc-code]').onclick = () => ctx.hostedCompanion.issue();
  get('[data-hc-revoke]').onclick = () => {
    get('[data-hc-confirm]').hidden = false;
    get('[data-hc-cancel]').focus();
  };
  get('[data-hc-cancel]').onclick = () => {
    get('[data-hc-confirm]').hidden = true;
    get('[data-hc-revoke]').focus();
  };
  get('[data-hc-confirm-revoke]').onclick = () => ctx.hostedCompanion.revoke();
  paintHostedLink(container, ctx.hostedProfile.status(), ctx.hostedCompanion.status(), ctx.readOnly);
}
