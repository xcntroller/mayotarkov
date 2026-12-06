import { activeSeasonModifiers } from './season-modifiers.js';
import { storyStepAvailability } from './story-steps.js';
import { raidRoute, spawnPoints } from './raid-route.js';
import { extractName, extractReminder, extractRows, validPoint } from './map-reference.js';

export function emptyMapRoute(spawnId = '') {
  return {spawnId,picking:false,manualStops:null,confirmed:new Set(),unavailable:new Set(),preferred:'',alternatives:false};
}

const pair = (q,o) => q + '/' + o;

// A quest-item stash consumes a specific journal item. Its matching pickup
// may have taken place on another map or may still lack an exact position.
function withRouteRequirements(stops,entries,completed,map,scavAccess) {
  const selected = new Map();
  for (const stop of stops) {
    if (validPoint(stop) && !selected.has(stop.key)) selected.set(stop.key,stop);
  }
  return stops.map(stop => {
    const {quest,objective} = entries.get(stop.key);
    if (objective.type === 'extract' && objective.raid?.exitName?.trim()) {
      // The publisher's internal exit key is scoped to the current map variant.
      const key = objective.raid.exitName.trim();
      const matched = (map.extracts || []).filter(e => (e.faction !== 'scav' || scavAccess?.has(e.id)) && e.nameKey?.trim() === key);
      const transit = objective.raid.exitStatuses?.includes('Transition');
      const reason = transit ? 'This objective requires a transit between raids.' : 'The named exit is missing from this map’s published extraction list.';
      return {...stop,requiredExitIds:matched.map(e => e.id),...(!matched.length ? {reason} : {})};
    }
    if (objective.type !== 'plantQuestItem') return stop;
    const pickups = quest.objectives.filter(o => o.type === 'findQuestItem' && o.questItemId && o.questItemId === objective.questItemId);
    if (pickups.some(o => completed[quest.id]?.includes(o.id))) return stop;
    const first = pickups.map(o => selected.get(pair(quest.id,o.id))).find(Boolean);
    if (first) return {...stop,afterIds:[first.id]};
    let reason = 'Confirm you have the matching quest item. Its pickup is unpublished.';
    if (pickups.length) {
      const pickup = pickups[0], location = pickup.maps?.length && !pickup.maps.includes(map.name) ? ' on ' + pickup.maps.join(' or ') : '';
      reason = 'Collect first' + location + ' · ' + pickup.description;
      if (!location) reason += ' Include a surveyed pickup location or record the pickup in your journal.';
    }
    return {...stop,x:null,y:null,reason};
  });
}

export function routeExtractRows(map,faction,state,mode,seasonModifiers = null) {
  const rows = extractRows(map,faction);
  if (faction !== 'pmc' || !state.spawnId || !(map.extracts || []).some(e => !['pmc','scav','shared'].includes(e.faction) || e.faction === 'scav' && state.confirmed.has(e.id) && seasonModifiers?.has('friends-extract'))) return rows;
  const route = raidRoute(map,{mode,seasonModifiers,spawnId:state.spawnId,confirmedExitIds:[...state.confirmed],unavailableExitIds:[...state.unavailable]});
  const eligible = new Set([route.primary,...route.alternatives].filter(Boolean).map(r => r.exit.id));
  return extractRows(map,'all').filter(e => e.faction === 'pmc' || e.faction === 'shared' || eligible.has(e.id));
}

export function mapRouteModel(ctx,model,state) {
  const {map} = model;
  const mode = ctx.mode || ctx.data.source?.mode || 'regular';
  const spawns = spawnPoints(map,mode);
  const sweep = model.raidSelection ? new Set(model.groups.flatMap(group =>
    [...group.byObjective.keys()].map(id => pair(group.quest.id,id)))) : null;
  const spawn = spawns.find(row => row.id === state.spawnId);
  const options = new Map(), saved = new Map();
  const plan = ctx.state.raidPlan;
  if (plan?.map === map.name) for (const row of plan.rows || []) saved.set(pair(row.quest,row.objective),row);

  const groups = new Map(model.groups.map(group => [group.quest.id,group]));
  const quests = new Map(ctx.data.quests.map(q => [q.id,q]));
  const entries = new Map(), pending = new Set(), byObjective = new Map(), story = new Map();
  const manual = new Set((state.manualStops || []).map(s => s.key));
  function record(point,index) {
    const key = pair(point.questId,point.objectiveId), availability = ctx.availability?.get(point.questId);
    const status = availability?.status;
    if (sweep && !sweep.has(key)) return;
    const quest = quests.get(point.questId), group = groups.get(point.questId);
    if (!quest || (!saved.has(key) && !group && status !== 'active' && !manual.has(key))) return;
    if (!['active','available'].includes(status) || availability.eventStatus && availability.eventStatus !== 'active'
      || ctx.state.completedQuests?.includes(quest.id)) return;
    const objective = quest.objectives?.find(o => o.id === point.objectiveId);
    if (!objective || objective.type === 'section' || ctx.state.completedObjectives?.[quest.id]?.includes(objective.id)) return;
    if (point.kind === 'quest-map' && !objective.maps?.includes(map.name) && !objective.raid?.anyMap && !saved.has(key) && !sweep?.has(key)) return;
    let step;
    if (quest.kind === 'story') {
      if (!story.has(quest.id)) story.set(quest.id,storyStepAvailability(quest,ctx.state,ctx.availability?.get(quest.id)));
      step = story.get(quest.id).get(objective.id);
      if (!step?.available) return;
    }
    const inRaid = index >= 0 || step?.available || ['visit','shoot','extract','mark','plantItem','plantQuestItem','findQuestItem','findItem','useItem'].includes(objective.type);
    if (!inRaid && !saved.has(key) && !sweep?.has(key)) return;
    if (status === 'active' && (!objective.optional || step?.requiredOnPath)) pending.add(key);
    const entry = entries.get(key) || {key,quest,objective,status,points:[]};
    entries.set(key,entry);
    if (index >= 0 && validPoint(point) && !point.vertices) {
      entry.points.push({index,x:point.x,y:point.y,floorIds:point.floorIds || []});
    }
  }
  map.locations.forEach(record);
  (map.unpositioned || []).forEach(row => record(row,-1));
  for (const q of quests.values()) for (const o of q.objectives || []) {
    if (o.type === 'extract' && o.raid?.exitName && o.maps?.includes(map.name) && !entries.has(pair(q.id,o.id))) {
      record({questId:q.id,objectiveId:o.id},-1);
    }
  }
  for (const key of sweep || []) {
    const [questId,objectiveId] = key.split('/');
    if (!entries.has(key)) record({questId,objectiveId},-1);
  }
  for (const {key,quest,objective,status,points} of entries.values()) {
    const description = objective.description || 'Objective';
    const choices = [];
    const namedExit = objective.type === 'extract' && objective.raid?.exitName?.trim();
    for (const point of points.length && !namedExit ? points : [{index:-1,floorIds:[]}]) {
      const id = key + '/' + point.index;
      const name = quest.name + ' · ' + description;
      const option = {...point,id,key,name,quest:quest.name,description,status,namedExit:namedExit ? objective.raid.exitLabel || namedExit : null,points:points.length,ordinal:choices.length+1};
      options.set(id,option); choices.push(option);
    }
    byObjective.set(key,choices);
  }
  function defaultStop(key) {
    const choices = byObjective.get(key) || [];
    if (choices.length === 1) return choices[0];
    if (choices.length) return {...choices[0],id:key,x:null,y:null,name:choices[0].name + ' · choose one published location',floorIds:[]};
    return null;
  }
  const objectives = state.manualStops ? state.manualStops.map(row => options.get(row.id) || defaultStop(row.key)).filter(Boolean)
    : [...(sweep || (saved.size ? saved.keys() : pending))].map(defaultStop).filter(Boolean);
  const modifiers = activeSeasonModifiers(ctx);
  const scavAccess = modifiers?.has('friends-extract') ? state.confirmed : null;
  const constrained = withRouteRequirements(objectives,entries,ctx.state.completedObjectives || {},map,scavAccess);
  const result = spawn ? raidRoute(map,{mode,seasonModifiers:modifiers,spawnId:spawn.id,objectives:constrained,confirmedExitIds:[...state.confirmed],
    unavailableExitIds:[...state.unavailable],preferredExitId:state.preferred || null}) : null;
  return {spawns,spawn,options,objectives,result,fromSweep:Boolean(sweep),hasSaved:!sweep && saved.size > 0,hasActive:pending.size > 0};
}

const onFloor = (point,map,floor) => point.floorIds?.length ? point.floorIds.includes(floor) : floor === (map.baseFloor || 'base');

export function waypointOverlay(ctx,map,route,state,floor) {
  if (state.picking) return route.spawns.map((spawn,i) => {
    if (!validPoint(spawn) || !onFloor(spawn,map,floor)) return '';
    return `<button type="button" class="qm-spawn-pin" style="left:${spawn.x}%;top:${spawn.y}%" data-qm-spawn="${ctx.esc(spawn.id)}" data-qm-number="${i+1}" aria-label="Select spawn ${i+1} · ${ctx.esc(spawn.name)}">${i+1}</button>`;
  }).join('');
  return (route.result?.stops || []).map((stop,i) => !validPoint(stop) || !onFloor(stop,map,floor) ? '' :
    `<span aria-hidden="true" class="qm-waypoint qm-waypoint-${ctx.esc(stop.type)}" style="left:${stop.x}%;top:${stop.y}%"><b>${i+1}</b></span>`).join('');
}

function guide(ctx,url,label) {
  return url?.startsWith('https://') ? `<a class="qm-route-source" href="${ctx.esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>` : '';
}
function exitCard(ctx,row,primary) {
  const {exit} = row;
  const goals = (row.matchingExitObjectives || []).map(goal => '<li>' + ctx.esc(goal.name) + '</li>').join('');
  const conditions = (row.conditions || []).map(text => '<li>' + ctx.esc(text) + '</li>').join('');
  return `<article class="qm-route-exit"><strong>${ctx.esc(extractName(exit))}</strong><small>${ctx.esc(row.label)}</small>
    ${Number.isFinite(row.distanceFromPrimary) ? '<small>' + row.distanceFromPrimary.toLocaleString() + ' m straight-line from the primary exit</small>' : ''}
    ${goals ? '<div>Quest exit for<ul>' + goals + '</ul></div>' : ''}
    ${conditions ? '<ul>' + conditions + '</ul>' : ''}${guide(ctx,row.sourceUrl,'Extraction guide')}${guide(ctx,row.assignmentSourceUrl,'Spawn assignment reference')}
    <div class="qm-route-actions">${!primary ? `<button type="button" data-qm-route-prefer="${ctx.esc(exit.id)}">Use as destination</button>` : ''}
    ${row.status !== 'listed' ? `<button type="button" data-qm-route-confirm="${ctx.esc(exit.id)}">Listed in my raid</button>` : ''}
    <button type="button" data-qm-route-block="${ctx.esc(exit.id)}">Unavailable this raid</button></div></article>`;
}
export function routePanel(ctx,model,route,state,open,floorName,faction) {
  const {map} = model, {spawn,spawns,result} = route;
  const start = `<header class="qm-directory-head"><strong>Raid route</strong><button type="button" data-qm-close-route aria-label="Close route and return to map">${ctx.icon('x',15)}</button></header>`;
  if (!spawns.length) return `<aside id="qm-route" class="qm-inspector qm-route-panel" aria-label="Raid route"${open ? '' : ' hidden'}>${start}<p>No published PMC spawn positions for ${ctx.esc(map.name)} in this mode.</p></aside>`;
  const options = spawns.map((s,i) => `<option value="${ctx.esc(s.id)}"${s.id === spawn?.id ? ' selected' : ''}>${i+1} · ${ctx.esc(s.name)}</option>`).join('');
  const chosen = new Set(route.objectives.map(o => o.id));
  const stopOptions = [...route.options.values()].filter(o => !chosen.has(o.id)).sort((a,b) => a.name.localeCompare(b.name) || a.index-b.index);
  const stops = (result?.stops || []).map((stop,i) => {
    const content = ctx.esc(stop.name) + '<small>' + (validPoint(stop) ? ctx.esc(floorName(map,stop)) : 'Position unavailable on this plan') + '</small>';
    return `<li><b>${i+1}</b>${validPoint(stop) ? '<button type="button" data-qm-route-focus="' + i + '">' + content + '</button>' : '<span>' + content + '</span>'}</li>`;
  }).join('');
  const add = stopOptions.length ? `<label class="qm-route-field">Add an objective location<select data-qm-route-add><option value="">Choose an objective</option>
    ${stopOptions.map(o => `<option value="${ctx.esc(o.id)}">${ctx.esc(o.name)} · ${o.namedExit ? 'Quest exit · ' + ctx.esc(o.namedExit) : o.index < 0 ? 'Position unpublished' : ctx.esc(floorName(map,o))}${o.points > 1 ? ' · Location ' + o.ordinal : ''}${o.status === 'available' ? ' · Accept before entry' : ''}</option>`).join('')}</select></label>` : '';
  const modifiers = activeSeasonModifiers(ctx);
  const reportable = (map.extracts || []).filter(e => e.faction !== 'scav' || modifiers?.has('friends-extract'));
  const selected = route.objectives.map(o => `<li><span>${ctx.esc(o.name)}</span><button type="button" data-qm-route-remove="${ctx.esc(o.id)}" aria-label="Remove ${ctx.esc(o.name)}">Remove</button></li>`).join('');
  const alternativeRows = result?.alternatives || [];
  const unplaced = result?.unplaced || [];
  const deferred = result?.deferredExitObjectives || [];
  const offers = [...new Set(route.objectives.filter(o => o.status === 'available').map(o => o.quest))];
  const unavailable = (map.extracts || []).filter(e => state.unavailable.has(e.id));
  return `<aside id="qm-route" class="qm-inspector qm-route-panel" aria-label="Raid route"${open ? '' : ' hidden'}>${start}
    <div class="qm-route-body">${modifiers ? '<p>' + ctx.esc(extractReminder(ctx,map)) + '</p>' : ''}<label class="qm-route-field">PMC spawn<select data-qm-route-spawn><option value="">Choose your spawn</option>${options}</select></label>
    <div class="qm-route-actions"><button type="button" data-qm-spawn-pick${spawns.some(validPoint) ? '' : ' disabled'}>${ctx.icon('crosshair',14)} Choose on map</button>${spawn ? guide(ctx,spawn.sourceUrl,'Spawn source') + '<button type="button" data-qm-route-reset>Reset raid</button>' : ''}</div>
    ${spawn && faction === 'scav' ? '<p>Scav exits are shown on the map. <button type="button" data-qm-route-pmc>Show my PMC route</button></p>' : ''}
    ${result?.orderWarning ? '<p>' + ctx.esc(result.orderWarning) + '</p>' : ''}
    ${result ? `<section class="qm-route-stops"><h3>Waypoint order</h3><ol>${stops}</ol><p>Order uses map distance. ${Number.isFinite(result.primary?.distance) ? ctx.esc(result.primary.distance.toLocaleString()) + ' m straight-line estimate. ' : ''}Check entrances, floors and obstacles in raid.</p></section>` : ''}
    ${offers.length ? '<p>Accept before entry · ' + offers.map(q => ctx.esc(q)).join(', ') + '</p>' : ''}
    ${route.hasSaved && !state.manualStops && !route.objectives.length ? '<p>Your saved raid plan has no unfinished playable stops on this map.</p>' : ''}
    ${!state.manualStops && route.objectives.length ? '<small class="qm-route-origin">Stops from ' + (route.fromSweep ? 'your Sweep selection' : route.hasSaved ? 'your saved raid plan' : 'active quests on this map') + '</small>' : ''}
    <details class="qm-route-inputs" ${state.editing ? 'open' : ''}><summary>Objective stops · ${route.objectives.length}</summary>${add}
    ${selected ? '<ul>' + selected + '</ul>' : '<p>Add an objective to include it between your spawn and exit.</p>'}
    ${state.manualStops && (route.fromSweep || route.hasSaved || route.hasActive) ? '<button type="button" data-qm-route-reset-stops>' + (route.fromSweep ? 'Use Sweep selection' : route.hasSaved ? 'Use saved raid plan' : 'Use active objectives') + '</button>' : ''}</details>
    ${unplaced.length ? `<section><h3>Stops outside the route</h3><ul>${unplaced.map(o => '<li><strong>' + ctx.esc(o.name) + '</strong> ' + ctx.esc(o.reason || 'No single surveyed position selected.') + '</li>').join('')}</ul></section>` : ''}
    ${result ? `<section><h3>Destination</h3>${result.primary ? exitCard(ctx,result.primary,true) : '<p>Confirm an exit from your in-game extraction list to set the destination.</p>'}</section>` : ''}
    ${deferred.length ? '<section><h3>Exit objectives outside this route</h3><ul>' + deferred.map(o => '<li>' + ctx.esc(o.name) + ' · ' + ctx.esc(o.reason || 'Requires a different destination or raid.') + '</li>').join('') + '</ul></section>' : ''}
    ${alternativeRows.length ? `<section class="qm-route-alternatives"><button type="button" data-qm-route-fallbacks aria-controls="qm-fallbacks" aria-expanded="${state.alternatives}">${state.alternatives ? 'Hide' : 'Show'} fallback exits · ${alternativeRows.length}</button>
    <div id="qm-fallbacks"${state.alternatives ? '' : ' hidden'}>${state.alternatives ? alternativeRows.map(r => exitCard(ctx,r,false)).join('') : ''}</div></section>` : ''}
    ${spawn && reportable.length ? `<label class="qm-route-field">Use an exit listed in my raid<select data-qm-route-listed><option value="">Choose an in-game exit</option>${reportable.map(e => '<option value="' + ctx.esc(e.id) + '">' + ctx.esc(extractName(e)) + (e.faction === 'scav' ? ' · Friend’s Extract' : '') + '</option>').join('')}</select></label>` : ''}
    ${unavailable.length ? `<details><summary>Marked unavailable · ${unavailable.length}</summary>${unavailable.map(e => `<button type="button" data-qm-route-restore="${ctx.esc(e.id)}">Restore ${ctx.esc(extractName(e))}</button>`).join('')}</details>` : ''}
    </div></aside>`;
}
