import { objectiveProgress } from './objective-progress.js';

const number = new Intl.NumberFormat('en-US');

// A static readout uses the same quantities as the editable journal control.
export function objectiveCounter(ctx, quest, objective, editable = false) {
  const progress = objectiveProgress(ctx.state, quest, objective);
  if (!progress) return '';
  const { current, target } = progress;
  const { esc } = ctx;
  const description = objective.description || 'Objective';
  const maximum = number.format(target);
  if (!editable || ctx.readOnly) return `<span class="oc-readout"><span class="q-sr">Recorded </span>${number.format(current)} / ${maximum}</span>`;
  const step = (amount, label, glyph, disabled) => `<button type="button" data-count-step="${amount}" aria-label="${esc(label + ' ' + description)}"${disabled ? ' disabled' : ''}>${glyph}</button>`;
  return `<span class="oc-controls" role="group" aria-label="${esc('Progress for ' + description)}" data-count-quest="${esc(quest.id)}" data-count-objective="${esc(objective.id)}">
    ${step(-1, 'Decrease count for', '−', current <= 0)}
    <input type="number" min="0" max="${target}" step="1" inputmode="numeric" value="${current}" data-count-input
      style="--oc-digits:${String(target).length}" aria-label="${esc('Recorded count out of ' + maximum + ' for ' + description)}">
    <span class="oc-target" aria-hidden="true">/ ${maximum}</span>${step(1, 'Increase count for', '+', current >= target)}
  </span>`;
}

function continueTab(input, direction) {
  const doc = input.ownerDocument;
  const controls = [...doc.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]')];
  for (let i = controls.indexOf(input) + direction; i >= 0 && i < controls.length; i += direction) {
    const next = controls[i];
    if (next.disabled || next.tabIndex < 0 && next.tagName !== 'SUMMARY' || next.closest('[hidden], [inert]')) continue;
    next.focus();
    if (doc.activeElement === next) return;
  }
}

export function bindObjectiveCounters(ctx, root, container, record, canEdit = () => true) {
  if (ctx.readOnly) return;
  const doc = root.ownerDocument;
  function edit(event) {
    const control = event.target.closest('[data-count-step], [data-count-input]');
    if (!control || control.disabled) return;
    const field = control.hasAttribute('data-count-input');
    const tab = event.type === 'keydown' && event.key === 'Tab';
    if (event.type === 'keydown') {
      if (!field) return;
      if (event.key === 'Escape') { control.value = control.defaultValue; return; }
      if (!tab && event.key !== 'Enter') return;
      if (!tab) event.preventDefault();
    } else if (field !== (event.type === 'change')) return;
    const row = control.closest('[data-count-quest]');
    const quest = ctx.data.quests.find(q => q.id === row?.dataset.countQuest);
    const objective = quest?.objectives?.find(o => o.id === row.dataset.countObjective);
    if (!objective || !canEdit(quest, objective)) return;
    const progress = objectiveProgress(ctx.state, quest, objective);
    if (!progress) return;
    const amount = field ? control.valueAsNumber : Number(control.dataset.countStep);
    if (field) {
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > progress.target) {
        if (event.type === 'keydown' && !tab) control.reportValidity();
        else control.value = control.defaultValue;
        return;
      }
      if (amount === Number(control.defaultValue)) return;
      // Saving replaces the dossier. Complete a pending Tab on the replacement controls.
      if (tab) event.preventDefault();
      control.defaultValue = String(amount);
    } else if (![-1, 1].includes(amount)) return;

    const href = doc.defaultView.location.href;
    const opened = new Set([...root.querySelectorAll('[data-ev-task][open]')].map(task => task.dataset.evTask));
    let restoreFocus = event.type !== 'change';
    const moved = () => { restoreFocus = false; };
    function restore() {
      doc.removeEventListener('focusin', moved, true);
      doc.removeEventListener('pointerdown', moved, true);
      if (href !== doc.defaultView.location.href) return;
      if (field && control.isConnected && control.defaultValue === String(amount)) {
        const saved = objectiveProgress(ctx.state, quest, objective);
        control.value = control.defaultValue = String(saved?.current ?? progress.current);
      }
      const next = [...container.querySelectorAll('[data-count-quest]')].find(el =>
        el.dataset.countQuest === quest.id && el.dataset.countObjective === objective.id);
      if (!next) return;
      for (const task of container.querySelectorAll('[data-ev-task]')) if (opened.has(task.dataset.evTask)) task.open = true;
      const disclosure = next.closest('details');
      if (disclosure) disclosure.open = true;
      if (restoreFocus) {
        if (tab) { continueTab(next.querySelector('[data-count-input]'), event.shiftKey ? -1 : 1); return; }
        const button = !field && next.querySelector(`[data-count-step="${amount}"]`);
        const target = button && !button.disabled ? button : next.querySelector('[data-count-input]');
        target?.focus({ preventScroll: true });
      }
    }
    const result = record(ctx, quest, objective.id, amount, { relative: !field });
    if (result?.then) {
      doc.addEventListener('focusin', moved, true);
      doc.addEventListener('pointerdown', moved, true);
      result.then(restore, restore);
    } else restore();
  }
  root.addEventListener('click', edit);
  root.addEventListener('change', edit);
  root.addEventListener('keydown', edit);
}
