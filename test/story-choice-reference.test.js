import test from 'node:test';
import assert from 'node:assert/strict';
import story from '../src/story-chapters.json' with {type:'json'};
import choices from '../src/story-choices.json' with {type:'json'};

test('published choices refer to distinct, sourced alternatives on actual story chapters', () => {
  const chapters = new Map(story.chapters.map(q => [q.id,q]));
  const groupIds = new Set();
  for (const group of choices.groups) {
    assert.ok(!groupIds.has(group.id),group.id);
    groupIds.add(group.id);
    const chapter = chapters.get(group.chapterId);
    assert.ok(chapter,group.id);
    const objectives = new Set(chapter.objectives.map(o => o.id));
    const optionIds = new Set();
    const seenSteps = new Set();
    assert.ok(group.options.length >= 2,group.id);
    assert.ok(group.sourceIds.length,group.id);
    for (const source of group.sourceIds) assert.equal(new URL(choices.sources[source]).protocol,'https:');
    for (const option of group.options) {
      assert.ok(!optionIds.has(option.id),group.id + '/' + option.id);
      optionIds.add(option.id);
      if (option.recordsObjectiveId) assert.ok(option.objectiveIds.includes(option.recordsObjectiveId),option.id);
      for (const id of option.evidenceIds || []) assert.ok(option.objectiveIds.includes(id),group.id + '/' + id);
      for (const dependency of option.dependentObjectives || []) {
        const downstream = chapters.get(dependency.chapterId);
        assert.ok(downstream,dependency.chapterId);
        for (const id of dependency.objectiveIds) assert.ok(downstream.objectives.some(o => o.id === id),id);
      }
      for (const id of option.objectiveIds) {
        assert.ok(objectives.has(id),'Unknown objective in ' + group.id + ': ' + id);
        assert.ok(!seenSteps.has(id),'Shared objective assigned to exclusive siblings: ' + id);
        seenSteps.add(id);
      }
    }
  }
  const ending = choices.groups.find(g => g.id === choices.endingGroupId);
  const knownEndings = new Set(chapters.get(ending.chapterId).endings.map(e => e.id));
  assert.deepEqual(new Set(ending.options.map(o => o.id)),knownEndings);
  for (const g of choices.groups) {
    for (const req of g.requiresChoices || []) {
      assert.ok(choices.groups.find(parent => parent.id === req.groupId)?.options.some(o => o.id === req.optionId),g.id);
    }
    for (const o of g.options) for (const e of o.endingIds || []) assert.ok(knownEndings.has(e),e);
  }

});

test('paying for SUV information and collecting the case stay independent of who receives the case', () => {
  const groups = choices.groups.filter(g => g.chapterId === '68cbcdc4c964ab83cc0c928e');
  const caseDecision = groups.find(g => g.id === 'falling-skies-case');
  const options = new Map(caseDecision.options.map(o => [o.id,o]));
  assert.ok(options.get('give-prapor').objectiveIds.includes('679cdee4ce3a208fee0ad65b'));
  assert.ok(options.get('keep-case').objectiveIds.includes('690177dcaaed5ef80cdcd1ef'));
  const allExclusiveSteps = new Set(groups.flatMap(g => g.options.flatMap(o => o.objectiveIds)));
  for (const shared of ['679cdee4ce3a208fee0ad65a','678fa1b62f3482f90842ff2f','678f6ec00199b227bbf61473']) {
    assert.ok(!allExclusiveSteps.has(shared),'Playable on the same character: ' + shared);
  }
});
