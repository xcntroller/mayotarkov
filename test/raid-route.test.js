import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnPoints,raidRoute } from '../src/raid-route.js';
import { MODES,questMapFile } from '../src/modes.js';

const atlases = Object.fromEntries(await Promise.all(Object.keys(MODES).map(async mode => {
  const atlas = JSON.parse(await readFile(new URL('../public/data/' + questMapFile(mode),import.meta.url)));
  return [mode,new Map(atlas.maps.map(m => [m.slug,m]))];
})));
const all = route => [route.primary,...route.alternatives].filter(Boolean);
const positioned = p => [p.x,p.y].every(n=>Number.isFinite(n) && n>=0 && n<=100);

for (const [mode,maps] of Object.entries(atlases)) {
  test(mode + ' keeps real PMC positions separate by individual map variant and source', () => {
    const streets = maps.get('streets-of-tarkov');
    const points = spawnPoints(streets,mode);
    assert.equal(points.length,195);
    assert.equal(new Set(points.map(p => p.id)).size,195);
    assert.equal(new Set(points.map(p => p.name)).size,195);
    assert.equal(new Set(points.map(p => p.entryPoint)).size,6);
    assert.ok(points.every(p=>positioned(p) && p.sourceUrl.includes(mode === 'seasonal' ? '/pvp-season/' : '/' + mode + '/')));
    for (const map of maps.values()) assert.ok(spawnPoints(map,mode).length,map.slug);
    const wrongVariant = {...streets,slug:'ground-zero'};
    assert.deepEqual(spawnPoints(wrongVariant,mode),[]);
    assert.deepEqual(spawnPoints(streets,'unlisted'),[]);
    if (mode === 'seasonal') assert.deepEqual(spawnPoints({...streets,seasonId:'future'},mode),[]);
    const terminal = maps.get('terminal');
    const terminalPlan = raidRoute(terminal,{mode,spawnId:spawnPoints(terminal,mode)[0].id});
    assert.equal(terminalPlan.primary,null);
    assert.deepEqual(terminalPlan.alternatives,[]);
    const ice = maps.get('icebreaker'), landings = spawnPoints(ice,mode);
    assert.equal(landings.length,2);
    assert.ok(landings.every(p => !positioned(p) && /outside/i.test(p.name)));
    const helicopter = raidRoute(ice,{mode,spawnId:landings[0].id}).primary;
    assert.equal(helicopter.exit.name,'Helicopter');
    assert.equal(helicopter.distance,null);
    assert.equal(helicopter.status,'conditional');
    assert.ok(helicopter.conditions.some(c=>/flare/i.test(c)));
  });

  test(mode + ' Streets entry groups yield distinct primary exits, conditions, and actual-raid overrides', () => {
    const m=maps.get('streets-of-tarkov'), pts=spawnPoints(m,mode);
    const forEntry = (entry,opts={}) => raidRoute(m,{mode,spawnId:pts.find(p=>p.entryPoint===entry).id,...opts});
    const options = forEntry('E1_2');
    assert.deepEqual(all(options).filter(r=>r.status==='assigned').map(r=>r.exit.name).sort(),['Sewer River','Stylobate Building Elevator']);
    assert.deepEqual(all(forEntry('E3_4')).filter(r=>r.status==='assigned').map(r=>r.exit.name).sort(),['Crash Site','Damaged House']);
    assert.ok(all(options).every(r=>r.exit.faction!=='scav'));
    const byName = name => m.extracts.find(e => e.name===name);
    const car = byName('Primorsky Ave Taxi V-Ex'), courtyard = byName('Courtyard');
    const chosen = forEntry('E1_2',{preferredExitId:car.id});
    assert.equal(chosen.primary.exit.id,car.id);
    assert.equal(chosen.primary.status,'conditional');
    assert.ok(chosen.primary.conditions.some(c=>/fee/i.test(c)));
    assert.ok(chosen.alternatives.some(r=>r.exit.id===courtyard.id && r.conditions.some(c=>/signal/i.test(c))));
    const fallback = chosen.alternatives.find(r=>r.status==='assigned');
    assert.ok(Number.isFinite(fallback.distanceFromPrimary) && fallback.distanceFromPrimary>0);
    const closed = forEntry('E1_2',{preferredExitId:car.id,confirmedExitIds:[car.id],unavailableExitIds:[car.id]});
    assert.equal(closed.primary.status,'assigned');
    assert.ok(!all(closed).some(r=>r.exit.id===car.id));
    const crane = byName('Collapsed Crane'), scav = byName('Sewer Manhole');
    assert.ok(!all(options).some(r=>r.exit.id===crane.id));
    const reported = forEntry('E1_2',{confirmedExitIds:[crane.id,scav.id]});
    assert.equal(reported.primary.exit.id,crane.id);
    assert.equal(reported.primary.status,'listed');
    assert.ok(!all(reported).some(r=>r.exit.id===scav.id));
    const carListed = forEntry('E1_2',{confirmedExitIds:[car.id]});
    assert.equal(carListed.primary.status,'assigned','Listing a vehicle alone does not establish its availability.');
    const hidden = all(options).filter(r=>r.status!=='unverified').map(r=>r.exit.id);
    const unresolved = forEntry('E1_2',{unavailableExitIds:hidden});
    assert.equal(unresolved.primary,null);
    assert.ok(unresolved.alternatives.every(r=>r.status==='unverified'));
  });

  test(mode + ' each Ground Zero tier applies its own entry group, while reopening Night Factory never guesses between two Gate 3 zones', () => {
    for (const key of ['ground-zero','ground-zero-21']) {
      const m=maps.get(key),pts=spawnPoints(m,mode);
      for (const [side,name] of [['west','Nakatani Basement Stairs'],['east','Emercom Checkpoint']]) {
        const plan=raidRoute(m,{mode,spawnId:pts.find(p=>p.entryPoint===side).id});
        assert.equal(plan.primary.exit.name,name);
        assert.equal(plan.primary.status,'assigned');
      }
    }
    const m=maps.get('night-factory');
    const route=raidRoute(m,{mode,spawnId:spawnPoints(m,mode)[0].id});
    assert.ok(!all(route).some(r=>r.exit.name==='Gate 3'));
    assert.ok(all(route).some(r=>r.exit.name==='Gate 0'));
  });
}

test('the waypoint estimate uses map-space metres, chooses an order ending at the exit and reports objectives without pins', () => {
  const streets=atlases.regular.get('streets-of-tarkov'),spawn=spawnPoints(streets,'regular').find(p=>p.entryPoint==='E1_2');
  const end=streets.extracts.find(e=>e.name==='Sewer River');
  const along = (name,a) => ({id:name,name,x:spawn.x+(end.x-spawn.x)*a,y:spawn.y+(end.y-spawn.y)*a});
  const objectives = [along('Late',0.8),{name:'Map-only',id:'map-only'},along('Early',0.2),
    {mapId:'wrong',name:'Other map',id:'other',x:10,y:15}];
  const options = {mode:'regular',spawnId:spawn.id,preferredExitId:end.id};
  const direct = raidRoute(streets,options), route=raidRoute(streets,{...options,objectives});
  assert.equal(route.kind,'waypoints');
  assert.deepEqual(route.stops.map(r=>r.name),[spawn.name,'Early','Late',end.name]);
  assert.equal(route.primary.distance,direct.primary.distance);
  const [,spawnX,,spawnZ] = spawn.id.split(':').map(Number);
  const [exitX,exitZ] = end.id.split(':').slice(-2).map(Number);
  assert.ok(Math.abs(direct.primary.distance - Math.hypot(exitX-spawnX,exitZ-spawnZ)) < 1);
  assert.deepEqual(route.unplaced.map(o=>o.id),['map-only']);
  assert.ok(route.primary.assignmentSourceUrl.includes('/tarkovstreets/base.json'));
  assert.ok(route.primary.sourceUrl.startsWith('https://'));
  const long = raidRoute(streets,{...options,objectives:Array.from({length:10},(_,i)=>along('stop'+i,(10-i)/11))});
  assert.deepEqual(long.stops.slice(1,-1).map(s=>s.id),Array.from({length:10},(_,i)=>'stop'+(9-i)));
});

test('PvE-only RUAF Roadblock and map-specific entry conditions cannot leak into PvP routes', () => {
  for (const [mode,maps] of Object.entries(atlases)) {
    const m=maps.get('customs'),spawn=spawnPoints(m,mode).find(p=>p.entryPoint==='Boiler Tanks');
    const ruaf=m.extracts.find(e=>e.name==='RUAF Roadblock' && e.faction==='pmc');
    assert.equal(Boolean(ruaf),mode==='pve');
    const r=raidRoute(m,{mode,spawnId:spawn.id,confirmedExitIds:ruaf?[ruaf.id]:[]});
    assert.equal(all(r).some(row=>row.exit.name==='RUAF Roadblock'),mode==='pve');
  }
});

test('all Customs spawns collect the Hobby Club dust cover before stashing it for every candidate exit', () => {
  const map = atlases.regular.get('customs');
  const quest = '684009026ceedc792c09b2a7';
  const fetchId = '684070a1a550c194cf2f833a', stashId = '685e95f0ac5f975749f6c1f3';
  const pinpoint = id => ({...map.locations.find(r=>r.questId===quest && r.objectiveId===id),id,name:id});
  const objectives = [{...pinpoint(stashId),afterIds:[fetchId]},pinpoint(fetchId)];
  const check = plan => {
    for (const route of all(plan)) {
      const ids = route.stops.map(r => r.id);
      assert.ok(ids.includes(fetchId) && ids.indexOf(fetchId) < ids.indexOf(stashId));
    }
  };
  for (const spawn of spawnPoints(map,'regular')) {
    check(raidRoute(map,{mode:'regular',spawnId:spawn.id,objectives}));
  }
  const extras = Array.from({length:8},(_,i)=>({...pinpoint(fetchId),id:'unrelated-'+i}));
  check(raidRoute(map,{mode:'regular',spawnId:spawnPoints(map,'regular')[0].id,objectives:[...extras,...objectives]}));
});

test('missing positions and circular constraints withhold dependent stops, while independent objectives and exits survive', () => {
  const map = atlases.regular.get('customs'), spawn = spawnPoints(map,'regular')[0];
  const options = {mode:'regular',spawnId:spawn.id};
  const stop = (id,afterIds=[])=>({id,name:id,x:22,y:40,afterIds});
  const cycle = raidRoute(map,{...options,objectives:[stop('A',['B']),stop('B',['A']),stop('C',['A']),
    stop('valid'),stop('self',['self']),{id:'survey',name:'Unlocated pickup',reason:'Select a location.'},stop('handover',['survey'])]});
  assert.ok(cycle.primary && cycle.orderWarning);
  assert.deepEqual(cycle.stops.filter(s=>s.type==='objective').map(s=>s.id),['valid']);
  assert.deepEqual(cycle.unplaced.map(s=>s.id).sort(),['A','B','C','handover','self','survey']);
  assert.equal(cycle.unplaced.find(s=>s.id==='survey').reason,'Select a location.');
  assert.match(cycle.unplaced.find(s=>s.id==='handover').reason,/Unlocated pickup/);
  const longCycle = Array.from({length:11},(_,i)=>stop('step'+i,['step'+((i+1)%11)]));
  const fullyBlocked = raidRoute(map,{...options,objectives:longCycle});
  assert.ok(fullyBlocked.primary && fullyBlocked.unplaced.length===11 && fullyBlocked.orderWarning);
});

test('named extract objectives choose the required eligible destination and are deferred on conflicting or unavailable exits', () => {
  for (const [mode,maps] of Object.entries(atlases)) {
    const examples = [
      ['ground-zero','Sandbox_VExit','65733e571b7e7ed95fcd2f0c','Burning Rubber'],
      ['streets-of-tarkov','E9_sniper','63929101744e452011470818','Cease Fire!'],
      ['reserve','Alpinist','6397af5cf376f0344e457120','Payback'],
    ];
    for (const [slug,exitKey,id,name] of examples) {
      const map = maps.get(slug),spawn = spawnPoints(map,mode)[0];
      const exit = map.extracts.find(e => e.nameKey===exitKey);
      const objective = {id,name,requiredExitIds:[exit.id]};
      const inputs = {mode,spawnId:spawn.id,objectives:[objective]};
      const plan = raidRoute(map,inputs);
      assert.equal(plan.primary.exit.id,exit.id);
      assert.deepEqual(plan.matchingExitObjectives,[objective]);
      assert.deepEqual(plan.deferredExitObjectives,[]);
      assert.deepEqual(plan.unplaced,[]);
      assert.equal(plan.stops.filter(s=>s.type==='extract').length,1);
      const closed = raidRoute(map,{...inputs,unavailableExitIds:[exit.id]});
      assert.notEqual(closed.primary?.exit.id,exit.id);
      assert.equal(closed.matchingExitObjectives.length,0);
      assert.deepEqual(closed.deferredExitObjectives.map(o=>o.id),[id]);
      assert.ok(closed.deferredExitObjectives[0].reason.includes(exit.name));
    }

    const map=maps.get('streets-of-tarkov'), spawn=spawnPoints(map,mode).find(s=>s.entryPoint==='E1_2');
    const exit = key=>map.extracts.find(e=>e.nameKey===key);
    const required = key=>({id:key,name:'Leave through '+exit(key).name,requiredExitIds:[exit(key).id]});
    const options = {mode,spawnId:spawn.id,objectives:[required('E1'),required('E2'),required('E5')]};
    const plan = raidRoute(map,options);
    assert.equal(plan.matchingExitObjectives.length,1);
    assert.equal(plan.deferredExitObjectives.length,2);
    assert.ok(!all(plan).some(e=>e.exit.id===exit('E5').id));
    const verified=raidRoute(map,{...options,confirmedExitIds:[exit('E5').id]});
    assert.equal(verified.primary.exit.id,exit('E5').id);
    assert.deepEqual(verified.matchingExitObjectives.map(o=>o.id),['E5']);
    const uncertain = required('streets_secret_onyx');
    const unverified=raidRoute(map,{...options,objectives:[uncertain]});
    assert.equal(unverified.matchingExitObjectives.length,0);
    assert.notEqual(unverified.primary.exit.id,uncertain.requiredExitIds[0]);
    const noMatch=raidRoute(map,{...options,objectives:[{id:'revision',name:'Unlisted extract',requiredExitIds:[]}]});
    assert.equal(noMatch.deferredExitObjectives.length,1);
    assert.equal(noMatch.unplaced.length,0);
  }
});

test('UNTAR only routes to the personal Scav exit once the player confirms it in raid', () => {
  const map = atlases.seasonal.get('streets-of-tarkov');
  const start = spawnPoints(map,'seasonal')[0];
  const scav = map.extracts.find(row => row.faction === 'scav' && positioned(row));
  assert.ok(scav);
  const options = {mode:'seasonal',spawnId:start.id,seasonModifiers:new Set(['friends-extract'])};
  const unknown = raidRoute(map,options);
  assert.equal(unknown.primary,null);
  assert.ok(unknown.alternatives.length);
  assert.ok(all(unknown).every(row => row.status === 'unverified' && row.exit.faction !== 'scav'));
  const listed = {...options,confirmedExitIds:[scav.id],preferredExitId:scav.id};
  assert.equal(raidRoute(map,listed).primary.exit.id,scav.id);
  assert.ok(all(raidRoute(map,{...listed,seasonModifiers:new Set()})).every(row => row.exit.faction !== 'scav'));
  assert.ok(all(raidRoute(map,{...listed,unavailableExitIds:[scav.id]})).every(row => row.exit.id !== scav.id));
});
