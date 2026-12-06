import { normalizeProgressRecap, recordProgressRecap } from './progression-recap.js';
import { refreshSweepClocks } from './sweep-clock.js';
import { refreshTraderRestockClocks } from './trader-restock-view.js';
import { normalizeWatchTargets } from './flea-targets.js';
import { characterKey as storedCharacterKey, isBackupKey, profilePrefix, readBackup } from './profile-backup.js';
import { createHostedProfile } from './hosted-profile.js';
import { bindVault, paintVault } from './profile-vault.js';
import { createHostedCompanion, paintHostedLink } from './hosted-companion.js';
import { isShopRewardStorageKey, readShopRewards, recordShopReward } from './shop-rewards.js';
import { mergeObjectiveCounts, normalizeObjectiveCounts } from './objective-progress.js';
import { editsStoryBranch, mergeStoryProgress, normalizeStoryChoices, storyProfileMode } from './story-choices.js';
import { hasEditionStanding, isEdition, signedStanding, traderStanding } from './editions.js';
import { bindCharacterFields, characterFields, readCharacterFields } from './profile-setup.js';
import { nextEventBoundary } from './event-catalog.js';
import { renderEvents, bindEvents } from './events.js';
import { questAvailability } from './availability.js';
import { calibrateTraderMeasurements, initializeTraderCalibrations, questStandingTotals, traderProgress } from './quest-milestones.js';
import { KORD_FINALE_END, KORD_FINALE_START, KORD_FINALE_URL, KORD_SEASON_ID, MODES, providerMode } from './modes.js';
import { loadData, refreshData } from './data.js';
import { renderProgress, bindProgress, refreshSkillEditor, focusQuest, focusSkill, renderRetiredQuest } from './progress.js';
import { renderEconomy, bindEconomy, renderItem } from './economy.js';
import { renderGameAmmo, bindGameAmmo } from './game-ammo.js';
import { renderStonks, bindStonks, preserveStonksResults } from './stonks.js';
import { renderKeyring, bindKeyring } from './keyring.js';
import { renderMaps, bindMaps, loadMaps, hasQuestMap, cachedAtlas } from './maps.js';
import { questHeader, questLink, questLocation, questTabs } from './quest-workspace.js';
import { renderTaskOverview, bindTaskOverview } from './task-overview.js';
import { renderSweep, bindSweep } from './sweep.js';
import { createSquadClient } from './squad-client.js';
import { renderSquad, bindSquad } from './squad-view.js';
import { hideoutProgress } from './hideout-progress.js';
import { renderHideout, bindHideout } from './hideout.js';
import { renderNeededItems, bindNeededItems } from './needed-items.js';
import { modifierView, normalizeSeasonModifiers } from './season-modifiers.js';
import { renderSeasonModifiers, bindSeasonModifiers } from './season-modifier-view.js';
import { renderOverview } from './overview.js';
import { bindDebrief, normalizeRaidPlan, normalizeRaidReport, saveSweep, updateRaidReport } from './raid-debrief.js';
import { bindUnlockPlan, normalizeUnlockGoal, renderUnlockPlan } from './unlock-plan.js';
import { normalizeHideoutShopping, shoppingBuildPatch } from './hideout-shopping.js';
import { bindCompanion, createPackLink, paintLinkStatus, renderCompanion } from './desktop-companion.js';
import { createCompanionApi } from './companion-api.js';
import { paintCompanionApi } from './companion-api-view.js';
import { companionSnapshot } from './companion-snapshot.js';
import { bindDeliveryReview, createDeliveryJournal, heldDeliveries, streamId } from './companion-deliveries.js';
import { createLogSync } from './log-sync.js';
import { questKeyGrants } from './quest-keys.js';
import { normalizeKeyLootRuns } from './key-loot-journal.js';
import { eftProfile } from './companion-inbox.js';
import { manualQuestTimes, recordManualQuestTimes, normalizeQuestLogReceipts, protectManualQuestLogEdits } from './quest-log-progress.js';
import { renderLogSync, bindLogSync } from './log-sync-view.js';
import { routes, esc, icon, formatMoney, clockTimes } from './ui.js';

const releaseVersion = document.querySelector('meta[name="application-version"]')?.content;
const buildId = document.querySelector('meta[name="application-build"]')?.content;
const shell = document.querySelector('#shell');
const dialog = document.querySelector('#dialog');
const preferenceKey = 'tarkov-buddy.mode.v1';
const unsavedProfiles = new Map();
const deferredProfiles = new Set();
const questStates = ['completedQuests', 'failedQuests', 'activeQuests'];
const selections = ['trackedQuests', 'confirmedGates', 'watchlist','ownedKeys','receivedQuestKeys'];
const navigation = [
  ['dashboard','Journal'], ['quests','Quests'], ['squad','Squad'], ['skills','Skills'], ['hideout','Hideout'], ['needed-items','Needed items'],
  ['market','Flea market'], ['stonks','Stonks'], ['items','Item database'], ['ammo','Ammo'], ['crafts','Crafts'], ['cultist','Cultist circle']
];
const readyIndices = new Set();
const loadingIndices = new Set();
let data, state, content, overlay = '', selectedItem = '', syncGeneration = null, storageFailed = false;
let mode = 'regular', pendingMode = '', failedMode = '', generation = 0;
let storageKey = profilePrefix;
let currentRoute, questTab, requestedQuestId;
readRoute();
let routeEntry = Symbol('route entry');
let questIndexEntry = false;
let questIndexFocus = '';
let recoveryCharacter = '';
let failedModePreference = true;
let displayedReadOnly = false;
const companionBridge = createPackLink({
  current:() => data && !pendingMode ? context() : null,
  changed:status => paintLinkStatus(content,status),
});
const apiContext = () => data && !pendingMode && !storageFailed ? context() : null;
const apiCommit = (key,plan) => commitQuestLog(key,plan,true);
const deliveryJournal = createDeliveryJournal({current:apiContext,commit:apiCommit});
const companionApi = createCompanionApi({current:()=>hostedProfile.status().hosted ? null : apiContext(),
  latest:() => data && !pendingMode && !storageFailed ? context(readProfile()) : null,
  snapshot:companionSnapshot,receive:deliveryJournal.receive,acknowledged:deliveryJournal.acknowledged,
  changed:status => paintCompanionApi(content,status),
});
function reloadHostedJournal(keys) {
  if (!data || pendingMode) return;
  if (keys.includes(storageKey)) {
    state=readProfile();
    if (dialog.open && overlay==='setup' && state.faction && state.edition) dialog.close();
    queueCompanion();
  }
  if (keys.length) preserveInteraction(content,renderPage);
}
function journalLocks(scopes,work) {
  const keys=[...new Set(scopes)].sort();
  const run=index=>index===keys.length || !window.navigator.locks ? work() : window.navigator.locks.request(keys[index]+'.journal-write',()=>run(index+1));
  return run(0);
}
let squadAuthStatus;
const hostedProfile=createHostedProfile({installed:reloadHostedJournal,
  canInstall:()=>!unsavedProfiles.size && (!dialog.open || ['setup','vault'].includes(overlay)),lockJournals:journalLocks,
  changed:status=>{
    paintVault(dialog.querySelector('[data-vault]'),status);
    paintHostedLink(content,status,hostedCompanion.status(),isSeasonReadOnly());
    const badge=shell.querySelector('[data-host-conflict]'); if (badge) badge.hidden=status.phase!=='conflict';
    const auth = Boolean(status.hosted && status.authenticated);
    if (squadAuthStatus !== auth) {
      if (auth) squad.pauseForOwner();
      squadAuthStatus = auth;
      tickSquad();
      if (squadVisible()) queueSquadPaint();
    }
  }});
const hostedCompanion=createHostedCompanion({host:hostedProfile,current:apiContext,snapshot:companionSnapshot,deliveries:deliveryJournal,
  changed:status=>paintHostedLink(content,hostedProfile.status(),status,isSeasonReadOnly())});
function squadVisible() { return currentRoute === 'squad' || currentRoute === 'quests' && questTab === 'sweep'; }
let squadPaintPending = false;
function queueSquadPaint() {
  if (squadPaintPending || !content) return;
  squadPaintPending = true;
  Promise.resolve().then(()=>{
    squadPaintPending = false;
    if (!data || pendingMode || !squadVisible()) return;
    // Form actions repaint their own results. Background refresh must preserve an unfinished input.
    if (content.querySelector('form:focus-within, textarea:focus')) return;
    preserveInteraction(content,renderPage);
  });
}
const squad = createSquadClient({
  current:()=> data && !pendingMode ? context() : null,
  changed:queueSquadPaint,
});
function tickSquad(ctx) {
  if (!data || pendingMode) return;
  ctx ||= context();
  void squad.tick(ctx);
  if (squadVisible()) void squad.refresh(ctx);
}

function queueCompanion() {
  hostedCompanion.queue();
  companionBridge.queue();
  companionApi.queue();
  tickSquad();
}
async function ensureCompanionStream(key) {
  const result = await apiCommit(key,latest => {
    const id = streamId(latest.companionStreamId) || crypto.randomUUID();
    return {id,patch:latest.companionStreamId === id ? {} : {companionStreamId:id}};
  });
  return result?.id || '';
}
const logSync = createLogSync({
  character:() => ({ key:storageKey, mode, state, data, readOnly:!data || Boolean(pendingMode) || isSeasonReadOnly() }),
  commit:commitQuestLog,
  changed:() => {
    const indicator = shell.querySelector('[data-log-watching]');
    if (indicator) indicator.hidden = !logSync.watching;
    if (dialog.open && overlay === 'log-sync') preserveInteraction(dialog,fillLogSync);
  },
});
let availabilityTimer, scheduledCheck;
function scheduleCheck(at) {
  if (!Number.isFinite(at) || at >= scheduledCheck) return;
  scheduledCheck = at;
  window.clearTimeout(availabilityTimer);
  const delay = Math.min(2_147_483_647,Math.max(1,at - Date.now()));
  availabilityTimer = window.setTimeout(() => preserveInteraction(content,renderPage),delay);
}
function context(journal = state) {
  const key = storageKey;
  let claimedShopRewards;
  let availability;
  let traders;
  let hideout;
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  return {route: currentRoute, mode, data, state:journal, squad, esc, icon, formatMoney, go, update, rerender: renderPage, openItem, refreshMarket:() => sync(true),
    characterKey:key,companionBridge,companionApi,hostedProfile,hostedCompanion,openVault:()=>showOverlay('vault'),ensureCompanionStream:() => ensureCompanionStream(key),
    bindCompanionReview:container => bindDeliveryReview(context(),container,deliveryJournal.resolve),unlockParams:params,recordShoppingBuild,
    openRestock: currentRoute === 'stonks' && params.get('view') === 'restock',
    get untarDraft() {
      if (modifierView(mode,data.source.season) !== 'character') return [];
      const draftKey = storedCharacterKey('seasonal.' + KORD_SEASON_ID);
      try {
        const saved = unsavedProfiles.get(draftKey) || JSON.parse(localStorage.getItem(draftKey));
        return normalizeSeasonModifiers(saved?.untarPlan);
      } catch { return []; }
    },
    get shopRewards() { return claimedShopRewards ??= readShopRewards(); },
    setShopReward(id,claimed) {
      if (!recordShopReward(id,claimed)) return false;
      hostedProfile.queue();
      claimedShopRewards = readShopRewards();
      return true;
    },
    saveRaidPlan(plan) {
      const raidPlan = saveSweep(plan);
      if (raidPlan && !isSeasonReadOnly()) { update({raidPlan}); go('dashboard'); }
    },
    updateQuestProgress:update,
    get keyringMaps() { return cachedAtlas(mode,data.source.season?.id)?.maps || []; },
    openProfile: (id, metric) => showOverlay('profile',id,metric),
    hasQuestMap(id) { return hasQuestMap(id,mode,data.source.season?.id,data.quests,this.availability,journal); },
    hideoutParams: params, hideoutEntry: routeEntry, neededItemsParams: params, neededItemsEntry: routeEntry, setNeededItemsParams, logWatching:logSync.watching,
    questTab, eventEntry: routeEntry, eventParams: params, requestedTaskKind: questTab === 'storyline' ? 'story' : 'side', setTaskKind, setSelectedQuest, openQuest: visitQuest,
    questIndexEntry, questIndexFocus, questFromIndex: window.history.state?.questIndexMode === mode,
    openMap: (map, scope, objectives) => navigateHash(questLink('map', {map, mode, scope, ...(objectives?.length && {raid:objectives.join(',')})})), showQuestMap, readOnly: isSeasonReadOnly(), mapParams: params, mapEntry: routeEntry, setMapParams,
    get hideoutProgress() { return hideout ??= hideoutProgress(data,journal,this.traderProgress); },
    get traderProgress() { return traders ??= traderProgress(data,journal); },
    get availability() {
      if (availability) return availability;
      availability = questAvailability(data,journal,Date.now(),this.traderProgress);
      let nextCheck = Infinity;
      for (const result of availability.values()) {
        for (const reason of result.reasons) if (reason.nextCheckAt) nextCheck = Math.min(nextCheck,reason.nextCheckAt);
      }
      scheduleCheck(nextCheck);
      return availability;
    },
  };
}

function readRoute() {
  const nested = questLocation(location.hash);
  if (nested) {
    currentRoute = nested.route || 'quests';
    questTab = nested.tab;
    if (location.hash !== nested.href) window.history.replaceState(window.history.state,'',nested.href);
  } else {
    currentRoute = routeFromUrl();
    questTab = '';
  }
  requestedQuestId = isDossier() ? new URLSearchParams(location.hash.split('?')[1]).get('quest') : '';
}
function isDossier() {
  return questTab === 'side' || questTab === 'storyline';
}
function navigateHash(target) {
  if (dialog.open) dialog.close();
  if (location.hash === target) { readRoute(); renderPage(); }
  else location.hash = target;
}
function setTaskKind(kind) {
  const tab = kind === 'story' ? 'storyline' : 'side';
  if (tab !== questTab) navigateHash(questLink(tab));
}
function setSelectedQuest(id, action) {
  if (!isDossier()) return;
  const target = questLink(questTab, id ? {quest:id} : {});
  if (target === location.hash) return;
  const entry = window.history.state;
  const fromIndex = entry?.questIndexMode === mode;
  if (action === 'index' && entry?.questIndexMode) {
    if (fromIndex) window.history.back();
    else navigateHash(target);
    return true;
  }
  if (action === 'open' && !new URLSearchParams(location.hash.split('?')[1]).has('quest')) {
    window.history.replaceState({...entry,questIndexFocus:id},'');
    window.history.pushState({journalMode:mode,questIndexMode:mode},'',target);
  } else {
    if (action === 'open' && fromIndex) window.history.replaceState(entry,'',target);
    else window.history.replaceState({journalMode:mode},'',target);
  }
}
function showQuestMap(id) {
  navigateHash(questLink('map', {quest:id,mode}));
}
function setNeededItemsParams(filters) {
  if (currentRoute !== 'needed-items') return;
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  for (const key of ['source','station','scope']) {
    if (filters[key] && filters[key] !== 'all') params.set(key,filters[key]);
    else params.delete(key);
  }
  const query = params.toString();
  const target = '#needed-items' + (query ? '?' + query : '');
  if (location.hash !== target) window.history.replaceState(window.history.state,'',target);
}
function setMapParams({map,quest,scope,floor,faction,spawn,raid},{push = false} = {}) {
  if (questTab !== 'map') return;
  const params = new URLSearchParams({mode});
  if (map) params.set('map',map);
  if (scope) params.set('scope',scope);
  if (quest) params.set('quest',quest);
  if (floor) params.set('floor',floor);
  if (spawn) params.set('spawn',spawn);
  if (raid?.length) params.set('raid',raid.join(','));
  if (['all','pmc','scav'].includes(faction)) params.set('faction',faction);
  const target = questLink('map',params);
  if (location.hash === target) return;
  if (push) window.history.pushState(window.history.state,'',target);
  else window.history.replaceState(window.history.state,'',target);
}
function prepareQuestIndex() {
  const character = storageKey;
  if (readyIndices.has(character) || loadingIndices.has(character)) return;
  loadingIndices.add(character);
  loadMaps(mode,data.source.season?.id).then(() => {
    readyIndices.add(character);
    if (storageKey === character && !pendingMode && (isDossier() || questTab === 'unlock' || questTab === 'keyring')) preserveInteraction(content,renderPage);
  }).catch(() => {
    // The tracker still works without the cartographic index; retry on the next visit.
  }).finally(() => { loadingIndices.delete(character); });
}
function linkedMode() {
  if (questTab !== 'map') return '';
  const value = new URLSearchParams(location.hash.split('?')[1] || '').get('mode');
  return Object.hasOwn(MODES,value) ? value : '';
}
function preferredMode() {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (Object.hasOwn(MODES,saved)) return saved;
  } catch { /* Browser storage is optional. */ }
  return 'regular';
}
function rememberRouteMode() {
  const entry = window.history.state;
  if (entry?.journalMode !== mode) window.history.replaceState({...entry,journalMode:mode},'');
}
function routeMode() {
  const saved = window.history.state?.journalMode;
  return linkedMode() || (Object.hasOwn(MODES,saved) ? saved : '');
}
function isSeasonReadOnly() {
  const season = data?.source.season;
  return Boolean(season && (Date.now() >= season.end || Date.now() < season.start));
}
function seasonNotice() {
  const season = data.source.season;
  const ended = Date.now() >= season.end;
  const when = new Date(ended ? season.end : season.start).toLocaleDateString(undefined,{dateStyle:'long'});
  return `<div class="mode-notice" role="status">${esc(season.name)} ${ended ? 'ended' : 'starts'} on ${esc(when)}. This character is read-only. <button class="btn" type="button" data-refresh-mode>Refresh season</button></div>`;
}
function useData(next) {
  const priorKey = state && storageKey;
  data = next;
  mode = data.source.mode;
  // PvP keeps the original unprefixed character, including progress saved before modes existed.
  if (mode === 'regular') storageKey = profilePrefix;
  else if (mode === 'seasonal') storageKey = profilePrefix + '.seasonal.' + data.source.season.id;
  else storageKey = profilePrefix + '.' + mode;
  if (priorKey !== storageKey) {
    companionBridge.disconnect();
    companionApi.suspend();
    logSync.reset();
    storageFailed = unsavedProfiles.has(storageKey);
    state = unsavedProfiles.get(storageKey) || readProfile();
    routeEntry = Symbol('route entry');
  }
}
async function switchMode(target, remember = true) {
  if (!Object.hasOwn(MODES,target)) return;
  companionApi.suspend();
  if (data && target !== mode) { logSync.reset(); companionBridge.disconnect(); }
  const job = ++generation;
  pendingMode = target;
  failedMode = '';
  failedModePreference = remember;
  if (dialog.open) dialog.close();
  setNav(false);
  renderPage();
  try {
    const next = data?.source.mode === target ? data : await loadData(target);
    if (job !== generation) return;
    if (next.source.mode !== target) throw new Error('Unexpected game mode in snapshot');
    useData(next);
    rememberRouteMode();
    if (isDossier()) requestedQuestId = new URLSearchParams(location.hash.split('?')[1]).get('quest');
    if (questTab === 'map' && linkedMode() !== mode) {
      const params = new URLSearchParams(location.hash.split('?')[1] || '');
      params.set('mode',mode);
      if (remember) params.delete('raid');
      window.history.replaceState(window.history.state,'',questLink('map',params));
    }
    if (remember) {
      try { localStorage.setItem(preferenceKey,target); } catch { /* Keep this selection for the session. */ }
    }
  } catch {
    if (job !== generation) return;
    failedMode = target;
  }
  pendingMode = '';
  companionApi.activate();
  hostedCompanion.reset();
  void hostedCompanion.poll();
  renderPage();
  if (data) { promptForProfile(); void sync(); }
}
function routeFromUrl() {
  const name = location.hash.slice(1).split('?')[0];
  return Object.hasOwn(routes, name) ? name : 'dashboard';
}
function go(route) {
  if (route === 'maps') { navigateHash(questLink('map')); return; }
  if (route === 'quests' || route.startsWith('quests/')) { navigateHash('#' + route); return; }
  if (!Object.hasOwn(routes,route)) return;
  if (dialog.open) dialog.close();
  if (location.hash === '#' + route) renderPage();
  else location.hash = route;
}
function readProfile(fallback) {
  const initial = {
    name:'Operator', level:1, faction:'', edition:'', prestige:null, eodEntitlement:null, traderLevels:{}, traderStanding:{}, traderLoyaltyAtCalibration:{}, traderStandingAtQuestDelta:{}, activeQuests:[], failedQuests:[], confirmedGates:[],
    ownedKeys:[],receivedQuestKeys:[],keyLootRuns:[],unlockGoal:null,raidPlan:null,raidReport:null,...normalizeHideoutShopping({}),
    seasonalNoFlea:null, trackedQuests:[],
    [storyProfileMode]:mode, storyChoices:{}, completedQuests:[], questCompletedAt:{}, questInboxProfile:'', companionStreamId:'', companionReview:[], manualQuestTimes:{}, clearedQuestTimes:{}, questLogReceipts:{}, completedObjectives:{}, objectiveCounts:{}, skillLevels:{}, hideoutLevels:{}, cultistSlots:[],
    watchlist:[], watchTargets:{}, progressRecap:[]
  };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (!saved || typeof saved !== 'object') return fallback || initial;
    Object.assign(initial,normalizeHideoutShopping(saved));
    initial.storyChoices = normalizeStoryChoices(saved.storyChoices);
    initial.raidPlan = normalizeRaidPlan(saved.raidPlan);
    initial.raidReport = normalizeRaidReport(saved.raidReport);
    initial.unlockGoal = normalizeUnlockGoal(saved.unlockGoal);
    initial.keyLootRuns = normalizeKeyLootRuns(saved.keyLootRuns,mode,data.source?.season?.id);
    initial.companionStreamId = streamId(saved.companionStreamId);
    initial.companionReview = heldDeliveries(saved.companionReview);
    initial.questInboxProfile = eftProfile(saved.questInboxProfile);
    initial.clearedQuestTimes = manualQuestTimes(saved.clearedQuestTimes);
    initial.manualQuestTimes = manualQuestTimes(saved.manualQuestTimes);
    initial.questLogReceipts = normalizeQuestLogReceipts(saved.questLogReceipts);
    initial.objectiveCounts = normalizeObjectiveCounts(saved.objectiveCounts);
    for (const key of [...selections, ...questStates]) {
      if (Array.isArray(saved[key])) initial[key] = [...new Set(saved[key].filter(id => typeof id === 'string'))];
    }
    initial.watchTargets = normalizeWatchTargets(saved.watchTargets);
    initial.progressRecap = normalizeProgressRecap(saved.progressRecap);
    const assigned = new Set();
    for (const key of questStates) {
      initial[key] = initial[key].filter(id => !assigned.has(id));
      for (const id of initial[key]) assigned.add(id);
    }
    for (const id of initial.completedQuests) {
      const timestamp = saved.questCompletedAt?.[id];
      if (Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= Date.now()) initial.questCompletedAt[id] = timestamp;
    }
    if (Number.isInteger(saved.level) && saved.level >= 1 && saved.level <= 79) initial.level = saved.level;
    if (Number.isSafeInteger(saved.prestige) && saved.prestige >= 0) initial.prestige = saved.prestige;
    if (isEdition(saved.edition)) initial.edition = saved.edition;
    if (typeof saved.eodEntitlement === 'boolean') initial.eodEntitlement = saved.eodEntitlement;
    const seasonView = modifierView(mode,data.source?.season);
    if (seasonView === 'draft' && Array.isArray(saved.untarPlan)) initial.untarPlan = normalizeSeasonModifiers(saved.untarPlan);
    if (seasonView === 'character' && Array.isArray(saved.seasonModifiers)) initial.seasonModifiers = normalizeSeasonModifiers(saved.seasonModifiers);
    if (mode === 'seasonal' && typeof saved.seasonalNoFlea === 'boolean') initial.seasonalNoFlea = saved.seasonalNoFlea;
    if (['USEC', 'BEAR'].includes(saved.faction)) initial.faction = saved.faction;
    if (Array.isArray(saved.cultistSlots)) initial.cultistSlots = saved.cultistSlots.filter(id => typeof id === 'string').slice(0,5);
    for (const key of ['completedObjectives','skillLevels','traderLevels','traderStanding','traderLoyaltyAtCalibration','traderStandingAtQuestDelta','hideoutLevels']) {
      if (!saved[key] || typeof saved[key] !== 'object' || Array.isArray(saved[key])) continue;
      for (const [id,val] of Object.entries(saved[key])) {
        if (key === 'traderLevels' && Number.isInteger(val) && val >= 0 && val <= 4) initial[key][id] = val;
        if (key === 'traderStanding' && Number.isFinite(val)) initial[key][id] = val;
        if (key === 'traderStandingAtQuestDelta' && Number.isFinite(initial.traderStanding[id]) && Number.isFinite(val)) initial[key][id] = val;
        if (key === 'traderLoyaltyAtCalibration' && Number.isInteger(initial.traderLevels[id]) && Number.isInteger(val) && val >= 1 && val <= 4) initial[key][id] = val;
        if (key === 'hideoutLevels' && Number.isSafeInteger(val) && val >= 0) initial.hideoutLevels[id] = val;
        if (key === 'skillLevels' && Number.isInteger(val) && val >= 0 && val <= 51) initial.skillLevels[id] = val;
        if (key === 'completedObjectives' && Array.isArray(val)) initial.completedObjectives[id] = val.filter(x => typeof x === 'string');
      }
    }
    if (typeof saved.name === 'string' && saved.name.trim()) initial.name = saved.name.trim().slice(0,30);
  } catch { return fallback || initial; }
  Object.assign(initial,questKeyGrants(data.quests,initial));
  return initializeTraderCalibrations(data,initial);
}
function applyProfileChange(latest, previous, patch) {
  const merged = {...latest,...patch};
  const applySelection = (now, before, after) => [
    ...new Set([...now.filter(value => !before.includes(value) || after.includes(value)), ...after.filter(value => !before.includes(value))])
  ];
  for (const key of selections) {
    if (patch[key]) merged[key] = applySelection(latest[key],previous[key],patch[key]);
  }
  if (patch.hideoutPins) {
    const before = previous.hideoutPins, after = patch.hideoutPins;
    const kept = before.filter(id => after.includes(id));
    const reordered = after.filter(id => kept.includes(id)).some((id,i) => id !== kept[i]);
    const combined = applySelection(latest.hideoutPins,before,after);
    merged.hideoutPins = reordered ? [...after.filter(id => combined.includes(id)),...combined.filter(id => !after.includes(id))] : combined;
  }
  if (patch.materialStock) {
    merged.materialStock = {...latest.materialStock};
    for (const id of new Set([...Object.keys(previous.materialStock),...Object.keys(patch.materialStock)])) {
      const before = previous.materialStock[id], after = patch.materialStock[id];
      if (before?.total === after?.total && before?.fir === after?.fir) continue;
      if (after) merged.materialStock[id] = after;
      else delete merged.materialStock[id];
    }
  }
  // An older tab can dismiss its own debrief without clearing a newer update.
  for (const key of ['raidPlan','raidReport']) {
    if (patch[key] === null && previous[key]?.at !== latest[key]?.at) merged[key] = latest[key];
  }
  // A quest's status is a single choice. Apply transitions together when another tab has edited it.
  const transitions = new Set();
  for (const key of questStates) {
    if (!patch[key]) continue;
    for (const id of previous[key]) if (!patch[key].includes(id)) transitions.add(id);
    for (const id of patch[key]) if (!previous[key].includes(id)) transitions.add(id);
  }
  for (const key of questStates) {
    merged[key] = latest[key].filter(id => !transitions.has(id));
    for (const id of transitions) if ((patch[key] || previous[key]).includes(id)) merged[key].push(id);
  }
  merged.questCompletedAt = {...latest.questCompletedAt};
  if (patch.questCompletedAt) {
    for (const id of new Set([...Object.keys(previous.questCompletedAt), ...Object.keys(patch.questCompletedAt)])) {
      const timestamp = patch.questCompletedAt[id];
      if (previous.questCompletedAt[id] === timestamp) continue;
      if (Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= Date.now() && merged.completedQuests.includes(id)) {
        merged.questCompletedAt[id] = timestamp;
      } else delete merged.questCompletedAt[id];
    }
  }
  for (const id of transitions) {
    if (merged.completedQuests.includes(id)) continue;
    delete merged.questCompletedAt[id];
    merged.confirmedGates = merged.confirmedGates.filter(key => !key.startsWith('delay:' + id + ':'));
  }
  for (const key of ['skillLevels','completedObjectives','traderLevels','traderStanding','traderLoyaltyAtCalibration','traderStandingAtQuestDelta','hideoutLevels','questLogReceipts']) {
    if (!patch[key]) continue;
    merged[key] = {...latest[key]};
    for (const id of Object.keys(previous[key])) {
      if (!Object.hasOwn(patch[key],id)) delete merged[key][id];
    }
    for (const [id,value] of Object.entries(patch[key])) {
      if (value === previous[key][id]) continue;
      merged[key][id] = key === 'completedObjectives' ? applySelection(latest[key][id] || [],previous[key][id] || [],value) : value;
    }
  }
  merged.objectiveCounts = mergeObjectiveCounts(latest,previous,patch);
  return mergeStoryProgress(latest,previous,patch,merged);
}
function update(patch, traderMeasurements) {
  const previous = state;
  if ((hostedProfile.status().authenticated || previous.companionStreamId || typeof patch === 'function'
    || Object.hasOwn(patch,'hideoutLevels') || editsStoryBranch(previous,patch)) && window.navigator.locks) {
    const key = storageKey;
    return window.navigator.locks.request(key + '.journal-write',() => {
      if (key === storageKey && !pendingMode) saveChange(previous,patch,traderMeasurements);
    });
  }
  saveChange(previous,patch,traderMeasurements);
}
function saveChange(previous,patch,traderMeasurements) {
  if (isSeasonReadOnly()) {
    renderPage();
    if (overlay === 'item' && dialog.open) fillItem();
    return;
  }
  const latest = storageFailed ? state : readProfile(state);
  if (typeof patch === 'function') {
    previous = latest;
    patch = patch(latest);
    if (!patch || !Object.keys(patch).length) {
      // A stale click can now be ineligible or already satisfied. Show the
      // authoritative character immediately, without writing the rejected edit.
      state = latest;
      queueCompanion();
      renderPage();
      if (dialog.open && overlay === 'item') fillItem();
      return;
    }
  }
  state = applyProfileChange(latest,previous,protectManualQuestLogEdits(previous,patch));
  recordManualQuestTimes(latest,state,patch);
  if (traderMeasurements) state = calibrateTraderMeasurements(data,state,traderMeasurements);
  state.progressRecap = recordProgressRecap(data,latest,state,patch);
  if (['activeQuests','failedQuests','completedQuests','completedObjectives','traderLevels','traderStanding','level','confirmedGates'].some(key => Object.hasOwn(patch,key))) {
    state.raidReport = updateRaidReport(data,latest,state,'journal');
  }
  saveProfile(Object.keys(patch).length === 1 && Object.hasOwn(patch,'skillLevels'));
}
function saveProfile(onlySkillLevels = false) {
  const previouslyFailed = storageFailed;
  try {
    localStorage.setItem(storageKey,JSON.stringify(state));
    hostedProfile.queue();
    unsavedProfiles.delete(storageKey);
    storageFailed = false;
  } catch {
    unsavedProfiles.set(storageKey,state);
    storageFailed = true;
  }
  queueCompanion();
  if (!onlySkillLevels || currentRoute !== 'skills' || previouslyFailed !== storageFailed || !refreshSkillEditor(context(),content)) preserveInteraction(content,renderPage,false);
  if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem,false);
}
async function recordShoppingBuild(pin) {
  const key = storageKey;
  function build() {
    if (!data || pendingMode || storageKey !== key || isSeasonReadOnly()) return false;
    const latest = storageFailed ? state : readProfile(state);
    const traders = traderProgress(data,latest);
    const patch = shoppingBuildPatch({data,state:latest,mode,readOnly:false,traderProgress:traders},pin);
    if (!patch) { state = latest; renderPage(); return false; }
    state = applyProfileChange(latest,latest,patch);
    state.progressRecap = recordProgressRecap(data,latest,state,patch);
    saveProfile();
    return true;
  }
  return window.navigator.locks ? window.navigator.locks.request(key + '.journal-write',build) : build();
}
async function commitQuestLog(key, makePlan, durableOnly = false) {
  function write() {
    if (!data || pendingMode || storageKey !== key || isSeasonReadOnly() || (durableOnly && storageFailed)) return null;
    const latest = durableOnly ? readProfile() : storageFailed ? state : readProfile(state);
    const plan = makePlan(latest);
    if (!plan || !Object.keys(plan.patch).length) return plan;
    const next = applyProfileChange(latest,latest,plan.patch);
    next.progressRecap = recordProgressRecap(data,latest,next,plan.patch);
    if (plan.rows?.some(row => row.action === 'apply')) next.raidReport = updateRaidReport(data,latest,next,'log');
    // Keep progress and replay receipts together. Failed storage leaves the journal untouched.
    localStorage.setItem(key,JSON.stringify(next));
    hostedProfile.queue();
    state = next;
    storageFailed = false;
    unsavedProfiles.delete(key);
    queueCompanion();
    preserveInteraction(content,renderPage);
    if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
    return plan;
  }
  const locks = window.navigator.locks;
  return locks ? locks.request(key + '.journal-write',write) : write();
}
function fillLogSync() {
  const ctx = { sync:logSync.snapshot(), actions:logSync.actions, mode,seasonId:data.source.season?.id, modeLabel:data.source.season?.name || MODES[mode], readOnly:isSeasonReadOnly(),
    canPickFolder:typeof window.showDirectoryPicker === 'function', esc, icon };
  dialog.innerHTML = renderLogSync(ctx);
  bindLogSync(ctx,dialog);
}
function renderShell() {
  shell.innerHTML = `<header class="masthead">
    <div class="masthead-inner"><a class="brand" href="#dashboard" aria-label="Mayotarkov raid journal">
      <img src="/assets/brand.svg" alt="" width="34" height="38"><span>Mayo<em>tarkov</em></span></a>
      <label class="mode-control"><span>Mode</span><select data-mode-select aria-label="Game mode">${Object.entries(MODES).map(([id,label]) => `<option value="${id}">${label}</option>`).join('')}</select>${icon('chevron-down',13)}</label>
      <div class="raid-clock" title="Current in-game raid times"><span>Raid time</span><div class="clock-times" aria-label="Tarkov raid times"></div></div>
      <div class="head-tools"><div class="search-control"><button class="global-search" data-overlay="search" aria-label="Search Mayotarkov" aria-keyshortcuts="Control+k Meta+k">${icon('search',17)}<span>Search</span></button><kbd aria-hidden="true">Ctrl K</kbd></div>
      <button class="profile-btn" data-overlay="profile" aria-label="Open character profile">${icon('user-round',16)}<span class="profile-name"></span>${icon('chevron-down',13)}</button><button class="btn" data-host-conflict data-overlay="vault" hidden>Resolve journal copies</button>
      <button class="nav-toggle icon-btn" data-nav-toggle aria-controls="tool-nav" aria-expanded="false" aria-label="Toggle tools menu">${icon('menu',22)}<span class="nav-toggle-label">Tools</span></button></div>
    </div>
    <nav id="tool-nav" aria-label="Companion tools"><div class="nav-inner">${navigation.map(([id,label]) => `<a data-nav="${id}" href="#${id}">${label}</a>`).join('')}</div></nav>
  </header>
  <main id="content" class="page" tabindex="-1"></main>
  <footer class="site-footer"><span>Mayotarkov${releaseVersion && releaseVersion !== 'development' ? ` <small class="release-version">v${esc(releaseVersion)}</small>` : ''}</span><button data-overlay="source">Sources &amp; data</button></footer>`;
  shell.setAttribute('aria-busy','false');
  content = document.querySelector('#content');
  drawClock();
  setNav(false);
}
function drawClock() {
  const now = Date.now();
  const times = clockTimes(now).map(c => `<span>${icon(c.icon,15)}${c.time}</span>`).join('');
  for (const node of document.querySelectorAll('.clock-times')) node.innerHTML = times;
  refreshSweepClocks(document,now);
  refreshTraderRestockClocks(document,now);
}
function renderPage() {
  if (!content) return;
  window.clearTimeout(availabilityTimer);
  scheduledCheck = Infinity;
  const displayedMode = pendingMode || (data ? mode : failedMode);
  const selector = shell.querySelector('[data-mode-select]');
  selector.value = displayedMode || 'regular';
  const showModifiers = !pendingMode && Boolean(modifierView(mode,data?.source.season));
  const modifiersNav = shell.querySelector('[data-nav="modifiers"]');
  if (showModifiers && !modifiersNav) {
    shell.querySelector('.nav-inner').insertAdjacentHTML('beforeend','<a data-nav="modifiers" href="#modifiers">Season modifiers</a>');
  } else if (!showModifiers) modifiersNav?.remove();
  if (data && !pendingMode && !showModifiers && currentRoute === 'modifiers') {
    window.history.replaceState(window.history.state,'','#dashboard');
    readRoute();
  }
  document.title = (currentRoute === 'quests' ? questTabs[questTab] + ' · Quests' : routes[currentRoute]) + ' · ' + MODES[selector.value] + ' · Mayotarkov';
  const unavailable = Boolean(pendingMode || !data);
  for (const button of shell.querySelectorAll('[data-overlay]')) button.disabled = unavailable;
  shell.querySelector('[data-overlay="source"]').textContent = MODES[selector.value] + ' data sources';
  content.setAttribute('aria-busy',String(Boolean(pendingMode)));
  content.classList.toggle('is-journal',currentRoute === 'dashboard');
  document.querySelector('.profile-name').textContent = unavailable ? 'Operator' : state.name;
  shell.querySelector('.profile-btn').setAttribute('aria-label','Open character profile · ' + (unavailable ? 'Operator' : state.name));
  for (const a of shell.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === currentRoute) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  if (pendingMode) {
    content.innerHTML = `<p class="mode-notice" role="status">Loading ${MODES[pendingMode]}…</p>`;
    return;
  }
  const notice = failedMode ? `<div class="mode-notice" role="alert">Couldn’t load ${MODES[failedMode]} data.${data ? ' Showing ' + MODES[mode] + '.' : ''} <button class="btn" data-retry-mode>Retry</button></div>` : '';
  if (!data) { content.innerHTML = notice; return; }
  const ctx = context();
  if (squadVisible()) tickSquad(ctx);
  if (currentRoute === 'quests' || currentRoute === 'needed-items') {
    for (const event of data.events || []) scheduleCheck(nextEventBoundary(event));
  }
  displayedReadOnly = ctx.readOnly;
  const views = {
    squad: [renderSquad,bindSquad], modifiers: [renderSeasonModifiers,bindSeasonModifiers], hideout: [renderHideout,bindHideout], 'needed-items': [renderNeededItems,bindNeededItems],
    dashboard: [renderOverview,bindDebrief], companion:[renderCompanion,bindCompanion], skills: [renderProgress,bindProgress],
    ammo: [renderGameAmmo,bindGameAmmo], market: [renderEconomy,bindEconomy], stonks: [renderStonks,bindStonks], items: [renderEconomy,bindEconomy], crafts: [renderEconomy,bindEconomy], cultist: [renderEconomy,bindEconomy],
  };
  const questViews = {
    overview: [renderTaskOverview,bindTaskOverview], storyline: [renderProgress,bindProgress], side: [renderProgress,bindProgress],
    events: [renderEvents,bindEvents], unlock:[renderUnlockPlan,bindUnlockPlan], map: [renderMaps,bindMaps], keyring: [renderKeyring,bindKeyring], sweep: [renderSweep,bindSweep],
  };
  const notices = notice + (ctx.readOnly ? seasonNotice() : '') + (storageFailed ? '<p class="storage-notice" role="status">Browser storage is unavailable. Changes last for this session.</p>' : '');
  if (requestedQuestId && isDossier()) {
    const quest = data.quests.find(q => q.id === requestedQuestId);
    if (!quest && Object.hasOwn(data.retiredQuestHistory || {},requestedQuestId)) {
      content.innerHTML = notices + questHeader(ctx) + renderRetiredQuest(ctx);
      return;
    }
    if (quest?.kind === 'event') { visitQuest(quest.id); return; }
    if (quest && (quest.kind === 'story') === (questTab === 'storyline')) focusQuest(quest.id);
    else setSelectedQuest('');
    requestedQuestId = '';
  }
  const inQuests = currentRoute === 'quests';
  const [render,bind] = inQuests ? questViews[questTab] : views[currentRoute];
  content.innerHTML = notices + (inQuests ? questHeader(ctx) : '') + render(ctx);
  bind?.(ctx,content);
  questIndexEntry = false;
  questIndexFocus = '';
  if (isDossier() || questTab === 'unlock' || questTab === 'keyring') prepareQuestIndex();
}
function setNav(open) {
  const sidebar = document.querySelector('#tool-nav');
  const toggle = document.querySelector('.nav-toggle');
  const wasOpen = shell.classList.contains('nav-open');
  shell.classList.toggle('nav-open',open);
  toggle?.setAttribute('aria-expanded',String(open));
  if (sidebar) sidebar.inert = !open && matchMedia('(max-width:740px)').matches;
  if (open) sidebar?.querySelector('[aria-current]')?.focus();
  else if (wasOpen && toggle?.offsetWidth) toggle.focus();
}
function visitQuest(id) {
  const quest = data.quests.find(q => q.id === id);
  if (quest?.kind === 'event') navigateHash(questLink('events',{event:quest.eventId,quest:id}));
  else if (quest) navigateHash(questLink(quest.kind === 'story' ? 'storyline' : 'side', {quest:id}));
}
function openItem(id) { selectedItem = id; showOverlay('item'); }

const closeButton = () => `<button class="dialog-close icon-btn" data-dismiss aria-label="Close dialog">${icon('x',20)}</button>`;
function fillItem() {
  dialog.innerHTML = closeButton() + renderItem(context(),selectedItem);
  bindEconomy(context(),dialog);
}
function resultList(query) {
  const q = query.trim().toLowerCase();
  const toolPages = Object.entries(routes).filter(([id]) => id !== 'maps' && (id !== 'modifiers' || modifierView(mode,data.source.season))).map(([id,name]) => ({id,name,kind:'Tool',glyph:id}));
  const questPages = Object.entries(questTabs).map(([tab,name]) => ({id:questLink(tab).slice(1),name,kind:'Tool',glyph:tab === 'map' ? 'map' : 'quests'}));
  const workflows = [
    {kind:'Action',id:'vault',name:'Journal backups',glyph:'book-open',aliases:['restore','backup','recover a journal']},
    {kind:'Action',id:'log-sync',name:'Game log sync',glyph:'file-text',aliases:['logs','import logs']},
    {kind:'View',id:'#stonks?view=restock',name:'Trader restock watch',glyph:'clock',aliases:['trader restock','restock timers']},
    {kind:'View',id:'#hideout?view=shopping',name:'Hideout shopping list',glyph:'factory',aliases:['hideout shopping','shopping list']},
  ];
  const aliases = {ammo:['ammo'],companion:['scanner','stash scanner','screenshot','hotkey','raid price lookup']};
  const button = (r,label) => `<button class="search-result" data-result="${esc(r.id)}" data-kind="${r.kind}">${icon(r.glyph,18)}<span>${esc(r.name)}</span>${label ? '<small>' + esc(label) + '</small>' : ''}</button>`;
  if (!q) {
    const groups = [['Tools',toolPages],['Journal actions',workflows],['Quest views',questPages.filter(row => row.id !== 'quests')]];
    return groups.map(([name,rows]) => `<section class="search-group"><h3>${name}</h3><div>${rows.map(row => button(row)).join('')}</div></section>`).join('');
  }
  const atlas = cachedAtlas(mode,data.source.season?.id);
  const mapNames = atlas ? atlas.maps.map(map => map.name) : [...new Set(data.quests.flatMap(quest => quest.maps || []))];
  const maps = mapNames.map(map => ({kind:'View',id:questLink('map',{map,mode}),name:map,glyph:'map',label:'Quest map'}));
  const terms = row => [row.name.toLowerCase(),...(row.aliases || aliases[row.id] || [])];
  const result = [...workflows,...toolPages,...questPages,...maps].filter(row => terms(row).some(term => term.includes(q)));
  for (const [source,kind,glyph] of [[data.quests,'Quest','quests'],[data.skills,'Skill','skills'],[data.hideoutStations || [],'Station','hideout'],[data.items,'Item','items']]) {
    for (const row of source) {
      if (row.name.toLowerCase().includes(q) || row.shortName?.toLowerCase().includes(q)) {
        const label = kind === 'Quest' ? (row.kind === 'story' ? 'Story chapter' : row.kind === 'event' ? 'Event task' : 'Side task') : kind;
        result.push({id:row.id,name:row.name,shortName:row.shortName,kind,glyph,label});
      }
    }
  }
  const rank = r => terms(r).includes(q) ? (['Tool','Action','View'].includes(r.kind) ? -1 : 0)
    : r.shortName?.toLowerCase() === q ? 0 : terms(r).some(term => term.startsWith(q)) ? 1 : 2;
  const list = result.sort((a,b) => rank(a)-rank(b)).slice(0,18);
  return list.map(r => button(r,r.label || r.kind)).join('') || '<p class="no-results">No results found.</p>';
}
function deferSetup() {
  deferredProfiles.add(storageKey);
  try { sessionStorage.setItem(storageKey + '.setup-deferred','1'); } catch { /* The in-memory deferral still applies. */ }
}
function promptForProfile() {
  if (!data || pendingMode || isSeasonReadOnly() || dialog.open || (state.faction && state.edition) || deferredProfiles.has(storageKey)) return;
  try { if (sessionStorage.getItem(storageKey + '.setup-deferred')) return; } catch { /* Storage is optional. */ }
  showOverlay('setup');
}
function usesDefaultStanding(input) {
  return input.value === '' || (input.dataset.baseline !== '' && input.valueAsNumber === Number(input.dataset.baseline));
}
function showOverlay(kind, traderId, traderMetric) {
  const replacing = dialog.open;
  if (kind === 'vault' && replacing && overlay === 'setup') recoveryCharacter = storageKey;
  overlay = kind;
  let traderFocus;
  dialog.className = 'modal modal-'+kind;
  const titles = {setup:'Set up your character',search:'Search Mayotarkov',profile:'Character profile',vault:'Journal backups',item:'Item details',source:'Sources & data','log-sync':'Game log sync'};
  dialog.setAttribute('aria-label',titles[kind]);
  if (kind === 'setup') {
    const characterKey = storageKey;
    const original = state;
    dialog.innerHTML = `<div class="dialog-pad setup-sheet"><div class="setup-mode">${icon('user-round',16)} ${esc(data.source.season?.name || MODES[mode])}</div>
      <h2>Set up your character</h2>
      <form id="profile-setup">${characterFields({required:true})}
        <div class="setup-actions"><button class="btn primary" type="submit">Save character</button><button class="btn" type="button" data-defer-setup>Set up later</button><button class="btn" type="button" data-open-vault>Recover a journal</button></div>
      </form></div>`;
    const form = dialog.querySelector('form');
    bindCharacterFields(form,original);
    traderFocus = form.elements[original.faction ? 'edition' : 'faction'];
    form.querySelector('[data-defer-setup]').addEventListener('click',() => { deferSetup(); dialog.close(); });
    form.addEventListener('submit',event => {
      event.preventDefault();
      if (characterKey !== storageKey || isSeasonReadOnly() || !form.reportValidity()) return;
      const fields = readCharacterFields(form);
      if (!['USEC','BEAR'].includes(fields.faction) || !isEdition(fields.edition)) return;
      const changes = Object.fromEntries(Object.entries(fields).filter(([key,value]) => value !== original[key]));
      update(changes);
      dialog.close();
      promptForProfile();
    });
  }
  if (kind === 'vault') {
    dialog.innerHTML=`${closeButton()}<section class="dialog-pad profile-vault" data-vault></section>`;
    bindVault(dialog.querySelector('[data-vault]'),{host:hostedProfile,exportLocal:()=>readBackup(localStorage,unsavedProfiles),
      afterRestore:reloadHostedJournal,canRestore:()=>!unsavedProfiles.size,
      restoreLock:(scopes,fn)=>journalLocks(scopes.map(storedCharacterKey),fn)});
    traderFocus = dialog.querySelector('[data-vault] h2');
  }
  if (kind === 'item') fillItem();
  if (kind === 'log-sync') fillLogSync();
  if (kind === 'search') {
    dialog.innerHTML = `${closeButton()}<div class="search-input-wrap">${icon('search',21)}<input type="search" aria-label="Search Mayotarkov" placeholder="Search Mayotarkov…" autofocus></div><div class="search-results">${resultList('')}</div>`;
    dialog.querySelector('input').addEventListener('input',event => { dialog.querySelector('.search-results').innerHTML = resultList(event.target.value); });
  }
  if (kind === 'profile') {
    const original = state;
    const locked = isSeasonReadOnly() ? 'disabled' : '';
    const now = Date.now();
    const kordSale = data.source.season?.id === KORD_SEASON_ID
      && now >= KORD_FINALE_START && now < KORD_FINALE_END;
    const traders = traderProgress(data,original);
    const totals = questStandingTotals(data,original);
    const records = new Map([...traders.values()].map(trader => [trader.id,
      {id:trader.id, name:trader.name, metrics:new Set(['level'])}]));
    for (const quest of data.quests) {
      for (const reward of quest.traderStandingRewards || []) {
        const id = reward.traderId;
        if (!records.has(id)) records.set(id, {id, name:data.traderLoyalty?.[id]?.name || id, metrics:new Set()});
        records.get(id).metrics.add('reputation');
      }
      for (const gate of quest.gates?.traders || []) {
        if (!gate.traderId || !['level','reputation'].includes(gate.type)) continue;
        if (!records.has(gate.traderId)) records.set(gate.traderId, { id: gate.traderId, name: gate.trader || 'Trader', metrics: new Set() });
        records.get(gate.traderId).metrics.add(gate.type);
      }
    }
    const traderRows = [...records.values()].sort((a,b) => a.name.localeCompare(b.name)).map(record => {
      const id = esc(record.id);
      const name = esc(record.name);
      const progress = traders.get(record.id);
      const standing = progress?.standing ?? traderStanding(original,record.id,mode,totals.get(record.id) || 0,data);
      const automatic = progress?.automaticLevel ?? 0;
      const evidence = progress?.evidenceLabel || '';
      const next = progress?.nextTier;
      const requirements = next ? [
        Number.isFinite(next.requiredPlayerLevel) ? `PMC ${original.level} / ${next.requiredPlayerLevel}` : 'PMC level unlisted',
        Number.isFinite(next.requiredReputation) ? `standing ${standing.value?.toFixed(2) ?? 'unknown'} / ${next.requiredReputation.toFixed(2)}` : 'standing unlisted',
      ].join(' · ') : '';
      const change = standing.manual === null ? standing.questDelta : standing.sinceCalibration;
      const basis = change ? signedStanding(change) + (standing.manual === null ? ' from quests' : ' since your reading') : '';
      const publishedLevels = Object.keys(data.traderLevelFloors?.[record.id] || {}).map(Number).filter(n => n > 0);
      const levels = new Set(publishedLevels.length ? publishedLevels : [1,2,3,4]);
      if (original.traderLevels[record.id] > 0) levels.add(original.traderLevels[record.id]);
      return `<div class="profile-trader-row" role="group" aria-label="${name}" tabindex="-1">
        <div class="profile-trader-name"><strong>${name}${progress ? ` · LL${progress.level}` : ''}</strong>${evidence ? `<small id="trader-evidence-${id}">${esc(evidence)}</small>` : ''}${basis ? `<small>${esc(basis)}</small>` : ''}${next ? `<small>Next LL${next.level} · ${esc(requirements)} · <a href="${esc(questLink('unlock',{trader:record.id,level:next.level}))}">Plan unlock</a></small>` : ''}</div><div class="profile-trader-inputs">
        ${record.metrics.has('level') ? `<label>Loyalty level<select data-trader-level="${id}" aria-label="${name} loyalty level"${evidence ? ` aria-describedby="trader-evidence-${id}"` : ''} ${locked}>
          <option value="">LL${automatic} · Auto</option><option value="0">${progress?.accessAtZero ? 'LL0' : 'LL0 · Locked'}</option>${[...levels].sort((a,b) => a-b).map(n => `<option value="${n}">LL${n}</option>`).join('')}</select></label>` : ''}
        ${record.metrics.has('reputation') || standing.manual != null || hasEditionStanding(record.id) ? `<label>Standing<input data-trader-standing="${id}" aria-label="${name} standing" type="number" step="any"
          placeholder="Unknown" value="${esc(standing.value ?? '')}" data-baseline="${esc(standing.automatic ?? '')}" data-original="${esc(standing.value ?? '')}" ${locked}></label>` : ''}</div></div>`;
    }).join('');
    dialog.innerHTML = `${closeButton()}<div class="dialog-pad"><h2>${MODES[mode]} character</h2>
      <div class="rb-actions"><button type="button" class="btn" data-open-vault>Journal backups</button></div>
      <form id="profile-form">
        <label>Operator name<input name="name" ${locked} value="${esc(state.name)}" required maxlength="30" autocomplete="off"></label>
        <label>Character level<input type="number" name="level" min="1" max="79" step="1" required ${locked} value="${state.level}"></label>
        ${characterFields({locked:Boolean(locked)})}
        <details class="profile-traders"><summary>Prestige</summary>
          <label>Prestige rank<input name="prestige" type="number" min="0" step="1" placeholder="Unknown" value="${esc(original.prestige ?? '')}" ${locked}></label></details>
        ${traderRows ? `<details class="profile-traders"><summary>Trader records</summary><p class="profile-trader-help">Auto uses trader access, PMC level and standing. A recorded level can advance when you reach a new tier. Enter your in-game standing to include Scav karma and other gains. Later quest rewards adjust that reading. Clear it to use your edition and journal.</p>
          ${kordSale ? '<p class="profile-trader-help">The Kord Breach finale temporarily opens LL4 shops through December 7 at 12:00 UTC. Your journal tracks permanent quest unlocks. <a href="' + KORD_FINALE_URL + '" target="_blank" rel="noopener noreferrer">Event details</a></p>' : ''}${traderRows}</details>` : ''}
        <button class="btn primary" type="submit" ${locked}>Save profile</button>
      </form></div>`;
    const traderFields = dialog.querySelectorAll('[data-trader-level], [data-trader-standing]');
    const profileForm = dialog.querySelector('#profile-form');
    bindCharacterFields(profileForm,original,() => {
      const identity = {...original, ...readCharacterFields(profileForm)};
      for (const input of profileForm.querySelectorAll('[data-trader-standing]')) {
        const id = input.dataset.traderStanding;
        const automatic = original.traderStanding[id] == null && usesDefaultStanding(input);
        const baseline = traderStanding(identity,id,mode,totals.get(id) || 0,data).automatic;
        input.dataset.baseline = String(baseline ?? '');
        if (automatic) input.value = input.dataset.baseline;
      }
    });
    if (['prestige','eodEntitlement','edition','faction'].includes(traderId)) {
      let field = profileForm.elements[traderId];
      if (field.closest('label').hidden) field = profileForm.elements.edition;
      const details = field.closest('details');
      if (details) details.open = true;
      traderFocus = field.disabled ? details?.querySelector('summary') : field;
    }
    for (const input of dialog.querySelectorAll('[data-trader-level]')) {
      input.value = String(original.traderLevels?.[input.dataset.traderLevel] ?? '');
    }
    if (traderId && ['level','reputation'].includes(traderMetric)) {
      const key = traderMetric === 'level' ? 'traderLevel' : 'traderStanding';
      const field = [...traderFields].find(input => input.dataset[key] === traderId);
      if (field) {
        field.closest('details').open = true;
        traderFocus = field.disabled ? field.closest('.profile-trader-row') : field;
      }
    }
    dialog.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity() || isSeasonReadOnly()) return;
      const fields = form.elements;
      const edits = {name: fields.name.value.trim() || 'Operator', level: Number(fields.level.value), ...readCharacterFields(form),
        prestige: fields.prestige.value === '' ? null : Number(fields.prestige.value)};
      if (edits.prestige !== null && !Number.isSafeInteger(edits.prestige)) return;
      const patch = Object.fromEntries(Object.entries(edits).filter(([key,value]) => value !== original[key]));
      const traderMeasurements = {standingIds:[],rankIds:[]};
      for (const input of traderFields) {
        const key = input.hasAttribute('data-trader-level') ? 'traderLevels' : 'traderStanding';
        const id = input.dataset.traderLevel ?? input.dataset.traderStanding;
        const value = input.value === '' ? undefined : Number(input.value);
        if (key === 'traderStanding') {
          // The field displays the current standing, which can have moved since
          // its last measurement. Saving another field must not recalibrate it.
          if (original[key]?.[id] == null ? usesDefaultStanding(input) : value === Number(input.dataset.original)) continue;
          traderMeasurements.standingIds.push(id);
        } else {
          if (value === original[key]?.[id]) continue;
          traderMeasurements.rankIds.push(id);
        }
        patch[key] ??= {...state[key]};
        if (value === undefined) delete patch[key][id];
        else patch[key][id] = value;
      }
      if (Object.keys(patch).length) update(patch,traderMeasurements);
      dialog.close();
    });
  }
  if (kind === 'source') fillSource();
  if (!replacing) dialog.showModal();
  (traderFocus || (replacing ? dialog.querySelector('[data-dismiss]') : null))?.focus();
  if (kind === 'search') dialog.querySelector('input').focus();
}
function fillSource() {
  const source = data.source;
  const story = data.storySource;
  const when = new Date(source.fetchedAt || source.updatedAt);
  const time = Number.isFinite(when.getTime()) ? when.toLocaleString() : 'Unavailable';
  const questsUpdated = Date.parse(source.questUpdatedAt);
  const labels = {snapshot:'Bundled snapshot',cached:'Browser cache',offline:'Offline snapshot or cache',live:'Live feed'};
  const sourceLink = (href,label) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  const feedRoot = 'https://json.tarkov.dev/' + providerMode(mode) + '/';
  const feeds = [['items','Items & market prices'],['tasks','Trader quests & rewards'],['traders','Traders'],
    ['barters','Barters'],['crafts','Crafts'],['hideout','Hideout'],['maps','Maps']];
  if (mode === 'seasonal') feeds.push(['season','Season rules']);
  const refreshing = syncGeneration === generation;
  dialog.innerHTML = `${closeButton()}<div class="dialog-pad"><h2>Sources &amp; data</h2>
    <dl class="source-details">${buildId ? `<div><dt>Release build</dt><dd>v${esc(releaseVersion)} · <code>${esc(buildId)}</code></dd></div>` : ''}<div><dt>Game mode</dt><dd>${MODES[mode]}</dd></div>
      ${source.season ? `<div><dt>Season</dt><dd>${esc(source.season.name)}</dd></div>` : ''}
      <div><dt>Data in use</dt><dd>${esc(labels[source.status] || source.status)}</dd></div>
      <div><dt>Last retrieval</dt><dd>${esc(time)}</dd></div>
      ${Number.isFinite(questsUpdated) ? `<div><dt>Quest feed updated</dt><dd>${esc(new Date(questsUpdated).toLocaleString())}</dd></div>` : ''}</dl>
    <button class="btn" id="sync-data" ${refreshing ? 'disabled' : ''}>${icon('refresh-cw',15)}${refreshing ? 'Refreshing…' : 'Refresh data'}</button>
    <details class="source-fold"><summary id="source-feeds">Data sources</summary><ul>
      <li>${sourceLink('https://json.tarkov.dev/endpoints','tarkov.dev')} feeds for ${esc(MODES[mode])} · ${feeds.map(([path,label]) => sourceLink(feedRoot + path,label)).join(' · ')}. Flea prices are sampled asking prices.</li>
      ${story ? `<li>Story chapters use the ${sourceLink(story.modeUrls[mode],'TarkovTracker catalogue v' + story.version)} and ${sourceLink(story.mapSource,'community map placements')}.</li>
      <li>Trader groups, story unlocks and Lightkeeper prerequisites use the ${sourceLink('https://tarkovtracker.org/api/tarkov/tasks-core?gameMode=' + providerMode(mode),'TarkovTracker task catalogue')}.</li>` : ''}
    </ul></details>
    <details class="source-fold"><summary id="source-credits">Artwork &amp; credits</summary><ul>
      <li>${sourceLink('https://escapefromtarkov.fandom.com/wiki/File:Ground_Zero_Showcase_20.png','Ground Zero Showcase 20')} and the Hideout screenshot (via ${sourceLink('https://www.dsogaming.com/news/escape-from-tarkov-open-beta-will-feature-the-hideout-new-screenshots-released/','DSOGaming')}) by Battlestate Games.</li>
      <li>Cultist altar screenshot by ${sourceLink('https://pbs.twimg.com/media/G9J2zdHa4AAzcRt?format=jpg&name=orig','@k4ren_log')}. ${sourceLink('/data/maps/CREDITS.txt','Map artwork credits')}</li>
    </ul><p class="credit">Unofficial companion. Escape from Tarkov and game assets belong to Battlestate Games.</p></details></div>`;
  dialog.querySelector('#sync-data').addEventListener('click',() => sync(true));
}
// A price refresh keeps expanded recipes, the active control and its in-progress input.
function preserveInteraction(container, render, keepDraft = true) {
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const selectorFor = el => {
    if (!el) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const attrs = [...el.attributes].filter(a => a.name.startsWith('data-') || a.name === 'aria-label');
    return attrs.length ? el.tagName + attrs.map(a => '[' + a.name + '="' + CSS.escape(a.value) + '"]').join('') : null;
  };
  const selector = active?.closest('[data-st-results]') ? null : selectorFor(active);
  const draft = keepDraft && active?.tagName === 'INPUT' ? active.value : null;
  const caret = draft !== null ? [active.selectionStart,active.selectionEnd] : null;
  const openDetails = [...container.querySelectorAll('details[open]')].map(el => el.querySelector('summary')?.textContent);
  preserveStonksResults(container,render);
  for (const el of container.querySelectorAll('details')) {
    if (openDetails.includes(el.querySelector('summary')?.textContent)) el.open = true;
  }
  const replacement = selector && container.querySelector(selector);
  if (!replacement) return;
  if (draft !== null && replacement.tagName === 'INPUT') {
    replacement.value = draft;
    if (caret[0] !== null) replacement.setSelectionRange(...caret);
  }
  replacement.focus({preventScroll:true});
}
async function sync(force = false) {
  if (!data || pendingMode || syncGeneration === generation) return;
  const job = generation;
  syncGeneration = job;
  if (dialog.open && overlay === 'source') preserveInteraction(dialog,fillSource);
  try {
    const next = await refreshData(data,{force});
    if (job !== generation || next?.source.mode !== mode) return;
    const previousKey = storageKey;
    const marketStatusChanged = currentRoute === 'stonks' && data.source.status !== next.source.status;
    const changed = next.items !== data.items || next.hideoutStations !== data.hideoutStations || marketStatusChanged || force || displayedReadOnly !== isSeasonReadOnly();
    useData(next);
    queueCompanion();
    if (changed) {
      preserveInteraction(content,renderPage);
      if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
      if (dialog.open && previousKey !== storageKey) dialog.close();
      if (dialog.open && overlay === 'setup' && isSeasonReadOnly()) dialog.close();
      promptForProfile();
    }
  } catch {
    if (job === generation && data.source.status !== 'offline') {
      data = {...data,source:{...data.source,status:'offline'}};
      if (currentRoute === 'stonks') preserveInteraction(content,renderPage);
    }
  } finally {
    if (job === generation) {
      syncGeneration = null;
      if (dialog.open && overlay === 'source') preserveInteraction(dialog,fillSource);
    }
  }
}
shell.addEventListener('change', e => {
  if (e.target.matches('[data-mode-select]')) void switchMode(e.target.value);
  if (e.target.matches('[data-quest-view]') && Object.hasOwn(questTabs,e.target.value)) navigateHash(questLink(e.target.value));
});
shell.addEventListener('click', e => {
  const el = e.target.closest('button,a');
  if (!el) return;
  if (el.hasAttribute('data-refresh-mode')) void sync(true);
  if (el.hasAttribute('data-retry-mode') && failedMode) void switchMode(failedMode,failedModePreference);
  if (el.hasAttribute('data-nav-toggle')) setNav(!shell.classList.contains('nav-open'));
  if (el.matches('a[href^="#"]')) setNav(false);
  if (el.dataset.overlay) showOverlay(el.dataset.overlay);
  if (el.dataset.openQuest) visitQuest(el.dataset.openQuest);
  if (el.dataset.openItem) openItem(el.dataset.openItem);
});
dialog.addEventListener('click', e => {
  const el = e.target.closest('button');
  if (el?.hasAttribute('data-open-vault')) {showOverlay('vault');return;}
  if (el?.hasAttribute('data-dismiss') || e.target === dialog && (e.clientX < dialog.getBoundingClientRect().left || e.clientX > dialog.getBoundingClientRect().right || e.clientY < dialog.getBoundingClientRect().top || e.clientY > dialog.getBoundingClientRect().bottom)) {
    if (overlay === 'setup') deferSetup();
    dialog.close();
  }
  if (!el?.dataset.result) return;
  const {kind,result} = el.dataset;
  if (kind === 'Tool') go(result);
  else if (kind === 'Action') showOverlay(result);
  else if (kind === 'View') navigateHash(result);
  else if (kind === 'Quest') visitQuest(result);
  else if (kind === 'Station') navigateHash('#hideout?' + new URLSearchParams({station:result}));
  else if (kind === 'Skill') { focusSkill(result); go('skills'); }
  else openItem(result);
});
dialog.addEventListener('cancel',() => { if (overlay === 'setup') deferSetup(); });
dialog.addEventListener('close',() => {
  if (dialog.open) return;
  const returnToSetup = recoveryCharacter === storageKey && overlay === 'vault';
  recoveryCharacter = '';
  overlay = '';
  if (returnToSetup) promptForProfile();
});
document.querySelector('.skip').addEventListener('click', e => {
  e.preventDefault();
  content?.focus();
});
matchMedia('(max-width:740px)').addEventListener('change',() => setNav(false));
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && data && !pendingMode) {
    e.preventDefault();
    if (!dialog.open) showOverlay('search');
    else if (overlay === 'search') dialog.querySelector('input').focus();
  }
  if (e.key === 'Escape') setNav(false);
  if (overlay !== 'search' || !dialog.open || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  const field = dialog.querySelector('input');
  if (e.key === 'Enter' && e.target === field) {
    e.preventDefault();
    dialog.querySelector('[data-result]')?.click();
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const controls = [field,...dialog.querySelectorAll('[data-result]')];
    const index = controls.indexOf(e.target);
    if (index < 0) return;
    const next = index + (e.key === 'ArrowDown' ? 1 : -1);
    if (controls[next]) { e.preventDefault(); controls[next].focus(); }
  }
});
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement && !e.target.closest('.progress-thumb')) e.target.style.visibility = 'hidden';
},true);
window.addEventListener('storage', e => {
  if (isBackupKey(e.key) || e.key===null) hostedProfile.queue();
  if (companionApi.isStorageKey(e.key) || e.key === null) companionApi.activate();
  if ((isShopRewardStorageKey(e.key) || e.key === null) && data && !pendingMode) {
    preserveInteraction(content,renderPage);
    if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
    return;
  }
  if (e.key !== storageKey || !data || pendingMode || storageFailed) return;
  state = readProfile();
  queueCompanion();
  if (dialog.open && overlay === 'setup' && state.faction && state.edition) dialog.close();
  preserveInteraction(content,renderPage);
  if (dialog.open && overlay === 'item') preserveInteraction(dialog,fillItem);
  if (dialog.open && overlay === 'log-sync') preserveInteraction(dialog,fillLogSync);
});
window.addEventListener('hashchange',event => {
  // Moving within the station index changes the journal entry, not the page.
  const stationView = hash => hash.split('?')[0] === '#hideout' && new URLSearchParams(hash.split('?')[1]).get('view') !== 'shopping';
  const keepStationPosition = event.oldURL && stationView(new URL(event.oldURL).hash) && stationView(location.hash);
  const keepMapPosition = event.oldURL && new URL(event.oldURL).hash.split('?')[0] === '#quests/map' && location.hash.split('?')[0] === '#quests/map';
  readRoute();
  routeEntry = Symbol('route entry');
  questIndexEntry = isDossier() && !requestedQuestId;
  questIndexFocus = questIndexEntry ? window.history.state?.questIndexFocus || '' : '';
  const returningToIndex = Boolean(questIndexFocus);
  setNav(false); if (dialog.open && overlay !== 'setup') dialog.close();
  const target = routeMode() || pendingMode || mode;
  if (target !== (pendingMode || mode)) void switchMode(target,false);
  else {
    if (!pendingMode) rememberRouteMode();
    renderPage();
  }
  if (!keepStationPosition && !keepMapPosition && !returningToIndex) window.scrollTo(0,0);
});
renderShell();
await switchMode(routeMode() || preferredMode(),false);
void hostedProfile.detect().then(()=>{ void hostedCompanion.poll(); tickSquad(); if (squadVisible()) queueSquadPaint(); });
setInterval(()=>{if (!document.hidden && hostedProfile.status().authenticated) void hostedProfile.flush();},30_000);
setInterval(()=>{if (!document.hidden) void hostedCompanion.poll();},8_000);
setInterval(drawClock, 5000);
setInterval(()=>{if (!document.hidden) tickSquad();},30_000);
let lastAttempt = Date.now();
function refreshIfDue() {
  if (document.hidden || !data || pendingMode) return;
  if (displayedReadOnly !== isSeasonReadOnly()) {
    if (isSeasonReadOnly()) {
      logSync.reset();
      if (dialog.open && overlay === 'log-sync') dialog.close();
    }
    renderPage();
    if (dialog.open && overlay === 'item') fillItem();
    if (dialog.open && overlay === 'profile') showOverlay('profile');
    if (dialog.open && overlay === 'setup' && isSeasonReadOnly()) dialog.close();
    promptForProfile();
  } else if (Date.now() - lastAttempt < 15 * 60 * 1000) return;
  lastAttempt = Date.now();
  void sync();
}
setInterval(refreshIfDue, 60000);
document.addEventListener('visibilitychange',() => {
  if (!document.hidden) {companionApi.activate();void hostedProfile.detect().then(()=>{ void hostedCompanion.poll(); tickSquad(); if (squadVisible()) queueSquadPaint(); });}
  refreshIfDue();
});
