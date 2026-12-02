import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { bindQuests, focusQuest, renderQuests } from '../src/quests.js';
import { esc, icon } from '../src/ui.js';

const side = { id: 'legacy-side', name: 'Supply request', trader: 'Therapist', maps: ['Customs'], objectives: [
  { id: 'side-objective', description: 'Find supplies' },
] };
const story = { id: 'chapter', kind: 'story', name: 'Signal received', description: 'A new transmission arrives.',
  chapterOrder: 1, branching: true, referenceCoverage: { partial: true }, maps: ['Woods'], objectives: [
    { id: 'route-a', description: 'Contact the sender', section: 'Respond to the transmission' },
    { id: 'route-b', description: 'Keep silent', section: 'Ignore the transmission' },
  ] };
const nextChapter = { id: 'next', kind: 'story', name: 'After dawn', chapterOrder: 2,
  chapterPrerequisites: ['chapter'], maps: [], objectives: [] };

function tracker(t, name) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const quests = [side, nextChapter, story];
  const ctx = {
    mode: 'regular', data: { quests, source: { mode: 'regular', season: { id: name } } },
    state: { level: 1, activeQuests: [], trackedQuests: [], completedQuests: [], completedObjectives: {} },
    esc, icon, hasQuestMap: id => id === story.id,
    setTaskKind(kind) { ctx.urlKind = kind; },
    showQuestMap(id) { ctx.mapQuest = id; },
    update(patch) { Object.assign(ctx.state, patch); ctx.rerender(); },
    rerender() {
      ctx.availability = new Map(quests.map(q => [q.id, {
        status: ctx.state.completedQuests.includes(q.id) ? 'completed' : 'available', reasons: [],
      }]));
      container.innerHTML = renderQuests(ctx);
      ctx.requestedTaskKind = undefined;
      bindQuests(ctx, container);
    },
  };
  ctx.rerender();
  const get = selector => {
    const found = container.querySelector(selector);
    assert.ok(found, `Expected ${selector}`);
    return found;
  };
  const search = text => {
    const input = get('[data-search]');
    input.value = text;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { ctx, container, get, search };
}

test('side and story catalogues retain separate filters, counts and selections per character', t => {
  const { ctx, container, get, search } = tracker(t, 'category-test');
  assert.equal(get('[data-q-kind="side"]').getAttribute('aria-pressed'), 'true');
  assert.match(get('[data-q-kind="story"]').getAttribute('aria-label'), /Story tasks, 2 total/);
  assert.equal(get('[data-quest-total]').textContent, '1');
  search('Therapist');
  assert.equal(get('[data-quest-select]').dataset.questSelect, side.id);
  get('[data-q-kind="story"]').click();
  assert.equal(ctx.urlKind, 'story');
  assert.equal(get('[data-quest-total]').textContent, '2');
  assert.equal(get('[data-search]').value, '');
  assert.equal(get('[data-quest-select]').dataset.questSelect, story.id, 'Chapters initially follow the source order');
  assert.equal(container.querySelector('[data-q-filter="trader"]'), null);
  search('After dawn');
  get('[data-quest-select="next"]').click();
  get('[data-q-kind="side"]').click();
  assert.equal(get('[data-search]').value, 'Therapist');
  get('[data-q-kind="story"]').click();
  assert.equal(get('[data-search]').value, 'After dawn');
  assert.equal(get('.q-dossier h2').textContent, 'After dawn');

  ctx.data = { ...ctx.data, source: { mode: 'pve' } };
  ctx.mode = 'pve'; ctx.rerender();
  assert.equal(get('[data-q-kind="side"]').getAttribute('aria-pressed'), 'true');
  assert.equal(get('[data-search]').value, '');
  ctx.requestedTaskKind = 'story'; ctx.rerender();
  assert.equal(get('[data-q-kind="story"]').getAttribute('aria-pressed'), 'true');
  assert.equal(get('[data-search]').value, '');
});

test('direct quest links choose the matching view and completed chapters preserve selected paths', t => {
  const { ctx, container, get } = tracker(t, 'story-progress-test');
  ctx.requestedTaskKind = 'side';
  focusQuest(story.id); ctx.rerender();
  assert.equal(get('[data-q-kind="story"]').getAttribute('aria-pressed'), 'true');
  assert.equal(ctx.urlKind, 'story');
  assert.equal(get('.q-dossier h2').textContent, story.name);
  assert.deepEqual([...container.querySelectorAll('.q-dossier h3')].map(h => h.textContent),
    ['Start requirements', 'Recorded chapter status', 'Chapter steps']);
  assert.equal(container.querySelectorAll('.q-step-section').length, 2);
  assert.equal(container.querySelectorAll('[data-objective]').length, 2);
  get('[data-show-map]').click();
  assert.equal(ctx.mapQuest, story.id);
  get('[data-track]').click();
  assert.deepEqual(ctx.state.trackedQuests, [story.id]);
  get('[data-objective="route-b"]').click();
  get('[data-complete]').click();
  assert.deepEqual(ctx.state.completedQuests, [story.id]);
  assert.deepEqual(ctx.state.completedObjectives[story.id], ['route-b']);
  assert.equal(get('[data-objective="route-a"]').checked, false);
  assert.equal(get('[data-objective="route-b"]').checked, true);
  assert.match(get('.q-objective-section').textContent, /1 \/ 2 checked/);
  assert.match(get('.q-objective-section').textContent, /lists only some objectives/);
  get('[data-objective="route-b"]').click();
  assert.deepEqual(ctx.state.completedObjectives[story.id], []);
  assert.deepEqual(ctx.state.completedQuests, [story.id]);

  ctx.requestedTaskKind = 'story';
  focusQuest(side.id); ctx.rerender();
  assert.equal(get('[data-q-kind="side"]').getAttribute('aria-pressed'), 'true');
  assert.equal(ctx.urlKind, 'side');
  get('[data-complete]').click();
  assert.equal(get('[data-objective="side-objective"]').checked, true);
});

test('a later season can browse chapters and see where to confirm story access', t => {
  const { ctx, container, get } = tracker(t, 'rollover-story');
  ctx.mode = 'seasonal';
  ctx.data = { ...ctx.data, source: { mode: 'seasonal', season: { id: 'later', name: 'New season' } },
    storySource: { seasonIds: ['kord'], seasonNames: { kord: 'Kord Breach' } }, storySeasonVerified: false };
  ctx.rerender();
  assert.equal(container.querySelector('.q-season-reference'), null);
  get('[data-q-kind="story"]').click();
  assert.match(get('.q-season-reference').textContent, /verified for Kord Breach/);
  assert.match(get('.q-season-reference').textContent, /Confirm story access for New season/);
  get(`[data-quest-select="${story.id}"]`).click();
  assert.equal(get('.q-dossier h2').textContent, story.name);
  ctx.data.storySeasonVerified = true;
  ctx.rerender();
  assert.equal(container.querySelector('.q-season-reference'), null);
});
