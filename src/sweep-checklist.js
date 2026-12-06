// Take the selected sweep at click time. This includes late atlas updates and
// keeps unchecked alternative routes and unrelated character data out of chat.
const clean = value => value.replace(/\s+/g,' ').trim();
const text = element => clean(element?.textContent || '');
const all = (root,selector) => [...root.querySelectorAll(selector)];

function preparationLine(row) {
  const name = row.querySelector('.sw-prep-row').cloneNode(true);
  for (const choices of all(name,'.sw-choices')) {
    const kits = all(choices,'li');
    const options = (kits.length ? kits : all(choices,'[data-sweep-option]')).map(text);
    const distinct = [...new Set(options)];
    const description = options.length <= 4 ? distinct.join(' or ')
      : text(choices.querySelector('summary')) + ' (e.g. ' + distinct.slice(0,2).join(' or ') + ')';
    choices.replaceWith(description);
  }
  const note = row.querySelector('[data-sweep-checklist-note]')?.cloneNode(true);
  // Guide links belong in the app. Conditions and item names travel with the plan.
  if (note) for (const link of all(note,'a')) link.remove();
  const qualifier = text(note).replace(/\s*·\s*$/,'');
  return [text(name),qualifier].filter(Boolean).join(' — ');
}

function checklist(page) {
  const map = text(page.querySelector('#sw-map'));
  const facts = all(page,'.sw-facts > div').map(row => text(row.querySelector('dt')) + ': ' + text(row.querySelector('dd')));
  const lines = [map + ' · PMC sweep',facts.join(' · ')];
  if (!page.querySelector('[data-sweep-access][data-map-verified]')) lines.push('Verify entry and extraction requirements in raid.');
  const access = text(page.querySelector('.sw-access'));
  if (access) lines.push(access);
  for (const group of all(page,'[data-sweep-group]')) {
    const rows = all(group,':scope > ul > li');
    lines.push('',text(group.querySelector('h4')), ...rows.map(row => '• ' + preparationLine(row)));
  }
  const caution = page.querySelector('.sw-caution');
  if (caution) lines.push('',text(caution.querySelector('strong')),...all(caution,'li').map(li => '• ' + text(li)));
  for (const quest of all(page,'.sw-quest')) {
    const state = text(quest.querySelector('.sw-state'));
    lines.push('',text(quest.querySelector('h4 [data-sweep-quest]')) + (state && state !== 'Active' ? ' — ' + state : ''));
    for (const row of all(quest,':scope > ul > li')) {
      const details = text(row.querySelector(':scope > small:not(.sw-goal-marker)'));
      lines.push('• ' + [text(row.querySelector('.sw-raid-pick span span') || row.querySelector('span')),details].filter(Boolean).join(' — '));
    }
  }
  const exclusions = page.querySelector('.sw-exclusions');
  if (exclusions) {
    lines.push('',text(exclusions.querySelector('summary')));
    for (const row of all(exclusions,'li')) {
      const copy = row.cloneNode(true);
      copy.querySelector('br')?.replaceWith(' — ');
      lines.push('• ' + text(copy));
    }
  }
  return lines.join('\n');
}

export function bindSweepChecklist(page) {
  const button = page.querySelector('[data-copy-raid-checklist]');
  if (!button) return;
  const status = page.querySelector('[data-sweep-copy-status]');
  const manual = page.querySelector('[data-sweep-manual-copy]');
  const field = manual.querySelector('textarea');
  button.addEventListener('click',async () => {
    const message = checklist(page);
    try {
      await page.ownerDocument.defaultView.navigator.clipboard.writeText(message);
      manual.hidden = true;
      status.textContent = 'Raid checklist copied.';
    } catch {
      if (!page.isConnected) return;
      status.textContent = 'Select and copy the checklist below.';
      field.value = message;
      manual.hidden = false;
      field.focus();
      field.select();
    }
  });
}
