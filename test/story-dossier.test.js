import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { bindQuests, focusQuest, renderQuests } from '../src/quests.js';
import { questAvailability } from '../src/availability.js';
import story from '../src/story-chapters.json' with { type: 'json' };
import reference from '../src/story-choices.json' with { type: 'json' };
import { esc, icon } from '../src/ui.js';

const caseGroup = reference.groups.find(g => g.id === 'falling-skies-case');
const endingGroup = reference.groups.find(g => g.id === 'ticket-ending');

function dossier(t, group, state = {}, readOnly = false) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const quests = story.chapters.map(c => ({ ...c, kind: 'story', chapterOrder: c.order }));
  const ctx = {
    questTab: 'storyline', mode: 'regular', esc, icon, readOnly,
    data: { quests, source: { season: { id: t.name } } },
    state: { activeQuests: [], trackedQuests: [], completedQuests: [], completedObjectives: {}, ...state },
    update(patch) { Object.assign(ctx.state, patch); render(); },
  };
  function render() {
    ctx.availability = questAvailability(ctx.data, ctx.state);
    container.innerHTML = renderQuests(ctx);
    bindQuests(ctx, container);
  }
  focusQuest(group.chapterId);
  render();
  const el = selector => {
    const node = container.querySelector(selector);
    assert.ok(node, 'Missing ' + selector);
    return node;
  };
  const path = id => el(`input[data-story-choice="${group.id}"][value="${id}"]`);
  const step = id => el(`[data-objective="${id}"]`);
  return { ctx, el, path, step, doc: window.document, group: () => el(`[data-story-group="${group.id}"]`) };
}

test('the decision index focuses the choice and alternative steps keep their own progress and focus', t => {
  const { ctx, el, path, step, doc } = dossier(t, caseGroup);
  const give = caseGroup.options.find(o => o.id === 'give-prapor');
  const keep = caseGroup.options.find(o => o.id === 'keep-case');
  const shared = '679cdee4ce3a208fee0ad65a';
  const base = el('progress').max;
  el(`[data-story-jump="${caseGroup.id}"]`).click();
  assert.equal(doc.activeElement.tagName, 'LEGEND');
  assert.equal(path(give.id).checked, false);
  assert.equal(step(shared).closest('[data-story-group]'), null);
  path(give.id).click();
  assert.equal(doc.activeElement, path(give.id));
  assert.equal(path(give.id).checked, true);
  assert.equal(step(keep.objectiveIds[0]).disabled, true);
  assert.equal(step(shared).disabled, false);
  assert.equal(el('progress').max, base + give.objectiveIds.length);
  assert.ok(ctx.state.completedObjectives[caseGroup.chapterId].includes(give.objectiveIds[0]));
  step(shared).click();
  assert.equal(doc.activeElement, step(shared));
  path(keep.id).click();
  const pending = el('[data-story-confirm-box]:not([hidden])');
  assert.equal(doc.activeElement, pending.querySelector('[data-story-cancel]'));
  assert.equal(path(give.id).checked, true);
  assert.match(pending.textContent, /Falling Skies · Hand over the armored case to Prapor/);
  pending.querySelector('[data-story-cancel]').click();
  assert.equal(doc.activeElement, path(keep.id));
  assert.equal(path(give.id).checked, true);
  path(keep.id).click();
  el('[data-story-confirm-box]:not([hidden]) [data-story-confirm]').click();
  assert.equal(doc.activeElement, path(keep.id));
  assert.equal(path(keep.id).checked, true);
  assert.equal(step(give.objectiveIds[0]).checked, false);
});

test('legacy contradictory routes stay visible and require correction before a new chapter completion', t => {
  const [a, b] = caseGroup.options;
  const ids = [a.objectiveIds[0], b.objectiveIds[0]];
  const { ctx, group, path, step, el } = dossier(t, caseGroup, { completedObjectives: { [caseGroup.chapterId]: ids } });
  assert.match(group().textContent, /Conflicting paths recorded/);
  assert.equal(group().querySelectorAll('input[type="radio"]:checked').length, 0);
  assert.equal(group().querySelectorAll('.q-path-steps[open]').length, 2);
  assert.equal(el('[data-complete]').disabled, true);
  path(b.id).click();
  assert.deepEqual(ctx.state.completedObjectives[caseGroup.chapterId], ids);
  el('[data-story-confirm-box]:not([hidden]) [data-story-confirm]').click();
  assert.equal(step(a.objectiveIds[0]).checked, false);
  assert.equal(step(b.objectiveIds[0]).checked, true);
  assert.equal(el('[data-complete]').disabled, false);
});

test('shared Terminal steps stay ordinary for every ending and archived journals retain read-only evidence', t => {
  const option = endingGroup.options.find(o => o.label === 'Survivor');
  const { el, path, step } = dossier(t, endingGroup, { storyChoices: { [endingGroup.id]: option.id } }, true);
  const sourceStep = endingGroup.sharedObjectiveIds[0];
  assert.equal(step(sourceStep).closest('[data-story-group]'), null);
  assert.ok([...step(sourceStep).closest('.q-objective-section').querySelectorAll('.q-step-section')].some(h => h.textContent === 'Shared ending steps'));
  assert.equal(path(option.id).checked, true);
  assert.equal(path(option.id).disabled, true);
  assert.equal(el(`[data-story-clear="${endingGroup.id}"]`).disabled, true);
  assert.equal(step(sourceStep).disabled, true);
  assert.ok(el('.q-choice-evidence a').href.startsWith('https://'));
});

test('keyboard focus waits for a deferred journal write and follows a player who moves away', async t => {
  const { ctx, el, path, step, doc } = dossier(t, caseGroup);
  let commit;
  const immediate = ctx.update;
  ctx.update = patch => new Promise(resolve => { commit = () => { immediate(patch); resolve(); }; });
  const control = path('give-prapor');
  control.click();
  commit();
  await Promise.resolve();
  assert.ok(!control.isConnected);
  assert.equal(doc.activeElement, path('give-prapor'));

  const shared = '679cdee4ce3a208fee0ad65a';
  step(shared).click();
  commit();
  await Promise.resolve();
  assert.equal(doc.activeElement, step(shared));

  const elsewhere = doc.createElement('button');
  doc.documentElement.append(elsewhere);
  step(shared).click();
  elsewhere.focus();
  commit();
  await Promise.resolve();
  assert.equal(doc.activeElement, elsewhere);
  assert.equal(el('[data-objective="' + shared + '"]').checked, false);
});

test('correcting case custody identifies affected steps in the later chapter before clearing them', t => {
  const given = caseGroup.options.find(o => o.id === 'give-prapor');
  const later = given.dependentObjectives[0];
  const laterChapter = story.chapters.find(q => q.id === later.chapterId);
  const laterStep = laterChapter.objectives.find(o => o.id === later.objectiveIds[0]);
  const { ctx, el, path } = dossier(t, caseGroup, {
    completedObjectives: { [caseGroup.chapterId]: [given.recordsObjectiveId], [later.chapterId]: [laterStep.id] },
  });
  path('keep-case').click();
  const box = el('[data-story-confirm-box]:not([hidden])');
  assert.deepEqual([...box.querySelectorAll('li')].map(li => li.textContent), [
    'Falling Skies · Hand over the armored case to Prapor', laterChapter.name + ' · ' + laterStep.description,
  ]);
  assert.deepEqual(ctx.state.completedObjectives[later.chapterId], [laterStep.id]);
  box.querySelector('[data-story-confirm]').click();
  assert.deepEqual(ctx.state.completedObjectives[later.chapterId], []);
});

test('the historical BTR standing step records its chronology and can be corrected once', t => {
  const friend = '67460662d0fbbc74ca0f7229', receipt = '68eadb1dd5f0fec15aecfa7d';
  const { ctx, step } = dossier(t, endingGroup, { completedQuests: [friend], completedObjectives: { [endingGroup.chapterId]: [receipt] } });
  assert.equal(step(receipt).disabled, false);
  assert.match(step(receipt).closest('label').textContent, /Recorded earlier · .+Choose Your Friends Wisely/);
  step(receipt).click();
  assert.equal(ctx.state.completedObjectives[endingGroup.chapterId].includes(receipt), false);
  assert.equal(step(receipt).disabled, true);
  assert.ok(!step(receipt).closest('label').textContent.includes('Recorded earlier'));
});

test('unchecked custody dependencies in The Ticket are labeled and excluded from path progress until the earlier decision', t => {
  const given = caseGroup.options.find(o => o.id === 'give-prapor');
  const later = given.dependentObjectives[0];
  const { ctx, el, step } = dossier(t, endingGroup);
  const target = () => step(later.objectiveIds[0]).closest('ul').previousElementSibling;
  assert.match(target().textContent, /If you chose “Give the case to Prapor” in Falling Skies/);
  assert.equal(target().querySelector('[data-req]').dataset.req, caseGroup.chapterId);
  const baseline = el('progress').max;
  ctx.update({ storyChoices: { [caseGroup.id]: given.id } });
  assert.equal(el('progress').max, baseline + later.objectiveIds.length);
  for (const id of later.requiredOnPathIds) assert.match(step(id).closest('label').textContent, /Required on this path/);
  assert.equal(step(later.objectiveIds[0]).disabled, false);
  ctx.update({ storyChoices: { [caseGroup.id]: 'keep-case' } });
  assert.equal(el('progress').max, baseline);
  assert.equal(step(later.objectiveIds[0]).disabled, true);
});

test('the final Terminal test with a card and the earlier shared test swipe have distinct applicability', t => {
  const survivor = endingGroup.options.find(o => o.label === 'Survivor');
  const {step} = dossier(t, endingGroup, {storyChoices:{[endingGroup.id]:survivor.id}});
  const card = step('68efcc353316ee1b07b4b2ba');
  assert.match(card.closest('ul').previousElementSibling.textContent, /Terminal entry with a keycard/);
  assert.equal(card.disabled,true);
  const earlier = story.chapters.find(q => q.id === endingGroup.chapterId).objectives.find(o => o.description === 'Swipe the keycard at the intercom reader' && o.id !== card.dataset.objective);
  assert.equal(step(earlier.id).disabled,false);
});

test('the dossier shows the next steps, explains what is missing and accepts a correction from the journal', t => {
  const tour = story.chapters.find(q => q.slug === 'tour');
  const { ctx, el, step } = dossier(t,{chapterId:tour.id},{activeQuests:[tour.id]});
  const first = tour.objectives[0], second = tour.objectives[1];
  const row = id => step(id).closest('li');
  assert.match(row(first.id).textContent,/Available now/);
  assert.match(row(second.id).textContent,/Waiting for.*Escape Ground Zero/);
  step(first.id).click();
  assert.match(row(second.id).textContent,/Available now/);
  const card = tour.objectives.find(o => o.description === 'Obtain a keycard or access codes to enter the facility');
  const selector = 'input[data-gate="story-step:' + tour.id + ':' + card.id + '"]';
  assert.match(row(card.id).textContent,/Unconfirmed/);
  el(selector).click();
  assert.match(row(card.id).textContent,/Available now/);
  assert.ok(ctx.state.confirmedGates.includes('story-step:' + tour.id + ':' + card.id));
  el(selector).click();
  assert.match(row(card.id).textContent,/Unconfirmed/);
});

test('The Ticket keeps its wiki, ending walkthroughs and step help together without repeated catalogue links', t => {
  const { el } = dossier(t, endingGroup);
  const dossierNode = el('.q-dossier');
  const links = [...dossierNode.querySelectorAll('a[href^="https:"]')];
  const wiki = reference.sources['the-ticket'];
  assert.equal(links.filter(a => a.href === wiki).length,1);
  assert.equal(dossierNode.querySelector('.q-links a[href="' + wiki + '"]').textContent,'Wiki reference');
  const rules = el('.q-objective-section .q-choice-evidence');
  assert.match(rules.textContent,/Parallel tasks/);
  assert.equal(rules.querySelectorAll('a[href="' + reference.sources['ticket-guide'] + '"]').length,1);
  assert.ok(rules.querySelector('a[href="' + reference.sources.endings + '"]'));
  assert.equal(links.filter(a => a.hostname === 'json.tarkov.dev' || a.href.includes('/api/tarkov/editions')).length,0);
  assert.equal(new Set(links.map(a => a.href)).size,links.length);
});
