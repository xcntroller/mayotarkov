import { MODES } from './modes.js';

// Each row is a recording, optionally covering several openings. Linked entrances share
// one room ID. Map variants and different character/season saves have separate histories.
const token = /^[a-z0-9_-]{1,100}$/i;
const validRoom = value => {
  if (typeof value !== 'string') return false;
  const [map,keys,extra]=value.split('/');
  return extra===undefined && token.test(map) && Boolean(keys) &&
    (keys.startsWith('~') ? canReportUnlistedLock(keys.slice(1)) : keys.split('+').every(id=>token.test(id)));
};
export const keyLootRoomId = (mapId,keys) => mapId+'/'+[...new Set(keys)].sort().join('+');
// These item definitions name a particular room or safe, but the atlas supplies no map.
const unlistedLocks = new Set([
  '63a39ddda3a2b32b5f6e007a', // Apartment locked room safe
  '63a39e6acd6db0635c1975fe', // Housing office first floor safe
  '63a39e5b234195315d4020bf', // Housing office second floor safe
  '6582dc63cafcd9485374dbc5', // Unity Credit Bank archive room
]);
export const canReportUnlistedLock = id => unlistedLocks.has(id);
export const reportedLootRoomId = (mapId,keyId) => mapId+'/~'+keyId;

export function playerReportedRooms(history,maps) {
  const layouts=new Map(maps.map(m=>[m.id,m]));
  const targets=new Map();
  for (const [id,report] of history) {
    const [mapId,room]=id.split('/');
    const map=layouts.get(mapId);
    if (!map || !room.startsWith('~')) continue;
    const key=room.slice(1);
    if (!canReportUnlistedLock(key)) continue;
    if (!targets.has(key)) targets.set(key,[]);
    targets.get(key).push({id,map:map.name,name:'Player-reported opening',reported:true,history:report,net:null,
      netReason:'The map comes from your entry. The lock and its access costs are unverified.'});
  }
  return targets;
}
export const maxExactInput = Number.MAX_SAFE_INTEGER;
export const validLootAmount = gross => Number.isSafeInteger(gross) && gross>=0;
export const validLootOpenings = openings => Number.isSafeInteger(openings) && openings>0;
function validScope(mode,seasonId) {
  return Object.hasOwn(MODES,mode) && (mode!=='seasonal' || typeof seasonId==='string' && token.test(seasonId));
}

export function normalizeKeyLootRuns(raw,mode,seasonId) {
  if (!Array.isArray(raw) || !validScope(mode,seasonId)) return [];
  const ids=new Set(), runs=[];
  for (const row of raw) {
    if (!row || row.mode!==mode || (mode==='seasonal' ? row.seasonId!==seasonId : row.seasonId!=null)
      || typeof row.id!=='string' || !token.test(row.id) || ids.has(row.id) || !validRoom(row.room)
      || !Number.isSafeInteger(row.at) || row.at<=0 || row.at>8.64e15
      || !validLootAmount(row.gross) || !validLootOpenings(row.openings)) continue;
    const [map,keys]=row.room.split('/');
    runs.push({id:row.id,room:keyLootRoomId(map,keys.split('+')),mode,...(mode==='seasonal' && {seasonId}),at:row.at,gross:row.gross,openings:row.openings});
    ids.add(row.id);
  }
  return runs;
}

const exactSum=(left,right)=>typeof left==='bigint' || !Number.isSafeInteger(left+right) ? BigInt(left)+BigInt(right) : left+right;
export function keyLootHistory(raw,mode,seasonId) {
  const groups=new Map();
  for (const run of normalizeKeyLootRuns(raw,mode,seasonId)) {
    if (!groups.has(run.room)) groups.set(run.room,{runs:[],gross:0,openings:0});
    const group=groups.get(run.room);
    group.runs.push(run);
    group.gross=exactSum(group.gross,run.gross);
    group.openings=exactSum(group.openings,run.openings);
  }
  for (const group of groups.values()) {
    group.mean=Number(group.gross)/Number(group.openings);
    group.runs.sort((a,b)=>b.at-a.at || b.id.localeCompare(a.id));
  }
  return groups;
}

// Called inside ctx.update(latest => ...), including when the app serializes writes
// from other tabs. Edits compare the originally displayed amounts to the latest row.
export function changeKeyLootRun(latest,mode,seasonId,change) {
  if (!validScope(mode,seasonId) || !change || !validRoom(change.room)) return null;
  const target=change.room.split('/')[1];
  const runs=normalizeKeyLootRuns(latest.keyLootRuns,mode,seasonId);
  const index=runs.findIndex(run=>run.id===change.id);
  if (change.type==='add') {
    if (index!==-1) return null;
    const row=normalizeKeyLootRuns([{...change,mode,...(mode==='seasonal' && {seasonId})}],mode,seasonId)[0];
    return row ? {keyLootRuns:[...runs,row]} : null;
  }
  const old=runs[index];
  if (!old || old.room!==(change.previousRoom || change.room) || old.openings!==change.previousOpenings || old.gross!==change.previousGross) return null;
  if (old.room!==change.room && (change.type!=='edit' || !target.startsWith('~') || old.room.split('/')[1]!==target)) return null;
  if (change.type==='delete') runs.splice(index,1);
  else if (change.type==='edit' && validLootAmount(change.gross) && validLootOpenings(change.openings)) {
    runs[index]={...old,room:change.room,gross:change.gross,openings:change.openings};
  } else return null;
  return {keyLootRuns:runs};
}

export function roomJournals(item,locations,reference,info,history) {
  const targets=[];
  const nonLootAccess=['Passage','Alternate passage','Story intercom','Access tool','Hazard tool'].includes(reference?.kind);
  if (reference?.inactive || nonLootAccess && (!info || info.entryOnly)) return targets;
  function add(map,keys,name,infoForRoom) {
    if (!map.id) return;
    const id=keyLootRoomId(map.id,keys), report=history.get(id);
    const cost=infoForRoom?.personalCost;
    targets.push({id,map:map.name,name,history:report,matched:Boolean(infoForRoom),netReason:infoForRoom?.personalCostCaveat,
      net:report && Number.isFinite(cost) ? report.mean-cost : null});
  }
  for (const map of locations) {
    if (info && map.id && map.id===info.mapId) {
      const room=info.room;
      add(map,room.keys,room.name,info);
      if (room.extraAccess?.[item.id]) add(map,[item.id],'Other utility rooms · excludes '+room.name,null);
    } else if (map.locks.length || reference?.map===map.name && ['Cash registers','Safe','Stash','Vehicle'].includes(reference.kind)) {
      add(map,[item.id],item.name,null);
    }
  }
  return targets;
}

export const personalLootOrder = order => order==='personal' || order==='personal-net';
export function personalRoomRows(rows,order) {
  const grouped=new Map();
  for (const row of rows) for (const target of row.journals) {
    if (!target.history) continue;
    // Keep an owned entrance or the best accessible, fully priced missing route.
    // The report remains a single sample even when several keys enter the room.
    const existing=grouped.get(target.id);
    const priority=c=>[c.owned ? 0:1,c.gates.length ? 1:0,c.room?.cheaper ? 1:0,c.buyIn ?? Infinity];
    if (existing) {
      const a=priority(row),b=priority(existing),i=a.findIndex((v,i)=>v!==b[i]);
      if (i===-1 || a[i]>=b[i]) continue;
    }
    grouped.set(target.id,{...row,room:target.matched ? row.room : null,personal:target,journals:[target],listId:'journal:'+target.id});
  }
  const value=r=>order==='personal-net' ? r.personal.net ?? -Infinity : r.personal.history.mean;
  return [...grouped.values()].sort((a,b)=>value(b)-value(a) || Number(b.personal.history.openings)-Number(a.personal.history.openings) || a.item.name.localeCompare(b.item.name));
}
