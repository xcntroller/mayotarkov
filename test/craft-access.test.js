import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { craftAccess, recipeRequirements } from '../src/craft-access.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { snapshotFile } from '../src/modes.js';
import story from '../src/story-chapters.json' with {type:'json'};

const salewa = '5d8a1a7d7a3dfe597c2e459e', rfid = '5ee4a093a297eb185236194f', stimulant = '66509e8c9398c9c9e10a31bb';
const shortage = '5967733e86f774602332fc84', snatch = '63966fccac6f8f3c677b9d89';
for (const mode of ['regular','pve','seasonal']) {
  test(mode + ' bundled recipes use the installed tier, reward stage and edition for the current character',() => {
    const snapshot = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
    const data = withTaskCatalog(withHideoutCatalog(snapshot),story);
    const med = data.crafts.find(c => c.id === salewa).stationId, intel = data.crafts.find(c => c.id === rfid).stationId;
    const state = {hideoutLevels:{[intel]:1}, activeQuests:[shortage,snatch],edition:'standard'};
    const run = () => craftAccess({data,state,mode});
    assert.match(run().get(salewa).join(' '),/Build Medstation to level 1/);
    assert.deepEqual(run().get(rfid),['Build Intelligence Center to level 2 (currently 1)','Complete Snatch']);
    state.hideoutLevels = {[med]:2,[intel]:2};
    assert.deepEqual(run().get(salewa),[]);
    assert.deepEqual(run().get(rfid),['Complete Snatch']);
    state.completedQuests = [snatch]; state.activeQuests = [];
    assert.deepEqual(run().get(rfid),[]);
    assert.deepEqual(run().get(salewa),['Accept Shortage']);
    assert.match(run().get(stimulant).join(' '),/Edge of Darkness/);
    state.edition = 'unheard';
    assert.match(run().get(stimulant).join(' '),/Edge of Darkness/);
    state.eodEntitlement = true;
    assert.deepEqual(run().get(stimulant),[]);
    const craft = data.crafts.find(c => c.name.startsWith('First Spear Strandhogg'));
    assert.equal(craft.unlockPaths.length,2);
    const bear = data.quests.find(q => q.slug === 'drip-out-part-1-bear');
    state.faction = 'BEAR'; state.completedQuests=[bear.id];state.hideoutLevels[craft.stationId]=craft.level;
    assert.deepEqual(run().get(craft.id),[]);
    state.faction='USEC';
    assert.ok(run().get(craft.id).length,'other faction history cannot unlock this recipe');
    assert.match(craftAccess({data,state,mode:'another'}).get(rfid).join(' '),/unavailable for this mode/);
  });
}

test('ambiguous identical output recipes do not inherit an unidentified recipe reward',() => {
  const productItem = {item:'i',count:1};
  const recipes = [{id:'a',station:'s',level:2,gameEditions:[],productItem}, {id:'b',station:'s',level:2,gameEditions:[],productItem,taskUnlock:'task'}];
  const tasks = {task:{startRewards:{craftUnlock:[{station:'s',level:2,item:'i',count:1}]}}};
  const rules = recipeRequirements(recipes,tasks);
  assert.equal(rules.get('a').unlockUnverified,true);
  assert.deepEqual(rules.get('b').unlockPaths,[{taskUnlock:'task',unlockStages:['start']}]);
});
