import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createCompanionApi } from '../src/companion-api.js';
import { renderCompanionApi,bindCompanionApi,paintCompanionApi } from '../src/companion-api-view.js';

const stream='4e2794be-080e-4e4b-b221-e46136ad6562';
const other='9d281021-31a8-4577-b41a-cd2d3e4def51';
const id1='08c8ac72-7873-4ba7-b923-0917c81f7c1b', id2='420bb31b-e427-4e01-8b5a-20221b4d5784';
const code='ABCDEFGH234567XY';
const reply=(status,data)=>({status,ok:status>=200 && status<300,json:async()=>data});
function fixture() {
  const values=new Map(),storage={get length(){return values.size;},key:n=>[...values.keys()][n],getItem:k=>values.get(k) || null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  const calls=[], uploads=[], afterAck=[], scheduleCalls=[];
  let nextTimer=0;
  const f={ctx:{characterKey:'pvp',state:{name:'First',companionStreamId:''},mode:'regular',data:{source:{}}},rev:0,version:1,digests:0,
    batches:[],calls,uploads,afterAck,scheduleCalls,offline:false,denied:false,now:100};
  f.ctx.ensureCompanionStream=async()=>f.ctx.state.companionStreamId=stream;
  f.fetcher=async(url,options)=>{
    assert.equal(new URL(url).origin,'http://127.0.0.1:43129');
    assert.equal(options.credentials,'omit'); assert.equal(options.redirect,'error');
    assert.equal(options.referrerPolicy,'no-referrer'); assert.equal(new URL(url).search,'');
    const req={path:new URL(url).pathname.replace('/api/v1',''),method:options.method,headers:options.headers,
      body:options.body && JSON.parse(options.body)};
    calls.push(req);
    if(f.override) { const result=await f.override(req); if(result) return result; }
    if(f.offline) throw new TypeError('Network unavailable');
    if(req.path==='/pair' && req.method==='POST') {
      assert.equal(req.headers.Authorization,undefined); assert.equal(req.body.code,code);
      f.scope={streamId:req.body.streamId,mode:req.body.mode,seasonId:req.body.seasonId};
      return reply(200,{...f.scope,revision:f.rev,token:'secret-token'});
    }
    assert.equal(req.headers.Authorization,'Bearer secret-token');
    if(f.denied) return reply(401,{error:'invalid_token'});
    if(req.path==='/state') return reply(200,{...f.scope,revision:f.rev,batches:f.batches,eftProfile:null});
    if(req.path==='/profile') {
      assert.equal(req.body.baseRevision,f.rev);
      uploads.push(req.body.pack); f.rev++;
      return reply(200,{revision:f.rev});
    }
    if(req.path==='/ack') f.batches=f.batches.filter(b=>!req.body.batchIds.includes(b.id));
    return reply(200,{ok:true});
  };
  f.create=()=>createCompanionApi({current:()=>f.ctx,latest:()=>f.latest || f.ctx,storage:()=>storage,
    snapshot:async ctx=>{f.digests++; return {revision:'digest-'+f.version,json:JSON.stringify({name:ctx.state.name,value:f.version}),expiresAt:f.expiresAt};},
    receive:(...args)=>f.receive?.(...args) ?? true,acknowledged:(id,opts)=>{assert.ok(opts.isCurrent());afterAck.push(id);},
    schedule:(cb,ms)=>{scheduleCalls.push(ms);return ++nextTimer;},cancel:()=>{},now:()=>f.now,fetcher:(...a)=>f.fetcher(...a),changed:s=>f.paint?.(s)});
  return f;
}

test('pairs only the explicitly selected character, posts a changed snapshot once and reconnects with its durable grant',async()=>{
  const f=fixture(), api=f.create();
  api.activate(); await api.pollNow(); assert.equal(f.calls.length,0);
  assert.equal(await api.pair('abc'),false); assert.equal(f.calls.length,0);
  assert.ok(await api.pair('abcd-efgh-2345-67xy'));
  assert.equal(f.digests,1); assert.equal(f.uploads.length,1); assert.equal(api.status().phase,'connected');
  assert.ok(!JSON.stringify(api.status()).includes('secret-token'));
  await api.pollNow(); await api.pollNow(); assert.equal(f.digests,1);
  api.queue(); await api.pollNow(); assert.equal(f.uploads.length,1);
  f.version++; api.queue();api.queue();await api.pollNow();assert.equal(f.uploads.length,2);
  api.suspend();const next=f.create();next.activate();await next.pollNow();assert.equal(f.uploads.length,2);
  const old=f.ctx;
  f.ctx={...old,mode:'seasonal',characterKey:'kord',data:{source:{season:{id:'another'}}}};
  next.activate();await next.pollNow();assert.equal(next.status().paired,false);
  f.ctx={...old,state:{...old.state,companionStreamId:other}};next.activate();await next.pollNow();assert.equal(next.status().paired,false);
  f.ctx=old;next.activate();await next.pollNow();assert.equal(next.status().phase,'connected');
  await next.forget(); const count=f.calls.length;next.activate();await next.pollNow();assert.equal(f.calls.length,count);
});

test('one stalled batch leaves other durable batches free to acknowledge and failed acks retry without losing receipts',async()=>{
  const f=fixture(),api=f.create();
  await api.pair(code);
  f.batches=[{id:id1,inbox:{label:'conflict'}},{id:id2,inbox:{label:'accepted'}}];
  f.receive=(inbox,opts)=>{
    assert.ok(opts.isCurrent());assert.equal(opts.ctx.characterKey,'pvp');assert.equal(opts.streamId,stream);
    return inbox.label==='conflict' ? {acked:false,message:'Review the recorded quest.'} : {acked:true};
  };
  f.override=req=>req.path==='/ack' ? reply(503,{error:'temporary'}) : null;
  await api.pollNow();assert.equal(api.status().phase,'offline');assert.equal(f.batches.length,2);assert.equal(f.afterAck.length,0);
  f.override=null;
  await api.pollNow();assert.deepEqual(f.batches.map(b=>b.id),[id1]);assert.deepEqual(f.afterAck,[id2]);assert.equal(api.status().phase,'attention');
  f.receive=()=>true;
  await api.pollNow();assert.deepEqual(f.batches,[]);assert.deepEqual(f.afterAck,[id2,id1]);
});

test('a late read after switching character cannot publish, deliver or acknowledge under the new character',async()=>{
  const f=fixture(),api=f.create();
  await api.pair(code); f.batches=[{id:id1,inbox:{}}];
  const waiting=Promise.withResolvers(),entered=Promise.withResolvers();
  f.override=async req=>{if(req.path==='/state') {entered.resolve();await waiting.promise;}};
  f.receive=()=>assert.fail('stale inbox should never reach the journal');
  f.version++;api.queue(); const stale=api.pollNow();await entered.promise;
  api.suspend();f.ctx={...f.ctx,mode:'pve',characterKey:'pve'};api.activate();
  waiting.resolve();await stale;assert.equal(api.status().paired,false);
  assert.equal(f.uploads.length,1);assert.equal(f.afterAck.length,0);
});

test('CAS conflict discards old bytes and re-reads the latest durable journal, and grant revocation stops polling',async()=>{
  const f=fixture(),api=f.create();
  await api.pair(code);
  f.version++;api.queue();
  f.override=req=>{
    if(req.path==='/profile') {
      f.override=null;f.rev++;f.version++;f.latest={...f.ctx,state:{...f.ctx.state,name:'Latest stored name'}};
      return reply(409,{error:'revision_conflict',revision:f.rev});
    }
  };
  await api.pollNow();
  assert.equal(f.uploads.length,1);
  await api.pollNow();assert.deepEqual(f.uploads.at(-1),{name:'Latest stored name',value:3});
  f.denied=true;await api.pollNow();assert.equal(api.status().phase,'expired');
  const end=f.calls.length;await api.pollNow();assert.equal(f.calls.length,end);
});

test('offline retry backs off, changes are retained without rebuilding the pack while offline, and timed market data expires',async()=>{
  const f=fixture(),api=f.create();f.expiresAt=250;
  await api.pair(code);
  f.offline=true;f.version++;api.queue();await api.pollNow();
  assert.equal(api.status().lastAt,100);
  const retry=f.scheduleCalls.at(-1);
  await api.pollNow();assert.ok(f.scheduleCalls.at(-1)>retry);
  assert.equal(f.digests,1);
  f.offline=false;await api.pollNow();assert.equal(api.status().phase,'connected');assert.equal(f.uploads.length,2);
  f.now=251;f.version++;f.expiresAt=Infinity;
  await api.pollNow();assert.equal(f.uploads.length,3);
  assert.ok(f.calls.every(r=>['/pair','/state','/profile','/ack'].includes(r.path)));
});

test('web form keeps a typed code through status updates and cancelling forget preserves the pairing',async t=>{
  const win=new Window(), panel=win.document.body;
  t.after(()=>win.happyDOM.close());
  const f=fixture(),api=f.create(),ctx={...f.ctx,companionApi:api};
  f.paint=s=>paintCompanionApi(panel,s);
  panel.innerHTML=renderCompanionApi(ctx);bindCompanionApi(ctx,panel);
  const q=sel=>panel.querySelector(sel);
  q('[data-ca-code]').value='abcd';api.activate();assert.equal(q('[data-ca-code]').value,'abcd');
  await api.pair(code);assert.equal(q('[data-ca-status]').dataset.phase,'connected');assert.ok(q('[data-ca-setup]').hidden);
  assert.equal(q('[data-ca-code]').value,'');q('[data-ca-forget]').click();assert.ok(!q('[data-ca-forget-confirm]').hidden);
  q('[data-ca-cancel]').click();assert.ok(q('[data-ca-forget-confirm]').hidden);assert.ok(api.status().paired);
  q('[data-ca-forget]').click();q('[data-ca-confirm-forget]').click();assert.ok(!q('[data-ca-setup]').hidden);
  assert.ok(q('[data-rb-api-review]'));
});

test('a lost ACK reply after the server committed is reconciled across a browser restart',async()=>{
  const f=fixture(), first=f.create();await first.pair(code);
  f.batches=[{id:id1,inbox:{label:'record me'}}]; let deliveries=0;
  f.receive=()=>{deliveries++;return true;};
  f.override=req=>{
    if(req.path==='/ack'){f.batches=[];throw new TypeError('connection broke after server commit');}
  };
  await first.pollNow();assert.equal(first.status().phase,'offline');assert.equal(deliveries,1);
  first.suspend();f.override=null;
  const restored=f.create();restored.activate();await restored.pollNow();
  assert.equal(restored.status().phase,'connected');assert.equal(deliveries,1);assert.deepEqual(f.afterAck,[id1]);
  assert.deepEqual(f.calls.filter(r=>r.path==='/ack').map(r=>r.body.batchIds),[[id1],[id1]]);
  await restored.pollNow();assert.deepEqual(f.afterAck,[id1]);
});
