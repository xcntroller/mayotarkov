import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { focusQuest, renderProgress } from '../src/progress.js';

function renderRequirements(requirements, state, prerequisites = []) {
  const dependent = { id: 'dependent', name: 'Dependent quest', requirements, prerequisites };
  const ids = new Set([...prerequisites, ...(requirements || []).map(req => req.id)]);
  const quests = [dependent, ...[...ids].map(id => ({ id, name: id }))];
  focusQuest(dependent.id);
  const document = new Window().document;
  document.body.innerHTML = renderProgress({
    route: 'quests', state, data: { quests }, esc: String, icon: () => ''
  });
  return document.querySelector('.progress-prerequisites');
}

test('active and completed are distinct local states, and alternatives accept either', () => {
  const root = renderRequirements([
    { id: 'a', statuses: ['active'] },
    { id: 'b', statuses: ['active'] },
    { id: 'c', statuses: ['complete'] },
    { id: 'd', statuses: ['active', 'complete'] },
    { id: 'e', statuses: ['complete', 'active'] }
  ], { trackedQuests: ['a', 'b', 'c', 'e'], completedQuests: ['b', 'd'] });
  assert.deepEqual([...root.querySelectorAll('.is-done')].map(el => el.dataset.req), ['a', 'd', 'e']);
  assert.match(root.querySelector('[data-req="d"]').textContent, /active or completed/);
  assert.match(root.textContent, /Tracked quests count as active/);
});

test('failure requires in-game confirmation and cannot be inferred from local progress', () => {
  const root = renderRequirements([
    { id: 'a', statuses: ['failed'] },
    { id: 'b', statuses: ['failed'] },
    { id: 'c', statuses: ['complete', 'failed'] },
    { id: 'd', statuses: ['failed'] }
  ], { trackedQuests: ['a'], completedQuests: ['b', 'c'] });
  assert.deepEqual([...root.querySelectorAll('.is-done')].map(el => el.dataset.req), ['c']);
  assert.match(root.querySelector('[data-req="a"]').textContent, /Must be failed/);
  assert.match(root.textContent, /Confirm failed quests in-game/);
});

test('older snapshots with prerequisite IDs still require completion', () => {
  const root = renderRequirements(undefined, { completedQuests: ['a'], trackedQuests: ['b'] }, ['a', 'b']);
  assert.deepEqual([...root.querySelectorAll('.is-done')].map(el => el.dataset.req), ['a']);
  assert.match(root.querySelector('[data-req="b"]').textContent, /Must be completed/);
});
