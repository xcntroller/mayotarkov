import {esc} from './ui.js';
import {MODES} from './modes.js';
import {squadProgressOnly} from './squad-preparation.js';
import {parseSquadSnapshot,SQUAD_MAX_FRIENDS,SQUAD_SNAPSHOT_BYTES} from './squad-progress.js';

const modeName = snapshot => MODES[snapshot.mode] || snapshot.mode;
function timestamp(value) {
  if (!Number.isFinite(value) || value<=0) return '';
  const date=new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `<time datetime="${date.toISOString()}">${esc(date.toLocaleString())}</time>`;
}
function count(n, noun) { return `${n} ${noun}${n===1?'':'s'}`; }

function memberRow(row, selectedCount) {
  const snapshot=row.snapshot;
  const mode=snapshot ? modeName(snapshot) : '';
  const details=snapshot ? `${esc(mode)}${row.compatible?'':' · Different character mode or season'}` : 'Waiting for first update';
  const displayAlias=snapshot && snapshot.name!==row.name ? ' · Shared as '+esc(snapshot.name) : '';
  const disabled=!row.compatible || (!row.selected && selectedCount>=SQUAD_MAX_FRIENDS);
  return `<li class="squad-member"><label class="squad-member-name">
    <input type="checkbox" data-squad-member="${esc(row.id)}" aria-label="Include ${esc(row.name)} in raid"${row.selected?' checked':''}${disabled?' disabled':''}>
    <span><b>${esc(row.name)}</b><small>${details}${displayAlias}</small></span>
    </label>
    <span class="squad-member-progress">${snapshot?`<strong>${snapshot.completed} / ${snapshot.total}</strong><small>tasks completed</small>`:'—'}</span>
    <span class="squad-member-status">${row.local?'Imported snapshot':'Hosted share'}${snapshot?`<small>${row.local?'Recorded':'Received'} ${timestamp(row.receivedAt || snapshot.updatedAt)}${Date.now()-(row.receivedAt || snapshot.updatedAt)>15*60_000?' · Older progress':''}</small>`:''}</span>
    <button type="button" class="btn" data-squad-remove="${esc(row.id)}"${row.local?' data-local':''} aria-label="${row.local?'Remove imported progress for ':'Revoke invitation for '}${esc(row.name)}">${row.local?'Remove':'Revoke'}</button>
  </li>`;
}
function comparisonMarkup(ctx, summary, people) {
  if (!people) return '<p class="squad-note">Select the friends joining your raid to compare progress.</p>';
  if (!summary) return '<p class="squad-note">The squad comparison is unavailable for this catalogue.</p>';
  const quests=new Map((ctx.data.quests || []).map(quest=>[quest.id,quest.name || quest.id]));
  const questList=ids=>ids.map(id=>`<li>${esc(quests.get(id) || id)}</li>`).join('');
  return `<div class="squad-comparison">
    <h3>${count(summary.commonQuests.length,'common task')} <small>· ${count(summary.commonObjectives.length,'shared objective')}</small></h3>
    <p class="squad-note">Common tasks are active or available for everyone selected. You may be on different steps of the same task.</p>
    ${summary.commonQuests.length?`<details><summary>Common tasks</summary><ul class="squad-task-list">${questList(summary.commonQuests)}</ul></details>`:''}
    <h3>Best maps</h3>
    ${summary.maps.length?`<ol class="squad-map-list">${summary.maps.map(map=>`<li><div><strong>${esc(map.map)}</strong> <span>${count(map.questIds.length,'task')} · ${count(map.objectives.length,'shared objective')}</span></div></li>`).join('')}</ol>`:'<p class="squad-note">No common map with a compatible raid time.</p>'}
    ${summary.limited?'<p class="squad-note">Some alternative combinations exceed the comparison limit.</p>':''}
    <p class="squad-note">Map ranks compare individual safe plans during overlapping raid windows. Confirm gear, keys and remaining counts before launching.</p>
    <a class="btn" href="#quests/sweep">Open Optimal Next Sweep</a>
  </div>`;
}
function hostedTools(state,ctx) {
  if (state.owner) return `<section class="squad-section"><h2>${esc(state.roomName || 'Create a squad')}</h2>
    <p class="squad-note">Share one invite link with your friends. They join from their own browser and choose which character to share.</p>
    <form data-squad-room class="squad-actions">
      <label>Squad name <input name="name" type="text" maxlength="60" required value="${esc(state.roomName || '')}"></label>
      <button type="submit" class="btn primary">${state.roomName ? 'Create new invite link' : 'Create squad'}</button>
    </form>
    ${state.roomLink ? `<div class="squad-invitation"><label>Squad invite link <input type="text" readonly data-squad-code value="${esc(state.roomLink)}"></label>
    <div class="squad-actions"><button type="button" class="btn" data-squad-copy-code>Copy invite link</button><button type="button" class="btn" data-squad-revoke-link>Revoke invite link</button></div>
    <p class="squad-note">Anyone with this link can join this squad. Send it privately. The link is shown when created. Creating another revokes the previous link. Revoke it when removing a friend who should not rejoin.</p></div>` : state.roomName ? '<button type="button" class="btn" data-squad-revoke-link>Revoke existing invite link</button>' : ''}
  </section>`;
  if (!state.hosted) return `<section class="squad-section"><h2>Squad invites</h2>
    <p class="squad-note">Create a squad and invite friends from a journal running the Mayotarkov server.</p>
    <a class="btn" href="https://github.com/xcntroller/mayotarkov/blob/main/docs/hosting.md#share-quest-progress-and-prepare-squad-raids">Squad hosting guide</a>
  </section>`;
  if (state.sharing) {
    const sharing=state.sharing;
    const [mode,season]=sharing.scope.split('/');
    return `<section class="squad-section"><h2>Sharing your progress</h2>
      <p class="squad-note">Shared as <b>${esc(sharing.name)}</b> · ${esc(MODES[mode] || mode)}${season?' · Seasonal character':''}</p>
      <p>${!sharing.compatible?'Open the character you shared to resume updates.':ctx.readOnly?'This archived character does not send updates.':sharing.paused?'Automatic updates paused.':'Automatic updates enabled while this journal is open.'}</p>
      <label class="squad-consent"><input type="checkbox" data-squad-preparation${sharing.preparation?' checked':''}> Share raid requirements and my recorded keyring with the squad owner</label>
      <p class="squad-note">${sharing.receivedAt?'Last confirmed update '+timestamp(sharing.receivedAt):'Awaiting a confirmed update.'} Changes to preparation take effect on the next update. Pausing retains the last host copy. Leaving removes it and revokes this member credential.</p>
      <div class="squad-actions">
        <button type="button" class="btn" data-squad-pause${sharing.paused && (!sharing.compatible || ctx.readOnly)?' disabled':''}>${sharing.paused?'Resume':'Pause'}</button>
        <button type="button" class="btn" data-squad-leave>Leave squad</button>
      </div></section>`;
  }
  const joinForm = `<p class="squad-note">While sharing is enabled, the squad owner receives this character’s alias, task counts, available tasks and raid options as your progress changes.</p>
    <form data-squad-join class="squad-form">
      <label>Your squad alias <input type="text" name="name" maxlength="40" required autocomplete="off"></label>
      ${state.pendingInvite ? '' : '<label>Invitation code <input type="password" name="code" required maxlength="43" autocomplete="off"></label>'}
      <label class="squad-consent"><input type="checkbox" name="consent" required> I agree to automatically share this character’s progress.</label>
      <label class="squad-consent"><input type="checkbox" name="preparation"> Include raid preparation and my recorded keyring</label>
      <button class="btn primary" type="submit">Join and share progress</button>
    </form>`;
  if (state.pendingInvite) return `<section class="squad-section"><h2>Join a squad</h2>
    ${ctx.readOnly ? '<p class="squad-note">Switch to an active character to join this squad.</p>' : joinForm}</section>`;
  return `<section class="squad-section"><h2>Create a squad</h2>
    <p class="squad-note">Sign in with the journal owner key to create a squad and share an invite link. If a friend invited you, open their link in this browser.</p>
    <button class="btn primary" type="button" data-squad-sign-in>Sign in to create a squad</button>
    ${ctx.readOnly ? '' : `<details class="squad-legacy-invite"><summary>Join with an older invitation code</summary>${joinForm}</details>`}
  </section>`;
}
export function renderSquad(ctx) {
  const state=ctx.squad.state(ctx);
  let snapshot=null, summary=null;
  try {
    snapshot=ctx.squad.snapshot(ctx);
    if (state.selected.length) summary=ctx.squad.summarize(ctx);
  } catch {
    // A missing/oversized catalogue should never stop the rest of the journal.
  }
  return `<section class="squad-page" data-squad-page>
    <header class="squad-heading"><h1>Squad</h1><p class="squad-mine">${snapshot?`<b>${snapshot.completed} / ${snapshot.total}</b> tasks completed · Your character`:'Progress unavailable for this catalogue'}</p></header>
    <p class="squad-note">Compare progress with friends and plan a raid for the tasks you have in common.</p>
    ${hostedTools(state,ctx)}
    <p class="squad-message" data-squad-status role="status" tabindex="-1">${esc(state.message)}</p>
    <section class="squad-section">
      <div class="squad-heading"><h2>Friends</h2><div class="squad-controls"><span>${state.selected.length} / ${SQUAD_MAX_FRIENDS} selected</span>${state.owner ? '<button type="button" data-squad-refresh class="btn">Refresh progress</button>' : ''}</div></div>
      ${state.members.length?`<ul class="squad-member-list">${state.members.map(row=>memberRow(row,state.selected.length)).join('')}</ul>`:'<p class="squad-note">No friend progress yet.</p>'}
      ${comparisonMarkup(ctx,summary,state.selected.length)}
    </section>
    <details class="squad-transfer" data-squad-transfer>
      <summary>Copy or import progress</summary>
      <p class="squad-note">Exchange a progress snapshot if friends use a different host or an offline journal. A snapshot includes only the chosen alias, game mode, season, task counts, available tasks and raid options. Importing again with the same alias and character mode or season updates that friend.</p>
      <form data-squad-copy class="squad-form">
        <label>Your squad alias <input name="name" type="text" maxlength="40" required autocomplete="off"></label>
        <label class="squad-consent"><input type="checkbox" name="preparation"> Include raid preparation and my recorded keyring</label>
        <button type="submit" class="btn">Copy progress</button>
      </form>
      <div data-squad-copy-fallback hidden>
        <label>Copy this progress text <textarea readonly rows="4"></textarea></label>
      </div>
      <form data-squad-import class="squad-form">
        <label>Friend’s progress text <textarea name="progress" required rows="4" maxlength="${SQUAD_SNAPSHOT_BYTES}" placeholder="Paste the copied snapshot here"></textarea></label>
        <div class="squad-actions"><button type="submit" class="btn">Import progress</button></div>
      </form>
    </details>
  </section>`;
}

export function bindSquad(ctx,container) {
  const root=container.querySelector('[data-squad-page]');
  if (!root) return;
  const service=ctx.squad;
  const get=selector=>root.querySelector(selector);
  const message=value=>{ if (root.isConnected) get('[data-squad-status]').textContent=value; };
  const copy=async (value,field)=>{
    try {
      const clipboard=root.ownerDocument.defaultView?.navigator.clipboard;
      await clipboard.writeText(value);
      message('Copied to clipboard.');
    } catch {
      if (!root.isConnected) return;
      field.closest('[hidden]')?.removeAttribute('hidden');
      field.value=value;
      field.focus(); field.select();
      message('Select and copy the text.');
    }
  };
  root.addEventListener('submit',async event=>{
    const form=event.target;
    if (!form.matches('[data-squad-copy],[data-squad-import],[data-squad-room],[data-squad-invite],[data-squad-join]')) return;
    event.preventDefault();
    if (!form.checkValidity()) return;
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;
    try {
      if (form.matches('[data-squad-copy]')) {
        const snapshot=service.snapshot(ctx);
        if (!snapshot) throw new Error('Progress is unavailable for this character.');
        const name=form.elements.namedItem('name').value.trim();
        const shared=parseSquadSnapshot({...((form.elements.preparation.checked) ? snapshot : squadProgressOnly(snapshot)),name});
        await copy(JSON.stringify(shared),get('[data-squad-copy-fallback] textarea'));
      } else if (form.matches('[data-squad-import]')) {
        service.importProgress(ctx,form.elements.progress.value);
        form.reset();
      } else if (form.matches('[data-squad-room]')) {
        await service.createRoom(ctx,form.elements.namedItem('name').value);
      } else if (form.matches('[data-squad-invite]')) {
        await service.invite(ctx,form.elements.namedItem('name').value);
      } else {
        if (!form.elements.consent.checked) return;
        if (service.state(ctx).pendingInvite) await service.joinRoom(ctx,form.elements.namedItem('name').value,form.elements.preparation.checked);
        else {
          const code=form.elements.code.value;
          form.elements.code.value='';
          await service.join(ctx,form.elements.namedItem('name').value,code,form.elements.preparation.checked);
        }
      }
      // The app leaves focused forms intact during background updates. Explicit
      // submissions repaint their result, including newly created invitations.
      if (!form.matches('[data-squad-copy]') && root.isConnected) {
        const transfer=form.matches('[data-squad-import]');
        ctx.rerender();
        if (transfer) container.querySelector('[data-squad-transfer]')?.setAttribute('open','');
        container.querySelector('[data-squad-status]')?.focus({preventScroll:true});
      }
    } catch(error) { message(error.message || 'The squad operation did not complete.'); }
    finally { button.disabled=false; }
  });
  root.addEventListener('change',event=>{
    const preparation=event.target.closest('[data-squad-preparation]');
    if (preparation) {
      void service.setPreparation(ctx,preparation.checked);
      return;
    }
    const input=event.target.closest('[data-squad-member]');
    if (!input) return;
    if (!service.select(ctx,input.dataset.squadMember,input.checked)) input.checked=!input.checked;
    if (root.isConnected) ctx.rerender();
    const next=[...container.querySelectorAll('[data-squad-member]')].find(row=>row.dataset.squadMember===input.dataset.squadMember);
    if (next) next.focus({preventScroll:true});
  });
  root.addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if (!button) return;
    try {
      if (button.hasAttribute('data-squad-sign-in')) ctx.openVault();
      else if (button.hasAttribute('data-squad-refresh')) await service.refresh(ctx,true);
      else if (button.hasAttribute('data-squad-copy-code')) {
        const field=get('[data-squad-code]');
        await copy(field.value,field);
      } else if (button.hasAttribute('data-squad-dismiss-code')) service.dismissInvite();
      else if (button.hasAttribute('data-squad-revoke-link')) await service.revokeRoomInvite(ctx);
      else if (button.hasAttribute('data-squad-remove')) {
        const id=button.dataset.squadRemove;
        if (button.hasAttribute('data-local')) service.removeLocal(ctx,id);
        else await service.revoke(ctx,id);
      } else if (button.hasAttribute('data-squad-pause')) service.pause(ctx);
      else if (button.hasAttribute('data-squad-leave')) await service.leave(ctx);
    } catch(error) { message(error.message || 'The squad operation did not complete.'); }
  });
}
