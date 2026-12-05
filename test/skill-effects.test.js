import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { ELITE_LEVEL, effectRate, effectValue, skillGuide } from '../src/skill-effects.js';
import { focusSkill, renderProgress, bindProgress, refreshSkillEditor } from '../src/progress.js';
import { MODES, snapshotFile } from '../src/modes.js';

const skills = mode => JSON.parse(gunzipSync(readFileSync(new URL('../public/data/' + snapshotFile(mode), import.meta.url)))).skills;
const values = (id, index, levels) => levels.map(level => effectValue(skillGuide(id).effects[index], level));

test('all 35 published skills in each game mode have an elite reference and supported level outputs', () => {
  for (const mode of Object.keys(MODES)) {
    const catalogue = skills(mode);
    assert.equal(new Set(catalogue.map(row => row.id)).size, 35);
    for (const row of catalogue) {
      const guide = skillGuide(row.id);
      assert.ok(guide.elite.length, row.id);
      assert.match(row.url, /^https:\/\//);
      for (const effect of guide.effects) {
        assert.ok(effectRate(effect));
        for (let level = 0; level <= ELITE_LEVEL; level += 1) {
          assert.doesNotMatch(effectValue(effect,level), /undefined|NaN|Infinity/, row.id);
        }
      }
    }
  }
  assert.equal(skillGuide('New unpublished skill'),null);
  assert.equal(skillGuide('constructor'),null);
});

test('linear bonuses respect signs, decimals, caps and effects specific to elite', () => {
  assert.deepEqual(values('Endurance',0,[0,1,25,50,51]),['0%','+1%','+25%','+50%','+70%']);
  assert.deepEqual(values('Vitality',1,[39,40,49,50,51]),['−19.5%','−20%','−20%','−20%','−20%']);
  assert.deepEqual(values('Crafting',0,[0,1,3,50,51]),['0%','−0.75%','−2.25%','−37.5%','−37.5%']);
  assert.deepEqual(values('Surgery',1,[50,51]),['−50%','−100%']);
  assert.deepEqual(values('CovertMovement',1,[50,51]),['−30%','−60%']);
  assert.deepEqual(values('Throwing',1,[50,51]),['−50%','−100%']);
});

test('magazine check milestones and repair enhancement strength advance only at documented tiers', () => {
  assert.deepEqual(values('MagDrills',3,[0,9,10,19,20,51]),['Basic','Basic','Approximate','Approximate','Exact','Exact']);
  assert.deepEqual(values('HeavyVests',3,[2,3,8,9,48,49,51]),['Locked','−3%','−3%','−4%','−10%','−11%','−11%']);
  assert.deepEqual(values('WeaponTreatment',3,[2,3,6,7,46,47,51]),['Locked','−5%','−5%','−6%','−15%','−16%','−16%']);
});

test('the skill dossier distinguishes listed effects, actual boosts and elite-only benefits', () => {
  const window = new Window();
  const main = window.document.createElement('main');
  window.document.body.append(main);
  const catalogue = skills('seasonal');
  const ctx = { route:'skills', mode:'seasonal', readOnly:true, characterKey:'archived', state:{skillLevels:{Intellect:12,HMG:10,Search:51}}, data:{skills:catalogue}, esc:String, icon:()=>'' };
  const open = id => { focusSkill(id); main.innerHTML=renderProgress(ctx); bindProgress(ctx,main); return main.querySelector('.progress-detail'); };
  const intellect = open('Intellect');
  assert.match(intellect.querySelector('label').textContent,/PvP Seasonal/);
  assert.equal(intellect.querySelector('input').disabled,true);
  assert.match(intellect.querySelector('.skill-comparison').textContent,/\+24%/);
  assert.match(intellect.querySelector('tbody tr:last-child').textContent,/Inactive\s+Listed \+100%/);
  assert.match(intellect.querySelector('.skill-elite h3').textContent,/Inactive/);
  assert.ok(refreshSkillEditor(ctx,main));
  assert.ok([...intellect.querySelectorAll('[data-step]')].every(button => button.disabled));
  const heavy = open('HMG');
  assert.match(heavy.querySelector('tbody tr').textContent,/Unverified\s+Listed \+20%/);
  const search = open('Search');
  assert.match(search.querySelector('.skill-elite h3').textContent,/Active/);
  assert.match(search.querySelector('.skill-note').textContent,/Attention/);
  assert.match(open('Melee').textContent,/placeholders/);
  assert.match(main.querySelector('.page-heading').textContent,/Seasonal modifiers/);
  window.happyDOM.abort();
});

test('UNTAR separates starting levels from observations and shows each training rule', () => {
  const state = {skillLevels:{Crafting:41},seasonModifiers:['fast-crafting','introvert','prodigy','hercules']};
  const ctx = {route:'skills',mode:'seasonal',characterKey:'s2',esc:String,icon:()=>'',
    data:{source:{mode:'seasonal',season:{id:'s2',name:'UNTAR Control'}},skills:skills('seasonal')}, state};
  const window = new Window(), main = window.document.createElement('main');
  const paint = id => {focusSkill(id);main.innerHTML = renderProgress(ctx);return main.querySelector('.progress-detail');};
  assert.equal(paint('Strength').querySelector('input').value,'20');
  const crafting = paint('Crafting');
  assert.equal(crafting.querySelector('input').value,'41');
  assert.match(crafting.textContent,/Fast Crafting gives \+100%/);
  assert.match(main.querySelector('header').textContent,/Smart PMCs \+25%.*Prodigy \+20%.*Introvert \+30% solo/);
  state.seasonModifiers.push('average');
  assert.equal(paint('Health').querySelector('input').disabled,true);
  assert.equal(paint('Health').querySelector('input').value,'30');
  assert.equal(paint('Strength').querySelector('input').value,'');
  assert.match(paint('Strength').textContent,/starting levels conflict/);
  assert.equal(paint('Crafting').querySelector('input').value,'41');
  assert.deepEqual(state.skillLevels,{Crafting:41});
  ctx.data.source.season.name = 'Kord Breach';
  assert.equal(paint('Strength').querySelector('input').value,'0');
  assert.doesNotMatch(main.textContent,/Smart PMCs|Hercules/);
  window.happyDOM.abort();
});
