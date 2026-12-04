import assert from 'node:assert/strict';
import test from 'node:test';
import { isEftLogHeader, parseEftLog } from '../src/eft-log-parser.js';

// Synthetic players and notifications modeled on the public EFT 1.0/1.1 captures.
const quest = '111111111111111111111111';
const trader = '222222222222222222222222';
const player = '333333333333333333333333';
const messageId = '444444444444444444444444';
const at = '2026-09-11 12:00:02.345 +02:00';
const observedAt = Date.parse('2026-09-11T10:00:02.345Z');
const announced = Math.floor(observedAt / 1000) - 2;
const header = (body, channel = 'application', stamp = at) => `${stamp}|1.1.5.0.47242|Info|${channel}|${body}`;
const chat = (kind = 'ChatMessageReceived', stamp = at) => header('Got notification | ' + kind,'push-notifications',stamp);
const envelope = (type, suffix, extra = {}) => ({type:'new_message',message:{type, templateId:quest + ' ' + suffix, ...extra}});

test('reads only the three typed quest events and prefers the original message time to receipt time', () => {
  const started = envelope(10, 'description', { _id: messageId, dt: announced, text: 'irrelevant' });
  const completed = envelope(12, 'successMessageText', { dt: announced + 1, text: 'quest started',
    items: { data: [{ note: 'braces in text } {', other: 'escaped quote " and backslash \\' }] } });
  const failed = {message: {type:11, templateId:quest + ' failMessageText'}};
  const log = [chat(), JSON.stringify(started, null, 2), chat() + ' | ' + JSON.stringify(completed), chat(), JSON.stringify(failed)].join('\r\n');
  assert.deepEqual(parseEftLog(log), { markers:[], events:[
    {time:announced * 1000,questId:quest,status:'active',timeSource:'message',observedAt,eventId:messageId},
    {time:(announced + 1) * 1000,questId:quest,status:'completed',timeSource:'message',observedAt},
    {time:observedAt,questId:quest,status:'failed',timeSource:'log'},
  ] });
});

test('excludes repeatable task templates, unrelated mail, mismatched quest types and unrelated channels', () => {
  const handIn = envelope(12, 'successMessageText');
  handIn.eventId = '55555555-5555-5555-5555-555555555555';
  const rejected = [envelope(1,'description'),envelope(4,'successMessageText'),envelope(13,'description'),
    envelope('12','successMessageText'),envelope(12,'description'),envelope(10,'description ' + trader + ' 0'),
    envelope(11,'failMessageText trailing'),envelope(12,'successMessageText bad 0'),envelope(12,'successMessageText ' + trader + ' 3'),
    envelope(12,'successMessageText ' + trader + ' 0'), envelope(10,'0'),envelope(12,'0'),
    {...handIn,type:'userMessage'}, {message:{type:12,templateId:'not-an-id successMessageText'}}];
  const log = [chat('new_message'), JSON.stringify(handIn), ...rejected.flatMap(e => [chat(),JSON.stringify(e)]),
    header('Got notification | GroupMatchRaidReady','notifications'), JSON.stringify(handIn),
    header('Got notification | ChatMessageReceived'), JSON.stringify(handIn),
    header('Got notification | ChatMessageReceived','backend'), JSON.stringify(handIn)];
  assert.deepEqual(parseEftLog(log.join('\n')).events,[{time:observedAt,questId:quest,status:'completed',timeSource:'log',eventId:handIn.eventId}]);
});

// Independently authored, anonymized shape from the measured 1.1.5.1.47510 format pack:
// https://github.com/smartpbx/tarkov-companion/blob/2084253b2e76e7d3fc74e453d750f27382b3668f/tests/TarkovCompanion.UnitTests/FormatGuards/Packs/1.1.5.1.47510/pack.json#L429-L476
test('extracts typed backend batches and direct notification arrays, including output log mirrors', () => {
  const begin = envelope(10, 'description', {_id:messageId + 'ab', dt:announced});
  const finish = envelope(12, 'successMessageText', {_id:messageId + 'cd', dt:announced+1});
  // The format pack's type-11 "0" example is inferred by its authors.
  const fail = envelope(11, '0', {_id:messageId + 'ef', dt:announced+2});
  const notificationId = '999999999999999999999999';
  const prefix = 'WebSocketSharp - message received: NOTIFICATION ' + notificationId + ' new_message ';
  const typed = [begin, {...finish,type:'group'}, envelope(4,'successMessageText'), finish, fail, {message:begin.message}];
  const compact = prefix + JSON.stringify(typed);
  const direct = at + '|NOTIFICATION|' + notificationId + '|ChatMessageReceived|' + JSON.stringify([finish]);
  const log = [header('Session mode: PvpSeason', 'output|application'),
    header(compact,'backend'), header(compact,'output|backend'), direct,
    header('Got notification | ChatMessageReceived', 'output|push-notifications'), '  ' + JSON.stringify(finish),
    header('Unrelated trace ' + compact, 'backend'), header(compact, 'application'), header(compact,'network')];
  const result = parseEftLog(log.join('\n'));
  assert.deepEqual(result.markers,[{time:observedAt,mode:'seasonal'}]);
  assert.deepEqual(result.events.map(({questId,status,time,eventId}) => ({questId,status,time,eventId})), [
    {questId:quest,status:'active',time:announced*1000,eventId:messageId + 'ab'},
    {questId:quest,status:'completed',time:(announced+1)*1000,eventId:messageId + 'cd'},
    {questId:quest,status:'failed',time:(announced+2)*1000,eventId:messageId + 'ef'},
  ]);
  assert.equal(parseEftLog(direct).events[0].status,'completed');
  assert.equal(parseEftLog(header(compact,'output|backend')).events.length,3);
});

test('self selection and mode evidence stays separate; prepared, unknown and conflicting switches cannot manufacture an owner', () => {
  const select = (kind, id = player) => header(`${kind} ProfileId:${id} AccountId:90000001`);
  const next = '666666666666666666666666';
  const log = [header('Session mode: Pve'),select('SelectProfile'),header('Session mode: PvpSeason'),
    select('PrepareSelectedProfileLocally',next),select('CompleteSelectedProfile',next),header('Session mode: Regular'),
    select('PrepareSelectedProfileLocally'),select('CompleteSelectedProfile',next),
    header('GroupMatchRaidReady ProfileId:' + next + ' AccountId:90000001'),
    header('Session mode: Pve','backend'),header('Session mode: PvpSeasonFuture'),
    header('SelectedProfile ProfileId:not-a-player AccountId:90000001')];
  assert.deepEqual(parseEftLog(log.join('\n')).markers, [
    {time:observedAt,mode:'pve'},{time:observedAt,profile:player},{time:observedAt,mode:'seasonal'},
    {time:observedAt,profile:next},{time:observedAt,mode:'regular'},{time:observedAt,profile:null,preparing:player},
    {time:observedAt,profile:next},{time:observedAt,mode:null},
  ]);
  assert.deepEqual(parseEftLog(select('PrepareSelectedProfileLocally')).markers,[{time:observedAt,profile:null,preparing:player}]);
  assert.ok(!JSON.stringify(parseEftLog(log.join('\n'))).includes('90000001'));
});

test('handles explicit offsets, header-local time, optional thread IDs and legacy versionless headers', () => {
  const local = '2026-07-12 08:09:10.123';
  const log = ['\uFEFF' + header('Session mode: Pvp'),local + ' 123|Info|application|Session mode: Pve',
    header('Session mode: Regular','application','2026-06-02 01:15:00.010 -0430'),
    header('Session mode: Pve','application','2026-02-31 00:00:00.000'),
    header('Session mode: Pve','application','2026-06-02 25:00:00.000')];
  assert.ok(log.every(line => isEftLogHeader(line)));
  assert.equal(isEftLogHeader('chat contains 2026-06-03 08:00:00.000|Info|application|Session mode: Pve'),false);
  assert.deepEqual(parseEftLog(log.join('\n')).markers, [
    {time:observedAt,mode:'regular'}, {time:new Date(2026,6,12,8,9,10,123).getTime(),mode:'pve'},
    {time:Date.parse('2026-06-02T05:45:00.010Z'),mode:'regular'},
  ]);
});

test('a malformed or partly written record cannot swallow a following event or add a false one', () => {
  const success = envelope(12,'successMessageText');
  const log = [chat(), '{"message":{"templateId":"', chat(), '{not JSON}', chat(), JSON.stringify(success),
    '2026-09-11 12:00:',chat(), '{"type":"new_message","message":{"type":12'];
  assert.deepEqual(parseEftLog(log.join('\n')).events,[{time:observedAt,questId:quest,status:'completed',timeSource:'log'}]);
  const invalidDate = [chat('new_message','2026-02-31 12:00:00.000'),JSON.stringify(envelope(12,'successMessageText',{dt:announced}))];
  assert.deepEqual(parseEftLog(invalidDate.join('\n')).events,[]);
  const badPayloadTime = [chat(),JSON.stringify(envelope(12,'successMessageText',{dt:announced * 1000}))];
  assert.deepEqual(parseEftLog(badPayloadTime.join('\n')).events,[{time:observedAt,questId:quest,status:'completed',timeSource:'log'}]);
});

test('deduplicates replayed notifications and retains later legitimate lifecycle transitions', () => {
  const start = envelope(10,'description',{dt:announced,_id:messageId});
  const fail = envelope(11,'failMessageText',{dt:announced+1});
  const restart = envelope(10,'description',{dt:announced+2});
  const log = [chat(),JSON.stringify(start),chat('new_message','2026-09-11 13:15:00.000 +02:00'),JSON.stringify(start),
    chat(),JSON.stringify(fail),chat(),JSON.stringify(fail),chat(),JSON.stringify(restart)];
  const {events} = parseEftLog(log.join('\n'));
  assert.deepEqual(events.map(e => [e.time,e.status]),[[announced*1000,'active'],[(announced+1)*1000,'failed'],[(announced+2)*1000,'active']]);
});
