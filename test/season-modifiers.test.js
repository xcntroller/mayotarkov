import test from 'node:test';
import assert from 'node:assert/strict';
import { KORD_SEASON_ID } from '../src/modes.js';
import { activeSeasonModifiers, modifierPoints, modifierView, normalizeSeasonModifiers, personalModifiers, untarCard } from '../src/season-modifiers.js';
import { validateBackup } from '../src/profile-backup.js';

const untar = {id:'season-two',name:'UNTAR Control'};
const kord = {id:KORD_SEASON_ID,name:'Kord Breach'};
const ctx = (mode,season) => ({mode,data:{source:{mode,season}},state:{seasonModifiers:['safecracker'],untarPlan:['lockpicker']}});

test('UNTAR only applies to its Seasonal character and Kord choices remain a draft', () => {
  for (const [mode,season] of [['regular',untar],['pve',untar],['seasonal',kord],['seasonal',{...kord,name:'UNTAR Control'}],
    ['seasonal',{id:'three',name:'Season Three'}], ['seasonal',null]]) {
    assert.equal(activeSeasonModifiers(ctx(mode,season)),null);
  }
  assert.equal(modifierView('seasonal',kord),'draft');
  assert.equal(modifierView('pve',untar),null);
  assert.deepEqual([...activeSeasonModifiers(ctx('seasonal',untar))], ['safecracker']);
  assert.equal(activeSeasonModifiers({...ctx('seasonal',untar),state:{}}).size,0);
});

test('the published card has six global rules and 56 independently counted personal choices', () => {
  assert.deepEqual([untarCard.global.length,untarCard.positive.length,untarCard.negative.length],[6,31,25]);
  assert.equal(new Set(personalModifiers.map(row=>row.id)).size,56);
  assert.ok(untarCard.positive.every(row => row.effect && row.points < 0));
  assert.ok(untarCard.negative.every(row => row.effect && row.points > 0));
  assert.equal(modifierPoints(['lockpicker','lockpicker','no-flea-market','unknown']),7);
  assert.deepEqual(normalizeSeasonModifiers(['smart-pmcs','lockpicker','lockpicker']),['lockpicker']);
  const backup = {format:'mayotarkov-journal',version:1,characters:{'seasonal.kord':{untarPlan:['safecracker']},'seasonal.untar':{seasonModifiers:['no-flea-market']}},shopRewards:[]};
  assert.deepEqual(validateBackup(backup),backup);
  backup.characters['seasonal.untar'].seasonModifiers=5;
  assert.throws(()=>validateBackup(backup),/Invalid seasonModifiers/);
});
