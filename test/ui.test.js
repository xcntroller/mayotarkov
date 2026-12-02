import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn, setTimeout as delay } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';

const markup = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const profileKey = 'tarkov-buddy.profile.v1';
const modeKey = 'tarkov-buddy.mode.v1';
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
    return [mode, JSON.parse(gunzipSync(bytes))];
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

// Boot the real application against its offline snapshot. A new window simulates
// a reload; only the serialized browser profile passes between windows.
function browser(t, fetcher = fetchFixture) {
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

  return async function load(route, savedProfile, previousStorage) {
    const window = new Window({
      url: `https://tarkov-buddy.test/#${route}`,
      settings: { disableJavaScriptFileLoading: true, enableImageFileLoading: false },
    });
    windows.push(window);
    for (const key of ['window', 'document', 'location', 'localStorage', 'CSS', 'HTMLImageElement', 'matchMedia']) {
      if (!original.has(key)) original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, value: key === 'matchMedia' ? window.matchMedia.bind(window) : window[key] });
    }
    window.document.write(markup);
    window.document.close();
    const writes = t.mock.method(window.Storage.prototype, 'setItem');
    if (previousStorage) {
      for (let i = 0; i < previousStorage.length; i++) {
        const key = previousStorage.key(i);
        window.localStorage.setItem(key, previousStorage.getItem(key));
      }
    }
    if (savedProfile) window.localStorage.setItem(profileKey, JSON.stringify(savedProfile));
    await import(`../src/app.js?ui-test=${++loadNumber}`);
    const get = selector => {
      const element = window.document.querySelector(selector);
      assert.ok(element, `Expected a control matching ${selector}`);
      return element;
    };
    const profile = () => JSON.parse(window.localStorage.getItem(profileKey));
    return { window, get, profile, writes };
  };
}

test('complete a tracked quest, open it in Completed, and return it to Tracked', async t => {
  const { get, profile } = await browser(t)('quests');
  const quest = get('[data-track][aria-pressed="true"]').dataset.track;
  get(`[data-expand="${quest}"]`).click();
  const objective = get(`input[data-quest="${quest}"]`);
  objective.click();
  assert.ok(profile().completedObjectives[quest].includes(objective.dataset.objective));

  get(`[data-complete="${quest}"]`).click();
  assert.ok(profile().completedQuests.includes(quest));
  assert.ok(!profile().trackedQuests.includes(quest));
  get('[data-scope="completed"]').click();
  const reopen = get(`[data-complete="${quest}"]`);
  assert.equal(reopen.textContent, 'Reopen quest');
  reopen.click();

  get('[data-scope="tracked"]').click();
  assert.ok(profile().trackedQuests.includes(quest));
  assert.ok(!profile().completedQuests.includes(quest));
  assert.equal(get(`[data-track="${quest}"]`).getAttribute('aria-pressed'), 'true');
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
  const { window, get } = await browser(t)('quests');
  const trackerButton = [...window.document.querySelectorAll('[data-expand]')].find(
    button => button.querySelector('strong').textContent === 'First in Line'
  );
  assert.ok(trackerButton, 'First in Line should be visible in the tracker');
  const quest = trackerButton.dataset.expand;
  if (trackerButton.getAttribute('aria-expanded') !== 'true') trackerButton.click();
  await window.happyDOM.waitUntilComplete();

  get(`[data-show-map="${quest}"]`).click();
  await window.happyDOM.waitUntilComplete();
  assert.ok(window.location.hash.startsWith('#maps?'));
  assert.equal(new URLSearchParams(window.location.hash.split('?')[1]).get('quest'),quest);
  assert.match(get('.qm-canvas').getAttribute('aria-label'), /^Ground Zero quest map/);
  assert.equal(get('[data-qm-select="quest"] option[selected]').value, quest);
  assert.equal(get('.qm-picked h3').textContent, 'First in Line');
  assert.ok(get('[data-qm-pin][aria-pressed="true"]'));

  get(`.qm-picked [data-qm-open="${quest}"]`).click();
  await window.happyDOM.waitUntilComplete();
  assert.equal(window.location.hash, '#quests');
  assert.equal(get(`[data-expand="${quest}"]`).getAttribute('aria-expanded'), 'true');
  assert.ok(get(`#quest-detail-${quest} input[data-objective]`));
});


test('a bookmarked untracked quest opens on its saved map after reload', async t => {
  const shoreline = JSON.parse(atlas).maps.find(map => map.slug === 'shoreline');
  const quest = shoreline.locations[0].questId;
  const route = 'maps?' + new URLSearchParams({map:'shoreline',quest,scope:'all'});
  const load = browser(t);
  const first = await load(route, {trackedQuests:[]});
  await first.window.happyDOM.waitUntilComplete();
  assert.match(first.get('.qm-canvas').getAttribute('aria-label'), /^Shoreline quest map/);
  assert.equal(first.get('[data-qm-select="map"] option[selected]').value, shoreline.id);
  assert.equal(first.get('[data-qm-select="quest"] option[selected]').value, quest);
  assert.equal(first.get('[data-qm-scope="all"]').getAttribute('aria-pressed'),'true');
  const again = await load(first.window.location.hash.slice(1),{trackedQuests:[]});
  await again.window.happyDOM.waitUntilComplete();
  assert.equal(again.get('[data-qm-select="quest"] option[selected]').value,quest);
});

test('quest lists and recorded objectives follow each character, including after reload', async t => {
  const data = await gameDataByMode();
  const load = browser(t);
  const page = await load('quests');
  const firstInLine = data.regular.quests.find(quest => quest.name === 'First in Line');
  const quest = firstInLine.id;
  const objective = firstInLine.objectives[0].id;
  function checkbox(current) {
    current.get('[data-scope="all"]').click();
    const row = current.get(`[data-expand="${quest}"]`);
    if (row.getAttribute('aria-expanded') === 'false') row.click();
    return current.get(`[data-quest="${quest}"][data-objective="${objective}"]`);
  }
  async function changeCharacter(mode) {
    selectMode(page, mode);
    await waitForState(
      () => page.window.document.querySelector('[data-scope="all"] span')?.textContent === String(data[mode].quests.length),
      `Expected the bundled ${mode} quest list`
    );
    assert.equal(page.window.location.hash, '#quests');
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

  const reloaded = await load('quests', undefined, page.window.localStorage);
  assert.equal(reloaded.get('[data-mode-select]').value, 'pve');
  assert.equal(reloaded.get('[data-scope="all"] span').textContent, String(data.pve.quests.length));
  reloaded.get('[data-scope="completed"]').click();
  assert.ok(reloaded.get(`[data-expand="${quest}"]`));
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
      assert.equal(star().getAttribute('aria-pressed'), 'true');
      star().click();
      assert.equal(star().getAttribute('aria-pressed'), 'false');
      const suffix = mode === 'seasonal' ? `${mode}.${data.seasonal.source.season.id}` : mode;
      const saved = JSON.parse(page.window.localStorage.getItem(profileKey + '.' + suffix));
      assert.ok(!saved.watchlist.includes(gpu.id));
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
  })('quests');
  const count = () => page.window.document.querySelector('[data-scope="all"] span')?.textContent;
  selectMode(page, 'pve');
  await requested.promise;
  selectMode(page, 'seasonal');
  await waitForState(() => count() === String(data.seasonal.quests.length), 'Seasonal quests should display while PvE is still loading');
  release.resolve();
  await consumed.promise;
  await nextTurn();

  assert.equal(page.get('[data-mode-select]').value, 'seasonal');
  assert.equal(page.window.localStorage.getItem(modeKey), 'seasonal');
  assert.equal(count(), String(data.seasonal.quests.length));
  assert.equal(page.window.location.hash, '#quests');
});

test('an ended season stays browsable offline and archived profiles cannot be edited', async t => {
  const { seasonal } = await gameDataByMode();
  const season = seasonal.source.season;
  t.mock.method(Date, 'now', () => season.end + 1);
  const page = await browser(t)('quests');
  const quest = seasonal.quests.find(row => row.name === 'First in Line');
  const offering = seasonal.items.find(row => row.slug === 'sas-drive');
  const key = `${profileKey}.seasonal.${season.id}`;
  const archived = JSON.stringify({
    trackedQuests: [quest.id], skillLevels: { Endurance: 2 }, cultistSlots: [offering.id], watchlist: []
  });
  page.window.localStorage.setItem(key, archived);
  selectMode(page, 'seasonal');
  await waitForState(() => page.window.document.querySelector('[data-refresh-mode]'), 'Expected the archived season refresh control');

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
  page.get('[data-scope="tracked"]').click();
  const row = page.get(`[data-expand="${quest.id}"]`);
  if (row.getAttribute('aria-expanded') === 'false') row.click();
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
