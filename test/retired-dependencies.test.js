import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { questAvailability } from '../src/availability.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import { craftAccess } from '../src/craft-access.js';
import { retiredQuestIds } from '../src/quest-retirements.js';
import { collectNeededItems } from '../src/needed-items.js';
import { planUnlock } from '../src/unlock-goals.js';
import { renderItem, renderEconomy } from '../src/economy.js';
import { esc, formatMoney, icon } from '../src/ui.js';
import { snapshotFile } from '../src/modes.js';
import chapters from '../src/story-chapters.json' with {type:'json'};

const oldGlory = '639135b04ed9512be67647d7', glory = '64f5aac4b63b74469b6c14c2';
const supply = '596a0e1686f7741ddf17dbee', sabotage = '596a101f86f7741ddb481582';
const spaTwo = '5a03173786f77451cb427172', m67 = '58d3db5386f77426186285a0';

for (const mode of ['regular','pve','seasonal']) {
  const snapshot = JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const data = withTaskCatalog(snapshot,chapters);
  test(mode + ' keeps the current CPSU quest as a Prapor LL2 counter member without migrating historical progress', () => {
    const target = '64f5deac39e45b527a7c4232';
    const pool = ids => questAvailability(data,{completedQuests:ids}).get(target).reasons.find(r => r.qualifyingQuestIds?.includes(glory));
    assert.equal(pool([oldGlory]).completedCount,0);
    assert.equal(pool([glory]).completedCount,1);
    assert.equal(pool([glory,oldGlory]).completedCount,1);
    assert.ok(!pool([]).qualifyingQuestIds.includes(oldGlory));
    const retired = retiredQuestIds(mode);
    for (const q of data.quests) {
      for (const req of q.requirements || []) assert.ok(!retired.has(req.id),q.name+' has a retired prerequisite');
      for (const o of q.objectives || []) assert.ok(!retired.has(o.taskRequirement?.id),q.name+' has a retired objective target');
      for (const via of [...q.kappaPath?.via || [],...q.kappaOptions || []]) assert.ok(!retired.has(via.questId),q.name+' has a retired Kappa step');
    }
  });

  test(mode + ' drops the closed Supply Plans alternative while preserving a recorded conflicting handover', () => {
    const needs = profile => collectNeededItems(data,profile).filter(row => row.quest?.id === supply);
    const fresh = questAvailability(data,{}).get(supply);
    assert.ok(!fresh.reasons.some(r => r.excludedQuest || r.key?.includes(sabotage)));
    assert.ok(fresh.reasons.some(r => r.state !== 'met'),'other published requirements still apply');
    const freshNeeds = needs({});
    assert.ok(freshNeeds.length && freshNeeds.every(row => row.conditional !== 'Alternative quest route'));
    const prior = {completedQuests:[sabotage]};
    assert.ok(questAvailability(data,prior).get(supply).reasons.some(r => r.excludedQuest && r.state === 'unmet'));
    assert.equal(needs(prior).length,0);
  });

  test(mode + ' retains a retired cash bookmark and checks the current unlocks on both cash and crafting routes', () => {
    const item = data.items.find(i => i.id === m67), offer = item.buyOffers.find(o => o.unlockAlternatives?.some(p => p.taskUnlock === spaTwo));
    const craft = data.crafts.find(c => c.taskUnlock === '5b47876e86f7744d1c353205');
    assert.ok(offer && craft);
    const profile = {level:79,completedQuests:[spaTwo,craft.taskUnlock],activeQuests:[],watchlist:[]};
    // Keep the real craft and its dependencies in view regardless of its profitability on this snapshot.
    const ctx = {mode,route:'crafts',data:{...data,crafts:[{...craft,profit:100}]},state:profile,
      traderProgress:new Map([[offer.traderId,{id:offer.traderId,name:offer.vendor,level:4,accessible:true}]]),
      availability:questAvailability(data,profile),esc,icon,formatMoney};
    const plan = planUnlock(ctx,{kind:'purchase',id:item.id,traderId:offer.traderId,level:offer.level,questId:spaTwo});
    assert.equal(plan.status,'needs-confirmation');
    assert.ok(plan.steps.some(row => /Verify the current offer with Peacekeeper/.test(row.label)));
    assert.ok(!plan.steps.some(row => row.questId === spaTwo));
    assert.match(renderItem(ctx,m67),/Complete Your Car Needs a Service/);
    assert.match(renderItem(ctx,'66b09282ae030a24a5663815'),/Current unlock unverified/);
    ctx.hideoutProgress = new Map([[craft.stationId,{level:craft.level}]]);
    assert.deepEqual(craftAccess(ctx).get(craft.id),['Complete Sew it Good - Part 3']);
    assert.match(renderEconomy(ctx),/No matching crafts in your hideout/);
    const replacement = data.quests.find(q => q.slug === 'sew-it-good-part-3');
    profile.completedQuests.push(replacement.id);
    assert.deepEqual(craftAccess(ctx).get(craft.id),[]);
    assert.match(renderEconomy(ctx),/Your character has unlocked this recipe/);
  });
}

test('a stale positive prerequisite remains unverified even if the historical task was completed', () => {
  const successor = {id:'successor',name:'Successor',trader:'Therapist',faction:'Any',kind:'side',objectives:[],
    requirements:[{id:spaTwo,statuses:['complete']}],gates:{minimumLevel:1}};
  const data = {source:{mode:'regular'},quests:[successor]};
  for (const profile of [{},{completedQuests:[spaTwo]}]) {
    const result = questAvailability(data,profile).get(successor.id);
    const rule = result.reasons.find(r => r.label.includes('retired quest'));
    assert.equal(rule?.unknownKind,'source');
    assert.equal(rule?.state,'unknown');
    assert.equal(rule?.questId,undefined);
    assert.notEqual(result.status,'available');
  }
});
