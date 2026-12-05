import test from 'node:test';
import { setQuestChoices } from './helpers/quest-filters.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { withTaskCatalog } from '../src/task-catalog.js';
import storyReference from '../src/story-chapters.json' with {type:'json'};

const markup = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const profileKey = 'tarkov-buddy.profile.v1';
const modeKey = 'tarkov-buddy.mode.v1';
const workbenchId = '5d484fda654e7600681d9315';
const workbenchLevel = `[data-ho-level="${workbenchId}"]`;
const publicData = new URL('../public/data/', import.meta.url);
const atlas = await readFile(new URL('quest-maps.json', publicData));
const modes = ['regular', 'pve', 'seasonal'];
const snapshotPath = mode => `snapshot${mode === 'regular' ? '' : '-' + mode}.json.gz`;

async function fetchFixture(url) {
  if (!/^\/data\/(?:snapshot(?:-pve|-seasonal)?\.json\.gz|quest-maps(?:-pve|-seasonal)?\.json)$/.test(url)) {
    throw new Error('Offline test');
  }
  return new Response(await readFile(new URL(url.slice('/data/'.length), publicData)));
}

async function gameDataByMode() {
  const datasets = await Promise.all(modes.map(async mode => {
    const bytes = await readFile(new URL(snapshotPath(mode), publicData));
    return [mode, withTaskCatalog(JSON.parse(gunzipSync(bytes)), storyReference)];
  }));
  return Object.fromEntries(datasets);
}

async function waitForState(check, message) {
  const deadline = performance.now() + 5000;
  while (!check() && performance.now() < deadline) await delay(10);
  assert.ok(check(), message);
}

function selectMode(page, mode) {
  const select = page.get('[data-mode-select]');
  assert.ok(!select.disabled, 'The mode selector should accept another choice');
  select.value = mode;
  select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
}
let loadNumber = 0;

// A new window is a new session unless the caller restores both storage areas.
function browser(t, fetcher = fetchFixture, {deferSetup = true, configureWindow} = {}) {
  const windows = [];
  const original = new Map();
  t.mock.method(globalThis, 'fetch', fetcher);
  t.mock.method(globalThis, 'setInterval', () => 0);
  t.after(async () => {
    for (const window of windows) await window.happyDOM.close();
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  return async function load(route, savedProfile, previousStorage, previousSession) {
    const window = new Window({
      url: `https://mayotarkov.test/#${route}`,
      settings: { disableJavaScriptFileLoading: true, enableImageFileLoading: false },
    });
    windows.push(window);
    configureWindow?.(window);
    for (const key of ['window', 'document', 'location', 'localStorage', 'sessionStorage', 'CSS', 'HTMLImageElement', 'matchMedia']) {
      if (!original.has(key)) original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, value: key === 'matchMedia' ? window.matchMedia.bind(window) : window[key] });
    }
    window.document.write(markup);
    window.document.close();
    const writes = t.mock.method(window.Storage.prototype, 'setItem');
    for (const [source,destination] of [[previousStorage,window.localStorage],[previousSession,window.sessionStorage]]) {
      if (!source) continue;
      for (let i = 0; i < source.length; i++) {
        const key = source.key(i);
        destination.setItem(key, source.getItem(key));
      }
    }
    if (savedProfile) window.localStorage.setItem(profileKey, JSON.stringify(savedProfile));
    // Unrelated workflows use the same defer button as someone browsing the site.
    // Mode switches can open a new character's setup after the original page loaded.
    const deferIfOpen = () => window.document.querySelector('dialog[open] [data-defer-setup]')?.click();
    if (deferSetup) {
      const observer = new window.MutationObserver(deferIfOpen);
      observer.observe(window.document.body, {subtree:true,childList:true,attributes:true,attributeFilter:['open']});
      t.after(() => observer.disconnect());
    }
    await import(`../src/app.js?ui-test=${++loadNumber}`);
    if (deferSetup) deferIfOpen();
    const get = selector => {
      const element = window.document.querySelector(selector);
      assert.ok(element, `Expected a control matching ${selector}`);
      return element;
    };
    const profile = () => JSON.parse(window.localStorage.getItem(profileKey));
    return { window, get, profile, writes };
  };
}

test('key loot journal records zero and batch totals, reloads, corrects and deletes entries on the same character',async t=>{
  const load=browser(t), route='quests/map?map=interchange';
  let page=await load(route,{level:40,faction:'USEC',edition:'standard'});
  const lookup=sel=>page.window.document.querySelector(sel);
  const key='5e42c71586f7747f245e1343';
  async function openKey() {
    await waitForState(()=>lookup('.qm-key-comparison > summary'),'Map mounted');
    if (!lookup('[data-qm-key-search-form]')) page.get('.qm-key-comparison > summary').click();
    const search=page.get('[data-qm-key-search-form]');
    search.elements.namedItem('q').value='ULTRA medical';
    search.requestSubmit();
    page.get('[data-qm-key-row="'+key+'"]').click();
    assert.ok(lookup('form[data-loot-room]:not([data-loot-run])'));
  }
  async function record(amount,count) {
    const form=page.get('form[data-loot-room]:not([data-loot-run])');
    form.elements.namedItem('gross').value=String(amount);
    form.elements.namedItem('openings').value=String(count);
    form.requestSubmit();
    await waitForState(()=>page.profile()?.keyLootRuns?.some(r=>r.gross===amount),'Opening saved');
  }
  await openKey();
  await record(100000,4); await record(0,1);
  page=await load(route,undefined,page.window.localStorage);
  await openKey();
  assert.match(page.get('.qm-loot-journal').textContent,/₽20,000 gross per opening · 5 recorded/);
  const id=page.profile().keyLootRuns.find(r=>r.gross===100000).id;
  let form=page.get('[data-loot-run="'+id+'"]');
  form.elements.namedItem('gross').value='40000'; form.elements.namedItem('openings').value='1';
  form.requestSubmit(form.querySelector('[value="edit"]'));
  await waitForState(()=>page.profile().keyLootRuns.some(r=>r.gross===40000),'Correction persisted');
  form=page.get('[data-loot-run="'+id+'"]');
  form.requestSubmit(form.querySelector('[value="delete"]'));
  await waitForState(()=>page.profile().keyLootRuns.length===1,'Entry deleted');
  const sort=page.get('[data-qm-key-order]');
  sort.value='personal'; sort.dispatchEvent(new page.window.Event('change',{bubbles:true}));
  assert.match(page.get('[data-qm-key-row]').textContent,/₽0 gross[\s\S]*Your journal · 1 opening/);
  selectMode(page,'pve');
  await waitForState(()=>page.get('[data-mode-select]').value==='pve' && !page.get('[data-mode-select]').disabled,'PvE selected');
  await waitForState(()=>lookup('.qm-key-comparison > summary'),'PvE map loaded');
  if (!lookup('[data-qm-key-order]')) page.get('.qm-key-comparison > summary').click();
  const otherSort=page.get('[data-qm-key-order]');
  otherSort.value='personal'; otherSort.dispatchEvent(new page.window.Event('change',{bubbles:true}));
  assert.equal(lookup('[data-qm-key-row]'),null);
  assert.equal(page.profile().keyLootRuns.length,1);
});

test('a player explicitly assigns an unlisted safe to a map and reopens its private gross record after reload',async t=>{
  const load=browser(t), route='quests/map?map=woods', id='63a39ddda3a2b32b5f6e007a';
  let page=await load(route,{level:40,faction:'USEC',edition:'standard'});
  const lookup=sel=>page.window.document.querySelector(sel);
  async function panel(){
    await waitForState(()=>lookup('.qm-key-comparison > summary'),'Key comparison loaded');
    if (!lookup('[data-qm-key-scope]')) page.get('.qm-key-comparison > summary').click();
  }
  function select(selector,value) {
    const field=page.get(selector); field.value=value;
    field.dispatchEvent(new page.window.Event('change',{bubbles:true}));
  }
  await panel();
  select('[data-qm-key-scope]','all');
  select('[data-qm-key-order]','name');
  const search=page.get('[data-qm-key-search-form]');
  search.elements.namedItem('q').value='apartment locked room safe';search.requestSubmit();
  page.get('[data-qm-key-row="'+id+'"]').click();
  const form=page.get('form[data-loot-unlisted="'+id+'"]'),picker=form.elements.namedItem('lootMap');
  assert.equal(picker.value,'');
  assert.match(picker.options[1].textContent,/Woods.*viewing/);
  form.elements.namedItem('gross').value='27200';form.requestSubmit();
  assert.equal(page.profile()?.keyLootRuns?.length || 0,0);
  const chosen=[...picker.options].find(o=>o.textContent==='Customs');
  assert.ok(chosen);
  picker.value=chosen.value;
  form.requestSubmit();
  await waitForState(()=>page.profile()?.keyLootRuns?.length===1,'Player-reported observation persisted');
  const stored=page.profile().keyLootRuns[0];
  assert.equal(stored.room,chosen.value+'/~'+id);
  page=await load('quests/map?map=customs',undefined,page.window.localStorage);
  await panel();
  select('[data-qm-key-scope]','map');select('[data-qm-key-order]','personal-net');
  const row=page.get('[data-qm-key-row]');
  assert.match(row.textContent,/Apartment locked room safe key/);
  assert.match(row.textContent,/Customs \(player-reported\)/i);
  assert.match(row.textContent,/₽27,200 gross/);
  row.click();
  assert.match(page.get('.qm-loot-journal').textContent,/Player-reported opening/);
  assert.match(page.get('.qm-loot-journal').textContent,/access costs are unverified/);
  assert.equal(lookup('.qm-key-math'),null);
  const edit=page.get('form[data-loot-run="'+stored.id+'"]');
  const observed=edit.elements.namedItem('lootMap');
  assert.equal(observed.value,chosen.value);
  const woods=[...observed.options].find(o=>o.textContent==='Woods');
  observed.value=woods.value;
  edit.requestSubmit(edit.querySelector('[value="edit"]'));
  await waitForState(()=>page.profile().keyLootRuns[0].room===woods.value+'/~'+id,'Map correction persisted');
  assert.equal(page.profile().keyLootRuns.length,1);
  assert.equal(lookup('[data-qm-key-row]'),null);
});

const sideTasks = data => data.quests.filter(q => q.kind === 'side');

function setQuestFilter(page, key, value) {
  if (key !== 'sort') return setQuestChoices(page.window.document,key,value);
  const select = page.get(`[data-q-filter="${key}"]`);
  select.value = value;
  select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
}

function searchQuests(page, term) {
  const field = page.get('.quests-page [data-search]');
  field.value = term;
  field.dispatchEvent(new page.window.Event('input', { bubbles: true }));
}

function globalSearch(page, term) {
  const selector = 'dialog[open] input[type="search"]';
  if (!page.window.document.querySelector(selector)) page.get('[data-overlay="search"]').click();
  const field = page.get(selector);
  field.value = term;
  field.dispatchEvent(new page.window.Event('input',{bubbles:true}));
}

const setupSelector = 'dialog[open] #profile-setup';
const fenceId = '579dc571d53a0658a154fbec';

function selectField(page, selector, value) {
  const field = page.get(selector);
  field.value = value;
  field.dispatchEvent(new page.window.Event('change',{bubbles:true}));
}

function completeSetup(page, faction, edition, priorEod) {
  selectField(page,setupSelector + ' [name="faction"]',faction);
  selectField(page,setupSelector + ' [name="edition"]',edition);
  if (priorEod !== undefined) selectField(page,setupSelector + ' [name="eodEntitlement"]',priorEod);
  page.get(setupSelector + ' [type="submit"]').click();
  assert.equal(page.window.document.querySelector(setupSelector),null);
}

test('first visit requires faction and edition to save, and the saved choices shape the catalogue and quest requirements',async t => {
  const load = browser(t,fetchFixture,{deferSetup:false});
  const page = await load('quests');
  const setup = page.get(setupSelector);
  assert.doesNotMatch(setup.closest('dialog').textContent,/starting (?:trader )?(?:standing|value)/i);
  const faction = setup.elements.namedItem('faction'), edition = setup.elements.namedItem('edition');
  assert.equal(faction.value,'');
  assert.equal(edition.value,'');
  assert.ok(setup.elements.eodEntitlement.closest('label').hidden);
  assert.ok(faction.required && edition.required);
  assert.deepEqual([...edition.options].map(option => option.value).filter(Boolean).sort(),
    ['standard','left-behind','prepare-for-escape','edge-of-darkness','unheard'].sort());
  setup.querySelector('[type="submit"]').click();
  assert.equal(page.get(setupSelector),setup);
  selectField(page,setupSelector + ' [name="faction"]','BEAR');
  assert.ok(!setup.checkValidity());
  completeSetup(page,'BEAR','edge-of-darkness');
  assert.equal(page.profile().edition,'edge-of-darkness');
  assert.equal(page.profile().faction,'BEAR');
  const reloaded = await load('quests',undefined,page.window.localStorage);
  assert.equal(reloaded.window.document.querySelector(setupSelector),null);
  const {regular} = await gameDataByMode();
  const bear = regular.quests.find(q => q.kind === 'side' && q.name === 'The Huntsman Path - Administrator' && q.faction === 'BEAR');
  const usec = regular.quests.find(q => q.kind === 'side' && q.faction === 'USEC'
    && !regular.quests.some(other => other.name === q.name && other.faction !== 'USEC'));
  const search = term => {
    const field = reloaded.get('[data-to-search]');
    field.value = term;
    field.dispatchEvent(new reloaded.window.Event('input',{bubbles:true}));
    return reloaded.get('.to-results-head [role="status"]').textContent;
  };
  assert.match(search(bear.name),/^2 tasks across/);
  setQuestChoices(reloaded.window.document,'scope','unavailable');
  assert.match(search(usec.name),/^1 task across/);
  setQuestChoices(reloaded.window.document,'scope','remaining');
  assert.match(search(usec.name),/No matching tasks/);
  setQuestChoices(reloaded.window.document,'scope','all');
  search('');
  const quality = regular.quests.find(q => q.name === 'Quality Standard');
  reloaded.window.location.hash = '#quests/side?quest=' + quality.id;
  await reloaded.window.happyDOM.waitUntilComplete();
  const reason = reloaded.get('[data-character-field="eodEntitlement"],[data-character-field="edition"]').closest('li');
  assert.equal(reason.querySelector('.q-condition-state').textContent.trim(),'Met');
  const missingFaction = await load('dashboard',{edition:'prepare-for-escape',traderStanding:{[fenceId]:-1}});
  assert.equal(missingFaction.get(setupSelector + ' [name="edition"]').value,'prepare-for-escape');
  assert.equal(missingFaction.get(setupSelector + ' [name="faction"]').value,'');
  completeSetup(missingFaction,'USEC','prepare-for-escape');
  assert.equal(missingFaction.profile().traderStanding[fenceId],-1);
});

test('Fence standing follows the saved edition after reload and remains automatic when entered with equivalent decimals',async t => {
  const load = browser(t,fetchFixture,{deferSetup:false});
  const cases = [
    {edition:'standard', standing:0, next:'unheard', after:0.5},
    {edition:'prepare-for-escape', standing:0.2, next:'unheard', after:0.5},
    {edition:'edge-of-darkness', standing:0.2, next:'standard', after:0},
    {edition:'unheard', standing:0.5, next:'prepare-for-escape', after:0.2},
  ];
  for (const {edition,standing,next,after} of cases) {
    const first = await load('dashboard');
    completeSetup(first,'USEC',edition,edition === 'unheard' ? 'yes' : undefined);
    assert.equal(first.profile().edition,edition);
    assert.equal(first.profile().traderStanding[fenceId],undefined);

    const reloaded = await load('dashboard',undefined,first.window.localStorage);
    reloaded.get('[data-overlay="profile"]').click();
    const editor = reloaded.get('#profile-form');
    const fence = () => reloaded.get(`[data-trader-standing="${fenceId}"]`);
    assert.equal(editor.elements.edition.value,edition);
    assert.equal(fence().valueAsNumber,standing);
    assert.doesNotMatch(editor.textContent,/starting (?:trader )?(?:standing|value)/i);

    fence().value = standing.toFixed(2);
    assert.equal(fence().value,standing.toFixed(2));
    editor.querySelector('[type="submit"]').click();
    assert.equal(reloaded.profile().traderStanding[fenceId],undefined);
    reloaded.get('[data-overlay="profile"]').click();
    fence().value = standing.toFixed(2);
    selectField(reloaded,'#profile-form [name="edition"]',next);
    assert.equal(fence().valueAsNumber,after);
    reloaded.get('#profile-form [type="submit"]').click();
    assert.equal(reloaded.profile().edition,next);
    assert.equal(reloaded.profile().traderStanding[fenceId],undefined);
    reloaded.get('[data-overlay="profile"]').click();
    assert.equal(fence().valueAsNumber,after);
  }
});

test('legacy setup preserves progress, defers only for the session, and keeps PvP and PvE choices separate',async t => {
  const load = browser(t,fetchFixture,{deferSetup:false});
  const legacy = {name:'Ilya',faction:'USEC',level:19,completedQuests:['earlier-quest'],eodEntitlement:true};
  const page = await load('skills',legacy);
  assert.equal(page.get(setupSelector + ' [name="faction"]').value,'USEC');
  assert.equal(page.get(setupSelector + ' [name="edition"]').value,'');
  page.get(setupSelector + ' [data-defer-setup]').click();
  assert.equal(page.window.document.querySelector(setupSelector),null);
  const skill = page.get('[data-expand]').dataset.expand;
  page.get(`[data-expand="${skill}"]`).click();
  assert.equal(page.get(`[data-expand="${skill}"]`).getAttribute('aria-expanded'),'true');
  const sameSession = await load('dashboard',undefined,page.window.localStorage,page.window.sessionStorage);
  assert.equal(sameSession.window.document.querySelector(setupSelector),null);
  const nextSession = await load('dashboard',undefined,sameSession.window.localStorage);
  assert.equal(nextSession.get(setupSelector + ' [name="faction"]').value,'USEC');
  selectField(nextSession,setupSelector + ' [name="edition"]','unheard');
  assert.equal(nextSession.get(setupSelector + ' [name="eodEntitlement"]').value,'yes');
  assert.equal(nextSession.get(setupSelector + ' [name="eodEntitlement"]').closest('label').hidden,false);
  assert.doesNotMatch(nextSession.get(setupSelector).closest('dialog').textContent,/starting (?:trader )?(?:standing|value)/i);
  completeSetup(nextSession,'USEC','unheard','yes');
  assert.equal(nextSession.profile().name,legacy.name);
  assert.equal(nextSession.profile().level,legacy.level);
  assert.equal(nextSession.profile().eodEntitlement,true);
  assert.deepEqual(nextSession.profile().completedQuests,legacy.completedQuests);
  selectMode(nextSession,'pve');
  await waitForState(() => nextSession.window.document.querySelector(setupSelector),'The new PvE character should request its own setup');
  assert.equal(nextSession.get(setupSelector + ' [name="faction"]').value,'');
  assert.equal(nextSession.get(setupSelector + ' [name="edition"]').value,'');
  completeSetup(nextSession,'BEAR','standard');
  const storedPve = JSON.parse(nextSession.window.localStorage.getItem(profileKey + '.pve'));
  assert.equal(storedPve.faction,'BEAR');
  assert.equal(storedPve.edition,'standard');
  assert.deepEqual(storedPve.completedQuests,[]);
  assert.equal(nextSession.profile().faction,'USEC');
  assert.equal(nextSession.profile().edition,'unheard');
  const pveReload = await load('dashboard',undefined,nextSession.window.localStorage);
  assert.equal(pveReload.get('[data-mode-select]').value,'pve');
  assert.equal(pveReload.window.document.querySelector(setupSelector),null);
  pveReload.get('[data-overlay="profile"]').click();
  assert.equal(pveReload.get('#profile-form [name="edition"]').value,'standard');
  assert.equal(pveReload.get('#profile-form [name="faction"]').value,'BEAR');
});

test('setup preserves a faction edited in another tab and asks again if the identity is still incomplete',async t => {
  const load = browser(t,fetchFixture,{deferSetup:false});
  for (const remoteFaction of ['USEC','']) {
    const page = await load('dashboard',{faction:'BEAR',name:'Local'});
    assert.equal(page.get(setupSelector + ' [name="faction"]').value,'BEAR');
    selectField(page,setupSelector + ' [name="edition"]','left-behind');
    const storage = page.window.localStorage;
    const oldValue = storage.getItem(profileKey);
    const newValue = JSON.stringify({faction:remoteFaction,name:'Other tab'});
    storage.setItem(profileKey,newValue);
    page.window.dispatchEvent(new page.window.StorageEvent('storage',{key:profileKey,oldValue,newValue,storageArea:storage}));
    page.get(setupSelector + ' [type="submit"]').click();
    assert.equal(page.profile().name,'Other tab');
    assert.equal(page.profile().edition,'left-behind');
    assert.equal(page.profile().faction,remoteFaction);
    const prompt = page.window.document.querySelector(setupSelector);
    if (remoteFaction) assert.equal(prompt,null);
    else {
      assert.equal(prompt.elements.edition.value,'left-behind');
      assert.equal(prompt.elements.faction.value,'');
    }
  }
});

test('Jaeger stays browsable while Introduction controls his inferred loyalty level', async t => {
  const load = browser(t);
  const {regular} = await gameDataByMode();
  const intro = regular.quests.find(q => q.slug === 'introduction');
  const jaeger = '5c0647fdd443bc2504c2d371';
  const page = await load('quests',{level:20,trackedQuests:[]});
  const {get,window} = page;
  const openTrader = () => {
    get('[data-overlay="profile"]').click();
    return get(`[data-trader-level="${jaeger}"]`);
  };
  const save = () => get('#profile-form [type="submit"]').click();
  const visit = async route => {
    window.location.hash = route;
    await window.happyDOM.waitUntilComplete();
  };
  const autoLabel = field => field.querySelector('option[value=""]').textContent;
  assert.equal(get('[data-qf-all="scope"]').getAttribute('aria-pressed'),'true');
  assert.equal(window.document.querySelector('[data-qf-check="scope"][value="roster"]'),null);
  assert.ok(get('[data-to-trader="Jaeger"]'));
  let level = openTrader();
  assert.equal(level.value,'');
  assert.match(autoLabel(level),/LL0/);
  assert.match(level.closest('.profile-trader-row').textContent,/Introduction/);
  save();
  assert.equal(page.profile()?.traderLevels?.[jaeger],undefined);

  await visit('#quests/side?quest=' + intro.id);
  get(`[data-active="${intro.id}"]`).click();
  assert.match(autoLabel(openTrader()),/LL0/);
  save();
  get(`[data-complete="${intro.id}"]`).click();
  await visit('#quests');
  assert.ok(get('[data-to-trader="Jaeger"]'));
  level = openTrader();
  assert.match(autoLabel(level),/LL1/);
  assert.equal(level.value,'');
  level.value = '2';
  save();
  assert.equal(page.profile().traderLevels[jaeger],2);
  const saved = page.profile();
  const reopened = await load('dashboard',saved);
  reopened.get('[data-overlay="profile"]').click();
  const stored = reopened.get(`[data-trader-level="${jaeger}"]`);
  assert.equal(stored.value,'2');
  stored.value = '';
  reopened.get('#profile-form [type="submit"]').click();
  assert.equal(reopened.profile().traderLevels[jaeger],undefined);
  reopened.get('[data-overlay="profile"]').click();
  assert.match(autoLabel(reopened.get(`[data-trader-level="${jaeger}"]`)),/LL1/);
});

test('complete a tracked quest, open it in Completed, and return it to Tracked', async t => {
  const {regular} = await gameDataByMode();
  const tracked = regular.quests.find(q => q.slug === 'shooting-cans');
  const page = await browser(t)('quests/side',{trackedQuests:[tracked.id]});
  const { get, profile } = page;
  setQuestFilter(page, 'scope', 'tracked');
  const quest = get('[data-quest-select]').dataset.questSelect;
  get(`[data-quest-select="${quest}"]`).click();
  const objective = get(`input[data-quest="${quest}"]`);
  objective.click();
  assert.ok(profile().completedObjectives[quest].includes(objective.dataset.objective));
  assert.ok(!profile().activeQuests.includes(quest), 'Tracking and checking an objective do not mark a quest as accepted');

  get(`[data-complete="${quest}"]`).click();
  assert.ok(profile().completedQuests.includes(quest));
  assert.ok(!profile().trackedQuests.includes(quest));
  setQuestFilter(page, 'scope', 'completed');
  const reopen = get(`[data-complete="${quest}"]`);
  assert.equal(reopen.textContent, 'Reopen quest');
  reopen.click();

  setQuestFilter(page, 'scope', 'tracked');
  get(`[data-quest-select="${quest}"]`).click();
  assert.ok(profile().trackedQuests.includes(quest));
  assert.ok(profile().activeQuests.includes(quest));
  assert.ok(!profile().completedQuests.includes(quest));
  assert.equal(get(`[data-track="${quest}"]`).getAttribute('aria-pressed'), 'true');
});

test('the tracker can confirm a shared chapter gate, bookmark a quest, and record its actual state', async t => {
  const page = await browser(t)('quests/side');
  setQuestFilter(page, 'scope', 'all');
  searchQuests(page, 'A Wedge Between Us');
  const row = page.get('[data-quest-select]');
  const id = row.dataset.questSelect;
  row.click();
  const status = () => page.get('.q-dossier-head .q-status').textContent.trim();
  assert.equal(status(), 'Locked');
  assert.match(page.get('[data-gate="boreas-c1-drives"]').parentElement.textContent, /hard drives/i);
  page.get(`[data-track="${id}"]`).click();
  assert.equal(status(), 'Locked');
  assert.deepEqual(page.profile().activeQuests, []);
  page.get('[data-gate="boreas-c1-drives"]').click();
  assert.ok(page.profile().confirmedGates.includes('boreas-c1-drives'));
  assert.equal(status(), 'Available');
  page.get(`[data-active="${id}"]`).click();
  assert.equal(status(), 'Active');
  page.get(`[data-fail="${id}"]`).click();
  assert.equal(status(), 'Failed');
  assert.ok(page.profile().failedQuests.includes(id));
  assert.ok(!page.profile().activeQuests.includes(id));
  page.get(`[data-fail="${id}"]`).click();
  page.get('[data-gate="boreas-c1-drives"]').click();
  assert.equal(status(), 'Locked');
});

test('quest filters and sorting apply together across index pages', async t => {
  const page = await browser(t)('quests/side');
  const { regular } = await gameDataByMode();
  setQuestFilter(page, 'scope', 'all');
  searchQuests(page, '');
  setQuestFilter(page, 'sort', 'xp');
  const ids = () => [...page.window.document.querySelectorAll('[data-quest-select]')].map(row => row.dataset.questSelect);
  const expected = sideTasks(regular).sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name));
  const size = ids().length;
  assert.ok(size > 1 && size < expected.length);
  assert.deepEqual(ids(), expected.slice(0, size).map(quest => quest.id));
  page.get('[data-q-page="1"]').click();
  assert.deepEqual(ids(), expected.slice(size, size * 2).map(quest => quest.id));
  setQuestFilter(page, 'trader', 'Therapist');
  setQuestFilter(page, 'map', 'Ground Zero');
  setQuestFilter(page, 'faction', 'Any');
  const matches = expected.filter(q => q.trader === 'Therapist' && q.maps.includes('Ground Zero') && q.faction === 'Any');
  assert.ok(matches.length);
  assert.deepEqual(ids(), matches.slice(0, size).map(q => q.id));
  setQuestFilter(page, 'trader', '');
  setQuestFilter(page, 'map', '');
  setQuestFilter(page, 'faction', '');
  setQuestFilter(page, 'sort', 'progression');
});

test('a prerequisite completion time can be backfilled, restored, and cleared', async t => {
  const load = browser(t);
  const { regular } = await gameDataByMode();
  const quest = regular.quests.find(q => q.name === 'Missing Informant');
  const prerequisite = quest.requirements[0].id;
  const page = await load('quests/side', { completedQuests: [prerequisite] });
  const locate = current => {
    setQuestFilter(current, 'scope', 'all');
    searchQuests(current, quest.name);
    current.get(`[data-quest-select="${quest.id}"]`).click();
    return current.get(`form[data-q-time="${prerequisite}"]`);
  };
  const form = locate(page);
  const input = form.elements.namedItem('completedAt');
  assert.equal(input.value, '');
  const now = new Date();
  now.setHours(now.getHours() - 12, 0, 0, 0);
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  input.value = local;
  form.querySelector('[type="submit"]').click();
  assert.equal(page.profile().questCompletedAt[prerequisite], now.getTime());
  assert.ok(page.get(`form[data-q-time="${prerequisite}"]`).closest('li').querySelector('.q-condition-met'));

  const reloaded = await load('quests/side', page.profile());
  const again = locate(reloaded);
  assert.equal(again.elements.namedItem('completedAt').value, local);
  again.elements.namedItem('completedAt').value = '2099-12-01T10:00';
  again.dispatchEvent(new reloaded.window.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(reloaded.profile().questCompletedAt[prerequisite], now.getTime());
  reloaded.get(`[data-clear-time="${prerequisite}"]`).click();
  assert.equal(reloaded.profile().questCompletedAt[prerequisite], undefined);
  assert.ok(reloaded.get(`form[data-q-time="${prerequisite}"]`).closest('li').querySelector('.q-condition-unknown'));
});

test('record a skill level and restore it from the serialized profile', async t => {
  const load = browser(t);
  const first = await load('skills');
  const search = first.get('[data-search]');
  search.value = 'Endurance';
  search.dispatchEvent(new first.window.Event('input', { bubbles: true }));
  first.get('[data-expand="Endurance"]').click();
  assert.ok(first.get('.progress-effects li').textContent.trim());
  first.get('[data-skill="Endurance"][data-step="1"]').click();
  first.get('[data-skill="Endurance"][data-step="1"]').click();
  assert.equal(first.get('[data-skill-level="Endurance"]').value, '2');
  assert.equal(first.profile().skillLevels.Endurance, 2);
  const stamina = page => Array.from(page.get('.skill-comparison tbody tr').querySelectorAll('td'), cell => cell.textContent);
  assert.deepEqual(stamina(first), ['+1%', '+2%', '+70%']);

  const reloaded = await load('skills', first.profile());
  if (reloaded.get('[data-expand="Endurance"]').getAttribute('aria-expanded') === 'false') {
    reloaded.get('[data-expand="Endurance"]').click();
  }
  assert.equal(reloaded.get('[data-skill-level="Endurance"]').value, '2');

  reloaded.get('[data-skill="Endurance"][data-step="-1"]').click();
  reloaded.get('[data-skill="Endurance"][data-step="-1"]').click();
  assert.equal(reloaded.profile().skillLevels.Endurance ?? 0, 0);
  const reset = await load('skills', reloaded.profile());
  if (reset.get('[data-expand="Endurance"]').getAttribute('aria-expanded') === 'false') {
    reset.get('[data-expand="Endurance"]').click();
  }
  assert.equal(reset.get('[data-skill-level="Endurance"]').value, '0');
  assert.deepEqual(stamina(reset), ['+1%', '0%', '+70%']);
});

test('editing a skill preserves its row and controls until the editor closes', async t => {
  const page = await browser(t)('skills', {skillLevels: {}});
  const search = page.get('[data-search]');
  search.value = '';
  search.dispatchEvent(new page.window.Event('input', {bubbles: true}));
  page.get('[data-scope="all"]').click();
  const ids = () => [...page.window.document.querySelectorAll('[data-expand]')].map(button => button.dataset.expand);
  const initial = ids();
  const id = initial[10];
  const toggle = () => page.get(`[data-expand="${id}"]`);
  toggle().click();
  const plus = page.get(`[data-skill="${id}"][data-step="1"]`);
  const field = page.get(`[data-skill-level="${id}"]`);
  plus.focus();
  plus.click();
  plus.click();
  assert.equal(page.profile().skillLevels[id], 2);
  assert.deepEqual(ids(), initial);
  assert.equal(page.window.document.activeElement, plus);
  assert.ok(field.isConnected);
  assert.equal(page.get('[data-scope="started"] span').textContent, '1');
  toggle().click();
  assert.equal(ids()[0], id);

  page.get('[data-scope="started"]').click();
  toggle().click();
  const elite = page.get(`[data-skill-level="${id}"]`);
  elite.value = '51';
  elite.dispatchEvent(new page.window.Event('change', {bubbles:true}));
  assert.equal(page.profile().skillLevels[id], 51);
  assert.equal(page.get('[data-scope="elite"] span').textContent, '1');
  assert.equal(toggle().getAttribute('aria-expanded'), 'true');
  toggle().click();
  assert.deepEqual(ids(), []);
  assert.equal(page.window.document.activeElement, page.get('[data-scope="started"]'));
  page.get('[data-scope="elite"]').click();
  assert.deepEqual(ids(), [id]);
  page.get('[data-scope="all"]').click();
});

test('reopening item details produces one watchlist change per click', async t => {
  const { get, profile, writes } = await browser(t)('items', { watchlist: [] });
  const item = get('main [data-ec-item]').dataset.ecItem;
  const itemButton = `main [data-ec-item="${item}"]`;
  const star = `dialog [data-econ-watch="${item}"]`;
  for (let visit = 0; visit < 3; visit++) {
    get(itemButton).click();
    assert.ok(get('dialog').open);
    get('[data-dismiss]').click();
  }
  get(itemButton).click();
  const previous = writes.mock.callCount();
  get(star).click();
  assert.deepEqual(profile().watchlist, [item]);
  assert.equal(writes.mock.callCount(), previous + 1);
  assert.equal(get(star).getAttribute('aria-pressed'), 'true');

  get('[data-dismiss]').click();
  get(itemButton).click();
  get(star).click();
  assert.deepEqual(profile().watchlist, []);
  assert.equal(writes.mock.callCount(), previous + 2);
  assert.equal(get(star).getAttribute('aria-pressed'), 'false');
});

test('the Cultist Circle keeps duplicate offerings across reloads and removes one slot', async t => {
  const load = browser(t);
  const first = await load('cultist');
  const [a, b] = Array.from(first.window.document.querySelectorAll('[data-ec-add]'), el => el.dataset.ecAdd);
  assert.ok(a && b && a !== b);
  for (const id of [a, a, b]) first.get(`[data-ec-add="${id}"]`).click();
  assert.deepEqual(first.profile().cultistSlots, [a, a, b]);

  const reloaded = await load('cultist', first.profile());
  assert.equal(reloaded.window.document.querySelectorAll('[data-ec-remove]').length, 3);
  reloaded.get('[data-ec-remove="1"]').click();
  assert.deepEqual(reloaded.profile().cultistSlots, [a, b]);
  for (let slot = 2; slot < 5; slot++) reloaded.get(`[data-ec-add="${a}"]`).click();
  assert.deepEqual(reloaded.profile().cultistSlots, [a, b, a, a, a]);
  assert.equal(reloaded.window.document.querySelectorAll('[data-ec-add]').length, 0);
});

test('the Cultist Circle picker and target meter follow the selected combination', async t => {
  const page = await browser(t)('cultist');
  page.get('[data-ec-choose]').click();
  assert.equal(page.window.document.activeElement, page.get('[data-ec-query]'));

  const tier = page.get('[data-ec-filter="target"]');
  tier.value = '350001';
  tier.dispatchEvent(new page.window.Event('change', {bubbles: true}));
  const first = page.get('[data-ec-use]');
  const id = first.dataset.ecUse;
  const count = Number(first.dataset.ecCount);
  first.click();
  assert.deepEqual(page.profile().cultistSlots, Array(count).fill(id));
  const meter = page.get('.ec-target-progress');
  assert.equal(meter.max, 350001);
  assert.equal(meter.value, meter.max);
  assert.match(page.get('.ec-target-status').textContent, /Target reached/);

  page.get('[data-ec-remove="0"]').click();
  assert.ok(page.get('.ec-target-progress').value < meter.max);
});

test('a stale open tab preserves the other tab’s quest and watchlist changes', async t => {
  const { get, profile, window } = await browser(t)('items', { watchlist: [] });
  const button = get('main [data-econ-watch]');
  const id = button.dataset.econWatch;
  const remote = {watchlist:['other-watch'], completedQuests:['other-quest']};
  window.localStorage.setItem(profileKey, JSON.stringify(remote));
  button.click();
  assert.deepEqual(profile().completedQuests, ['other-quest']);
  assert.deepEqual(profile().watchlist, ['other-watch', id]);
});

test('successive edits survive a storage quota failure for the current session', async t => {
  const { get, window } = await browser(t)('items', { watchlist: [] });
  const ids = [...window.document.querySelectorAll('main [data-econ-watch]')].slice(0, 2).map(el => el.dataset.econWatch);
  const oldStore = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => oldStore.getItem(key), setItem() { throw new Error('Quota exceeded'); } }
  });
  const selector = id => 'main [data-econ-watch="' + id + '"]';
  for (const id of ids) get(selector(id)).click();
  assert.ok(get('.storage-notice').textContent.includes('this session'));
  for (const id of ids) assert.equal(get(selector(id)).getAttribute('aria-pressed'),'true');
});

test('a mapped starter quest opens its Ground Zero objective and returns to the expanded quest', async t => {
  const page = await browser(t)('quests/side');
  const { window, get } = page;
  setQuestFilter(page, 'scope', 'all');
  searchQuests(page, 'First in Line');
  const trackerButton = [...window.document.querySelectorAll('[data-quest-select]')].find(
    button => button.querySelector('strong').textContent === 'First in Line'
  );
  assert.ok(trackerButton, 'First in Line should be visible in the tracker');
  const quest = trackerButton.dataset.questSelect;
  trackerButton.click();
  await window.happyDOM.waitUntilComplete();

  assert.equal(get('.q-dossier-head .q-status').textContent.trim(),'Locked');
  await waitForState(() => window.document.querySelector(`[data-show-map="${quest}"]`),'The quest atlas should finish indexing');
  get(`[data-show-map="${quest}"]`).click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(get('[data-qm-scope="all"]').getAttribute('aria-pressed'),'true');
  assert.match(get(`[data-qm-quest="${quest}"] summary`).textContent,/Locked/);
  get('[data-qm-panel="filters"]').click();
  get('[data-qm-scope="available"]').click();
  assert.equal(window.document.querySelector(`[data-qm-quest="${quest}"]`),null);

  window.location.hash = '#quests/side?quest=' + quest;
  await window.happyDOM.waitUntilComplete();
  get(`[data-active="${quest}"]`).click();
  get(`[data-show-map="${quest}"]`).click();
  await window.happyDOM.waitUntilComplete();
  assert.ok(window.location.hash.startsWith('#quests/map?'));
  assert.equal(new URLSearchParams(window.location.hash.split('?')[1]).get('quest'),quest);
  assert.match(get('.qm-canvas').getAttribute('aria-label'), /^Ground Zero quest map/);
  assert.equal(get('[data-qm-select="quest"] option[selected]').value, quest);
  assert.equal(get('.qm-picked h3').textContent, 'First in Line');
  assert.equal(get('[data-qm-scope="active"]').getAttribute('aria-pressed'),'true');
  assert.ok(get('[data-qm-pin][aria-pressed="true"]'));

  assert.ok(get('#qm-directory').hidden);
  get('[data-qm-pin][aria-pressed="true"]').click();
  get(`[data-pinned] [data-qm-open="${quest}"]`).click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(window.location.hash.split('?')[0], '#quests/side');
  assert.equal(get('[data-quest-tab="side"]').getAttribute('aria-current'), 'page');
  assert.equal(get(`[data-quest-select="${quest}"]`).getAttribute('aria-current'), 'true');
  assert.ok(get(`#quest-detail-${quest} input[data-objective]`));
});


test('opening Quest map shows available offers and returns to them after browsing active quests', async t => {
  const {regular} = await gameDataByMode();
  const tour = regular.quests.find(q => q.kind === 'story' && q.name === 'Tour');
  const active = regular.quests.find(q => q.slug === 'shooting-cans');
  const locked = regular.quests.find(q => q.slug === 'first-in-line');
  const {window,get} = await browser(t)('quests/map',{activeQuests:[active.id]});
  await waitForState(() => window.document.querySelector('[data-qm-scope="available"]'),'The map should load its quest filters');
  const row = quest => window.document.querySelector(`[data-qm-quest="${quest.id}"]`);
  assert.equal(get('[data-qm-scope="available"]').getAttribute('aria-pressed'),'true');
  assert.ok(row(tour));
  assert.equal(row(active),null);
  assert.equal(row(locked),null);
  get('[data-qm-scope="active"]').click();
  assert.ok(row(active));
  assert.match(window.location.hash,/scope=active/);
  window.location.hash = '#quests';
  await window.happyDOM.waitUntilComplete();
  window.location.hash = get('[data-quest-tab="map"]').getAttribute('href');
  await window.happyDOM.waitUntilComplete();
  assert.ok(row(tour));
  assert.equal(row(active),null);
  assert.equal(get('[data-qm-scope="available"]').getAttribute('aria-pressed'),'true');
});

test('a mixed sweep opens both playable statuses on the map and excludes locked quests', async t => {
  const {regular} = await gameDataByMode();
  const active = regular.quests.find(q => q.slug === 'shooting-cans');
  const available = regular.quests.find(q => q.slug === 'first-in-line');
  const locked = regular.quests.find(q => q.slug === 'burning-rubber');
  const tour = regular.quests.find(q => q.kind === 'story' && q.name === 'Tour');
  const {window,get} = await browser(t)('quests/sweep',{activeQuests:[active.id],completedObjectives:{[tour.id]:['68c81d6e82b7593afaa638e0']}});
  if (!get('[data-sweep-available]').checked) get('[data-sweep-available]').click();
  get('[data-sweep-map]').click();
  await waitForState(() => window.document.querySelector('[data-qm-select="map"]'),'Mixed sweep should open its recommended map');
  assert.equal(get('[data-qm-scope="playable"]').getAttribute('aria-pressed'),'true');
  assert.ok(get(`[data-qm-quest="${active.id}"]`));
  assert.ok(get(`[data-qm-quest="${available.id}"]`));
  assert.equal(window.document.querySelector(`[data-qm-quest="${locked.id}"]`),null);
});

test('browser history restores maps and floors independently of camera actions',async t => {
  const page = await browser(t)('quests/map?map=customs&scope=available');
  const {window,get} = page;
  const location = '[data-qm-select="map"]', floor = '[data-qm-select="floor"]';
  await waitForState(() => window.document.querySelector(location),'Map should load');
  const initial = get(location).value;
  const ground = [...get(location).options].find(option => option.textContent === 'Ground Zero').value;
  const initialHistory = window.history.length;
  selectField(page,location,ground);
  const base = get(floor).value;
  selectField(page,floor,'2nd-floor');
  get('[data-qm-camera="in"]').click();
  assert.equal(window.history.length,initialHistory + 2);
  window.history.back();
  await waitForState(() => get(floor).value === base,'Back restores the previous floor');
  assert.equal(get(location).value,ground);
  window.history.back();
  await waitForState(() => get(location).value === initial,'Back restores the previous map');
  window.history.forward();
  await waitForState(() => get(location).value === ground,'Forward restores the chosen map');
  window.history.forward();
  await waitForState(() => get(floor).value === '2nd-floor','Forward restores its floor');
});

test('a bookmarked untracked quest opens on its saved map after reload', async t => {
  const shoreline = JSON.parse(atlas).maps.find(map => map.slug === 'shoreline');
  const quest = shoreline.locations[0].questId;
  const route = 'maps?' + new URLSearchParams({map:'shoreline',quest,scope:'all'});
  const load = browser(t);
  const first = await load(route, {trackedQuests:[]});
  await waitForState(() => first.window.document.querySelector('.qm-canvas'),'The bookmarked map should finish loading');
  assert.match(first.get('.qm-canvas').getAttribute('aria-label'), /^Shoreline quest map/);
  assert.equal(first.get('[data-qm-select="map"] option[selected]').value, shoreline.id);
  assert.equal(first.get('[data-qm-select="quest"] option[selected]').value, quest);
  assert.equal(first.get('[data-qm-scope="all"]').getAttribute('aria-pressed'),'true');
  const again = await load(first.window.location.hash.slice(1),{trackedQuests:[]});
  await waitForState(() => again.window.document.querySelector('.qm-canvas'),'The saved map should finish reloading');
  assert.equal(again.get('[data-qm-select="quest"] option[selected]').value,quest);
});

test('quest lists and recorded objectives follow each character, including after reload', async t => {
  const data = await gameDataByMode();
  const load = browser(t);
  const page = await load('quests/side');
  const firstInLine = data.regular.quests.find(quest => quest.name === 'First in Line');
  const quest = firstInLine.id;
  const objective = firstInLine.objectives[0].id;
  function checkbox(current) {
    setQuestFilter(current, 'scope', 'all');
    searchQuests(current, firstInLine.name);
    current.get(`[data-quest-select="${quest}"]`).click();
    return current.get(`[data-quest="${quest}"][data-objective="${objective}"]`);
  }
  async function changeCharacter(mode) {
    // Happy DOM queues a hashchange after pushState. Let it settle before changing mode.
    await new Promise(resolve => page.window.setTimeout(resolve));
    selectMode(page, mode);
    await waitForState(
      () => page.window.document.querySelector('[data-quest-total]')?.textContent === String(sideTasks(data[mode]).length),
      `Expected the bundled ${mode} quest list`
    );
    assert.equal(page.window.location.hash, '#quests/side?quest=' + quest);
    assert.equal(page.window.localStorage.getItem(modeKey), mode);
  }

  checkbox(page).click();
  assert.ok(page.profile().completedObjectives[quest].includes(objective));
  await changeCharacter('pve');
  assert.equal(checkbox(page).checked, false);
  page.get(`[data-complete="${quest}"]`).click();
  const pveProfile = JSON.parse(page.window.localStorage.getItem(profileKey + '.pve'));
  assert.ok(pveProfile.completedQuests.includes(quest));
  await changeCharacter('regular');
  assert.equal(checkbox(page).checked, true);
  assert.ok(!page.profile().completedQuests.includes(quest));
  await changeCharacter('pve');

  const reloaded = await load('quests/side', undefined, page.window.localStorage);
  assert.equal(reloaded.get('[data-mode-select]').value, 'pve');
  assert.equal(reloaded.get('[data-quest-total]').textContent, String(sideTasks(data.pve).length));
  setQuestFilter(reloaded, 'scope', 'completed');
  assert.ok(reloaded.get(`[data-quest-select="${quest}"]`));
});

test('Flea targets persist, match the observed ask, and can be changed or cleared in the watchlist and item sheet',async t=>{
  const data=await gameDataByMode();
  const bolts=data.regular.items.find(item=>item.slug==='bolts');
  t.mock.method(Date,'now',()=>Date.parse(bolts.updatedAt)+3*3600000);
  const load=browser(t);
  let page=await load('market',{level:42,watchlist:[bolts.id]});
  const watchOnly=()=>{
    const button=page.get('[data-ec-toggle="watched"]');
    if(button.getAttribute('aria-pressed')!=='true') button.click();
  };
  const submit=(container,value)=>{
    const form=page.get(container+' [data-ec-target-form="'+bolts.id+'"]');
    form.closest('details').open=true;
    form.elements.price.value=String(value);
    form.dispatchEvent(new page.window.Event('submit',{bubbles:true,cancelable:true}));
  };
  watchOnly();
  submit('main',bolts.price);
  await waitForState(()=>page.profile().watchTargets?.[bolts.id]===bolts.price,'target saved');
  assert.match(page.get('main .ec-target-reading').textContent,/Met at scan.*3h ago/);
  page.get('[data-ec-toggle="metOnly"]').click();
  assert.ok(page.get('[data-ec-item="'+bolts.id+'"]'));
  submit('main',bolts.price-1);
  await waitForState(()=>page.get('[data-ec-results]').textContent.includes('No matching buy targets'),'filter updated');
  page.get('[data-ec-toggle="metOnly"]').click();
  assert.match(page.get('.ec-target-reading').textContent,/Above target/);
  page=await load('market',null,page.window.localStorage);
  watchOnly();
  assert.equal(page.get('main [data-ec-target-form] input').valueAsNumber,bolts.price-1);
  page.get('[data-ec-item="'+bolts.id+'"]').click();
  page.get('dialog [data-ec-clear-target]').click();
  await waitForState(()=>!page.profile().watchTargets?.[bolts.id],'target cleared');
  assert.deepEqual(page.profile().watchlist,[bolts.id]);
  submit('dialog',bolts.price+1);
  await waitForState(()=>page.profile().watchTargets?.[bolts.id]===bolts.price+1,'item sheet saved');
  page.get('dialog [data-econ-watch="'+bolts.id+'"]').click();
  await waitForState(()=>!page.profile().watchlist.includes(bolts.id),'unstarred');
  assert.equal(page.profile().watchTargets[bolts.id],bolts.price+1);
  page.get('[data-dismiss]').click();
  const restricted=data.regular.items.find(item=>item.types.includes('noFlea'));
  page=await load('market',{level:42,watchlist:[restricted.id],watchTargets:{[restricted.id]:1000}});
  watchOnly();
  assert.match(page.get('.ec-target-reading').textContent,/Flea unavailable/);
  page.get('main [data-ec-clear-target]').click();
  await waitForState(()=>!page.profile().watchTargets?.[restricted.id],'removed target for an item now restricted');
  page.get('[data-ec-toggle="watched"]').click();
});

test('flea quotes switch in place and each mode keeps its own watchlist', async t => {
  const data = await gameDataByMode();
  const season = data.seasonal.source.season;
  t.mock.method(Date, 'now', () => Math.floor((season.start + season.end) / 2));
  const page = await browser(t)('market', { watchlist: [] });
  const gpu = data.regular.items.find(item => item.slug === 'graphics-card');
  const query = () => {
    const input = page.get('[data-ec-query]');
    input.value = gpu.name;
    input.dispatchEvent(new page.window.Event('input', { bubbles: true }));
  };
  const expectedQuote = mode => {
    const item = data[mode].items.find(item => item.id === gpu.id);
    return '₽' + item.price.toLocaleString('en-US');
  };
  const price = () => page.window.document.querySelector(`[data-ec-item="${gpu.id}"]`)
    ?.closest('tr')?.querySelector('[data-label="Latest flea low"]')?.textContent;
  const star = () => page.get(`[data-econ-watch="${gpu.id}"]`);
  query();
  assert.equal(price(), expectedQuote('regular'));
  assert.equal(star().getAttribute('aria-pressed'), 'false');
  for (const mode of ['pve', 'seasonal', 'regular']) {
    selectMode(page, mode);
    await waitForState(() => {
      if (!page.window.document.querySelector('[data-ec-query]')) return false;
      if (page.get('[data-ec-query]').value !== gpu.name) query();
      return price() === expectedQuote(mode);
    }, `Expected the ${mode} flea quote`);
    assert.equal(page.window.location.hash, '#market');
    assert.equal(page.window.localStorage.getItem(modeKey), mode);
    if (mode === 'regular') {
      assert.equal(star().getAttribute('aria-pressed'), 'false');
    } else {
      assert.equal(star().getAttribute('aria-pressed'), 'false');
      star().click();
      assert.equal(star().getAttribute('aria-pressed'), 'true');
      const suffix = mode === 'seasonal' ? `${mode}.${data.seasonal.source.season.id}` : mode;
      const saved = JSON.parse(page.window.localStorage.getItem(profileKey + '.' + suffix));
      assert.ok(saved.watchlist.includes(gpu.id));
    }
  }
});

test('a late PvE snapshot cannot replace a newer Seasonal selection', async t => {
  const data = await gameDataByMode();
  const requested = Promise.withResolvers();
  const release = Promise.withResolvers();
  const consumed = Promise.withResolvers();
  const readJSON = Response.prototype.json;
  t.mock.method(Response.prototype, 'json', async function () {
    const result = await readJSON.call(this);
    if (result?.source?.mode === 'pve') consumed.resolve();
    return result;
  });
  const page = await browser(t, async (url, options) => {
    if (url === '/data/snapshot-pve.json.gz') {
      requested.resolve();
      options?.signal?.addEventListener('abort', () => consumed.resolve(), { once: true });
      await release.promise;
    }
    return fetchFixture(url);
  })('quests/side');
  const count = () => page.window.document.querySelector('[data-quest-total]')?.textContent;
  selectMode(page, 'pve');
  await requested.promise;
  selectMode(page, 'seasonal');
  await waitForState(() => count() === String(sideTasks(data.seasonal).length), 'Seasonal quests should display while PvE is still loading');
  release.resolve();
  await consumed.promise;
  await nextTurn();

  assert.equal(page.get('[data-mode-select]').value, 'seasonal');
  assert.equal(page.window.localStorage.getItem(modeKey), 'seasonal');
  assert.equal(count(), String(sideTasks(data.seasonal).length));
  assert.equal(page.window.location.hash, '#quests/side');
});

test('an ended season stays browsable offline and archived profiles cannot be edited', async t => {
  const { seasonal } = await gameDataByMode();
  const season = seasonal.source.season;
  t.mock.method(Date, 'now', () => season.end + 1);
  const page = await browser(t,fetchFixture,{deferSetup:false})('quests/side',{faction:'USEC',edition:'standard'});
  const quest = seasonal.quests.find(row => row.name === 'First in Line');
  const offering = seasonal.items.find(row => row.slug === 'sas-drive');
  const key = `${profileKey}.seasonal.${season.id}`;
  const archived = JSON.stringify({
    trackedQuests: [quest.id], skillLevels: { Endurance: 2 }, cultistSlots: [offering.id], watchlist: [], hideoutLevels:{[workbenchId]:1}
  });
  page.window.localStorage.setItem(key, archived);
  selectMode(page, 'seasonal');
  await waitForState(() => page.window.document.querySelector('[data-refresh-mode]'), 'Expected the archived season refresh control');

  assert.equal(page.window.document.querySelector(setupSelector),null);
  const writes = page.writes.mock.callCount();
  const assertDisabled = selector => {
    const control = page.get(selector);
    assert.ok(control.disabled, `Archived control should be disabled: ${selector}`);
    control.click();
  };
  const browse = async route => {
    page.window.location.hash = route;
    await page.window.happyDOM.waitUntilComplete();
  };
  setQuestFilter(page, 'scope', 'tracked');
  searchQuests(page, quest.name);
  page.get(`[data-quest-select="${quest.id}"]`).click();
  assertDisabled(`[data-track="${quest.id}"]`);
  assertDisabled('[data-objective]');
  assertDisabled(`[data-complete="${quest.id}"]`);
  assert.equal(page.get('[data-search]').disabled, false);

  await browse('skills');
  page.get('[data-scope="started"]').click();
  const skill = page.get('[data-expand="Endurance"]');
  if (skill.getAttribute('aria-expanded') === 'false') skill.click();
  assertDisabled('[data-skill-level="Endurance"]');
  assertDisabled('[data-step="-1"]');
  assertDisabled('[data-step="1"]');

  await browse('hideout?station=' + workbenchId);
  assert.equal(page.get(workbenchLevel).value,'1');
  assertDisabled(workbenchLevel);
  selectField(page,workbenchLevel,'2');
  await browse('items');
  assertDisabled('main [data-econ-watch]');
  page.get('main [data-ec-item]').click();
  assertDisabled('dialog [data-econ-watch]');
  page.get('[data-dismiss]').click();
  await browse('cultist');
  assertDisabled('[data-ec-add]');
  assertDisabled('[data-ec-remove]');
  assertDisabled('[data-ec-use]');
  assert.equal(page.get('[data-ec-filter="target"]').disabled, false);

  assert.equal(page.window.localStorage.getItem(key), archived);
  assert.equal(page.writes.mock.callCount(), writes);
});

test('side completion checks optional steps on reload, and older completion records can be reopened one step at a time', async t => {
  const {regular} = await gameDataByMode();
  const quest = sideTasks(regular).find(q => q.name === 'Saving the Mole');
  const optional = quest.objectives.find(step => step.optional);
  assert.ok(optional);
  const load = browser(t), route = 'quests/side?quest=' + quest.id;
  const step = id => `input[data-quest="${quest.id}"][data-objective="${id}"]`;
  const button = `[data-complete="${quest.id}"]`;
  const expected = quest.objectives.map(o => o.id);
  const allChecked = view => expected.every(id => view.get(step(id)).checked);
  const page = await load(route);
  page.get(button).click();
  assert.ok(allChecked(page));
  assert.deepEqual(new Set(page.profile().completedObjectives[quest.id]),new Set(expected));
  const restored = await load(route,undefined,page.window.localStorage);
  assert.ok(allChecked(restored));
  assert.equal(restored.get('.q-objective-section progress').value,expected.length);

  const legacy = {completedQuests:[quest.id],questCompletedAt:{[quest.id]:100},
    questLogReceipts:{[quest.id]:{time:100,status:'completed',owned:true}}};
  const old = await load(route,legacy);
  assert.ok(allChecked(old));
  old.get(step(optional.id)).click();
  const corrected = old.profile();
  assert.ok(corrected.activeQuests.includes(quest.id));
  assert.ok(corrected.trackedQuests.includes(quest.id));
  assert.ok(!corrected.completedQuests.includes(quest.id));
  assert.equal(corrected.questCompletedAt[quest.id],undefined);
  assert.equal(corrected.questLogReceipts[quest.id].owned,false);
  assert.deepEqual(new Set(corrected.completedObjectives[quest.id]),new Set(expected.filter(id => id !== optional.id)));
  const reread = await load(route,undefined,old.window.localStorage);
  for (const id of expected) assert.equal(reread.get(step(id)).checked,id !== optional.id);

  const sparse = await load(route,{...legacy,completedObjectives:{[quest.id]:['older-objective']}});
  sparse.get(button).click();
  assert.ok(sparse.profile().activeQuests.includes(quest.id));
  assert.ok(allChecked(sparse));
  assert.deepEqual(new Set(sparse.profile().completedObjectives[quest.id]),new Set([...expected,'older-objective']));
});

test('the journal counts every current side objective on previously completed quests', async t => {
  const { regular } = await gameDataByMode();
  const finished = sideTasks(regular).find(quest => quest.objectives.some(obj => obj.optional) && quest.objectives.some(obj => !obj.optional));
  const partial = sideTasks(regular).find(quest => quest.id !== finished.id && quest.objectives.length);
  const known = partial.objectives[0].id;
  const page = await browser(t)('dashboard', {
    completedQuests: [finished.id, 'retired-id'],
    completedObjectives: { [partial.id]: [known, known, 'retired-objective'] },
  });
  const stat = label => Array.from(page.window.document.querySelectorAll('.record-stats dt'))
    .find(el => el.textContent === label).nextElementSibling.textContent.trim();
  assert.equal(stat('Side tasks completed'), `1 / ${sideTasks(regular).length.toLocaleString('en-US')}`);
  const subtasks = sideTasks(regular).reduce((count, quest) => count + quest.objectives.length, 0);
  assert.equal(stat('Side subtasks done'), `${finished.objectives.length + 1} / ${subtasks.toLocaleString('en-US')}`);
  assert.ok(Number(stat('Available side tasks')) > 0);
});

test('level and faction can be set from the journal and are restored per character', async t => {
  const load = browser(t);
  const page = await load('dashboard', {level: 1000, faction: 'Scav'});
  const levelStat = p => p.get('.record-stats dd').textContent.trim();
  assert.equal(levelStat(page), '1');
  assert.match(page.get('.record-title').textContent, /All factions/);
  page.get('.record-edit[data-overlay="profile"]').click();
  page.get('#profile-form [name="level"]').value = '37';
  page.get('#profile-form [name="faction"]').value = 'BEAR';
  // Save an edit made elsewhere while this dialog was open.
  page.window.localStorage.setItem(profileKey, JSON.stringify({name:'Other tab', confirmedGates:['boreas']}));
  page.get('#profile-form [type="submit"]').click();
  assert.equal(levelStat(page), '37');
  assert.match(page.get('.record-title').textContent, /PvP · BEAR/);
  assert.equal(page.profile().name, 'Other tab');
  assert.deepEqual(page.profile().confirmedGates, ['boreas']);
  selectMode(page, 'pve');
  await waitForState(() => page.window.document.querySelector('.record-title')?.textContent.includes('PvE'), 'Expected the PvE record');
  assert.equal(levelStat(page), '1');
  assert.match(page.get('.record-title').textContent, /All factions/);
  selectMode(page, 'regular');
  await waitForState(() => page.window.document.querySelector('.record-stats dd')?.textContent.includes('37'), 'Expected the saved PvP character');
  const reload = await load('dashboard', page.profile());
  assert.equal(levelStat(reload), '37');
  assert.match(reload.get('.record-title').textContent, /PvP · BEAR/);
});

test('setting a trader record from a quest updates other quests and survives a reload', async t => {
  const load = browser(t);
  const page = await load('quests/side', {level:50,faction:'USEC',edition:'standard'});
  const select = (p, name) => {
    setQuestFilter(p, 'scope', 'all');
    searchQuests(p, name);
    p.get('[data-quest-select]').click();
  };
  select(page, 'Regulated Materials');
  const link = page.get('[data-trader-profile][data-trader-metric="level"]');
  const prapor = link.dataset.traderProfile;
  link.click();
  const level = page.get(`[data-trader-level="${prapor}"]`);
  assert.ok(level.closest('details').open);
  level.value = '3';
  const reputation = page.get(`[data-trader-standing="${fenceId}"]`);
  const trader = fenceId;
  reputation.value = '-1';
  page.get('#profile-form [type="submit"]').click();
  assert.equal(page.profile().traderLevels[prapor], 3);
  assert.equal(page.profile().traderStanding[trader], -1);
  const result = (p, metric) => p.get(`[data-trader-metric="${metric}"]`).closest('li').querySelector('.q-condition-state').textContent.trim();
  assert.equal(result(page, 'level'), 'Unmet');
  select(page, 'Ice Cream Cones');
  assert.equal(result(page, 'level'), 'Met');
  const reloaded = await load('quests/side', page.profile());
  select(reloaded, 'Compensation for Damage - Trust');
  assert.equal(result(reloaded, 'reputation'), 'Unmet');
  select(reloaded, 'Compensation for Damage - Wager');
  assert.equal(result(reloaded, 'reputation'), 'Met');
  reloaded.get('[data-trader-metric="reputation"]').click();
  reloaded.get(`[data-trader-standing="${trader}"]`).value = '';
  reloaded.get('#profile-form [type="submit"]').click();
  assert.equal(result(reloaded, 'reputation'), 'Unmet');
  assert.equal(reloaded.profile().traderStanding[fenceId],undefined);
  assert.equal(reloaded.profile().traderLevels[prapor], 3);
  reloaded.get('[data-trader-metric="reputation"]').click();
  const restored = reloaded.get(`[data-trader-standing="${fenceId}"]`);
  assert.equal(restored.value,'0');
  selectField(reloaded,'#profile-form [name="edition"]','unheard');
  assert.equal(restored.valueAsNumber,0.5);
  assert.doesNotMatch(reloaded.get('#profile-form').textContent,/starting (?:trader )?(?:standing|value)/i);
  restored.value = '0.75';
  reloaded.get('#profile-form [type="submit"]').click();
  assert.equal(reloaded.profile().traderStanding[fenceId],0.75);
  reloaded.get('[data-trader-metric="reputation"]').click();
  const override = reloaded.get(`[data-trader-standing="${fenceId}"]`);
  selectField(reloaded,'#profile-form [name="edition"]','edge-of-darkness');
  assert.equal(override.value,'0.75');
  override.value = '0';
  reloaded.get('#profile-form [type="submit"]').click();
  assert.equal(reloaded.profile().traderStanding[fenceId],0);
  reloaded.get('[data-trader-metric="reputation"]').click();
  const manualZero = reloaded.get(`[data-trader-standing="${fenceId}"]`);
  assert.equal(manualZero.valueAsNumber,0);
  selectField(reloaded,'#profile-form [name="edition"]','unheard');
  assert.equal(manualZero.valueAsNumber,0);
  manualZero.value = '';
  reloaded.get('#profile-form [type="submit"]').click();
  assert.equal(reloaded.profile().traderStanding[fenceId],undefined);
  reloaded.get('[data-trader-metric="reputation"]').click();
  assert.equal(reloaded.get(`[data-trader-standing="${fenceId}"]`).valueAsNumber,0.5);
});

test('the journal and global search open the correct task category across navigation and reload', async t => {
  const load = browser(t);
  const page = await load('dashboard');
  const storyLink = page.get('.record-story');
  assert.match(storyLink.textContent, /0 \/ 10 complete/);
  page.window.location.hash = storyLink.hash;
  await page.window.happyDOM.waitUntilComplete();
  assert.equal(page.get('[data-quest-tab="storyline"]').getAttribute('aria-current'), 'page');
  const openResult = async (term, label) => {
    globalSearch(page,term);
    const result = page.get('dialog [data-kind="Quest"]');
    assert.equal(result.querySelector('small').textContent, label);
    result.click();
    await page.window.happyDOM.waitUntilComplete();
    assert.equal(page.get('.q-dossier h2').textContent, term);
  };
  await openResult('A Wedge Between Us', 'Side task');
  assert.equal(page.get('[data-quest-tab="side"]').getAttribute('aria-current'), 'page');
  await openResult('Boreas', 'Story chapter');
  assert.equal(page.window.location.hash.split('?')[0], '#quests/storyline');
  page.get('.q-dossier [data-complete]').click();
  assert.equal(page.get('.q-dossier input[data-objective]').checked, false);
  selectMode(page, 'pve');
  await waitForState(() => page.window.document.title.includes('PvE') && page.window.document.querySelector('[data-quest-tab="storyline"]')?.getAttribute('aria-current') === 'page', 'Expected the PvE Story tasks view');
  assert.equal(page.window.location.hash.split('?')[0], '#quests/storyline');
  selectMode(page, 'regular');
  await waitForState(() => page.window.document.title.includes('PvP') && page.window.document.querySelector('.q-dossier-head .q-status')?.textContent.trim() === 'Completed', 'Expected the saved PvP chapter');
  page.window.location.hash = 'dashboard';
  await page.window.happyDOM.waitUntilComplete();
  assert.match(page.get('.record-story').textContent, /1 \/ 10 complete/);
  const reloaded = await load('quests?kind=side', page.profile());
  assert.equal(reloaded.get('[data-quest-tab="side"]').getAttribute('aria-current'), 'page');
  reloaded.window.location.hash = 'quests?kind=story';
  await reloaded.window.happyDOM.waitUntilComplete();
  assert.equal(reloaded.get('[data-quest-tab="storyline"]').getAttribute('aria-current'), 'page');
});

test('quest workspace connects trader goals, dossiers, the sweep map and item sources', async t => {
  const {regular} = await gameDataByMode();
  const shootingCans = regular.quests.find(q => q.slug === 'shooting-cans');
  const page = await browser(t)('quests',{activeQuests:[shootingCans.id]});
  const {get,window} = page;
  const visit = async tab => {
    window.location.hash = get(`[data-quest-tab="${tab}"]`).getAttribute('href');
    await window.happyDOM.waitUntilComplete();
    assert.equal(get(`[data-quest-tab="${tab}"]`).getAttribute('aria-current'),'page');
  };
  const filter = (selector,value,event='change') => {
    const el = get(selector);
    el.value = value;
    el.dispatchEvent(new window.Event(event,{bubbles:true}));
  };
  const tabs = [...window.document.querySelectorAll('nav[aria-label="Quest tools"] a')].map(link => link.dataset.questTab);
  assert.deepEqual(tabs, ['overview','storyline','side','map','keyring','sweep','unlock','events']);
  assert.equal(window.document.querySelector('[data-nav="builds"]'),null);
  assert.equal(get('.brand').textContent.trim(),'Mayotarkov');
  assert.equal(get('[data-quest-tab="unlock"]').getAttribute('href'),'#quests/unlock');
  assert.equal(window.document.querySelector('[data-quest-tab="items"]'),null);
  assert.equal(window.document.querySelector('[data-nav="maps"]'),null);
  for (const [goal,tasks] of [['kappa',12],['kappa-options',29],['lightkeeper',9]]) {
    setQuestChoices(window.document,'goal',goal);
    assert.match(get('.to-results-head [role="status"]').textContent,new RegExp('^'+tasks+' tasks'));
  }
  const group = get('[data-to-trader="Mechanic"]');
  if (group.getAttribute('aria-expanded') === 'false') group.click();
  const offer = get('[data-to-quest]');
  const id = offer.dataset.toQuest;
  offer.click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(window.location.hash,'#quests/side?quest='+id);
  assert.match(get('.q-dossier-head').textContent,/Lightkeeper/i);
  await visit('sweep');
  get('[data-sweep-available]').click();
  assert.equal(get('[data-sweep-map]').dataset.sweepMap,'Ground Zero');
  get('[data-sweep-map]').click();
  await waitForState(() => window.document.querySelector('[data-qm-select="map"] option[selected]')?.textContent.includes('Ground Zero'),'Sweep should open its recommended map');
  assert.equal(get('[data-qm-scope="active"]').getAttribute('aria-pressed'),'true');
  assert.ok(get(`[data-qm-quest="${shootingCans.id}"]`));
  get('[data-nav="needed-items"]').click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(get('[data-nav="needed-items"]').getAttribute('aria-current'),'page');
  filter('[data-ni-filter="kind"]','side');
  filter('[data-ni-filter="search"]','Salewa','input');
  get('[data-ni-expand]').click();
  get('[data-ni-item]').click();
  assert.match(get('dialog[open]').textContent,/Salewa/i);
  get('[data-dismiss]').click();
  const list = get('[data-ni-quest-list]');
  assert.equal(list.open,false);
  assert.match(list.querySelector('summary').textContent,/\d+ quests?/);
  list.querySelector('summary').click();
  assert.equal(list.open,true);
  const source = get('[data-ni-quest]');
  const sourceId = source.dataset.niQuest;
  source.click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(new URLSearchParams(window.location.hash.split('?')[1]).get('quest'),sourceId);
  assert.equal(get(`[data-quest-select="${sourceId}"]`).getAttribute('aria-current'),'true');
});

test('prestige and Edge of Darkness are optional and persist for the correct character', async t => {
  const page = await browser(t)('quests/side');
  const edit = () => page.get('[data-overlay="profile"]').click();
  const set = (field,value) => { page.get('#profile-form [name="' + field + '"]').value = value; };
  const submit = () => page.get('#profile-form [type="submit"]').click();
  edit();
  assert.equal(page.get('[name="prestige"]').value,'');
  assert.equal(page.get('[name="eodEntitlement"]').value,'');
  set('prestige','0'); set('eodEntitlement','no'); submit();
  assert.equal(page.profile().prestige,0);
  assert.equal(page.profile().eodEntitlement,false);
  setQuestFilter(page,'scope','all');
  searchQuests(page,'Quality Standard');
  page.get('[data-quest-select]').click();
  page.get('[data-character-field="eodEntitlement"]').click();
  assert.equal(page.window.document.activeElement,page.get('[name="eodEntitlement"]'));
  set('eodEntitlement','yes'); set('prestige','2'); submit();
  assert.equal(page.profile().eodEntitlement,true);
  await new Promise(resolve => page.window.setTimeout(resolve));
  selectMode(page,'pve');
  await waitForState(() => page.window.document.title.includes('PvE') && page.window.document.querySelector('.q-filters'),'Expected PvE quest catalogue');
  edit();
  assert.equal(page.get('[name="prestige"]').value,'');
  assert.equal(page.get('[name="eodEntitlement"]').value,'');
  page.get('[data-dismiss]').click();
  selectMode(page,'regular');
  await waitForState(() => page.window.document.title.includes('PvP') && page.window.document.querySelector('.q-filters'),'Expected PvP quest catalogue');
  edit();
  assert.equal(page.get('[name="prestige"]').value,'2');
  assert.equal(page.get('[name="eodEntitlement"]').value,'yes');
  set('prestige',''); set('eodEntitlement',''); submit();
  assert.equal(page.profile().prestige,null);
  assert.equal(page.profile().eodEntitlement,null);
});

test('a Kappa progression option links to the qualifying group and follows recorded progress', async t => {
  const {regular} = await gameDataByMode();
  const option = regular.quests.find(q => q.slug === 'acquaintance');
  const target = regular.quests.find(q => q.slug === 'the-tarkov-shooter-part-1');
  const page = await browser(t)('quests/side?quest='+option.id,{completedQuests:[option.id]});
  assert.ok(page.get('.q-dossier-head .q-goal-kappa-options'));
  const parent = page.get(`.q-kappa-links [data-req="${target.id}"]`);
  assert.match(parent.closest('.q-kappa-links').textContent,/3 of/);
  parent.click();
  await page.window.happyDOM.waitUntilComplete();
  const details = page.get('.q-dossier .q-qualifying');
  assert.match(details.querySelector('summary').textContent,/1 \/ 3 credits/);
  details.querySelector('summary').click();
  assert.ok(details.open);
  assert.match(details.querySelector(`[data-req="${option.id}"]`).closest('li').textContent,/completed/);
  details.querySelector(`[data-req="${option.id}"]`).click();
  await page.window.happyDOM.waitUntilComplete();
  assert.equal(page.window.location.hash,'#quests/side?quest='+option.id);
});

test('shared map links show quests and extracts together, preserve the operator filter and retire old layer URLs', async t => {
  const load = browser(t);
  const page = await load('quests/map?map=factory&layer=extracts&faction=pmc&scope=all');
  await waitForState(() => page.window.document.querySelector('.qm-extract-directory[open]'),'The old extract link should expand the extract directory');
  const params = p => new URLSearchParams(p.window.location.hash.split('?')[1]);
  assert.equal(params(page).has('layer'),false);
  assert.equal(page.get('[data-qm-select="faction"]').value,'pmc');
  assert.match(page.get('.qm-reference-list').textContent,/Cellars/i);
  assert.ok(page.get('[data-qm-ref-pin]'));
  assert.ok(page.get('[data-qm-pin],[data-qm-other-floor],[data-qm-area]'));
  selectField(page,'[data-qm-select="faction"]','scav');
  assert.equal(params(page).get('faction'),'scav',page.window.location.hash);
  const reloaded = await load(page.window.location.hash.slice(1),undefined,page.window.localStorage);
  await waitForState(() => reloaded.window.document.querySelector('.qm-extract-directory'),'The shared map should reload');
  assert.equal(reloaded.get('[data-qm-select="faction"]').value,'scav');
  assert.equal(params(reloaded).get('faction'),'scav');
  assert.equal(params(reloaded).get('scope'),'all');
  reloaded.window.location.hash = '#quests/map?map=customs&layer=locks&scope=all';
  await waitForState(() => params(reloaded).get('map') === 'customs' && !params(reloaded).has('layer'),'The old lock link should open the requested map');
  assert.ok(reloaded.get('[data-qm-ref-pin]'));
  assert.ok(reloaded.get('[data-qm-select="quest"] option[value]:not([value=""])'));
  assert.equal(reloaded.window.document.querySelector('[data-qm-layer],.qm-locks-pin'),null);
});

test('global search opens an archived event dossier, restores its deep link and respects seasonal coverage',async t => {
  t.mock.method(Date,'now',() => Date.UTC(2026,11,4,12));
  const load = browser(t);
  const title = 'Wrench and Waterboarding';
  const id = 'tarkovhead:quest-cms-36';
  const eventId = 'blackout-2026';
  const page = await load('dashboard',{trackedQuests:[id]});
  const visit = async (current,href) => {
    current.window.location.hash = href;
    await current.window.happyDOM.waitUntilComplete();
  };
  const result = 'dialog [data-kind="Quest"][data-result="' + id + '"]';
  const dossier = '[data-ev-task="' + id + '"]';
  const assertDossier = current => {
    assert.equal(current.get('[data-quest-tab="events"]').getAttribute('aria-current'),'page');
    assert.equal(current.get('.ev-file-head h3').textContent,'Blackout');
    assert.equal(current.get('.ev-file-head .ev-status').textContent,'Archived');
    assert.ok(current.get(dossier).open);
    assert.equal(current.get(dossier + ' summary strong').textContent,title);
    assert.equal(current.window.document.querySelector(dossier + ' [data-ev-action]'),null);
  };

  globalSearch(page,title);
  assert.equal(page.get(result + ' small').textContent,'Event task');
  page.get(result).click();
  await page.window.happyDOM.waitUntilComplete();
  const link = page.window.location.hash;
  assert.equal(link.split('?')[0],'#quests/events');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(link.split('?')[1])),{event:eventId,quest:id});
  assertDossier(page);
  const restored = await load(link.slice(1),undefined,page.window.localStorage);
  assertDossier(restored);

  await visit(restored,restored.get('[data-quest-tab="side"]').hash);
  setQuestFilter(restored,'scope','all');
  searchQuests(restored,title);
  assert.match(restored.get('.q-empty').textContent,/No tasks match/);
  assert.equal(restored.window.document.querySelector('[data-quest-select="' + id + '"]'),null);
  searchQuests(restored,'');
  await visit(restored,restored.get('[data-quest-tab="overview"]').hash);
  const query = restored.get('[data-to-search]');
  query.value = title;
  query.dispatchEvent(new restored.window.Event('input',{bubbles:true}));
  assert.match(restored.get('.to-results-head [role="status"]').textContent,/No matching tasks/);
  query.value = '';
  query.dispatchEvent(new restored.window.Event('input',{bubbles:true}));

  await visit(restored,link);
  selectMode(restored,'seasonal');
  await waitForState(() => restored.window.document.querySelector('.event-journal .ev-note[role="status"]'),
    'The Blackout deep link should explain it is unavailable in Seasonal');
  assert.equal(restored.window.document.querySelector(dossier),null);
  assert.equal(restored.window.document.querySelector('.ev-index a[href*="blackout-2026"]'),null);
  globalSearch(restored,title);
  assert.equal(restored.window.document.querySelector(result),null);
  globalSearch(restored,'Halloween: Rumors');
  assert.equal(restored.get('dialog [data-result="6aba40a15ef26da1360746b8"] small').textContent,'Event task');
});

test('the tool palette groups destinations and supports keyboard navigation to Stonks',async t => {
  const page = await browser(t)('dashboard');
  const {get,window} = page;
  globalSearch(page,'');
  const dialog = get('dialog[open]');
  assert.deepEqual([...dialog.querySelectorAll('.search-group h3')].map(heading=>heading.textContent),
    ['Tools','Journal actions','Quest views']);
  assert.equal(dialog.querySelectorAll('[data-result="quests"]').length,1);
  const key = name => window.document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown',{key:name,bubbles:true}));
  const search = get('dialog input');
  key('ArrowDown');
  assert.equal(window.document.activeElement,dialog.querySelector('[data-result]'));
  key('ArrowUp');
  assert.equal(window.document.activeElement,search);
  globalSearch(page,'Stonks');
  key('Enter');
  await waitForState(() => get('[data-nav="stonks"]').getAttribute('aria-current') === 'page','Stonks opens from search');
  assert.match(get('main h1').textContent,/Stonks/i);
  selectMode(page,'pve');
  await waitForState(() => window.document.title.includes('PvE') && window.document.querySelector('main h1')?.textContent === 'Stonks','PvE Stonks loads');
  assert.equal(get('[data-nav="stonks"]').getAttribute('aria-current'),'page');
  assert.match(get('main h1').textContent,/Stonks/i);
});

test('a failed background refresh labels the open Stonks view as offline',async t => {
  let releaseRefresh;
  const gate = new Promise(resolve => { releaseRefresh = resolve; });
  const page = await browser(t,async url => {
    if (String(url).startsWith('https://json.tarkov.dev') || url === '/data/skill-reference.json') await gate;
    return fetchFixture(url);
  })('stonks');
  assert.match(page.get('.st-source').textContent,/Bundled snapshot/);
  page.get('[data-st-locked]').click();
  const quote = page.get('[data-st-expand]');
  quote.click();
  const detailId = quote.getAttribute('aria-controls');
  const sourceId = page.get('#' + detailId + ' a').id;
  page.get('#' + sourceId).focus();
  releaseRefresh();
  await waitForState(() => page.get('.st-source').textContent.includes('Offline snapshot'),'Failed automatic refresh updates the visible quote source');
  assert.equal(page.window.document.querySelector('.st-scan.st-recent'),null);
  assert.equal(page.get('#' + detailId).hidden,false);
  assert.equal(page.window.document.activeElement.id,sourceId);
});

test('Hideout and Needed items have distinct top-level links, search results and reloadable station bookmarks',async t => {
  const load = browser(t);
  const legacyQuery = new URLSearchParams({source:'hideout',station:workbenchId,scope:'next'});
  const page = await load('quests/items?' + legacyQuery);
  const {get,window} = page;
  const toolLink = route => get(`nav[aria-label="Companion tools"] [data-nav="${route}"]`);
  for (const [route,name] of [['hideout','Hideout'],['needed-items','Needed items'],['items','Item database']]) {
    assert.equal(toolLink(route).getAttribute('href'),'#' + route);
    assert.equal(toolLink(route).textContent.trim().toLowerCase(),name.toLowerCase());
  }
  assert.equal(window.location.hash.split('?')[0],'#needed-items');
  const current = new URLSearchParams(window.location.hash.split('?')[1]);
  for (const [key,value] of legacyQuery) assert.equal(current.get(key),value);
  assert.equal(toolLink('needed-items').getAttribute('aria-current'),'page');
  assert.equal(get('[data-ni-filter="kind"]').value,'hideout');
  assert.equal(get('[data-ni-filter="station"]').value,workbenchId);
  assert.equal(get('[data-ni-filter="scope"]').value,'next');

  toolLink('items').click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(toolLink('items').getAttribute('aria-current'),'page');
  assert.ok(get('main [data-ec-item]'));
  globalSearch(page,'Needed items');
  get('dialog [data-kind="Tool"][data-result="needed-items"]').click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(toolLink('needed-items').getAttribute('aria-current'),'page');
  globalSearch(page,'Item database');
  get('dialog [data-kind="Tool"][data-result="items"]').click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(toolLink('items').getAttribute('aria-current'),'page');
  globalSearch(page,'Hideout');
  get('dialog [data-kind="Tool"][data-result="hideout"]').click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(toolLink('hideout').getAttribute('aria-current'),'page');
  globalSearch(page,'Workbench');
  const station = get(`dialog [data-kind="Station"][data-result="${workbenchId}"]`);
  assert.match(station.textContent,/Workbench/);
  station.click();
  await window.happyDOM.waitUntilComplete();
  const link = window.location.hash;
  assert.equal(link.split('?')[0],'#hideout');
  assert.equal(new URLSearchParams(link.split('?')[1]).get('station'),workbenchId);
  assert.ok(get(workbenchLevel));
  const reopened = await load(link.slice(1),undefined,window.localStorage);
  assert.equal(reopened.get('[data-nav="hideout"]').getAttribute('aria-current'),'page');
  assert.ok(reopened.get(workbenchLevel));
});

test('recording a Workbench upgrade changes next-level materials and their linked station in Needed items',async t => {
  const page = await browser(t)('hideout?station=' + workbenchId,{name:'Legacy operator',faction:'USEC',edition:'standard'});
  const {get,window} = page;
  async function nextUpgrade() {
    const link = get(`a[data-ho-needed][href*="station=${workbenchId}"]`);
    link.click();
    await window.happyDOM.waitUntilComplete();
    assert.equal(get('[data-ni-filter="kind"]').value,'hideout');
    assert.equal(get('[data-ni-filter="station"]').value,workbenchId);
    selectField(page,'[data-ni-filter="scope"]','next');
    const search = get('[data-ni-filter="search"]');
    search.value = 'Bolts';
    search.dispatchEvent(new window.Event('input',{bubbles:true}));
    const row = [...window.document.querySelectorAll('[data-ni-expand]')].find(el => el.querySelector('strong')?.textContent === 'Bolts');
    assert.ok(row,'The current Workbench upgrade should list Bolts');
    if (row.getAttribute('aria-expanded') === 'false') row.click();
    return {amount:Number(row.querySelector('.ni-total').textContent),source:get(`.ni-upgrade [data-ni-station="${workbenchId}"]`)};
  }
  assert.equal(get(workbenchLevel).value,'');
  const before = await nextUpgrade();
  assert.equal(before.amount,2);
  assert.match(before.source.closest('.ni-upgrade').textContent,/Level 1/i);
  before.source.click();
  await window.happyDOM.waitUntilComplete();
  const securityId = '5d484fb3654e7600681d9314';
  window.localStorage.setItem(profileKey,JSON.stringify({...page.profile(),hideoutLevels:{[securityId]:2}}));
  selectField(page,workbenchLevel,'1');
  assert.deepEqual(page.profile().hideoutLevels,{[securityId]:2,[workbenchId]:1});
  assert.equal(page.profile().name,'Legacy operator');
  const after = await nextUpgrade();
  assert.equal(after.amount,10);
  assert.match(after.source.closest('.ni-upgrade').textContent,/Level 2/i);
  after.source.click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(get(workbenchLevel).value,'1');
});

test('hideout progress survives reload and stays separate for PvP, PvE and the current season',async t => {
  const {seasonal} = await gameDataByMode();
  const {id,start,end} = seasonal.source.season;
  t.mock.method(Date,'now',() => Math.floor((start + end)/2));
  const load = browser(t);
  const route = 'hideout?station=' + workbenchId;
  const page = await load(route);
  const previousSeason = JSON.stringify({hideoutLevels:{[workbenchId]:2}});
  const previousKey = profileKey + '.seasonal.previous-season';
  page.window.localStorage.setItem(previousKey,previousSeason);
  async function changeMode(current,mode) {
    selectMode(current,mode);
    await waitForState(() => current.window.localStorage.getItem(modeKey) === mode
      && current.window.document.querySelector(workbenchLevel),'Expected the ' + mode + ' Workbench');
  }
  assert.equal(page.get(workbenchLevel).value,'');
  selectField(page,workbenchLevel,'1');
  await changeMode(page,'pve');
  assert.equal(page.get(workbenchLevel).value,'');
  selectField(page,workbenchLevel,'2');
  await changeMode(page,'seasonal');
  assert.equal(page.get(workbenchLevel).value,'');
  selectField(page,workbenchLevel,'3');
  const storage = page.window.localStorage;
  assert.equal(page.profile().hideoutLevels[workbenchId],1);
  assert.equal(JSON.parse(storage.getItem(profileKey + '.pve')).hideoutLevels[workbenchId],2);
  assert.equal(JSON.parse(storage.getItem(profileKey + '.seasonal.' + id)).hideoutLevels[workbenchId],3);
  assert.equal(storage.getItem(previousKey),previousSeason);
  const reloaded = await load(route,undefined,storage);
  assert.equal(reloaded.get(workbenchLevel).value,'3');
  await changeMode(reloaded,'regular');
  assert.equal(reloaded.get(workbenchLevel).value,'1');
  selectField(reloaded,workbenchLevel,'');
  assert.equal(reloaded.profile().hideoutLevels[workbenchId],undefined);
  await changeMode(reloaded,'pve');
  assert.equal(reloaded.get(workbenchLevel).value,'2');
});

const logDay = '2026-09-11';
const logBuild = '1.1.5.0.47242';
const logQuests = {
  first: '657315ddab5a49b71f098853',
  cans: '657315df034d76585f032e01',
  mole: '657315e4a6af4ab4b50f3459',
};

function logsFixture(t) {
  t.mock.method(Date,'now',() => new Date('2026-09-12T12:00:00').getTime());
  const sessions = new Map();
  function directory(name, children) {
    return {name,kind:'directory', async *values() { yield* children.values(); }};
  }
  function session({start = '17-53-50', mode = 'Regular', profile = 'a'.repeat(24)} = {}) {
    const folder = `log_${logDay.replaceAll('-','.')}_${start}_${logBuild}`;
    const files = new Map();
    const prefix = (time,ms = '000') => `${logDay} ${time}.${ms}|${logBuild}|Info|`;
    const application = [
      prefix(start.replaceAll('-',':')) + 'application|Session mode: ' + mode,
      prefix(start.replaceAll('-',':'),'021') + 'application|CompleteSelectedProfile ProfileId:' + profile + ' AccountId:12345678',
    ];
    const notifications = [];
    let nextRead;
    for (const [channel,lines] of [['application',application],['push-notifications',notifications]]) {
      const name = `${logDay}_${start} ${logBuild} ${channel}_000.log`;
      files.set(name,{name,kind:'file',async getFile() {
        if (nextRead) {
          const gate = nextRead;
          nextRead = null;
          gate.started = true;
          await gate.wait;
        }
        const file = new File([lines.join('\n') + '\n'],name,{lastModified:lines.length * 1000});
        Object.defineProperty(file,'webkitRelativePath',{value:`Logs/${folder}/${name}`});
        return file;
      }});
    }
    sessions.set(folder,directory(folder,files));
    return {
      async files() { return Promise.all([...files.values()].map(handle => handle.getFile())); },
      pauseNextRead() {
        const {promise,resolve} = Promise.withResolvers();
        nextRead = {started:false,wait:promise,resume:resolve};
        return nextRead;
      },
      complete(quest,time) {
        const dt = new Date(`${logDay}T${time}`).getTime() / 1000;
        notifications.push(prefix(time) + 'push-notifications|Got notification | ChatMessageReceived',
          JSON.stringify({type:'new_message',message:{type:12,dt,templateId:quest + ' successMessageText',_id:dt.toString(16).padStart(24,'0')}}));
        return dt * 1000;
      },
    };
  }
  return {folder:directory('Logs',sessions),session};
}

const syncOpener = '[data-overlay="log-sync"]';

function openGameLogSync(page) {
  page.get(syncOpener).click();
  assert.ok(page.get('dialog[open] .log-sync'));
}

async function prepareLogPreview(page, pick) {
  openGameLogSync(page);
  await pick();
  await waitForState(() => page.window.document.querySelector('[data-ls-profile] option[value="0"]'),
    'A known profile from the mode’s session should be selectable');
  selectField(page,'[data-ls-profile]','0');
  assert.equal(page.get('[data-ls-since]').value,'2026-09-12');
  assert.ok(page.get('[data-ls-apply]').disabled,'Yesterday’s events require an explicit earlier cutoff');
  selectField(page,'[data-ls-since]',logDay);
  await waitForState(() => page.window.document.querySelector('.ls-rows')?.textContent.includes('First in Line'),
    'The preview should attribute the completion to the selected character');
}

test('Game log sync previews before applying, keeps the recorded quest time, and respects a manual correction after reload',async t => {
  const logs = logsFixture(t);
  const session = logs.session();
  const finishedAt = session.complete(logQuests.first,'18:40:00');
  const character = {edition:'standard',faction:'USEC',activeQuests:[logQuests.cans],hideoutLevels:{[workbenchId]:1}};
  const load = browser(t,fetchFixture,{configureWindow(window) {
    window.showDirectoryPicker = async () => logs.folder;
  }});
  const page = await load('dashboard',character);
  const oldProfile = page.window.localStorage.getItem(profileKey);
  await prepareLogPreview(page,() => page.get('[data-ls-pick]').click());
  assert.equal(page.window.localStorage.getItem(profileKey),oldProfile,'Scanning alone preserves the journal');
  page.get('[data-ls-apply]').click();
  await waitForState(() => page.profile().completedQuests?.includes(logQuests.first),'The reviewed change should be saved');
  assert.equal(page.profile().questCompletedAt[logQuests.first],finishedAt);
  assert.deepEqual(page.profile().activeQuests,[logQuests.cans]);
  assert.ok(page.profile().raidReport.changes.some(r => r.id === logQuests.first && r.status === 'completed' && r.source === 'log'));
  assert.match(page.get('.rb-report').textContent,/Game log/);
  assert.deepEqual(page.profile().hideoutLevels,character.hideoutLevels);
  assert.doesNotMatch(page.window.localStorage.getItem(profileKey),/a{24}|AccountId|12345678|ChatMessageReceived|push-notifications/);

  page.window.location.hash = '#quests/side?quest=' + logQuests.first;
  await waitForState(() => page.window.document.querySelector('[data-complete="' + logQuests.first + '"]'),
    'The imported quest should open in its dossier');
  const reopen = page.get(`[data-complete="${logQuests.first}"]`);
  assert.match(reopen.textContent,/Reopen/);
  reopen.click();
  const corrected = page.profile();
  assert.ok(corrected.activeQuests.includes(logQuests.first));
  assert.ok(!corrected.completedQuests.includes(logQuests.first));

  const reloaded = await load('dashboard',undefined,page.window.localStorage);
  await prepareLogPreview(reloaded,() => reloaded.get('[data-ls-pick]').click());
  assert.ok(reloaded.get('[data-ls-apply]').disabled,'The duplicate offers no additional progress to apply');
  assert.deepEqual(reloaded.profile(),corrected,'Replaying an imported notification must preserve the player’s correction');
});

test('Game log sync watches the bound character with the dialog closed, stops on request, and disconnects on a mode switch',async t => {
  const logs = logsFixture(t);
  const chosen = logs.session();
  chosen.complete(logQuests.first,'18:40:00');
  let poll;
  const page = await browser(t,fetchFixture,{configureWindow(window) {
    window.showDirectoryPicker = async () => logs.folder;
    const watchTimer = 42763;
    const start = window.setInterval.bind(window), stop = window.clearInterval.bind(window);
    window.setInterval = (fn,ms,...args) => {
      if (ms !== 15000) return start(fn,ms,...args);
      poll = fn;
      return watchTimer;
    };
    window.clearInterval = id => { if (id === watchTimer) poll = undefined; else stop(id); };
  }})('dashboard',{edition:'standard',faction:'USEC'});

  await prepareLogPreview(page,() => page.get('[data-ls-pick]').click());
  page.get('[data-ls-watch]').click();
  await waitForState(() => poll && page.profile().completedQuests?.includes(logQuests.first),'Expected an active folder watcher');
  page.get('dialog[open] [data-dismiss]').click();
  assert.equal(page.get('[data-log-watching]').hidden,false,'The Journal should still indicate that watching is active');
  const otherPvp = logs.session({start:'18-00-00',profile:'b'.repeat(24)});
  const otherMode = logs.session({start:'18-05-00',mode:'Pve'});
  otherPvp.complete(logQuests.mole,'18:42:00');
  otherMode.complete(logQuests.mole,'18:43:00');
  const at = chosen.complete(logQuests.cans,'18:44:00');
  poll();
  await waitForState(() => page.profile().completedQuests?.includes(logQuests.cans),'The closed dialog should still import new events');
  assert.equal(page.profile().questCompletedAt[logQuests.cans],at);
  assert.ok(!page.profile().completedQuests.includes(logQuests.mole),'Other source characters and modes remain isolated');
  assert.equal(page.window.localStorage.getItem(profileKey + '.pve'),null);
  assert.equal(page.window.document.querySelector('dialog[open]'),null);

  openGameLogSync(page);
  const oldPoll = poll;
  page.get('[data-ls-stop]').click();
  assert.equal(poll,undefined);
  assert.equal(page.get('[data-log-watching]').hidden,true);
  chosen.complete(logQuests.mole,'19:00:00');
  oldPoll();
  await nextTurn();
  assert.ok(!page.profile().completedQuests.includes(logQuests.mole),'A callback queued before Stop must be harmless');

  page.get('[data-ls-watch]').click();
  await waitForState(() => typeof poll === 'function','The player can explicitly restart the same watcher');
  const oldModePoll = poll;
  page.get('dialog[open] [data-dismiss]').click();
  const pendingRead = chosen.pauseNextRead();
  oldModePoll();
  await waitForState(() => pendingRead.started,'Expected the background scan to start reading a file');
  selectMode(page,'pve');
  await waitForState(() => page.window.localStorage.getItem(modeKey) === 'pve','Expected the PvE character');
  assert.equal(poll,undefined,'Changing characters must stop the previous watch');
  const before = page.window.localStorage.getItem(profileKey);
  pendingRead.resume();
  oldModePoll();
  await nextTurn();
  assert.equal(page.window.localStorage.getItem(profileKey),before);
  assert.ok(!JSON.parse(page.window.localStorage.getItem(profileKey + '.pve'))?.completedQuests?.length);
  openGameLogSync(page);
  assert.ok(page.get('[data-ls-phase="idle"]'),'A new character must explicitly select its log folder');
});

test('Game log sync supports a one-time folder import without the directory picker and isolates the PvE destination',async t => {
  const logs = logsFixture(t);
  const regular = logs.session();
  regular.complete(logQuests.mole,'18:50:00');
  const pve = logs.session({start:'18-00-00',mode:'Pve',profile:'b'.repeat(24)});
  pve.complete(logQuests.first,'18:51:00');
  const load = browser(t);
  const initial = await load('dashboard',{edition:'standard',faction:'USEC',activeQuests:[logQuests.cans]});
  const regularProfile = initial.window.localStorage.getItem(profileKey);
  selectMode(initial,'pve');
  await waitForState(() => initial.window.localStorage.getItem(modeKey) === 'pve','Expected the PvE journal');
  await prepareLogPreview(initial,async () => {
    assert.equal(initial.window.document.querySelector('[data-ls-pick]'),null);
    const input = initial.get('input[data-ls-files][multiple][webkitdirectory]');
    const files = [...await regular.files(),...await pve.files()];
    Object.defineProperty(input,'files',{value:files,configurable:true});
    input.dispatchEvent(new initial.window.Event('change',{bubbles:true}));
  });
  assert.doesNotMatch(initial.get('.ls-rows').textContent,/Saving the Mole/);
  assert.equal(initial.window.document.querySelector('[data-ls-watch]'),null,'A file snapshot cannot watch for future events');
  initial.get('[data-ls-apply]').click();
  const storage = initial.window.localStorage;
  await waitForState(() => JSON.parse(storage.getItem(profileKey + '.pve'))?.completedQuests?.includes(logQuests.first),
    'The fallback should save the same verified completion');
  assert.equal(storage.getItem(profileKey),regularProfile);
  const reloaded = await load('dashboard',undefined,storage);
  openGameLogSync(reloaded);
  assert.ok(reloaded.get('[data-ls-phase="idle"]'));
  assert.ok(!reloaded.window.document.querySelector('[data-ls-stop]'));
  assert.deepEqual(JSON.parse(reloaded.window.localStorage.getItem(profileKey + '.pve')).completedQuests,[logQuests.first]);
});

test('a legacy Fence reading includes earlier quests and follows later quest changes after reload', async t => {
  const load = browser(t);
  const trust = '61e6e5e0f5b9633f6719ed95'; // Compensation for Damage – Trust, +1.00 Fence
  const decisions = '66058cd19f59e625462acc90'; // −0.15 Fence
  const route = 'quests/side?quest=' + decisions;
  const openStanding = page => {
    page.get('[data-overlay="profile"]').click();
    return page.get(`#profile-form [data-trader-standing="${fenceId}"]`);
  };
  const save = page => page.get('#profile-form [type="submit"]').click();
  const page = await load(route, {
    name:'Ilya', level:31, faction:'USEC', edition:'standard',
    traderStanding:{[fenceId]:0.8}, completedQuests:[trust], activeQuests:[decisions],
  });

  assert.equal(openStanding(page).valueAsNumber,0.8,'The earlier reward was already in the in-game reading');
  save(page);
  page.get(`[data-complete="${decisions}"]`).click();
  assert.ok(page.profile().completedQuests.includes(decisions));
  assert.equal(openStanding(page).valueAsNumber,0.65,'The new hand-in deducts Fence standing once');
  page.get('#profile-form [name="name"]').value = 'Ilya II';
  save(page);

  const reloaded = await load(route,undefined,page.window.localStorage);
  const reading = openStanding(reloaded);
  assert.equal(reading.valueAsNumber,0.65);
  assert.equal(reloaded.get('#profile-form [name="name"]').value,'Ilya II');
  reading.value = '0.93';
  save(reloaded);

  const calibrated = await load(route,undefined,reloaded.window.localStorage);
  assert.equal(openStanding(calibrated).valueAsNumber,0.93,'Settings saved the new absolute reading');
  save(calibrated);
  calibrated.get(`[data-complete="${decisions}"]`).click();
  assert.ok(!calibrated.profile().completedQuests.includes(decisions));
  assert.equal(openStanding(calibrated).valueAsNumber,1.08,'Undoing the hand-in restores its deduction against the new reading');
});


test('a saved sweep follows manual objective changes and remains separate across modes',async t=>{
  const load=browser(t);
  const page=await load('quests/sweep',{name:'Operator',edition:'standard',faction:'USEC',activeQuests:[logQuests.first]});
  const includeAvailable=page.get('[data-sweep-available]');
  if (includeAvailable.checked) includeAvailable.click();
  page.get('[data-save-raid-plan]').click();
  await waitForState(()=>page.window.document.querySelector('.rb-plan'),'Saved sweep appears in the Journal');
  const plan=page.profile().raidPlan;
  assert.ok(plan.map && plan.rows.length);
  const editable=page.get('[data-rb-obj]:not([disabled])');
  const {rbQ,rbObj}=editable.dataset;
  editable.click();
  assert.ok(page.profile().completedObjectives[rbQ].includes(rbObj));
  const reloaded=await load('dashboard',undefined,page.window.localStorage);
  assert.match(reloaded.get('.rb-plan h3').textContent,new RegExp(plan.map));
  selectMode(reloaded,'pve');
  await waitForState(()=>reloaded.window.document.title.includes('PvE') && reloaded.window.document.querySelector('.rb-section'),'PvE Journal loads');
  assert.equal(reloaded.window.document.querySelector('.rb-plan'),null);
  selectMode(reloaded,'regular');
  await waitForState(()=>reloaded.window.document.querySelector('.rb-plan'),'PvP plan restored');
  reloaded.get('[data-rb-archive]').click();
  assert.equal(reloaded.profile().raidPlan,null);
});

test('the desktop companion is reachable from the Journal and scanner search',async t=>{
  const page=await browser(t)('dashboard');
  page.get('a[href="#companion"]').click();
  await waitForState(()=>page.window.document.querySelector('[data-rb-export]'),'Character export is available');
  assert.equal(page.get('.rb-companion a[download]').getAttribute('href'),'/downloads/mayotarkov-companion.zip');
  globalSearch(page,'scanner');
  assert.equal(page.get('dialog [data-result="companion"]').dataset.kind,'Tool');
});

test('a dossier unlock goal survives reload, prioritizes its prerequisite in Sweep and stays with the selected character',async t => {
  const datasets = await gameDataByMode();
  const target = datasets.regular.quests.find(q => q.slug === 'health-care-privacy-part-2');
  const first = datasets.regular.quests.find(q => q.slug === 'health-care-privacy-part-1');
  const load = browser(t);
  const page = await load('quests/side?quest='+target.id,{level:18,edition:'standard',faction:'USEC',activeQuests:[first.id]});
  const link = page.get('.q-links a[href^="#quests/unlock?quest="]');
  page.window.location.hash = link.hash;
  await waitForState(() => page.window.document.querySelector('[data-pin-unlock]'),'Open the quest’s unlock preview');
  assert.equal(page.get('#up-goal-name').textContent,target.name);
  assert.equal(page.profile().unlockGoal,undefined);
  page.get('[data-pin-unlock]').click();
  assert.deepEqual(page.profile().unlockGoal,{kind:'quest',id:target.id});
  const saved = await load('quests/unlock',undefined,page.window.localStorage);
  assert.equal(saved.get('#up-goal-name').textContent,target.name);
  saved.window.location.hash = saved.get('.up-actions a[href="#quests/sweep"]').hash;
  await waitForState(() => saved.window.document.querySelector('.sw-goal-marker'),'Next Sweep shows a compatible objective for the pinned goal');
  assert.equal(saved.get('.sw-goal-marker').closest('.sw-quest').querySelector('[data-sweep-quest]').dataset.sweepQuest,first.id);
  saved.window.location.hash = '#quests/unlock';
  await waitForState(() => saved.window.document.querySelector('[data-unpin-unlock]'),'Return to the saved plan');
  selectMode(saved,'pve');
  await waitForState(() => saved.window.document.querySelector('.up-empty') && !saved.window.document.querySelector('[data-unpin-unlock]'),'PvE has a separate unlock goal');
  selectMode(saved,'regular');
  await waitForState(() => saved.window.document.querySelector('[data-unpin-unlock]'),'PvP restores its saved goal');
  saved.get('[data-unpin-unlock]').click();
  assert.equal(saved.profile().unlockGoal,null);
});

test('Storyline opens in availability order and keeps chapter order within each status', async t => {
  const chapters = storyReference.chapters;
  const byName = name => chapters.find(chapter => chapter.name === name).id;
  const tour = byName('Tour'), ticket = byName('The Ticket'), boreas = byName('Boreas');
  const page = await browser(t)('quests/storyline', {
    name:'Operator',edition:'standard',faction:'USEC',
    activeQuests:[boreas], completedQuests:[byName('Batya')], trackedQuests:[ticket],
  });
  const rows = () => [...page.window.document.querySelectorAll('.q-list [data-quest-select]')];
  assert.equal(page.get('[data-q-filter="sort"]').value,'availability');
  assert.equal(rows()[0].dataset.questSelect,boreas);
  assert.equal(rows()[1].dataset.questSelect,tour);
  assert.equal(rows().at(-1).dataset.questSelect,byName('Batya'));
  const statuses = ['Active','Available','Locked','Needs confirmation','Failed','Completed'];
  const order = rows().map(row => statuses.indexOf(row.querySelector('.q-status').textContent.trim()));
  assert.ok(order.every(rank => rank >= 0));
  assert.deepEqual(order,[...order].sort((a,b) => a-b));
  const orderInChapter = new Map(chapters.map((q,i) => [q.id,i]));
  for (let i=1;i<order.length;i++) if (order[i-1] === order[i]) {
    assert.ok(orderInChapter.get(rows()[i-1].dataset.questSelect) < orderInChapter.get(rows()[i].dataset.questSelect));
  }
  setQuestFilter(page,'sort','chapter');
  assert.deepEqual(rows().map(row => row.dataset.questSelect),chapters.map(q => q.id));
  setQuestFilter(page,'sort','availability');
  page.get('[data-quest-select="'+boreas+'"]').click();
  page.get('[data-complete="'+boreas+'"]').click();
  assert.equal(rows()[0].dataset.questSelect,tour);
  assert.equal(rows().at(-1).dataset.questSelect,boreas);
  assert.equal(page.get('.q-dossier h2').textContent,'Boreas');
});

test('Falling Skies keeps the shared pickup when correcting a route and restores each character’s choice',async t => {
  const load = browser(t);
  const chapter = '68cbcdc4c964ab83cc0c928e';
  const route = 'quests/storyline?quest=' + chapter;
  const pickup = '679cdee4ce3a208fee0ad65a', handover = '679cdee4ce3a208fee0ad65b', keep = '690177dcaaed5ef80cdcd1ef';
  const option = id => '[data-story-choice="falling-skies-case"][value="'+id+'"]';
  const step = id => '[data-objective="'+id+'"]';
  const page = await load(route,{name:'Operator',edition:'standard',faction:'USEC',activeQuests:[chapter]});
  page.get(step(pickup)).click();
  page.get(option('keep-case')).click();
  assert.ok(page.get(step(keep)).checked);
  assert.ok(page.get(step(handover)).disabled);
  assert.deepEqual(new Set(page.profile().completedObjectives[chapter]),new Set([pickup,keep]));

  const restored = await load(route,undefined,page.window.localStorage);
  assert.ok(restored.get(option('keep-case')).checked);
  assert.ok(restored.get(step(keep)).checked);
  restored.get(option('give-prapor')).click();
  restored.get('[data-story-confirm-box]:not([hidden]) [data-story-cancel]').click();
  assert.ok(restored.get(step(keep)).checked);
  restored.get(option('give-prapor')).click();
  restored.get('[data-story-confirm-box]:not([hidden]) [data-story-confirm]').click();
  assert.ok(restored.get(step(handover)).checked);
  assert.ok(restored.get(step(keep)).disabled);
  assert.equal(restored.get(step(keep)).checked,false);
  assert.deepEqual(new Set(restored.profile().completedObjectives[chapter]),new Set([pickup,handover]));

  selectMode(restored,'pve');
  await waitForState(()=>restored.window.document.title.includes('PvE') && restored.window.document.querySelector('[data-quest-select="'+chapter+'"]'),'PvE Storyline loaded');
  restored.get('[data-quest-select="'+chapter+'"]').click();
  assert.equal(restored.get(option('give-prapor')).checked,false);
  assert.equal(restored.get(step(pickup)).checked,false);
  selectMode(restored,'regular');
  await waitForState(()=>restored.window.document.title.includes('PvP') && restored.window.document.querySelector('[data-quest-select="'+chapter+'"]'),'PvP Storyline loaded');
  restored.get('[data-quest-select="'+chapter+'"]').click();
  assert.ok(restored.get(option('give-prapor')).checked);
});

test('an older journal with both case outcomes preserves its evidence until the player resolves it', async t => {
  const chapter = '68cbcdc4c964ab83cc0c928e';
  const pickup = '679cdee4ce3a208fee0ad65a', give = '679cdee4ce3a208fee0ad65b', keep = '690177dcaaed5ef80cdcd1ef';
  const page = await browser(t)('quests/storyline?quest=' + chapter, {
    name:'Operator',edition:'standard',faction:'USEC',activeQuests:[chapter],completedObjectives:{[chapter]:[pickup,give,keep]},
  });
  const group = '[data-story-group="falling-skies-case"]';
  assert.match(page.get(group).textContent,/conflict/i);
  assert.equal(page.window.document.querySelector(group+' input[type=radio]:checked'),null);
  const old = page.profile().completedObjectives[chapter];
  assert.deepEqual(new Set(old),new Set([pickup,give,keep]));
  page.get(group+' [value="keep-case"]').click();
  const confirm = page.get(group+' [data-story-confirm-box]:not([hidden])');
  assert.match(confirm.textContent,/Hand over the armored case to Prapor/);
  assert.deepEqual(page.profile().completedObjectives[chapter],old);
  confirm.querySelector('[data-story-confirm]').click();
  assert.ok(page.get(group+' [value="keep-case"]').checked);
  assert.deepEqual(new Set(page.profile().completedObjectives[chapter]),new Set([pickup,keep]));
});

test('the side catalogue and global search distinguish retired offers from their current replacements in each mode', async t => {
  const page = await browser(t)('quests/side', {
    faction:'USEC',edition:'standard',trackedQuests:['5c0be5fc86f774467a116593'],completedQuests:['639135b04ed9512be67647d7'],
  });
  const doc = page.window.document;
  const replacements = [
    ['64f5aac4b63b74469b6c14c2','Glory to CPSU'],
    ['5a03153686f77442d90e2171','One-Way Ticket'],
    ['5a0327ba86f77456b9154236','Fuel Shortage'],
    ['5a03296886f774569778596a','I Need More Power'],
    ['5a0449d586f77474e66227b7','Master Key'],
    ['5a27bafb86f7741c73584017','Chemical Experiments'],
    ['5bc4836986f7740c0152911c','The Tarkov Shooter - Part 5'],
  ];
  for (const mode of modes) {
    if (mode !== 'regular') {
      selectMode(page,mode);
      await waitForState(() => doc.querySelector('.q-filters') && page.window.localStorage.getItem(modeKey) === mode,mode + ' side tasks loaded');
    }
    setQuestFilter(page,'scope','all');
    for (const retired of ['Private Clinic','Spa Tour','Rite of Passage','Glory to CPSU - Part']) {
      searchQuests(page,retired);
      assert.equal(doc.querySelectorAll('[data-quest-select]').length,0,mode + ' catalogue: ' + retired);
      globalSearch(page,retired);
      assert.equal(doc.querySelectorAll('dialog [data-kind="Quest"]').length,0,mode + ' global search: ' + retired);
      page.get('dialog [data-dismiss]').click();
    }
    for (const [id,name] of replacements) {
      searchQuests(page,name);
      assert.deepEqual([...doc.querySelectorAll('[data-quest-select]')].map(button => button.dataset.questSelect),[id],mode + ': ' + name);
    }
    globalSearch(page,'Glory to CPSU');
    const results = [...doc.querySelectorAll('dialog [data-kind="Quest"]')];
    assert.deepEqual(results.map(button => button.dataset.result),[replacements[0][0]]);
    results[0].click();
    await page.window.happyDOM.waitUntilComplete();
    assert.equal(page.get('.q-dossier h2').textContent,'Glory to CPSU');
    assert.equal(page.window.location.hash,'#quests/side?quest=' + replacements[0][0]);
  }
});

test('a retired side dossier bookmark remains identifiable across reload and links back to current offers', async t => {
  const old = '639135b04ed9512be67647d7', current = '64f5aac4b63b74469b6c14c2';
  const load = browser(t);
  const page = await load('quests/side?quest=' + current);
  assert.equal(page.get('.q-dossier h2').textContent,'Glory to CPSU');
  const route = 'quests/side?quest=' + old;
  page.window.location.hash = route;
  await page.window.happyDOM.waitUntilComplete();
  assert.equal(page.window.location.hash,'#' + route);
  assert.ok(page.get('[data-retired-quest]'));
  assert.equal(page.window.document.querySelector('.q-dossier'),null);
  page.get('[data-retired-quest] a[href="#quests/side"]').click();
  await page.window.happyDOM.waitUntilComplete();
  assert.equal(page.get('.q-workspace').classList.contains('shows-dossier'),false,'Browse returns to the mobile index even when another dossier was open');
  page.window.location.hash = route;
  await page.window.happyDOM.waitUntilComplete();

  const reloaded = await load(route,undefined,page.window.localStorage);
  assert.equal(reloaded.window.location.hash,'#' + route);
  const notice = reloaded.get('[data-retired-quest]');
  assert.equal(notice.getAttribute('role'),'status');
  assert.match(notice.textContent,/retired|no longer offered/i);
  assert.equal(reloaded.window.document.querySelector('.q-dossier'),null);
  const back = notice.querySelector('a[href="#quests/side"]');
  assert.ok(back);
  back.click();
  await reloaded.window.happyDOM.waitUntilComplete();
  assert.equal(reloaded.window.location.hash,'#quests/side');
  assert.ok(reloaded.get('.q-list'));
  reloaded.window.location.hash = '#quests/side?quest=unknown-listed-nowhere';
  await reloaded.window.happyDOM.waitUntilComplete();
  assert.equal(reloaded.window.location.hash,'#quests/side');
  assert.equal(reloaded.window.document.querySelector('[data-retired-quest]'),null);
});

test('two tabs reopening a legacy completed side quest retain each manual checklist correction', async t => {
  const {regular}=await gameDataByMode();
  const quest=sideTasks(regular).find(q=>q.name==='Saving the Mole');
  const [a,b]=quest.objectives.filter(o=>o.optional).map(o=>o.id);
  assert.ok(a && b);
  const saved={name:'Before',faction:'USEC',edition:'standard',completedQuests:[quest.id],completedObjectives:{[quest.id]:['older-step']}};
  const route='quests/side?quest='+quest.id, step=id=>'[data-objective="'+id+'"]';
  const load=browser(t), first=await load(route,saved);
  first.get(step(a)).click();
  const afterFirst={...first.profile(),name:'Changed elsewhere'};
  const expected=['older-step',...quest.objectives.map(o=>o.id).filter(id=>id!==a)];

  const other=await load(route,saved);
  other.window.localStorage.setItem(profileKey,JSON.stringify(afterFirst));
  other.get(step(b)).click();
  const afterBoth=other.profile();
  assert.deepEqual(new Set(afterBoth.completedObjectives[quest.id]),new Set(expected.filter(id=>id!==b)));
  assert.equal(afterBoth.name,'Changed elsewhere');
  assert.equal(other.get(step(a)).checked,false);
  assert.equal(other.get(step(b)).checked,false);
  assert.ok(afterBoth.activeQuests.includes(quest.id));

  const reopen=await load(route,saved);
  reopen.window.localStorage.setItem(profileKey,JSON.stringify(afterBoth));
  reopen.get('[data-complete="'+quest.id+'"]').click();
  assert.deepEqual(reopen.profile().completedObjectives,afterBoth.completedObjectives);
  assert.ok(reopen.profile().activeQuests.includes(quest.id));
});

test('a stale correction to an active side quest reopens its newer imported completion', async t => {
  const {regular}=await gameDataByMode();
  const quest=sideTasks(regular).find(q=>q.name==='Saving the Mole');
  const optional=quest.objectives.find(o=>o.optional).id;
  const saved={name:'Operator',edition:'standard',faction:'USEC',activeQuests:[quest.id],completedObjectives:{[quest.id]:[optional]}};
  const page=await browser(t)('quests/side?quest='+quest.id,saved);
  const receipt={time:100,status:'completed',owned:true};
  page.window.localStorage.setItem(profileKey,JSON.stringify({...saved,activeQuests:[],completedQuests:[quest.id],
    completedObjectives:{[quest.id]:['older-step']},questCompletedAt:{[quest.id]:100},trackedQuests:[],
    questLogReceipts:{[quest.id]:receipt,unrelated:{...receipt,time:150}}}));
  const selector='[data-objective="'+optional+'"]';
  page.get(selector).click();
  const next=page.profile();
  assert.equal(page.get(selector).checked,false);
  assert.deepEqual(new Set(next.completedObjectives[quest.id]),new Set(['older-step',...quest.objectives.map(o=>o.id).filter(id=>id!==optional)]));
  assert.ok(next.activeQuests.includes(quest.id));
  assert.ok(next.trackedQuests.includes(quest.id));
  assert.ok(!next.completedQuests.includes(quest.id));
  assert.equal(next.questCompletedAt[quest.id],undefined);
  assert.deepEqual(next.questLogReceipts[quest.id],{...receipt,owned:false});
  assert.deepEqual(next.questLogReceipts.unrelated,{...receipt,time:150});
});

test('two side dossiers add their counts to the same current profile and restore the result on reload', async t => {
  const { regular } = await gameDataByMode();
  const quest = regular.quests.find(q => q.slug === 'shooting-cans');
  const step = quest.objectives.find(o => o.type === 'shoot');
  const route = 'quests/side?quest=' + quest.id;
  const seed = { faction:'USEC',edition:'standard',activeQuests:[quest.id] };
  const load = browser(t);
  const first = await load(route,seed);
  const control = '[data-count-objective="' + step.id + '"]';
  first.get(control + ' [data-count-step="1"]').click();
  assert.equal(first.profile().objectiveCounts[quest.id][step.id],1);

  const second = await load(route,seed);
  assert.equal(second.get(control + ' input').value,'0');
  // The other tab committed first, but this tab hasn't received its storage event.
  second.window.localStorage.setItem(profileKey, JSON.stringify(first.profile()));
  second.get(control + ' [data-count-step="1"]').click();
  assert.equal(second.profile().objectiveCounts[quest.id][step.id],2);
  assert.equal(second.get(control + ' input').value,'2');
  const restored = await load(route,undefined,second.window.localStorage);
  assert.equal(restored.get(control + ' input').value,'2');
  assert.equal(restored.get('[data-objective="' + step.id + '"]').checked,false);
});

test('a stale Storyline counter cannot record supplies on an abandoned case-recovery path', async t => {
  const ticket = '68da33fe00868edcb6025ac4', folders = '67bc79d9d5807d6fa5b18466';
  const route = 'quests/storyline?quest=' + ticket;
  const seed = { faction:'USEC',edition:'standard',activeQuests:[ticket],storyChoices:{'falling-skies-case':'give-prapor'} };
  const load = browser(t);
  const page = await load(route,seed);
  const add = page.get('[data-count-objective="' + folders + '"] [data-count-step="1"]');
  page.window.localStorage.setItem(profileKey,JSON.stringify({...seed,storyChoices:{'falling-skies-case':'keep-case'}}));
  add.click();
  assert.equal(page.profile().objectiveCounts?.[ticket]?.[folders],undefined);
  assert.equal(page.profile().storyChoices['falling-skies-case'],'keep-case');
  assert.equal(page.get('[data-objective="' + folders + '"]').disabled,true,'A rejected write refreshes the stale dossier immediately');
  assert.equal(page.window.document.querySelector('[data-count-objective="' + folders + '"]'),null);
  const restored = await load(route,undefined,page.window.localStorage);
  assert.equal(restored.get('[data-objective="' + folders + '"]').disabled,true);
  assert.equal(restored.window.document.querySelector('[data-count-objective="' + folders + '"]'),null);
});

test('a stale Administrator dossier respects a faction correction before recording a kill', async t => {
  const { regular } = await gameDataByMode();
  const offer = regular.quests.find(q => q.name === 'The Huntsman Path - Administrator' && q.faction === 'USEC');
  const kills = offer.objectives.find(o => o.type === 'shoot');
  const seed = { faction:'USEC',edition:'standard' };
  const page = await browser(t)('quests/side?quest=' + offer.id,seed);
  const add = page.get('[data-count-objective="' + kills.id + '"] [data-count-step="1"]');
  assert.equal(add.disabled,false);
  page.window.localStorage.setItem(profileKey,JSON.stringify({...seed,faction:'BEAR'}));
  add.click();
  assert.equal(page.profile().faction,'BEAR');
  assert.equal(page.profile().objectiveCounts?.[offer.id]?.[kills.id],undefined);
  assert.match(page.get('.q-dossier-head .q-status').textContent,/Unavailable/);
  assert.equal(page.window.document.querySelector('[data-count-objective="' + kills.id + '"]'),null);
  assert.equal(page.get('[data-objective="' + kills.id + '"]').disabled,true);
});

test('an unavailable Counteraction record can be cleared without changing another quest or claiming its objectives',async t => {
  const {regular} = await gameDataByMode();
  const q = regular.quests.find(q => q.name === 'Counteraction');
  assert.equal(q.faction,'USEC');
  const [first,second] = q.objectives;
  const receipt = {time:100,status:'completed',owned:true};
  const saved = {faction:'BEAR',edition:'standard',completedQuests:[q.id,'other'],questCompletedAt:{[q.id]:100,other:155},
    completedObjectives:{[q.id]:[first.id],other:['check']},objectiveCounts:{[q.id]:{[second.id]:2},other:{more:5}},
    trackedQuests:[q.id], questLogReceipts:{[q.id]:receipt,other:receipt}};
  const route = 'quests/side?quest=' + q.id;
  const load = browser(t);
  const page = await load(route,saved);
  assert.match(page.get('.q-dossier-head').textContent,/Unavailable/);
  assert.equal(page.window.document.querySelector('.q-dossier [data-active],.q-dossier [data-complete]'),null);
  const action = page.get('[data-clear-unavailable]');
  assert.equal(action.closest('details').open,false);
  // A stale tab may learn of a faction correction only inside the journal update.
  page.window.localStorage.setItem(profileKey, JSON.stringify({...saved,faction:'USEC'}));
  action.closest('details').querySelector('summary').click();
  action.click();
  assert.ok(page.profile().completedQuests.includes(q.id));
  assert.equal(page.profile().questLogReceipts[q.id].owned,true);
  assert.match(page.get('.q-dossier-head').textContent,/Completed/);

  const corrected = await load(route,saved);
  const clear = corrected.get('[data-clear-unavailable]');
  clear.closest('details').querySelector('summary').click();
  // Preserve another tab's edit to a different quest while clearing this one.
  corrected.window.localStorage.setItem(profileKey, JSON.stringify({...saved,objectiveCounts:{...saved.objectiveCounts,other:{more:6}}}));
  clear.click();
  const record = corrected.profile();
  assert.deepEqual(record.completedQuests,['other']);
  assert.deepEqual(record.completedObjectives,{other:['check']});
  assert.deepEqual(record.objectiveCounts,{other:{more:6}});
  assert.deepEqual(record.questCompletedAt,{other:155});
  assert.deepEqual(record.questLogReceipts,{[q.id]:{...receipt,owned:false},other:receipt});
  assert.deepEqual(record.trackedQuests,[q.id]);
  assert.match(corrected.get('.q-dossier-head').textContent,/Unavailable/);
  assert.equal(corrected.window.document.querySelector('[data-clear-unavailable],.q-dossier [data-active],.q-dossier [data-complete]'),null);
});

test('Side tasks combines active and available, keeps filters while browsing a dossier and offers the same quick choice in Storyline', async t => {
  const {regular}=await gameDataByMode();
  const shortage=regular.quests.find(q => q.slug === 'shortage' && q.kind === 'side');
  const debut=regular.quests.find(q => q.slug === 'debut' && q.kind === 'side');
  const tour=regular.quests.find(q => q.slug === 'tour' && q.kind === 'story');
  // The Factory return and Mechanic hand-in during Tour open Prapor and his LL1 offer Debut.
  const praporSteps=['69bd8255791d79ab057be056','6895daa6f935f3dbe1de0a9d'];
  const page=await browser(t)('quests/side',{faction:'USEC',edition:'standard',level:12,
    completedObjectives:{[tour.id]:praporSteps},activeQuests:[tour.id,shortage.id],trackedQuests:[shortage.id]});
  const {get,window}=page, document=window.document;
  assert.ok(document.querySelector('[data-qf-toolbar]'),document.querySelector('main')?.textContent);
  get('[data-qf-preset="ready"]').click();
  const statuses=()=>[...document.querySelectorAll('.q-row .q-status')].map(el => el.textContent.trim());
  assert.equal(get(`[data-quest-select="${shortage.id}"] .q-status`).textContent.trim(),'Active');
  assert.equal(get(`[data-quest-select="${debut.id}"] .q-status`).textContent.trim(),'Available');
  assert.deepEqual(new Set(statuses()),new Set(['Active','Available']));
  setQuestChoices(document,'scope','active','available','tracked');
  assert.deepEqual(statuses(),['Active']);
  get('[data-quest-select]').click();
  assert.equal(get('.q-dossier h2').textContent,shortage.name);
  get('[data-q-back]').click();
  assert.equal(get('[data-qf-tracked]').checked,true);
  assert.equal(get('[data-qf-preset="ready"]').getAttribute('aria-pressed'),'true');
  setQuestChoices(document,'map','Customs','Woods');
  assert.match(get('.q-empty').textContent,/No tasks match/);
  get('[data-q-reset]').click();
  assert.equal(get('[data-qf-reset]').hidden,true);
  assert.equal(document.activeElement,get('.quests-page [data-search]'));
  window.location.hash='quests/storyline';
  await window.happyDOM.waitUntilComplete();
  get('[data-qf-preset="ready"]').click();
  assert.equal(document.querySelector('[data-qf-field="trader"]'),null);
  assert.ok(statuses().length);
  assert.ok(statuses().every(s => s === 'Active' || s === 'Available'));
});

test('Needed items persists shared Bolts for a Workbench upgrade and keeps PvP and PvE stock separate',async t => {
  const route = 'needed-items?source=hideout&scope=next&station=' + workbenchId;
  const load = browser(t);
  const initial = await load(route,{name:'PMC',faction:'USEC',edition:'standard'});
  function bolts(page) {
    const row = [...page.window.document.querySelectorAll('[data-ni-expand]')].find(el => el.querySelector('strong')?.textContent === 'Bolts');
    assert.ok(row,'The level-one Workbench needs Bolts');
    if (row.getAttribute('aria-expanded') === 'false') row.click();
    return page.get('[data-ni-stock]');
  }
  const id = bolts(initial).dataset.niStock;
  initial.get('[data-ni-add="fir"]').click();
  assert.deepEqual(initial.profile().materialStock[id],{total:1,fir:1});
  const restored = await load(route,undefined,initial.window.localStorage);
  assert.equal(bolts(restored).elements.namedItem('total').value,'1');
  assert.equal(restored.get('.ni-record.is-open .ni-left').getAttribute('aria-label'),'Left to collect: 1');
  selectMode(restored,'pve');
  await waitForState(()=>restored.window.document.querySelector('.ni-page')?.dataset.niCharacter === profileKey+'.pve','PvE ledger loaded');
  assert.equal(bolts(restored).elements.namedItem('total').value,'0');
  restored.get('[data-ni-add="ordinary"]').click();
  assert.deepEqual(JSON.parse(restored.window.localStorage.getItem(profileKey+'.pve')).materialStock[id],{total:1,fir:0});
  assert.deepEqual(restored.profile().materialStock[id],{total:1,fir:1});
});

test('Sources & data exposes the selected mode’s catalogues and retains the map artwork attribution', async t => {
  const page = await browser(t)('dashboard');
  selectMode(page,'pve');
  await waitForState(() => page.window.localStorage.getItem(modeKey) === 'pve'
    && !page.get('[data-overlay="source"]').disabled,'PvE data loads');
  page.get('[data-overlay="source"]').click();
  const feeds = page.get('dialog[open] #source-feeds').closest('details');
  const links = [...feeds.querySelectorAll('a')].map(a => a.href);
  for (const feed of ['items','tasks','barters','crafts','hideout','maps']) {
    assert.equal(links.filter(url => url === 'https://json.tarkov.dev/pve/' + feed).length,1);
  }
  assert.ok(!links.some(url => url.startsWith('https://json.tarkov.dev/regular/')));
  assert.ok(page.get('#source-credits').closest('details').querySelector('a[href="/data/maps/CREDITS.txt"]'));
});

test('Desktop companion inbox imports only after review and remembers the source on the same journal', async t => {
  const page=await browser(t)('companion',{faction:'USEC',edition:'standard'});
  page.get('.rb-companion [data-overlay="log-sync"]').click();
  const file=page.get('[data-ls-inbox-file]');
  const profile='abcdef0123456789abcdef01';
  const date=Date.now()-3*86400000;
  const approved={kind:'mayotarkov.quest-inbox',schemaVersion:1,profile,mode:'regular',seasonId:null,
    events:[{questId:logQuests.cans,status:'completed',timeSource:'message',time:date}]};
  Object.defineProperty(file,'files',{value:[new File([JSON.stringify(approved)],'mayotarkov-regular-quest-inbox.json')]});
  file.dispatchEvent(new page.window.Event('change',{bubbles:true}));
  await waitForState(()=>page.window.document.querySelector('.ls-rows')?.textContent.includes('Shooting Cans'),'Expected the approved quest to be previewed');
  assert.equal(page.profile().completedQuests?.includes(logQuests.cans) || false,false);
  page.get('[data-ls-apply]').click();
  await waitForState(()=>page.profile().questInboxProfile===profile,'Expected the approved inbox to pair with this journal');
  assert.ok(page.profile().completedQuests.includes(logQuests.cans));
  assert.equal(page.profile().questCompletedAt[logQuests.cans],date);
});

test('Stonks records and revokes an account shop reward across characters and reloads',async t => {
  const load=browser(t), skier='58330581ace78e27b8b10cee', id='69fb18608a19a890b70a6ba4';
  const profile={level:79,edition:'standard',faction:'USEC',traderLevels:{[skier]:4}};
  const page=await load('stonks',profile);
  const checkbox='[data-st-reward="kord-pass-qbz"]';
  const row=`[data-st-item="${id}"]`;
  function searchBarrel(p) {
    access(p,'character');
    p.get('[data-st-strategy="trader"]').click();
    const search=p.get('[data-st-search]'); search.value='QBZ-191 5.8x42 368mm';
    search.dispatchEvent(new p.window.Event('input',{bubbles:true}));
  }
  function access(p,value) {
    const input=p.get('[data-st-select="access"]'); input.value=value;
    input.dispatchEvent(new p.window.Event('change',{bubbles:true}));
  }
  searchBarrel(page);
  assert.equal(Boolean(page.window.document.querySelector(row)),false);
  page.get('[data-st-locked]').click();
  const signal=page.get(row).closest('article'); signal.querySelector('[data-st-expand]').click();
  assert.ok(signal.querySelector('a[href="https://tarkov-market.com/season-1/battle-pass"]'));
  signal.querySelector('[data-st-show-reward]').click();
  assert.ok(page.window.document.activeElement===page.get(checkbox));
  page.get(checkbox).click();
  assert.match(page.get('[data-st-reward-status]').textContent,/unlock recorded/);
  assert.equal(Boolean(page.window.document.querySelector(row)),false);
  access(page,'character');
  assert.ok(page.get(row));
  const storage=page.window.localStorage;
  storage.setItem(profileKey+'.pve',JSON.stringify(profile));
  selectMode(page,'pve');
  await waitForState(()=>page.window.document.title.includes('PvE') && page.window.document.querySelector(checkbox)?.checked,'PvE reads the account claim');
  const restored=await load('stonks',undefined,storage);
  assert.equal(restored.get(checkbox).checked,true);
  searchBarrel(restored);
  assert.ok(restored.get(row));
  restored.get(checkbox).click();
  assert.equal(Boolean(restored.window.document.querySelector(row)),false);
  selectMode(restored,'regular');
  await waitForState(()=>restored.window.document.title.includes('PvP') && !restored.window.document.title.includes('PvE') && restored.window.document.querySelector(checkbox)?.checked===false,'removal is shared with PvP');
  searchBarrel(restored);
  assert.equal(Boolean(restored.window.document.querySelector(row)),false);
});

test('Season 2 draft survives reload and is explicitly applied to a fresh UNTAR character', async t => {
  const snapshot = JSON.parse(gunzipSync(await readFile(new URL(snapshotPath('seasonal'),publicData))));
  const kord = snapshot.source.season;
  const untar = {id:'test-untar-control',name:'UNTAR Control',start:kord.end,end:kord.end+10000000};
  let season = kord;
  t.mock.method(Date,'now',() => season.start + 1);
  const load = browser(t,url => url === '/data/' + snapshotPath('seasonal')
    ? new Response(JSON.stringify({...snapshot,source:{...snapshot.source,season}})) : fetchFixture(url));
  const card = '[data-season-modifier="safecracker"]';
  let page = await load('modifiers');
  const lookup = selector => page.window.document.querySelector(selector);
  assert.equal(lookup('[data-nav="modifiers"]'),null);
  assert.equal(page.window.location.hash,'#dashboard');
  selectMode(page,'seasonal');
  await waitForState(()=>lookup('[data-nav="modifiers"]'),'Seasonal navigation');
  page.get('[data-nav="modifiers"]').click();
  await waitForState(()=>lookup(card),'UNTAR preview');
  page.get(card).click();
  const read = id => JSON.parse(page.window.localStorage.getItem(profileKey+'.seasonal.'+id));
  await waitForState(()=>read(kord.id)?.untarPlan?.includes('safecracker'),'draft saved');
  assert.equal(read(kord.id).seasonModifiers,undefined);
  page=await load('modifiers',undefined,page.window.localStorage);
  assert.equal(page.get(card).checked,true);
  season=untar;
  page=await load('modifiers',undefined,page.window.localStorage);
  assert.equal(page.get(card).checked,false);
  page.get('[data-import-modifiers]').click();
  await waitForState(()=>read(untar.id)?.seasonModifiers?.includes('safecracker'),'UNTAR choices saved');
  const filter=page.get('[data-modifier-filter]');
  filter.value='selected';
  filter.dispatchEvent(new page.window.Event('change',{bubbles:true}));
  assert.equal(lookup('[data-modifier-row="introvert"]').hidden,true);
  assert.equal(lookup('[data-modifier-row="safecracker"]').hidden,false);
  page.get(card).click();
  await waitForState(()=>read(untar.id)?.seasonModifiers?.length===0,'changed independent picks');
  assert.deepEqual(read(kord.id).untarPlan,['safecracker']);
  selectMode(page,'pve');
  await waitForState(()=>page.window.location.hash==='#dashboard','permanent mode leaves seasonal view');
  assert.equal(lookup('[data-nav="modifiers"]'),null);
});

test('weekly recap records normal quest, hideout and skill saves once and isolates character modes',async t=>{
  const load=browser(t);
  const quest=logQuests.first;
  const page=await load('quests/side?quest='+quest,{edition:'standard',faction:'USEC',activeQuests:[quest]});
  page.get('[data-complete="'+quest+'"]').click();
  await waitForState(()=>page.profile().completedQuests.includes(quest),'quest recorded');

  async function visit(route,selector) {
    page.window.location.hash='#'+route;
    await waitForState(()=>page.window.document.querySelector(selector),'Expected '+route);
  }
  await visit('skills','.progress-page [data-search]');
  page.get('.progress-page [data-scope="all"]').click();
  const category=page.get('.progress-page select[data-group]');
  category.value='';
  category.dispatchEvent(new page.window.Event('change',{bubbles:true}));
  const search=page.get('[data-search]');
  search.value='Endurance';
  search.dispatchEvent(new page.window.Event('input',{bubbles:true}));
  if (page.get('[data-expand="Endurance"]').getAttribute('aria-expanded') === 'false') page.get('[data-expand="Endurance"]').click();
  page.get('[data-skill="Endurance"][data-step="1"]').click();
  await visit('hideout?station='+workbenchId,workbenchLevel);
  selectField(page,workbenchLevel,'1');
  await visit('dashboard','.weekly-recap');
  const entries=target=>Object.fromEntries(Array.from(target.window.document.querySelectorAll('.weekly-recap-stats dt'),dt=>[dt.textContent,dt.nextElementSibling.textContent]));
  assert.equal(entries(page)['Tasks completed'],'1');
  assert.equal(entries(page)['Skill levels'],'+1');
  assert.equal(entries(page)['Hideout tiers'],'+1');
  assert.equal(page.profile().progressRecap.filter(row=>row.metric==='task').length,1);

  const restored=await load('dashboard',page.profile(),page.window.localStorage);
  assert.deepEqual(entries(restored),entries(page));
  const saved=restored.profile().progressRecap;
  selectMode(restored,'pve');
  await waitForState(()=>restored.window.localStorage.getItem(modeKey)==='pve'
    && entries(restored)['Tasks completed']==='0','PvE starts with no recap');
  assert.equal(entries(restored)['Skill levels'],'0');
  selectMode(restored,'regular');
  await waitForState(()=>restored.window.localStorage.getItem(modeKey)==='regular'
    && entries(restored)['Tasks completed']==='1','PvP recap returns');
  assert.deepEqual(restored.profile().progressRecap,saved);
});
