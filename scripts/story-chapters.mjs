import assert from 'node:assert/strict';
import { validateStorySteps } from './validate-story-steps.mjs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { boreasLocations, fenceAlternatives, ticketLocations, traderMenuObjectives } from './story-map-references.mjs';

import { gunzipSync } from 'node:zlib';
import { attachStoryItemNeeds, storyPlannerSources } from './story-objective-references.mjs';
import { attachStoryRaidSteps } from './story-raid-references.mjs';

const itemSnapshot = await readFile(new URL('../public/data/snapshot.json.gz', import.meta.url));
const { items } = JSON.parse(gunzipSync(itemSnapshot));
const tracker = 'https://tarkovtracker.org/api/tarkov/';
const apiModes = { regular: 'regular', pve: 'pve', seasonal: 'pvp-season' };
const markerRevision = '26e334a29f68743eedce4bd175a6e608354afb59';
const mapProject = 'https://github.com/szepiz/tarkov-quest-data';
const mapFiles = 'https://raw.githubusercontent.com/szepiz/tarkov-quest-data/' + markerRevision + '/';
const mapSource = mapFiles + 'api/firstparty/story-marks.json';
const kordBreach = '69e232a764dfe95549003f0f';
const seasonUrl = 'https://json.tarkov.dev/pvp-season/season';
const endingsGuide = 'https://escapefromtarkov.fandom.com/wiki/Endings';
const endingNames = {
  EscapedFromTarkovForHumanity: 'Savior',
  EscapedFromTarkovAndSurvived: 'Survivor',
  EscapedFromTarkovToFallInTheDarkness: 'Fallen',
  YouDidntEscapeFromYourself: 'Debtor',
};

async function readJson(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'TarkovBuddy/1.0' }, signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' fetching ' + url);
  return response.json();
}

const editionsUrl = mode => tracker + 'editions?gameMode=' + mode;
const stringsUrl = tracker + 'strings?gameMode=regular&lang=en';
const [editions, stringsResult, placementIndex, markerFile, season, seasonEnglish] = await Promise.all([
  Promise.all(Object.values(apiModes).map(mode => readJson(editionsUrl(mode)))),
  readJson(stringsUrl),
  readJson(mapFiles + 'api/maps.json'),
  readJson(mapSource),
  readJson(seasonUrl), readJson(seasonUrl + '_en'),
]);
const [{ data, dataOverlay }] = editions;
for (const edition of editions) {
  // A mode that diverges needs its own snapshot and state; never silently share a changed route.
  assert.deepEqual(edition.data.storyChapters, data.storyChapters, 'Mode-specific story data requires separate catalogues');
  assert.equal(edition.dataOverlay.sha256, dataOverlay.sha256, 'Story overlay changed during import');
}
assert.equal(stringsResult.dataOverlay?.sha256, dataOverlay.sha256, 'English text and story records must use the same release');
assert.equal(markerFile.license, 'CC0-1.0');
assert.equal(season.data.id, kordBreach, 'Review and date the new season before recording mode-specific references');
assert.ok(seasonEnglish.data[season.data.name], 'Missing season name');
const strings = stringsResult.data.strings;
function localized(key) {
  assert.ok(strings[key]?.trim(), 'Missing English text for ' + key);
  return strings[key];
}

const routes = new Map(data.storyChapters.map(chapter => [chapter.id, chapter.chapterQuestId]));
const markers = new Map(markerFile.marks.map(mark => [mark.chapterId + '/' + mark.objectiveId, mark]));
const mapIndex = new Map(placementIndex.story.chapters.map(chapter => [
  chapter.questId, new Map(chapter.objectives.map(objective => [objective.id, objective])),
]));

function checkedPoints(mark, maps) {
  return mark.points.map(({ map, floor, kind, pts }) => {
    assert.ok(maps.has(map) && Number.isInteger(floor));
    assert.ok((kind === 'pin' && pts.length === 1) || (kind === 'area' && pts.length >= 3));
    assert.ok(pts.every(p => Number.isFinite(p.x) && Number.isFinite(p.z)));
    return { map, floor, kind, pts };
  });
}

function applyReviewedLocations(chapter, objectives) {
  const index = new Map(objectives.map(objective => [objective.id, objective]));
  for (const [slug, id, label] of traderMenuObjectives) {
    if (slug !== chapter.id) continue;
    const objective = index.get(id);
    assert.equal(objective?.description, label);
    objective.maps = [];
    delete objective.points;
  }
  const locations = { 'the-ticket': ticketLocations, boreas: boreasLocations };
  for (const [id, label, map, legacyId, legacyLabel] of locations[chapter.id] || []) {
    const objective = index.get(id);
    assert.equal(objective?.description, label, 'Review changed map assignment for ' + id);
    objective.maps = [...new Set([...objective.maps, map])];
    if (!legacyId) continue;
    const old = mapIndex.get(chapter.chapterQuestId)?.get(legacyId);
    const mark = markers.get(chapter.id + '/' + legacyId);
    assert.equal(old?.description, legacyLabel);
    assert.deepEqual(mark?.maps, [map]);
    assert.ok(!objective.points, 'Review newly published coordinates for ' + id);
    objective.points = checkedPoints(mark, new Set([map]));
    objective.placementId = legacyId;
  }
  if (chapter.id !== 'the-ticket') return;
  for (const variant of fenceAlternatives) {
    const current = index.get(variant.pveObjective);
    const old = mapIndex.get(chapter.chapterQuestId).get(variant.legacyId);
    const alternative = 'Extract through the ' + variant.location + ' (Co-Op) on ' + variant.pvpMap;
    assert.equal(current?.description, 'Eliminate PMC operatives on ' + variant.pveMap + ' (in one raid)');
    assert.equal(old?.description, alternative);
    assert.ok(![...index.values()].some(o => o.description.toLowerCase().includes(variant.location.toLowerCase())),
      'A canonical PvP extract objective may have been published. Review IDs and migrate tracked progress.');
    current.modes = ['pve'];
    current.description = 'Eliminate 5 PMC operatives on ' + variant.pveMap + ' in one raid without killing Scavs';
    const pvp = {
      id: 'szepiz:' + variant.legacyId, description: alternative + ' without killing Scavs or the Goons',
      modes: ['regular', 'seasonal'], seasonIds: [kordBreach], optional: current.optional,
      maps: [variant.pvpMap], referenceId: variant.legacyId, referenceUrl: localized(chapter.wikiLink),
    };
    objectives.splice(objectives.indexOf(current) + 1, 0, pvp);
  }
}

function normalizeChapter(chapter) {
  const endings = (chapter.endings || []).map(ending => {
    assert.ok(endingNames[ending.systemName], 'Unknown story ending ' + ending.systemName);
    return { ...ending, name: endingNames[ending.systemName] };
  });
  const objectives = Object.values(chapter.objectives).sort((a, b) => a.order - b.order).map(raw => {
    assert.match(raw.id, /^[a-f\d]{24}$/);
    assert.ok(['main', 'optional'].includes(raw.type), 'Unknown objective type ' + raw.type);
    const old = mapIndex.get(chapter.chapterQuestId)?.get(raw.id);
    const mark = markers.get(chapter.id + '/' + raw.id);
    const maps = new Set([...(old?.maps || []), ...(mark?.maps || [])]);
    const objective = {
      id: raw.id, description: localized(raw.description), optional: raw.type === 'optional',
      sourceQuestId: raw.sourceQuestId, maps: [...maps],
    };
    if (raw.parentObjectiveId) {
      assert.ok(chapter.objectives[raw.parentObjectiveId], 'Unknown parent objective');
      objective.parentObjectiveId = raw.parentObjectiveId;
      objective.indent = 1;
    }
    if (raw.endingId) {
      objective.endingId = raw.endingId;
      objective.section = endings.find(ending => ending.id === raw.endingId).name + ' ending';
    }
    if (raw.completionPolicy) objective.completionPolicy = raw.completionPolicy;
    if (mark) {
      assert.equal(mark.sourceQuestId, raw.sourceQuestId, 'Objective placement no longer matches its subquest');
      objective.points = checkedPoints(mark, maps);
    }
    return objective;
  });
  applyReviewedLocations(chapter, objectives);
  const result = {
    id: chapter.chapterQuestId, slug: chapter.id, order: chapter.order, name: localized(chapter.name),
    description: chapter.id === 'the-ticket'
      ? 'Work with Mr. Kerman to find a way out of Tarkov. Your choices determine which of four endings you can reach.'
      : localized(chapter.description),
    url: localized(chapter.wikiLink), autoStart: chapter.autoStart,
    unlockLabel: chapter.activation ? localized(chapter.activation.summary) : localized(chapter.description),
    requires: chapter.chapterRequirements.map(required => {
      assert.ok(routes.has(required.id), 'Unknown chapter relationship');
      return routes.get(required.id);
    }),
    branching: Boolean(chapter.mutuallyExclusiveQuestPairs?.length || endings.length || chapter.id === 'boreas'),
    referenceCoverage: chapter.referenceCoverage,
    objectives,
  };
  if (chapter.mutuallyExclusiveQuestPairs) result.mutuallyExclusiveQuestPairs = chapter.mutuallyExclusiveQuestPairs;
  if (endings.length) result.endings = endings;
  attachStoryItemNeeds(result, items);
  attachStoryRaidSteps(result);
  return result;
}

const catalogue = {
  source: {
    name: 'TarkovTracker story chapters', url: editionsUrl('regular'), stringsUrl,
    revision: dataOverlay.sha256, version: dataOverlay.version, asOf: dataOverlay.generated,
    modes: Object.keys(apiModes), modeUrls: Object.fromEntries(Object.entries(apiModes).map(([id, api]) => [id, editionsUrl(api)])),
    seasonIds: [kordBreach], seasonNames: { [kordBreach]: seasonEnglish.data[season.data.name] }, seasonUrl,
    modeScope: 'All three feeds publish the same chapter reference. Fence’s PvP and PvE tasks in The Ticket are documented separately. Chapter access and endings depend on the character.',
    mapSource, mapIndexUrl: mapFiles + 'api/maps.json', mapRevision: markerRevision,
    mapAsOf: placementIndex.sources.placed.asOf,
    coordinates: 'Community placements checked in game, in tarkov.dev world X/Z units. The floor is the storey selected in the editor. Areas retain their original polygon vertices.',
    coordinateGuide: mapProject + '/blob/' + markerRevision + '/mapdata/README.md',
    endingsGuide,
    planner: storyPlannerSources,
    referenceGuides: ['https://escapefromtarkov.fandom.com/wiki/The_Ticket', 'https://escapefromtarkov.fandom.com/wiki/Boreas', 'https://consolepcgaming.com/escape-from-tarkov-the-ticket-quest-guide/'],
    credits: [
      { name: 'Lab and the TarkovTracker.org tarkov-data-overlay contributors', work: 'Story reference structure', license: 'MIT', url: 'https://github.com/Wilsman/tarkov-data-overlay/blob/232895c066ce60bec2f5f366183abe6c388236eb/package.json' },
      { name: 'Battlestate Games', work: 'Escape from Tarkov and original game text', url: 'https://www.escapefromtarkov.com/' },
      { name: 'szepiz', work: 'In-game map placements', license: 'CC0-1.0', url: mapSource },
    ],
    licenseNotice: 'MIT License. Copyright Lab and the TarkovTracker.org tarkov-data-overlay contributors. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
  },
  chapters: [...data.storyChapters].sort((a, b) => a.order - b.order).map(normalizeChapter),
};

validateStorySteps(catalogue);
const output = new URL('../src/story-chapters.json', import.meta.url);
const temporary = new URL('../src/story-chapters.json.tmp', import.meta.url);
await writeFile(temporary, JSON.stringify(catalogue, null, 2) + '\n');
await rename(temporary, output);
console.log('Saved ' + catalogue.chapters.length + ' chapters from TarkovTracker ' + dataOverlay.version);
