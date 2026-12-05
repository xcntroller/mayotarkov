import { compareSquad } from './squad-progress.js';
import { esc } from './ui.js';

const clock = hour => hour === 24 ? '24:00' : String(Math.floor(hour)).padStart(2,'0') + ':' + String(Math.floor((hour%1)*60+1e-6)).padStart(2,'0');
const windows = spans => spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 24 ? 'Any time' : spans.map(([from,to]) => clock(from)+'–'+clock(to)).join(' / ');
function received(member) {
  const date = new Date(member.receivedAt || member.snapshot.updatedAt);
  return Number.isFinite(date.getTime()) ? ' · ' + date.toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'}) : '';
}

function countLabel(number, singular) {
  return number + ' ' + singular + (number === 1 ? '' : 's');
}

export function renderSquadSweep(ctx,personalPlans = []) {
  if (!ctx.squad) return '';
  const state = ctx.squad.state(ctx);
  const members = state.members.filter(member => member.compatible && member.snapshot);
  let comparison = null, unavailable = false;
  if (state.selected.length) {
    try { comparison=compareSquad(ctx.squad.snapshot(ctx),state.selected); }
    catch { unavailable=true; }
  }
  const personalMaps = new Set(personalPlans.map(plan => plan.map));
  const quests = new Map((ctx.data.quests || []).map(quest => [quest.id,quest]));
  return `<details class="sw-squad" data-squad-sweep${comparison ? ' open' : ''}><summary>Squad sweep${state.selected.length ? ' · ' + countLabel(state.selected.length,'friend') : ''}</summary>
    <div class="sw-squad-body"><div class="sw-squad-tools"><a href="#squad">Manage friends</a>${state.owner ? '<button type="button" class="btn" data-squad-sweep-refresh>Refresh progress</button>' : ''}</div>
    ${members.length ? `<fieldset><legend>Who is joining?</legend><div class="sw-squad-members">${members.map(member => `<label><input type="checkbox" data-squad-sweep-member="${esc(member.id)}"${member.selected ? ' checked' : ''}${!member.selected && state.selected.length >= 4 ? ' disabled' : ''}> <span>${esc(member.name)} <small>${member.snapshot.completed} / ${member.snapshot.total} tasks${esc(received(member))}</small></span></label>`).join('')}</div></fieldset>` : '<p>No matching friend progress. Invite a friend or import their snapshot in Squad.</p>'}
    ${unavailable ? '<p>Squad ranking is unavailable for this catalogue.</p>' : ''}
    ${comparison ? `<div class="sw-squad-ranking"><h3>${countLabel(comparison.commonQuests.length,'common task')} <small>· ${countLabel(comparison.commonObjectives.length,'shared objective')}</small></h3>
      <p class="sw-squad-note">Ranking uses overlapping safe raid windows from each player's shared active and available objectives. Check access, gear and remaining counts before deploying. Selecting a map opens your own sweep with its current filters.</p>
      ${comparison.maps.length ? `<ol>${comparison.maps.map((map,index) => `<li><button type="button" data-squad-sweep-map="${esc(map.map)}"${personalMaps.has(map.map) ? '' : ' disabled title="Your personal sweep filters exclude this map"'}><span><strong>${esc(map.map)}</strong>${index === 0 ? '<small>Best squad overlap</small>' : ''}</span><span>${countLabel(map.questIds.length,'task')}<small>${countLabel(map.objectives.length,'shared objective')} · ${esc(windows(map.windows))}</small></span></button>${map.questIds.length ? `<details><summary>Common tasks</summary><ul>${map.questIds.map(id=>`<li>${esc(quests.get(id)?.name || id)}</li>`).join('')}</ul></details>` : ''}</li>`).join('')}</ol>` : '<p>No shared map with a compatible raid window.</p>'}
      ${comparison.limited ? '<p>Some alternative combinations exceed the comparison limit.</p>' : ''}</div>` : ''}</div></details>`;
}

export function bindSquadSweep(ctx, page, chooseMap) {
  const panel = page?.querySelector('[data-squad-sweep]');
  if (!panel || !ctx.squad) return;
  panel.addEventListener('change',event => {
    const input = event.target.closest('[data-squad-sweep-member]');
    if (!input) return;
    const id = input.dataset.squadSweepMember;
    ctx.squad.select(ctx,id,input.checked);
    if (panel.isConnected) ctx.rerender();
    const next = page.ownerDocument.querySelector(`[data-squad-sweep-member="${CSS.escape(id)}"]`);
    if (next) next.focus({preventScroll:true});
  });
  panel.addEventListener('click',event => {
    const button = event.target.closest('button');
    if (button?.hasAttribute('data-squad-sweep-refresh')) void ctx.squad.refresh(ctx,true);
    if (button?.dataset.squadSweepMap) chooseMap(button.dataset.squadSweepMap);
  });
}
