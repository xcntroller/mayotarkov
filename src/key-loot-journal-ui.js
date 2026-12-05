import { changeKeyLootRun, maxExactInput } from './key-loot-journal.js';

const amount = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const money = n => (n<0?'−₽':'₽')+amount.format(n<0?-n:n);
const date = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});

function fields(openings=1,gross='') {
  return `<label>Openings<input name="openings" type="number" inputmode="numeric" min="1" max="${maxExactInput}" step="1" value="${openings}" required></label>
    <label>Total loot (₽)<input name="gross" type="number" inputmode="numeric" min="0" max="${maxExactInput}" step="1" value="${gross}" placeholder="0" required></label>`;
}
function entry(ctx,target,run,editable) {
  const title=`${date.format(run.at)} · ${run.openings} ${run.openings===1?'opening':'openings'} · ${money(run.gross)} total`;
  if (!editable) return '<li>'+ctx.esc(title)+'</li>';
  return `<li><details><summary>${ctx.esc(title)} <span>Edit</span></summary>
    <form class="qm-loot-form" data-loot-room="${ctx.esc(target.id)}" data-loot-run="${ctx.esc(run.id)}" data-prior-gross="${run.gross}" data-prior-openings="${run.openings}">
      ${fields(run.openings,run.gross)}<button class="btn" type="submit" name="action" value="edit">Save changes</button>
      <button class="qm-item" type="submit" name="action" value="delete" formnovalidate>Delete entry</button>
    </form></details></li>`;
}

export function lootJournal(ctx,row) {
  const editable=Boolean(ctx.update && !ctx.readOnly && (ctx.mode!=='seasonal' || ctx.data.source?.season?.id));
  return row.journals.map(target=>{
    const report=target.history;
    return `<section class="qm-loot-journal"><h4>Your loot journal · ${ctx.esc(target.map)}</h4><p>${ctx.esc(target.name)}</p>
      ${report ? `<p><strong>${money(report.mean)} gross per opening</strong> · ${amount.format(report.openings)} recorded · ${money(report.gross)} total${Number.isFinite(target.net)?' · '+money(target.net)+' after estimated access costs per opening':''}</p>` : '<p>No openings recorded for this character.</p>'}
      ${report && target.net===null ? '<p>After-cost value unavailable. '+ctx.esc(target.netReason || 'A complete dated price for this route is unavailable.')+'</p>' : ''}
      ${editable ? `<p>Enter the total loot value before fees and key costs. Count empty openings at ₽0. For a connected suite, record the visit once. Exclude loot from separately locked rooms.</p>
        <form class="qm-loot-form" data-loot-room="${ctx.esc(target.id)}">${fields()}<button class="btn" type="submit" name="action" value="add">Record loot</button></form>` : ''}
      ${report ? '<details class="qm-loot-history"><summary>Entries ('+report.runs.length+')</summary><ul>'+report.runs.map(run=>entry(ctx,target,run,editable)).join('')+'</ul></details>' : ''}
      <p class="qm-loot-feedback" role="status" aria-live="polite"></p></section>`;
  }).join('');
}

export function bindKeyLootJournal(ctx,surface,container) {
  const mode=ctx.mode || 'regular', season=ctx.data.source?.season?.id;
  surface.addEventListener('submit',async event=>{
    const form=event.target.closest('form[data-loot-room]');
    if (!form) return;
    event.preventDefault();
    if (ctx.readOnly || !ctx.update || !container.contains(surface) || form.dataset.saving) return;
    const type=form.dataset.lootRun ? (event.submitter?.value==='delete' ? 'delete':'edit') : 'add';
    const values=name=>form.elements.namedItem(name).value;
    if (type!=='delete' && (!form.reportValidity() || !values('gross').trim() || !values('openings').trim())) return;
    const id=form.dataset.lootRun || Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    const room=form.dataset.lootRoom;
    const change={id,room,type,at:Date.now(),openings:Number(values('openings')),gross:Number(values('gross')),
      previousGross:Number(form.dataset.priorGross),previousOpenings:Number(form.dataset.priorOpenings)};
    form.dataset.saving='true';
    let changed=false;
    try {
      await ctx.update(latest=>{
        const patch=changeKeyLootRun(latest,mode,season,change);
        changed=Boolean(patch);
        return patch;
      });
    } finally {delete form.dataset.saving;}
    // Updating the character remounts the map. Find this journal in the new surface.
    const current=[...container.querySelectorAll('form[data-loot-room]')].find(f=>!f.dataset.lootRun && f.dataset.lootRoom===room);
    if (!current) {
      container.querySelector('[data-qm-key-order]')?.focus({preventScroll:true});
      return;
    }
    const status=current.closest('.qm-loot-journal').querySelector('[role=status]');
    status.textContent=changed ? ({add:'Loot recorded.',edit:'Entry updated.',delete:'Entry deleted.'})[type] : 'This entry changed in another tab. Review the current values.';
    current.elements.namedItem('gross').focus({preventScroll:true});
  });
}
