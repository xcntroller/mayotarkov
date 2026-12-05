import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {Window} from 'happy-dom';
import {snapshotFile} from '../src/modes.js';
import {withTaskCatalog} from '../src/task-catalog.js';
import story from '../src/story-chapters.json' with {type:'json'};
import {questAvailability} from '../src/availability.js';
import {traderProgress} from '../src/quest-milestones.js';
import {selectStonks,stonksAnalysis} from '../src/stonks-strategies.js';
import {bindStonks,renderStonks} from '../src/stonks.js';

const modeData = mode => withTaskCatalog(JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url)))),story);
const filters = {strategy:'trader',access:'unlocked',sort:'rank',search:''};
const spa = '5a03173786f77451cb427172', service = '639135534b15ca31f76bc317';

for (const mode of ['regular','pve']) {
  test(mode+' M67 needs Peacekeeper LL3 and the current completion, independent of price freshness',() => {
    const data = modeData(mode);
    const item = data.items.find(q => q.slug === 'm67-hand-grenade');
    const offer = item.buyOffers.find(o => o.traderId);
    assert.equal(offer.taskUnlock,service);
    assert.ok(offer.unlockAlternatives.some(path => path.taskUnlock === spa));
    const state = {level:79, faction:'USEC', edition:'standard', completedQuests:[spa],traderLevels:{[offer.traderId]:2}};
    const ctx = {mode,state,data:{...data,items:[item]}};
    const run = () => {
      ctx.traderProgress = traderProgress(ctx.data,state);
      ctx.availability = questAvailability(ctx.data,state,Date.now(),ctx.traderProgress);
      return stonksAnalysis(ctx).rows;
    };
    const locked = selectStonks(run(),{...filters,access:'locked'})[0];
    assert.deepEqual(locked.gates,['Peacekeeper LL3','Complete Your Car Needs a Service']);
    state.traderLevels[offer.traderId] = 3;
    state.activeQuests = [service];
    assert.equal(selectStonks(run(),filters).length,0);
    state.completedQuests.push(service);
    const [accessible] = selectStonks(run(),filters);
    assert.deepEqual(accessible.gates,[]);
    assert.equal(accessible.quality,'Saved copy');
    assert.equal(accessible.actionable,false);
    state.traderLevels[offer.traderId] = 2;
    assert.deepEqual(selectStonks(run(),{...filters,access:'locked'})[0].gates,['Peacekeeper LL3']);
  });
}

test('character desk and exact offer plan links follow a real gated sale as the character changes',async t => {
  const full = modeData('regular');
  const plate = full.items.find(i => i.slug === 'ballistic-plate-case');
  const offer = plate.buyOffers.find(o => o.traderId);
  const target = full.quests.find(q => q.id === offer.taskUnlock);
  assert.equal(target.name,'Setting Priorities');
  const state = {level:79,edition:'standard',faction:'USEC',completedQuests:[],traderLevels:{[offer.traderId]:4}};
  const ctx = {data:full,mode:'regular',state};
  ctx.traderProgress = traderProgress(full,state);
  ctx.availability = questAvailability(full,state,Date.now(),ctx.traderProgress);
  const free = stonksAnalysis(ctx).rows.find(r => r.strategy === 'trader' && !r.gates.length && !r.offer.taskUnlock);
  assert.ok(free);
  ctx.data = {...full,items:[plate,free.item]};
  const win = new Window(), root=win.document.body;
  t.after(() => win.happyDOM.close());
  function view() {
    ctx.traderProgress = traderProgress(ctx.data,state);
    ctx.availability = questAvailability(ctx.data,state,Date.now(),ctx.traderProgress);
    root.innerHTML=renderStonks(ctx);
    bindStonks(ctx,root);
    root.querySelector('[data-st-strategy="trader"]').click();
  }
  function access(value) {
    const select=root.querySelector('[data-st-select="access"]');
    select.value=value;
    select.dispatchEvent(new win.Event('change',{bubbles:true}));
  }
  view();
  assert.equal(root.querySelector('[data-st-select="access"]').value,'character');
  assert.equal(root.querySelector('[data-st-item="'+plate.id+'"]'),null);
  assert.ok(root.querySelector('[data-st-item="'+free.item.id+'"]'));
  const search = root.querySelector('[data-st-search]');
  search.value = plate.name;
  search.dispatchEvent(new win.Event('input',{bubbles:true}));
  assert.equal(root.querySelector('.st-signal'),null,'a search matching only a gated item must remain empty');
  assert.equal(root.querySelector('[data-st-strategy="trader"] b').textContent,'0');
  root.querySelector('[data-st-locked]').click();
  assert.equal(root.querySelector('[data-st-select="access"]').value,'locked');
  const row = root.querySelector('[data-st-item="'+plate.id+'"]').closest('article');
  assert.match(row.querySelector('.st-access').textContent,/Complete Setting Priorities/);
  row.querySelector('[data-st-expand]').click();
  const link=row.querySelector('a[href^="#quests/unlock?item="]');
  const params=new URLSearchParams(link.hash.split('?')[1]);
  assert.deepEqual([...params.values()],[plate.id,offer.traderId,String(offer.level),target.id]);
  state.completedQuests=[target.id];
  view();
  access('character');
  assert.ok(root.querySelector('[data-st-item="'+plate.id+'"]'));
});

test('per-mode cash offer distinguishes the PvE PS reward disagreement from verified routes elsewhere',async () => {
  const {traderGates} = await import('../src/stonks-strategies.js');
  const part2 = '59c50a9e86f7745fef66f4ff', part3 = '59c50c8886f7745fed3193bf';
  for (const mode of ['regular','pve','seasonal']) {
    const data = modeData(mode);
    const offer = data.items.find(i => i.slug === '762x39mm-ps-gzh').buyOffers.find(o => o.traderId);
    const env = {market:{source:{mode}}, traders:new Map([[offer.traderId,{accessible:true,level:3}]]),
      quests:new Map(data.quests.map(q => [q.id,q.name])),recorded:new Map([[part2,'complete']])};
    const gates=traderGates(offer,false,env);
    if (mode === 'pve') assert.match(gates.join(', '),/Complete The Punisher - Part 3 or Verify.*Part 2/);
    else assert.deepEqual(gates,[]);
    env.recorded = new Map([[part3,'complete']]);
    assert.deepEqual(traderGates(offer,false,env),[],'direct sale gate works in every mode');
  }
});
