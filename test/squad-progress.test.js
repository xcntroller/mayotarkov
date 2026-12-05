import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSquad, makeSquadSnapshot, parseSquadSnapshot, SQUAD_MAX_FRIENDS, sameSquadScope } from '../src/squad-progress.js';
import * as sweep from '../src/sweep.js';

const date = Date.now() - 1000;
const ready = (questId,...objectives) => ({questId,objectives});
const raid = (map,objectives,windows=[[0,24]]) => ({map,objectives,windows});
function snapshot(overrides = {}) {
  return {format:'mayotarkov-squad-progress',version:1,name:'Friend',mode:'regular',seasonId:null,updatedAt:date,
    completed:3,total:15,ready:[ready('one','first','second'),ready('two','other')],raids:[
      raid('Woods',[['one','first'],['two','other']]), raid('Customs',[['one','second']])
    ],...overrides};
}

test('share parsing validates scope, counts, names, objective references, windows and copied data', () => {
  const valid = snapshot();
  assert.deepEqual(parseSquadSnapshot(JSON.stringify(valid)),valid);
  assert.notEqual(parseSquadSnapshot(valid),valid);
  for (const malformed of [
    'not json', {...valid,token:'private'}, {...valid,name:' Bad'}, {...valid,name:'A\u0080'}, {...valid,name:'\ud800'},
    {...valid,total:2}, {...valid,mode:'seasonal'}, {...valid,seasonId:'another'},
    {...valid,updatedAt:Date.now()+3600000}, {...valid,ready:[ready('__proto__','first')]},
    {...valid,raids:[raid('Woods',[['one','not-in-ready']])]},
    {...valid,raids:[raid('Woods',[['one','first'],['one','first']])]},
    {...valid,raids:[raid('Woods',[['one','first']],[[23,24],[1,2]])]},
    {...valid,raids:[raid('Woods',[['one','first']],[[0,24],[23,24]])]},
    {...valid,raids:[raid('Woods',[['one','first']],[])]}
  ]) assert.throws(()=>parseSquadSnapshot(malformed),/Invalid squad snapshot/);
  assert.throws(()=>parseSquadSnapshot(' '.repeat(512*1024+1)),/too large/);
  assert.doesNotThrow(()=>parseSquadSnapshot({...valid,mode:'seasonal',seasonId:'untar'}));
});

test('squad counts common task and exact objective intersection separately, and ranks only matching raid hours', () => {
  const local=snapshot({raids:[
    raid('Woods',[['one','first'],['two','other']],[[0,6],[22,24]]),
    raid('Customs',[['one','second']])
  ]});
  const friend=snapshot({raids:[
    raid('Woods',[['one','second'],['two','other']],[[1,4],[20,23]]),
    raid('Customs',[['one','second']])
  ]});
  const result=compareSquad(local,[friend]);
  assert.deepEqual(result.commonQuests,['one','two']);
  assert.deepEqual(result.commonObjectives,[['one','first'],['one','second'],['two','other']]);
  assert.deepEqual(result.maps,[
    {map:'Woods',questIds:['one','two'],objectives:[['two','other']],windows:[[1,4],[22,23]]},
    {map:'Customs',questIds:['one'],objectives:[['one','second']],windows:[[0,24]]}
  ]);
  const morning=snapshot({raids:[raid('Woods',[['one','second']],[[6,7]])]});
  assert.deepEqual(compareSquad(local,[friend,morning]).maps,[]);
});

test('time-compatible alternate plans are intersected instead of combining incompatible objectives',()=>{
  const local=snapshot({raids:[
    raid('Woods',[['one','first']],[[0,8]]),
    raid('Woods',[['two','other']],[[0,8]]),
    raid('Woods',[['one','second'],['two','other']],[[20,24]])
  ]});
  const friend=snapshot({raids:[raid('Woods',[['two','other']],[[1,5]])]});
  const result=compareSquad(local,[friend]);
  assert.deepEqual(result.maps,[{map:'Woods',questIds:['two'],objectives:[['two','other']],windows:[[1,5]]}]);
  assert.equal(result.limited,false);
});

test('friends from different modes and season IDs cannot contribute quest progress',()=>{
  const local=snapshot({mode:'seasonal',seasonId:'untar'});
  const previous=snapshot({mode:'seasonal',seasonId:'kord'});
  const permanent=snapshot();
  assert.equal(sameSquadScope(local,previous),false);
  assert.equal(sameSquadScope(local,permanent),false);
  assert.deepEqual(compareSquad(local,[previous,permanent]),{...compareSquad(local),incompatible:2});
  assert.throws(()=>compareSquad(local,Array(SQUAD_MAX_FRIENDS+1).fill(local)),/four friends/);
});

test('comparison stops pathological time boundaries within the declared work budget',()=>{
  const plans=Array.from({length:200},(_,index)=>
    raid('Woods',[['one','first']],[[index/1000,index/1000+0.0005]]));
  const local=snapshot({raids:plans});
  const friend=snapshot({raids:[raid('Woods',[['one','first']],[[20,24]])]});
  const match=compareSquad(local,[friend]);
  assert.equal(match.limited,true);
  assert.deepEqual(match.maps,[]);
});

test('squad share includes only attainable tasks, unfinished available steps, safe compatible raids and the explicit alias',()=>{
  const quest=(id,raid,type='visit')=>({id,name:id,hasRaidFailureConditions:false,objectives:[{id:id+'_step',type,description:id,maps:['Woods'],raid}]});
  const quests=[quest('active',{}),quest('done',{}),quest('blocked',{}),quest('failed',{}),quest('unavailable',{}),
    quest('night',{time:{from:22,to:6}}),quest('handover',{},'giveItem'),quest('receipt',{})];
  const statuses=['active','completed','blocked','failed','unavailable','available','available','active'];
  const state={level:20,completedObjectives:{receipt:['receipt_step']},completedQuests:['done'],name:'PrivateName',companionStreamId:'PrivateId',unlockGoal:{kind:'quest',id:'private'}};
  const ctx={data:{source:{mode:'regular'},quests,items:[]},state,mode:'regular',
    availability:new Map(quests.map((q,i)=>[q.id,{status:statuses[i]}]))};
  // This runs with the shared numeric sweep intervals exported by the clock
  // feature. Its integration must preserve these plans and not round times.
  assert.equal(typeof sweep.sweepTimeSpans,'function');
  const share=makeSquadSnapshot(ctx,'Squad mate',date);
  assert.equal(share.name,'Squad mate');
  assert.equal(share.completed,1);
  assert.equal(share.total,6);
  assert.deepEqual(share.ready,[ready('active','active_step'),ready('night','night_step'),ready('handover','handover_step'),ready('receipt')]);
  assert.deepEqual(share.raids,[raid('Woods',[['active','active_step'],['night','night_step']],[[0,6],[22,24]])]);
  assert.doesNotMatch(JSON.stringify(share),/Private|unlockGoal|completedQuests/);
  assert.deepEqual(state.unlockGoal,{kind:'quest',id:'private'});
  const archived=makeSquadSnapshot({...ctx,readOnly:true},'Squad mate',date);
  assert.deepEqual(archived.ready,[]);
  assert.deepEqual(archived.raids,[]);
});
