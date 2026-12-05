import test from 'node:test';
import { setQuestChoices } from './helpers/quest-filters.js';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { bindQuests, focusQuest, renderQuests } from '../src/quests.js';
import { questAvailability } from '../src/availability.js';
import chapters from '../src/story-chapters.json' with { type: 'json' };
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
    mode: 'regular', questTab: 'side', data: { quests, source: { mode: 'regular', season: { id: name } } },
    state: { level: 1, activeQuests: [], trackedQuests: [], completedQuests: [], completedObjectives: {} },
    esc, icon, hasQuestMap: id => id === story.id,
    setTaskKind(kind) { ctx.questTab = kind === 'story' ? 'storyline' : 'side'; },
    setSelectedQuest(id) { ctx.linkedQuest = id; },
    openQuest(id) { focusQuest(id); ctx.rerender(); },
    showQuestMap(id) { ctx.mapQuest = id; },
    update(patch) { Object.assign(ctx.state, patch); ctx.rerender(); },
    rerender() {
      ctx.availability = questAvailability(ctx.data, ctx.state);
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
  function navigate(tab) {
    ctx.questTab = tab;
    ctx.rerender();
  }
  return { ctx, container, get, search, navigate, window };
}

test('side and story catalogues retain separate filters, counts and selections per character', t => {
  const { ctx, container, get, search, navigate } = tracker(t, 'category-test');
  assert.equal(get('.q-view-title').textContent, 'Side tasks');
  assert.equal(container.querySelector('h1'), null, 'The shared quest workspace supplies the page title');
  assert.equal(get('[data-quest-total]').textContent, '1');
  search('Therapist');
  assert.equal(get('[data-quest-select]').dataset.questSelect, side.id);
  navigate('storyline');
  assert.equal(ctx.questTab, 'storyline');
  assert.equal(get('[data-quest-total]').textContent, '2');
  assert.equal(get('[data-search]').value, '');
  assert.equal(get('[data-quest-select]').dataset.questSelect, story.id, 'Chapters initially follow the source order');
  assert.equal(container.querySelector('[data-qf-field="trader"]'), null);
  search('After dawn');
  get('[data-quest-select="next"]').click();
  assert.equal(ctx.linkedQuest, nextChapter.id);
  navigate('side');
  assert.equal(get('[data-search]').value, 'Therapist');
  navigate('storyline');
  assert.equal(get('[data-search]').value, 'After dawn');
  assert.equal(get('.q-dossier h2').textContent, 'After dawn');

  ctx.data = { ...ctx.data, source: { mode: 'pve' } };
  ctx.mode = 'pve'; navigate('side');
  assert.equal(get('.q-view-title').textContent, 'Side tasks');
  assert.equal(get('[data-search]').value, '');
  ctx.requestedTaskKind = 'story'; ctx.rerender();
  assert.equal(get('.q-view-title').textContent, 'Storyline');
  assert.equal(get('[data-search]').value, '');
});

test('direct quest links choose the matching view and completed chapters preserve selected paths', t => {
  const { ctx, container, get } = tracker(t, 'story-progress-test');
  ctx.requestedTaskKind = 'side';
  focusQuest(story.id); ctx.rerender();
  assert.equal(get('.q-view-title').textContent, 'Storyline');
  assert.equal(ctx.questTab, 'storyline');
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
  assert.equal(get('.q-view-title').textContent, 'Side tasks');
  assert.equal(ctx.questTab, 'side');
  get('[data-complete]').click();
  assert.equal(get('[data-objective="side-objective"]').checked, true);
});

test('a later season can browse chapters and see where to confirm story access', t => {
  const { ctx, container, get, navigate } = tracker(t, 'rollover-story');
  ctx.mode = 'seasonal';
  ctx.data = { ...ctx.data, source: { mode: 'seasonal', season: { id: 'later', name: 'New season' } },
    storySource: { seasonIds: ['kord'], seasonNames: { kord: 'Kord Breach' } }, storySeasonVerified: false };
  ctx.rerender();
  assert.equal(container.querySelector('.q-season-reference'), null);
  navigate('storyline');
  assert.match(get('.q-season-reference').textContent, /verified for Kord Breach/);
  assert.match(get('.q-season-reference').textContent, /Confirm story access for New season/);
  get(`[data-quest-select="${story.id}"]`).click();
  assert.equal(get('.q-dossier h2').textContent, story.name);
  ctx.data.storySeasonVerified = true;
  ctx.rerender();
  assert.equal(container.querySelector('.q-season-reference'), null);
});

test('side dossiers and index filter confirmed goal requirements and sync selected quest links', t => {
  const { ctx, container, get, window, navigate } = tracker(t, 'goal-filters');
  ctx.data.quests = [
    { ...side, kappaRequired: true }, story,
    { ...side, id: 'to-the-light', name: 'To the Light', lightkeeperRequired: true },
    { ...side, id: 'unknown', name: 'No flags', lightkeeperRequired: null, kappaRequired: null },
  ];
  ctx.rerender();
  function filter(goal) {
    setQuestChoices(container,'goal',goal);
  }
  filter('kappa');
  assert.equal(container.querySelectorAll('[data-quest-select]').length, 1);
  assert.equal(get('.q-row .q-goal-tag').title, 'Required for Kappa');
  assert.equal(get('.q-dossier .q-goal-tag').title, 'Required for Kappa');
  get('[data-quest-select]').click();
  assert.equal(ctx.linkedQuest, side.id);
  filter('lightkeeper');
  assert.equal(ctx.linkedQuest, '');
  assert.equal(get('[data-quest-select]').dataset.questSelect, 'to-the-light');
  assert.equal(get('.q-dossier .q-goal-tag').title, 'Required for Lightkeeper access');
  navigate('storyline');
  assert.equal(container.querySelector('[data-qf-field="goal"]'), null);
  assert.equal(container.querySelector('.q-goal-tag'), null);
  navigate('side');
  assert.equal(get('[data-qf-check="goal"]:checked').value, 'lightkeeper');
});

test('a side requirement links to its chapter and the recorded step replaces manual confirmation', t => {
  const { ctx, container, get } = tracker(t, 'chapter-evidence');
  const boreas = { ...story, id: '69d38381cea4b428690ea1d9', name: 'Boreas',
    objectives: [{ id: '69bc0b6069651f9af0993d2c', description: 'Deliver the C-1 hard drives to Mechanic' }] };
  const wedge = { ...side, id: '69ce1cfb298a6529b30d712b', name: 'A Wedge Between Us', faction:'Any', gates:{minimumLevel:0, incomplete:false} };
  ctx.data.quests = [boreas, wedge];
  ctx.openQuest(wedge.id);
  assert.equal(get('.q-dossier-head .q-status').textContent, 'Locked');
  assert.equal(get('[data-gate="boreas-c1-drives"]').checked, false);
  get('[data-req]').click();
  assert.equal(get('.q-view-title').textContent, 'Storyline');
  assert.equal(get('.q-dossier h2').textContent, 'Boreas');
  get('[data-objective]').click();
  ctx.openQuest(wedge.id);
  assert.equal(get('.q-view-title').textContent, 'Side tasks');
  assert.equal(get('.q-dossier-head .q-status').textContent, 'Available');
  assert.equal(container.querySelector('[data-gate="boreas-c1-drives"]'), null);
  const proof = get('.q-evidence');
  assert.match(proof.textContent, /Boreas · Deliver the C-1 hard drives/);
  assert.ok(proof.closest('li').querySelector('.q-condition-met'));
  assert.equal(proof.closest('li').querySelector('a'),null);
  assert.ok(get('.q-start-notes a[href="https://escapefromtarkov.fandom.com/wiki/Boreas#Guide"]'));
});

test('Falling Skies distinguishes edition waivers from recorded chapter steps when the profile changes', t => {
  const { ctx, container, get } = tracker(t, 'falling-skies-edition');
  const chapter = chapters.chapters.find(q => q.slug === 'falling-skies');
  const step = chapter.objectives.find(o => o.description === 'Reach Loyalty Level 2 with Prapor');
  const selector = `[data-objective="${step.id}"]`;
  ctx.data.quests = [{ ...chapter, kind: 'story' }];
  ctx.state.edition = 'standard';
  ctx.openQuest(chapter.id);
  const progress = () => get('.q-objective-section progress');
  const sharedCount = chapter.objectives.length - 2; // The two custody alternatives enter the meter only when chosen.
  assert.equal(get(selector).checked, false);
  assert.equal(progress().max, sharedCount);
  get(selector).click();
  assert.equal(progress().value, 1);
  ctx.update({ edition: 'prepare-for-escape' });
  assert.equal(container.querySelector(selector), null);
  const waived = get('.q-waived-step');
  assert.match(waived.textContent, /Reach Loyalty Level 2 with Prapor\s+Waived by edition/);
  assert.equal(waived.querySelector('a'),null);
  assert.equal(get('.q-links a[href="' + chapter.url + '"]').textContent,'Wiki reference');
  assert.equal(progress().max, sharedCount - 1);
  assert.equal(progress().value, 0);
  assert.deepEqual(ctx.state.completedObjectives[chapter.id], [step.id]);
  ctx.update({ edition: 'left-behind' });
  assert.equal(get(selector).checked, true);
  assert.equal(container.querySelector('.q-waived-step'), null);
  assert.equal(progress().max, sharedCount);
  assert.equal(progress().value, 1);
});

test('secondary filters stay visible in the summary after collapsing and remain specific to the task catalogue', t => {
  const { get, navigate, window } = tracker(t,'secondary-filter-summary');
  const panel = get('[data-q-extra]');
  assert.equal(panel.open,false);
  panel.open = true;
  setQuestChoices(panel,'map','Customs');
  panel.open = false;
  assert.equal(get('[data-q-extra-count]').textContent,'(1)');
  assert.equal(get('[data-quest-select]').textContent.includes('Supply request'),true);
  navigate('storyline');
  assert.equal(get('[data-q-extra-count]').textContent,'');
  navigate('side');
  assert.equal(get('[data-q-extra-count]').textContent,'(1)');
  assert.equal(get('[data-qf-check="map"]:checked').value,'Customs');
});
