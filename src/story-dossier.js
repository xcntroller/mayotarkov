import { storyStepAvailability, storyStepSources } from './story-steps.js';
import { editionObjectiveWaiver } from './editions.js';
import { chapterChoices, recordStoryChoice, storyChapterNotes, storyChoiceImpact, storyObjectiveRoute } from './story-choices.js';

const titleId = groupId => 'story-decision-' + groupId;
const radioId = (groupId, optionId) => titleId(groupId) + '-' + optionId;

function references(ctx, urls) {
  const links = [...new Set(urls || [])].flatMap(raw => {
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:') return [];
      const title = decodeURIComponent(url.pathname.split('/').filter(Boolean).at(-1) || '').replace(/[_-]/g, ' ');
      const mode = { regular: 'PvP', pve: 'PvE', 'pvp-season': 'Seasonal PvP' }[url.searchParams.get('gameMode')];
      const label = [url.hostname.replace(/^www\./, ''), title, mode].filter(Boolean).join(' · ');
      return [`<a href="${ctx.esc(url.href)}" target="_blank" rel="noopener noreferrer">${ctx.esc(label)}</a>`];
    } catch { return []; }
  });
  return links.length ? `<ul class="q-choice-sources">${links.map(link => '<li>' + link + '</li>').join('')}</ul>` : '';
}

function decision(ctx, chapter, group, steps, renderSteps) {
  const { esc } = ctx;
  const selected = group.options.find(o => o.id === group.selected);
  const statement = group.conflict ? 'Conflicting paths recorded. Choose the path you took to correct this entry.'
    : selected ? 'Recorded path · ' + selected.label
    : group.options.every(o => o.locked) ? 'Unavailable with your recorded progress.' : 'Choose the path you took.';
  const groupId = esc(group.id);
  const evidence = references(ctx, group.sourceUrls);
  const relatedLocks = Map.groupBy(group.options.filter(o => o.locked && o.reason), o => o.reason);
  const sharedReasons = new Map([...relatedLocks].filter(([, options]) => options.length > 1)
    .map(([reason, options], i) => [reason, { id: titleId(group.id) + '-lock-' + i, labels: options.map(o => o.label).join(', ') }]));
  return `<fieldset class="q-decision" data-story-group="${groupId}" data-story-chapter="${esc(chapter.id)}">
    <legend tabindex="-1" id="${esc(titleId(group.id))}"><span>Decision</span>${esc(group.label)}</legend>
    <p class="q-decision-state${group.conflict ? ' has-conflict' : ''}">${ctx.icon(group.conflict ? 'triangle-alert' : selected ? 'circle-check' : 'circle-dot', 16)}${esc(statement)}</p>
    ${[...sharedReasons].map(([reason, lock]) => `<p class="q-shared-lock" id="${esc(lock.id)}"><strong>Locked · ${esc(lock.labels)}</strong> ${esc(reason)}</p>`).join('')}
    <div class="q-paths">${group.options.map(option => {
      const chosen = !group.conflict && selected?.id === option.id;
      const branchSteps = steps.filter(o => option.objectiveIds?.includes(o.id));
      const checked = branchSteps.filter(o => ctx.state.completedObjectives?.[chapter.id]?.includes(o.id)).length;
      const locked = option.locked || Boolean(!group.conflict && selected && !chosen);
      const disabled = ctx.readOnly || option.locked;
      const id = esc(radioId(group.id, option.id));
      const note = option.note ? `<p class="q-path-note" id="${id}-note">${esc(option.note)}</p>` : '';
      const sharedReason = sharedReasons.get(option.reason);
      const reason = option.locked && option.reason && !sharedReason ? `<p class="q-path-note" id="${id}-reason">${esc(option.reason)}</p>` : '';
      const describedBy = [sharedReason && esc(sharedReason.id), reason && id + '-reason', note && id + '-note'].filter(Boolean).join(' ');
      const flag = group.conflict && group.recordedOptionIds.includes(option.id) ? 'On record' : option.locked ? 'Locked' : '';
      return `<div class="q-path${chosen ? ' is-selected' : ''}${locked ? ' is-alternate' : ''}">
        <label class="q-path-trigger" for="${id}"><input type="radio" name="story-choice-${groupId}" id="${id}" data-story-choice="${groupId}" value="${esc(option.id)}"${describedBy ? ` aria-describedby="${describedBy}"` : ''}${chosen ? ' checked' : ''}${disabled ? ' disabled' : ''}>
          <strong>${esc(option.label)}</strong>${flag ? `<small>${flag}</small>` : ''}</label>${reason}${note}
        ${branchSteps.length ? `<details class="q-path-steps"${chosen || group.conflict && checked ? ' open' : ''}><summary>${branchSteps.length} ${branchSteps.length === 1 ? 'step' : 'steps'}${checked ? ' · ' + checked + ' checked' : ''}</summary>${renderSteps(branchSteps, group.conflict || locked)}</details>`
          : '<p class="q-path-note">No separate steps listed.</p>'}
      </div>`;
    }).join('')}</div>
    <div class="q-decision-foot">${selected || group.conflict ? `<button class="q-related" type="button" data-story-clear="${groupId}"${ctx.readOnly ? ' disabled' : ''}>Clear choice</button>` : ''}
      ${evidence ? `<details class="q-choice-evidence"><summary>Decision sources</summary>${evidence}</details>` : ''}</div>
    <div class="q-choice-confirmation" data-story-confirm-box hidden><p></p>
      <details class="q-choice-evidence"><summary>Review affected steps</summary><ul></ul></details><div>
      <button type="button" class="btn" data-story-confirm>Confirm correction</button>
      <button type="button" class="q-related" data-story-cancel>Cancel</button></div></div>
  </fieldset>`;
}

export function storySteps(ctx, chapter, renderChecklist, chapterAvailability) {
  const availability = storyStepAvailability(chapter, ctx.state, chapterAvailability || ctx.availability?.get(chapter.id));
  const renderSteps = (steps, grouped) => renderChecklist(steps.map(o => ({
    ...o, stepAvailability:availability.get(o.id),
  })), grouped);
  const { esc, state } = ctx;
  const steps = chapter.objectives || [];
  const groups = chapterChoices(state, chapter.id);
  const memberships = new Map(groups.flatMap(group => group.options.flatMap(option =>
    (option.objectiveIds || []).map(id => [id, { group, option }]))));
  const routes = new Map(steps.map(step => [step.id, storyObjectiveRoute(state, chapter.id, step)]));
  const counted = steps.filter(step => {
    const member = memberships.get(step.id);
    const route = routes.get(step.id);
    return (!member || !member.group.conflict && member.group.selected === member.option.id)
      && !editionObjectiveWaiver(state, chapter.id, step.id) && !route.locked && !route.pendingPath;
  });
  const checked = counted.filter(o => availability.get(o.id)?.status === 'completed').length;
  const ending = groups.find(group => group.id === 'ticket-ending');
  const sections = new Map((ending?.sharedObjectiveIds || []).map(id => [id, 'Shared ending steps']));
  for (const section of groups.flatMap(group => group.conditionalSections || [])) {
    for (const id of section.objectiveIds) sections.set(id, section.label);
  }
  const choices = storyChapterNotes(chapter.id);
  const seen = new Set();
  const timeline = [];
  let common = [];
  const flush = () => {
    if (common.length) timeline.push(renderSteps(common));
    common = [];
  };
  const emit = group => {
    seen.add(group.id);
    timeline.push(decision(ctx, chapter, group, steps, renderSteps));
  };
  // Present each decision where its first exclusive step appears. Common rows keep their source order.
  for (const step of steps) {
    const member = memberships.get(step.id);
    if (member) {
      if (!seen.has(member.group.id)) { flush(); emit(member.group); }
      continue;
    }
    const route = routes.get(step.id);
    let section = sections.get(step.id) || step.section;
    if (route.pendingPath && !route.locked) {
      const earlier = route.choiceChapterId !== chapter.id && ctx.data.quests.find(q => q.id === route.choiceChapterId);
      const condition = 'If you chose “' + route.pendingPath + '”' + (earlier ? ' in ' + earlier.name : '');
      section = [section, condition].filter(Boolean).join(' · ');
      common.push({ ...step, section, pendingChoice: { groupId: route.groupId, chapterId: route.choiceChapterId } });
    } else common.push(section !== step.section ? { ...step, section } : step);
  }
  flush();
  for (const group of groups) if (!seen.has(group.id)) emit(group);
  const countLabel = groups.length ? 'on your path' : 'checked';
  const decisions = groups.length ? `<nav class="q-choice-jumps" aria-label="Chapter decisions">${groups.map(group =>
    `<button type="button" data-story-jump="${esc(group.id)}">${ctx.icon('arrow-down-right', 14)}${esc(group.label)}</button>`).join('')}</nav>` : '';
  const notes = choices.notes.length ? `<details class="q-choice-evidence q-chapter-path-notes"><summary>Chapter path notes</summary>
    <ul>${choices.notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul>${references(ctx, choices.sourceUrls)}</details>` : '';
  return `<section class="q-objective-section"><div class="q-section-head"><h3>Chapter steps</h3>${counted.length ? `<span>${checked} / ${counted.length} ${countLabel}</span>` : ''}</div>
    ${counted.length ? `<progress value="${checked}" max="${counted.length}" aria-label="Checked chapter steps"></progress>` : ''}
    ${chapter.referenceCoverage?.partial ? '<p class="q-branch-note">The chapter source lists only some objectives.</p>' : ''}
    ${chapter.branching && !groups.length && !choices.notes.length ? '<p class="q-branch-note">This chapter has alternative paths. Check the steps you took.</p>' : ''}
    <details class="q-choice-evidence"><summary>How step availability is checked</summary><p>Steps open when you record their prerequisites. Parallel tasks can open together. For a step with unpublished prerequisites, confirm it is listed in your in-game journal to include it in raid planning. You can record earlier progress directly.</p>${references(ctx,storyStepSources(chapter))}</details>
    ${decisions}${notes}${timeline.join('') || '<p class="q-note">No objectives listed.</p>'}</section>`;
}

// A profile write can wait for another tab. Preserve keyboard context only while this
// remains the same dossier and the player hasn't moved to a different control.
export function withStoryFocus(root, chapterId, write, restore) {
  const doc = root.ownerDocument;
  const href = doc.defaultView.location.href;
  let moved = false;
  const release = () => { moved = true; };
  const clean = () => {
    doc.removeEventListener('focusin', release, true);
    doc.removeEventListener('pointerdown', release, true);
  };
  const finish = () => {
    clean();
    if (!moved && doc.defaultView.location.href === href && doc.getElementById('quest-detail-' + chapterId)) restore();
  };
  const result = write();
  if (result && typeof result.then === 'function') {
    doc.addEventListener('focusin', release, true);
    doc.addEventListener('pointerdown', release, true);
    result.then(finish, clean);
  } else finish();
}

export function bindStoryChoices(ctx, root) {
  const doc = root.ownerDocument;
  let pending;
  function cancel() {
    if (!pending) return;
    pending.box.hidden = true;
    pending.trigger.focus({ preventScroll: true });
    pending = null;
  }
  function save(chapterId, groupId, optionId) {
    withStoryFocus(root, chapterId, () => recordStoryChoice(ctx, chapterId, groupId, optionId), () => {
      doc.getElementById(optionId ? radioId(groupId, optionId) : titleId(groupId))?.focus({ preventScroll: true });
    });
  }
  function request(trigger, groupId, optionId) {
    const container = trigger.closest('[data-story-group]');
    const chapterId = container?.dataset.storyChapter;
    if (!chapterId || ctx.readOnly) return;
    const group = chapterChoices(ctx.state, chapterId).find(g => g.id === groupId);
    const option = group?.options.find(o => o.id === optionId);
    if (!group || (optionId && (!option || option.locked))) return;
    const removed = storyChoiceImpact(ctx.state, groupId, optionId);
    if (!removed.length) { save(chapterId, groupId, optionId); return; }
    cancel();
    for (const input of container.querySelectorAll('[data-story-choice]')) input.checked = !group.conflict && input.value === group.selected;
    const box = container.querySelector('[data-story-confirm-box]');
    const action = option ? 'Record “' + option.label + '”' : 'Clear this choice';
    box.querySelector('p').textContent = action + ' and remove ' + removed.length + ' incompatible recorded ' + (removed.length === 1 ? 'step' : 'steps') + '?';
    const list = box.querySelector('ul');
    list.replaceChildren(...removed.map(({ chapterId, objectiveId, partialCount }) => {
      const chapter = ctx.data.quests.find(q => q.id === chapterId);
      const step = chapter?.objectives?.find(o => o.id === objectiveId);
      const item = doc.createElement('li');
      item.textContent = (chapter?.name || 'Chapter ' + chapterId) + ' · ' + (step?.description || 'Step ' + objectiveId)
        + (partialCount ? ' · ' + partialCount + ' recorded' : '');
      return item;
    }));
    box.querySelector('details').open = removed.length <= 3;
    (trigger.closest('label') || trigger.closest('.q-decision-foot')).after(box);
    box.hidden = false;
    pending = { box, trigger, chapterId, groupId, optionId };
    box.querySelector('[data-story-cancel]').focus();
  }
  root.addEventListener('change', event => {
    const el = event.target;
    if (el.matches('input[data-story-choice]') && !el.disabled) request(el, el.dataset.storyChoice, el.value);
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const d = button.dataset;
    if ('storyJump' in d) {
      const title = doc.getElementById(titleId(d.storyJump));
      title?.focus();
      title?.scrollIntoView?.({ block: 'start' });
    } else if ('storyClear' in d) request(button, d.storyClear, '');
    else if ('storyConfirm' in d && pending) {
      const decision = pending;
      pending = null;
      save(decision.chapterId, decision.groupId, decision.optionId);
    } else if ('storyCancel' in d) cancel();
  });
  root.addEventListener('keydown', event => {
    if (pending && event.key === 'Escape' && pending.box.contains(event.target)) { event.preventDefault(); cancel(); }
  });
}
