import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { questAvailability } from '../src/availability.js';
import { currentQuest } from '../src/event-catalog.js';
import { withHideoutCatalog } from '../src/hideout-data.js';
import { MODES, snapshotFile } from '../src/modes.js';
import { withTaskCatalog } from '../src/task-catalog.js';
import story from '../src/story-chapters.json' with { type: 'json' };
import storySteps from '../src/story-step-reference.json' with { type: 'json' };

const results = {};
for (const mode of Object.keys(MODES)) {
  const bundle = await readFile(new URL('../public/data/' + snapshotFile(mode), import.meta.url));
  const data = withHideoutCatalog(withTaskCatalog(JSON.parse(gunzipSync(bundle)), story));
  // Classify events at the date of the shipped quest reference so a historical
  // report can be reproduced even after a Seasonal wipe.
  const asOf = Date.parse(data.questStartSource?.tasksModifiedAt || data.source.questUpdatedAt);
  const quests = data.quests.filter(q => currentQuest(q, data, asOf));
  const sides = quests.filter(q => q.kind === 'side');
  const chapters = quests.filter(q => q.kind === 'story');
  const gaps = new Map();
  for (const faction of ['USEC', 'BEAR']) {
    for (const level of [1, 79]) {
      const profile = { faction, level, prestige: level === 1 ? 0 : 6, edition: 'unheard',
        traderLevels: Object.fromEntries(Object.keys(data.traderLoyalty || {}).map(id => [id, level === 1 ? 0 : 4])) };
      const starts = questAvailability(data, profile, asOf);
      for (const q of sides) {
        const reasons = starts.get(q.id)?.reasons.filter(r => r.state === 'unknown' && r.unknownKind === 'source').map(r => r.label) || [];
        for (const conflict of q.startReference?.conflicts || []) reasons.push(conflict.label || conflict.id);
        if (reasons.length) gaps.set(q.id, { id:q.id, name:q.name, reasons:[...new Set([...(gaps.get(q.id)?.reasons || []), ...reasons])] });
      }
    }
  }
  const pools = new Map();
  for (const q of sides) {
    for (const req of q.gates?.other || []) {
      if (req.taskPool?.verification !== 'unresolved') continue;
      if (!pools.has(req.variableId)) pools.set(req.variableId, { ...req.taskPool, tasks:[] });
      pools.get(req.variableId).tasks.push(q.name);
    }
  }
  const origins = { required:0, unrestricted:0, questInventory:0, unverified:[] };
  for (const q of quests) {
    for (const o of q.objectives) {
      for (const n of o.itemNeeds || []) {
        if (n.foundInRaid === true) origins.required++;
        else if (n.foundInRaid === false) origins.unrestricted++;
        else if (n.role.startsWith('quest-')) origins.questInventory++;
        else origins.unverified.push({ quest:q.name, objective:o.description, role:n.role, id:o.id });
      }
    }
  }
  const manualSteps = {};
  for (const chapter of chapters) {
    const rules = storySteps.chapters[chapter.id]?.rules || [];
    const byId = new Map(rules.flatMap(rule => rule.objectives.map(id => [id, rule])));
    const missing = chapter.objectives.filter(o => {
      const rule = byId.get(o.id);
      return rule?.unverified || (o.storyStepRequirements ?? rule?.after) === undefined;
    });
    if (missing.length) manualSteps[chapter.name] = missing.map(o => ({ id:o.id, objective:o.description }));
  }
  const hideout = { stations:data.hideoutStations.length, levels:0, required:0, unrestricted:0, unverified:[] };
  for (const s of data.hideoutStations) {
    hideout.levels += s.levels.length;
    for (const l of s.levels) {
      for (const r of l.itemRequirements) {
        if (r.foundInRaid === true) hideout.required++;
        else if (r.foundInRaid === false) hideout.unrestricted++;
        else hideout.unverified.push({ station:s.name, level:l.level, item:r.itemId });
      }
    }
  }
  results[mode] = { asOf:new Date(asOf).toISOString(), seasonId:data.source.season?.id,
    sideCount:sides.length, sideStartGaps:[...gaps.values()], partialCounters:[...pools.values()],
    archivedOrUnscheduledEventTasks:data.quests.length - quests.length, chapters:chapters.length,
    storySteps:chapters.reduce((n, c) => n + c.objectives.length, 0), manualStorySteps:manualSteps,
    objectiveItemOrigins:origins, hideout };
}
console.log(JSON.stringify(results, null, 2));
