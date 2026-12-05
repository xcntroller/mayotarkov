import { createKeepSellPlanner } from './keep-sell.js';
import { esc, icon } from './ui.js';
import { companionQuestIndex } from './companion-inbox.js';
import { MODES } from './modes.js';

export function makeCompanionPack(ctx, now = Date.now()) {
  const planner = createKeepSellPlanner(ctx,now);
  const season = ctx.data.source.season;
  return {schemaVersion:1,capabilities:{reservationPlan:1},profile:{name:ctx.state.name,mode:ctx.mode,seasonId:season?.id || null,seasonName:season?.name || null},
    seasonEndsAt:Number.isFinite(season?.end) ? new Date(season.end).toISOString() : null,
    generatedAt:new Date(now).toISOString(),dataAsOf:ctx.data.source.updatedAt,sourceStatus:ctx.data.source.status,readOnly:ctx.readOnly,
    questLog:companionQuestIndex(ctx),choices:Object.fromEntries(planner.choices),
    items:ctx.data.items.map(item => ({
      id:item.id,name:item.name,shortName:item.shortName,width:item.width,height:item.height,stackMaxSize:item.stackMaxSize ?? null,
      types:Array.isArray(item.types) ? item.types.filter(type => typeof type === 'string') : [],
      image:item.image?.startsWith('/data/images/') ? 'https://assets.tarkov.dev/' + item.image.split('/').pop() : item.image,
      advice:planner.companionSummary(item.id),
    }))};
}

export const packFilename = ctx => 'mayotarkov-' + ctx.mode + (ctx.data.source.season?.id ? '-' + ctx.data.source.season.id : '') + '.json';

// The handle belongs to the selected character for this tab's session. Serialize
// writes and coalesce updates while a write is in flight.
export function createPackLink({current, changed, makePack = makeCompanionPack}) {
  let link, dirty = false, writing = false, timer, picking = false, revision = 0, message = '';
  const status = () => ({linked:Boolean(link),name:link?.handle.name || '',writing:writing || picking,message});
  const emit = () => changed?.(status());
  function disconnect() {
    revision++;
    link = null;
    dirty = false;
    picking = false;
    clearTimeout(timer);
    message = '';
    emit();
  }
  async function flush() {
    if (writing || !link || !dirty) return;
    writing = true;
    emit();
    try {
      while (dirty && link) {
        dirty = false;
        const dest = link, ctx = current();
        if (!ctx || dest.key !== ctx.characterKey) { disconnect(); break; }
        const json = JSON.stringify(makePack(ctx));
        const stream = await dest.handle.createWritable();
        try {
          if (dest !== link) { await stream.abort(); continue; }
          await stream.write(json);
          if (dest !== link) { await stream.abort(); continue; }
          await stream.close();
        } catch (error) {
          await stream.abort().catch(() => {});
          throw error;
        }
        if (dest === link) message = 'Last written ' + new Date().toLocaleTimeString();
      }
    } catch {
      disconnect();
      message = 'Could not update the linked file. Link it again or download a copy.';
    } finally { writing = false; emit(); }
  }
  function queue() {
    if (!link) return;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => { void flush(); },350);
  }
  async function choose(picker) {
    if (picking || writing) return;
    const ctx = current();
    if (!ctx) return;
    const attempt = ++revision;
    picking = true;
    emit();
    try {
      const handle = await picker({suggestedName:packFilename(ctx),types:[{description:'Mayotarkov character file',accept:{'application/json':['.json']}}]});
      if (attempt !== revision || current()?.characterKey !== ctx.characterKey) return;
      link = {key:ctx.characterKey,handle}; dirty = true;
      await flush();
    } catch (error) {
      if (attempt === revision && error.name !== 'AbortError') message = 'File linking is unavailable here. Download a character file instead.';
    } finally { if (attempt === revision) picking = false; emit(); }
  }
  return {status,disconnect,queue,choose};
}

export function renderCompanion(ctx) {
  return `<section class="rb-companion"><a class="rb-back" href="#dashboard">← Raid journal</a><h1>Desktop companion</h1>
    <section><h2>Install on Windows</h2><p>Extract the ZIP and open <strong>Start Mayotarkov.cmd</strong>. The launcher sets up the scanner on first use.</p>
    <a class="btn primary" href="/downloads/mayotarkov-companion.zip" download>${icon('package',16)} Download companion</a> <small>Windows 10 / 11 · x64</small></section>
    <section><h2>Character file</h2><p><strong>${esc(ctx.state.name)}</strong> · ${esc(ctx.data.source.season?.name || MODES[ctx.mode])}</p>
    <p>Open this file in the companion for prices and item allocations from your journal.</p>
    <div class="rb-actions"><button type="button" class="btn" data-rb-export>Download character file</button>
    ${typeof window.showSaveFilePicker === 'function' ? '<button type="button" class="btn" data-rb-link>Link a file for updates</button>' : ''}
    <button type="button" class="btn" data-rb-unlink hidden>Unlink file</button></div><p data-rb-link-status role="status"></p>
    <small>${typeof window.showSaveFilePicker === 'function' ? 'A linked file updates while this character is open.' : 'Download a fresh file after updating your progress.'}</small>
    <details class="rb-export-help"><summary>Using an older export?</summary><p>Early exports stored a few example uses for each item. Download this character’s file and open it in the companion to see how many copies each quest or hideout upgrade needs, including FiR requirements.</p></details></section>
    <section><h2>Quest log sync</h2><p>Choose your game’s Logs folder in the desktop app. Review its list of changes, then open the approved inbox here to update this character.</p>
    <button class="btn" type="button" data-overlay="log-sync">Open game log sync</button></section>
    <section><h2>Scan shortcuts</h2><dl class="rb-shortcuts">
    <div><dt><kbd>Ctrl+Shift+F8</kbd> Stash</dt><dd>Select one inventory grid with several complete slot borders. Review the counts and FiR marks, then open a Keep total to see where those copies go.</dd></div>
    <div><dt><kbd>Ctrl+Shift+F9</kbd> Price</dt><dd>Hover over an item in raid to compare its flea and trader prices.</dd></div></dl>
    <small>Change either shortcut in Settings. Captures stay on your computer.</small></section></section>`;
}

export function paintLinkStatus(container, state) {
  const root = container?.querySelector('.rb-companion');
  if (!root) return;
  const link = root.querySelector('[data-rb-link]');
  if (link) {
    link.disabled = state.writing;
    link.textContent = state.linked ? 'Choose another file' : 'Link a file for updates';
  }
  root.querySelector('[data-rb-unlink]').hidden = !state.linked;
  root.querySelector('[data-rb-link-status]').textContent = [state.linked && state.name,state.writing ? 'Updating…' : state.message].filter(Boolean).join(' · ');
}

export function bindCompanion(ctx, container) {
  const bridge = ctx.companionBridge;
  paintLinkStatus(container,bridge.status());
  container.querySelector('[data-rb-link]')?.addEventListener('click',() => bridge.choose(window.showSaveFilePicker.bind(window)));
  container.querySelector('[data-rb-unlink]').addEventListener('click',bridge.disconnect);
  container.querySelector('[data-rb-export]').addEventListener('click',event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const url = URL.createObjectURL(new Blob([JSON.stringify(makeCompanionPack(ctx))],{type:'application/json'}));
      const link = document.createElement('a');
      link.href = url; link.download = packFilename(ctx);
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url),30_000);
    } catch { container.querySelector('[data-rb-link-status]').textContent = 'Could not create the character file. Reload and try again.'; }
    finally { button.disabled = false; }
  });
}
