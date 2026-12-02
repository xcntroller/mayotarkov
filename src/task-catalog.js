// tarkov.dev's tasks feed is a roster of persistent authored tasks. Its "restartable" flag
// means a quest can be retried after failure. Daily and weekly operational assignments
// belong to a character and are absent from this feed.
export function withTaskCatalog(data, reference) {
  const mode = data.source.mode;
  const season = data.source.season?.id;
  const scope = mode === 'seasonal' ? mode + '/' + (season || '') : mode;
  if (data.storySource === reference.source && data.storyScope === scope) return data;
  const applies = record => (!record.modes || record.modes.includes(mode))
    && (mode !== 'seasonal' || !record.seasonIds || record.seasonIds.includes(season));
  const chapters = reference.source.modes.includes(mode) ? reference.chapters.filter(applies) : [];
  const chapterIds = new Set(reference.chapters.map(chapter => chapter.id));
  const providerTasks = data.quests.filter(quest => quest.kind !== 'story');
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
      ...native, ...chapter, kind: 'story', objectives, maps,
      map: maps.length === 1 ? maps[0] : 'Various maps',
      chapterOrder: chapter.order ?? index + 1, chapterPrerequisites: chapter.requires || [],
      wikiUrl: chapter.url,
    };
  });

  const storySeasonVerified = mode === 'seasonal' ? Boolean(season && reference.source.seasonIds?.includes(season)) : null;
  return { ...data, quests: [...side, ...story], storySource: reference.source, storyScope: scope, storySeasonVerified };
}
