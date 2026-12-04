import test from 'node:test';
import assert from 'node:assert/strict';
import { scanEftLogs } from '../src/eft-log-files.js';

const a = '5a0000000000000000000001';
const b = '5a0000000000000000000002';
const quest = '5b0000000000000000000001';
const notification = '5c0000000000000000000001';
const session = 'log_2026.09.11_17-53-50_1.1.5.0.47242';
const prefix = '2026-09-11_17-53-50 1.1.5.0.47242 ';
const stamp = sec => '2026-09-11 17:54:' + String(sec).padStart(2,'0') + '.000Z';
const epoch = sec => Date.parse(stamp(sec).replace(' ','T'));
const application = (sec,body) => stamp(sec) + '|1.1.5.0.47242|Info|application|' + body;
const select = (sec,profile,stage = 'CompleteSelectedProfile') => application(sec,stage + ' ProfileId: ' + profile + ' AccountId: 12345');
const mode = (sec,id) => application(sec,'Session mode: ' + id);
const message = (sec, id = notification, dt = sec) => stamp(sec) + '|1.1.5.0.47242|Info|push-notifications|Got notification | ChatMessageReceived\n' +
  JSON.stringify({type:'new_message',message:{_id:id,dt:epoch(dt)/1000,type:12,templateId:quest + ' successMessageText'}},null,2);
function file(path, contents, lastModified = 1) {
  const blob = new File([contents],path.split('/').at(-1),{lastModified});
  Object.defineProperty(blob,'webkitRelativePath',{value:path});
  return blob;
}
const entries = (...lines) => lines.join('\r\n') + '\r\n';
const base = 'Logs/' + session + '/';
const row = (name,body,mtime) => file(base + name,body,mtime);
const handle = getFile => ({kind:'file',getFile,name:getFile().name});
const directory = (name, entries) => ({name,kind:'directory',async *values() { yield* entries; }});

test('scopes real timestamped retail filenames to their session, ignores unrelated files and returns profiles without events', async () => {
  const called = [];
  const allowed = [row(prefix + 'application_000.log',entries(mode(1,'Pve'),select(2,a))),
    row(prefix + 'push-notifications_000.log',message(3,notification,2))];
  const ignored = ['inventory_000.log','errors.log','output_000.log','notes-notifications.log','application.json','readme.txt']
    .map(name => ({kind:'file',name,getFile() { called.push(name); }}));
  const later = 'log_2026.09.12_08-45-21';
  const empty = directory(later,[handle(() => file('application.log',entries(mode(4,'PvpSeason'),select(5,b))))]);
  const dir = directory('Logs',[directory(session,[...ignored,...allowed.map(f => handle(() => f))]),empty,directory('other',ignored)]);
  const result = await scanEftLogs(dir);
  assert.deepEqual(called,[]);
  assert.equal(result.files,3); assert.equal(result.sessions,2); assert.equal(result.unassigned,0);
  assert.deepEqual(result.profiles.map(p => [p.mode,p.profile]),[['seasonal',b],['pve',a]]);
  assert.deepEqual(result.events.map(e => [e.mode,e.profile,e.time,e.observedAt,e.timeSource,e.status]),
    [['pve',a,epoch(2),epoch(3),'message','completed']]);
  assert.equal((await scanEftLogs(allowed)).events.length,1);
  assert.equal((await scanEftLogs(directory(session,allowed.map(f => handle(() => f))))).events.length,1);
});

test('neither another session, selected folder, nor a bare upload can supply missing character context', async () => {
  const start = entries(mode(1,'Regular'),select(2,a));
  const result = await scanEftLogs([row('application.log',start),
    file('Logs/log_2026.09.12_11-00-00/notifications_000.log',message(3))]);
  assert.deepEqual(result.events,[]); assert.equal(result.unassigned,1);
  const loose = await scanEftLogs([file('application.log',start),file('notifications_000.log',message(3))]);
  assert.deepEqual(loose.events,[]); assert.equal(loose.unassigned,1);
});

test('attribution uses preceding local markers and discards conflicting or unknown declarations', async () => {
  const app = row('application.log',entries(mode(1,'Regular'),select(2,a),mode(6,'Pve'),select(8,b),mode(11,'UnknownFutureMode')));
  const alternate = row('application_001.log',entries(mode(1,'Regular'),select(2,b)));
  const notifications = row('notifications.log',entries(...[0,3,7,9,12].map(i => message(i,'5c' + String(i).padStart(22,'0')))));
  const result = await scanEftLogs([notifications,app,alternate]);
  assert.deepEqual(result.events.map(e => [e.time,e.profile,e.mode]),[[epoch(9),b,'pve']]);
  assert.equal(result.unassigned,4);
  assert.deepEqual(result.profiles.map(p => [p.profile,p.mode]),[[b,'pve']]);
});

test('only the committed profile applies during a change and same-millisecond completion supersedes its matching preparation', async () => {
  const app = row('application.log', entries(mode(0,'Pve'),select(1,a),
    select(3,b,'PrepareSelectedProfileLocally'),select(5,b,'PrepareSelectedProfileLocally'),select(5,b)));
  const notifications = row('notifications.log',entries(...[2,4,6].map(i => message(i,'5c' + String(i).padStart(22,'0')))));
  const result = await scanEftLogs([app,notifications]);
  assert.deepEqual(result.events.map(e => [e.time,e.profile]),[[epoch(2),a],[epoch(6),b]]);
  assert.equal(result.unassigned,1);
});

test('replays keep their earliest receipt scope and conflicting characters at the first receipt stay unassigned', async () => {
  const app = row('application.log',entries(mode(0,'Regular'),select(1,a),mode(5,'Pve'),select(6,b)));
  const notifications = row('notifications_000.log',entries(message(3),message(7,notification,3)));
  const parsed = await scanEftLogs([notifications,app]);
  assert.deepEqual(parsed.events.map(e => [e.profile,e.mode,e.time]),[[a,'regular',epoch(3)]]);
  const other = 'Logs/log_2026.09.11_17-50-00/';
  const conflict = await scanEftLogs([file(other+'application.log',entries(mode(0,'Pve'),select(1,b))),
    file(other+'notifications.log',message(3)),app,notifications]);
  assert.equal(conflict.events.length,0); assert.equal(conflict.unassigned,1);
});

test('a late-only redelivery cannot borrow a new mode or profile when its original time belongs to another character', async () => {
  for (const [nextMode,nextProfile] of [['Pve',b],['Regular',b],['Pve',a]]) {
    const app = row('application.log',entries(mode(1,'Regular'),select(1,a),mode(6,nextMode),select(6,nextProfile)));
    const replay = row('push-notifications.log',message(7,notification,3));
    const delayed = await scanEftLogs([app,replay]);
    assert.deepEqual(delayed.events,[]); assert.equal(delayed.unassigned,1);
    const original = row('notifications_001.log',message(3));
    const corroborated = await scanEftLogs([replay,original,app]);
    assert.deepEqual(corroborated.events.map(e => [e.mode,e.profile,e.time]),[['regular',a,epoch(3)]]);
    assert.equal(corroborated.unassigned,0);
  }
});

test('a replay predating this session needs a verified original delivery, while a subsecond profile selection can confirm that second', async () => {
  const app = row('application.log',entries(mode(1,'Pve'),select(3,b).replace('.000Z','.200Z')));
  const replay = row('notifications.log',message(7,notification,0));
  const result = await scanEftLogs([app,replay]);
  assert.equal(result.events.length,0); assert.equal(result.unassigned,1);
  const old = 'Logs/log_2026.09.11_17-50-00/';
  const verified = await scanEftLogs([app,replay,file(old+'application.log',entries(mode(0,'Regular'),select(0,a))),
    file(old+'notifications.log',message(0))]);
  assert.deepEqual(verified.events.map(e => [e.mode,e.profile,e.time]),[['regular',a,epoch(0)]]);
  const after = await scanEftLogs([app,row('notifications.log',message(7,notification,3))]);
  assert.deepEqual(after.events.map(e => [e.mode,e.profile]),[['pve',b]]);
});

test('one-second message times cannot decide an ambiguous switch, but an original receipt before it can', async () => {
  const atMs = (entry,ms) => entry.replace('.000Z','.' + ms + 'Z');
  const app = row('application.log',entries(mode(0,'Regular'),select(1,a),
    atMs(mode(4,'Pve'),'400'),atMs(select(4,b),'500'),atMs(mode(4,'Regular'),'700'),atMs(select(4,a),'750')));
  const replay = row('notifications.log',message(6,notification,4));
  const ambiguous = await scanEftLogs([app,replay]);
  assert.equal(ambiguous.events.length,0); assert.equal(ambiguous.unassigned,1);
  const early = row('notifications_001.log',atMs(message(4),'100'));
  const trusted = await scanEftLogs([app,replay,early]);
  assert.deepEqual(trusted.events.map(e => [e.profile,e.mode,e.observedAt]),[[a,'regular',epoch(4)+100]]);
});

test('merges dedicated and backend receipts, including partial coverage, and uses typed output as a fallback', async () => {
  const app = row('application.log',entries(mode(1,'Pve'),select(2,a)));
  const otherId = '5c0000000000000000000002';
  const backendLine = (sec, eventId, channel = 'backend') => stamp(sec) + '|1.1.5.1.47510|Debug|' + channel +
    '|WebSocketSharp - message received: NOTIFICATION 555555555555555555555555 new_message ' +
    JSON.stringify([{type:'new_message',message:{type:12,dt:epoch(sec)/1000,templateId:quest+' successMessageText',_id:eventId}}]);
  const backend = row('backend_001.log',entries(backendLine(4,otherId)));
  const empty = await scanEftLogs([row('push-notifications.log',''),app,backend]);
  assert.deepEqual(empty.events.map(e => e.eventId),[otherId]);
  const first = row('notifications.log',message(3));
  const split = await scanEftLogs([app,first,row('backend_000.log',entries(backendLine(3,notification))),backend]);
  assert.deepEqual(split.events.map(e => e.eventId),[notification,otherId]);
  const output = row('output_000.log',entries(
    mode(1,'Pve').replace('|application|','|output|application|'),select(2,a).replace('|application|','|output|application|'),
    backendLine(4,otherId,'output|backend')));
  const mirror = await scanEftLogs([output]);
  assert.deepEqual(mirror.events.map(e => [e.eventId,e.profile,e.mode]),[[otherId,a,'pve']]);
  const huge = {name:'backend.log',webkitRelativePath:base+'backend.log',size:135*1024*1024,lastModified:1};
  const oversized = await scanEftLogs([app,first,huge]);
  assert.deepEqual(oversized.events.map(e => [e.eventId,e.profile]),[[notification,a]]);
  assert.equal(oversized.skipped,1);
});

test('watching reads appended bytes, completes a split envelope exactly once, and rereads replaced files', async () => {
  const app = row('application.log',entries(mode(0,'Regular'),select(1,a)));
  const body = message(3);
  const padding = entries(...Array.from({length:3500},() => application(0,'Unrelated render notification')));
  let current, appReads = 0, bytes = 0;
  function replace(text,mtime) {
    current = row('notifications_000.log',text,mtime);
    const slice = current.slice.bind(current);
    current.slice = (...args) => {const blob = slice(...args); bytes += blob.size; return blob;};
  }
  const appSlice = app.slice.bind(app);
  app.slice = (...args) => {appReads++; return appSlice(...args);};
  replace(padding + body.slice(0,-2),1);
  const sessionFiles = [handle(() => app),handle(() => current)];
  const dir = directory('Logs',[directory(session,sessionFiles)]), cache = new Map();
  const first = await scanEftLogs(dir,cache);
  assert.equal(first.events.length,0);
  const initialReads = appReads;
  bytes = 0;
  await scanEftLogs(dir,cache);
  assert.equal(bytes,0); assert.equal(initialReads,appReads);
  replace(padding + body,2);
  assert.equal((await scanEftLogs(dir,cache)).events.length,1);
  assert.ok(bytes < 2000,'An append re-reads only the tail, its anchor, and the new bytes');
  assert.equal(initialReads,appReads);
  replace(entries(message(4,'5c0000000000000000000002')),3);
  assert.deepEqual((await scanEftLogs(dir,cache)).events.map(e => e.time),[epoch(4)]);
  sessionFiles.pop();
  assert.equal((await scanEftLogs(dir,cache)).events.length,0);
});

test('an oversized notification file leaves intact evidence available and incomplete context prevents incorrect attribution', async () => {
  const app = row('application.log',entries(mode(1,'Regular'),select(2,a)));
  const large = {name:'notifications.log',size:135*1024*1024,lastModified:1,webkitRelativePath:base+'notifications.log',
    slice(){assert.fail('oversized logs should not be read');}};
  const result = await scanEftLogs([app,large,row('notifications_000.log',message(3))]);
  assert.equal(result.skipped,1); assert.equal(result.events.length,1); assert.equal(result.profiles[0].profile,a);
  const unreadableContext = { ...large, name:'application_001.log',webkitRelativePath:base+'application_001.log' };
  const partial = await scanEftLogs([app,unreadableContext,row('notifications_000.log',message(3))]);
  assert.equal(partial.skipped,1); assert.equal(partial.unassigned,1); assert.deepEqual(partial.events,[]);
  const dir = directory('Logs',[directory(session,[{name:'application.log',kind:'file',getFile() {throw new DOMException('Denied','NotAllowedError');}}])]);
  await assert.rejects(() => scanEftLogs(dir),{name:'NotAllowedError'});
});
