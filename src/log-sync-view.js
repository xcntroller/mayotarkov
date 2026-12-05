import { esc, icon } from './ui.js';
import { MODES } from './modes.js';

const pageSize = 30;
const localTime = new Intl.DateTimeFormat(undefined,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
const page = { source:'', index:0, scrollTop:0 };
const phases = {
  idle:['file-text','No folder selected'], reading:['refresh-cw','Reading logs'], preview:['list-checks','Preview'],
  watching:['radio','Watching folder'], error:['triangle-alert','Sync interrupted'],
};
const statuses = {
  active:'Active', started:'Active', complete:'Completed', completed:'Completed', success:'Completed',
  fail:'Failed', failed:'Failed', available:'Available', blocked:'Locked', none:'Unrecorded', unrecorded:'Unrecorded',
};
const statusName = value => statuses[String(value || 'none').toLowerCase()] || String(value || 'Unrecorded');
const disabled = cond => cond ? ' disabled' : '';
const isBusy = s => s.busy || s.phase === 'reading';

function timestamp(value) {
  const time = typeof value === 'number' ? (value > 0 && value < 1e11 ? value * 1000 : value) : Date.parse(value);
  return Number.isFinite(time) && time > 0 && Number.isFinite(new Date(time).getTime()) ? time : 0;
}

function timeLabel(value) {
  const time = timestamp(value);
  return time ? `<time datetime="${new Date(time).toISOString()}">${esc(localTime.format(time))}</time>` : '';
}

function destination(ctx) { return ctx.modeLabel || MODES[ctx.mode] || 'Current character'; }

function filePicker(primary, busy) {
  return `<label class="ls-file-pick ${primary ? 'btn primary' : 'ls-text-action'}">${primary ? icon('file-text',16) : ''}
    <span>${primary ? 'Choose Logs folder' : 'Choose for one-time import'}</span>
    <input id="ls-files" data-ls-files type="file" webkitdirectory multiple${disabled(busy)}></label>`;
}

function inboxControls(ctx,busy) {
  const s = ctx.sync;
  const filename = ['mayotarkov',ctx.mode,ctx.seasonId,'quest-inbox'].filter(Boolean).join('-') + '.json';
  return `<div class="ls-inbox"><h3>Desktop companion</h3>
    <p>Import the changes you approved in the companion.${ctx.canPickFolder ? ' Link its inbox folder to receive future approvals while this journal is open.' : ''}</p>
    <div class="ls-pickers">${ctx.canPickFolder ? `<button id="ls-watch-inbox" class="btn" type="button" data-ls-pick-inbox${disabled(busy)}>Link inbox folder</button>` : ''}
      <label class="ls-file-pick ls-text-action"><span>Open inbox file</span><input id="ls-inbox-file" type="file" accept=".json,application/json" data-ls-inbox-file${disabled(busy)}></label></div>
    ${ctx.canPickFolder ? `<small>Inbox filename · ${esc(filename)}</small>` : ''}
    ${s.boundProfile ? `<details><summary>Paired EFT character · …${esc(s.boundProfile.slice(-6))}</summary>
      <p>Unpair to choose a different EFT source for this journal.</p><button class="btn" type="button" data-ls-unpair${disabled(busy)}>Unpair source character</button></details>` : ''}</div>`;
}

function sourceControls(ctx) {
  const s = ctx.sync;
  const watching = s.phase === 'watching';
  const busy = isBusy(s) || ctx.readOnly;
  const hasSource = Boolean(s.folderName || s.watchable || ['preview','watching'].includes(s.phase));
  const profiles = s.profiles || [];
  const selectedIndex = profiles.findIndex(p => p.value === s.profile);
  const checkedAt = timeLabel(s.lastChecked);
  const invalidDate = !s.since || (s.today && s.since > s.today);
  return `<section class="ls-source" aria-label="Log source">
    ${!watching ? `<div class="ls-instructions">Choose the <strong>Logs</strong> folder from your Tarkov installation. The files are read on this device.</div>
    <div class="ls-pickers">${ctx.canPickFolder ? `<button id="ls-pick" class="btn primary" type="button" data-ls-pick${disabled(busy)}>${icon('file-text',16)} ${hasSource ? 'Change Logs folder' : 'Choose Logs folder'}</button>` : ''}
      ${filePicker(!ctx.canPickFolder,busy)}</div>${!ctx.canPickFolder ? '<p class="ls-note">This browser supports one-time folder imports.</p>' : ''}${inboxControls(ctx,busy)}` : ''}
    ${hasSource ? `<div class="ls-source-label">${icon('file-text',14)} ${s.inbox ? 'Approved quest inbox' : 'Logs folder'}${checkedAt ? `<span>Last checked ${checkedAt}</span>` : ''}</div>` : ''}
    ${s.inbox && s.profile ? `<p class="ls-note">EFT character · …${esc(s.profile.slice(-6))}</p>` : ''}
    ${!s.inbox && (hasSource || profiles.length) ? `<div class="ls-filters">
      <label for="ls-profile">Source character<select id="ls-profile" data-ls-profile${disabled(watching || busy || !profiles.length)}>
        <option value=""${selectedIndex === -1 ? ' selected' : ''}>${profiles.length ? 'Select a character' : 'No character found'}</option>
        ${profiles.map((p,i) => `<option value="${i}"${i === selectedIndex ? ' selected' : ''}>${esc(p.label || 'Character ' + (i+1))}</option>`).join('')}</select></label>
      <label for="ls-since">Import from <small>Local date</small><input type="date" id="ls-since" data-ls-since value="${esc(s.since || '')}"${s.today ? ` max="${esc(s.today)}"` : ''} required${invalidDate ? ' aria-invalid="true" aria-describedby="ls-date-help"' : ''}${disabled(watching || busy)}>
        ${invalidDate ? '<small id="ls-date-help">Choose today or an earlier date.</small>' : ''}</label>
    </div>` : ''}</section>`;
}

function countSummary(counts) {
  const caption = (n,one,many) => n + ' ' + (n === 1 ? one : many);
  const labels = [caption(counts.changes || 0,'change','changes')];
  if (counts.conflicts) labels.push(caption(counts.conflicts,'conflict','conflicts'));
  if (counts.unchanged) labels.push(counts.unchanged + ' unchanged');
  if (counts.skipped) labels.push(counts.skipped + ' skipped');
  return labels.map(label => `<span>${esc(label)}</span>`).join('');
}

function previewRow(row, editable) {
  const conflict = row.action === 'conflict';
  const unchanged = row.action === 'unchanged';
  const journal = statusName(row.previous);
  const incoming = statusName(row.status);
  const different = journal !== incoming;
  const label = conflict || (unchanged && different) ? `Journal · ${esc(journal)} &nbsp; / &nbsp; Log · ${esc(incoming)}`
    : `${esc(incoming)}${unchanged ? ' · Already recorded' : ''}`;
  const explain = conflict || (unchanged ? different : !different);
  const when = timeLabel(row.time);
  return `<li class="ls-row${conflict ? ' ls-conflict' : ''}">${icon(conflict ? 'triangle-alert' : unchanged ? 'check' : 'arrow-right',15)}
    <div><strong>${esc(row.name || 'Unlisted quest')}</strong><span>${label}</span>
    ${explain && row.reason ? `<small>${esc(row.reason)}</small>` : ''}${when ? `<small>${when}</small>` : ''}</div>
    ${conflict && row.resolvable && row.questId ? `<label class="ls-resolve"><input id="ls-resolve-${esc(row.questId)}" type="checkbox" data-ls-resolve="${esc(row.questId)}"${row.selected ? ' checked' : ''}${disabled(!editable)} aria-label="Use log for ${esc(row.name || 'this quest')}"> Use log</label>` : ''}</li>`;
}

function previewBody(ctx) {
  const s = ctx.sync;
  const sorted = [...(s.rows || [])].sort((a,b) => timestamp(b.time) - timestamp(a.time));
  const key = JSON.stringify([destination(ctx),s.profile,s.since]);
  if (key !== page.source) { page.source = key; page.index = 0; page.scrollTop = 0; }
  const last = Math.max(0,Math.ceil(sorted.length / pageSize) - 1);
  page.index = Math.min(last,Math.max(0,page.index));
  const start = page.index * pageSize;
  const counts = s.counts || {};
  const editable = s.phase === 'preview' && !isBusy(s) && !ctx.readOnly;
  const conflictsHelp = editable && sorted.some(row => row.action === 'conflict' && row.resolvable)
    ? 'Select “Use log” to replace a conflicting journal status.' : 'Conflicting changes are skipped.';
  return `<div class="ls-preview-head"><h3>Quest changes</h3><div class="ls-counts">${countSummary(counts)}</div></div>
    ${counts.conflicts ? `<p class="ls-note">${conflictsHelp}</p>` : ''}
    ${sorted.length ? `<ul class="ls-rows" id="ls-preview-list" tabindex="0" aria-label="Quest changes, most recent first">${sorted.slice(start,start+pageSize).map(row => previewRow(row,editable)).join('')}</ul>`
      : '<p class="ls-empty">No quest changes to display for this character and date.</p>'}
    ${last ? `<nav class="ls-pages" aria-label="Quest changes pages"><span aria-live="polite">${start+1}–${Math.min(start+pageSize,sorted.length)} of ${sorted.length}</span>
      <button id="ls-prev" type="button" data-ls-page="-1" aria-label="Previous quest changes"${disabled(!page.index)}>${icon('chevron-left',16)}</button>
      <button id="ls-next" type="button" data-ls-page="1" aria-label="Next quest changes"${disabled(page.index === last)}>${icon('chevron-right',16)}</button></nav>` : ''}`;
}

function applyControls(ctx) {
  const s = ctx.sync;
  const busy = isBusy(s);
  if (s.phase === 'watching') return `<footer class="ls-actions">
    <button id="ls-refresh" type="button" class="btn" data-ls-refresh${disabled(busy)}>${icon('refresh-cw',15)} Check now</button>
    <button id="ls-stop" type="button" class="btn" data-ls-stop>${icon('square',13)} Stop watching</button></footer>`;
  if (s.phase === 'error') return s.folderName ? `<footer class="ls-actions"><button id="ls-refresh" class="btn" data-ls-refresh type="button"${disabled(ctx.readOnly || busy)}>Retry reading</button></footer>` : '';
  if (s.phase !== 'preview') return '';
  const changes = s.counts?.changes || 0;
  return `<footer class="ls-commit">${s.watchable ? '<p class="ls-note">Watching applies new matching quest changes while this page is open.</p>' : ''}
    <div class="ls-actions"><button id="ls-apply" class="btn${s.watchable ? '' : ' primary'}" type="button" data-ls-apply${disabled(ctx.readOnly || busy || !s.canApply)}>${icon('check',15)} Apply once</button>
      ${s.watchable ? `<button id="ls-watch" class="btn primary" type="button" data-ls-watch${disabled(ctx.readOnly || busy || !s.canWatch)}>${icon('radio',15)} ${changes ? 'Apply &amp; watch' : 'Start watching'}</button>` : ''}</div></footer>`;
}

export function renderLogSync(ctx) {
  const s = ctx.sync;
  if (s.phase === 'idle') { page.index = 0; page.scrollTop = 0; }
  const [glyph,phase] = phases[s.phase] || phases.idle;
  const showPreview = ['preview','watching'].includes(s.phase);
  return `<button class="dialog-close icon-btn" data-dismiss type="button" aria-label="Close dialog">${icon('x',20)}</button>
    <section class="log-sync" data-ls-phase="${esc(s.phase)}" aria-labelledby="ls-title">
      <header class="ls-header"><div class="ls-target">${icon('circle-user',15)} Journal · ${esc(destination(ctx))}</div><h2 id="ls-title">Game log sync</h2></header>
      <div class="ls-state"><span>${icon(glyph,15)}${s.inbox && s.phase === 'watching' ? 'Watching approved inbox' : phase}</span>${s.phase === 'watching' ? '<small>Automatic updates on</small>' : ''}</div>
      ${ctx.readOnly ? '<p class="ls-note">This character’s journal is read-only.</p>' : ''}
      ${s.message ? `<p class="ls-feedback" role="${s.phase === 'error' ? 'alert' : 'status'}">${esc(s.message)}</p>` : ''}
      ${sourceControls(ctx)}${showPreview ? `<section class="ls-preview" aria-label="Quest change preview">${previewBody(ctx)}</section>` : ''}
      ${applyControls(ctx)}</section>`;
}

export function bindLogSync(ctx, container) {
  const root = container.querySelector('.log-sync');
  if (!root) return;
  const list = root.querySelector('.ls-rows');
  if (list) list.scrollTop = page.scrollTop;
  root.addEventListener('scroll',event => {
    if (event.target.matches?.('.ls-rows')) page.scrollTop = event.target.scrollTop;
  },true);
  const profiles = ctx.sync.profiles || [];
  const select = root.querySelector('[data-ls-profile]');
  if (select) {
    const index = profiles.findIndex(p => p.value === ctx.sync.profile);
    select.value = index < 0 ? '' : String(index);
    select.addEventListener('change',() => {
      if (!select.disabled) ctx.actions.profile(profiles[Number.parseInt(select.value,10)]?.value || '');
    });
  }
  const date = root.querySelector('[data-ls-since]');
  date?.addEventListener('change',() => { if (!date.disabled) ctx.actions.since(date.value); });
  const inbox = root.querySelector('[data-ls-inbox-file]');
  inbox?.addEventListener('change',() => {
    const file = inbox.files?.[0];
    inbox.value = '';
    if (file && !inbox.disabled) ctx.actions.openInbox(file);
  });
  const files = root.querySelector('[data-ls-files]');
  files?.addEventListener('change',() => {
    const chosen = Array.from(files.files || []);
    files.value = '';
    if (chosen.length && !files.disabled) ctx.actions.files(chosen);
  });
  root.addEventListener('change',event => {
    const checkbox = event.target.closest('[data-ls-resolve]');
    if (checkbox && !checkbox.disabled) ctx.actions.resolve(checkbox.dataset.lsResolve,checkbox.checked);
  });
  root.addEventListener('click',event => {
    const el = event.target.closest('button');
    if (!el || el.disabled) return;
    if (el.hasAttribute('data-ls-pick')) ctx.actions.pick();
    else if (el.hasAttribute('data-ls-pick-inbox')) ctx.actions.pickInbox();
    else if (el.hasAttribute('data-ls-unpair')) ctx.actions.forgetProfile(ctx.sync.boundProfile);
    else if (el.hasAttribute('data-ls-apply')) ctx.actions.apply(false);
    else if (el.hasAttribute('data-ls-watch')) ctx.actions.apply(true);
    else if (el.hasAttribute('data-ls-stop')) ctx.actions.stop();
    else if (el.hasAttribute('data-ls-refresh')) ctx.actions.refresh();
    else if (el.dataset.lsPage) {
      page.index += Number(el.dataset.lsPage);
      page.scrollTop = 0;
      const preview = root.querySelector('.ls-preview');
      preview.innerHTML = previewBody(ctx);
      const same = preview.querySelector(el.dataset.lsPage === '1' ? '#ls-next' : '#ls-prev');
      (same?.disabled ? preview.querySelector('[data-ls-page]:not(:disabled)') : same)?.focus({preventScroll:true});
    }
  });
}
