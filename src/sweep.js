import { esc } from './ui.js';
import { goalTags } from './quest-labels.js';

const sideActions = new Set(['visit', 'shoot', 'extract', 'mark', 'plantItem', 'plantQuestItem', 'findQuestItem', 'findItem', 'useItem']);
const storyActions = new Set(['visit', 'extract', 'kill', 'find', 'plant', 'use']);
const unique = values => [...new Set(values)];
const nonempty = values => (values || []).filter(Boolean);
const fieldViews = new Map();
const collate = (a, b) => a.localeCompare(b, 'en');

function mapChoices(objective, level, ordinaryMaps) {
  const assigned = objective.maps?.length ? objective.maps : objective.raid?.anyMap ? ordinaryMaps : [];
  const maps = nonempty(assigned).filter(name => !/tutorial|infected|various maps|any location/i.test(name));
  // The solo PMC planner uses the character's Ground Zero matchmaking bracket.
  return unique(maps.filter(name => name === 'Ground Zero 21+' ? level >= 21 : name !== 'Ground Zero' || !(level >= 21)));
}

function storyCheck(quest, objective, checked, first) {
  if (objective.completionPolicy === 'tutorial') return 'Tutorial instance';
  if (!storyActions.has(objective.raidAction)) return 'No verified in-raid action';
  if (!objective.raid && /\b(?:without|at night|during the night|while wearing|transit|in a single raid)\b/i.test(objective.description)) return 'Verify the chapter’s raid conditions in-game';
  if (objective.endingId || objective.parentObjectiveId || objective.section) return 'Verify the current story path in the journal';
  if (Array.isArray(objective.raidPrerequisiteIds)) {
    return objective.raidPrerequisiteIds.every(id => checked.has(id)) ? '' : 'An earlier chapter step is still open';
  }
  if (quest.branching || quest.referenceCoverage?.partial) return 'Verify the current story path in the journal';
  if (objective !== first) return 'An earlier chapter step is still open';
  return '';
}

function objectiveCheck(q, o, checked, status, first) {
  if (q.hasRaidFailureConditions === null) return 'Quest failure conditions are unpublished';
  if (q.hasRaidFailureConditions) return 'Check the quest’s raid failure conditions before combining it';
  if (q.kind === 'story') {
    if (status !== 'active') return 'Start this chapter in-game first';
    const reason = storyCheck(q, o, checked, first);
    if (reason) return reason;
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
  for (const q of ctx.data.quests) {
    const status = availability.get(q.id)?.status;
    if (status !== 'active' && !(includeAvailable && status === 'available')) continue;
    if (status === 'active' && (q.hasRaidFailureConditions || q.hasRaidFailureConditions === null)) activeFailures.push(q);
    const checked = new Set(ctx.state.completedObjectives?.[q.id] || []);
    const required = (q.objectives || []).filter(o => !o.optional && o.type !== 'section' && !checked.has(o.id));
    for (const o of required) {
      if (!o.id || (q.kind !== 'story' && o.type && !sideActions.has(o.type))) continue;
      const maps = mapChoices(o, ctx.state.level, ordinaryMaps);
      if (!maps.length) {
        if (sideActions.has(o.type) || storyActions.has(o.raidAction)) unmapped.add(o.id);
        continue;
      }
      const reason = objectiveCheck(q, o, checked, status, required[0]);
      if (reason) { held.push({ q, o, maps, reason }); continue; }
      const verifiedMaps = maps.filter(map => {
        if (!o.raid?.time || !['Factory','Night Factory','The Lab','The Lab (Dark)','The Labyrinth','Terminal','Icebreaker'].includes(map)) return true;
        held.push({q,o,maps:[map],reason:'Check the instance clock against this objective’s time window'});
        return false;
      });
      if (verifiedMaps.length) candidates.push(candidate(q, o, status, tracked.has(q.id), verifiedMaps, checked));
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
  return b.rows.length - a.rows.length || b.active - a.active || b.tracked - a.tracked;
}

function bestForMap(map, rows) {
  let best = { map, rows: [], active: 0, tracked: 0 };
  const axes = ['weapon', 'outfit', 'mods', 'exit', 'outcome'];
  function score(eligible, choices) {
    if (eligible.length < best.rows.length) return;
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
    const proposal = { map, rows: distinct, choices, active: distinct.filter(r => r.status === 'active').length, tracked: distinct.filter(r => r.tracked).length };
    if (prefer(proposal, best) < 0) best = proposal;
  }
  function choose(eligible, axis, choices) {
    if (!eligible.length || eligible.length < best.rows.length) return;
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
  const ordered = [...rows].sort((a,b) => Number(b.status === 'active') - Number(a.status === 'active') || Number(b.tracked) - Number(a.tracked) || collate(a.q.name,b.q.name) || collate(a.o.id,b.o.id));
  const hours = unique([0, ...ordered.map(row => row.time?.from).filter(Number.isFinite)]).sort((a,b) => a-b);
  for (const hour of hours) choose(ordered.filter(row => allowedAt(row.time, hour)), 0, {});
  return best;
}

export function planSweep(ctx, includeAvailable = true) {
  const { candidates, held, unmapped, activeFailures } = collect(ctx, includeAvailable);
  const byMap = new Map();
  candidates.forEach((row, index) => {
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
  return { plans, held, unmapped, activeFailures };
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

function itemName(items, id) { return items.get(id)?.name || 'Unidentified item'; }
function quantity(n, singular, plural = singular + 's') { return `${n} ${n === 1 ? singular : plural}`; }
function questButton(q) {
  return `<button type="button" class="sw-link" data-sweep-quest="${esc(q.id)}">${esc(q.name)}</button>`;
}

function listGear(plan, items) {
  const choices = plan.choices;
  const equipment = nonempty([choices.weapon, choices.outfit, ...(choices.mods || '').split('|')]).map(id => itemName(items, id));
  const excluded = unique(plan.rows.flatMap(row => [...row.forbidden])).map(id => itemName(items, id));
  const keys = new Set(), keyItems = new Set(), questKeys = new Set(), supplies = new Map();
  for (const { q, o, pickups } of plan.rows) {
    for (const group of o.raid?.keyGroups || []) {
      for (const id of group) keyItems.add(id);
      if (group.length) keys.add(group.map(id => itemName(items,id)).join(' or '));
    }
    for (const group of q.neededKeys || []) {
      if (group.map === plan.map) for (const id of group.itemIds || []) questKeys.add(id);
    }
    for (const need of o.itemNeeds || []) {
      if (!['bring','plant','marker','use','quest-plant','place','stash'].includes(need.role)) continue;
      if (need.role === 'quest-plant' && pickups.length) continue;
      const names = need.questItemName ? [need.questItemName] : nonempty(need.itemIds).map(id => itemName(items, id)).sort(collate);
      if (!names.length) continue;
      const group = names.join(' / ');
      supplies.set(group, (supplies.get(group) || 0) + (need.count || 1));
    }
  }
  return { equipment: unique(equipment), excluded, keys: [...keys], otherKeys: [...questKeys].filter(id => !keyItems.has(id)).map(id => itemName(items,id)), supplies: [...supplies].map(([name,n]) => `${n} × ${name}`) };
}

function preparation(plan, items) {
  const gear = listGear(plan, items);
  const time = sweepTime(plan.rows);
  const exit = plan.rows.find(row => row.exit.length);
  const facts = [
    ['Raid time', time === 'Any raid time' && plan.map === 'Night Factory' ? 'Night instance' : time],
    ['Loadout', gear.equipment.join(' · ') || 'No specific equipped item listed'],
  ];
  if (gear.keys.length) facts.push(['Access keys', gear.keys.join(' · ')]);
  if (gear.otherKeys.length) facts.push(['Other keys listed for these quests', gear.otherKeys.join(' · ')]);
  if (gear.supplies.length) facts.push(['Supplies for this sweep', gear.supplies.join(' · ')]);
  if (exit) facts.push(['Extraction', exit.o.raid.exitLabel || exit.o.description]);
  if (plan.choices.outcome) facts.push(['Exit status', plan.choices.outcome]);
  return `<dl class="sw-facts">${facts.map(([k,v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${gear.excluded.length ? `<details class="sw-exclusions"><summary>${quantity(gear.excluded.length,'excluded equipment item')}</summary><p>${esc(gear.excluded.join(' · '))}</p></details>` : ''}`;
}

function journal(plan) {
  const groups = new Map();
  for (const row of plan.rows) {
    if (!groups.has(row.q.id)) groups.set(row.q.id, []);
    groups.get(row.q.id).push(row);
  }
  const phase = o => o.type === 'extract' || o.raidAction === 'extract' ? 2 : o.type === 'plantQuestItem' ? 1 : 0;
  const sorted = [...groups.values()].sort((a,b) => Number(a[0].status === 'active') - Number(b[0].status === 'active') || collate(a[0].q.name,b[0].q.name));
  return `<section class="sw-list"><h3>Raid objectives</h3>${sorted.map(rows => {
    const {q,status} = rows[0];
    const label = status === 'active' ? 'Active' : `Accept from ${q.trader || 'the trader'} before the raid`;
    return `<article class="sw-quest"><header><h4>${questButton(q)}${goalTags(q)}</h4><span class="sw-state${status === 'active' ? ' sw-active' : ''}">${esc(label)}</span></header>
      <ul>${rows.sort((a,b) => phase(a.o) - phase(b.o)).map(({o,pickups}) => {
        const raid = o.raid || {};
        const details = nonempty(raid.conditions);
        const zones = unique((raid.zones || []).filter(z => z.map === plan.map).map(z => z.name).filter(Boolean));
        if (zones.length) details.push(zones.join(' / '));
        if (raid.bodyParts?.length) details.push('Hit zone · ' + raid.bodyParts.join(' / '));
        if (raid.distance) details.push(`Game distance ${raid.distance.compareMethod} ${raid.distance.value} m`);
        if (raid.targets?.some(t => t !== 'Any target')) details.push('Target · ' + raid.targets.join(' / '));
        if (pickups.length) details.unshift('After collecting the matching quest item in this raid');
        if (o.count > 1) details.unshift(`Objective target ×${o.count}`);
        return `<li><span>${esc(o.description)}</span>${details.length ? `<small>${esc(unique(details).join(' · '))}</small>` : ''}</li>`;
      }).join('')}</ul><p class="sw-attribution">${q.kind === 'story' ? 'Story chapter · TarkovTracker' : q.supplement === 'lightkeeper' ? 'Lightkeeper access · TarkovTracker' : 'Side task · tarkov.dev'}</p></article>`;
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
  const plan = model.plans.find(p => p.map === view.map) || model.plans[0];
  const items = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const alternativeMaps = model.plans.filter(p => p !== plan);
  return `<section class="sw-page" aria-labelledby="sw-title"><header class="sw-heading"><div><h2 id="sw-title">Optimal Next Sweep</h2>
    <p>Maps ranked by required objectives you can advance on one PMC raid. Active objectives break ties.</p></div>
    <label class="sw-scope"><input type="checkbox" data-sweep-available${view.includeAvailable ? ' checked' : ''}>Include quests to accept</label></header>
    ${plan ? `<div class="sw-layout"><div><section class="sw-plan" aria-labelledby="sw-map"><span class="sw-caption">${plan === model.plans[0] ? 'Recommended map' : 'Alternative map'}</span>
      <h3 id="sw-map">${esc(plan.map)}</h3><p>${quantity(plan.rows.length,'objective')} across ${quantity(new Set(plan.rows.map(r => r.q.id)).size,'quest')}. ${plan.active} active · ${plan.rows.length-plan.active} to accept.</p>
      ${preparation(plan,items)}${accessNote(ctx,plan.map)}<button type="button" class="btn" data-sweep-map="${esc(plan.map)}">${ctx.icon('map',16)}Open map</button></section>
      ${failureNotice(model, plan.map)}
      ${journal(plan)}</div><aside class="sw-aside"><h3>Other maps</h3>${alternativeMaps.length ? `<ul>${alternativeMaps.map(p => `<li><button type="button" data-sweep-alternative="${esc(p.map)}"><span>${esc(p.map)}</span><small>${quantity(p.rows.length,'objective')}</small></button></li>`).join('')}</ul>` : '<p>No other map has a verified objective for this selection.</p>'}
      <details class="sw-method"><summary>How the sweep is ranked</summary><p>Each unfinished required objective counts once. Equal counts favor active objectives, then tracked quests. The planner uses published objective locations, a shared time window, one weapon configuration, one prescribed outfit, and a compatible extraction. Unknown gear combinations and unresolved story steps stay outside the count.</p><p>Confirm map access and inventory before entry. Targets, loot and extracts depend on raid conditions. Counts measure opportunities for progress, including objectives that can take multiple raids.</p></details></aside></div>` :
      `<div class="sw-empty"><h3>No verified raid objectives</h3><p>${view.includeAvailable ? 'Record your active quests and completed steps, or review the quest requirements.' : 'Include quests to accept or record an active quest with a published raid location.'}</p><a class="sw-link" href="#quests">Open quest log</a></div>${failureNotice(model)}`}
    ${otherConditions(model, plan)}</section>`;
}

export function bindSweep(ctx, container) {
  const view = viewFor(ctx);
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
  container.querySelector('[data-sweep-map]')?.addEventListener('click', event => ctx.openMap(event.currentTarget.dataset.sweepMap));
  for (const button of container.querySelectorAll('[data-sweep-quest]')) button.addEventListener('click', () => ctx.openQuest(button.dataset.sweepQuest));
}
