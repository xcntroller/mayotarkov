import { objectiveGuide } from './map-objective-guide.js';
import { objectiveCounter } from './objective-counter.js';
import { objectiveDone } from './objective-progress.js';
import { extractIntel, objectiveDoorLocks } from './map-intel.js';
import { extractFacts, extractName, objectiveKeys, operatorNames, questKeys } from './map-reference.js';

const keyboardDocuments = new WeakSet();
const markerSelector = '[data-qm-pin],[data-qm-other-floor],[data-qm-area],[data-qm-ref-pin]';

function groupName(items,ids) {
  return (ids || []).map(id => items.get(id)?.name || 'Unlisted item').join(' / ');
}

// The objective owns these conditions. A quest-wide map reference cannot turn
// every pin in the quest into a door, or make an optional route mandatory.
export function objectiveConditions(ctx,model,quest,objective) {
  const {items,map} = model;
  const raid = objective.raid || {};
  const lines = [...(raid.conditions || [])];
  for (const need of objective.itemNeeds || []) {
    if (need.role === 'use' && need.itemIds?.length && need.itemIds.every(id => items.get(id)?.types?.includes('keys'))) continue;
    const name = need.questItemName || groupName(items,need.itemIds);
    if (!name) continue;
    const qualifiers = [need.foundInRaid === true && 'Found in raid',need.condition,
      Number.isFinite(need.dogTagLevel) && need.dogTagLevel > 0 && 'Dogtag level ' + need.dogTagLevel + '+',
      Number.isFinite(need.minDurability) && need.minDurability > 0 && 'Minimum durability ' + need.minDurability + '%',
      Number.isFinite(need.maxDurability) && need.maxDurability < 100 && 'Maximum durability ' + need.maxDurability + '%'].filter(Boolean);
    lines.push([(Number.isFinite(need.count) ? need.count + ' × ' : '') + name,...qualifiers].join(' · '));
  }
  for (const [label,text] of [
    ['Area',[...new Set((raid.zones || []).filter(z => z.map === map.name && z.name).map(z => z.name))].join(' / ')],
    ['Target',raid.targets?.filter(t => t !== 'Any target').join(' / ')],['Hit zone',raid.bodyParts?.join(' / ')],
    ['Game distance',raid.distance && raid.distance.compareMethod + ' ' + raid.distance.value + ' m'],
    ['Raid time',raid.time && [raid.time.from,raid.time.to].map(h => String(h).padStart(2,'0') + ':00').join('–')],
    ['Weapon',groupName(items,raid.weaponIds)],['Exclude',groupName(items,raid.notWearingIds)],
    ['Extract',raid.exitLabel],['Exit status',raid.exitStatuses?.join(' / ')],
  ]) if (text) lines.push(label + ' · ' + text);
  for (const [label,groups] of [['Equipment',raid.wearingGroups],['Weapon mods',raid.weaponModGroups]]) {
    for (const group of groups || []) if (group.length) lines.push(label + ' · ' + groupName(items,group));
  }
  return lines.length ? '<ul class="qm-facts qm-raid-facts">' + [...new Set(lines)].map(line => '<li>' + ctx.esc(line) + '</li>').join('') + '</ul>' : '';
}

function objectiveBody(ctx,model,quest,objective,point,floor,requiredOnPath,showQuestLink) {
  const done = objectiveDone(ctx.state,quest.id,objective,quest.kind);
  const optional = requiredOnPath ? 'Required on selected path' : objective.optional ? 'Optional' : '';
  const count = objectiveCounter(ctx,quest,objective);
  const group = model.groups.find(g => g.quest.id === quest.id);
  const keyed = group?.byObjective.get(objective.id)?.requiresKey;
  const meta = [quest.trader,floor,optional,objective.route,keyed && 'Keyed access',done && 'Completed'].filter(Boolean).map(ctx.esc);
  if (count) meta.push(count);
  if (keyed && objectiveDoorLocks(model.items,quest,objective,model.map).some(door => door.needsPower === true)) meta.push('Requires power');
  const access = objectiveKeys(ctx,model.items,quest,objective,model.map);
  const broader = access ? '' : questKeys(ctx,model.items,quest,model.map,group?.byObjective.values() || []);
  return `<article class="qm-marker-objective"><strong>${ctx.esc(quest.name)}</strong>
    <p>${ctx.esc(objective.description || 'Objective')}</p>${meta.length ? '<small>' + meta.join(' · ') + '</small>' : ''}
    ${objectiveGuide(ctx,model.map,quest,objective,point)}${access}${broader}${objectiveConditions(ctx,model,quest,objective)}
    ${showQuestLink ? `<button type="button" class="qm-quest-link qm-reader-quest" data-qm-open="${ctx.esc(quest.id)}">Open quest ${ctx.icon('arrow-right',12)}</button>` : ''}</article>`;
}

export function markerDetails(ctx,model,node,floorLabel,view) {
  const data = node.dataset;
  if ('qmRefPin' in data) {
    const rows = (data.qmExtractMembers || data.qmRefPin).split(' ').map(i => model.extracts[Number(i)]).filter(Boolean);
    const selected = rows.find(row => row.id === view.extractId);
    if (selected) rows.splice(0,0,...rows.splice(rows.indexOf(selected),1));
    return rows.map(row => {
      const intel = extractIntel(model.map,row);
      const meta = [operatorNames[row.faction] || 'Operator unreported',floorLabel(model.map,row)].join(' · ');
      return `<article class="qm-marker-extract"><div class="qm-marker-kind">${ctx.icon('arrow-up-right',14)} Extract</div>
        <strong class="qm-marker-heading">${ctx.esc(extractName(row))}</strong><small class="qm-marker-meta">${ctx.esc(meta)}</small>
        <div class="qm-extract-traits">${intel.labels.map(label => '<span>' + ctx.esc(label) + '</span>').join('')}</div>
        ${extractFacts(ctx,model.items,model.map,row,intel)}</article>`;
    }).join('');
  }
  const stacked = Boolean(data.qmStack);
  const indices = (data.qmStack || data.qmMembers || data.qmPin || data.qmArea || data.qmOtherFloor).split(' ').map(Number);
  const title = stacked ? 'Nearby objective locations' : 'qmOtherFloor' in data ? 'On another floor' : 'qmArea' in data ? 'Search area' : indices.length > 1 ? 'Shared location' : 'Objective';
  const unique = new Set(), linkedQuests = new Set();
  const bodies = [], choices = [];
  for (const idx of indices) {
    const point = model.map.locations[idx];
    const quest = model.quests.get(point?.questId);
    const entry = model.groups.find(g => g.quest === quest)?.byObjective.get(point?.objectiveId);
    if (!entry) continue;
    const floor = floorLabel(model.map,point);
    if (indices.length > 1) {
      const flags = [floor,entry.requiresKey && 'Keyed access',objectiveDone(ctx.state,quest.id,entry.objective,quest.kind) && 'Completed'].filter(Boolean).join(' · ');
      choices.push(`<li><button type="button" data-qm-choose="${idx}"${idx === view.point ? ' aria-current="true"' : ''}>
        <strong>${ctx.esc(quest.name)}</strong><span>${ctx.esc(entry.objective.description)}</span><small>${ctx.esc(flags)}</small></button></li>`);
    }
    if (unique.has(entry) || (stacked && idx !== view.point)) continue;
    unique.add(entry);
    bodies.push(objectiveBody(ctx,model,quest,entry.objective,point,floor,entry.requiredOnPath,!linkedQuests.has(quest.id)));
    linkedQuests.add(quest.id);
  }
  const chooser = choices.length ? `<div class="qm-stack-picker"><h4>Choose a location</h4><ul>${choices.join('')}</ul></div>` : '';
  return `<div class="qm-marker-kind">${ctx.icon('qmOtherFloor' in data ? 'layers' : 'map-pin',14)} ${title}${indices.length > 1 ? ' · ' + (stacked ? indices.length : unique.size) + (stacked ? ' locations' : ' objectives') : ''}</div>${bodies.join('')}${chooser}`;

}

export function bindMarkerDetails(surface,describe) {
  const stage = surface.querySelector('.qm-stage');
  const panel = stage?.querySelector('.qm-marker-preview');
  if (!panel) return;
  const body = panel.querySelector('.qm-marker-copy');
  const doc = stage.ownerDocument;
  // One document listener also covers Escape and click-away outside the atlas.
  // The listener looks up the live panel when an event occurs, so remounting
  // the journal never leaves handlers pointing at detached map elements.
  if (!keyboardDocuments.has(doc)) {
    keyboardDocuments.add(doc);
    doc.addEventListener('keydown',event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const reader = doc.querySelector('.qm-marker-preview:not([hidden])');
      if (reader && !doc.querySelector('dialog[open]')) {
        event.preventDefault();
        reader.dispatchEvent(new doc.defaultView.CustomEvent('qm-dismiss',{detail:{restoreFocus:true}}));
      }
    });
    function clickAway(event) {
      const reader = doc.querySelector('.qm-marker-preview:not([hidden])');
      if (reader && !reader.contains(event.target) && !event.target.closest?.(markerSelector)) {
        reader.dispatchEvent(new doc.defaultView.CustomEvent('qm-dismiss'));
      }
    }
    doc.addEventListener('pointerdown',clickAway,true);
    doc.addEventListener('click',clickAway,true);
  }
  let active, pinned = false, dismissed, lastPointer, dismissPoint, stackId, leaveTimer;
  const cancelLeave = () => stage.ownerDocument.defaultView.clearTimeout(leaveTimer);
  function leave() {
    cancelLeave();
    leaveTimer = stage.ownerDocument.defaultView.setTimeout(() => {
      if (!pinned && !panel.contains(doc.activeElement)) hide();
    },200);
  }
  function hide() {
    cancelLeave();
    active?.removeAttribute('aria-describedby');
    active = null;
    pinned = false;
    delete panel.dataset.pinned;
    panel.hidden = true;
  }
  function position() {
    if (!active) return;
    const frame = stage.getBoundingClientRect(), pin = active.getBoundingClientRect();
    const card = panel.getBoundingClientRect(), margin = 6;
    const x = (pin.left + pin.right) / 2 - frame.left - card.width / 2;
    const above = pin.top - frame.top - card.height - margin;
    const below = pin.bottom - frame.top + margin;
    const y = above >= margin ? above : below + card.height <= frame.height ? below
      : (pin.top - frame.top > frame.height / 2 ? margin : frame.height - margin - card.height);
    panel.style.left = Math.max(margin,Math.min(x,frame.width-card.width-margin)) + 'px';
    panel.style.top = Math.max(margin,y) + 'px';
  }
  function show(node, pin = false) {
    if (!node || (pinned && !pin)) return;
    cancelLeave();
    if (node !== active) {
      hide();
      body.innerHTML = describe(node);
      if (!body.hasChildNodes()) return;
      active = node;
      stackId = node.dataset.qmStack;
      active.setAttribute('aria-describedby',body.id);
      panel.hidden = false;
      body.scrollTop = 0;
    }
    if (pin) { pinned = true; panel.dataset.pinned = 'true'; }
    position();
  }
  function hoverAt(event) {
    if (event.pointerType === 'touch' || pinned) return;
    lastPointer = {x:event.clientX,y:event.clientY};
    if (dismissPoint && Math.abs(event.clientX-dismissPoint.x) + Math.abs(event.clientY-dismissPoint.y) < 2) return;
    dismissPoint = null;
    const node = event.target.closest(markerSelector);
    if (node && node !== dismissed) show(node);
  }
  stage.addEventListener('pointerover',hoverAt);
  stage.addEventListener('pointermove',event => {
    if (dismissPoint) hoverAt(event);
    else if (event.pointerType !== 'touch') lastPointer = {x:event.clientX,y:event.clientY};
  });
  stage.addEventListener('pointerout',event => {
    if (dismissed?.contains(event.target) && !dismissed.contains(event.relatedTarget)) dismissed = null;
    if (!pinned && active?.contains(event.target) && !active.contains(event.relatedTarget)) {
      if (!body.querySelector('.qm-guide-link')) hide();
      else if (!panel.contains(event.relatedTarget)) leave();
    }
  });
  panel.addEventListener('pointerenter',cancelLeave);
  panel.addEventListener('pointerleave',event => { if (!pinned && !active?.contains(event.relatedTarget)) leave(); });
  stage.addEventListener('focusin',event => {
    if (panel.contains(event.target)) cancelLeave();
    const node = event.target.closest(markerSelector);
    if (node && node !== dismissed && node !== active) {
      hide();
      show(node);
    }
  });
  stage.addEventListener('focusout',event => {
    if (dismissed === event.target && !panel.contains(event.relatedTarget)) dismissed = null;
    if (!pinned && active && !active.contains(event.relatedTarget) && !panel.contains(event.relatedTarget)) hide();
  });
  function dismiss(restoreFocus = false) {
    const marker = active, returnFocus = restoreFocus && panel.contains(doc.activeElement);
    hide();
    dismissed = marker;
    dismissPoint = lastPointer;
    if (marker && returnFocus) marker.focus({preventScroll:true});
  }
  panel.addEventListener('qm-dismiss',event => dismiss(event.detail?.restoreFocus));
  panel.querySelector('.qm-preview-close').addEventListener('click',() => dismiss(true));
  stage.addEventListener('keydown',event => {
    const node = event.target.closest(markerSelector);
    if (node && event.key === 'ArrowDown') {
      event.preventDefault();
      show(node,true);
      body.focus({preventScroll:true});
    }
  });
  stage.addEventListener('qm-camera',() => {
    if (!active) return;
    if (active.hidden) { hide(); return; }
    if (stackId !== active.dataset.qmStack) {
      const focused = panel.contains(doc.activeElement);
      body.innerHTML = describe(active);
      stackId = active.dataset.qmStack;
      if (focused) body.focus({preventScroll:true});
    }
    position();
  });
  return {pin:node => show(node,true), marker:() => active, dismiss};
}
