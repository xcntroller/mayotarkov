import {hostRequest} from './hosted-profile.js';
import {makeSquadSnapshot, parseSquadSnapshot, compareSquad} from './squad-progress.js';
import {cachedAtlas, loadMaps} from './maps.js';
import {squadProgressOnly} from './squad-preparation.js';

const localKey = 'mayotarkov.squad-local.v1';
const shareKey = 'mayotarkov.squad-sharing.v1';
const invitePattern = /^[A-Za-z0-9_-]{43}$/;
const memberPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxLocal = 24;
const maxFriends = 4;
const maxStorage = 2_000_000;
const scopeOf = ctx => ctx && ctx.mode + '/' + (ctx.mode==='seasonal' ? ctx.data?.source?.season?.id || '' : '');
const scopeOfSnapshot = progress => progress.mode + '/' + (progress.seasonId || '');
const hostStatus = ctx => ctx?.hostedProfile?.status() || {};
const cleanName = (name,max=40) => typeof name === 'string' && name.trim().length>=1 && name.trim().length<=max && name.isWellFormed() && !/[\u0000-\u001f\u007f-\u009f]/.test(name) ? name.trim() : '';
const validScope = scope => typeof scope==='string' && /^(regular\/|pve\/|seasonal\/[A-Za-z0-9_-]{1,100})$/.test(scope);

async function publishRequest(token, method, snapshot) {
  if (globalThis.isSecureContext === false) throw new Error('Open the journal over HTTPS to share progress.');
  const response = await fetch('/api/v2/squad/publish', {
    method, credentials:'same-origin', redirect:'error', cache:'no-store',
    headers:{Authorization:'Bearer '+token,...(snapshot && {'Content-Type':'application/json'})},
    body:snapshot ? JSON.stringify(snapshot) : undefined,
    signal:AbortSignal.timeout(30_000)
  });
  if (!response.ok) {
    const error = new Error('Could not connect the squad invitation.');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export function createSquadClient({
  current=null, changed=()=>{}, storage=()=>globalThis.localStorage,
  api=hostRequest, publish=publishRequest, now=Date.now, atlas=loadMaps
}={}) {
  let local={members:[],selection:{}}, share=null;
  let hostedMembers=[], ownerMessage='', shareMessage='', notice='', roomName=null, roomRevision=null, roomLink='', pendingInvite='';
  let roomChanging=false, reading=null, sending=null, lastFetch=-Infinity, lastSend=-Infinity, ownerEpoch=0;
  let inviteCode='', lastPublished='', lastReceipt=0, lastSuccess=0, forcedPause='';
  let cache;
  const atlasAttempted=new Set();
  let storageWarning='';
  function load() {
    try {
      const value=JSON.parse(storage()?.getItem(localKey) || 'null');
      if (value?.members && Array.isArray(value.members) && value.members.length<=maxLocal) {
        const members=value.members.flatMap(row=>{
          try {
            const snapshot=parseSquadSnapshot(row.snapshot,now());
            return [{id:'local:'+scopeOfSnapshot(snapshot)+'/'+snapshot.name.toLowerCase(),name:snapshot.name,snapshot,receivedAt:snapshot.updatedAt,local:true}];
          } catch { return []; }
        });
        const selection={};
        for (const [scope, ids] of Object.entries(value.selection || {})) {
          if (!validScope(scope) || !Array.isArray(ids)) continue;
          selection[scope]=ids.filter(id=>typeof id==='string' && id.length<=192).slice(0,maxFriends);
        }
        local={members,selection};
      }
      const saved=JSON.parse(storage()?.getItem(shareKey) || 'null');
      if (saved && cleanName(saved.name) && invitePattern.test(saved.token) && validScope(saved.scope)) {
        share={name:saved.name,token:saved.token,scope:saved.scope,paused:saved.paused===true,preparation:saved.preparation===true,...(invitePattern.test(saved.roomInvite || '') && {roomInvite:saved.roomInvite})};
      }
    } catch { storageWarning='Squad settings are unavailable in this browser.'; }
  }
  load();
  function saveLocal() {
    try {
      const text=JSON.stringify(local);
      if (text.length>maxStorage) throw new Error('Storage limit');
      storage().setItem(localKey,text);
      storageWarning='';
      return true;
    } catch {
      storageWarning='Squad settings could not be saved on this device.';
      return false;
    }
  }
  function saveShare(value) {
    try {
      if (value) storage().setItem(shareKey,JSON.stringify(value));
      else storage().removeItem(shareKey);
      storageWarning='';
      return true;
    } catch {
      storageWarning='The sharing preference could not be saved. Check your browser storage.';
      return false;
    }
  }
  function reloadShare() {
    // A guest who pauses or leaves in another tab must stop further publishing.
    try {
      const saved=JSON.parse(storage().getItem(shareKey) || 'null');
      const before=share?.token;
      share=saved && cleanName(saved.name) && invitePattern.test(saved.token) && validScope(saved.scope) ? {name:saved.name,token:saved.token,scope:saved.scope,paused:saved.paused===true,preparation:saved.preparation===true,...(invitePattern.test(saved.roomInvite || '') && {roomInvite:saved.roomInvite})} : null;
      if (share?.token!==before) { lastPublished=''; lastReceipt=0; lastSuccess=0; lastSend=-Infinity; }
      if (share?.token===forcedPause && share) share={...share,paused:true};
    } catch {
      // Failure to read the sharing preference is a reason to pause publishing.
      if (share) share={...share,paused:true};
    }
  }
  function snapshot(ctx) {
    const time=now();
    if (!ctx?.data || !ctx.state) return null;
    const scope=scopeOf(ctx);
    const season=ctx.mode==='seasonal' ? ctx.data.source?.season?.id : undefined;
    const loaded=cachedAtlas(ctx.mode,season);
    if (!ctx.readOnly && !loaded && validScope(scope) && !atlasAttempted.has(scope)) {
      atlasAttempted.add(scope);
      Promise.resolve().then(()=>atlas(ctx.mode,season)).then(()=>{
        if (current && scopeOf(current())!==scope) return;
        cache=null;
        changed();
        // If sharing is enabled, the next poll will include the surveyed maps.
      }).catch(()=>{ /* Native objective map assignments remain usable. */ });
    }
    if (cache?.data===ctx.data && cache?.state===ctx.state && cache.scope===scope && cache.atlas===loaded && cache.readOnly===Boolean(ctx.readOnly) && time-cache.at<30_000) return cache.value;
    let value=null;
    try { value=makeSquadSnapshot(ctx,'You',time,true); } catch { /* Oversized or unavailable catalogues are safe to browse. */ }
    cache={data:ctx.data,state:ctx.state,scope,atlas:loaded,readOnly:Boolean(ctx.readOnly),at:time,value};
    return value;
  }
  function members(ctx) {
    const owner=hostStatus(ctx).authenticated===true;
    const scope=scopeOf(ctx);
    const picks=new Set(local.selection[scope] || []);
    return [...(owner ? hostedMembers : []), ...local.members].map(row => {
      const compatible=Boolean(row.snapshot && scopeOfSnapshot(row.snapshot)===scope);
      return {...row,compatible,selected:compatible && picks.has(row.id)};
    });
  }
  function captureInvite() {
    const hash=globalThis.location?.hash || '';
    const code=/^#squad\?join=([A-Za-z0-9_-]{43})$/.exec(hash)?.[1];
    if (!code) return;
    pendingInvite=code;
    // Fragments are never sent to the server; also remove the token from the
    // displayed location once the local browser has captured it for consent.
    globalThis.history?.replaceState(globalThis.history.state,'','#squad');
  }
  function state(ctx) {
    captureInvite();
    const h=hostStatus(ctx);
    const owner=h.authenticated===true;
    const rows=members(ctx);
    const sameCharacter=Boolean(share && scopeOf(ctx)===share.scope);
    return {
      members:rows, selected:rows.filter(row=>row.selected).map(row=>row.snapshot),
      message:[notice,owner ? ownerMessage : shareMessage, storageWarning].filter(Boolean).join(' '),
      hosted:h.hosted===true, owner,
      sharing:!owner && share ? {name:share.name,scope:share.scope,paused:share.paused,preparation:share.preparation===true,compatible:sameCharacter,receivedAt:lastReceipt || null} : null,
      inviteCode:owner ? inviteCode : '', roomName:owner ? roomName : null, roomLink:owner ? roomLink : '', pendingInvite:!owner && Boolean(pendingInvite)
    };
  }
  function summarize(ctx) {
    const local=snapshot(ctx);
    if (!local) return null;
    const selected=state(ctx).selected;
    return compareSquad(local,selected);
  }
  function setNotice(value) {
    if (notice===value) return;
    notice=value;
    changed();
  }
  function select(ctx,id,checked) {
    const scope=scopeOf(ctx);
    const rows=members(ctx);
    const row=rows.find(row=>row.id===id && row.compatible);
    if (!row || !scope) return false;
    const choices=rows.filter(row=>row.selected).map(row=>row.id);
    if (checked && !choices.includes(id) && choices.length>=maxFriends) {
      setNotice('Choose up to four friends.');
      return false;
    }
    local.selection[scope]=checked ? [...new Set([...choices,id])] : choices.filter(choice=>choice!==id);
    saveLocal();
    notice='';
    changed();
    return true;
  }
  function importProgress(ctx,text) {
    const snapshot=parseSquadSnapshot(text,now());
    const id='local:'+scopeOfSnapshot(snapshot)+'/'+snapshot.name.toLowerCase();
    const previous=local.members.find(row=>row.id===id);
    if (previous && previous.snapshot.updatedAt>snapshot.updatedAt) throw new Error('A newer snapshot is already saved for this friend.');
    if (!previous && local.members.length>=maxLocal) throw new Error('Remove an imported friend before adding another.');
    const replacement={id,name:snapshot.name,snapshot,receivedAt:snapshot.updatedAt,local:true};
    const next=local.members.filter(row=>row.id!==id).concat(replacement);
    if (JSON.stringify({...local,members:next}).length>maxStorage) throw new Error('The saved squad list is too large.');
    local.members=next;
    notice=scopeOfSnapshot(snapshot)===scopeOf(ctx) ? 'Progress imported.' : 'Progress imported for a different game mode or season.';
    saveLocal();
    changed();
    return replacement;
  }
  function removeLocal(ctx,id) {
    local.members=local.members.filter(row=>row.id!==id);
    for (const scope of Object.keys(local.selection)) local.selection[scope]=local.selection[scope].filter(choice=>choice!==id);
    notice='Imported progress removed.';
    saveLocal();
    changed();
  }
  function normalizeHostRows(input) {
    if (!Array.isArray(input) || input.length>24) throw new Error('Unexpected squad member response.');
    return input.map(row=>{
      const name=cleanName(row.name,60);
      if (!name || typeof row.id!=='string' || !memberPattern.test(row.id)) throw new Error('Unexpected squad member response.');
      return {id:row.id,name,snapshot:row.snapshot===null ? null : parseSquadSnapshot(row.snapshot,now()),
        receivedAt:Number.isSafeInteger(row.receivedAt) && row.receivedAt>0 ? row.receivedAt : null,local:false};
    });
  }
  function forgetOwner() {
    if (!hostedMembers.length && !ownerMessage && !inviteCode && !roomName && !roomLink && !reading && lastFetch===-Infinity) return;
    ownerEpoch++;
    reading=null;
    hostedMembers=[];
    ownerMessage='';
    inviteCode='';
    roomName=null; roomRevision=null; roomLink='';
    lastFetch=-Infinity;
    changed();
  }
  async function refresh(ctx, force=false) {
    if (!hostStatus(ctx).authenticated) { forgetOwner(); return; }
    if (roomChanging) return;
    if (reading) return reading;
    if (!force && now()-lastFetch<15_000) return;
    lastFetch=now();
    const epoch=ownerEpoch;
    reading=(async()=>{
      let before=JSON.stringify([hostedMembers,ownerMessage,roomName,roomRevision,roomLink]);
      try {
        const response=await api('/squad/members');
        if (epoch!==ownerEpoch || !hostStatus(current ? current() : ctx).authenticated) return;
        hostedMembers=normalizeHostRows(response.members);
        roomName=cleanName(response.roomName,60) || null;
        const revision=memberPattern.test(response.roomRevision || '') ? response.roomRevision : null;
        if (revision!==roomRevision) roomLink='';
        roomRevision=revision;
        ownerMessage='';
        // Drop revoked hosted selections; keep other game-mode selections.
        const valid=new Set([...hostedMembers,...local.members].map(row=>row.id));
        for (const scope of Object.keys(local.selection)) local.selection[scope]=local.selection[scope].filter(id=>valid.has(id));
      } catch (error) {
        if (epoch!==ownerEpoch) return;
        if (error.status===401 || error.status===403) {
          hostedMembers=[];
          inviteCode=''; roomName=null; roomRevision=null; roomLink='';
        }
        ownerMessage='Could not refresh hosted squad progress.';
      } finally {
        if (epoch===ownerEpoch) {
          reading=null;
          if (before!==JSON.stringify([hostedMembers,ownerMessage,roomName,roomRevision,roomLink])) changed();
        }
      }
    })();
    return reading;
  }
  async function createRoom(ctx,name) {
    if (!hostStatus(ctx).authenticated) throw new Error('Sign in as the host owner to create a squad.');
    if (!cleanName(name,60)) throw new Error('Enter a squad name.');
    if (roomChanging) return;
    roomChanging=true;
    const epoch=ownerEpoch;
    try {
      if (reading) await reading;
      if (epoch!==ownerEpoch || !hostStatus(current() || ctx).authenticated) return;
      const result=await api('/squad/room','POST',{name:name.trim()});
      if (epoch!==ownerEpoch || !hostStatus(current() || ctx).authenticated) return;
      if (!invitePattern.test(result.token) || !cleanName(result.name,60) || !memberPattern.test(result.revision)) throw new Error('The host returned an invalid invitation.');
      roomName=result.name;
      roomRevision=result.revision;
      roomLink=globalThis.location.origin+'/#squad?join='+result.token;
      notice='Invitation link created. Send it privately to your friends.';
      changed();
    } finally { roomChanging=false; }
    await refresh(ctx,true);
  }
  async function revokeRoomInvite(ctx) {
    if (!hostStatus(ctx).authenticated || roomChanging) return;
    roomChanging=true;
    const epoch=ownerEpoch;
    try {
      if (reading) await reading;
      if (epoch!==ownerEpoch || !hostStatus(current() || ctx).authenticated) return;
      await api('/squad/room/invite','DELETE');
      if (epoch!==ownerEpoch || !hostStatus(current() || ctx).authenticated) return;
      roomLink=''; roomRevision=null;
      notice='Invitation link revoked. Existing squad members remain.';
      changed();
    } finally { roomChanging=false; }
    await refresh(ctx,true);
  }
  async function invite(ctx,name) {
    if (!hostStatus(ctx).authenticated) throw new Error('Sign in as host owner to invite friends.');
    const alias=cleanName(name);
    if (!alias) throw new Error('Enter a friend name with 1–40 characters.');
    const epoch=ownerEpoch;
    const result=await api('/squad/members','POST',{name:alias});
    if (epoch!==ownerEpoch || !hostStatus(current ? current() : ctx).authenticated) return;
    if (!invitePattern.test(result.token)) throw new Error('The host returned an invalid invitation.');
    inviteCode=result.token;
    notice='Invitation created. Send the code privately with your journal address.';
    // Show the new invite even if its first list fetch fails.
    hostedMembers=[...hostedMembers.filter(row=>row.id!==result.id),...normalizeHostRows([{...result,snapshot:null,receivedAt:null}])];
    changed();
    await refresh(ctx,true);
  }
  async function revoke(ctx,id) {
    if (!hostStatus(ctx).authenticated || !memberPattern.test(id)) return;
    await api('/squad/members/'+encodeURIComponent(id),'DELETE');
    hostedMembers=hostedMembers.filter(row=>row.id!==id);
    for (const scope of Object.keys(local.selection)) local.selection[scope]=local.selection[scope].filter(choice=>choice!==id);
    saveLocal();
    inviteCode='';
    notice='Invitation revoked.';
    changed();
    await refresh(ctx,true);
  }
  function eligible(ctx,binding) {
    const h=hostStatus(ctx);
    return Boolean(binding && !binding.paused && ctx && !ctx.readOnly && h.hosted===true && h.authenticated===false && scopeOf(ctx)===binding.scope);
  }
  function pauseForOwner() {
    reloadShare();
    if (!share || share.paused) return;
    forcedPause=share.token;
    share={...share,paused:true};
    // Persist the pause before the owner profile can be installed on this
    // browser; other tabs re-read the binding before publishing.
    if (!saveShare(share)) {
      // If quota prevents the write, try removing the credential entirely.
      if (saveShare(null)) share=null;
    }
    shareMessage='Sharing paused because this browser opened the owner journal. Sign out and resume explicitly to share your own character.';
    changed();
  }
  async function send(ctx, binding, force=false) {
    reloadShare();
    if (share?.token!==binding.token || !eligible(ctx,share)) return false;
    const active=current ? current() : ctx;
    if (!eligible(active,share)) return false;
    const time=now();
    if (sending) return sending;
    if (!force && time-lastSend<20_000) return false;
    const base=snapshot(active);
    if (!base) {
      if (!shareMessage) { shareMessage='Progress is unavailable for this character catalogue.'; changed(); }
      return false;
    }
    const candidate={...(binding.preparation ? base : squadProgressOnly(base)),name:binding.name};
    const signature=JSON.stringify({...candidate,updatedAt:0});
    if (!force && signature===lastPublished && time-lastSuccess<5*60_000) return true;
    lastSend=time;
    sending=(async()=>{
      try {
        // Confirm the actual same-origin session. A different browser tab may
        // have just signed into the owner journal while this tab is unaware.
        const role=await api('/status');
        if (role?.authenticated===true) { pauseForOwner(); return false; }
        if (role?.hosted!==true || role.authenticated!==false) throw new Error('Host session unavailable');
        reloadShare();
        const latest=current ? current() : ctx;
        if (share?.token!==binding.token || !eligible(latest,share)) return false;
        const latestBase=snapshot(latest);
        if (!latestBase) throw new Error('Progress unavailable');
        const progress=parseSquadSnapshot({...((share.preparation===true) ? latestBase : squadProgressOnly(latestBase)),name:binding.name,updatedAt:now()},now());
        const roomInvite=share.roomInvite;
        const result=roomInvite ? await api('/squad/join','POST',{invite:roomInvite,token:share.token,snapshot:progress}) : await publish(binding.token,'PUT',progress);
        if (roomInvite && share?.token===binding.token) {
          reloadShare();
          if (share?.token===binding.token) {
            const {roomInvite:_,...joined}=share;
            if (saveShare(joined)) share=joined;
            pendingInvite='';
          }
        }
        if (share?.token!==binding.token) return false;
        lastPublished=JSON.stringify({...progress,updatedAt:0});
        lastSuccess=time;
        const next=Number.isSafeInteger(result.receivedAt) ? result.receivedAt : time;
        if (next!==lastReceipt || shareMessage) {
          lastReceipt=next;
          shareMessage='';
          changed();
        }
        return true;
      } catch (error) {
        if (share?.token!==binding.token) return false;
        if (error.status===403) {
          pauseForOwner();
          return false;
        }
        const next=error.status===401 || error.status===404
          ? 'The squad invitation is no longer accepted. Ask the host owner for a new code.'
          : 'Could not publish squad progress. Sharing will retry while this character is open.';
        const different=shareMessage!==next;
        shareMessage=next;
        if (different) changed();
        return false;
      } finally { sending=null; }
    })();
    return sending;
  }
  function newMemberToken() {
    const bytes=globalThis.crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  }
  async function joinRoom(ctx,name,includePreparation=false) {
    captureInvite();
    if (!pendingInvite) throw new Error('Open the squad invitation link first.');
    return join(ctx,name,newMemberToken(),includePreparation,pendingInvite);
  }
  async function join(ctx,name,token,includePreparation=false,roomInvite='') {
    reloadShare();
    const alias=cleanName(name);
    if (!alias || typeof token!=='string' || !invitePattern.test(token.trim())) throw new Error('Enter a name and a valid invitation code.');
    if (share) throw new Error('Leave your existing squad invitation before joining another.');
    const binding={name:alias,token:token.trim(),scope:scopeOf(ctx),paused:false,preparation:includePreparation===true,...(invitePattern.test(roomInvite) && {roomInvite})};
    if (!validScope(binding.scope) || !eligible(ctx,binding)) throw new Error('Use an active character on the host while signed out of the owner account.');
    share=binding;
    forcedPause='';
    if (!saveShare(binding)) { share=null; changed(); throw new Error('Could not save sharing settings.'); }
    lastPublished=''; lastReceipt=0; lastSuccess=0;
    notice='';
    changed();
    const ok=await send(ctx,binding,true);
    if (!ok && /no longer accepted/.test(shareMessage)) {
      share=null;
      saveShare(null);
      changed();
    }
  }
  async function setPreparation(ctx, enabled) {
    reloadShare();
    if (!share || hostStatus(ctx).authenticated || share.preparation===enabled) return false;
    const next={...share,preparation:enabled===true};
    if (!saveShare(next)) { changed(); return false; }
    share=next;
    notice='Preparation sharing preference updated.';
    changed();
    if (sending) await sending;
    reloadShare();
    const latest=current() || ctx;
    if (eligible(latest,share)) await send(latest,share,true);
    return true;
  }
  function pause(ctx) {
    reloadShare();
    if (!share || hostStatus(ctx).authenticated) return;
    const next={...share,paused:!share.paused};
    if (!next.paused && !eligible(ctx,next)) return;
    if (!saveShare(next)) { changed(); return; }
    share=next;
    if (!next.paused) forcedPause='';
    shareMessage='';
    notice=next.paused ? 'Sharing paused. The host keeps the last published progress.' : '';
    changed();
    if (!next.paused) void send(ctx,next,true);
  }
  async function leave(ctx) {
    reloadShare();
    if (!share || hostStatus(ctx).authenticated) return;
    const binding=share;
    // First stop future sends locally, then revoke the invitation at the host.
    share={...binding,paused:true};
    if (!saveShare(share)) { changed(); return; }
    changed();
    if (sending) await sending;
    try {
      await publish(binding.token,'DELETE');
    } catch(error) {
      if (![401,403,404].includes(error.status)) {
        shareMessage='Could not revoke sharing. It is paused locally; reconnect and retry Leave.';
        changed();
        return;
      }
    }
    if (share?.token!==binding.token) return;
    if (!saveShare(null)) { changed(); return; }
    share=null;
    forcedPause='';
    shareMessage=''; notice='Sharing stopped and the invitation revoked.';
    lastReceipt=0; lastPublished=''; lastSuccess=0;
    changed();
  }
  function tick(ctx) {
    if (!ctx) return;
    if (hostStatus(ctx).authenticated) return pauseForOwner();
    forgetOwner();
    const previous=JSON.stringify(share);
    reloadShare();
    if (previous!==JSON.stringify(share)) changed();
    if (eligible(ctx,share)) void send(ctx,share);
  }
  return {state,snapshot,summarize,select,importProgress,removeLocal,refresh,createRoom,revokeRoomInvite,invite,revoke,join,joinRoom,setPreparation,pause,leave,tick,pauseForOwner,
    dismissInvite(){ inviteCode=''; changed(); }};
}
