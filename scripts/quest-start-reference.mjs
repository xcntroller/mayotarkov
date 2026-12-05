import assert from 'node:assert/strict';
import { rename, writeFile } from 'node:fs/promises';
import { KORD_SEASON_ID, MODES, providerMode } from '../src/modes.js';

const tracker = 'https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=';
const native = 'https://json.tarkov.dev/';
const guide = 'https://tarkov.aquapado.com/guide/en/quest/';
const guideUrl = slug => guide + slug + '/';
const wiki = 'https://escapefromtarkov.fandom.com/wiki/';
const observedUrl = 'https://raw.githubusercontent.com/szepiz/tarkov-quest-data/26e334a29f68743eedce4bd175a6e608354afb59/api/firstparty/quests.json';
const starterGuide = 'https://tarkov.aquapado.com/guide/en/start/';
// TarkovGuide recorded these tasks again on November 28 (https://www.tarkovquesting.com/wiki/changes).
// All three mode feeds now carry the revised starts.
// The September event journal has its own archived prerequisite graph.
const reissuedTasks = new Map([
  ['6a763df2161e4b45b1015663', {slug:'a-familiar-face', source:'https://wikiwiki.jp/eft/Skier/A%20Familiar%20Face...',
    note:'Skier offers the current task at loyalty level 2. The earlier Shifting Balance version followed All-Inclusive Support.'}],
  ['6a763f35ce9a947b4d0918b6', {slug:'scope-the-clearing', source:'https://wikiwiki.jp/eft/Skier/Scope%20the%20Clearing',
    note:'The current version follows Skier’s A Familiar Face… and also appears in the historical Shifting Balance journal.'}],
  ['6a764462e432ba0a190a7fe9', {slug:'ease-the-move', source:'https://wikiwiki.jp/eft/Peacekeeper/Ease%20the%20Move',
    note:'The current side task follows Scope the Clearing. The earlier Shifting Balance version followed Callsign Malachite.'}],
]);
// The starter guide and the pinned PvE journal agree on these opening offers.
const starterOffers = new Map([
  ['5fd9fad9c1ce6b1a3b486d00', 'Search Mission'], ['66b38c7bf85b8bf7250f9cb6', 'Rough Tarkov'],
  ['600302d73b897b11364cd161', 'All This Filth...'], ['5a0327ba86f77456b9154236', 'Fuel Shortage'],
  ['5a27bafb86f7741c73584017', 'Chemical Experiments'], ['675c1d6d59b0575973008fc7', 'Seizing the Initiative'],
]);
const help = '6752f6d83038f7df520c83e8';
const subquest = (id, statuses = ['complete']) => ({ id, statuses });
const manuallyReviewed = {
  // The live journal requires three hand-ins. The mode-specific tracker pool
  // supplies the distinct Therapist LL1 members eligible for that counter.
  '5a68661a86f774500f48afb0': { slug:'health-care-privacy-part-1', loyalty:1,
    completionQuota:{variableId:'6a4e4ab3ecd1145894d00990', value:3}, source:guideUrl('health-care-privacy-part-1') },
  '5d24b81486f77439c92d6ba8': { slug: 'acquaintance', requirement: subquest('5d2495a886f77425cd51e403'),
    source: 'https://tarkov.aquapado.com/guide/en/start/' },
  '63966faeea19ac7ed845db2c': { slug: 'information-source', requirement: subquest('625d700cc48e6c62a440fab5'),
    source: 'https://tarkov.help/en/quest/information-source' },
  '59c512ad86f7741f0d09de9b': { slug: 'the-punisher-part-1', loyalty: 2, source: guideUrl('the-punisher-part-1') },
  '639136d68ba6894d155e77cf': { slug: 'green-corridor-bear', loyalty: 2, source: guideUrl('green-corridor-bear') },
  [help]: { slug: 'a-helping-hand', loyalty: 2, source: guideUrl('a-helping-hand') },
};

const reviewNotes = {
  'the-punisher-part-1': { text: 'Older guides list PMC level 17. The current guide identifies Prapor loyalty level 2, and neither mode feed publishes a PMC minimum.', source: guideUrl('the-punisher-part-1') },
  'information-source': { text: 'Mechanic’s To the Light – Getting Acquainted opens Lightkeeper’s own quest line.', source: 'https://tarkovforge.com/task-guide/getting-acquainted' },
  'a-helping-hand': { text: 'Some guides list Saving the Mole before this job. The current mode feeds omit that task edge.', source: 'https://tarkovquestie.com/tarkov/btr/quests' },
  'compensation-for-damage-wergild': { text: 'Fence reputation of −3 or lower is documented. The additional-conditions field is absent from both feeds.', source: guideUrl('compensation-for-damage-wergild') },
};

async function fetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { 'User-Agent': 'Mayotarkov/1.0' } });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' fetching ' + url);
  const result = await response.json();
  const modified = Date.parse(response.headers.get('last-modified'));
  if (Number.isFinite(modified)) result.modified = new Date(modified).toISOString();
  return result;
}

function normalizedTrader(req, name) {
  return { id: req.id, traderId: req.trader.id, trader: name, type: req.requirementType,
    compare: req.compareMethod, value: req.value };
}

function addNote(patch, text, source, guard = {}) {
  (patch.notes ||= []).push({ text, source, ...guard });
}

// An unlisted global-variable derivation can contain setup hints even when the publisher
// explicitly marks the pool unresolved. Only verified complete counters become executable.
function readPool(req) {
  if (!req.taskPool) return null;
  const { traderId, loyaltyLevel, verification, coverage, derivation } = req.taskPool;
  const result = { traderId, loyaltyLevel, verification, coverage };
  if (verification !== 'verified' || coverage !== 'complete') return result;
  assert.deepEqual(req.counter, derivation, 'The publicly verified pool and its execution rule diverged');
  const counter = req.counter;
  if (counter.type === 'distinctTaskCompletions') {
    assert.ok(Array.isArray(counter.taskIds) && counter.taskIds.length && counter.taskIds.every(id => typeof id === 'string'));
    assert.equal(new Set(counter.taskIds).size, counter.taskIds.length);
  } else {
    assert.equal(counter.type, 'taskGroupCompletions');
    assert.ok(counter.groups.length && counter.groups.every(group => {
      const ids = Array.isArray(group) ? group : group.anyOf;
      return Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string');
    }));
  }
  return { ...result, counter };
}

function collect(mode, raw, trackerData, seasonId, observed) {
  const api = providerMode(mode);
  const url = tracker + api;
  const tasks = {};
  const pools = {};
  const upstream = new Map(trackerData.data.tasks.map(q => [q.id, q]));
  const traders = new Map(trackerData.data.traders.map(trader => [trader.id,
    trader.normalizedName.split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ')]));
  let incomplete = 0;
  let unlisted = 0;
  for (const q of Object.values(raw.data.tasks)) {
    const tt = upstream.get(q.id);
    const patch = {};
    const absent = ['otherRequirements', 'taskRequirements', 'traderRequirements'].filter(k => !Array.isArray(q[k]));
    const empty = !q.minPlayerLevel && !q.taskRequirements?.length && !q.traderRequirements?.length
      && !q.otherRequirements?.length && !q.requiredPrestige;
    if (absent.length) incomplete++;
    if (empty) unlisted++;
    // Audit every sparse native record, even when the second publisher has no additional evidence.
    if (absent.length || empty) patch.reviewUrl = guideUrl(q.normalizedName);
    const manual = manuallyReviewed[q.id];
    if (manual) {
      assert.equal(q.normalizedName, manual.slug);
      if (manual.completionQuota) patch.completionQuota = manual.completionQuota;
      if (manual.requirement && !q.taskRequirements?.length) patch.requiredTask = { ...manual.requirement, source: manual.source };
      // These wiki checks have no independent seasonal verification. Keep the guidance separate there.
      if (manual.loyalty && mode !== 'seasonal') patch.traders = [{
        id: 'review.' + q.id + '.ll' + manual.loyalty, traderId: q.trader, trader: traders.get(q.trader),
        type: 'level', compare: '>=', value: manual.loyalty, source: manual.source,
      }];
      if (manual.loyalty && mode === 'seasonal') addNote(patch,
        'The community guide lists ' + traders.get(q.trader) + ' loyalty level ' + manual.loyalty
          + '. This condition has no separate seasonal verification.', manual.source);
    }
    const reissued = reissuedTasks.get(q.id);
    if (reissued) {
      assert.equal(q.normalizedName, reissued.slug);
      addNote(patch, reissued.note, reissued.source);
    }
    if (starterOffers.has(q.id) && empty && tt) {
      const shot = observed.get(q.id);
      assert.equal(shot?.name, starterOffers.get(q.id), 'Review the source journal entry for ' + q.id);
      assert.equal(shot.mode, 'pve');
      assert.equal(shot.trader, traders.get(q.trader));
      assert.equal(shot.gameVersion, '1.1.0');
      assert.ok(!shot.lineSuspect && ['active', 'completed'].includes(shot.status));
      assert.equal(shot.availableAtLoyalty, 1);
      if (mode === 'seasonal') {
        addNote(patch, 'The starter guide lists this task once the trader opens. A seasonal offer has not been independently confirmed.', starterGuide);
      } else {
        patch.traders = [{ id: 'starter.' + q.id, traderId: q.trader, trader: traders.get(q.trader),
          type: 'level', compare: '>=', value: 1, source: starterGuide }];
        if (mode === 'pve') patch.observation = {
          url: observedUrl, asOf: shot.observedAt, gameVersion: shot.gameVersion, status: shot.status,
        };
      }
    }
    const note = reviewNotes[q.normalizedName];
    if (note) addNote(patch, note.text, note.source);
    if (!tt) {
      if (Object.keys(patch).length) tasks[q.id] = patch;
      continue;
    }

    for (const req of tt.normalizedTraderRequirements || []) {
      const actual = (q.traderRequirements || []).filter(r => r.trader === req.trader.id && r.requirementType === req.requirementType);
      if (actual.length) continue; // An explicit native metric always takes priority.
      if (!req.id?.startsWith('overlay.') || !['level','reputation'].includes(req.requirementType)
          || !['>=','>','<=','<','==','!=','='].includes(req.compareMethod) || !Number.isFinite(req.value)) continue;
      assert.ok(traders.get(req.trader.id), 'Missing trader for ' + q.id);
      if (!patch.traders?.some(t => t.traderId === req.trader.id && t.type === req.requirementType
          && t.compare === req.compareMethod && t.value === req.value)) {
        (patch.traders ||= []).push(normalizedTrader(req, traders.get(req.trader.id)));
      }
    }

    for (const req of tt.otherRequirements || []) {
      if (req.type !== 'globalVariable') continue;
      const match = q.otherRequirements?.find(r => r.type === req.type && r.id === req.id && r.variableId === req.variableId
        && r.compareMethod === req.compareMethod && r.value === req.value);
      if (!match) continue;
      const pool = readPool(req);
      if (!pool) continue;
      if (pools[req.variableId]) assert.deepEqual(pools[req.variableId], pool);
      pools[req.variableId] = pool;
      (patch.conditions ||= {})[req.id] = { variableId: req.variableId, compare: req.compareMethod, value: req.value };
    }

    const level = Number(tt.minPlayerLevel);
    if (q.minPlayerLevel === 0 && level > 0) {
      if (q.id === help && level === 20 && (mode !== 'seasonal' || seasonId === KORD_SEASON_ID)) {
        patch.minimum = { value: level, source: wiki + 'A_Helping_Hand' };
        // Both the Wiki and this season's tracker record publish the level.
        // Neither seasonal feed independently verifies the reported LL2 offer.
        if (mode === 'seasonal') patch.offerCheck = {id:q.id + ':verify-offer',
          label:'Confirm Mechanic offers A Helping Hand on this seasonal character. The required PMC level is verified. The trader requirement is unconfirmed.', source:guideUrl('a-helping-hand')};
      } else {
        addNote(patch, 'TarkovTracker lists PMC level ' + level + ' for this mode. Tarkov.dev publishes no minimum for this task.', url, { nativeLevel: 0 });
      }
    } else if (mode === 'seasonal' && seasonId === KORD_SEASON_ID && q.id === '5c51aac186f77432ea65c552'
      && q.minPlayerLevel === 40 && level === 40 && q.traderRequirements?.some(r => r.trader === '5ac3b934156ae10c4430e83c' && r.requirementType === 'level' && r.value === 4)) {
      addNote(patch,'Collector requires PMC level 40 in Kord Breach. Ragman LL4 is a separate condition and normally requires PMC level 42.',wiki + 'Collector', {nativeLevel:40});
    } else if (q.minPlayerLevel > 0 && level > 0 && level !== q.minPlayerLevel) {
      patch.conflicts = [{ id: 'start-level:' + q.id, kind: 'alternateLevel', nativeLevel: q.minPlayerLevel,
        alternateLevel: level, source: url }];
      addNote(patch, 'Tarkov.dev lists PMC level ' + q.minPlayerLevel + '. TarkovTracker lists level ' + level + '.', url, { nativeLevel: q.minPlayerLevel });
    } else if (q.minPlayerLevel > 0 && tt.minPlayerLevel === 0) {
      addNote(patch, 'Tarkov.dev lists PMC level ' + q.minPlayerLevel + '. TarkovTracker publishes no minimum for this task.', url, { nativeLevel: q.minPlayerLevel });
    }

    const base = q.taskRequirements || [];
    const other = tt.taskRequirements || [];
    if (base.length === 1 && other.length === 1 && base[0].task !== other[0].task.id) {
      (patch.conflicts ||= []).push({ id: 'start-predecessor:' + q.id, kind: 'alternatePrerequisite',
        nativeQuestId: base[0].task, nativeStatuses: base[0].status, alternateQuestId: other[0].task.id,
        alternateStatuses: other[0].status, source: url });
      addNote(patch, 'The two mode feeds name different preceding quests.', url, { conflictId: 'start-predecessor:' + q.id });
    } else if (base.length && !other.length) {
      addNote(patch, 'TarkovTracker omits a preceding quest listed by tarkov.dev.', url);
    }
    if (Object.keys(patch).length) tasks[q.id] = patch;
  }
  const overlay = trackerData.dataOverlay;
  assert.ok(overlay?.sha256 && overlay.generated && overlay.version);
  return { source: { name: 'TarkovTracker quest starts', url, primaryUrl: native + api + '/tasks',
    mode, asOf: overlay.generated, tasksModifiedAt:raw.modified, trackerModifiedAt:trackerData.modified, version: overlay.version, revision: overlay.sha256,
    inspected: Object.keys(raw.data.tasks).length, incomplete, unlisted },
    ...(seasonId ? { seasonId } : {}), pools, tasks };
}

function shareIdentical(modes, field) {
  const shared = {};
  const entries = Object.values(modes);
  for (const [id, value] of Object.entries(entries[0][field])) {
    if (!entries.every(entry => JSON.stringify(entry[field][id]) === JSON.stringify(value))) continue;
    shared[id] = value;
    for (const entry of entries) delete entry[field][id];
  }
  return shared;
}

const seasonUrl = native + 'pvp-season/season';
const [season, observedFile] = await Promise.all([fetchJson(seasonUrl), fetchJson(observedUrl)]);
const seasonId = season.data.id;
assert.equal(observedFile.license, 'CC0-1.0');
const observed = new Map(observedFile.quests.map(q => [q.questId, q]));
assert.ok(seasonId);
const modes = {};
for (const mode of Object.keys(MODES)) {
  const api = providerMode(mode);
  const [raw, tt] = await Promise.all([fetchJson(native + api + '/tasks'), fetchJson(tracker + api)]);
  modes[mode] = collect(mode, raw, tt, mode === 'seasonal' ? seasonId : null, observed);
}
assert.equal((await fetchJson(seasonUrl)).data.id, seasonId, 'Season changed during generation; retry.');
assert.equal(new Set(Object.values(modes).map(m => m.source.revision)).size, 1, 'Overlay changed during generation; retry.');
const reference = { schema: 1, shared: { tasks: shareIdentical(modes, 'tasks'), pools: shareIdentical(modes, 'pools') }, modes };
const output = new URL('../src/quest-start-reference.json', import.meta.url);
const temporary = new URL('quest-start-reference.' + process.pid + '.tmp', output);
await writeFile(temporary, JSON.stringify(reference, null, 2) + '\n');
await rename(temporary, output);
console.log('Quest start reference updated for ' + Object.keys(modes).length + ' modes.');
