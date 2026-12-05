import { preparationForPlan, squadProgressOnly } from './squad-preparation.js';
import { currentQuest } from './event-catalog.js';
import { objectiveDone } from './objective-progress.js';
import { countsForProgress } from './quest-labels.js';
import { storyStepAvailability } from './story-steps.js';
import * as sweep from './sweep.js';

export const SQUAD_SNAPSHOT_BYTES = 512 * 1024;
export const SQUAD_MAX_FRIENDS = 4;
const format = 'mayotarkov-squad-progress';
const version = 1;
const modes = new Set(['regular','pve','seasonal']);
const fields = ['format','version','name','mode','seasonId','updatedAt','completed','total','ready','raids'];
const encoder = new TextEncoder();
const readyStatus = status => status === 'active' || status === 'available';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id) &&
  id !== 'prototype' && !Object.hasOwn(Object.prototype,id);
const validLabel = (value,max) => typeof value === 'string' && value.length > 0 && value.length <= max &&
  value.trim() === value && value.isWellFormed() && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
const exact = (object,keys) => object && typeof object === 'object' && !Array.isArray(object) &&
  Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object,key));
const count = (value,max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const refKey = (q,o) => q + '/' + o;

function invalid(reason) {
  throw new TypeError('Invalid squad snapshot: ' + reason);
}

// A share is a bounded, purpose-specific document. No character backup fields,
// arbitrary extensions or private profile identifiers are accepted.
export function parseSquadSnapshot(input, now = Date.now()) {
  let snapshot;
  try {
    const text = typeof input === 'string' ? input : JSON.stringify(input);
    if (!text || text.length > SQUAD_SNAPSHOT_BYTES || encoder.encode(text).byteLength > SQUAD_SNAPSHOT_BYTES) {
      invalid('the shared text is too large or empty');
    }
    snapshot = JSON.parse(text);
  } catch (error) {
    if (error instanceof TypeError && error.message.startsWith('Invalid squad snapshot:')) throw error;
    invalid('the shared text is not a progress document');
  }
  if (!exact(snapshot,snapshot?.version===2 ? [...fields,'keyring'] : fields) || snapshot.format !== format || ![version,2].includes(snapshot.version) ||
      !validLabel(snapshot.name,40) || !modes.has(snapshot.mode) ||
      (snapshot.mode === 'seasonal' ? !validId(snapshot.seasonId) : snapshot.seasonId !== null) ||
      !Number.isSafeInteger(snapshot.updatedAt) || snapshot.updatedAt <= 0 ||
      snapshot.updatedAt > Math.min(8640000000000000, now + 300000) ||
      !count(snapshot.total,5000) || !count(snapshot.completed,snapshot.total)) invalid('unsupported identity or counts');

  if (!Array.isArray(snapshot.ready) || snapshot.ready.length > Math.min(1000,snapshot.total-snapshot.completed) ||
      !Array.isArray(snapshot.raids) || snapshot.raids.length > 200) invalid('unsupported task or raid list');
  if (snapshot.version===2 && (!Array.isArray(snapshot.keyring) || snapshot.keyring.length>512 || !snapshot.keyring.every(validId) || new Set(snapshot.keyring).size!==snapshot.keyring.length)) invalid('invalid keyring');
  const ready = new Map();
  for (const row of snapshot.ready) {
    if (!exact(row,['questId','objectives']) || !validId(row.questId) || ready.has(row.questId) ||
        !Array.isArray(row.objectives) || row.objectives.length > 100 ||
        !row.objectives.every(validId) || new Set(row.objectives).size !== row.objectives.length) invalid('an invalid task');
    ready.set(row.questId,new Set(row.objectives));
  }
  for (const raid of snapshot.raids) {
    if (!exact(raid,snapshot.version === 2 ? ['map','objectives','windows','preparation'] : ['map','objectives','windows']) || !validLabel(raid.map,80) ||
        !Array.isArray(raid.objectives) || raid.objectives.length < 1 || raid.objectives.length > 500 ||
        !Array.isArray(raid.windows) || raid.windows.length < 1 || raid.windows.length > 24) invalid('an invalid raid plan');
    if (snapshot.version === 2) validatePreparation(raid.preparation);
    const refs = new Set();
    for (const ref of raid.objectives) {
      if (!Array.isArray(ref) || ref.length !== 2 || !ref.every(validId) ||
          !ready.get(ref[0])?.has(ref[1]) || refs.has(refKey(...ref))) invalid('an invalid raid objective');
      refs.add(refKey(...ref));
    }
    let end = 0;
    for (const span of raid.windows) {
      if (!Array.isArray(span) || span.length !== 2 || !span.every(Number.isFinite) ||
          span[0] < end || span[0] >= span[1] || span[1] > 24) invalid('an invalid raid time window');
      end = span[1];
    }
  }
  return snapshot;
}

function validatePreparation(prep) {
  const require = condition => { if (!condition) invalid('invalid raid preparation'); };
  const list = (value,max) => Array.isArray(value) && value.length <= max;
  const itemIDs = value => list(value,256) && value.length > 0 && value.every(validId) && new Set(value).size === value.length;
  const note = value => value === '' || validLabel(value,160);
  require(exact(prep,['keys','supplies','equipment']) && list(prep.keys,128) && list(prep.supplies,128) && list(prep.equipment,3));
  for (const key of prep.keys) {
    require(exact(key,['kind','ids','note']) && ['door','optional','reference','entry','extract'].includes(key.kind) &&
      itemIDs(key.ids) && note(key.note));
  }
  for (const supply of prep.supplies) {
    require(exact(supply,['kind','ids','label','count','unit','unlisted','rules']) && ['bring','collect'].includes(supply.kind) &&
      (itemIDs(supply.ids) || Array.isArray(supply.ids) && !supply.ids.length && validLabel(supply.label,160)) && note(supply.label) &&
      count(supply.count,1_000_000) && ['units','uses','reusable'].includes(supply.unit) && typeof supply.unlisted==='boolean' &&
      list(supply.rules,16) && supply.rules.every(rule=>validLabel(rule,160)));
  }
  const axes = new Set();
  for (const row of prep.equipment) {
    require(exact(row,['axis','kits']) && ['weapon','outfit','mods'].includes(row.axis) && !axes.has(row.axis) &&
      list(row.kits,256) && row.kits.length>0 && row.kits.every(itemIDs));
    axes.add(row.axis);
  }
}

export function makeSquadSnapshot(ctx, name, now = Date.now(), includePreparation = false) {
  const alias = typeof name === 'string' ? name.trim() : name;
  if (!validLabel(alias,40)) invalid('choose a display name of 1–40 characters');
  const {data,state,availability,mode,readOnly} = ctx;
  const seasonId = mode === 'seasonal' ? data.source?.season?.id : null;
  if (!modes.has(mode) || (mode === 'seasonal' && !validId(seasonId)) || data.source?.mode && data.source.mode !== mode) {
    invalid('the selected character catalogue is unavailable');
  }
  let completed = 0, total = 0;
  const ready = [];
  for (const quest of data.quests) {
    if (!currentQuest(quest,data,now)) continue;
    const result = availability.get(quest.id);
    if (!result || !countsForProgress(result.status)) continue;
    total++;
    if (result.status === 'completed') completed++;
    if (readOnly || !readyStatus(result.status)) continue;
    const story = quest.kind === 'story' ? storyStepAvailability(quest,state,result) : null;
    const objectives = (quest.objectives || []).filter(objective => validId(objective.id) &&
      objective.type !== 'section' && !objectiveDone(state,quest.id,objective,quest.kind) &&
      (!story || story.get(objective.id)?.available) &&
      (!objective.optional || story?.get(objective.id)?.requiredOnPath));
    ready.push({questId:quest.id,objectives:objectives.map(objective => objective.id)});
  }
  const raids = [];
  const items = includePreparation ? new Map((data.items || []).map(item=>[item.id,item])) : null;
  if (!readOnly) {
    // A private pinned unlock goal should not bias the shared squad ranking.
    const planner = Object.create(ctx);
    planner.state = {...state,unlockGoal:null};
    const model = sweep.planSweep(planner,true);
    const eligible = new Set(ready.flatMap(row => row.objectives.map(id => refKey(row.questId,id))));
    const seen = new Set();
    const safe = [...model.plans,...[...model.alternatives.values()].flat()];
    for (const plan of safe) {
      if (plan.risks?.length) continue;
      const windows = sweep.sweepTimeSpans(plan.rows,plan);
      const objectives = plan.rows.map(row => [row.q.id,row.o.id]).filter(ref => eligible.has(refKey(...ref)));
      if (!windows.length || !objectives.length) continue;
      objectives.sort((a,b) => refKey(...a).localeCompare(refKey(...b)));
      const signature = JSON.stringify([plan.map,objectives,windows]);
      if (seen.has(signature)) continue;
      seen.add(signature);
      raids.push({map:plan.map,objectives,windows,...(includePreparation && {preparation:preparationForPlan(ctx,plan,items)})});
    }
  }
  const requiredKeys = new Set(raids.flatMap(raid=>raid.preparation?.keys.flatMap(key=>key.ids) || []));
  const keyring = includePreparation ? [...new Set(state.ownedKeys || [])].filter(id=>validId(id) && (requiredKeys.has(id) || items.get(id)?.types?.includes('keys'))) : [];
  const result={format,version:includePreparation ? 2 : version,name:alias,mode,seasonId,updatedAt:now,completed,total,ready,raids,...(includePreparation && {keyring})};
  // A large catalogue must still support basic progress exchange.
  try { return parseSquadSnapshot(result,now); }
  catch (error) {
    if (!includePreparation) throw error;
    return parseSquadSnapshot(squadProgressOnly(result),now);
  }
}

export function sameSquadScope(a,b) {
  return a.mode === b.mode && a.seasonId === b.seasonId;
}

const intersect = (a,b) => new Set([...a].filter(value => b.has(value)));
const overlap = (windows,hour) => windows.some(([a,b]) => a <= hour && hour < b);

function raidOptions(snapshot, commonQuestIds, commonRefs) {
  const maps = new Map();
  for (const [index,raid] of snapshot.raids.entries()) {
    const quests = new Set(raid.objectives.map(([q]) => q).filter(q => commonQuestIds.has(q)));
    if (!quests.size) continue;
    const refs = new Set(raid.objectives.map(ref => refKey(...ref)).filter(ref => commonRefs.has(ref)));
    if (!maps.has(raid.map)) maps.set(raid.map,[]);
    maps.get(raid.map).push({quests,refs,windows:raid.windows,planIndices:[index]});
  }
  return maps;
}

const better = (a,b) => a.quests.size - b.quests.size || a.refs.size - b.refs.size;
const signatureFor = option => JSON.stringify([[...option.quests].sort(),[...option.refs].sort()]);
const maxWork = 40000;
const maxStates = 512;

function commonMap(map, players, work) {
  const bounds = [...new Set(players.flatMap(plans => plans.flatMap(plan => plan.windows.flat())))].sort((a,b) => a-b);
  let best = null;
  const timeChecks = players.flatMap(plans => plans).reduce((total,plan) => total + plan.windows.length,0);
  for (let i=0; i<bounds.length-1 && !work.limited; i++) {
    const start = bounds[i], end = bounds[i+1];
    work.count += timeChecks;
    if (work.count > maxWork) { work.limited = true; break; }
    const choices = players.map(plans => plans.filter(plan => overlap(plan.windows,start)));
    if (choices.some(options => !options.length)) continue;
    // The sets get smaller as each player is added. Deduplicating intersections
    // avoids repeatedly exploring identical feasible combinations.
    let possibilities = choices[0];
    for (const options of choices.slice(1)) {
      const combined = new Map();
      for (const candidate of possibilities) {
        for (const option of options) {
          if (++work.count > maxWork) { work.limited = true; break; }
          const quests = intersect(candidate.quests,option.quests);
          if (!quests.size) continue;
          const result = {quests,refs:intersect(candidate.refs,option.refs),planIndices:[...candidate.planIndices,...option.planIndices]};
          combined.set(signatureFor(result),result);
          if (combined.size > maxStates) { work.limited = true; break; }
        }
        if (work.limited) break;
      }
      if (work.limited) break;
      possibilities = [...combined.values()];
      if (!possibilities.length) break;
    }
    if (work.limited) break;
    const strongest = possibilities.reduce((winner,option) => !winner || better(option,winner)>0 ? option : winner,null);
    if (!strongest) continue;
    if (!best || better(strongest,best)>0) {
      best = {...strongest,map,windows:[[start,end]],preparationWindows:[[start,end]]};
    } else if (signatureFor(strongest) === signatureFor(best)) {
      if (best.windows.at(-1)[1] === start) best.windows.at(-1)[1] = end;
      else best.windows.push([start,end]);
      if (strongest.planIndices.every((index,i)=>index===best.planIndices[i])) {
        if (best.preparationWindows.at(-1)[1] === start) best.preparationWindows.at(-1)[1] = end;
        else best.preparationWindows.push([start,end]);
      }
    }
  }
  return best;
}

// Each participant has their own consistent equipment/quest plan. Only common
// tasks within an overlapping game-time interval count for the squad ranking.
// Task and exact objective intersection are separate because a friend may be
// working on a different step of the same task. Time and map agreement alone
// cannot establish a shared extraction, inventory or gear setup.
export function compareSquad(local, friends = [], {includePreparation=false} = {}) {
  if (!Array.isArray(friends) || friends.length > SQUAD_MAX_FRIENDS) throw new RangeError('Choose at most four friends for a raid.');
  const owner = parseSquadSnapshot(local);
  const members = friends.map(snapshot => parseSquadSnapshot(snapshot));
  const compatible = members.filter(member => sameSquadScope(owner,member));
  const party = [owner,...compatible];
  const eligible = party.map(member => new Set(member.ready.map(row => row.questId)));
  const refs = party.map(member => new Set(member.ready.flatMap(row => row.objectives.map(id => refKey(row.questId,id)))));
  const commonQuests = eligible.reduce(intersect);
  const commonRefs = refs.reduce(intersect);
  const players = party.map(member => raidOptions(member,commonQuests,commonRefs));
  const maps = [...players[0].keys()].filter(map => players.every(member => member.has(map))).sort();
  const work = {count:0,limited:false};
  const matched = [];
  for (const map of maps) {
    const result = commonMap(map,players.map(member => member.get(map)),work);
    if (result) matched.push(result);
    if (work.limited) break;
  }
  const splitRef = key => key.split('/');
  return {
    commonQuests:[...commonQuests].sort(),
    commonObjectives:[...commonRefs].sort().map(splitRef),
    maps:matched.sort((a,b) => better(b,a) || a.map.localeCompare(b.map)).map(row =>
      ({map:row.map,questIds:[...row.quests].sort(),objectives:[...row.refs].sort().map(splitRef),windows:row.windows,
          ...(includePreparation && {preparationWindows:row.preparationWindows,members:party.map((member,index)=>({
            name:member.name,keyring:member.keyring || [],objectives:member.raids[row.planIndices[index]].objectives,
            preparation:member.raids[row.planIndices[index]].preparation || null
          }))})})),
    incompatible:members.length-compatible.length,
    limited:work.limited
  };
}
