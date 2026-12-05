import test from 'node:test';
import assert from 'node:assert/strict';
import story from '../src/story-chapters.json' with {type:'json'};
import { storyStepAvailability } from '../src/story-steps.js';
import { validateStorySteps } from '../scripts/validate-story-steps.mjs';

const active = {status:'active'};
const chapter = slug => story.chapters.find(q => q.slug === slug);
const objective = (q,text) => {
  const match = q.objectives.find(o => o.description === text);
  assert.ok(match,text);
  return match.id;
};
const recorded = (q,...ids) => ({ completedObjectives:{[q.id]:ids} });
const flags = (q,state = {},status = active) => storyStepAvailability(q,state,status);

test('reviewed story prerequisites reference real receipts and have no cycles', () => {
  validateStorySteps(story);
  assert.throws(() => validateStorySteps({chapters:story.chapters.map(q => q.slug === 'tour' ? {...q,objectives:q.objectives.slice(1)} : q)}), /[Uu]nknown/);
});

test('Tour offers parallel Woods kills and visits, and either extraction or three visits satisfies reconnaissance', () => {
  const q = chapter('tour');
  const start = flags(q);
  const supported = q.objectives.filter(o => start.get(o.id).available).map(o => o.description);
  assert.deepEqual(supported,['Escape Ground Zero']);
  const before = objective(q,'Talk to Ragman');
  const interchange = flags(q,recorded(q,before));
  assert.equal(interchange.get(objective(q,'Visit Interchange 3 times')).available,true);
  const report = objective(q,'Tell Ragman what you found during the recon');
  assert.equal(interchange.get(report).status,'blocked');
  assert.equal(flags(q,recorded(q,objective(q,'Visit Interchange 3 times'))).get(report).available,true);
  const woodsTalk = q.objectives.filter(o => o.description === 'Talk to Skier').at(-1).id;
  const woods = flags(q,recorded(q,woodsTalk));
  const woodsKill = objective(q,'Eliminate any 3 targets on Woods');
  const woodsVisits = objective(q,'Visit Woods 3 times');
  const port = objective(q,'Locate the entrance to the port Terminal');
  assert.ok(woods.get(woodsKill).available && woods.get(woodsVisits).available);
  assert.equal(flags(q,recorded(q,woodsVisits)).get(port).status,'blocked');
  assert.ok(flags(q,recorded(q,woodsKill,woodsVisits)).get(port).available);
});

test('finishing a recorded chapter removes all remaining objectives from planning without checking them', () => {
  const q = chapter('tour');
  const results = flags(q,{...recorded(q,q.objectives[0].id),completedQuests:[q.id]});
  assert.equal(results.get(q.objectives[0].id).status,'completed');
  assert.equal(results.get(q.objectives[1].id).status,'excluded');
  const unmet = flags(q,{},{status:'blocked',reasons:[{state:'unmet',label:'Open this chapter first'}]});
  assert.deepEqual(unmet.get(q.objectives[0].id).reasons,['Open this chapter first']);
});

test('a case decision selects distinct gates for the signal jammer and the required Interchange mission', () => {
  const q = chapter('the-ticket');
  const folders = objective(q,'Bring the found items to Lightkeeper');
  const flare = objective(q,"Launch a yellow signal flare in front of ULTRA's main entrance on Interchange");
  const kills = objective(q,'Eliminate any target in one raid on Interchange');
  const askMechanic = objective(q,'Ask Mechanic for help');
  const custody = choice => ({...recorded(q,folders),storyChoices:{'falling-skies-case':choice}});
  for (const id of [flare,kills]) {
    const possible = flags(q,custody('give-prapor')).get(id);
    assert.equal(possible.available,true);
    assert.equal(possible.requiredOnPath,true);
    assert.equal(flags(q,{storyChoices:{'falling-skies-case':'keep-case'}}).get(id).status,'excluded');
  }
  assert.equal(flags(q,custody('give-prapor')).get(askMechanic).status,'blocked');
  const recovered = objective(q,'Get the armored case from Lightkeeper');
  assert.ok(flags(q,{...custody('give-prapor'),...recorded(q,recovered)}).get(askMechanic).available);
  assert.equal(flags(q,{}).get(askMechanic).status,'unknown');
});

test('edition waivers and the same Lab device deployment in both chapters satisfy actual dependencies', () => {
  const q = chapter('falling-skies');
  const ll = objective(q,'Reach Loyalty Level 2 with Prapor');
  const talk = objective(q,'Ask Prapor about the fallen plane');
  const waived = flags(q,{edition:'edge-of-darkness'});
  assert.equal(waived.get(ll).status,'waived');
  assert.equal(flags(q,{}).get(talk).status,'blocked');
  const blue = chapter('blue-fire'), boreas = chapter('boreas');
  const deployment = objective(blue,'Plant the hacking device in the server room in The Lab');
  const deployedElsewhere = objective(boreas,'Plant the hacking device in the server room in The Lab');
  const earlier = recorded(blue,deployment);
  assert.equal(flags(boreas,earlier).get(deployedElsewhere).status,'blocked');
  const contact = objective(boreas,'Ask Mechanic for help with finding the second part of the code for the locked door on level 6');
  const results = flags(boreas,{completedObjectives:{...earlier.completedObjectives,[boreas.id]:[contact]}});
  assert.equal(results.get(deployedElsewhere).status,'completed');
  assert.ok(results.get(objective(boreas,'Return to Mechanic')).available);
});

test('unpublished ordering stays unknown; confirming the live journal never bypasses a known earlier step', () => {
  const q = {id:'sample',objectives:[{id:'p',description:'Talk to Ragman',storyStepRequirements:[]},
    {id:'x',description:'Optional assignment',parentObjectiveId:'p'}, {id:'y',description:'Later assignment',raidPrerequisiteIds:['p']}]};
  const results = flags(q);
  assert.equal(results.get('x').status,'unknown');
  assert.equal(results.get('y').status,'blocked');
  const confirmedGates = ['story-step:sample:x','story-step:sample:y'];
  const confirmed = flags(q,{confirmedGates});
  assert.ok(confirmed.get('x').available);
  assert.equal(confirmed.get('y').status,'blocked');
  assert.equal(flags(q,{confirmedGates},{status:'unavailable'}).get('x').status,'excluded');
});

test('the first Ticket intercom visit follows the card on the chosen route', () => {
  const q = chapter('the-ticket');
  const contact = '68dc2693e3ba78b216aa93bd';
  const visit = '67bdafe5be7a35664013f1ad';
  const stage = (choice, ...receipts) => flags(q, { ...recorded(q, contact, ...receipts), storyChoices:{'ticket-offer':choice} }).get(visit);
  assert.equal(stage('refuse').status, 'available');
  assert.equal(stage('accept').status, 'blocked');
  const activated = '67bc943b38c9039da6e5a284', master = '67bc9a1bee1bde80279ca7d4', device = '67bca11cf4b9a801e92f1958';
  assert.equal(stage('accept',activated).status, 'available');
  assert.equal(stage('accept',master).status, 'blocked');
  assert.equal(stage('accept',device).status, 'blocked');
  assert.equal(stage('accept',master,device).status, 'available');
});
