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

test('export separates screen-wide alternative pools from nonchoice review, preserving partial handovers and reusable tools', () => {
  const ctx=context(); ctx.data.hideoutStations=[];
  const hardware = {...need(4,true,['x','y'],'use'),consumed:false};
  ctx.data.quests=[quest('q',objective('give',need(3,false,['x','y'])),
    objective('use',hardware), {...objective('spare',need(1,false)),optional:true},
    objective('strict',need(1,true)),{id:'door',description:'Open either door',raid:{keyGroups:[['x','y']]}})];
  ctx.state.objectiveCounts={q:{give:1}};
  const pack=makeCompanionPack(ctx,0), a=pack.items[0].advice.reservationPlan, b=pack.items[1].advice.reservationPlan;
  const choices=a.uses.filter(u=>u.choiceId);
  assert.equal(choices.length,3);
  assert.ok(choices.every(u=>pack.choices[u.choiceId].sort().join('/')==='x/y' && b.uses.some(s=>s.choiceId===u.choiceId)));
  assert.deepEqual(choices.map(c=>[c.count,c.reusable]),[[2,false],[4,true],[1,true]]);
  assert.deepEqual(a.now.quests,R(1));
  assert.deepEqual(a.review.now.withRequired,R(5,3));
  assert.deepEqual(a.reviewWithoutChoices.now.withRequired,R(1,1));
  assert.deepEqual(b.reviewWithoutChoices,{});
  ctx.state.completedObjectives={q:['give','use','door']};
  const done=makeCompanionPack(ctx,0);
  assert.deepEqual(done.choices,{});
  assert.ok(!done.items[0].advice.reservationPlan.uses.some(u=>u.choiceId));
});

for (const mode of ['regular','pve','seasonal']) test(`${mode} exports category sales only for the active task, outside every Keep source`, () => {
  const data=withHideoutCatalog(JSON.parse(gunzipSync(readFileSync(new URL('../public/data/'+snapshotFile(mode),import.meta.url)))));
  const saleQuests=data.quests.filter(q=>['Circulate','Building Foundations','Key Partner'].includes(q.name));
  const circulate=saleQuests.find(q=>q.name==='Circulate'), objective=circulate.objectives[0];
  const genericIds=new Set(saleQuests.filter(q=>q!==circulate).map(q=>q.id));
  assert.equal(genericIds.size,mode==='seasonal' ? 1 : 2);
  const state={level:40,faction:'USEC',activeQuests:saleQuests.map(q=>q.id),objectiveCounts:{[circulate.id]:{[objective.id]:240}}};
  const ctx={mode,state,data};
  const now=Date.parse(data.source.updatedAt);
  const pack=makeCompanionPack(ctx,now);
  const covered=pack.items.filter(item=>item.advice.sale.taskSales?.length);
  assert.deepEqual(new Set(covered.map(item=>item.id)),new Set(objective.itemNeeds[0].itemIds));
  for (const item of pack.items) {
    const {reservationPlan,reasons,sale}=item.advice;
    assert.ok(!('sellUses' in reservationPlan));
    assert.ok([...reservationPlan.uses,...reasons].every(u=>!genericIds.has(u.id) && u.id!==circulate.id));
    for (const use of sale.taskSales || []) assert.deepEqual(use,
      {id:circulate.id,label:'Circulate',objective:'Sell Ragman any backpacks or tactical rigs',fiR:'unrestricted',count:10});
  }
  const pilot=covered.find(item=>item.name==='Pilgrim tourist backpack');
  const handIn=data.quests.find(q=>q.slug==='sew-it-good-part-1');
  assert.ok(pilot.advice.reservationPlan.uses.some(u=>u.id===handIn.id && u.fiR==='required'));
  state.activeQuests=state.activeQuests.filter(id=>id!==circulate.id);
  assert.equal(createKeepSellPlanner(ctx,now).advice(pilot.id).sale.taskSales,undefined);
  state.activeQuests.push(circulate.id); state.completedObjectives={[circulate.id]:[objective.id]};
  assert.equal(createKeepSellPlanner(ctx,now).advice(pilot.id).sale.taskSales,undefined);
});
