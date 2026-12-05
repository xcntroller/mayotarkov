import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {createSquadClient} from '../src/squad-client.js';
import {renderSquad,bindSquad} from '../src/squad-view.js';
import {isBackupKey} from '../src/profile-backup.js';

const moment=Date.parse('2026-12-05T19:00:00Z');
const invite='a'.repeat(43);
const memberId='188a4444-aabc-44cf-8db5-000000000001';
function shared(name='Friend',mode='regular',overrides={}) {
  return {format:'mayotarkov-squad-progress',version:1,mode,seasonId:mode==='seasonal'?'season-id':null,
    updatedAt:moment,name,completed:0,total:1,ready:[{questId:'quest',objectives:['step']}],
    raids:[{map:'Woods',objectives:[['quest','step']],windows:[[0,24]]}],...overrides};
}
function fixture(hosted=false,authenticated=false) {
  let time=moment;
  const map=new Map(), writes=[], requests=[];
  const storage={getItem:key=>map.get(key) || null,setItem:(key,value)=>map.set(key,value),removeItem:key=>map.delete(key)};
  const f={status:{hosted,authenticated},map,writes,requests,
    ctx:{mode:'regular',data:{source:{mode:'regular'},items:[],quests:[
      {id:'quest',name:'Visit Woods',hasRaidFailureConditions:false,
        objectives:[{id:'step',type:'visit',description:'Visit Woods',maps:['Woods'],raid:{}}]}
    ]},state:{level:20,name:'Private',companionStreamId:'PrivateId'},availability:new Map([['quest',{status:'active'}]]),
      hostedProfile:{status:()=>f.status}}};
  f.advance=milliseconds=>{ time+=milliseconds; };
  f.client=()=>createSquadClient({current:()=>f.ctx,storage:()=>storage,now:()=>time,atlas:async()=>{},
    api:async (path,method='GET',body)=>{
      requests.push({path,method,body});
      if (path==='/status') return f.remoteStatus || f.status;
      if (path==='/squad/members' && method==='GET') {
        if (f.memberRead) await f.memberRead;
        return {members:f.members || [],roomName:f.roomName || null,roomRevision:f.roomRevision || null};
      }
      if (path==='/squad/room' && method==='POST') {
        f.roomName=body.name; f.roomRevision=memberId;
        return {name:body.name,token:invite,revision:memberId};
      }
      if (path==='/squad/room/invite' && method==='DELETE') { f.roomRevision=null; return {ok:true}; }
      if (path==='/squad/join' && method==='POST') return {id:memberId,receivedAt:time};
      if (path==='/squad/members' && method==='POST') {
        const row={id:memberId,name:body.name,snapshot:null,receivedAt:null};
        f.members=[...(f.members || []),row];
        return {...row,token:invite};
      }
      if (method==='DELETE') { f.members=[]; return {ok:true}; }
      throw Error(path);
    },
    publish:async (token,method,snapshot)=>{
      writes.push({token,method,snapshot});
      return {receivedAt:time};
    }});
  return f;
}
const settled=()=>new Promise(resolve=>setImmediate(resolve));

test('importing and selecting manual friends uses character scopes, replaces only newer copies and survives reload',()=>{
  const f=fixture();
  const client=f.client();
  const first=client.importProgress(f.ctx,JSON.stringify(shared()));
  client.importProgress(f.ctx,shared('Season friend','seasonal'));
  assert.equal(client.state(f.ctx).members.length,2);
  assert.equal(client.select(f.ctx,first.id,true),true);
  assert.deepEqual(client.summarize(f.ctx).commonQuests,['quest']);
  const reload=f.client();
  assert.equal(reload.state(f.ctx).selected[0].name,'Friend');
  assert.equal(reload.state(f.ctx).members.find(row=>row.name==='Season friend').compatible,false);
  f.advance(1000);
  const updated=shared('Friend','regular',{updatedAt:moment+1000,completed:1,ready:[],raids:[]});
  reload.importProgress(f.ctx,updated);
  assert.equal(reload.state(f.ctx).selected[0].completed,1);
  assert.throws(()=>reload.importProgress(f.ctx,shared()),/newer snapshot/);
  assert.throws(()=>reload.importProgress(f.ctx,{...updated,token:invite}),/Invalid squad/);
  reload.removeLocal(f.ctx,first.id);
  assert.equal(reload.state(f.ctx).selected.length,0);
  assert.ok([...f.map.keys()].every(key=>!isBackupKey(key)));
});

test('owner invitation and roster controls never grant guest publication or expose previous members after sign-out',async()=>{
  const f=fixture(true,true), client=f.client();
  await client.invite(f.ctx,'Mate');
  assert.equal(client.state(f.ctx).inviteCode,invite);
  assert.equal(client.state(f.ctx).members[0].name,'Mate');
  assert.equal(client.state(f.ctx).members[0].compatible,false);
  f.members=[{id:memberId,name:'Mate',receivedAt:moment,snapshot:shared()}];
  await client.refresh(f.ctx,true);
  assert.equal(client.select(f.ctx,memberId,true),true);
  assert.equal(client.state(f.ctx).selected.length,1);
  assert.throws(()=>client.importProgress(f.ctx,{...shared(),invite}),/Invalid squad/);
  f.status.authenticated=false;
  assert.equal(client.state(f.ctx).members.length,0);
  assert.equal(client.state(f.ctx).inviteCode,'');
  client.tick(f.ctx);
  assert.equal(f.writes.length,0);
});

test('guest opt-in is scoped, does not send the owner profile, and honors pause or leave from another tab',async()=>{
  const f=fixture(true,false), client=f.client();
  await client.join(f.ctx,'Guest',invite);
  assert.equal(f.writes.length,1);
  const payload=f.writes[0].snapshot;
  assert.equal(payload.name,'Guest');
  assert.equal(payload.mode,'regular');
  assert.doesNotMatch(JSON.stringify(payload),/Private|token|companionStreamId/);
  assert.equal(client.state(f.ctx).sharing.receivedAt,moment);
  const second=f.client();
  second.pause(f.ctx);
  f.advance(31_000);
  client.tick(f.ctx);
  await settled();
  assert.equal(f.writes.length,1);
  assert.equal(client.state(f.ctx).sharing.paused,true);
  second.pause(f.ctx);
  await settled();
  assert.equal(f.writes.length,2);
  f.ctx={...f.ctx,mode:'pve',data:{...f.ctx.data,source:{mode:'pve'}}};
  f.advance(31_000);
  client.tick(f.ctx);
  await settled();
  assert.equal(f.writes.length,2);
  f.ctx={...f.ctx,mode:'regular',data:{...f.ctx.data,source:{mode:'regular'}}};
  f.status.authenticated=true;
  f.advance(31_000);
  client.tick(f.ctx);
  await settled();
  assert.equal(f.writes.length,2);
  f.status.authenticated=false;
  f.advance(31_000); client.tick(f.ctx); await settled();
  assert.equal(f.writes.length,2);
  assert.equal(client.state(f.ctx).sharing.paused,true);
  await second.leave(f.ctx);
  assert.equal(f.writes.at(-1).method,'DELETE');
  f.advance(31_000);
  client.tick(f.ctx);
  await settled();
  assert.equal(client.state(f.ctx).sharing,null);
  assert.equal(f.writes.length,3);
  assert.ok([...f.map.keys()].every(key=>!isBackupKey(key)));
});

test('guest publishes changed state, preserves server receipt timestamp and does not repeatedly send identical progress',async()=>{
  const f=fixture(true,false), client=f.client();
  await client.join(f.ctx,'Guest',invite);
  f.advance(31_000);
  client.tick(f.ctx); await settled();
  assert.equal(f.writes.length,1);
  f.ctx={...f.ctx,state:{...f.ctx.state,completedQuests:['quest']},availability:new Map([['quest',{status:'completed'}]])};
  client.tick(f.ctx); await settled();
  assert.equal(f.writes.length,2);
  assert.equal(f.writes.at(-1).snapshot.completed,1);
  assert.equal(client.state(f.ctx).sharing.receivedAt,moment+31_000);
});

test('manual squad page exposes selected friends, explicit import and copy fallback',async()=>{
  const f=fixture(), client=f.client(), win=new Window();
  f.ctx={...f.ctx,squad:client};
  const body=win.document.body;
  f.ctx.rerender=()=>{ body.innerHTML=renderSquad(f.ctx); bindSquad(f.ctx,body); };
  try {
    f.ctx.rerender();
    assert.match(body.textContent,/No friend progress/);
    const input=body.querySelector('[data-squad-import] textarea');
    input.value=JSON.stringify(shared('Escaped <Friend>'));
    input.form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
    await settled();
    const box=body.querySelector('[data-squad-member]');
    assert.equal(box.getAttribute('aria-label'),'Include Escaped <Friend> in raid');
    assert.equal(body.querySelector('friend'),null);
    box.checked=true;
    box.dispatchEvent(new win.Event('change',{bubbles:true}));
    assert.match(body.textContent,/1 common task/);
    assert.match(body.textContent,/Woods/);
    Object.defineProperty(win.navigator,'clipboard',{value:{writeText:async()=>{throw Error('Unavailable');}}});
    const form=body.querySelector('[data-squad-copy]');
    form.elements.namedItem('name').value='Squad alias';
    form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
    await settled();
    const field=body.querySelector('[data-squad-copy-fallback] textarea');
    assert.equal(field.parentElement.parentElement.hidden,false);
    assert.equal(JSON.parse(field.value).name,'Squad alias');
    assert.doesNotMatch(field.value,/Private/);
  } finally { await win.happyDOM.close(); }
});

test('hidden hosted picks do not block selecting a local friend when signed out',async()=>{
  const f=fixture(true,true), client=f.client();
  f.members=Array.from({length:4},(_,index)=>({
    id:'188a4444-aabc-44cf-8db5-00000000000'+index,name:'Mate '+index,snapshot:shared('Mate '+index),receivedAt:moment
  }));
  await client.refresh(f.ctx,true);
  for (const row of f.members) assert.equal(client.select(f.ctx,row.id,true),true);
  assert.equal(client.state(f.ctx).selected.length,4);
  const local=client.importProgress(f.ctx,shared('Manual'));
  f.status.authenticated=false;
  assert.equal(client.state(f.ctx).selected.length,0);
  assert.equal(client.select(f.ctx,local.id,true),true);
  assert.deepEqual(client.state(f.ctx).selected.map(row=>row.name),['Manual']);
});

test('invalid UTF-16 aliases cannot enable sharing or generate invitations',async()=>{
  const guest=fixture(true,false), owner=fixture(true,true);
  for(const name of ['A\u0080','\ud800']) {
    await assert.rejects(guest.client().join(guest.ctx,name,invite),/valid invitation code/);
    await assert.rejects(owner.client().invite(owner.ctx,name),/friend name/);
  }
  assert.equal(guest.writes.length,0);
  assert.equal(owner.requests.length,0);
});

test('another tab signing into the owner host causes a persistent pause before sharing new journal progress',async()=>{
  const f=fixture(true,false), client=f.client();
  await client.join(f.ctx,'Guest',invite);
  assert.equal(f.writes.length,1);
  f.remoteStatus={hosted:true,authenticated:true};
  f.ctx={...f.ctx,state:{...f.ctx.state,completedQuests:['quest']},availability:new Map([['quest',{status:'completed'}]])};
  f.advance(31_000); client.tick(f.ctx); await settled();
  assert.equal(f.writes.length,1);
  assert.equal(client.state(f.ctx).sharing.paused,true);
  f.remoteStatus={hosted:true,authenticated:false};
  const reload=f.client();
  f.advance(31_000); reload.tick(f.ctx); await settled();
  assert.equal(f.writes.length,1);
  assert.equal(reload.state(f.ctx).sharing.paused,true);
});

test('the host session check failing does not publish guest data',async()=>{
  const f=fixture(true,false), client=f.client();
  f.remoteStatus={hosted:false,authenticated:false};
  await client.join(f.ctx,'Guest',invite);
  assert.equal(f.writes.length,0);
  assert.match(client.state(f.ctx).message,/retry/);
});

test('older opt-in shares progress only until the guest explicitly enables preparation',async()=>{
  const f=fixture(true,false), client=f.client();
  f.ctx={...f.ctx,state:{...f.ctx.state,ownedKeys:['key']},data:{...f.ctx.data,items:[{id:'key',name:'Key',types:['keys']} ]}};
  await client.join(f.ctx,'Guest',invite);
  assert.equal(f.writes[0].snapshot.version,1);
  assert.equal(f.writes[0].snapshot.keyring,undefined);
  f.advance(30_000);
  await client.setPreparation(f.ctx,true);
  assert.equal(f.writes.at(-1).snapshot.version,2);
  assert.deepEqual(f.writes.at(-1).snapshot.keyring,['key']);
  f.advance(30_000);
  await client.setPreparation(f.ctx,false);
  assert.equal(f.writes.at(-1).snapshot.version,1);
  assert.equal(f.writes.at(-1).snapshot.keyring,undefined);
});

test('a named room link supports automatic join and a refreshed owner sees link revocation',async t=>{
  const install=(key,value)=>{
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
  };
  install('location',{origin:'https://mayotarkov.test',hash:''});
  install('history',{state:null,replaceState(_state,_title,hash){location.hash=hash;}});
  const owner=fixture(true,true), client=owner.client();
  await client.createRoom(owner.ctx,'Raid friends');
  const link=client.state(owner.ctx).roomLink;
  assert.equal(link,'https://mayotarkov.test/#squad?join='+invite);
  owner.roomRevision=null;
  await client.refresh(owner.ctx,true);
  assert.equal(client.state(owner.ctx).roomLink,'');
  const guest=fixture(true,false), friend=guest.client();
  location.hash=new URL(link).hash;
  assert.equal(friend.state(guest.ctx).pendingInvite,true);
  assert.equal(location.hash,'#squad');
  await friend.joinRoom(guest.ctx,'A friend');
  const join=guest.requests.find(req=>req.path==='/squad/join');
  assert.equal(join.body.invite,invite);
  assert.notEqual(join.body.token,invite);
  assert.equal(join.body.token.length,43);
  assert.equal(join.body.snapshot.version,1);
  assert.equal(friend.state(guest.ctx).sharing.name,'A friend');
  assert.ok(![...guest.map.values()].some(value=>value.includes(invite)));
});

test('an owner link mutation queued behind refresh cannot cross an owner sign-out',async()=>{
  const f=fixture(true,true), client=f.client();
  let release;
  f.memberRead=new Promise(resolve=>release=resolve);
  const reading=client.refresh(f.ctx,true);
  const mutation=client.createRoom(f.ctx,'Old action');
  f.status={hosted:true,authenticated:false};
  client.tick(f.ctx);
  f.status={hosted:true,authenticated:true};
  release();
  await Promise.all([reading,mutation]);
  assert.ok(!f.requests.some(req=>req.path==='/squad/room'));
});
