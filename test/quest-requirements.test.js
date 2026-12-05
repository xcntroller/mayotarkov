import assert from 'node:assert/strict';
import test from 'node:test';
import { Window } from 'happy-dom';
import { focusQuest, renderProgress } from '../src/progress.js';

function renderRequirements(requirements, state, prerequisites = []) {
  const dependent = { id: 'dependent', name: 'Dependent quest', requirements, prerequisites, faction: 'Any' };
  const ids = new Set([...prerequisites, ...(requirements || []).map(req => req.id)]);
  const quests = [dependent, ...[...ids].map(id => ({ id, name: id, faction: 'Any' }))];
  focusQuest(dependent.id);
  const document = new Window().document;
  document.body.innerHTML = renderProgress({
    route: 'quests', state, data: { quests, source: {mode: 'regular'} }, esc: String, icon: () => ''
  });
  return document.querySelector('.q-conditions');
}

function metDependencies(root) {
  return [...root.querySelectorAll('li')].filter(li => li.querySelector('.q-condition-met') && li.querySelector('[data-req]'))
    .map(li => li.querySelector('[data-req]').dataset.req);
}

test('a completed or active quest satisfies acceptance while a bookmark alone does not', () => {
  const root = renderRequirements([
    { id: 'a', statuses: ['active'] },
    { id: 'b', statuses: ['active'] },
    { id: 'c', statuses: ['complete'] },
    { id: 'd', statuses: ['active', 'complete'] },
    { id: 'e', statuses: ['complete', 'active'] },
    { id: 'f', statuses: ['active'] }
  ], { trackedQuests: ['a', 'b', 'c', 'e', 'f'], activeQuests: ['a', 'e'], completedQuests: ['b', 'd'] });
  assert.deepEqual(metDependencies(root), ['a', 'b', 'd', 'e']);
  assert.match(root.querySelector('[data-req="d"]').textContent, /accepted or completed/);
  assert.match(root.querySelector('[data-req="f"]').closest('li').textContent, /Unmet/);
});

test('only an explicitly recorded failure satisfies a failed prerequisite', () => {
  const root = renderRequirements([
    { id: 'a', statuses: ['failed'] },
    { id: 'b', statuses: ['failed'] },
    { id: 'c', statuses: ['complete', 'failed'] },
    { id: 'd', statuses: ['failed'] }
  ], { trackedQuests: ['a'], completedQuests: ['b', 'c'], failedQuests: ['d'] });
  assert.deepEqual(metDependencies(root), ['c', 'd']);
  assert.match(root.querySelector('[data-req="a"]').textContent, /must be failed/);
});

test('older snapshots with prerequisite IDs still require completion', () => {
  const root = renderRequirements(undefined, { completedQuests: ['a'], trackedQuests: ['b'] }, ['a', 'b']);
  assert.deepEqual(metDependencies(root), ['a']);
  assert.match(root.querySelector('[data-req="b"]').textContent, /must be completed/);
});
