import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Window } from 'happy-dom';

const markup = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const profileKey = 'tarkov-buddy.profile.v1';
const snapshot = await readFile(new URL('../public/data/snapshot.json.gz', import.meta.url));
const atlas = await readFile(new URL('../public/data/quest-maps.json', import.meta.url));
let loadNumber = 0;

// Boot the real application against its offline snapshot. A new window simulates
// a reload; only the serialized browser profile passes between windows.
function browser(t) {
  const windows = [];
  const original = new Map();
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/data/snapshot.json.gz') return new Response(snapshot);
    if (url === '/data/quest-maps.json') return new Response(atlas);
    throw new Error('Offline test');
  });
  t.mock.method(globalThis, 'setInterval', () => 0);
  t.after(async () => {
    for (const window of windows) await window.happyDOM.close();
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });

  return async function load(route, savedProfile) {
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
