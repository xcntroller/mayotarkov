import {
  backupJson,
  emptyBackup,
  hasProgress,
  installBackup,
  maxBackupBytes,
  readBackup,
  scopeLabel,
  validateBackup
} from './profile-backup.js';
import { esc } from './ui.js';

function summary(backup) {
  const rows = Object.entries(backup.characters).map(
    ([scope, char]) =>
      `<li><strong>${esc(scopeLabel(scope))}</strong> · ${esc(char.name || 'Operator')} · Level ${esc(char.level || 1)}</li>`
  );
  return rows.length ? `<ul>${rows.join('')}</ul>` : '<p>No saved characters.</p>';
}
export function bindVault(
  root,
  { host, exportLocal, afterRestore, canRestore, restoreLock = (_scopes, fn) => fn() }
) {
  root.innerHTML = `<h2 tabindex="-1">Journal backups</h2><div data-vault-host hidden><h3>Journal host</h3>
    <form data-vault-login><label>Owner key<input type="password" name="key" required autocomplete="current-password" maxlength="256"></label>
    <button class="btn primary" type="submit">Sign in to sync</button></form>
    <div class="rb-actions" data-vault-connected hidden><button type="button" class="btn" data-vault-refresh>Sync now</button><button type="button" class="btn" data-vault-previous>Review previous backup</button><button type="button" class="btn" data-vault-signout>Sign out</button></div>
    <div data-vault-conflict hidden><p data-conflict-names></p><div class="rb-actions"><button type="button" class="btn" data-vault-choice="remote">Use host copy</button><button type="button" class="btn" data-vault-choice="local">Use this device’s copy</button></div></div>
    <p data-vault-status role="status"></p></div>
    <h3>Backup file</h3><p>Includes all characters, archived seasons and claimed shop rewards.</p>
    <div class="rb-actions"><button type="button" class="btn" data-vault-export>Download backup</button><button type="button" class="btn" data-vault-import>Restore from file…</button></div>
    <input type="file" accept=".json,application/json" data-vault-file hidden>
    <div data-vault-preview hidden><h3>Restore these characters?</h3><div data-vault-records></div>
    <p>These characters and shop rewards will replace their saved copies. Your other characters stay in the journal.</p>
    <button type="button" class="btn primary" data-vault-restore>Restore backup</button></div>
    <button type="button" class="btn" data-vault-cancel hidden>Cancel</button>
    <p data-vault-feedback role="status"></p>`;
  const get = (sel) => root.querySelector(sel),
    message = (text) => {
      get('[data-vault-feedback]').textContent = text;
    };
  let staged = null;
  let selection = 0;
  const isOpen = () => root.isConnected && (root.closest('dialog')?.open ?? true);
  function clear() {
    selection++;
    staged = null;
    get('[data-vault-preview]').hidden = true;
    get('[data-vault-cancel]').hidden = true;
    get('[data-vault-file]').value = '';
  }
  async function loadPreview(read) {
    clear();
    const request = selection;
    const current = () => selection === request && isOpen();
    get('[data-vault-cancel]').hidden = false;
    message('Reading backup…');
    try {
      const backup = await read();
      if (current()) preview(backup);
    } catch (error) {
      if (!current()) return;
      get('[data-vault-cancel]').hidden = true;
      message(error instanceof SyntaxError ? 'The file is not valid JSON.' : error.message);
    }
  }
  root.querySelector('[data-vault-login]').onsubmit = async (e) => {
    e.preventDefault();
    const field = e.currentTarget.elements.key,
      button = e.currentTarget.querySelector('button');
    button.disabled = true;
    const key = field.value;
    field.value = '';
    try {
      await host.login(key);
    } finally {
      button.disabled = false;
    }
  };
  function preview(backup) {
    if (!hasProgress(backup)) throw new Error('This backup has no saved progress.');
    staged = { backup, original: backupJson(exportLocal()) };
    get('[data-vault-records]').innerHTML = summary(backup);
    get('[data-vault-preview]').hidden = false;
    message(host.status().authenticated ? 'Restored changes will also sync to your host.' : '');
    get('[data-vault-restore]').focus();
  }
  get('[data-vault-previous]').onclick = () => loadPreview(() => host.previous());
  get('[data-vault-signout]').onclick = () => host.logout();
  get('[data-vault-refresh]').onclick = () => host.flush();
  for (const button of root.querySelectorAll('[data-vault-choice]'))
    button.onclick = () => host.flush(button.dataset.vaultChoice);
  get('[data-vault-export]').onclick = () => {
    try {
      const backup = exportLocal();
      if (!hasProgress(backup)) {
        message('Set up a character or record progress before exporting.');
        return;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      const a = root.ownerDocument.createElement('a');
      a.href = url;
      a.download = 'mayotarkov-journal-' + new Date().toISOString().slice(0, 10) + '.json';
      root.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      message('Backup downloaded.');
    } catch {
      message('Could not read the journal for export.');
    }
  };
  get('[data-vault-import]').onclick = () => get('[data-vault-file]').click();
  get('[data-vault-file]').onchange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    return loadPreview(async () => {
      if (file.size > maxBackupBytes) throw new Error('Choose a backup smaller than 8 MiB.');
      return validateBackup(JSON.parse(await file.text()));
    });
  };
  get('[data-vault-restore]').onclick = async () => {
    const chosen = staged;
    if (!chosen) return;
    try {
      await restoreLock(Object.keys(chosen.backup.characters), () => {
        if (staged !== chosen || !isOpen()) return;
        if (!canRestore() || chosen.original !== backupJson(exportLocal())) {
          clear();
          message('The journal changed. Select the file again to compare the latest copy.');
          return;
        }
        const local = readBackup(localStorage);
        const merged = {
          ...emptyBackup(),
          characters: { ...local.characters, ...chosen.backup.characters },
          shopRewards: chosen.backup.shopRewards
        };
        const keys = installBackup(localStorage, merged);
        afterRestore(keys);
        clear();
        host.queue();
        message('Journal restored.');
      });
    } catch (e) {
      if (staged === chosen && isOpen()) message('Restore did not complete. ' + e.message);
    }
  };
  get('[data-vault-cancel]').onclick = () => {
    clear();
    message('');
    get('[data-vault-import]').focus();
  };
  paintVault(root, host.status());
}
export function paintVault(root, status) {
  if (!root?.isConnected) return;
  const get = (sel) => root.querySelector(sel);
  get('[data-vault-host]').hidden = !status.hosted;
  get('[data-vault-login]').hidden = status.authenticated;
  get('[data-vault-connected]').hidden = !status.authenticated;
  get('[data-vault-previous]').hidden = status.revision < 2;
  get('[data-vault-conflict]').hidden = status.phase !== 'conflict';
  get('[data-conflict-names]').textContent =
    'Choose a copy for ' +
    status.conflicts.map(scopeLabel).join(', ') +
    '. Download a backup first to keep this device’s version.';
  get('[data-vault-status]').textContent =
    status.message ||
    (status.authenticated
      ? status.phase === 'saved'
        ? 'Saved on this device and your host.'
        : 'Checking saved progress…'
      : 'Use the owner key from your host to recover and sync your journal.');
}
