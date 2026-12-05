import { craftAccess } from './craft-access.js';
import { activeSeasonModifiers } from './season-modifiers.js';
import { seasonCraftQuotes } from './season-market.js';
import { renderDebrief } from './raid-debrief.js';
import { renderProgressionRecap } from './progression-recap.js';
import { countsForProgress } from './quest-labels.js';
import { MODES } from './modes.js';
import { esc, icon, formatMoney, thumb } from './ui.js';

function sectionHead(title, count, route, link) {
  return `<header class="journal-heading"><h2>${title}${count != null ? `<sup aria-label="${count} total">${count}</sup>` : ''}</h2><a href="#${route}">${link}</a></header>`;
}

function empty(text, route, label) {
  return `<div class="overview-empty"><p>${text}</p><a href="#${route}">${label}</a></div>`;
}

function characterRecord({data, state, mode, readOnly, availability, logWatching}) {
  const review = !readOnly && state.companionReview?.some(r=>!r.settled && r.stream===state.companionStreamId);
  const roster = data.quests.filter(q => (q.kind ?? 'side') === 'side' &&
    countsForProgress(availability.get(q.id)?.status));
  const chapters = data.quests.filter(q => q.kind === 'story' && countsForProgress(availability.get(q.id)?.status));
  const chaptersDone = chapters.filter(q => availability.get(q.id)?.status === 'completed').length;
  let completed = 0, available = 0, subtasks = 0, done = 0;
  for (const quest of roster) {
    const status = availability.get(quest.id)?.status;
    if (status === 'completed') completed++;
    if (status === 'available') available++;
    const objectives = quest.objectives || [];
    subtasks += objectives.length;
    if (status === 'completed') done += objectives.length;
    else {
      const checked = new Set(state.completedObjectives?.[quest.id] || []);
      done += objectives.filter(o => checked.has(o.id)).length;
    }
  }
  const tally = (label, value, total) => `<div><dt>${label}</dt><dd>${value.toLocaleString('en-US')} <small>/ ${total.toLocaleString('en-US')}</small></dd></div>`;
  return `<section class="character-record" aria-labelledby="record-title">
    <header class="journal-heading"><div class="record-title"><h2 id="record-title">Character record</h2><span>${esc(MODES[mode])} · ${esc(state.faction || 'All factions')}</span></div>
      <div class="record-actions"><a class="record-edit" href="#companion">${icon('binoculars',14)} ${review ? 'Review companion updates' : 'Desktop companion'}</a>${readOnly ? '' : `<button type="button" class="record-edit" data-overlay="log-sync">${icon('refresh-cw',14)} Game log sync<span data-log-watching${logWatching ? '' : ' hidden'}> · Watching</span></button>`}
      <button type="button" class="record-edit" data-overlay="profile">${icon(readOnly ? 'user' : 'pencil',14)} ${readOnly ? 'View' : 'Edit'} character</button></div></header>
    <dl class="record-stats">
      <div><dt>Character level</dt><dd>${state.level}</dd></div>
      ${tally('Side tasks completed', completed, roster.length)}
      ${tally('Side subtasks done', done, subtasks)}
      <div><dt>Available side tasks</dt><dd>${available.toLocaleString('en-US')}</dd></div>
    </dl>
    ${chapters.length ? `<a class="record-story" href="#quests/storyline">${icon('book-open',17)}
      <span>Story chapters</span><strong>${chaptersDone} / ${chapters.length} complete</strong>${icon('chevron-right',16)}</a>` : ''}
  </section>`;
}

function craftRow(craft) {
  const duration = Math.ceil(craft.duration / 60).toLocaleString('en-US') + ' min';
  return `<tr><th scope="row"><a href="#crafts">${thumb(craft.image, '')}<strong>${esc(craft.name)}</strong></a></th>
    <td>${esc(craft.station)} <small>Lv. ${esc(craft.level)}</small><small class="ledger-mobile-duration">${duration}</small></td>
    <td class="craft-duration">${duration}</td><td class="change up">+${formatMoney(craft.profitPerHour)}</td></tr>`;
}

export function renderOverview(ctx) {
  const {data} = ctx;
  const access = craftAccess(ctx);
  const quotes = seasonCraftQuotes(data,activeSeasonModifiers(ctx));
  const profitable = quotes.filter(c => c.profitPerHour > 0 && !access.get(c.id).length)
    .sort((a,b) => b.profitPerHour - a.profitPerHour || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const date = new Intl.DateTimeFormat('en-GB',{weekday:'long', day:'numeric', month:'long', year:'numeric'}).format(new Date());
  return `<header class="journal-cover" aria-labelledby="journal-title">
    <div class="journal-copy"><p class="journal-date">${esc(date)}</p>
    <h1 id="journal-title">Raid <em>journal</em></h1>
    <a class="map-link" href="#quests/map">${icon('map',17)} Open quest map</a></div>
    <span class="photo-caption">${icon('map-pin',14)} Ground Zero</span>
  </header>
  ${characterRecord(ctx)}
  ${renderProgressionRecap(ctx)}
  ${renderDebrief(ctx)}
  <section class="craft-ledger">${sectionHead('Profitable crafts',profitable.length,'crafts','Craft calculator')}
    ${profitable.length ? `<div class="ledger-scroll"><table><thead><tr><th scope="col">Product</th><th scope="col">Station</th><th class="craft-duration" scope="col">Duration</th><th scope="col">Profit / hr</th></tr></thead><tbody>${profitable.slice(0,3).map(craftRow).join('')}</tbody></table></div>` : empty('No profitable recipes unlocked in your recorded hideout.','crafts','Browse crafts')}
  </section>`;
}
