import assert from 'node:assert/strict';

export function setQuestChoices(root, key, ...values) {
  const field = root.querySelector(`[data-qf-field="${key}"]`);
  assert.ok(field, 'Missing ' + key + ' filter');
  const more = field.closest('[data-q-extra]');
  if (more && !more.open) more.querySelector('summary').click();
  if (!field.open) field.querySelector('summary').click();
  const tracked = field.querySelector('[data-qf-tracked]');
  if (tracked && tracked.checked !== values.includes('tracked')) tracked.click();
  const choices = [...field.querySelectorAll('[data-qf-check]')];
  if (choices.some(input => input.checked)) field.querySelector('[data-qf-all]').click();
  for (const value of values) {
    if (!value || value === 'all' || value === 'tracked') continue;
    if (value === 'remaining') field.querySelector('[data-qf-preset="remaining"]').click();
    else {
      const input = choices.find(input => input.value === value);
      assert.ok(input,'Missing ' + key + ' filter option ' + value);
      input.click();
    }
  }
}

export function checkedQuestChoices(root,key) {
  return [...root.querySelectorAll(`[data-qf-check="${key}"]:checked`)].map(input => input.value);
}
