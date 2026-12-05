import test from 'node:test';
import assert from 'node:assert/strict';
import { keyringRows, renderKeyring } from '../src/keyring.js';
import { questLocation } from '../src/quest-workspace.js';

const items = [
  {id:'key',name:'Test key',shortName:'TEST',types:['keys'],category:'Customs'},
  {id:'card',name:'Test keycard',types:['keys']},
  {id:'unknown',name:'Unmapped key',types:['keys']},
  {id:'case',name:'Keycard holder',types:['container']},
];
const maps = [
  {id:'c',name:'Customs',extracts:[{name:'Lift',keyIds:['key']}]},
  {id:'l',name:'The Lab',accessKeys:['card'],locks:[{keyId:'key'}]},
  {id:'d',name:'The Lab (Dark)',locks:[{keyId:'key'}]},
];

test('the keyring includes unsurveyed keys, keycards, and removable old records by ID', () => {
  const rows = keyringRows({items},maps,['key','gone']);
  assert.deepEqual(rows.map(row=>row.id),['key','card','gone','unknown']);
  assert.deepEqual(rows[0].maps,['Customs','The Lab']);
  assert.deepEqual(rows[1].maps,['The Lab']);
  assert.deepEqual(rows[3].maps,[]);
  assert.equal(rows.find(row=>row.id==='gone').owned,true);
  assert.equal(rows.find(row=>row.id==='key').owned,true);
});

test('the keyring is addressable, usable without an atlas, and read-only in archived mode', () => {
  assert.deepEqual(questLocation('#quests/keyring'),{tab:'keyring',href:'#quests/keyring'});
  const html = renderKeyring({characterKey:'archived',data:{items},keyringMaps:[],state:{ownedKeys:['card']},readOnly:true});
  assert.match(html,/1 \/ 3 owned/);
  assert.match(html,/data-kr-key="card" checked disabled/);
  assert.equal((html.match(/ disabled/g)||[]).length,3);
});
