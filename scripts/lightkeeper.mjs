// The current Lightkeeper access chain is present in TarkovTracker ahead of the tarkov.dev task feed.
import assert from 'node:assert/strict';
import { writeFile, rename } from 'node:fs/promises';
import { objectiveFacts, questFacts } from '../src/quest-objectives.js';

const api = 'https://tarkovtracker.org/api/tarkov/';
const patch = 'https://steamdb.info/patchnotes/25187105/';
const finale = '625d700cc48e6c62a440fab5';
const first = 'placeholder_to_the_light_trust_but_verify';
const modes = {regular:'regular', pve:'pve', seasonal:'pvp-season'};

async function fetchJSON(url) {
  const response = await fetch(url, {signal:AbortSignal.timeout(60000)});
  if (!response.ok) throw new Error('HTTP ' + response.status + ' on ' + url);
  return response.json();
}

function accessChain(rows, strings) {
  const local = key => strings[key] || key;
  const byId = new Map(rows.map(q => [q.id,q]));
  const chain = [];
  const seen = new Set();
  function visit(id) {
    if (seen.has(id)) return;
    seen.add(id);
    const q = byId.get(id);
    assert.ok(q && local(q.name).startsWith('To the Light - '), 'Review this access-chain prerequisite: ' + id);
    for (const r of q.taskRequirements || []) {
      assert.deepEqual(r.status,['complete'], 'Review alternate completion routes before tagging them as required');
      visit(r.task.id);
    }
    const requirements = (q.taskRequirements || []).map(r => ({id:r.task.id,statuses:r.status}));
    const traders = (q.normalizedTraderRequirements || []).map(r => ({
      id:r.id, traderId:r.trader.id, trader:local(r.trader.name), type:r.requirementType, compare:r.compareMethod, value:r.value,
    }));
    // Patch 1.1.5.0 requires LL3 from all seven standard traders, including Prapor.
    if (id === first && !traders.some(r => r.trader === 'Prapor')) {
      traders.push({traderId:'54cb50c76803fa8b248b4571',trader:'Prapor',type:'level',compare:'>=',value:3});
    }
    const feeds = {tasks_en:strings};
    const objectives = q.objectives.map(raw => {
      const description = local(raw.description);
      const facts = objectiveFacts(raw, feeds, description);
      // These objectives are one linked operation (including transits); separate map counts would be misleading.
      if (q.normalizedName === 'to-the-light-clip-their-wings' || q.normalizedName === 'to-the-light-false-call') facts.raid.unverified = true;
      return {...facts,id:raw.id,description,optional:!!raw.optional,count:raw.count ?? 1};
    });
    const map = q.map && local(q.map.name);
    const other = (q.otherRequirements || []).filter(r => r.type !== 'storyObjective').map(r => {
      assert.equal(r.type,'dialogue','Review new Lightkeeper start condition');
      return {id:r.id,type:'dialogue',label:id === first ? 'Ask Mechanic about working with Lightkeeper' : undefined,traders:(r.traders || []).map(traderId => {
        assert.equal(traderId,'5a7c2eca46aef81a7ca2145d');
        return 'Mechanic';
      })};
    });
    chain.push({
      id,slug:q.normalizedName,name:local(q.name),trader:local(q.trader.name),level:q.minPlayerLevel || null,
      xp:q.experience ?? 0,faction:q.factionName || 'Any',...questFacts(q,feeds),
      lightkeeperRequired:true,supplement:'lightkeeper',wikiUrl:local(q.wikiLink),url:local(q.wikiLink),
      maps:[...new Set([map,...objectives.flatMap(o=>o.maps)].filter(Boolean))],map:map || 'Various maps',
      objectives,prerequisites:requirements.map(r=>r.id),requirements,
      gates:{minimumLevel:q.minPlayerLevel || null,traders,other,delayMin:q.availableDelaySecondsMin||0,
        delayMax:q.availableDelaySecondsMax||0,excludes:(q.failConditions||[]).filter(r=>r.type==='taskStatus').map(r=>({id:r.task?.id||r.task,statuses:r.status})),incomplete:false},
    });
  }
  visit(finale);
  assert.equal(chain[0].id,first,'Review the start of the Lightkeeper route');
  return chain;
}

const seasonURL = 'https://json.tarkov.dev/pvp-season/season';
const seasonId = (await fetchJSON(seasonURL)).data.id;
assert.ok(seasonId, 'Missing seasonal identity');
const [stringsDoc,...catalogues] = await Promise.all([
  fetchJSON(api + 'strings?lang=en&gameMode=regular'),
  ...Object.values(modes).map(mode => fetchJSON(api + 'tasks-core?gameMode=' + mode)),
]);
const normalized = catalogues.map(doc => {
  assert.equal(doc.dataOverlay.sha256,stringsDoc.dataOverlay.sha256,'Fetch matching catalogue/localization revisions');
  return accessChain(doc.data.tasks,stringsDoc.data.strings);
});
for (const rows of normalized) assert.deepEqual(rows,normalized[0],'This mode now needs its own Lightkeeper route');
const result = {source:api+'tasks-core?gameMode=regular',release:stringsDoc.dataOverlay.version,patch,
  seasonIds:[seasonId],modes:Object.keys(modes),quests:normalized[0]};
assert.equal((await fetchJSON(seasonURL)).data.id,seasonId,'Season changed during verification');
const dest = new URL('../src/lightkeeper.json',import.meta.url), temp = new URL(dest.href+'.tmp');
await writeFile(temp,JSON.stringify(result,null,2)+'\n');
await rename(temp,dest);
console.log('Verified ' + result.quests.length + ' mandatory Lightkeeper tasks across three mode catalogues.');
