import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { renderTaskOverview, bindTaskOverview } from '../src/task-overview.js';
import { renderOverview } from '../src/overview.js';
import { renderQuests, focusQuest } from '../src/quests.js';
import { questAvailability } from '../src/availability.js';
import { esc, icon } from '../src/ui.js';

const records = [
  { id: 'stage', name: 'Field work', trader: 'Prapor', recorded: 'active', level: 8, kappaRequired: true },
  { id: 'done', name: 'First contact', trader: 'Prapor', recorded: 'completed', kappaRequired: true },
  { id: 'blocked', name: 'To the Light', trader: 'Prapor', recorded: 'blocked', lightkeeperRequired: true },
  { id: 'kit', name: 'Kit request', trader: 'Therapist', recorded: 'available', traderImage: '/therapist.png' },
  { id: 'bear', name: 'BEAR assignment', trader: 'Prapor', faction: 'BEAR', recorded: 'unavailable', kappaRequired: true },
  { id: 'story', name: 'The Ticket', kind: 'story', recorded: 'available' },
];

function ledger(t, name, quests = records) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const opened = [];
  const ctx = { esc, icon, data: { quests, source: { season: { id: name } } },
    state: { faction: 'USEC', trackedQuests: ['blocked'] },
    availability: new Map(quests.map(q => [q.id, { status: q.recorded, reasons: [] }])),
    openQuest: id => opened.push(id) };
  function render() {
    container.innerHTML = renderTaskOverview(ctx);
    bindTaskOverview(ctx, container);
  }
  render();
  const element = selector => {
    const el = container.querySelector(selector);
    assert.ok(el, `Expected ${selector}`);
    return el;
  };
  const filter = (key, value) => {
    const selector = key === 'search' ? '[data-to-search]' : `[data-to-filter="${key}"]`;
    const el = element(selector);
    el.value = value;
    el.dispatchEvent(new window.Event(key === 'search' ? 'input' : 'change', { bubbles: true }));
  };
  const taskIds = () => [...container.querySelectorAll('[data-to-quest]')].map(button => button.dataset.toQuest);
  return { ctx, container, opened, element, filter, taskIds, render };
}

test('overview groups character side tasks by trader with counts and opens the selected dossier', t => {
  const { opened, element, taskIds } = ledger(t, 'overview-grouping');
  assert.match(element('[role="status"]').textContent, /5 tasks across 2 traders/);
  const prapor = element('[data-to-trader="Prapor"]');
  assert.equal(prapor.getAttribute('aria-expanded'), 'true');
  assert.match(prapor.textContent, /0 Available/);
  assert.match(prapor.textContent, /1 Active/);
  assert.match(prapor.textContent, /1 \/ 3 completed/);
  assert.deepEqual(taskIds(), ['stage', 'blocked', 'done', 'bear']);
  const therapist = element('[data-to-trader="Therapist"]');
  assert.equal(therapist.getAttribute('aria-expanded'), 'false');
  assert.equal(therapist.querySelector('img').getAttribute('alt'), '');
  therapist.click();
  const button = element('[data-to-trader="Therapist"]');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.ok(element('#' + button.getAttribute('aria-controls')).contains(element('[data-to-quest="kit"]')));
  element('[data-to-quest="kit"]').click();
  assert.deepEqual(opened, ['kit']);
});

test('goal and status filters intersect, tracked differs from active, and search includes trader', t => {
  const { element, filter, taskIds } = ledger(t, 'overview-filters');
  filter('goal', 'kappa');
  assert.deepEqual(taskIds(), ['stage', 'done', 'bear']);
  assert.equal(element('[data-to-quest="stage"] .q-goal-tag').title, 'Required for Kappa');
  filter('scope', 'completed');
  assert.deepEqual(taskIds(), ['done']);
  assert.match(element('[data-to-trader]').textContent, /1 matching · 3 total/);
  filter('scope', 'tracked');
  assert.deepEqual(taskIds(), []);
  assert.match(element('[role="status"]').textContent, /No matching/);
  filter('goal', 'lightkeeper');
  assert.deepEqual(taskIds(), ['blocked']);
  assert.equal(element('.q-goal-tag').title, 'Required for Lightkeeper access');
  filter('search', 'Therapist');
  element('[data-to-reset]').click();
  filter('search', 'Therapist');
  assert.deepEqual(taskIds(), ['kit']);
  filter('search', 'contact');
  assert.deepEqual(taskIds(), ['done']);
});

test('goals with unknown source coverage stay empty and filters follow the selected character', t => {
  const unknown = [{ ...records[0], kappaRequired: null, lightkeeperRequired: null }];
  const { ctx, render, element, filter, taskIds } = ledger(t, 'overview-mode-a', unknown);
  filter('goal', 'lightkeeper');
  assert.deepEqual(taskIds(), []);
  assert.match(element('.to-coverage').textContent, /no confirmed Lightkeeper access requirements/i);
  ctx.data.source.season.id = 'overview-mode-b';
  render();
  assert.equal(element('[data-to-filter="goal"]').value, 'all');
  assert.deepEqual(taskIds(), ['stage']);
  ctx.data.source.season.id = 'overview-mode-a';
  render();
  assert.equal(element('[data-to-filter="goal"] option[selected]').value, 'lightkeeper');
});

test('additional rows reveal once and receive focus when a trader has many quests', t => {
  const quests = Array.from({ length: 10 }, (_, n) => ({
    id: 'side-' + n, name: 'Request ' + n, recorded: 'available', trader: 'Fence',
  }));
  const { container, element, taskIds } = ledger(t, 'overview-paging', quests);
  assert.equal(taskIds().length, 8);
  element('[data-to-more]').click();
  assert.equal(taskIds().length, 10);
  assert.equal(container.ownerDocument.activeElement.dataset.toQuest, 'side-8');
  assert.equal(container.querySelector('[data-to-more]'), null);
});

test('Remaining uses attainable unfinished tasks while all outcomes stay browsable', t => {
  const { element, filter, taskIds } = ledger(t, 'overview-unattainable', [
    ...records, {id:'lost', name:'Lost hand-in', trader:'Prapor', recorded:'failed'}
  ]);
  assert.match(element('[data-to-trader="Prapor"]').textContent, /1 \/ 3 completed/);
  filter('scope', 'remaining');
  assert.deepEqual(taskIds(), ['stage', 'blocked']);
  filter('scope', 'unavailable');
  assert.deepEqual(taskIds(), ['bear']);
  assert.equal(element('[data-to-quest="bear"] .q-status').textContent.trim(), 'Unavailable');
  filter('scope', 'failed');
  assert.deepEqual(taskIds(), ['lost']);
  assert.equal(element('[data-to-quest="lost"] .q-status').textContent.trim(), 'Failed');
});

test('journal tallies only attainable side objectives and an unavailable dossier remains browsable', t => {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const quest = (id, faction = 'Any') => ({ id, faction, name:id, level:1, trader:'Trader',
    objectives:[{id:'one',description:'Collect a sample'}], gates:{minimumLevel:1} });
  const quests = [quest('done'),quest('next'),quest('wrong-faction','USEC'),quest('failed')];
  const ctx = { esc,icon,mode:'regular',data:{quests,source:{mode:'regular'},crafts:[]},
    state:{level:1,faction:'BEAR',completedQuests:['done'],failedQuests:['failed'],
      completedObjectives:{'wrong-faction':['one'],failed:['one']}} };
  ctx.availability = questAvailability(ctx.data,ctx.state);
  container.innerHTML = renderOverview(ctx);
  const stats = [...container.querySelectorAll('.record-stats dt')].map(el => [el.textContent,el.nextElementSibling.textContent.trim()]);
  assert.equal(new Map(stats).get('Side tasks completed'),'1 / 2');
  assert.equal(new Map(stats).get('Side subtasks done'),'1 / 2');
  focusQuest('wrong-faction');
  container.innerHTML = renderQuests(ctx);
  const dossier = container.querySelector('.q-dossier');
  assert.equal(dossier.querySelector('.q-status').textContent.trim(),'Unavailable');
  assert.match(dossier.textContent,/USEC operatives only/);
  assert.ok(dossier.querySelector('[data-objective]').disabled);
  assert.equal(dossier.querySelector('[data-complete],[data-fail],[data-active]'),null);
  assert.equal(dossier.querySelector('[data-character-field]').dataset.characterField,'faction');
});
