import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { keyQuote, mapKeyValues } from '../src/key-value.js';
import { createKeepSellPlanner } from '../src/keep-sell.js';
import { sweepSupplies } from '../src/sweep.js';
import { snapshotFile, questMapFile } from '../src/modes.js';

const now = Date.parse('2026-12-04T22:45:00Z');
const maps = ['Customs','Shoreline','Factory','Night Factory'].map(name => ({name,locations:[]}));
const key = (id,price = 100) => ({id,name:'Key '+id,types:['keys'],fleaEligible:true,price,lastOfferCount:4,minFleaLevel:15,updatedAt:new Date(now).toISOString()});
const objective = (id,groups,location='Customs',extra={}) => ({id,description:id,maps:[location],raid:{keyGroups:groups},...extra});
const task = (id,objectives,extra={}) => ({id,name:id,objectives,...extra});
const itemIndex = items => new Map(items.map(item => [item.id,item]));
function setup(quests, statuses={}, state={}) {
  const items = ['a','b','c','d','e','f','g'].map(id => key(id));
  return {
    mode:'regular',state:{level:20,faction:'USEC',...state},
    data:{quests,items,fleaMarket:{enabled:true,minPlayerLevel:15},source:{mode:'regular',status:'live',updatedAt:new Date(now).toISOString()}},
    availability:new Map(quests.map(q => [q.id,{status:statuses[q.id] || 'active'}])),
  };
}
function rows(ctx,selected=null,atlas=maps) {
  return new Map(mapKeyValues(ctx,atlas,selected,itemIndex(ctx.data.items),now).map(row => [row.item.id,row]));
}

test('marginal key value requires every lock, honors alternatives and distinguishes actionable, future, optional and uncertain objectives',() => {
  const quests = [
    task('locks',[objective('double',[['a','b'],['c']]),objective('single',[['a','b']]),objective('optional',[['b']],'Customs',{optional:true})]),
    task('later',[objective('future',[['a']],'Shoreline')]),
    task('ready',[objective('acceptable',[['a']])]),
    task('unknown',[objective('verify',[['b']])]),
    task('finished',[objective('finished',[['d']])]),
    task('failed',[objective('failed',[['e']])]),
    task('other-faction',[objective('bear',[['f']])],{faction:'BEAR'}),
    task('unreachable',[objective('requires-failure',[['g']])],{requirements:[{id:'finished',statuses:['failed']}]}),
  ];
  const ctx=setup(quests,{later:'blocked',ready:'available',unknown:'needs-confirmation'},{completedQuests:['finished'],failedQuests:['failed']});
  let result=rows(ctx);
  assert.deepEqual([...result.values()].filter(r=>r.uses.length).map(r=>r.item.id).sort(),['a','b','c']);
  assert.deepEqual([result.get('a').now,result.get('a').later],[2,1]);
  assert.match(result.get('a').uses.find(u=>u.objective.id==='double').reason,/Key c/);
  assert.equal(result.get('b').uses.find(u=>u.objective.id==='optional').category,'optional');
  assert.equal(result.get('b').uses.find(u=>u.objective.id==='verify').category,'uncertain');
  ctx.state.ownedKeys=['b'];
  result=rows(ctx);
  assert.equal(result.get('a').uses.find(u=>u.objective.id==='single').category,'covered');
  assert.equal(result.get('c').now,1);
  assert.equal(result.get('b').owned,true);
  ctx.state.completedObjectives={locks:['single']};
  assert.ok(!rows(ctx).get('a').uses.some(u=>u.objective.id==='single'));
  assert.equal(rows(ctx,'Customs').get('a').later,0);
  ctx.availability.get('later').reasons=[{state:'unknown',label:'Unconfirmed trader offer'}];
  assert.equal(rows(ctx,'Shoreline').get('a').later,0);
  ctx.readOnly=true;
  assert.equal(rows(ctx).get('c').now,0);
});

test('each objective counts once across variants or repeated pins; purchase/hand-in and quest-level-only keys never become confirmed door requirements',() => {
  const q = task('cross',[
    objective('variant',[['a']],'Factory',{maps:['Factory','Night Factory']}),
    objective('first',[['c']]),
    objective('elsewhere',[['d']],'Shoreline'),
    objective('multimap',[['e']],'Customs',{maps:['Customs','Shoreline']}),
    objective('deliver',[],'Customs',{itemNeeds:[{role:'give',itemIds:['g']},{role:'find',itemIds:['b']}]}),
  ],{neededKeys:[{map:'Customs',itemIds:['c','e','f']},{map:'Shoreline',itemIds:['d']}]});
  const fromPoints=task('pins',[objective('same',[['a']],'Customs',{maps:[]})]);
  const atlas=maps.map(m=>m.name==='Customs'?{...m,locations:[{questId:'pins',objectiveId:'same'},{questId:'pins',objectiveId:'same'}]}:m);
  const ctx=setup([q,fromPoints],{},{completedObjectives:{cross:['first']}});
  const result=rows(ctx,null,atlas);
  assert.equal(result.get('a').now,2);
  assert.deepEqual([...result.get('a').uses.find(u=>u.objective.id==='variant').maps],['Factory','Night Factory']);
  assert.equal(result.get('e').uses[0].category,'uncertain');
  assert.deepEqual([...result.get('e').uses[0].maps],['Customs']);
  assert.equal(result.get('f').uses[0].category,'unverified');
  for(const id of ['b','c','g']) assert.equal(result.get(id)?.uses.length || 0,0);
  assert.ok(!rows(ctx,'Customs',atlas).has('d'));
});

test('story steps, ended events, mode and mode-specific quote quality do not create false current purchases',() => {
  const qs=[task('chapter',[objective('earlier',[]),objective('behind',[['a']],'Customs',{raidPrerequisiteIds:['earlier']})],{kind:'story'}),
    task('archive',[objective('old',[['b']])],{kind:'event',eventId:'closed'}),
    task('season',[objective('season-only',[['c']])],{gates:{modes:['pvp-season']}})];
  const ctx=setup(qs);
  ctx.data.events=[{id:'closed',startsAt:'2026-01-01',endsAt:'2026-02-01'}];
  assert.deepEqual([...rows(ctx).values()].filter(r=>r.uses.length).map(r=>r.item.id),['a']);
  assert.equal(rows(ctx).get('a').later,1);
  ctx.state.completedObjectives={chapter:['earlier']};
  assert.equal(rows(ctx).get('a').now,1);
  const item=key('a',12000);
  assert.deepEqual(keyQuote(ctx,item,now),{price:12000,at:now,quality:'Recent scan',gates:[]});
  ctx.state.level=10;
  assert.deepEqual(keyQuote(ctx,item,now).gates,['PMC level 15']);
  ctx.data.source.status='snapshot';
  assert.equal(keyQuote(ctx,item,now).quality,'Saved copy');
  for(const invalid of [{lastOfferCount:0},{price:0},{fleaEligible:false}]) assert.equal(keyQuote(ctx,{...item,...invalid},now),null);
  ctx.mode='pve';
  assert.equal(keyQuote(ctx,item,now),null);
});

for (const mode of ['regular','pve','seasonal']) {
  test(mode+' bundled quests and atlas distinguish Shoreline substitutes, Streets compound locks, Customs rework and Ground Zero bypass',() => {
    const data=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
    const atlas=JSON.parse(readFileSync(new URL('../public/data/'+questMapFile(mode),import.meta.url))).maps;
    const ids=['657315e4a6af4ab4b50f3459','639135534b15ca31f76bc317','5a03296886f774569778596a','5979eee086f774311955e614','5979f9ba86f7740f6c3fe9f2','5b478eca86f7744642012254','64f5e20652fc01298e2c61e3','64f6aafd67e11a7c6206e0d0'];
    data.quests=data.quests.filter(q=>ids.includes(q.id));
    const ctx={mode,data,state:{level:20,activeQuests:data.quests.map(q=>q.id)},availability:new Map(data.quests.map(q=>[q.id,{status:'active'}]))};
    const scope=(name)=>rows(ctx,name,atlas);
    const customs=scope('Customs');
    assert.equal(customs.get('593aa4be86f77457f56379f8')?.now,2);
    for(const obsolete of ['5913611c86f77479e0084092','5780cfa52459777dfb276eb1']) assert.equal(customs.get(obsolete)?.uses.length || 0,0);
    assert.equal(scope('Factory').get('5a0dc95c86f77452440fc675')?.uses.length || 0,0);
    const streets=scope('Streets of Tarkov');
    assert.equal(streets.get('63a399193901f439517cafb6').now,0);
    for(const id of ['64ccc1fe088064307e14a6f7','64ccc206793ca11c8f450a38']) {
      assert.equal(streets.get(id).uses[0].category,'optional');
      assert.match(streets.get(id).uses[0].reason,/can spawn outside/);
    }
    ctx.state.ownedKeys=['63a397d3af870e651d58e65b','5a0ee34586f774023b6ee092'];
    assert.equal(scope('Streets of Tarkov').get('63a399193901f439517cafb6').now,1);
    assert.equal(scope('Shoreline').get('5a13ef0686f7746e5a411744').uses[0].category,'covered');
    const science=scope('Ground Zero').get('658199aa38c79576a2569e13');
    assert.equal(science.now,0);
    assert.equal(science.uses.length,2);
    assert.ok(science.uses.every(u=>u.category==='optional' && u.reason.includes('window')));
    // After picking up and delivering the golden lighter, the task asks for a
    // regular lighter in the same room. All three tools should identify room 303.
    const golden=data.quests.find(q=>q.id==='5979eee086f774311955e614');
    const placement=golden.objectives.find(o=>o.id==='5979ef7986f77431307dc514');
    ctx.state.completedObjectives={[golden.id]:golden.objectives.filter(o=>o!==placement).map(o=>o.id)};
    const office='593aa4be86f77457f56379f8', cabin='5913611c86f77479e0084092';
    assert.equal(scope('Customs').get(office).now,1);
    const supplies=sweepSupplies({map:'Customs',rows:[{q:golden,o:placement}]},ctx.state,itemIndex(data.items));
    assert.deepEqual(supplies.keys.map(g=>g.ids),[[office]]);
    assert.ok(![...supplies.references,...supplies.optional].some(g=>g.ids.includes(cabin)));
    const scanner=createKeepSellPlanner(ctx,now);
    assert.ok(scanner.summary(office).reasons.some(r=>r.id===golden.id && r.scope==='conditional'));
    assert.ok(!scanner.summary(cabin).reasons.some(r=>r.id===golden.id));
    for (const [questId,objectiveId,keyId,map] of [
      ['5979f9ba86f7740f6c3fe9f2','5979fc2686f77426d702a0f2','5780cfa52459777dfb276eb1','Customs'],
      ['5b478eca86f7744642012254','5b478f6886f774464201225a','5a0dc95c86f77452440fc675','Factory'],
    ]) {
      const q=data.quests.find(q=>q.id===questId), o=q.objectives.find(o=>o.id===objectiveId);
      const kit=sweepSupplies({map,rows:[{q,o}]},ctx.state,itemIndex(data.items));
      assert.ok(![...kit.keys,...kit.optional,...kit.references].some(g=>g.ids.includes(keyId)));
      assert.ok(!scanner.advice(keyId).reasons.some(r=>r.id===questId && r.note.includes('key for access')));
    }
    const handover=scanner.advice('5780cfa52459777dfb276eb1').reasons.find(r=>r.id==='5979f9ba86f7740f6c3fe9f2');
    assert.equal(handover.scope,'now');
    assert.equal(handover.count,1);
    const recipe=data.quests.find(q=>q.id==='64f6aafd67e11a7c6206e0d0');
    const optionalKit=sweepSupplies({map:'Streets of Tarkov',rows:[{q:recipe,o:recipe.objectives[0]}]},ctx.state,itemIndex(data.items));
    assert.equal(optionalKit.keys.length,0);
    assert.match([...optionalKit.optional[0].notes][0],/can spawn outside/);
    assert.ok(scanner.summary('64ccc206793ca11c8f450a38').reasons.some(r=>r.note.includes('can spawn outside')));
  });
}
