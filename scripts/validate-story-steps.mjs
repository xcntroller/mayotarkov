import assert from 'node:assert/strict';
import reference from '../src/story-step-reference.json' with { type:'json' };
import choices from '../src/story-choices.json' with { type:'json' };

// Run before replacing the story snapshot. Provider row order may change freely;
// removal or replacement of a documented receipt needs a human source review.
export function validateStorySteps(catalogue) {
  const chapters = new Map(catalogue.chapters.map(chapter => [chapter.id, chapter]));
  for (const [chapterId, reviewed] of Object.entries(reference.chapters)) {
    const chapter = chapters.get(chapterId);
    assert.ok(chapter, 'Missing reviewed chapter ' + chapterId);
    assert.ok(reviewed.sources.length && reviewed.sources.every(url => new URL(url).protocol === 'https:'));
    const ids = new Set(chapter.objectives.map(o => o.id));
    const edges = new Map();
    for (const rule of reviewed.rules) {
      let clauses = rule.after;
      assert.ok(Array.isArray(clauses), 'Missing prerequisites: ' + rule.stage);
      if (rule.afterChoice) {
        const { chapterId,groupId,options } = rule.afterChoice;
        const group = choices.groups.find(g => g.id === groupId && g.chapterId === chapterId);
        assert.ok(group && group.options.every(o => Object.hasOwn(options,o.id)), 'Review decision ' + groupId);
        clauses = [...clauses,...Object.values(options).flat()];
      }
      assert.ok(clauses.every(group => group.length && group.every(id => ids.has(id))), 'Unknown prerequisite: ' + rule.stage);
      for (const target of rule.objectives) {
        assert.ok(ids.has(target) && !edges.has(target), 'Unknown or duplicate story step: ' + target);
        edges.set(target,clauses.flat());
      }
    }
    const visited = new Set();
    function visit(id, path) {
      assert.ok(!path.has(id), 'Story prerequisite cycle: ' + id);
      if (visited.has(id)) return;
      const next = new Set([...path,id]);
      for (const prior of edges.get(id) || []) visit(prior,next);
      visited.add(id);
    }
    for (const id of edges.keys()) visit(id,new Set());
  }
}
