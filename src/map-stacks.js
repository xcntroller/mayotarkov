// Merge hit targets in screen space. The representative stays on one actual
// survey point; apart from the existing floor-hint leader, no pin is displaced.
export function arrangeObjectiveStacks(canvas,width,height) {
  if (!width || !height) return [];
  const nodes = [...canvas.querySelectorAll('button.qm-pin')];
  const browser = canvas.ownerDocument.defaultView;
  const rem = parseFloat(browser.getComputedStyle(canvas.ownerDocument.documentElement).fontSize) || 16;
  const gap = (browser.matchMedia('(pointer:coarse)').matches ? 2.15 : 1.85) * rem;
  const active = canvas.ownerDocument.activeElement;
  const priority = pin => pin.classList.contains('is-selected') ? 0 : pin === active ? 1 : pin.hasAttribute('aria-describedby') ? 2 : pin.hasAttribute('data-qm-other-floor') ? 4 : 3;
  const positions = nodes.map(pin => {
    const {qmMembers,qmPin,qmOtherFloor} = pin.dataset;
    const ids = (qmMembers ?? qmPin ?? qmOtherFloor).split(' ');
    const x = parseFloat(pin.style.left) * width / 100;
    const y = parseFloat(pin.style.top) * height / 100;
    const dx = (parseFloat(pin.style.getPropertyValue('--qm-other-x')) || 0) * rem;
    const dy = (parseFloat(pin.style.getPropertyValue('--qm-other-y')) || 0) * rem;
    return {pin,ids,x:x+dx,y:y+dy};
  }).sort((a,b) => priority(a.pin) - priority(b.pin));
  const groups = nearbyGroups(positions,gap);
  for (const group of groups) {
    const ids = group.members.flatMap(member => member.ids);
    const count = ids.length;
    const keyed = group.members.some(m => m.pin.classList.contains('qm-keyed-pin'));
    const current = group.members.filter(({pin}) => !pin.hasAttribute('data-qm-other-floor')).reduce((n,p) => n+p.ids.length,0);
    for (const {pin} of group.members) {
      if (!pin.dataset.qmOriginalLabel) pin.dataset.qmOriginalLabel = pin.getAttribute('aria-label');
      const merged = pin === group.pin && group.members.length > 1;
      pin.hidden = pin !== group.pin;
      pin.classList.toggle('is-map-stack',merged);
      if (merged) {
        pin.dataset.qmStack = ids.join(' ');
        pin.dataset.qmStackCount = String(count);
        pin.classList.toggle('has-other-floors',current < count);
        pin.classList.toggle('has-stack-key',keyed);
        pin.setAttribute('aria-label',count + ' nearby objective locations · ' + current + ' on this floor' + (current < count ? ' · ' + (count-current) + ' on other floors' : '') + (keyed ? ' · Includes keyed access' : ''));
      } else {
        delete pin.dataset.qmStack;
        delete pin.dataset.qmStackCount;
        pin.classList.remove('has-other-floors','has-stack-key');
        pin.setAttribute('aria-label',pin.dataset.qmOriginalLabel);
      }
    }
  }
  return groups;
}

function nearbyGroups(positions,gap) {
  const groups = [];
  for (const point of positions) {
    // A chain of neighbouring pins must never swallow the entire street.
    let nearest, distance = Infinity;
    for (const group of groups) {
      const dx = Math.abs(group.x-point.x), dy = Math.abs(group.y-point.y);
      if (dx >= gap || dy >= gap || dx*dx+dy*dy >= distance) continue;
      distance = dx*dx+dy*dy;
      nearest = group;
    }
    if (nearest) nearest.members.push(point);
    else groups.push({...point,members:[point]});
  }
  return groups;
}

export function arrangeSpawnGroups(canvas,width,height) {
  const pins = [...canvas.querySelectorAll('.qm-spawn-pin')];
  const positions = pins.map(pin => ({pin,x:parseFloat(pin.style.left)*width/100,y:parseFloat(pin.style.top)*height/100}));
  const groups = nearbyGroups(positions,32);
  for (const group of groups) {
    for (const {pin} of group.members) {
      pin.hidden = pin !== group.pin;
      if (!pin.dataset.originalLabel) pin.dataset.originalLabel = pin.getAttribute('aria-label');
      if (pin === group.pin && group.members.length > 1) {
        pin.dataset.qmSpawnGroup = group.members.map(m => m.pin.dataset.qmSpawn).join(' ');
        pin.textContent = '×' + group.members.length;
        pin.setAttribute('aria-label','Choose from ' + group.members.length + ' PMC spawns in this area');
      } else {
        delete pin.dataset.qmSpawnGroup;
        pin.textContent = pin.dataset.qmNumber;
        pin.setAttribute('aria-label',pin.dataset.originalLabel);
      }
    }
  }
}
