import { objectiveCounter } from './objective-counter.js';
import { objectiveDone } from './objective-progress.js';
import { extractIntel } from './map-intel.js';
import { extractFacts, extractName, objectiveKeys, operatorNames, questKeys } from './map-reference.js';

const keyboardDocuments = new WeakSet();
const markerSelector = '[data-qm-pin],[data-qm-other-floor],[data-qm-area],[data-qm-ref-pin],[data-qm-door]';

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

function objectiveBody(ctx,model,quest,objective,floor,requiredOnPath,links = false) {
  const done = objectiveDone(ctx.state,quest.id,objective,quest.kind);
  const optional = requiredOnPath ? 'Required on selected path' : objective.optional ? 'Optional' : '';
  const count = objectiveCounter(ctx,quest,objective);
  const group = model.groups.find(g => g.quest.id === quest.id);
  const keyed = group?.byObjective.get(objective.id)?.requiresKey;
  const meta = [quest.trader,floor,optional,objective.route,keyed && 'Keyed access',done && 'Completed'].filter(Boolean).map(ctx.esc);
  if (count) meta.push(count);
  const access = objectiveKeys(ctx,model.items,quest,objective,model.map);
  const broader = access ? '' : questKeys(ctx,model.items,quest,model.map,group?.byObjective.values() || []);
  return `<article class="qm-marker-objective"><strong>${ctx.esc(quest.name)}</strong>
    <p>${ctx.esc(objective.description || 'Objective')}</p>${meta.length ? '<small>' + meta.join(' · ') + '</small>' : ''}
    ${access}${broader}${objectiveConditions(ctx,model,quest,objective)}
    ${links ? `<button type="button" class="qm-quest-link" data-qm-open="${ctx.esc(quest.id)}">Open quest ${ctx.icon('arrow-right',12)}</button>` : ''}</article>`;
}

export function doorDetails(ctx,model,group,floorLabel,links = false) {
  const {door,members} = group;
  const key = model.items.get(door.keyId);
  const title = key?.name || 'Key name unlisted';
  return `<div class="qm-marker-kind qm-door-kind">${ctx.icon('lock-keyhole',14)} Locked door</div>
    <strong class="qm-marker-heading">${ctx.esc(title)}</strong>
    <small class="qm-marker-meta">${ctx.esc(floorLabel(model.map,door))}${door.needsPower === true ? ' · Requires power' : ''}</small>
    ${members.map(({quest,objective,requiredOnPath}) => objectiveBody(ctx,model,quest,objective,'',requiredOnPath,links)).join('')}`;
}

export function markerDetails(ctx,model,node,floorLabel,view) {
  const data = node.dataset;
  if (data.qmDoor) {
    const group = model.doors.get(data.qmDoor);
    return group ? doorDetails(ctx,model,group,floorLabel) : '';
  }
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
  const indices = (data.qmMembers || data.qmPin || data.qmArea || data.qmOtherFloor).split(' ').map(Number);
  const title = 'qmOtherFloor' in data ? 'On another floor' : 'qmArea' in data ? 'Search area' : indices.length > 1 ? 'Shared location' : 'Objective';
  const unique = new Set();
  const bodies = [];
  for (const idx of indices) {
    const point = model.map.locations[idx];
    const quest = model.quests.get(point?.questId);
    const entry = model.groups.find(g => g.quest === quest)?.byObjective.get(point?.objectiveId);
    if (!entry || unique.has(entry)) continue;
    unique.add(entry);
    bodies.push(objectiveBody(ctx,model,quest,entry.objective,floorLabel(model.map,point),entry.requiredOnPath));
  }
  return `<div class="qm-marker-kind">${ctx.icon('qmOtherFloor' in data ? 'layers' : 'map-pin',14)} ${title}${bodies.length > 1 ? ' · ' + bodies.length + ' objectives' : ''}</div>${bodies.join('')}`;
}

export function bindMarkerDetails(surface,describe) {
  const stage = surface.querySelector('.qm-stage');
  const panel = stage?.querySelector('.qm-marker-preview');
  if (!panel) return;
  const body = panel.querySelector('.qm-marker-copy');
  const doc = stage.ownerDocument;
  // A mouse-only hover may leave keyboard focus outside the atlas. Delegate
  // Escape once per document so replacing the page leaves no stale handlers.
  if (!keyboardDocuments.has(doc)) {
    keyboardDocuments.add(doc);
    doc.addEventListener('keydown',event => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        doc.querySelector('.qm-marker-preview:not([hidden]) .qm-preview-close')?.click();
      }
    });
  }
  let active, timer, dismissed, lastPointer, dismissPoint;
  function hide() {
    clearTimeout(timer);
    active?.removeAttribute('aria-describedby');
    active = null;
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
  function show(node) {
    clearTimeout(timer);
    if (node !== active) {
      hide();
      body.innerHTML = describe(node);
      if (!body.hasChildNodes()) return;
      active = node;
      active.setAttribute('aria-describedby',body.id);
      panel.hidden = false;
      body.scrollTop = 0;
      position();
    }
  }
  function leave() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!panel.contains(doc.activeElement) && !panel.matches(':hover')) {
        const focused = stage.contains(doc.activeElement) && doc.activeElement.closest(markerSelector);
        if (focused) show(focused); else hide();
      }
    },240);
  }
  function hoverAt(event) {
    if (event.pointerType === 'touch') return;
    lastPointer = {x:event.clientX,y:event.clientY};
    // Hiding the card can uncover a different pin under a stationary mouse.
    // Wait for genuine pointer movement before opening another hover preview.
    if (dismissPoint && Math.abs(event.clientX-dismissPoint.x) + Math.abs(event.clientY-dismissPoint.y) < 2) return;
    dismissPoint = null;
    if (panel.contains(event.target)) { clearTimeout(timer); return; }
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
    if (event.pointerType === 'touch' || !active) return;
    if (!active.contains(event.relatedTarget) && !panel.contains(event.relatedTarget)) leave();
  });
  stage.addEventListener('focusin',event => {
    if (panel.contains(event.target)) { clearTimeout(timer); return; }
    const node = event.target.closest(markerSelector);
    if (node && node !== dismissed) show(node); else hide();
  });
  stage.addEventListener('focusout',event => {
    if (dismissed === event.target && !panel.contains(event.relatedTarget)) dismissed = null;
    if (active && !active.contains(event.relatedTarget) && !panel.contains(event.relatedTarget)) hide();
  });
  stage.addEventListener('pointerdown',event => {
    if (!panel.contains(event.target) && !event.target.closest(markerSelector)) hide();
  });
  function dismiss() {
    const marker = active, returnFocus = panel.contains(doc.activeElement);
    hide();
    dismissed = marker;
    dismissPoint = lastPointer;
    if (marker && returnFocus) marker.focus({preventScroll:true});
  }
  panel.querySelector('.qm-preview-close').addEventListener('click',dismiss);
  stage.addEventListener('keydown',event => {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    } else if (event.key === 'ArrowDown' && event.target === active) {
      event.preventDefault();
      body.focus({preventScroll:true});
    }
  });
  stage.addEventListener('qm-camera',position);
}
