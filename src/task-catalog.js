import { boreasMaterialObjectives } from './boreas-materials.js';
import { withEventCatalog } from './event-catalog.js';
import { withKappaRoute } from './kappa.js';
import { withQuestStartReference } from './quest-start-reference.js';
import { outdatedQuestVersion, retirementApplies, retiredQuestHistory, retiredQuestIds, retirementSource } from './quest-retirements.js';
import lightkeeper from './lightkeeper.json' with {type:'json'};

function addAccessChain(quests, mode, season) {
  if (!lightkeeper.modes.includes(mode) || mode === 'seasonal' && !lightkeeper.seasonIds.includes(season)) return quests;
  const bySlug = new Map(lightkeeper.quests.map(task => [task.slug,task]));
  const byId = new Map(lightkeeper.quests.map(task => [task.id,task]));
  const pictures = new Map(quests.filter(q => q.traderImage).map(q => [q.trader,q.traderImage]));
  const present = new Set();
  const aliases = new Map();
  const result = quests.map(quest => {
    const task = byId.get(quest.id) || bySlug.get(quest.slug);
    if (!task) return quest;
    present.add(task.id);
    // Keep saved progress and bookmarks valid when a placeholder acquires a game ID.
    // Reconcile changed objective IDs only when a single sourced step matches exactly.
    if (task.id !== quest.id) aliases.set(quest.id,task.id);
    const objectives = quest.objectives.map(o => {
      if (task.objectives.some(step => step.id === o.id)) return o;
      const match = task.objectives.filter(step => step.description === o.description && step.type === o.type);
      return match.length === 1 && quest.objectives.filter(step => step.description === o.description && step.type === o.type).length === 1
        ? {...o, id:match[0].id, providerId:o.id} : o;
    });
    return {...quest,id:task.id,providerId:quest.providerId || quest.id,objectives,lightkeeperRequired:true};
  });
  for (const task of lightkeeper.quests) {
    if (!present.has(task.id)) result.push({...task,kind:'side',traderImage:pictures.get(task.trader)});
  }
  if (aliases.size) {
    const remap = r => aliases.has(r.id) ? {...r,id:aliases.get(r.id)} : r;
    return result.map(q => ({
      ...q, prerequisites:q.prerequisites?.map(id => aliases.get(id) || id),
      requirements:q.requirements?.map(remap),
      gates:q.gates && {...q.gates,excludes:q.gates.excludes?.map(remap)},
    }));
  }
  return result;
}

// Event membership uses documented task IDs. A restartable task or a rotating
// operational assignment is not evidence that it belongs to a named event.
export function withTaskCatalog(data, reference) {
  const mode = data.source.mode;
  const season = data.source.season?.id;
  const scope = mode === 'seasonal' ? mode + '/' + (season || '') : mode;
  if (data.storySource === reference.source && data.storyScope === scope && data.retirementSource === retirementSource) return data;
  const applies = record => (!record.modes || record.modes.includes(mode))
    && (mode !== 'seasonal' || !record.seasonIds || record.seasonIds.includes(season));
  const chapters = reference.source.modes.includes(mode) ? reference.chapters.filter(applies) : [];
  const chapterIds = new Set(reference.chapters.map(chapter => chapter.id));
  const eventCatalog = withEventCatalog(data);
  const eventQuests = eventCatalog.quests.filter(quest => quest.kind === 'event');
  const reviewedRoster = retirementApplies(mode, season);
  const retired = retiredQuestIds(mode, season);
  const providerTasks = eventCatalog.quests.filter(quest => quest.kind !== 'story' && quest.kind !== 'event'
    && quest.supplement !== 'lightkeeper' && !retired.has(quest.id) && !(reviewedRoster && outdatedQuestVersion(quest)));
  const nativeById = new Map(providerTasks.map(quest => [quest.id, quest]));
  const side = providerTasks.filter(quest => !chapterIds.has(quest.id)).map(quest =>
    quest.kind === 'side' ? quest : { ...quest, kind: 'side' });

  const story = chapters.map((chapter, index) => {
    const native = nativeById.get(chapter.id);
    const objectiveById = new Map((native?.objectives || []).map(objective => [objective.id, objective]));
    const objectives = [];
    const hiddenMaps = new Set();
    function include(objective, earlier) {
      if (applies(objective)) {
        objectives.push({ ...earlier, ...objective, count: objective.count ?? earlier?.count ?? 1 });
      } else {
        for (const map of [...(earlier?.maps || []), ...(objective.maps || [])]) hiddenMaps.add(map);
      }
    }
    for (const objective of chapter.objectives) {
      include(objective, objectiveById.get(objective.id));
      // Consume matches even when this version of the objective belongs to another mode.
      objectiveById.delete(objective.id);
    }
    for (const objective of objectiveById.values()) include(objective);
    const nativeMaps = (native?.maps || []).filter(map => !hiddenMaps.has(map));
    const maps = [...new Set([...nativeMaps, ...objectives.flatMap(objective => objective.maps || [])])];
    return {
      ...native, ...chapter, kind: 'story', objectives:boreasMaterialObjectives(chapter,objectives,mode,season), maps,
      map: maps.length === 1 ? maps[0] : 'Various maps',
      chapterOrder: chapter.order ?? index + 1, chapterPrerequisites: chapter.requires || [],
      wikiUrl: chapter.url,
    };
  });

  const storySeasonVerified = mode === 'seasonal' ? Boolean(season && reference.source.seasonIds?.includes(season)) : null;
  const catalog = withQuestStartReference({ ...data, quests: [...addAccessChain(side, mode, season), ...story, ...eventQuests],
    retirementSource, retiredQuestHistory: retiredQuestHistory(mode, season),
    storySource: reference.source, storyScope: scope, storySeasonVerified });
  const permanent = withKappaRoute({ ...catalog, quests: catalog.quests.filter(q => q.kind !== 'event') });
  return { ...permanent, events: eventCatalog.events, quests: [...permanent.quests, ...catalog.quests.filter(q => q.kind === 'event')] };
}
