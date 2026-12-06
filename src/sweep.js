import { renderSquadSweep, bindSquadSweep } from './squad-sweep.js';
import { ordinaryRaidClock, renderSweepClock } from './sweep-clock.js';
import { bindSweepChecklist } from './sweep-checklist.js';
import { storyStepAvailability } from './story-steps.js';
import { reviewedRaidRoute } from './reviewed-raid-routes.js';
import { objectiveMapNames } from './objective-maps.js';
import { objectiveProgress, remainingItemCount } from './objective-progress.js';
import { esc } from './ui.js';
import { planUnlock, unlockLink } from './unlock-goals.js';
import { goalTags } from './quest-labels.js';
import { lockedRooms } from './locked-room-loot.js';
import { objectiveKeyEvidence } from './quest-access.js';
import { loadMaps, sweepMapIndex } from './maps.js';
import { allowedAt, dependsOnLoadout, relevantRules, riskOptions, ruleLabel } from './sweep-conditions.js';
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
  if (q.hasRaidFailureConditions && !q.raidFailureRules?.length) return 'Quest failure conditions are unpublished';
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
  if (raid.time && ![raid.time.from, raid.time.to].every(h => Number.isFinite(h) && h >= 0 && h <= 24)) return 'Verify the raid time window';
  return '';
}

function candidate(q, o, status, tracked, maps, checked) {
  const r = o.raid || {};
  const bundles = groups => unique((groups || []).filter(group => group.length).map(group => unique(group).sort().join('|')));
  const matching = o.type === 'plantQuestItem' ? q.objectives.filter(other => other.type === 'findQuestItem' && other.questItemId === o.questItemId) : [];
  const pickups = matching.some(other => checked.has(other.id)) ? [] : matching.map(other => other.id);
  return { q, o, status, tracked, maps, pickups, time: r.time, weapon: nonempty(r.weaponIds), outfit: bundles(r.wearingGroups),
    mods: bundles(r.weaponModGroups), forbidden: new Set(r.notWearingIds || []),
    exit: r.exitName ? [r.exitName] : [], outcome: nonempty(r.exitStatuses) };
}

function missingDoorKeys(quest,objective,map,keyring) {
  const {groups} = objectiveKeyEvidence(keyring.items,quest,objective,map);
  const missing = [];
  for (const group of groups) {
    if (group.condition || group.optional) continue;
    const keys = new Set(group.itemIds);
    // A connected balcony grants access to the location. A task that explicitly
    // consumes or uses a particular key still needs that key.
    if (group.role !== 'use' && objective.type !== 'useItem') {
      for (const id of group.itemIds) for (const alternative of keyring.alternates.get(map + '/' + id) || []) keys.add(alternative);
    }
    if (![...keys].some(id => keyring.owned.has(id))) {
      missing.push([...keys].map(id => keyring.items.get(id)?.name || 'Unlisted key').join(' or '));
    }
  }
  return missing;
}

function recordedKeyring(ctx) {
  const alternates = new Map();
  for (const room of lockedRooms) if (room.access === 'either') {
    for (const id of room.keys) alternates.set(room.map+'/'+id,room.keys);
  }
  return {owned:new Set(ctx.state.ownedKeys || []),items:new Map((ctx.data.items || []).map(item=>[item.id,item])),alternates};
}

function collect(ctx, includeAvailable, keyring) {
  const keyBlocked = [];
  const candidates = [], held = [], linkedRuns = new Map(), unmapped = new Set(), activeFailures = [];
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
      const route = reviewedRaidRoute(q,o);
      if (route) { linkedRuns.set(q.id,{quest:q,status,route}); continue; }
      const reason = objectiveCheck(q, o);
      if (reason) { held.push({ q, o, maps, reason }); continue; }
      const verifiedMaps = maps.filter(map => {
        if (keyring) {
          const missing = missingDoorKeys(q,o,map,keyring);
          if (missing.length) { keyBlocked.push({q,o,map,missing}); return false; }
        }
        if (!o.raid?.time || ordinaryRaidClock(map)) return true;
        held.push({q,o,maps:[map],reason:'Check the instance clock against this objective’s time window'});
        return false;
      });
      if (verifiedMaps.length) candidates.push({...candidate(q, o, status, tracked.has(q.id), verifiedMaps, checked),
        requiredOnPath:Boolean(steps?.get(o.id)?.requiredOnPath)});
    }
  }
  return { candidates, held, keyBlocked, linkedRuns:[...linkedRuns.values()], unmapped: unmapped.size, activeFailures };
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

const axes = ['weapon','outfit','mods','exit','outcome'];
const objectiveKey = row => row.q.id + '/' + row.o.id;
const bundled = key => key === 'outfit' || key === 'mods';
function acceptsGear(row,key,value) {
  if (!row[key].length) return true;
  if (!bundled(key)) return row[key].includes(value);
  const items = value.split('|');
  return row[key].some(group => group.split('|').every(id => items.includes(id)));
}
function planHours(rows,guards,map) {
  const clocks = [...rows.map(row => row.time),...guards.flatMap(q => relevantRules(q,map).map(rule => rule.raid?.time))];
  return unique([0,...clocks.filter(Boolean).flatMap(w => [w.from,w.to])]).filter(h => h < 24).sort((a,b) => a-b);
}

function bestForMap(map,rows,activeGuards,waived = [],must = null) {
  let best = {map,rows:[],active:0,tracked:0,goalCount:0,risks:[],choices:{}};
  const hasGoal = rows.some(row => row.goal);
  const waiverIds = new Set(waived.map(q => q.id));
  const guards = activeGuards.filter(q => !waiverIds.has(q.id));
  const fixed = guards.filter(q => relevantRules(q,map).every(rule => !dependsOnLoadout(rule)));
  const variable = guards.filter(q => !fixed.includes(q));
  if (fixed.length) rows = rows.filter(row => riskOptions(row,map,fixed).some(option => !option.length));
  if (must && !rows.includes(must)) return best;
  const allGuards = unique([...guards,...rows.filter(row => row.q.hasRaidFailureConditions).map(row => row.q)]);
  const qualifiers = allGuards.flatMap(q => relevantRules(q,map)).map(rule => rule.raid || {});
  const filteredAxis = {
    weapon:qualifiers.some(r => r.weaponIds?.length || r.notWearingIds?.length),
    mods:qualifiers.some(r => r.weaponModGroups?.length || r.notWearingIds?.length),
    outfit:qualifiers.some(r => r.wearingGroups?.length || r.notWearingIds?.length),
    exit:qualifiers.some(r => r.exitName),outcome:qualifiers.some(r => r.exitStatusIds?.length),
  };
  const relevant = q => relevantRules(q,map).length > 0;
  function cannotImprove(eligible) {
    if (must && !eligible.includes(must)) return true;
    const possibleGoals = hasGoal ? eligible.reduce((n,row) => n + Number(row.goal),0) : 0;
    return possibleGoals < best.goalCount || (possibleGoals === best.goalCount && eligible.length < best.rows.length);
  }
  function score(eligible, choices) {
    if (cannotImprove(eligible)) return;
    const protect = unique([...guards,...eligible.filter(r => r.status === 'available' && relevant(r.q)).map(r => r.q)]);
    const dynamic = variable.length || protect.length > guards.length;
    for (const row of dynamic ? eligible : []) {
      const options = riskOptions(row,map,protect,choices);
      if (options.some(conflicts => !conflicts.length)) continue;
      // Preserve active tasks by default. An unaccepted offer and an objective
      // that would break that offer are competing choices on this map.
      score(eligible.filter(other => other !== row),choices);
      for (const option of options) {
        const ids = new Set(option.map(c => c.protectedQuest.id));
        if (option.some(c => guards.includes(c.protectedQuest)) || !ids.size) continue;
        score(eligible.filter(other => !ids.has(other.q.id)),choices);
      }
      return;
    }
    const available = new Set(eligible.map(objectiveKey));
    eligible = eligible.filter(row => !row.pickups.length || row.pickups.some(id => available.has(row.q.id + '/' + id)));
    if (cannotImprove(eligible)) return;
    const conflict = jointlyAllowedByQuests(eligible);
    if (conflict) {
      for (const id of conflict) score(eligible.filter(row => row.q.id !== id),choices);
      return;
    }
    const distinct = [...new Map(eligible.map(row => [objectiveKey(row),row])).values()];
    const used = Object.fromEntries(axes.filter(key => distinct.some(row => row[key].length)).map(key => [key,choices[key]]));
    const applied = protect.filter(q => guards.includes(q) || distinct.some(row => row.q === q));
    const proposal = {map,rows:distinct,choices:used,hour:choices.hour,guards:applied,
      goalCount:distinct.filter(r => r.goal).length,active:distinct.filter(r => r.status === 'active').length,tracked:distinct.filter(r => r.tracked).length};
    if (prefer(proposal,best) < 0) best = proposal;
  }
  function choose(eligible, axis, choices) {
    if (!eligible.length || cannotImprove(eligible)) return;
    if (axis === axes.length) return score(eligible,choices);
    const key = axes[axis], values = unique(eligible.flatMap(row => row[key]));
    if (key === 'outcome') values.sort((a,b) => Number(b === 'Survived') - Number(a === 'Survived'));
    if (!values.length) return choose(eligible,axis + 1,choices);
    const seen = new Set();
    for (const value of ['',...values]) {
      const ids = bundled(key) ? value.split('|') : [value];
      const subset = eligible.filter(row => acceptsGear(row,key,value) &&
        (!['weapon','outfit','mods'].includes(key) || !ids.some(id => row.forbidden.has(id))));
      const signature = subset.map(row => row.index).join(',') + (filteredAxis[key] ? '/' + value : '');
      if (seen.has(signature)) continue;
      seen.add(signature);
      choose(subset,axis + 1,{...choices,[key]:value});
    }
  }
  const ordered = [...rows].sort((a,b) => Number(b.goal) - Number(a.goal) || Number(b.status === 'active') - Number(a.status === 'active') || Number(b.tracked) - Number(a.tracked) || collate(a.q.name,b.q.name) || collate(a.o.id,b.o.id));
  for (const hour of planHours(ordered,allGuards,map)) {
    choose(ordered.filter(row => !waiverIds.has(row.q.id) && allowedAt(row.time,hour)),0,{hour});
  }
  const risks = new Map();
  for (const row of best.rows) {
    const alternatives = riskOptions(row,map,activeGuards,{...best.choices,hour:best.hour});
    const selected = alternatives.find(option => option.every(c => waiverIds.has(c.protectedQuest.id)));
    for (const conflict of selected || []) risks.set(conflict.rule.id || conflict.protectedQuest.id,conflict);
  }
  best.risks = [...risks.values()];
  return best;
}

function requiredWaivers(row,map,guards) {
  const waivers = new Map(), qualifiers = guards.flatMap(q => relevantRules(q,map).map(rule => rule.raid || {}));
  function inspect(choices,axis) {
    if (axis === axes.length) {
      for (const option of riskOptions(row,map,guards,choices)) {
        if (option.length) waivers.set(option.map(c => c.protectedQuest.id).sort().join('/'),option.map(c => c.protectedQuest));
      }
      return;
    }
    const key = axes[axis];
    const fields = {weapon:['weaponIds','notWearingIds'],outfit:['wearingGroups','notWearingIds'],mods:['weaponModGroups','notWearingIds'],exit:['exitName'],outcome:['exitStatusIds']};
    const matters = qualifiers.some(raid => fields[key].some(field => raid[field]?.length));
    if (!matters || !row[key].length) inspect(choices,axis + 1);
    else for (const value of row[key]) inspect({...choices,[key]:value},axis + 1);
  }
  for (const hour of planHours([row],guards,map)) {
    if (allowedAt(row.time,hour)) inspect({hour},0);
  }
  return waivers.values();
}

export function planSweep(ctx, includeAvailable = true, {visibleRoutesOnly = false, routeMap, useKeyring = false} = {}) {
  const { candidates, held, keyBlocked, linkedRuns, unmapped, activeFailures } = collect(ctx,includeAvailable,useKeyring ? recordedKeyring(ctx) : null);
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
  const alternatives = new Map();
  const maps = [...byMap].map(([map,rows]) => {
    const guards = activeFailures.filter(q => relevantRules(q,map).length);
    const achievable = rows.filter(row => {
      if (!row.pickups.length || rows.some(other => other.q.id === row.q.id && row.pickups.includes(other.o.id))) return true;
      held.push({...row,maps:[map],reason:'Retrieve the matching quest item on its published map first'});
      return false;
    });
    return {map,achievable,guards,best:bestForMap(map,achievable,guards)};
  }).sort((a,b) => prefer(a.best,b.best) || collate(a.map,b.map));
  const plans = maps.map(entry => entry.best).filter(plan => plan.rows.length);
  const selected = maps.some(entry => entry.map === routeMap) ? routeMap : plans[0]?.map;
  for (const {map,achievable,guards,best} of maps) {
    // The map switcher only needs primary ranks. Compute alternate loadouts
    // when their map is shown, and always surface maps with only at-risk routes.
    if (visibleRoutesOnly && best.rows.length && map !== selected) continue;
    const covered = new Set(best.rows.map(objectiveKey));
    const variants = [];
    for (const row of achievable) {
      if (covered.has(objectiveKey(row))) continue;
      const protectedPlan = bestForMap(map,achievable,guards,[],row);
      const routes = protectedPlan.rows.length ? [protectedPlan] : [];
      if (!routes.length) {
        for (const waiver of requiredWaivers(row,map,guards)) {
          const risky = bestForMap(map,achievable,guards,waiver,row);
          if (risky.rows.length) routes.push(risky);
        }
      }
      if (!routes.length) held.push({...row,maps:[map],reason:'No compatible plan for the known requirements'});
      for (const plan of routes) {
        plan.rows.forEach(r => covered.add(objectiveKey(r)));
        plan.routeId = [objectiveKey(row),...unique(plan.risks.map(c => c.protectedQuest.id)).sort()].join('/');
        if (variants.some(other => other.routeId === plan.routeId)) continue;
        plan.focus = row;
        variants.push(plan);
      }
    }
    if (variants.length) alternatives.set(map,variants);
    for (const plan of variants) for (const conflict of plan.risks) {
      for (const row of plan.rows) {
        if (best.rows.includes(row) || !riskOptions(row,map,[conflict.protectedQuest],{...plan.choices,hour:plan.hour}).every(option => option.length)) continue;
        held.push({...row,maps:[map],conflict,reason:`${conflict.trigger} on ${map} may fail ${conflict.protectedQuest.name}`});
      }
    }
  }
  return {plans,alternatives,held,keyBlocked,linkedRuns,unmapped,activeFailures,goal};
}

function clock(hour) {
  const minutes = Math.round(hour * 60) % 1440;
  return String(Math.floor(minutes / 60)).padStart(2,'0') + ':' + String(minutes % 60).padStart(2,'0');
}

export function sweepTimeSpans(rows,plan) {
  const windows = rows.map(r => r.time).filter(w => w && w.from !== w.to);
  const guarded = (plan?.guards || []).flatMap(q => relevantRules(q,plan.map)).map(rule => rule.raid?.time).filter(Boolean);
  if (!windows.length && !guarded.length) return [[0,24]];
  const bounds = unique([0,24,...[...windows,...guarded].flatMap(w => [w.from,w.to])]).sort((a,b) => a-b);
  const spans = [];
  for (let i=0; i < bounds.length-1; i++) {
    const start = bounds[i], end = bounds[i+1];
    if (!windows.every(w => allowedAt(w,start))) continue;
    if (guarded.length && !rows.every(row => riskOptions(row,plan.map,plan.guards,{...plan.choices,hour:start}).some(option => !option.length))) continue;
    if (spans.at(-1)?.[1] === start) spans.at(-1)[1] = end;
    else spans.push([start,end]);
  }
  return spans;
}

function formatSweepSpans(spans) {
  if (spans.length === 1 && spans[0][0] === 0 && spans[0][1] === 24) return 'Any raid time';
  const windows = spans.length > 1 && spans[0][0] === 0 && spans.at(-1)[1] === 24
    ? [...spans.slice(1,-1),[spans.at(-1)[0],spans[0][1]]] : spans;
  return windows.map(([start,end]) => clock(start) + '–' + clock(end)).join(' or ');
}

export function sweepTime(rows,plan) {
  return formatSweepSpans(sweepTimeSpans(rows,plan));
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
  return `<details class="sw-choices"><summary>${esc(group.label || 'Any of ' + number.format(links.length) + ' eligible items')}</summary><div>${links.map(label => '<span data-sweep-option>'+label+'</span>').join(' · ')}</div></details>`;
}

function prepRow(content, notes, packLabel = '', attribution = []) {
  const check = packLabel ? `<input type="checkbox" class="sw-pack-check" aria-label="Packed ${esc(packLabel)}">` : '';
  const details = [notes.length ? '<span data-sweep-checklist-note>'+notes.join(' · ')+'</span>' : '', ...attribution].filter(Boolean);
  return `<li${check ? ' class="sw-pack-line"' : ''}>${check}<div class="sw-prep-row">${content}</div>${details.length ? `<small>${details.join(' · ')}</small>` : ''}</li>`;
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
  return prepRow(`<b>${esc(count)}</b>${names(items,group)}`,notes.map(esc),pack ? count + groupLabel(items,group) : '', [...group.quests].map(esc));
}

function keyRow(items, group, pack = false) {
  const attribution = [...group.quests].map(esc);
  if (group.sourceUrl?.startsWith('https://')) attribution.push(`<a href="${esc(group.sourceUrl)}" target="_blank" rel="noopener noreferrer">Access guide</a>`);
  return prepRow(names(items,group),[...group.notes].map(esc),pack ? groupLabel(items,group) : '',attribution);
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

function accessSupplies(plan, items, map) {
  const {entry,entryNames,entryNote,entrySource,level,exit} = sweepAccess(plan,map);
  const notes = [];
  if (entry?.length || entryNote) {
    const text = entry?.length ? entry.map(id => itemLink(items,id,entryNames[id])).join(' · ') : 'Map entry';
    const info = [esc(entryNote || (entry.length > 1 ? 'Listed map entry items. Check which route applies.' : 'Map entry item'))];
    if (level > 0) info.push('Entry item rule from PMC level ' + Number(level));
    if (entrySource?.startsWith('https://')) info.push(`<a href="${esc(entrySource)}" target="_blank" rel="noopener noreferrer">Map entry guide</a>`);
    notes.push(prepRow(text,info));
  }
  if (exit?.transfer) {
    const {itemId,count} = exit.transfer;
    const fare = itemId === '5449016a4bdc2d6f028b456f';
    const qualifier = fare ? 'Published base fare. Your Scav karma can change the price.' : 'Extraction payment';
    const conditions = exit.conditions?.length ? exit.conditions : [qualifier];
    notes.push(prepRow(`<b>${number.format(count)} × </b>${itemLink(items,itemId)}`,[esc(exit.name),...conditions.map(esc)]));
  } else if (plan.rows.some(r => r.q.id === '657315e270bb0b8dba00cc48' && r.o.id === '65733e571b7e7ed95fcd2f0c')) {
    notes.push(prepRow(itemLink(items,'5449016a4bdc2d6f028b456f','Roubles'),['Police Cordon V-Ex · Check the current vehicle fare in raid.']));
  }
  if (exit?.keyIds?.length) notes.push(prepRow(exit.keyIds.map(id => itemLink(items,id)).join(' · '),[esc(exit.name) + ' · Extraction access',...(!exit.transfer && exit.conditions || []).map(esc)]));
  else if (!exit?.transfer && exit?.conditions?.length) notes.push(prepRow(esc(exit.name),exit.conditions.map(esc)));
  return prepGroup('Entry and extraction',notes,'access');
}

export function sweepLoadout(plan) {
  const output = [];
  for (const [axis,label] of [['weapon','Weapon'],['outfit','Wear'],['mods','Weapon attachment']]) {
    const rows = plan.rows.filter(row => row[axis].length);
    if (!rows.length) continue;
    const options = unique(rows.flatMap(row => row[axis]));
    // A compatible outfit may have been demonstrated by an objective that
    // dropped out later. Keep only the pieces used by the final objectives.
    if (bundled(axis) && plan.choices[axis]) {
      const sourced = new Set(options.flatMap(option => option.split('|')));
      const combined = plan.choices[axis].split('|').filter(id => sourced.has(id)).join('|');
      if (combined && !options.includes(combined)) options.push(combined);
    }
    const valid = options.filter(value => {
      const equipment = value.split('|');
      const choices = {...plan.choices,[axis]:value,hour:plan.hour};
      return plan.rows.every(row => acceptsGear(row,axis,value) && !equipment.some(id => row.forbidden.has(id))
        && riskOptions(row,plan.map,plan.guards || [],choices).some(option => !option.length));
    });
    if (!valid.length) continue;
    const kits = valid.map(value => value.split('|')).filter((kit,index,all) =>
      !all.some((other,i) => i !== index && other.length < kit.length && other.every(id => kit.includes(id))));
    output.push({axis,label,kits,rows});
  }
  return output;
}

function requiredLoadout(plan,items) {
  const output = [];
  for (const {label,kits,rows} of sweepLoadout(plan)) {
    const names = kits.map(group => group.map(id => itemLink(items,id)).join(' + '));
    const categories = unique(kits.flat().map(id => items.get(id)?.category || ''));
    const category = categories.length === 1 && categories[0] && kits.every(group => group.length === 1) ? categories[0].toLowerCase() : '';
    const itemChoices = names.length > 1 ? `<details class="sw-choices"><summary>${esc(category ? 'Choose from ' + names.length + ' ' + category : 'Choose one of ' + names.length + ' compatible options')}</summary><ul>${names.map(name => '<li>' + name + '</li>').join('')}</ul></details>` : names[0];
    const notes = rows.map(row => questButton(row.q) + ' · ' + esc(row.o.description));
    output.push(prepRow('<b>' + label + '</b> · ' + itemChoices,[],label + ' for ' + unique(rows.map(row => row.q.name)).join(', '),notes));
  }
  return output;
}
function preparation(plan, items, state, expanded) {
  const gear = sweepSupplies(plan,state,items);
  const choices = plan.choices || {};
  const exclusions = plan.rows.filter(row => row.forbidden.size);
  const spans = sweepTimeSpans(plan.rows,plan);
  const time = formatSweepSpans(spans);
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
    prepGroup('Objective equipment',requiredLoadout(plan,items),'equip'),
  ].join('');
  return `<dl class="sw-facts">${facts.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${renderSweepClock(plan.map,spans)}
    <details class="sw-prep sw-prep-disclosure"${expanded ? ' open' : ''}><summary id="sw-prep-summary">Raid preparation</summary>${groups ? `<div class="sw-prep-grid">${groups}</div>` : ''}
    <div data-sweep-access>${accessSupplies(plan,items)}</div>
    ${!groups ? '<p class="sw-no-prep">No objective supplies or access keys are listed for this sweep.</p>' : ''}
    ${exclusions.length ? `<details class="sw-exclusions"><summary>Equipment exclusions</summary><ul>${exclusions.map(row => '<li>' + questButton(row.q) + ' · ' + esc(row.o.description) + '<br>' + [...row.forbidden].map(id => itemLink(items,id)).join(' · ') + '</li>').join('')}</ul></details>` : ''}</details>`;
}

function questAttribution(quest) {
  if (quest.kind === 'event') return ['Event task',quest.eventName].filter(Boolean).join(' · ');
  if (quest.kind === 'story') return 'Story chapter · TarkovTracker';
  return quest.supplement === 'lightkeeper' ? 'Lightkeeper access · TarkovTracker' : 'Side task · tarkov.dev';
}

const objectiveKind = objective => ({
  visit:'Visit', shoot:'In-raid action', kill:'In-raid action', extract:'Extract',
  mark:'Mark', findQuestItem:'Collect', findItem:'Collect', find:'Collect',
  plantQuestItem:'Stash', plantItem:'Stash', plant:'Stash', useItem:'Use item', use:'Use item'
})[objective.raidAction || objective.type] || 'In raid';

function raidPick(row,checked,review = false) {
  return `<label class="sw-raid-pick"><input type="checkbox" data-sweep-pick="${esc(objectiveKey(row))}"${review ? ' data-sweep-verify' : ''} ${checked ? 'checked' : ''}>
    <span><small class="sw-objective-kind">${objectiveKind(row.o)}</small><span>${esc(row.o.description)}</span></span></label>`;
}

function raidSelectionControls(heading = '') {
  return `<div class="sw-raid-selection">${heading}<span data-sweep-picked-count role="status"></span>
    <button type="button" class="sw-link" data-sweep-clear>Clear selection</button>
    <button type="button" class="btn primary" data-sweep-map-selection>Show selection on quest map</button></div>`;
}

function journal(plan,state,picks) {
  const groups = new Map();
  for (const row of plan.rows) {
    if (!groups.has(row.q.id)) groups.set(row.q.id, []);
    groups.get(row.q.id).push(row);
  }
  const phase = o => o.type === 'extract' || o.raidAction === 'extract' ? 2 : o.type === 'plantQuestItem' ? 1 : 0;
  const sorted = [...groups.values()].sort((a,b) => Number(b[0].status === 'active') - Number(a[0].status === 'active') || collate(a[0].q.name,b[0].q.name));
  return `<section class="sw-list">${raidSelectionControls('<h3>Raid objectives</h3>')}
      <p class="sw-map-selection-hint">Choose objectives for the map below. You can also add objectives from “Objectives to verify.”</p>${sorted.map(rows => {
    const {q,status} = rows[0];
    const label = status === 'active' ? 'Active' : q.kind === 'story' ? 'Start this chapter before the raid' : `Accept from ${q.trader || 'the trader'} before the raid`;
    const survival = survivalRequired(q) ? ' · Survive and extract to preserve progress' : '';
    return `<article class="sw-quest"><header><h4>${questButton(q)}${goalTags(q)}</h4><span class="sw-state${status === 'active' ? ' sw-active' : ''}">${esc(label + survival)}</span></header>
      <ul>${rows.sort((a,b) => phase(a.o) - phase(b.o)).map(row => {
        const {o,pickups,goal} = row;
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
        return `<li>${raidPick(row,picks.get(objectiveKey(row)) ?? true)}${goal ? '<small class="sw-goal-marker">Pinned goal</small>' : ''}${details.length ? `<small>${esc(unique(details).join(' · '))}</small>` : ''}</li>`;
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

function guardQualifiers(rule,map,items) {
  const raid = rule.raid || {}, notes = [];
  if (raid.time && raid.time.from !== raid.time.to) notes.push(clock(raid.time.from) + '–' + clock(raid.time.to));
  if (raid.weaponIds?.length) notes.push('With ' + raid.weaponIds.map(id => items.get(id)?.name || 'listed weapon').join(' / '));
  for (const [label,sets] of [['Wearing',raid.wearingGroups],['Attachments',raid.weaponModGroups]]) {
    if (sets?.length) notes.push(label + ' ' + sets.map(ids => ids.map(id => items.get(id)?.name || 'listed item').join(' + ')).join(' / '));
  }
  if (raid.notWearingIds?.length) notes.push('Without ' + raid.notWearingIds.map(id => items.get(id)?.name || 'listed item').join(' / '));
  const zones = unique((raid.zones || []).filter(z => !z.map || z.map === map).map(z => z.name).filter(Boolean));
  if (zones.length) notes.push(zones.join(' / '));
  if (raid.bodyParts?.length) notes.push(raid.bodyParts.join(' / '));
  if (raid.distance) notes.push('Distance ' + raid.distance.compareMethod + ' ' + raid.distance.value + ' m');
  return notes.length ? ' · ' + notes.join(' · ') : '';
}
function failureNotice(model,plan,items) {
  if (!plan) return '';
  const risks = new Map((plan.risks || []).map(c => [c.protectedQuest.id,c]));
  const guards = unique([...model.activeFailures,...(plan.guards || [])]);
  const lines = [];
  for (const q of guards) {
    const rules = relevantRules(q,plan.map);
    if (!rules.length) {
      if (!q.raidFailureRules?.length) lines.push(`<li>${questButton(q)} · Failure conditions unpublished. Check the quest in game.</li>`);
      continue;
    }
    const conflict = risks.get(q.id);
    if (conflict) {
      lines.push(`<li><strong>${esc(conflict.trigger)} on ${esc(plan.map)} may fail ${questButton(q)}.</strong>${esc(guardQualifiers(conflict.rule,plan.map,items))}</li>`);
      continue;
    }
    for (const rule of rules) {
      if (rule.raid?.unverified) {
        lines.push(`<li>${questButton(q)} · Failure conditions unverified. Check the quest in game.</li>`);
        continue;
      }
      const label = ruleLabel(rule);
      const note = survivalRequired(q) ? 'Survive and extract' : 'Avoid ' + label[0].toLowerCase() + label.slice(1);
      lines.push(`<li>${questButton(q)} · ${esc(note + guardQualifiers(rule,plan.map,items))}</li>`);
    }
  }
  return lines.length ? `<section class="sw-caution"><strong>${risks.size ? 'Quests at risk on this route' : 'Quest conditions on this map'}</strong><ul>${lines.join('')}</ul></section>` : '';
}

function routePicker(model,plan) {
  const map = plan?.map;
  const routes = map ? model.alternatives.get(map) || [] : [];
  const base = model.plans.find(p => p.map === map);
  const sameMap = routes.length ? [...(base ? [base] : []),...routes] : [];
  const unavailable = [...model.alternatives].filter(([m]) => m !== map && !model.plans.some(p => p.map === m)).flatMap(([,plans]) => plans);
  const choices = [...sameMap,...unavailable];
  if (!choices.length) return '';
  return `<section class="sw-routes"><h3>Choose a raid plan</h3><div>${choices.map(route => {
    const risky = route.risks?.length, other = route.map !== map || !base;
    const related = routes.flatMap(r => r.risks || []).map(c => c.protectedQuest.name);
    const title = route.focus ? route.focus.q.name : related.length ? 'Protect ' + unique(related).join(' / ') : 'Most compatible objectives';
    const warning = risky ? unique(route.risks.map(c => c.trigger + ' on ' + route.map + ' may fail ' + c.protectedQuest.name)).join('. ') : '';
    const additional = (route === base ? [] : unique(route.rows.filter(row => !base?.rows.some(r => r.q.id === row.q.id)).map(row => row.q.name))).filter(name => name !== title);
    return `<button type="button" class="sw-route" data-sweep-route="${esc(route.routeId || '')}" data-route-map="${esc(route.map)}" aria-pressed="${route === plan}"><strong>${esc(title)}</strong>
      <span>${route === plan ? 'Selected · ' : ''}${other ? esc(route.map) + ' · ' : ''}${quantity(route.rows.length,'objective')}${additional.length ? ' · ' + esc(additional.join(' / ')) : ''}</span>${warning ? '<small>' + esc(warning) + '</small>' : ''}</button>`;
  }).join('')}</div>${plan?.risks?.length && !base ? '<button type="button" class="sw-link" data-sweep-protect>Return to protected plans</button>' : ''}</section>`;
}

function linkedRaids(model) {
  if (!model.linkedRuns.length) return '';
  return `<section class="sw-linked"><h3>Linked raids</h3>${model.linkedRuns.map(({quest,status,route}) =>
    `<article><h4>${questButton(quest)} <small>${status === 'active' ? 'Active' : 'Accept before entry'}</small></h4>
    <p>${esc(route.label)}</p><a class="sw-link" href="${esc(route.source)}" target="_blank" rel="noopener noreferrer">Route guide</a></article>`).join('')}</section>`;
}

function keyringDetails(model) {
  if (!model.keyBlocked.length) return '';
  const count = new Set(model.keyBlocked.map(row => row.q.id+'/'+row.o.id)).size;
  return `<details class="sw-review"><summary>Missing objective keys · ${quantity(count,'objective')}</summary>
    <ul>${model.keyBlocked.map(({q,o,map,missing})=>`<li>${questButton(q)}<span>${esc(o.description)}</span>
      <small>${esc(map)} · ${esc(missing.join(' + '))}</small></li>`).join('')}</ul></details>`;
}

function otherConditions(model,plan,picks,map,heldMaps) {
  const review = [...new Map(model.held.filter(row => !row.conflict && row.maps.includes(map)).map(row => [objectiveKey(row),row])).values()];
  if (!review.length && !model.unmapped) return '';
  return `<details class="sw-review" data-sweep-held${!plan && map ? ' open' : ''}><summary>Objectives to verify</summary>
    ${!plan && map ? `<label class="sw-held-map">Map <select data-sweep-held-map>
      ${heldMaps.map(name => `<option value="${esc(name)}"${name === map ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
      ${raidSelectionControls()}` : ''}
    ${model.unmapped ? `<p>${quantity(model.unmapped,'eligible objective')} without a verified playable map for this character. These objectives are outside the ranking.</p>` : ''}
    ${review.length ? `<ul>${review.map(row => `<li>${questButton(row.q)}${raidPick(row,picks.get(objectiveKey(row)) ?? false,true)}<small>${esc(row.reason)}</small></li>`).join('')}</ul>` : ''}</details>`;
}

function viewFor(ctx) {
  const key = ctx.data.source?.season?.id || ctx.mode || ctx.data.source?.mode || 'regular';
  if (!fieldViews.has(key)) fieldViews.set(key, { includeAvailable: true, map: '' });
  return fieldViews.get(key);
}

export function renderSweep(ctx) {
  if (ctx.readOnly) return '<section class="sw-page"><h2>Optimal Next Sweep</h2><p class="sw-empty">Seasonal raids are unavailable for this character. Its recorded progress is available in the <a class="sw-link" href="#quests">quest log</a>.</p></section>';
  const view = viewFor(ctx);
  const target = JSON.stringify(ctx.state.unlockGoal || null);
  if (view.target !== target) { view.target = target; view.map = ''; view.routeId = ''; }
  const model = planSweep(ctx,view.includeAvailable,{visibleRoutesOnly:true,routeMap:view.map,useKeyring:view.useKeyring});
  const goalKey = model.goal ? unlockLink(model.goal.goal) : '';
  const base = model.plans.find(p => p.map === view.map) || model.plans[0];
  const plan = model.alternatives.get(view.map)?.find(p => p.routeId === view.routeId) || base;
  const items = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const alternativeMaps = model.plans.filter(p => p.map !== plan?.map);
  const heldMaps = plan ? [] : unique(model.held.filter(row => !row.conflict).flatMap(row => row.maps)).sort(collate);
  const selectionMap = plan?.map || (heldMaps.includes(view.heldMap) ? view.heldMap : heldMaps[0]);
  const pickScope = JSON.stringify([selectionMap,plan ? plan.routeId || '' : 'held']);
  if (!view.raidPicks) view.raidPicks = new Map();
  if (!view.raidPicks.has(pickScope)) view.raidPicks.set(pickScope,new Map());
  const picks = view.raidPicks.get(pickScope);
  if (selectionMap) prepViews.set(ctx,{plan,items,picks,selectionMap});
  return `<section class="sw-page" aria-labelledby="sw-title"><header class="sw-heading"><div><h2 id="sw-title">Optimal Next Sweep</h2>
    <p>Find a map where your PMC can advance several quests in one raid.</p></div>
    <div class="sw-scopes"><label class="sw-scope"><input type="checkbox" data-sweep-available${view.includeAvailable ? ' checked' : ''}>Include quests to accept</label>
    <label class="sw-scope"><input type="checkbox" data-sweep-keyring${view.useKeyring ? ' checked' : ''}>Use my keyring</label></div></header>
    ${renderSquadSweep(ctx,model.plans)}
    ${model.goal ? `<p class="sw-goal">Pinned goal · <a href="${esc(goalKey)}">${esc(model.goal.title)}</a> · ${model.plans[0]?.goalCount ? 'Eligible goal steps take priority.' : 'No eligible goal steps in this sweep.'}</p>` : ''}
    ${plan ? `<div class="sw-layout"><div><section class="sw-plan" aria-labelledby="sw-map"><span class="sw-caption">${plan === model.plans[0] ? 'Recommended map' : 'Alternative map'}</span>
      <div class="sw-plan-head"><h3 id="sw-map" tabindex="-1">${esc(plan.map)}</h3>
        ${alternativeMaps.length ? '<button type="button" class="sw-link" data-sweep-compare>Compare maps</button>' : ''}</div>
      <dl class="sw-plan-metrics">
        <div><dt>Quests</dt><dd>${new Set(plan.rows.map(r => r.q.id)).size}</dd></div>
        <div><dt>Active objectives</dt><dd>${plan.active}</dd></div>
        <div><dt>Objectives in quests to accept</dt><dd>${plan.rows.length-plan.active}</dd></div>
        ${plan.goalCount ? `<div><dt>Pinned goal objectives</dt><dd>${plan.goalCount}</dd></div>` : ''}
      </dl>
      <div class="sw-plan-actions" aria-label="Raid plan actions" role="group">
        <button type="button" class="btn" data-sweep-map="${esc(plan.map)}">${ctx.icon('map',16)}Browse full map</button>
        ${ctx.saveRaidPlan ? `<button type="button" class="btn" data-save-raid-plan>${ctx.state.raidPlan ? 'Replace raid plan' : 'Save raid plan'}</button>` : ''}
        <button type="button" class="btn" data-copy-raid-checklist>Copy raid checklist</button>
        ${ctx.state.raidPlan ? '<a href="#dashboard" class="sw-link">View saved raid plan</a>' : ''}
      </div>
      <span class="sw-copy-status" role="status" data-sweep-copy-status></span>
      <label class="sw-copy-manual" data-sweep-manual-copy hidden>Raid checklist<textarea readonly rows="5"></textarea></label>
      ${routePicker(model,plan)}${accessNote(ctx,plan.map)}${preparation(plan,items,ctx.state,view.prepOpen)}</section>
      ${failureNotice(model,plan,items)}
      ${journal(plan,ctx.state,picks)}</div><aside class="sw-aside"><h3>Other maps</h3>${alternativeMaps.length ? `<ul>${alternativeMaps.map(p => `<li><button type="button" data-sweep-alternative="${esc(p.map)}"><span>${esc(p.map)}</span><small>${quantity(p.rows.length,'objective')}${p.goalCount ? ' · ' + p.goalCount + ' for goal' : ''}</small></button></li>`).join('')}</ul>` : '<p>No other map has a verified objective for this selection.</p>'}
      <details class="sw-method"><summary>How the sweep is ranked</summary><p>${model.goal ? 'Compatible objectives for your pinned goal rank first. ' : ''}Each unfinished required objective counts once. Equal counts favor active objectives, then tracked quests. Each plan uses published locations, overlapping raid times, compatible equipment and an extraction that fits its objectives. The default protects active quests. Select another plan to see its objectives and any recorded failure condition.</p><p>Use my keyring excludes objectives behind a documented door if you own none of its keys. Manage owned keys in your <a href="#quests/keyring">keyring</a>. Check map entry and inventory before deploying. Targets, loot and extracts depend on raid conditions. Counts measure opportunities for progress, including objectives that can take multiple raids.</p></details></aside></div>` :
      `<div class="sw-empty"><h3>${model.alternatives.size ? 'No raid plan protects every active quest' : model.linkedRuns.length ? 'No single-map raid objectives' : model.keyBlocked.length ? 'No raid objectives with your keyring' : 'No verified raid objectives'}</h3><p>${model.alternatives.size ? 'Choose a plan below to review its objectives and the quest at risk.' : model.keyBlocked.length ? 'Review the missing objective keys below, or turn off Use my keyring to plan with a squadmate’s keys.' : view.includeAvailable ? 'Record your active quests and completed steps, or review the quest requirements.' : 'Include quests to accept or record an active quest with a published raid location.'}</p><a class="sw-link" href="#quests">Open quest log</a></div>${routePicker(model)}`}
    ${keyringDetails(model)}${linkedRaids(model)}${otherConditions(model,plan,picks,selectionMap,heldMaps)}</section>`;
}

export function bindSweep(ctx, container) {
  const view = viewFor(ctx);
  const prepared = prepViews.get(ctx), page = container.querySelector('.sw-page');
  prepViews.delete(ctx);
  bindSquadSweep(ctx,page,map=>{
    view.map = map; view.routeId = '';
    ctx.rerender();
    container.querySelector('[data-sweep-map]')?.focus();
  });
  if (prepared && page) {
    const {picks,selectionMap} = prepared;
    const mapButton = page.querySelector('[data-sweep-map-selection]');
    const count = page.querySelector('[data-sweep-picked-count]');
    const clear = page.querySelector('[data-sweep-clear]');
    const selected = () => [...new Map([...page.querySelectorAll('[data-sweep-pick]:checked')].map(input => {
      const key = input.dataset.sweepPick;
      return [key,input.hasAttribute('data-sweep-verify') ? '!' + key : key];
    })).values()];
    function paintSelection() {
      const total = selected().length;
      mapButton.disabled = clear.disabled = total === 0;
      count.textContent = quantity(total,'objective') + ' selected';
    }
    page.addEventListener('change',event => {
      const key = event.target.dataset.sweepPick;
      if (!key) return;
      picks.set(key,event.target.checked);
      for (const input of page.querySelectorAll('[data-sweep-pick]')) if (input.dataset.sweepPick === key) input.checked = event.target.checked;
      paintSelection();
    });
    clear.addEventListener('click',() => {
      const inputs = page.querySelectorAll('[data-sweep-pick]');
      for (const input of inputs) {
        picks.set(input.dataset.sweepPick,false);
        input.checked = false;
      }
      paintSelection();
      inputs[0]?.focus({preventScroll:true});
    });
    mapButton.addEventListener('click',() => ctx.openMap(selectionMap,'playable',selected()));
    page.querySelector('[data-sweep-held-map]')?.addEventListener('change',event => {
      view.heldMap = event.currentTarget.value;
      ctx.rerender();
      container.querySelector('[data-sweep-held-map]')?.focus();
    });
    paintSelection();
  }
  if (prepared?.plan && page) {
    bindSweepChecklist(page);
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
  const prep = page?.querySelector('.sw-prep-disclosure');
  prep?.addEventListener('toggle',() => {
    if (prep.isConnected) view.prepOpen = prep.open;
  });
  page?.querySelector('[data-sweep-compare]')?.addEventListener('click',() => {
    const heading = page.querySelector('.sw-aside h3');
    heading.tabIndex = -1;
    heading.focus();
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
      if (!access || !prepared?.plan) return;
      const map = atlas.maps.find(m => m.name === prepared.plan.map);
      access.innerHTML = accessSupplies(prepared.plan,prepared.items,map);
      access.toggleAttribute('data-map-verified',Boolean(map));
    }).catch(() => { /* Keep the native objective assignments and supplies when the atlas is unavailable. */ });
  }
  for (const [selector,field] of [['[data-sweep-available]','includeAvailable'],['[data-sweep-keyring]','useKeyring']]) {
    container.querySelector(selector)?.addEventListener('change',event => {
      view[field] = event.currentTarget.checked;
      view.map = ''; view.routeId = '';
      ctx.rerender();
      container.querySelector(selector)?.focus();
    });
  }
  for (const button of container.querySelectorAll('[data-sweep-alternative]')) button.addEventListener('click', () => {
    view.map = button.dataset.sweepAlternative; view.routeId = '';
    ctx.rerender();
    container.querySelector('#sw-map')?.focus();
  });
  container.querySelector('[data-sweep-protect]')?.addEventListener('click',() => {
    view.map = ''; view.routeId = '';
    ctx.rerender();
    container.querySelector('[data-sweep-route], [data-sweep-map]')?.focus();
  });
  for (const button of container.querySelectorAll('[data-sweep-route]')) button.addEventListener('click',() => {
    view.map = button.dataset.routeMap; view.routeId = button.dataset.sweepRoute;
    ctx.rerender();
    container.querySelector('[data-sweep-route][aria-pressed="true"]')?.focus();
  });
  container.querySelector('[data-save-raid-plan]')?.addEventListener('click',() => {
    if (prepared?.plan && !ctx.readOnly) ctx.saveRaidPlan?.(prepared.plan);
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
