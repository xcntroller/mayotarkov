import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { snapshotFile } from '../src/modes.js';
import { questFacts } from '../src/quest-objectives.js';
import { questKeyGrants, questKeyRows } from '../src/quest-keys.js';
import { questStatusPatch } from '../src/quests.js';

for (const mode of ['regular','pve','seasonal']) {
  const data = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const items = new Map(data.items.map(item => [item.id,item]));
  const q = data.quests.find(q => q.slug === 'chemical-part-2');
  const cabinet = '5780cfa52459777dfb276eb1';
  test(mode+' marks issued keys once on acceptance or completion and respects a later manual removal',() => {
    assert.deepEqual(q.startingKeys,[cabinet]);
    const [row] = questKeyRows(q,items);
    assert.equal(row.item.id,cabinet); assert.ok(row.supplied); assert.deepEqual([...row.maps],['Customs']);
    const state = {ownedKeys:['mine'],activeQuests:[],completedQuests:[]};
    assert.deepEqual(questKeyGrants([q],state),{});
    const accepted = {...state,...questStatusPatch(state,q,'active')};
    assert.deepEqual(accepted.ownedKeys,['mine',cabinet]);
    const removed = {...accepted,ownedKeys:['mine']};
    assert.deepEqual(questKeyGrants([q],removed),{});
    assert.equal(questStatusPatch(removed,q,'completed').ownedKeys,undefined);
    assert.deepEqual(questKeyGrants([q],{...state,completedQuests:[q.id]}).ownedKeys,['mine',cabinet]);
    assert.deepEqual(questKeyGrants([q],{...state,failedQuests:[q.id]}),{});
  });
  test(mode+' shows the current Dorm 303 route without bringing back the former Golden Swag trailer key',() => {
    const swag=data.quests.find(q=>q.slug==='golden-swag');
    assert.deepEqual(questKeyRows(swag,items).map(r=>r.item.id),['593aa4be86f77457f56379f8']);
  });
}
test('only actual positive starting grants for key items are put on the ring',()=>{
  const feeds={items:{items:{key:{types:['keys']},cash:{types:['money']},other:{types:['keys']}}}};
  const q={startRewards:{items:[{item:'key',count:1},{item:'cash',count:3},{item:'key',count:2},{item:'other',count:0}]},finishRewards:{items:[{item:'other',count:1}]}};
  assert.deepEqual(questFacts(q,feeds).startingKeys,['key']);
});
