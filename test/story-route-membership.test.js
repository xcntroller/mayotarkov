import test from 'node:test';
import assert from 'node:assert/strict';
import story from '../src/story-chapters.json' with {type:'json'};
import { chapterChoices, storyObjectiveRoute } from '../src/story-choices.js';

const bySlug = new Map(story.chapters.map(chapter => [chapter.slug,chapter.id]));
const ticket = bySlug.get('the-ticket');
const boreas = bySlug.get('boreas');
const locked = (chapter,choices,id) => storyObjectiveRoute({storyChoices:choices},chapter,id).locked;

test('refusing Kerman closes the activation work and final card swipe, while the initial test still happens on Survivor', () => {
  const refused = {'ticket-offer':'refuse'};
  for (const id of [
    '68e6aa67ad4bcfc1a03333c9', // Bitcoins specifically for Elektronik
    '67bca0d332f7486973bcabbb', // Collect the encryption device
    '67bc9970a23671dbdd023d3a', // Laboratory master pass pickup
    '68efcc353316ee1b07b4b2ba', // Final entry credential, letter/call on Survivor
  ]) {
    assert.equal(locked(ticket,refused,id),true,id);
    assert.equal(locked(ticket,{'ticket-offer':'accept'},id),false,id);
  }
  for (const id of ['67bdafe5be7a35664013f1ad','68e6b9b1ecabcb4c973b2cf4','68f7eadf2379685b4546303d']) {
    assert.equal(locked(ticket,refused,id),false,id);
  }
  const swipeOnly = {completedObjectives:{[ticket]:['68efcc353316ee1b07b4b2ba']}};
  assert.equal(chapterChoices(swipeOnly,ticket).find(g=>g.id==='ticket-ending').selected,null);
});

test('case recovery conversations and full-evidence confirmation close only for their incompatible choice', () => {
  for (const id of ['68f4de9df50153689f033322','68dabd4ad16134208310ad64','68dacb518adba673600f2536']) {
    assert.equal(locked(ticket,{'falling-skies-case':'keep-case'},id),true,id);
    assert.equal(locked(ticket,{'falling-skies-case':'give-prapor'},id),false,id);
  }
  assert.equal(locked(ticket,{'falling-skies-case':'keep-case'},'67bc885febc1b9a2446146c2'),false);
  const debtor = {'ticket-evidence-delivery':'stop-at-two'};
  assert.equal(locked(ticket,debtor,'68f27802133262374f6aa07e'),true);
  assert.equal(locked(ticket,debtor,'68f0154a0066922971815219'),false);
});

test('Boreas passage matches the assignment the player received; later side completions do not rewrite it', () => {
  const bypass = {'boreas-btr-passage':'return-to-driver'};
  const clearance = {'boreas-btr-passage':'clear-smugglers'};
  for (const id of ['69b2d6f684c22c8abf711981','69b2e0b13587211017eb7730']) {
    assert.equal(locked(boreas,bypass,id),true);
    assert.equal(locked(boreas,clearance,id),false);
  }
  for (const id of ['69b41af35e0e9ae61396da9d','69b418d182d12863d121cdc3']) {
    assert.equal(locked(boreas,bypass,id),false);
    assert.equal(locked(boreas,clearance,id),true);
  }
  for (const choices of [bypass,clearance]) assert.equal(locked(boreas,choices,'69ba8d651b499fbada0cd5ae'),false);
  const skier = {completedQuests:['67460662d0fbbc74ca0f7229']};
  assert.equal(chapterChoices(skier,boreas).find(g=>g.id==='boreas-btr-passage').selected,null);
});
