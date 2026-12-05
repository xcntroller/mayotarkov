import { MODES } from './modes.js';

const endpoint = 'http://127.0.0.1:43129/api/v1';
const prefix = 'mayotarkov.companion.api.v1.';
const ackPrefix = 'mayotarkov.companion.ack.v1.';
const codeAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const codeLifetime = 5 * 60_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const validRevision = n => Number.isSafeInteger(n) && n >= 0;
const unavailable = 'Open Same-PC pairing in the desktop app and check that its site address matches this journal. Allow local-device access if prompted. Open the journal in its own tab if it is embedded.';
const idle = () => ({phase:'unpaired',paired:false,streamId:'',characterKey:'',lastAt:0,pending:0,message:''});

function scopeOf(ctx) {
  if (!ctx?.characterKey || !Object.hasOwn(MODES,ctx.mode)) return null;
  const seasonId = ctx.data?.source?.season?.id || null;
  if ((ctx.mode === 'seasonal') !== Boolean(seasonId)) return null;
  return {key:ctx.characterKey,mode:ctx.mode,seasonId,streamId:ctx.state?.companionStreamId || ''};
}
const same = (a,b) => Boolean(a && b && a.streamId === b.streamId && a.mode === b.mode && a.seasonId === b.seasonId);
const sameScope = (a,b) => same(a,b) && a.key === b.key;
const nativeScope = ({streamId,mode,seasonId}) => ({streamId,mode,seasonId});

class HttpError extends Error {
  constructor(status,code) { super(code); this.status=status; }
}
async function request(fetcher,scopeSignal,path,method,token,body) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (scopeSignal.aborted) abort();
  scopeSignal.addEventListener('abort',abort,{once:true});
  const timer = setTimeout(abort,20_000);
  try {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetcher(endpoint + path,{method,headers,body,signal:controller.signal,
      credentials:'omit',mode:'cors',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new HttpError(response.status,error?.error || '');
    }
    return await response.json();
  } finally { clearTimeout(timer); scopeSignal.removeEventListener('abort',abort); }
}

// The journal owns the stream identity. This origin stores only the device
// grant and its last accepted snapshot digest, separately for each character.
export function createCompanionApi({current,latest=current,snapshot,receive,acknowledged,changed,fetcher=(...args)=>fetch(...args),
  storage=()=>globalThis.localStorage,schedule=setTimeout,cancel=clearTimeout,now=Date.now}) {
  let session, timer, display=idle(), pairing, issued, serial=0;
  const activeCode=()=>issued?.expiresAt > now() && issued.key === scopeOf(current())?.key ? issued.code : '';
  const status=()=>({...display,siteCode:activeCode()});
  function paint(fields) { display={...display,...fields}; changed?.(status()); }
  function stored(scope) {
    try {
      const value=JSON.parse(storage().getItem(prefix + scope.key));
      return same(scope,value) && uuid.test(value.streamId) && typeof value.token === 'string' && value.token ? value : null;
    } catch { return null; }
  }
  function save(scope,value) { storage().setItem(prefix + scope.key,JSON.stringify(value)); }
  // Recording a separate key per durable batch prevents concurrent tabs from
  // overwriting each other's acknowledgements. Re-pairing starts a new grant.
  function pendingAckIds(s) {
    const db=storage(), ids=[], start=ackPrefix+s.grantId+'.';
    for (let n=0;n<db.length;n++) {
      const key=db.key(n);
      if (key?.startsWith(start) && uuid.test(key.slice(start.length))) ids.push(key.slice(start.length));
    }
    return ids;
  }
  function markAck(s,id,done) {
    const key=ackPrefix+s.grantId+'.'+id;
    try {
      if (done) storage().removeItem(key);
      else storage().setItem(key,'1');
    } catch { throw new HttpError(507,'browser_storage'); }
  }
  function revokeStored(scope,token) {
    const grant=stored(scope);
    if (grant?.token !== token) return;
    storage().removeItem(prefix + scope.key);
    for (const id of pendingAckIds(grant)) markAck(grant,id,true);
  }
  function stop() {
    cancel(timer); timer=null;
    session?.controller.abort(); session=null;
    pairing?.abort(); pairing=null;
    serial++;
  }
  function suspend() { stop(); issued=null; display=idle(); changed?.(status()); }
  function live(s) {
    return session === s && sameScope(s,scopeOf(current())) && stored(s)?.token === s.token;
  }
  function later(s,delay) {
    if (!live(s)) return;
    cancel(timer);
    timer=schedule(()=>{ timer=null; void pollNow(); },delay);
    timer?.unref?.();
  }
  function start(scope,grant) {
    session={...scope,token:grant.token,grantId:grant.grantId,controller:new AbortController(),dirty:true,busy:false,retry:0,again:false};
    paint({...idle(),phase:'connecting',paired:true,streamId:scope.streamId,characterKey:scope.key});
  }
  function activate() {
    const scope = scopeOf(current());
    if (!scope) { suspend(); return; }
    const grant = stored(scope);
    if (session && sameScope(session,scope) && session.token === grant?.token) {
      if (!session.busy) later(session,0);
      return;
    }
    if (pairing) return;
    stop();
    if (!grant) { paint({...idle(),characterKey:scope.key}); return; }
    start(scope,grant);
    later(session,0);
  }
  function queue() {
    if (!session || !live(session)) { if (!pairing) activate(); return; }
    session.dirty=true;
    if (!session.busy) later(session,350);
  }

  function issueCode() {
    const ctx=current(), scope=scopeOf(ctx);
    if (!scope || pairing || session) return;
    if (ctx.readOnly) {
      paint({message:'Switch to an active character to create a pairing code.'});
      return;
    }
    if (globalThis.isSecureContext === false) {
      paint({message:'Open this journal over HTTPS to create a pairing code.'});
      return;
    }
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    const code=Array.from(bytes,byte=>codeAlphabet[byte & 31]).join('');
    issued={key:scope.key,code,expiresAt:now()+codeLifetime};
    paint({message:''});
  }
  async function pairIssuedCode() {
    const code=activeCode();
    if (code) return pair(code);
    paint({message:'The site pairing code expired. Get a new code and enter it in the desktop companion.'});
    return false;
  }
  async function pair(rawCode) {
    if (pairing || session) return false;
    const before=scopeOf(current()), code=String(rawCode || '').replace(/[\s-]/g,'').toUpperCase();
    if (!before) return false;
    if (!/^[A-Z2-7]{16}$/.test(code)) { paint({message:'Enter the 16-character code from the desktop app.'}); return false; }
    if (!uuid.test(before.streamId) && current().readOnly) {
      paint({message:'This archived journal is read-only. Switch to an active character to create a connection.'});
      return false;
    }
    const controller=new AbortController();
    pairing=controller;
    paint({phase:'pairing',message:'Connecting to the desktop companion…'});
    let authorized;
    try {
      const id=uuid.test(before.streamId) ? before.streamId : await current().ensureCompanionStream();
      const scope=scopeOf(current());
      if (pairing !== controller || !scope || scope.key !== before.key || scope.mode !== before.mode || scope.seasonId !== before.seasonId || scope.streamId !== id || !uuid.test(id)) {
        if (pairing === controller) paint({phase:'unpaired',message:'Save this character in your browser before pairing.'});
        return false;
      }
      const result=await request(fetcher,controller.signal,'/pair','POST',null,JSON.stringify({code,...nativeScope(scope)}));
      if (!same(scope,result) || !validRevision(result.revision) || typeof result.token !== 'string' || !result.token) throw new Error('Invalid pairing response');
      authorized=result.token;
      if (pairing !== controller || !sameScope(scope,scopeOf(current()))) return false;
      const grant={...nativeScope(scope),token:result.token,grantId:crypto.randomUUID()};
      try { save(scope,grant); }
      catch { paint({phase:'unpaired',message:'Allow this site to save journal data before pairing.'}); return false; }
      authorized=null;
      pairing=null;
      issued=null;
      start(scope,grant);
      await pollNow();
      return session?.token === result.token;
    } catch(error) {
      if (pairing === controller) paint({phase:'unpaired',message:error.status===429 ? 'Too many attempts. Wait for a new code in the desktop app.'
        : [400,401,403,410].includes(error.status) ? 'Pairing was declined. Check the code and site address in Same-PC pairing, then try again.' : unavailable});
      return false;
    } finally {
      if (pairing === controller) pairing=null;
      if (authorized) void request(fetcher,new AbortController().signal,'/pair','DELETE',authorized).catch(()=>{});
    }
  }

  async function push(s,remote) {
    if (!s.dirty) return true;
    s.dirty=false;
    const ctx=await latest();
    if (!live(s) || !sameScope(s,scopeOf(ctx))) { s.dirty=true; return false; }
    const item=await snapshot(ctx);
    s.expiresAt=item.expiresAt;
    if (!live(s) || s.dirty) return false;
    const grant=stored(s);
    if (grant.revision === remote.revision && grant.digest === item.revision) return true;
    const contents=item.json ?? JSON.stringify(item.pack);
    const reply=await request(fetcher,s.controller.signal,'/profile','PUT',s.token,'{"baseRevision":'+remote.revision+',"pack":'+contents+'}');
    if (!live(s)) return false;
    if (!validRevision(reply?.revision) || reply.revision < remote.revision) throw new Error('Invalid profile revision');
    // Another tab can finish a newer CAS between our response and this write.
    const saved=stored(s);
    if (!validRevision(saved.revision) || saved.revision <= reply.revision) {
      try { save(s,{...saved,revision:reply.revision,digest:item.revision}); }
      catch { throw new HttpError(507,'browser_storage'); }
    }
    return true;
  }
  async function consume(s,remote) {
    const durable=new Set(pendingAckIds(s));
    let note='';
    for (const batch of remote.batches) {
      if (!live(s)) return;
      if (!uuid.test(batch?.id) || !batch.inbox) { note='The desktop sent an unreadable batch. Check Game logs in the companion.'; continue; }
      if (durable.has(batch.id)) continue;
      try {
        const result=await receive(batch.inbox,{ctx:current(),batchId:batch.id,streamId:s.streamId,eftProfile:remote.eftProfile,isCurrent:()=>live(s)});
        if (!live(s)) return;
        if (result === true || result?.acked === true) {
          markAck(s,batch.id,false); durable.add(batch.id);
        }
        else note ||= result?.message || (current()?.readOnly ? 'This journal is read-only. Pending changes stay on the desktop.' : 'Review pending quest updates for this character.');
      } catch {
        note ||= 'Quest updates are still on the desktop. Check this character and retry.';
      }
    }
    const ack=[...durable].slice(0,100);
    if (ack.length) {
      const confirmed=await request(fetcher,s.controller.signal,'/ack','POST',s.token,JSON.stringify({batchIds:ack}));
      if (confirmed?.ok !== true) throw new Error('Unconfirmed receipt acknowledgement');
      for (const id of ack) {
        if (!live(s)) return;
        if (acknowledged) await acknowledged(id,{ctx:current(),batchId:id,streamId:s.streamId,eftProfile:remote.eftProfile,isCurrent:()=>live(s)});
        if (!live(s)) return;
        markAck(s,id,true);
      }
    }
    if (!live(s)) return;
    const pending=remote.batches.filter(b=>!durable.has(b.id)).length;
    paint({phase:pending ? 'attention' : 'connected',pending,message:note,lastAt:now()});
    // A successful batch may expose more than the server's first response page.
    if (ack.length) s.again=true;
  }
  async function pollNow() {
    const s=session;
    if (!s || !live(s)) return;
    if (s.busy) { s.again=true; return s.busy; }
    cancel(timer); timer=null;
    s.busy=(async()=>{
      try {
        const journal=await latest();
        if (!live(s)) return;
        if (!sameScope(s,scopeOf(journal))) {
          paint({phase:'attention',message:'This connection belongs to another saved character. Switch to its journal or forget the device.'});
          s.retry=60_000; return;
        }
        const remote=await request(fetcher,s.controller.signal,'/state','GET',s.token);
        if (!live(s)) return;
        if (!same(s,remote) || !validRevision(remote.revision) || !Array.isArray(remote.batches)) {
          paint({phase:'attention',message:'The desktop returned a different or unsupported journal connection. Check the character before pairing again.'});
          s.retry=60_000; return;
        }
        // A reset or another browser tab's upload invalidates the remembered digest.
        if (stored(s)?.revision !== remote.revision || now() >= s.expiresAt) s.dirty=true;
        if (!(await push(s,remote)) || !live(s)) return;
        await consume(s,remote);
        s.retry=0;
      } catch(error) {
        if (!live(s)) return;
        s.dirty=true;
        if (error.status===401) {
          revokeStored(s,s.token); stop(); paint({...idle(),phase:'expired',characterKey:s.key,message:'The desktop revoked this connection. Pair this character again.'}); return;
        }
        if (error.status===409 && error.message==='revision_conflict') {
          // Fetch both the desktop revision and the latest durable journal on retry.
          s.retry=Math.min(8000,(s.retry || 250)*2); return;
        }
        s.retry=Math.min(60_000,(s.retry || 1500)*2);
        if (error.message==='browser_storage') paint({phase:'attention',message:'The browser could not save the connection state. Allow journal storage and retry.'});
        else if (error.status===413) paint({phase:'attention',message:'The desktop could not accept this profile’s size. Check for a companion update.'});
        else if (error.status===409 && error.message==='inactive_journal') paint({phase:'attention',message:'This journal is archived or unavailable for quest updates. Pending changes stay on the desktop.'});
        else if (error.status===400 || error.status===422) paint({phase:'attention',message:'The desktop declined the update. Check that the companion and journal are up to date.'});
        else if (error.status===403) paint({phase:'attention',message:'This desktop connection does not allow this website or character. Check Journal connection.'});
        else paint({phase:'offline',message:unavailable});
      } finally {
        s.busy=false;
        if (live(s)) {
          const delay=s.retry || (s.again || s.dirty ? 150 : 6000);
          s.again=false;
          later(s,delay);
        }
      }
    })();
    return s.busy;
  }
  async function forget() {
    const s=session;
    if (!s) return;
    const key=s.key;
    try { revokeStored(s,s.token); }
    catch { paint({phase:'attention',message:'The browser could not forget this device. Try again.'}); return; }
    stop();
    const turn=serial;
    paint({...idle(),characterKey:key,message:'Removing this connection…'});
    try {
      await request(fetcher,new AbortController().signal,'/pair','DELETE',s.token);
      if (serial===turn) paint({message:'Connection removed.'});
    } catch(error) {
      if (serial===turn) paint({message:error.status===401 ? 'Connection removed.' : 'This browser forgot the connection. Revoke its access in Journal connection on the desktop when available.'});
    }
  }
  return {status,activate,suspend,queue,issueCode,pair,pairIssuedCode,forget,pollNow,isStorageKey:key=>key===null || typeof key==='string' && key.startsWith(prefix)};
}
