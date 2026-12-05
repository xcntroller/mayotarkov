import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { createKeepSellPlanner } from '../src/keep-sell.js';
import { companionReservations } from '../src/keep-sell-reservations.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { makeCompanionPack } from '../src/desktop-companion.js';
import { snapshotFile } from '../src/modes.js';

const item = id => ({id,name:id,types:[]});
const need = (n,foundInRaid,ids=['x'],role='handover') => ({role,count:n,itemIds:ids,foundInRaid});
const objective = (id,need) => ({id,description:id,itemNeeds:[need]});
const quest = (id,...objectives) => ({id,name:id,objectives});
const material = (n,fir) => ({itemId:'x',count:n,foundInRaid:fir});
const level = (n,fir,options={}) => ({level:n,itemRequirements:[material(n,fir)],...options});
const R = (foundInRaid,any=0,unverified=0) => ({total:foundInRaid+any+unverified,foundInRaid,any,unverified});
function context() {
  const data = {source:{mode:'regular'},items:[item('x'),item('y'),item('unused')],
    quests:[quest('first',objective('find',need(3,true,['x'],'find')),objective('give',need(3,true))),
      quest('later',objective('bring',need(4,false))),quest('wrong-faction',objective('closed',need(5,true))),
      quest('wrong-mode',objective('wrong',need(6,false))),quest('options',objective('alternative',need(2,false,['x','y'])))],
    hideoutStations:[{id:'bench',slug:'bench',name:'Bench',levels:[level(1,false),level(2,true)]},
      {id:'mill',slug:'mill',name:'Mill',levels:[level(1,null,{stationRequirements:[{stationId:'bench',level:2}]})]}]};
  data.quests[2].faction='BEAR';data.quests[3].gates={modes:['pve']};
  return {data,mode:'regular',state:{name:'PMC',faction:'USEC',activeQuests:['first'],level:1,hideoutPins:['bench/2','mill/1'],objectiveCounts:{first:{give:1}}}};
}

test('export groups incomplete tasks together, counts hand-ins once, and classifies upgrades using actual gates', () => {
  const ctx=context();const plan=id=>makeCompanionPack(ctx,0).items.find(i=>i.id===id).advice.reservationPlan;
  const p=plan('x');
  assert.deepEqual(p.now,{quests:R(2,4),hideoutNow:R(0,1)});
  assert.deepEqual(p.all,{...p.now,hideoutNext:R(2,0,1)});
  assert.equal(p.uses.find(u=>u.id==='mill').category,'hideoutNext');
  assert.match(p.uses.find(u=>u.id==='mill').note,/Bench level 2/);
  assert.deepEqual([...new Set(p.uses.filter(u=>u.category==='quests').map(u=>u.id))].sort(),['first','later','options']);
  assert.equal(p.uses.find(u=>u.id==='first').count,2);
  assert.equal(p.uses.find(u=>u.id==='options').choiceId,plan('y').uses[0].choiceId);
  assert.deepEqual(p.review.now.withRequired,R(2,7));
  assert.equal(p.review.now.total,2);
  assert.deepEqual(plan('unused'),{now:{},all:{},uses:[]});
  ctx.state.completedObjectives={first:['give']};ctx.state.completedQuests=['later'];ctx.state.hideoutLevels={bench:2};
  const after=plan('x');
  assert.deepEqual(after.now,{hideoutNow:R(0,0,1)});
  assert.ok(after.uses.every(r=>!['bench','later','first'].includes(r.id)));
  assert.equal(after.uses.find(u=>u.id==='mill').note,'Construction prerequisites met');
});

test('every unfinished quest source survives export even when older sale previews show only two examples', () => {
  const ctx=context();ctx.data.quests=Array.from({length:11},(_,n)=>quest('q'+n,objective('o',need(1,false))));
  const a=createKeepSellPlanner(ctx,0).companionSummary('x');
  assert.equal(a.reservationPlan.uses.filter(u=>u.category==='quests').length,11);
  assert.deepEqual(a.reservationPlan.now.quests,R(0,11));
});

function claim(source,count,fiR,extra={}) {return {source,id:source,label:source,level:1,count,fiR,scope:'now',note:'',reusable:false,...extra};}
const claimedStations = new Map([['hideout',{levels:[{level:1,status:'locked',requirements:[]}]}]]);
test('the same reusable set is attributed once across categories, while real consumption is additive', () => {
  const p=companionReservations([claim('quest',4,'unrestricted',{reusable:true}),claim('hideout',2,'required',{reusable:true}),
    claim('quest',2,'required'),claim('quest',3,'unrestricted',{batch:'story-shared/kit'}),claim('quest',3,'unrestricted',{batch:'story-shared/kit'})],claimedStations);
  assert.deepEqual(p.now,{quests:R(2,7)});
  assert.deepEqual(p.all,{quests:R(2,5),hideoutNext:R(2)});
});

test('finite optional quantities cap review; unbounded, restricted origins are explicit', () => {
  const p=companionReservations([claim('quest',4,'unrestricted',{reusable:true}),claim('quest',4,'required',{scope:'conditional',reusable:true}),
    claim('quest',3,'unrestricted',{scope:'conditional',batch:'story-shared/one'}),claim('quest',3,'unrestricted',{scope:'conditional',batch:'story-shared/one'}),
    claim('hideout',null,'required',{scope:'conditional'})],claimedStations);
  assert.deepEqual(p.now.quests,R(0,4));
  assert.deepEqual(p.review.now.withRequired,R(4,3));
  assert.equal(p.review.now.unbounded,false);
  assert.deepEqual(p.review.all.unboundedOrigins,['foundInRaid']);
  assert.deepEqual(p.review.now.unboundedOrigins,[]);
});

for (const mode of ['regular','pve','seasonal']) test(`${mode} Hideout Next uses the published FiR condition, including confirmed ordinary copies`, () => {
  const raw=JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url))));
  const data=withHideoutCatalog(raw);
  const state={edition:'standard',faction:'USEC',level:1};
  const library=data.hideoutStations.find(s=>s.slug==='library');
  const horse=data.items.find(i=>i.slug==='horse-figurine');
  state.hideoutPins=[library.id+'/1'];
  const plan=createKeepSellPlanner({data,state,mode},Date.parse(data.source.updatedAt)).companionSummary(horse.id).reservationPlan;
  const use=plan.uses.find(r=>r.id===library.id);
  assert.equal(use.category,'hideoutNext');
  assert.equal(use.fiR,mode==='seasonal'?'unrestricted':'required');
  assert.equal(use.count,1);
  assert.ok(plan.uses.every(r=>r.id!==library.id || r.category!=='hideoutNow'));
});
