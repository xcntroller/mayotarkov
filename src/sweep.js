import { storyStepAvailability } from './story-steps.js';
import { objectiveMapNames } from './objective-maps.js';
import { objectiveProgress, remainingItemCount } from './objective-progress.js';
import { esc } from './ui.js';
import { planUnlock, unlockLink } from './unlock-goals.js';
import { goalTags } from './quest-labels.js';
import { objectiveKeyEvidence } from './quest-access.js';
import { loadMaps, sweepMapIndex } from './maps.js';
import { providerMode } from './modes.js';
import { currentQuest } from './event-catalog.js';

const sideActions = new Set(['visit', 'shoot', 'extract', 'mark', 'plantItem', 'plantQuestItem', 'findQuestItem', 'findItem', 'useItem']);
const storyActions = new Set(['visit', 'extract', 'kill', 'find', 'plant', 'use']);
const unique = values => [...new Set(values)];
const nonempty = values => (values || []).filter(Boolean);
const fieldViews = new Map();
const collate = (a, b) => a.localeCompare(b, 'en');

function mapChoices(quest, objective, level, ordinaryMaps, atlas) {
  const indexKey = (quest.providerId || quest.id) + '/' + (objective.providerId || objective.id);
  const specific = objectiveMapNames(quest,objective,[...(atlas?.get(indexKey) || [])]);
  const assigned = specific.length ? specific : objective.raid?.anyMap ? ordinaryMaps : [];
  const maps = nonempty(assigned).filter(name => !/tutorial|infected|various maps|any location/i.test(name));
  // The solo PMC planner uses the character's Ground Zero matchmaking bracket.
  return unique(maps.filter(name => name === 'Ground Zero 21+' ? level >= 21 : name !== 'Ground Zero' || !(level >= 21)));
}

const failedRaidExits = new Set(['ExpBonusKilled','ExpBonusLeft','ExpBonusMissingInAction']);
function survivalRequired(q) {
  return q.raidFailureRules?.length > 0 && q.raidFailureRules.every(rule => rule.type === 'extract'
    && !rule.raid?.unverified && rule.raid?.exitStatusIds?.length
    && rule.raid.exitStatusIds.every(status => failedRaidExits.has(status)));
}

function objectiveCheck(q, o) {
  if (q.hasRaidFailureConditions === null) return 'Quest failure conditions are unpublished';
  // A death/disconnect failure still permits a successful extraction on the
  // objective’s map. Other failure rules retain the conservative conflict checks.
  if (q.hasRaidFailureConditions && !survivalRequired(q)) return 'Check the quest’s raid failure conditions before combining it';
  if (q.kind === 'story') {
    if (o.completionPolicy === 'tutorial') return 'Tutorial instance';
    if (!storyActions.has(o.raidAction)) return 'No verified in-raid action';
    if (!o.raid && /\b(?:without|at night|during the night|while wearing|transit|in a single raid)\b/i.test(o.description)) return 'Verify the chapter’s raid conditions in-game';
  } else {
    if (!o.type || !o.raid) return 'Structured raid conditions are unavailable';
    if (o.type === 'plantQuestItem') {
      const pickups = q.objectives.filter(other => other.type === 'findQuestItem' && other.questItemId && other.questItemId === o.questItemId);
      if (!pickups.length) return 'Confirm the matching quest item was retrieved';
    }
  }
  const raid = o.raid || {};
  if (raid.unverified) return 'Verify the objective’s conditions in-game';
  if (raid.exitStatuses?.length && raid.exitStatuses.every(s => s === 'Transition')) return 'This objective requires a transit between raids';
  const wearing = nonempty(raid.wearingGroups).filter(group => group.length);
  if (wearing.length && (wearing.length !== 1 || wearing[0].length !== 1)) return 'Verify the required outfit combination';
  const mods = nonempty(raid.weaponModGroups).filter(group => group.length);
  if (mods.length > 1 || (mods.length && !raid.weaponIds?.length)) return 'Verify the required equipment combination';
  if (raid.time && ![raid.time.from, raid.time.to].every(h => Number.isFinite(h) && h >= 0 && h <= 24)) return 'Verify the raid time window';
  return '';
}

function candidate(q, o, status, tracked, maps, checked) {
  const r = o.raid || {};
  const mods = (r.weaponModGroups || []).flat().filter(Boolean).sort();
  const matching = o.type === 'plantQuestItem' ? q.objectives.filter(other => other.type === 'findQuestItem' && other.questItemId === o.questItemId) : [];
  const pickups = matching.some(other => checked.has(other.id)) ? [] : matching.map(other => other.id);
  return { q, o, status, tracked, maps, pickups, time: r.time, weapon: nonempty(r.weaponIds), outfit: nonempty(r.wearingGroups).flat(),
    mods: mods.length ? [mods.join('|')] : [], forbidden: new Set(r.notWearingIds || []),
    exit: r.exitName ? [r.exitName] : [], outcome: nonempty(r.exitStatuses) };
}

function collect(ctx, includeAvailable) {
  const candidates = [], held = [], unmapped = new Set(), activeFailures = [];
  const tracked = new Set(ctx.state.trackedQuests || []);
  const availability = ctx.availability;
  const ordinaryMaps = ['Customs', 'Factory', 'Night Factory', 'Ground Zero', 'Ground Zero 21+', 'Interchange', 'Lighthouse', 'Reserve', 'Shoreline', 'Streets of Tarkov', 'Woods'];
  const atlas = sweepMapIndex(ctx.mode || ctx.data.source?.mode || 'regular',ctx.data.source?.season?.id);
  for (const q of ctx.data.quests) {
    if (!currentQuest(q, ctx.data)) continue;
    const status = availability.get(q.id)?.status;
    if (status !== 'active' && !(includeAvailable && status === 'available')) continue;
    if (status === 'active' && (q.hasRaidFailureConditions || q.hasRaidFailureConditions === null)) activeFailures.push(q);
    const checked = new Set(ctx.state.completedObjectives?.[q.id] || []);
    const steps = q.kind === 'story' ? storyStepAvailability(q,ctx.state,availability.get(q.id)) : null;
    const required = (q.objectives || []).filter(o => o.type !== 'section' && !checked.has(o.id)
      && (!steps || steps.get(o.id)?.available) && (!o.optional || steps?.get(o.id)?.requiredOnPath));
    for (const o of required) {
      if (!o.id || (q.kind !== 'story' && o.type && !sideActions.has(o.type))) continue;
      const maps = mapChoices(q, o, ctx.state.level, ordinaryMaps, atlas);
      if (!maps.length) {
        if (sideActions.has(o.type) || storyActions.has(o.raidAction)) unmapped.add(o.id);
        continue;
      }
      const reason = objectiveCheck(q, o);
      if (reason) { held.push({ q, o, maps, reason }); continue; }
      const verifiedMaps = maps.filter(map => {
        if (!o.raid?.time || !['Factory','Night Factory','The Lab','The Lab (Dark)','The Labyrinth','Terminal','Icebreaker'].includes(map)) return true;
        held.push({q,o,maps:[map],reason:'Check the instance clock against this objective’s time window'});
        return false;
      });
      if (verifiedMaps.length) candidates.push({...candidate(q, o, status, tracked.has(q.id), verifiedMaps, checked),
        requiredOnPath:Boolean(steps?.get(o.id)?.requiredOnPath)});
    }
  }
  return { candidates, held, unmapped: unmapped.size, activeFailures };
}

// A raid hour lies in a half-open interval. A lower end than start crosses midnight.
function allowedAt(window, hour) {
  if (!window || window.from === window.to) return true;
  return window.from < window.to ? hour >= window.from && hour < window.to : hour >= window.from || hour < window.to;
}

// A guard compares game events on a single map. An absent qualifier cannot prove
// that two events are disjoint, so ambiguous matches are withheld for review.
const supportedFailureActions = new Set(['shoot','plant','use','extract','visit']);

function failureAction(objective) {
  const type = objective.raidAction || objective.type;
  if (['shoot', 'kill'].includes(type)) return 'shoot';
  if (['plant', 'plantItem', 'plantQuestItem', 'mark'].includes(type)) return 'plant';
  if (['use', 'useItem'].includes(type)) return 'use';
  return type;
}

function disjoint(left, right) {
  return left?.length && right?.length && !left.some(value => right.includes(value));
}

function guardedEvent(objective, rule, map) {
  if (rule.maps?.length && !rule.maps.includes(map)) return '';
  const action = failureAction(rule);
  if (!supportedFailureActions.has(action)) return 'Unverified raid failure action';
  if (action !== failureAction(objective)) return '';
  const candidate = objective.raid || {}, fail = rule.raid || {};
  if (candidate.time && fail.time && ![0,candidate.time.from,fail.time.from].some(hour => allowedAt(candidate.time,hour) && allowedAt(fail.time,hour))) return '';
  if (disjoint(candidate.weaponIds,fail.weaponIds)) return '';
  const zones = facts => (facts.zones || []).filter(z => !z.map || z.map === map).map(z => z.id).filter(Boolean);
  if (disjoint(zones(candidate), zones(fail))) return '';

  if (action === 'shoot') {
    const targets = facts => {
      const ids = [...(facts.targetIds || [])];
      if (ids.includes('AnyPmc')) ids.push('Usec','Bear','USEC','BEAR');
      return ids;
    };
    const wanted = targets(candidate), protectedTargets = targets(fail);
    if (!wanted.includes('Any') && !protectedTargets.includes('Any') && disjoint(wanted, protectedTargets)) return '';
    const names = nonempty(fail.targets);
    const label = fail.shotType === 'kill' ? 'Eliminating' : 'Hitting';
    return names.length ? `${label} ${names.join(' / ')}` : 'A shooting objective with an unverified target';
  }
  if (action === 'extract') {
    if (candidate.exitName && fail.exitName && candidate.exitName !== fail.exitName) return '';
    // An ordinary extraction is successful. Death, disconnect and MIA are separate EFT results.
    const outcomes = candidate.exitStatusIds?.length ? candidate.exitStatusIds : ['ExpBonusSurvived','ExpBonusRunner','marathon Name'];
    if (disjoint(outcomes, fail.exitStatusIds)) return '';
    return ['An extraction',fail.exitLabel,...(fail.exitStatuses || [])].filter(Boolean).join(' · ');
  }
  if (action === 'use' || action === 'plant') {
    const items = row => (row.itemNeeds || []).flatMap(need => need.itemIds || []);
    if (disjoint(items(objective),items(rule))) return '';
    return action === 'use' ? 'Using an item covered by the failure rule' : 'Placing an item in a protected quest area';
  }
  return action === 'visit' ? 'Entering a location covered by the failure rule' : 'An overlapping quest action';
}

function activeConflict(row, map, activeFailures) {
  for (const q of activeFailures) {
    if (!q.raidFailureRules?.length) return { protectedQuest:q, trigger:'Unpublished raid failure conditions', map };
    for (const rule of q.raidFailureRules) {
      const trigger = guardedEvent(row.o, rule, map);
      if (trigger) return { protectedQuest:q, trigger, map };
    }
  }
  return null;
}

function jointlyAllowedByQuests(rows) {
  const byQuest = new Map(rows.map(row => [row.q.id, row.q]));
  for (const quest of byQuest.values()) {
    for (const exclusion of quest.gates?.excludes || []) {
      if (exclusion.id !== quest.id && byQuest.has(exclusion.id)) return [quest.id, exclusion.id];
    }
  }
  return null;
}

function prefer(a, b) {
  return b.goalCount - a.goalCount || b.rows.length - a.rows.length || b.active - a.active || b.tracked - a.tracked;
}

function bestForMap(map, rows) {
  let best = { map, rows: [], active: 0, tracked: 0, goalCount:0 };
  const hasGoal = rows.some(row => row.goal);
  function cannotImprove(eligible) {
    const possibleGoals = hasGoal ? eligible.reduce((n,row) => n + Number(row.goal),0) : 0;
    return possibleGoals < best.goalCount || (possibleGoals === best.goalCount && eligible.length < best.rows.length);
  }
  const axes = ['weapon', 'outfit', 'mods', 'exit', 'outcome'];
  function score(eligible, choices) {
    if (cannotImprove(eligible)) return;
    const available = new Set(eligible.map(row => row.q.id + ':' + row.o.id));
    eligible = eligible.filter(row => !row.pickups.length || row.pickups.some(id => available.has(row.q.id + ':' + id)));
    const conflict = jointlyAllowedByQuests(eligible);
    if (conflict) {
      for (const id of conflict) score(eligible.filter(row => row.q.id !== id), choices);
      return;
    }
    const uniqueRows = new Map();
    for (const row of eligible) {
      if (!uniqueRows.has(row.o.id)) uniqueRows.set(row.o.id, row);
    }
    const distinct = [...uniqueRows.values()];
    const proposal = { map, rows: distinct, choices, goalCount:distinct.filter(r => r.goal).length, active: distinct.filter(r => r.status === 'active').length, tracked: distinct.filter(r => r.tracked).length };
    if (prefer(proposal, best) < 0) best = proposal;
  }
  function choose(eligible, axis, choices) {
    if (!eligible.length || cannotImprove(eligible)) return;
    if (axis === axes.length) return score(eligible, choices);
    const key = axes[axis];
    const values = unique(eligible.flatMap(row => row[key]));
    if (key === 'outcome') values.sort((a,b) => Number(b === 'Survived') - Number(a === 'Survived'));
    if (!values.length) return choose(eligible, axis + 1, choices);
    const seen = new Set();
    for (const value of ['', ...values]) {
      const items = key === 'mods' ? value.split('|') : [value];
      const subset = eligible.filter(row => (!row[key].length || row[key].includes(value)) &&
        (!['weapon','outfit','mods'].includes(key) || !items.some(id => row.forbidden.has(id))));
      // Equivalent subsets have identical remaining constraints, irrespective of this choice.
      const signature = subset.map(row => row.index).join(',');
      if (seen.has(signature)) continue;
      seen.add(signature);
      choose(subset, axis + 1, {...choices, [key]: value});
    }
  }
  const ordered = [...rows].sort((a,b) => Number(b.goal) - Number(a.goal) || Number(b.status === 'active') - Number(a.status === 'active') || Number(b.tracked) - Number(a.tracked) || collate(a.q.name,b.q.name) || collate(a.o.id,b.o.id));
  const hours = unique([0, ...ordered.map(row => row.time?.from).filter(Number.isFinite)]).sort((a,b) => a-b);
  for (const hour of hours) choose(ordered.filter(row => allowedAt(row.time, hour)), 0, {});
  return best;
}

export function planSweep(ctx, includeAvailable = true) {
  const { candidates, held, unmapped, activeFailures } = collect(ctx, includeAvailable);
  const goal = planUnlock(ctx,ctx.state.unlockGoal);
  const byMap = new Map();
  candidates.forEach((row, index) => {
    const targets = goal?.sweepTargets.get(row.q.id);
    row.goal = targets === null || Boolean(targets?.has(row.o.id));
    row.index = index;
    for (const map of row.maps) {
      if (!byMap.has(map)) byMap.set(map, []);
      byMap.get(map).push(row);
    }
  });
  const plans = [...byMap].map(([map, rows]) => {
    const safe = rows.filter(row => {
      const conflict = activeConflict(row, map, activeFailures);
      if (!conflict) return true;
      held.push({...row, maps:[map], conflict, reason:`${conflict.trigger} on ${map} may fail ${conflict.protectedQuest.name}`});
      return false;
    });
    const achievable = safe.filter(row => {
      if (!row.pickups.length || safe.some(other => other.q.id === row.q.id && row.pickups.includes(other.o.id))) return true;
      held.push({...row, maps:[map], reason:'Retrieve the matching quest item on its published map first'});
      return false;
    });
    const best = bestForMap(map, achievable);
    const included = new Set(best.rows.map(row => row.o.id));
    best.omitted = achievable.filter(row => !included.has(row.o.id));
    return best;
  }).filter(plan => plan.rows.length).sort((a,b) => prefer(a,b) || collate(a.map,b.map));
  return { plans, held, unmapped, activeFailures, goal };
}

function clock(hour) {
  const minutes = Math.round(hour * 60) % 1440;
  return String(Math.floor(minutes / 60)).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0');
}

export function sweepTime(rows) {
  const windows = rows.map(r => r.time).filter(w => w && w.from !== w.to);
  if (!windows.length) return 'Any raid time';
  const bounds = unique([0, 24, ...windows.flatMap(w => [w.from, w.to])]).sort((a,b) => a-b);
  const spans = [];
  for (let i=0; i < bounds.length-1; i++) {
    const start = bounds[i], end = bounds[i+1];
    if (!windows.every(w => allowedAt(w, start))) continue;
    if (spans.at(-1)?.[1] === start) spans.at(-1)[1] = end;
    else spans.push([start,end]);
  }
  if (spans.length > 1 && spans[0][0] === 0 && spans.at(-1)[1] === 24) spans.at(-1)[1] = spans.shift()[1];
  return spans.map(([start,end]) => clock(start) + '–' + clock(end)).join(' or ');
}

function quantity(n, singular, plural = singular + 's') { return `${n} ${n === 1 ? singular : plural}`; }
function questButton(q) {
  return `<button type="button" class="sw-link" data-sweep-quest="${esc(q.id)}">${esc(q.name)}</button>`;
}

const prepViews = new WeakMap();
const findRoles = new Set(['find','quest-find']);
const packRoles = new Set(['bring','plant','marker','use','quest-use','quest-plant','place','stash']);
const number = new Intl.NumberFormat('en-US');

function supplyRules(need, requiredOnPath) {
  const notes = [];
  if (need.foundInRaid) notes.push('Found in raid required');
  if (need.minDurability > 0) notes.push('At least ' + need.minDurability + '% durability');
  if (Number.isFinite(need.maxDurability) && need.maxDurability < 100) notes.push('At most ' + need.maxDurability + '% durability');
  if (need.dogTagLevel > 0) notes.push('Dogtag level ' + need.dogTagLevel + '+');
  if (need.condition) notes.push(requiredOnPath ? 'Required on the selected story path' : need.condition);
  return notes;
}

// Only pickups explicitly linked to this task share a batch with a placement.
function pickupKey(row, need) {
  if (need.batchId) return need.batchId;
  return row.o.questItemId ? row.q.id + '/' + row.o.questItemId : '';
}

function addSupply(target, row, need, state, shared) {
  const remaining = remainingItemCount(state,row.q,row.o,need);
  if (remaining === 0 && need.count > 0) return;
  const ids = unique(nonempty(need.itemIds)).sort();
  if (!ids.length && !need.questItemName) return;
  const rules = supplyRules(need,row.requiredOnPath);
  const reusable = need.consumed === false;
  const unit = reusable ? 'reusable' : ['use','quest-use'].includes(need.role) && need.consumed !== true ? 'uses' : 'units';
  const key = JSON.stringify([ids,need.questItemName || '',unit,rules]);
  if (!target.has(key)) target.set(key,{ids,name:need.questItemName,label:need.groupLabel,unit,rules,count:0,quests:new Set(),unlisted:false});
  const group = target.get(key);
  group.quests.add(row.q.name);
  if (shared) group.shared = true;
  if (need.batchId) {
    group.batches ||= new Set();
    if (group.batches.has(need.batchId)) return;
    group.batches.add(need.batchId);
  }
  if (!(need.count > 0)) { group.unlisted = true; return; }
  group.count = reusable ? Math.max(group.count,remaining) : group.count + remaining;
}

function addKey(target, ids, quest, note = '', sourceUrl = '') {
  ids = unique(nonempty(ids)).sort();
  if (!ids.length) return;
  const signature = ids.join('|');
  if (!target.has(signature)) target.set(signature,{ids,quests:new Set(),notes:new Set(),sourceUrl});
  const group = target.get(signature);
  group.quests.add(quest.name);
  if (note) group.notes.add(note);
}

const coversKeyGroup = (required, group) => required.ids.every(id => group.ids.includes(id));

export function sweepSupplies(plan, state = {}, items = new Map()) {
  const pack = new Map(), collect = new Map(), required = new Map(), optional = new Map(), references = new Map();
  const quests = new Map(plan.rows.map(r => [r.q.id,r.q]));
  const onMap = new Map();
  for (const r of plan.rows) {
    for (const need of r.o.itemNeeds || []) {
      const key = pickupKey(r,need);
      if (key && findRoles.has(need.role)) onMap.set(key, false);
    }
  }
  for (const r of plan.rows) {
    const {groups,options,correction} = objectiveKeyEvidence(items,r.q,r.o,plan.map);
    for (const group of groups) {
      // Structured item uses retain their quantity and conditions in the packing list.
      if (group.role === 'use') continue;
      const note = group.condition || (r.o.optional && !r.requiredOnPath ? 'Optional objective · ' + r.o.description : '');
      addKey(note ? optional : required,group.itemIds,r.q,note,correction?.source);
    }
    for (const access of options) addKey(optional,access.itemIds,r.q,access.note,access.sourceUrl);
    for (const need of r.o.itemNeeds || []) {
      const key = pickupKey(r,need);
      if (!packRoles.has(need.role)) continue;
      if (key && onMap.has(key)) { onMap.set(key,true); continue; }
      addSupply(pack,r,need,state);
    }
  }
  for (const r of plan.rows) {
    for (const need of r.o.itemNeeds || []) {
      if (findRoles.has(need.role)) addSupply(collect,r,need,state,onMap.get(pickupKey(r,need)));
    }
  }
  for (const quest of quests.values()) {
    // A flat task-level list loses the association with optional and already completed objectives.
    const attributed = new Set();
    const done = state.completedObjectives?.[quest.id] || [];
    const row = plan.rows.find(r => r.q === quest);
    const story = quest.kind === 'story' ? storyStepAvailability(quest,state,row?.status ? {status:row.status} : undefined) : null;
    for (const objective of quest.objectives || []) {
      const {groups,options,correction} = objectiveKeyEvidence(items,quest,objective,plan.map);
      if (correction?.remove) attributed.add(correction.remove);
      for (const group of [...groups,...options]) {
        group.itemIds.forEach(id => attributed.add(id));
        if (objective.optional && !story?.get(objective.id)?.requiredOnPath && !done.includes(objective.id) && objective.maps?.includes(plan.map)
          && (!story || story.get(objective.id)?.available)) {
          addKey(optional,group.itemIds,quest,group.note || group.condition || 'Optional objective · ' + objective.description,group.sourceUrl || correction?.source);
        }
      }
    }
    for (const group of quest.neededKeys || []) if (group.map === plan.map) {
      for (const id of group.itemIds || []) if (!attributed.has(id)) addKey(references,[id],quest);
    }
  }
  const keys = [...required.values()];
  const access = keys.filter(k => !keys.some(other => other !== k && coversKeyGroup(other,k)));
  for (const key of keys) {
    const covering = access.find(row => coversKeyGroup(row,key));
    for (const quest of key.quests) covering?.quests.add(quest);
  }
  const extras = [...optional.values()].filter(g => !access.some(k => coversKeyGroup(k,g)));
  const context = [...references.values()].filter(g => ![...access,...extras].some(k => coversKeyGroup(k,g)));
  return {pack:[...pack.values()],collect:[...collect.values()],keys:access,optional:extras,references:context};
}

function itemLink(items, id, fallback) {
  const item = items.get(id);
  return item ? `<button class="sw-item-link" type="button" data-sweep-item="${esc(id)}">${esc(item.name)}</button>` : esc(fallback || 'Unlisted item');
}

function names(items, group) {
  if (!group.ids.length) return esc(group.name);
  const links = group.ids.map(id => itemLink(items,id,group.name));
  if (links.length < 4) return links.join(' <span class="sw-or">or</span> ');
  return `<details class="sw-choices"><summary>${esc(group.label || 'Any of ' + number.format(links.length) + ' eligible items')}</summary><div>${links.join(' · ')}</div></details>`;
}

function prepRow(content, notes, packLabel = '') {
  const check = packLabel ? `<input type="checkbox" class="sw-pack-check" aria-label="Packed ${esc(packLabel)}">` : '';
  return `<li${check ? ' class="sw-pack-line"' : ''}>${check}<div class="sw-prep-row">${content}</div>${notes.length ? `<small>${notes.join(' · ')}</small>` : ''}</li>`;
}

function groupLabel(items, group) {
  return group.label || group.name || (group.ids.length > 3 ? 'one of the eligible items' : group.ids.map(id => items.get(id)?.name || 'item').join(' or '));
}

function supplyRow(items, group, pack = false) {
  const known = group.count ? number.format(group.count) + (group.unlisted ? '+' : '') : '';
  const count = known ? (group.unit === 'uses' ? known + (group.count === 1 ? ' use of ' : ' uses of ') : known + ' × ') : '';
  const notes = [...group.rules];
  if (group.shared) notes.push('Collect before using it in this raid');
  if (group.unit === 'reusable') notes.push('Reusable');
  if (group.unlisted) notes.push('Quantity partly or wholly unlisted');
  if (group.quests.size) notes.push([...group.quests].join(' · '));
  return prepRow(`<b>${esc(count)}</b>${names(items,group)}`,notes.map(esc),pack ? count + groupLabel(items,group) : '');
}

function keyRow(items, group, pack = false) {
  const notes = [...group.notes, ...group.quests].map(esc);
  if (group.sourceUrl?.startsWith('https://')) notes.push(`<a href="${esc(group.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source</a>`);
  return prepRow(names(items,group),notes,pack ? groupLabel(items,group) : '');
}

function prepGroup(label, rows, kind) {
  return rows.length ? `<section class="sw-prep-group" data-sweep-group="${kind}"><h4>${label}</h4><ul>${rows.join('')}</ul></section>` : '';
}

export function sweepAccess(plan, map) {
  if (!map || map.name !== plan.map) return {};
  const name = plan.choices?.exit;
  const candidates = name && (map.extracts || []).filter(e => e.nameKey === name && !['scav','scavs'].includes(String(e.faction).toLowerCase()));
  const exit = candidates?.length === 1 ? candidates[0] : null;
  return {entry:map.accessKeys || [],entryNames:map.accessKeyNames || {},entryNote:map.accessNote,level:map.accessKeysMinPlayerLevel,entrySource:map.accessSourceUrl,exit};
}

function accessSupplies(plan, items, map, mode) {
  const {entry,entryNames,entryNote,entrySource,level,exit} = sweepAccess(plan,map);
  const notes = [];
  if (entry?.length || entryNote) {
    const text = entry?.length ? entry.map(id => itemLink(items,id,entryNames[id])).join(' · ') : 'Map entry';
    const info = [esc(entryNote || (entry.length > 1 ? 'Listed map entry items. Check which route applies.' : 'Map entry item'))];
    if (level > 0) info.push('Entry item rule from PMC level ' + Number(level));
    if (entrySource?.startsWith('https://')) info.push(`<a href="${esc(entrySource)}" target="_blank" rel="noopener noreferrer">Source</a>`);
    notes.push(prepRow(text,info));
  }
  if (exit?.transfer) {
    const {itemId,count} = exit.transfer;
    const fare = itemId === '5449016a4bdc2d6f028b456f';
    const qualifier = fare ? 'Published base fare. Your Scav karma can change the price.' : 'Extraction payment';
    const conditions = exit.conditions?.length ? exit.conditions : [qualifier];
    const source = `<a href="https://json.tarkov.dev/${providerMode(mode)}/maps" target="_blank" rel="noopener noreferrer">Game data</a>`;
    notes.push(prepRow(`<b>${number.format(count)} × </b>${itemLink(items,itemId)}`,[esc(exit.name),...conditions.map(esc),source]));
  } else if (plan.rows.some(r => r.q.id === '657315e270bb0b8dba00cc48' && r.o.id === '65733e571b7e7ed95fcd2f0c')) {
    notes.push(prepRow(itemLink(items,'5449016a4bdc2d6f028b456f','Roubles'),['Police Cordon V-Ex · Check the current vehicle fare in raid.']));
  }
  if (exit?.keyIds?.length) notes.push(prepRow(exit.keyIds.map(id => itemLink(items,id)).join(' · '),[esc(exit.name) + ' · Extraction access',...(!exit.transfer && exit.conditions || []).map(esc)]));
  else if (!exit?.transfer && exit?.conditions?.length) notes.push(prepRow(esc(exit.name),exit.conditions.map(esc)));
  return prepGroup('Entry and extraction',notes,'access');
}

function preparation(plan, items, state) {
  const gear = sweepSupplies(plan,state,items);
  const choices = plan.choices || {};
  const equipped = unique(nonempty([choices.weapon, choices.outfit, ...(choices.mods || '').split('|')]));
  const excluded = unique(plan.rows.flatMap(row => [...row.forbidden]));
  const time = sweepTime(plan.rows);
  const exit = plan.rows.find(row => row.exit.length);
  const facts = [['Raid time',time === 'Any raid time' && plan.map === 'Night Factory' ? 'Night instance' : time]];
  if (exit) facts.push(['Extraction',exit.o.raid.exitLabel || exit.o.description]);
  if (choices.outcome) facts.push(['Exit status',choices.outcome]);
  const groups = [
    prepGroup('Bring into raid',gear.pack.map(g => supplyRow(items,g,true)),'pack'),
    prepGroup('Collect in raid',gear.collect.map(g => supplyRow(items,g)),'collect'),
    prepGroup('Access keys',gear.keys.map(g => keyRow(items,g,true)),'keys'),
    prepGroup('Optional access',gear.optional.map(g => keyRow(items,g)),'optional'),
    prepGroup('Quest-level key references',gear.references.map(g => keyRow(items,g)),'references'),
    prepGroup('Equip for these objectives',equipped.map(id => prepRow(itemLink(items,id),[],items.get(id)?.name || 'equipment')),'equip'),
  ].join('');
  return `<dl class="sw-facts">${facts.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    <div class="sw-prep"><h4>Raid preparation</h4>${groups ? `<div class="sw-prep-grid">${groups}</div>` : ''}
    <div data-sweep-access>${accessSupplies(plan,items)}</div>
    ${!groups ? '<p class="sw-no-prep">No objective supplies or access keys are listed for this sweep.</p>' : ''}
    ${excluded.length ? `<details class="sw-exclusions"><summary>${quantity(excluded.length,'excluded equipment item')}</summary><p>${excluded.map(id => itemLink(items,id)).join(' · ')}</p></details>` : ''}</div>`;
}

function questAttribution(quest) {
  if (quest.kind === 'event') return ['Event task',quest.eventName].filter(Boolean).join(' · ');
  if (quest.kind === 'story') return 'Story chapter · TarkovTracker';
  return quest.supplement === 'lightkeeper' ? 'Lightkeeper access · TarkovTracker' : 'Side task · tarkov.dev';
}

function journal(plan,state) {
  const groups = new Map();
  for (const row of plan.rows) {
    if (!groups.has(row.q.id)) groups.set(row.q.id, []);
    groups.get(row.q.id).push(row);
  }
  const phase = o => o.type === 'extract' || o.raidAction === 'extract' ? 2 : o.type === 'plantQuestItem' ? 1 : 0;
  const sorted = [...groups.values()].sort((a,b) => Number(a[0].status === 'active') - Number(b[0].status === 'active') || collate(a[0].q.name,b[0].q.name));
  return `<section class="sw-list"><h3>Raid objectives</h3>${sorted.map(rows => {
    const {q,status} = rows[0];
    const label = status === 'active' ? 'Active' : q.kind === 'story' ? 'Start this chapter before the raid' : `Accept from ${q.trader || 'the trader'} before the raid`;
    const survival = survivalRequired(q) ? ' · Survive and extract to preserve progress' : '';
    return `<article class="sw-quest"><header><h4>${questButton(q)}${goalTags(q)}</h4><span class="sw-state${status === 'active' ? ' sw-active' : ''}">${esc(label + survival)}</span></header>
      <ul>${rows.sort((a,b) => phase(a.o) - phase(b.o)).map(({o,pickups,goal}) => {
        const raid = o.raid || {};
        const details = nonempty(raid.conditions);
        const zones = unique((raid.zones || []).filter(z => z.map === plan.map).map(z => z.name).filter(Boolean));
        if (zones.length) details.push(zones.join(' / '));
        if (raid.bodyParts?.length) details.push('Hit zone · ' + raid.bodyParts.join(' / '));
        if (raid.distance) details.push(`Game distance ${raid.distance.compareMethod} ${raid.distance.value} m`);
        if (raid.targets?.some(t => t !== 'Any target')) details.push('Target · ' + raid.targets.join(' / '));
        if (pickups.length) details.unshift('After collecting the matching quest item in this raid');
        const progress = objectiveProgress(state,q,o);
        if (progress?.current) details.unshift(`${number.format(progress.remaining)} remaining · ${number.format(progress.current)}/${number.format(progress.target)}`);
        else if (o.count > 1) details.unshift(`Objective target ×${o.count}`);
        return `<li><span>${esc(o.description)}</span>${goal ? '<small class="sw-goal-marker">Pinned goal</small>' : ''}${details.length ? `<small>${esc(unique(details).join(' · '))}</small>` : ''}</li>`;
      }).join('')}</ul><p class="sw-attribution">${esc(questAttribution(q))}</p></article>`;
  }).join('')}</section>`;
}

const tourId = '68cbd33676fe74b1e80bfd91';
const tourAccess = {
  'Streets of Tarkov': '68c6a8ea578cb34230742497', Reserve: '68c6a97215db207712d81624',
  Lighthouse: '68c6a969f7d6765264b9c44f', 'The Lab': '68c6b0a3cb1c5c519963e7af',
};

function accessNote(ctx, map) {
  const id = tourAccess[map];
  if (!id || ctx.state.completedQuests?.includes(tourId) || ctx.state.completedObjectives?.[tourId]?.includes(id)) return '';
  const chapter = ctx.data.quests.find(q => q.kind === 'story' && q.id === tourId);
  const step = chapter?.objectives.find(o => o.id === id);
  if (!step) return '';
  return `<p class="sw-access">Map access is unconfirmed in this journal. Check ${questButton(chapter)} · ${esc(step.description)} before deploying.</p>`;
}

function failureNotice(model, map) {
  if (!model.activeFailures.length) return '';
  const entries = model.held.filter(r => r.conflict);
  entries.sort((a,b) => Number(b.conflict.map === map) - Number(a.conflict.map === map));
  const examples = new Map();
  for (const entry of entries) if (!examples.has(entry.conflict.protectedQuest.id)) examples.set(entry.conflict.protectedQuest.id, entry);
  return `<section class="sw-caution"><strong>Protect active quests</strong><ul>${model.activeFailures.map(q => {
    const example = examples.get(q.id);
    if (!example) return `<li>${questButton(q)} has a raid failure condition. Check it before deploying.</li>`;
    const {trigger,map: location} = example.conflict;
    return `<li>${esc(trigger)} on ${esc(location)} may fail ${questButton(q)}. The sweep excludes the matching objective from ${questButton(example.q)}.</li>`;
  }).join('')}</ul></section>`;
}

function otherConditions(model, plan) {
  const review = model.held.filter(row => !plan || row.maps.includes(plan.map));
  for (const row of plan?.omitted || []) review.push({...row, reason:row.pickups.length ? 'The matching quest pickup must be checked or included in this raid' : 'Needs a different time, loadout, exit or quest choice'});
  if (!review.length && !model.unmapped) return '';
  return `<details class="sw-review"><summary>Other raid conditions</summary>
    ${model.unmapped ? `<p>${quantity(model.unmapped,'eligible objective')} without a verified playable map for this character. These objectives are outside the ranking.</p>` : ''}
    ${review.length ? `<ul>${review.map(({q,o,reason}) => `<li>${questButton(q)}<span>${esc(o.description)}</span><small>${esc(reason)}</small></li>`).join('')}</ul>` : ''}</details>`;
}

function viewFor(ctx) {
  const key = ctx.data.source?.season?.id || ctx.mode || ctx.data.source?.mode || 'regular';
  if (!fieldViews.has(key)) fieldViews.set(key, { includeAvailable: true, map: '' });
  return fieldViews.get(key);
}

export function renderSweep(ctx) {
  if (ctx.readOnly) return '<section class="sw-page"><h2>Optimal Next Sweep</h2><p class="sw-empty">Seasonal raids are unavailable for this character. Its recorded progress is available in the <a class="sw-link" href="#quests">quest log</a>.</p></section>';
  const view = viewFor(ctx);
  const model = planSweep(ctx, view.includeAvailable);
  const goalKey = model.goal ? unlockLink(model.goal.goal) : '';
  if (view.goalKey !== goalKey) { view.goalKey = goalKey; view.map = ''; }
  const plan = model.plans.find(p => p.map === view.map) || model.plans[0];
  const items = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const alternativeMaps = model.plans.filter(p => p !== plan);
  if (plan) prepViews.set(ctx,{plan,items});
  return `<section class="sw-page" aria-labelledby="sw-title"><header class="sw-heading"><div><h2 id="sw-title">Optimal Next Sweep</h2>
    <p>Required objectives you can advance in one PMC raid.</p></div>
    <label class="sw-scope"><input type="checkbox" data-sweep-available${view.includeAvailable ? ' checked' : ''}>Include quests to accept</label></header>
    ${model.goal ? `<p class="sw-goal">Pinned goal · <a href="${esc(goalKey)}">${esc(model.goal.title)}</a> · ${model.plans[0]?.goalCount ? 'Eligible goal steps take priority.' : 'No eligible goal steps in this sweep.'}</p>` : ''}
    ${plan ? `<div class="sw-layout"><div><section class="sw-plan" aria-labelledby="sw-map"><span class="sw-caption">${plan === model.plans[0] ? 'Recommended map' : 'Alternative map'}</span>
      <div class="sw-plan-head"><h3 id="sw-map">${esc(plan.map)}</h3><button type="button" class="btn" data-sweep-map="${esc(plan.map)}">${ctx.icon('map',16)}Open map</button>${ctx.saveRaidPlan ? `<button type="button" class="btn" data-save-raid-plan>${ctx.state.raidPlan ? 'Replace raid plan' : 'Save raid plan'}</button>` : ''}</div>
      ${ctx.state.raidPlan ? '<a href="#dashboard" class="sw-link">View saved raid plan</a>' : ''}<p>${quantity(plan.rows.length,'objective')} across ${quantity(new Set(plan.rows.map(r => r.q.id)).size,'quest')}. ${plan.active} active · ${plan.rows.length-plan.active} to accept.${plan.goalCount ? ' ' + quantity(plan.goalCount,'goal objective') + '.' : ''}</p>
      ${accessNote(ctx,plan.map)}${preparation(plan,items,ctx.state)}</section>
      ${failureNotice(model, plan.map)}
      ${journal(plan,ctx.state)}</div><aside class="sw-aside"><h3>Other maps</h3>${alternativeMaps.length ? `<ul>${alternativeMaps.map(p => `<li><button type="button" data-sweep-alternative="${esc(p.map)}"><span>${esc(p.map)}</span><small>${quantity(p.rows.length,'objective')}${p.goalCount ? ' · ' + p.goalCount + ' for goal' : ''}</small></button></li>`).join('')}</ul>` : '<p>No other map has a verified objective for this selection.</p>'}
      <details class="sw-method"><summary>How the sweep is ranked</summary><p>${model.goal ? 'Compatible objectives for your pinned goal rank first. ' : ''}Each unfinished required objective counts once. Equal counts favor active objectives, then tracked quests. The planner uses published objective locations, a shared time window, one weapon configuration, one prescribed outfit, and a compatible extraction. Unknown gear combinations and unresolved story steps stay outside the count.</p><p>Confirm map access and inventory before entry. Targets, loot and extracts depend on raid conditions. Counts measure opportunities for progress, including objectives that can take multiple raids.</p></details></aside></div>` :
      `<div class="sw-empty"><h3>No verified raid objectives</h3><p>${view.includeAvailable ? 'Record your active quests and completed steps, or review the quest requirements.' : 'Include quests to accept or record an active quest with a published raid location.'}</p><a class="sw-link" href="#quests">Open quest log</a></div>${failureNotice(model)}`}
    ${otherConditions(model, plan)}</section>`;
}

export function bindSweep(ctx, container) {
  const view = viewFor(ctx);
  const prepared = prepViews.get(ctx), page = container.querySelector('.sw-page');
  prepViews.delete(ctx);
  if (prepared && page) {
    const {plan} = prepared;
    const signature = JSON.stringify([plan.map,plan.rows.map(r => [r.q.id,r.o.id]).sort(),plan.choices]);
    if (view.packPlan !== signature) { view.packPlan = signature; view.packed = new Set(); }
    for (const check of page.querySelectorAll('.sw-pack-check')) {
      const key = check.closest('[data-sweep-group]').dataset.sweepGroup + '/' + check.closest('li').textContent;
      check.checked = view.packed.has(key);
      check.addEventListener('change',() => {
        if (check.checked) view.packed.add(key);
        else view.packed.delete(key);
      });
    }
  }
  page?.addEventListener('click', event => {
    const button = event.target.closest('[data-sweep-item]');
    if (button) ctx.openItem(button.dataset.sweepItem);
  });
  const access = page?.querySelector('[data-sweep-access]');
  if (page) {
    const mode = ctx.mode || ctx.data.source?.mode || 'regular', season = ctx.data.source?.season?.id;
    const needsAtlas = !sweepMapIndex(mode,season);
    loadMaps(mode,season).then(atlas => {
      if (!container.contains(page)) return;
      // Reconsider rankings when an older cache has objective IDs but lacks
      // map assignments. This also runs when the initial ranking was empty.
      if (needsAtlas && ctx.rerender) { ctx.rerender(); return; }
      if (!access || !prepared) return;
      const map = atlas.maps.find(m => m.name === prepared.plan.map);
      access.innerHTML = accessSupplies(prepared.plan,prepared.items,map,atlas.mode || 'regular');
    }).catch(() => { /* Keep the native objective assignments and supplies when the atlas is unavailable. */ });
  }
  container.querySelector('[data-sweep-available]')?.addEventListener('change', event => {
    view.includeAvailable = event.currentTarget.checked;
    view.map = '';
    ctx.rerender();
    container.querySelector('[data-sweep-available]')?.focus();
  });
  for (const button of container.querySelectorAll('[data-sweep-alternative]')) button.addEventListener('click', () => {
    view.map = button.dataset.sweepAlternative;
    ctx.rerender();
    container.querySelector('[data-sweep-map]')?.focus();
  });
  container.querySelector('[data-save-raid-plan]')?.addEventListener('click',() => {
    if (prepared && !ctx.readOnly) ctx.saveRaidPlan?.(prepared.plan);
  });
  container.querySelector('[data-sweep-map]')?.addEventListener('click', () => {
    const {plan} = prepared;
    let scope = 'playable';
    if (plan.active === plan.rows.length) scope = 'active';
    if (plan.active === 0) scope = 'available';
    ctx.openMap(plan.map,scope);
  });
  for (const button of container.querySelectorAll('[data-sweep-quest]')) button.addEventListener('click', () => ctx.openQuest(button.dataset.sweepQuest));
}
