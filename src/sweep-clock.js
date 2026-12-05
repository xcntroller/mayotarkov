import { esc, raidClockSlots, raidClockRate } from './ui.js';

// These locations offer the two ordinary raid lobby clocks. Instance-specific
// maps can have fixed or special time behavior. Verify their time in-game.
const standardMaps = new Set(['Customs','Ground Zero','Ground Zero 21+','Interchange','Lighthouse','Reserve','Shoreline','Streets of Tarkov','Woods']);

export function ordinaryRaidClock(map) {
  return standardMaps.has(map);
}

function minutesLabel(hours, opens) {
  const minutes = hours * 60 / raidClockRate;
  if (minutes < 1) return 'under 1 min';
  return Math[opens ? 'ceil' : 'floor'](minutes) + ' min';
}

export function sweepClockStatus(map, spans, now = Date.now()) {
  const unrestricted = spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 24;
  if (!spans.length) return {summary:'No common raid time window',slots:[]};
  if (!ordinaryRaidClock(map)) {
    return {summary:unrestricted ? 'No raid time restriction' : 'Check the instance clock in game',slots:[],unrestricted,
      note:'The two lobby clocks are not verified for this instance.'};
  }
  const slots = raidClockSlots(now).map(({hour,time},index) => {
    const fit = spans.find(([start,end]) => hour >= start && hour < end);
    if (unrestricted) return {index,time,fits:true,note:'Fits'};
    if (fit) {
      // An eligible window extending across midnight continues until the end
      // of the first span on the following Tarkov day.
      const end = fit[1] === 24 && spans[0][0] === 0 ? 24 + spans[0][1] : fit[1];
      return {index,time,fits:true,note:'Window closes in ' + minutesLabel(end-hour,false)};
    }
    const until = Math.min(...spans.map(([start]) => (start-hour+24)%24));
    return {index,time,fits:false,wait:until,note:'Window opens in ' + minutesLabel(until,true)};
  });
  const fitting = slots.filter(slot => slot.fits);
  const summary = fitting.length === 2 ? 'Both raid slots fit now'
    : fitting.length ? 'Use slot ' + (fitting[0].index + 1)
    : 'Next window in ' + minutesLabel(Math.min(...slots.map(slot=>slot.wait)),true);
  return {summary,slots,unrestricted};
}

function statusMarkup(status) {
  return `<strong class="sw-clock-summary">${esc(status.summary)}</strong>
    ${status.slots.length ? `<div class="sw-clock-slots">${status.slots.map(({index,time,fits,note}) => `<div class="${fits ? 'sw-clock-fit' : ''}"><span>Slot ${index+1} · <b>${time}</b></span><small>${esc(note)}</small></div>`).join('')}</div>` : ''}
    ${status.note ? `<small class="sw-clock-note">${esc(status.note)}</small>` : ''}
    ${status.slots.length && !status.unrestricted ? '<small class="sw-clock-note">Real minutes before the time window changes. Allow time for matching, travel and the raid itself.</small>' : ''}`;
}

export function renderSweepClock(map,spans) {
  return `<section class="sw-clock" aria-label="Raid time slots" data-sw-clock="${esc(map)}" data-sw-clock-spans="${esc(JSON.stringify(spans))}">${statusMarkup(sweepClockStatus(map,spans))}</section>`;
}

// Use the existing five-second header clock, so navigation does not leave
// additional intervals running. Only replace the non-interactive clock readout.
export function refreshSweepClocks(document,now) {
  for (const node of document.querySelectorAll('[data-sw-clock]')) {
    const status = sweepClockStatus(node.dataset.swClock,JSON.parse(node.dataset.swClockSpans),now);
    node.innerHTML = statusMarkup(status);
  }
}
