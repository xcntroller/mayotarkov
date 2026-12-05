import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { MODES, snapshotFile } from '../src/modes.js';
import { questAvailability } from '../src/availability.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { withQuestStartReference } from '../src/quest-start-reference.js';
import { reviewedRaidRoute } from '../src/reviewed-raid-routes.js';
import story from '../src/story-chapters.json' with { type:'json' };

for (const mode of Object.keys(MODES)) {
  const blob = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  const raw = JSON.parse(gunzipSync(blob));
  const data = withTaskCatalog(raw, story);
  const quests = new Map(data.quests.filter(q => q.kind === 'side').map(q => [q.slug,q]));
  const base = {level:79, edition:'standard', traderLevels:Object.fromEntries(Object.keys(data.traderLoyalty).map(id => [id,4]))};
  const states = (patch = {}) => questAvailability(data,{...base,...patch});
  const know = quests.get('know-your-place');
  const peace = quests.get('peacekeeping-mission');
  const wergild = quests.get('compensation-for-damage-wergild');
  const fence = '579dc571d53a0658a154fbec';
  const peacekeeper = '5935c25fb3acc3127c3d8cd9';

  test(mode + ' named Wiki quests use current loyalty and batch gates with the historical differences cited', () => {
    const initial = states();
    assert.equal(initial.get(know.id).status,'available');
    assert.equal(know.gates.minimumLevel,mode === 'seasonal' ? 0 : 27);
    assert.equal(states({traderLevels:{'5ac3b934156ae10c4430e83c':2}}).get(know.id).status,'blocked');
    assert.ok(know.startReference.notes.some(n => n.text.includes('The Blood of War') && n.source.includes('know-your-place')));
    assert.equal(initial.get(peace.id).status,'blocked');
    const eligible = initial.get(peace.id).reasons.find(r => r.qualifyingQuestIds);
    assert.equal(eligible.requiredCount,1);
    assert.ok(!eligible.qualifyingQuestIds.includes(peace.id));
    const samples = quests.get('samples').id;
    assert.ok(eligible.qualifyingQuestIds.includes(samples));
    assert.equal(states({activeQuests:[samples]}).get(peace.id).status,'blocked');
    assert.equal(states({completedQuests:[samples],traderLevels:{[peacekeeper]:3}}).get(peace.id).status,'blocked');
    assert.equal(states({completedQuests:[samples]}).get(peace.id).status,'available');
    assert.ok(peace.startReference.notes.some(n => n.text.includes('Lend-Lease') && n.source.includes('peacekeeping-mission')));
  });

  test(mode + ' Wiki gap coverage resolves the documented conditions and leaves mode-specific or changed gates intact', () => {
    const before = states();
    assert.equal(states({traderStanding:{[fence]:-3}}).get(wergild.id).status,'available');
    assert.equal(states({traderStanding:{[fence]:-2.99}}).get(wergild.id).status,'blocked');
    for (const slug of ['biochemistry','peaceful-atom','wiring-the-vessel']) {
      const row = quests.get(slug);
      assert.equal(before.get(row.id).status,'blocked');
      assert.equal(states({activeQuests:[row.prerequisites[0]]}).get(row.id).status,'blocked');
      assert.equal(states({completedQuests:[row.prerequisites[0]]}).get(row.id).status,'available');
      assert.deepEqual(row.gates.missingFields,['otherRequirements']);
    }
    const original = raw.quests.find(q => q.id === wergild.id);
    for (const gates of [
      {...original.gates,missingFields:['taskRequirements','otherRequirements']},
      {...original.gates,traders:[{...original.gates.traders[0],value:-4}]},
    ]) {
      const revised = withQuestStartReference({...raw,quests:[{...original,gates}]});
      assert.ok(!revised.quests[0].startReference?.coversMissingOther);
    }
    if (mode === 'seasonal') {
      assert.ok(before.get(quests.get('provide-viewership').id).reasons.some(r => r.unknownKind === 'source'));
      assert.ok(!quests.get('scope-the-clearing').startReference.coversMissingOther);
    } else {
      const postponed = quests.get('postponed-reward-' + (mode === 'pve' ? 'pve' : 'pvp') + '-zone');
      const id = postponed.requirements[0].id;
      assert.equal(states({completedQuests:[id]}).get(postponed.id).status,'available');
      assert.equal(states({level:34,completedQuests:[id]}).get(postponed.id).status,'blocked');
      const scope = quests.get('scope-the-clearing');
      assert.equal(states({completedQuests:scope.prerequisites}).get(scope.id).status,'available');
    }
    if (mode === 'regular') {
      for (const [rank,level] of [[1,30],[2,35],[3,40]]) {
        const quest = quests.get('new-beginning-' + (rank + 1));
        assert.equal(states({level,prestige:rank - 1}).get(quest.id).status,'blocked');
        assert.equal(states({level:level - 1,prestige:rank}).get(quest.id).status,'blocked');
        assert.equal(states({level,prestige:rank}).get(quest.id).status,'available');
      }
    }
  });

  test(mode + ' linked-raid verification requires the matching objectives, order of transit and counts', () => {
    const routes = know.objectives.map(o => reviewedRaidRoute(know,o));
    assert.deepEqual(routes.map(r => r.stage),[1,2,3]);
    assert.ok(routes.every(r => r.from === 'Streets of Tarkov' && r.to === 'Interchange' && r.source === know.wikiUrl + '#Guide'));
    assert.equal(reviewedRaidRoute(peace,know.objectives[0]),null);
    const changed = {...know,objectives:know.objectives.map((o,i) => i === 1 ? {...o,raid:{...o.raid,exitName:'OTHER'}} : o)};
    assert.equal(reviewedRaidRoute(changed,changed.objectives[0]),null);
    assert.equal(reviewedRaidRoute(know,{...know.objectives[0],count:10}),null);
  });
}

test('a shared quest batch excludes impossible self-requirements while keeping alternative completions', () => {
  const variableId = 'batch';
  const condition = {id:'goal',type:'globalVariable',variableId,value:1,compare:'>='};
  const source = {mode:'regular',url:'https://tarkovtracker.org/'};
  const quests = ['self','other'].map(id => ({
    id, gates:{minimumLevel:0,other:[condition]}, requirements:[],
  }));
  const pools = {
    [variableId]:{ verification:'verified', coverage:'complete', loyaltyLevel:4, traderId:'trader',
      counter:{type:'taskGroupCompletions',groups:[['self','A'],{anyOf:['self','B']},['C'],{anyOf:['self']}]},
    },
  };
  const entry = {source,pools,tasks:Object.fromEntries(quests.map(q => [q.id,{conditions:{goal:condition}}]))};
  const result = withQuestStartReference({source,quests},{modes:{regular:entry}});
  assert.deepEqual(result.quests[0].gates.other[0].counter.groups,[{anyOf:['B']},['C']]);
  assert.deepEqual(result.quests[1].gates.other[0].counter.groups,pools.batch.counter.groups);
});
