import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { extractIntel, objectiveDoorLocks, objectiveRequiresKey } from '../src/map-intel.js';
import { extractionReference } from '../scripts/map-extraction-references.mjs';
import { questMapFile, snapshotFile } from '../src/modes.js';

const read = file => readFile(new URL('../public/data/' + file, import.meta.url));
for (const mode of ['regular','pve','seasonal']) {
  const [atlas, snapshot] = await Promise.all([read(questMapFile(mode)),read(snapshotFile(mode))]);
  const maps = JSON.parse(atlas).maps;
  const {items,quests} = JSON.parse(gunzipSync(snapshot));
  const index = new Map(items.map(item => [item.id,item]));
  const bySlug = slug => maps.find(m => m.slug === slug);
  function exit(slug,name,faction) {
    const map = bySlug(slug);
    const row = map.extracts.find(e => e.name === name && (!faction || e.faction === faction));
    assert.ok(row,slug + ' ' + name);
    return {...extractIntel(map,row),row};
  }
  test(`${mode} atlas separates shared operators, co-op, paid, single-use and activation`, () => {
    const stairs = exit('ground-zero','Nakatani Basement Stairs');
    assert.equal(stairs.type,'ordinary');
    assert.ok(stairs.traits.includes('shared') && !stairs.traits.includes('coop'));
    assert.equal(exit('ground-zero','Scav Checkpoint (Co-op)').type,'coop');
    const train = exit('reserve','Armored Train');
    assert.ok(['train','single-use','shared'].every(t => train.traits.includes(t)) && !train.traits.includes('coop'));
    assert.equal(train.transferKind,null);
    const car = exit('ground-zero','Police Cordon V-Ex');
    assert.equal(car.transferKind,'payment');
    assert.equal(car.type,'paid');
    assert.ok(car.traits.includes('single-use'));
    assert.equal(car.row.transfer.count,mode === 'pve' ? 5000 : 20000);
    const safe = exit('interchange','Saferoom Exfil');
    assert.ok(['key','switch','single-use'].every(t => safe.traits.includes(t)));
    assert.equal(safe.type,'activation');
    const heli = exit('icebreaker','Helicopter');
    assert.ok(['paid','single-use','flare'].every(t => heli.traits.includes(t)));
    assert.equal(index.get(heli.row.transfer.itemId).name,'Euros');
    assert.equal(heli.row.transfer.count,2400);
    assert.equal(exit('the-labyrinth','The Way Up').traits.includes('timed'),true);
    const note = exit('customs',"Smugglers' Boat");
    assert.equal(note.transferKind,'item');
    assert.ok(note.traits.includes('item') && !note.traits.includes('paid'));
    assert.equal(index.get(note.row.transfer.itemId).name,'Note with code word Voron');
    assert.ok(exit('shoreline','Pier Boat').conditions.some(s => s.includes('green signal')));
    assert.ok(!exit('shoreline','Pier Boat').traits.includes('flare'));
    assert.equal(exit('customs','Old Gas Station','scav').type,'ordinary');
    assert.ok(exit('customs','Old Gas Station','pmc').traits.includes('variable'));
    assert.ok(!exit('ground-zero','Mira Ave (Flare)').traits.includes('single-use'));
    assert.ok(!exit('reserve','D-2').traits.includes('single-use'));
    assert.ok(exit('factory','Gate 2').traits.includes('unknown'));
    for (const map of maps) for (const row of map.extracts) {
      const intel = extractIntel(map,row);
      assert.ok(intel.labels.length && intel.labels.every(Boolean),row.name);
      if (intel.type === 'ordinary') assert.equal(intel.transferKind,null);
    }
  });
  test(`${mode} Customs bunker key agrees with the current surveyed door and generator`, () => {
    const info = exit('customs','ZB-1013');
    const keyIds = ['6aa2f6565d82e97ee9076820'];
    assert.equal(index.get(keyIds[0]).name,'ZB-1013 key');
    assert.deepEqual(info.row.keyIds,keyIds);
    assert.deepEqual(extractionReference('customs',info.row.name,mode,info.row.faction).keyIds,keyIds);
    assert.ok(bySlug('customs').locks.some(lock => lock.lockType === 'door' && keyIds.includes(lock.keyId)));
    assert.ok(info.traits.includes('switch') && info.traits.includes('key'));
  });
  test(`${mode} objective pins identify a physically surveyed door, excluding alternatives, containers and incidental quest keys`, () => {
    function lookup(questName, text) {
      const q = quests.find(q => q.name === questName);
      const o = q?.objectives.find(o => o.description.includes(text));
      assert.ok(o,questName + ': ' + text);
      return [q,o];
    }
    const [q,o] = lookup('Golden Swag','Stash a regular Zibbo lighter');
    const map = bySlug('customs');
    const objectivePoint = map.locations.find(loc => loc.questId === q.id && loc.objectiveId === o.id);
    const [door] = objectiveDoorLocks(index,q,o,map);
    assert.ok(objectiveRequiresKey(index,q,o,map));
    assert.equal(door.id,'315b55cd343d40c8f99d702cee2927bcf13f6220');
    assert.equal(index.get(door.keyId).name,'Dorm room 303 key');
    assert.notDeepEqual([door.x,door.y],[objectivePoint.x,objectivePoint.y]);
    // No floor guessing or snapping if a second door would fit or there is no survey.
    assert.deepEqual(objectiveDoorLocks(index,q,o,{...map,locks:[door,{...door,id:'another'}]}),[]);
    assert.deepEqual(objectiveDoorLocks(index,q,o,{...map,locks:[{...door,x:null}]}),[]);
    assert.deepEqual(objectiveDoorLocks(index,q,o,{...map,name:'Woods',locations:[]}),[]);
    assert.equal(objectiveRequiresKey(index,q,o,{...map,name:'Woods',locations:[]}),false);
    assert.deepEqual(objectiveDoorLocks(index,q,{...o,raid:{},itemNeeds:[]},map),[]);
    assert.equal(objectiveRequiresKey(index,q,{...o,raid:{},itemNeeds:[]},map),false);
    const alt = {...o,raid:{keyGroups:[['a','b']]},itemNeeds:[]};
    assert.equal(objectiveRequiresKey(index,q,alt,map),true);
    assert.deepEqual(objectiveDoorLocks(index,q,alt,map),[]);
    assert.deepEqual(objectiveDoorLocks(index,...lookup('Background Check','bronze pocket watch'),map),[]);
    assert.equal(objectiveRequiresKey(index,...lookup('Background Check','bronze pocket watch'),map),true);
    const mole = quests.find(q => q.name === 'Saving the Mole');
    for (const o of mole.objectives) {
      assert.deepEqual(objectiveDoorLocks(index,mole,o,bySlug('ground-zero')),[]);
      assert.equal(objectiveRequiresKey(index,mole,o,bySlug('ground-zero')),false);
    }
    assert.deepEqual(objectiveDoorLocks(index,...lookup('The Secret Recipe','red vial at the TerraGroup office'),bySlug('streets-of-tarkov')),[]);
    assert.equal(objectiveRequiresKey(index,...lookup('The Secret Recipe','red vial at the TerraGroup office'),bySlug('streets-of-tarkov')),false);
  });
}

test('an unpublished condition or operator never implies ordinary, co-op or single-use', () => {
  const unknown = extractIntel({slug:'reserve'},{name:'Unsurveyed exit',faction:'shared'});
  assert.equal(unknown.type,'unknown');
  assert.deepEqual(unknown.traits,['unknown','shared']);
  const newPaid = extractIntel({slug:'future'},{name:'New exit',transfer:{itemId:'5449016a4bdc2d6f028b456f'}});
  assert.equal(newPaid.type,'paid');
  assert.ok(!newPaid.traits.includes('single-use'));
  assert.equal(newPaid.sourceUrl,null);
});
