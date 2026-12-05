import { esc } from './ui.js';
import { MODES } from './modes.js';

export function renderCompanionApi(ctx,externalReview=false) {
  const who = [ctx.state.name,MODES[ctx.mode],ctx.data.source.season?.name].filter(Boolean).map(esc).join(' · ');
  return `<section class="ca-connection" aria-labelledby="ca-title"><header><h2 id="ca-title">Same-PC pairing</h2><strong data-ca-status role="status">Unpaired</strong></header>
    <p class="ca-character">${who}</p>
    <div data-ca-setup>
    <p id="ca-hint">Open <strong>Link journal… → Same-PC pairing</strong> in the desktop app. Use <code>${esc(globalThis.location?.origin)}</code> as the site address. Open the journal on the PC running the companion.</p>
    <p>Pairing shares this character’s prices, item allocations and quest journal with the desktop app.</p>
    <form data-ca-pair><label for="ca-code">Code from the desktop app</label>
      <p>Choose <strong>Get pairing code</strong> in the desktop app to get a code for this journal.</p>
      <div class="rb-actions"><input id="ca-code" name="code" data-ca-code aria-describedby="ca-hint" type="text" size="21" maxlength="32" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
      <button type="submit" class="btn primary" data-ca-submit>Pair this character</button></div></form>
    <details class="ca-site-pair"><summary>Get a pairing code from this site</summary>
      <button type="button" class="btn" data-ca-issue>Get site pairing code</button>
      <div data-ca-issued hidden><p>Enter this code in the desktop app and choose <strong>Use website code</strong>. Return here to finish pairing within five minutes.</p>
        <div class="rb-actions"><input class="ca-code" type="text" size="21" aria-label="Site pairing code" data-ca-issued-value readonly>
        <button type="button" class="btn primary" data-ca-finish>Finish pairing</button></div>
      </div>
    </details></div>
    <div data-ca-linked hidden><p>Changes sync while this journal is open. Approve quest notifications in the desktop app to send them here.</p>
      <div class="rb-actions"><button type="button" class="btn" data-ca-retry>Check connection</button>
      <button type="button" class="btn" data-ca-forget>Forget device</button></div>
      <div class="ca-confirm" data-ca-forget-confirm hidden><p>Disconnect this journal from the desktop app?</p><div class="rb-actions">
      <button type="button" class="btn" data-ca-confirm-forget>Forget this device</button><button type="button" class="btn" data-ca-cancel>Keep connection</button></div></div></div>
    <p data-ca-detail aria-live="polite"></p><small data-ca-last></small>${externalReview ? '' : '<div data-rb-api-review></div>'}</section>`;
}
const labels={unpaired:'Unpaired',pairing:'Pairing…',connecting:'Connecting…',connected:'Connected',offline:'Disconnected · retrying',attention:'Needs attention',expired:'Pair again'};
export function paintCompanionApi(container,status) {
  const panel=container?.querySelector('.ca-connection');
  if (!panel) return;
  const get=selector=>panel.querySelector(selector);
  const indicator=get('[data-ca-status]');
  indicator.dataset.phase=status.phase;
  const label=labels[status.phase] || 'Connecting…';
  if (indicator.textContent!==label) indicator.textContent=label;
  get('[data-ca-linked]').hidden=!status.paired;
  get('[data-ca-setup]').hidden=status.paired;
  get('[data-ca-code]').disabled=status.phase==='pairing';
  get('[data-ca-submit]').disabled=status.phase==='pairing';
  get('[data-ca-issue]').disabled=status.phase==='pairing';
  get('[data-ca-finish]').disabled=status.phase==='pairing';
  get('[data-ca-issued]').hidden=!status.siteCode;
  get('[data-ca-issued-value]').value=status.siteCode ? status.siteCode.match(/.{4}/g).join(' ') : '';
  if (status.paired) get('[data-ca-code]').value='';
  if (!status.paired) get('[data-ca-forget-confirm]').hidden=true;
  const detail=get('[data-ca-detail]');
  const message=status.message || '';
  if (detail.textContent!==message) detail.textContent=message;
  get('[data-ca-last]').textContent=status.lastAt ? 'Last checked ' + new Date(status.lastAt).toLocaleTimeString() : '';
}
export function bindCompanionApi(ctx,container) {
  const api=ctx.companionApi, panel=container.querySelector('.ca-connection');
  if (!api || !panel) return;
  const get=selector=>panel.querySelector(selector);
  paintCompanionApi(container,api.status());
  get('[data-ca-pair]').addEventListener('submit',async e=>{
    e.preventDefault();
    const code=get('[data-ca-code]');
    const restore=panel.contains(panel.ownerDocument.activeElement);
    const success=await api.pair(code.value);
    if (restore && panel.isConnected && [code,get('[data-ca-submit]'),panel.ownerDocument.body].includes(panel.ownerDocument.activeElement)) {
      (success ? get('[data-ca-retry]') : code).focus({preventScroll:true});
    }
  });
  get('[data-ca-issue]').addEventListener('click',()=>{
    api.issueCode();
    const field=get('[data-ca-issued-value]');
    if (field.value) { field.focus(); field.select(); }
  });
  get('[data-ca-finish]').addEventListener('click',async event=>{
    const button=event.currentTarget, doc=panel.ownerDocument;
    const restore=doc.activeElement===button;
    const success=await api.pairIssuedCode();
    if (restore && panel.isConnected && [button, doc.body].includes(doc.activeElement)) {
      const target=success ? get('[data-ca-retry]') : get('[data-ca-issued]').hidden ? get('[data-ca-issue]') : button;
      target.focus({preventScroll:true});
    }
  });
  get('[data-ca-retry]').addEventListener('click',()=>api.pollNow());
  get('[data-ca-forget]').addEventListener('click',()=>{
    get('[data-ca-forget-confirm]').hidden=false; get('[data-ca-cancel]').focus();
  });
  get('[data-ca-cancel]').addEventListener('click',()=>{
    get('[data-ca-forget-confirm]').hidden=true; get('[data-ca-forget]').focus();
  });
  get('[data-ca-confirm-forget]').addEventListener('click',()=>{
    void api.forget(); get('[data-ca-code]').focus();
  });
}
