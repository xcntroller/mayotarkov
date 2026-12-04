import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import lightkeeper from '../src/lightkeeper.json' with { type: 'json' };
import { bindQuests, focusQuest, renderQuests } from '../src/quests.js';
import { bindTaskOverview, renderTaskOverview } from '../src/task-overview.js';
import { esc, icon } from '../src/ui.js';

const quests = [
  { id: 'jaeger-offer', name: 'Acquaintance', trader: 'Jaeger', kappaRequired: true },
  { id: 'direct', name: 'Direct story assignment', trader: 'Jaeger' },
  { id: 'accepted', name: 'Previously accepted task', trader: 'Jaeger' },
  { id: 'ref-offer', name: 'Ref offer', trader: 'Ref' },
  { id: 'chapter', name: 'Story chapter', kind: 'story' },
];

function workspace(t, page) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const ctx = {
    esc, icon, data: { quests, source: { season: { id: t.name } } },
    questTab: 'side', state: { activeQuests: ['accepted'], trackedQuests: ['jaeger-offer'] },
    availability: new Map([
      ['jaeger-offer', { status: 'blocked', traderLocked: true, reasons: [] }],
      ['direct', { status: 'available', traderLocked: false, reasons: [] }],
      ['accepted', { status: 'active', reasons: [] }],
      ['ref-offer', { status: 'blocked', traderLocked: true, reasons: [] }],
      ['chapter', { status: 'blocked', reasons: [] }],
    ]),
  };
  const overview = page === 'Overview';
  function render() {
    container.innerHTML = overview ? renderTaskOverview(ctx) : renderQuests(ctx);
    if (overview) bindTaskOverview(ctx, container);
    else bindQuests(ctx, container);
  }
  render();
  function element(selector) {
    const node = container.querySelector(selector);
    assert.ok(node, 'Expected ' + selector);
    return node;
  }
  const scopeFilter = key => overview ? `[data-to-filter="${key}"]` : `[data-q-filter="${key}"]`;
  function filter(key, value) {
    const search = key === 'search';
    const node = element(search ? (overview ? '[data-to-search]' : '[data-search]') : scopeFilter(key));
    node.value = value;
    node.dispatchEvent(new window.Event(search ? 'input' : 'change', { bubbles: true }));
  }
  function visible(id) {
    const attribute = overview ? 'data-to-quest' : 'data-quest-select';
    return Boolean(container.querySelector(`[${attribute}="${id}"]`));
  }
  return { ctx, render, element, filter, visible, scope: () => element(scopeFilter('scope')).value };
}

for (const page of ['Overview', 'Side tasks']) {
  test(page + ' defaults to the trader roster and can search or plan across locked offers', t => {
    const { ctx, render, element, filter, visible, scope } = workspace(t, page);
    assert.equal(scope(), 'roster');
    assert.equal(visible('jaeger-offer'), false);
    assert.equal(visible('direct'), true, 'A direct story offer stays visible');
    assert.equal(visible('accepted'), true);
    if (page === 'Overview') assert.match(element('[role="status"]').textContent, /2 tasks across 1 trader/);

    filter('search', 'Acquaintance');
    assert.equal(scope(), 'all');
    assert.equal(visible('jaeger-offer'), true);
    filter('search', '');
    assert.equal(scope(), 'roster');
    assert.equal(visible('jaeger-offer'), false);
    filter('goal', 'kappa');
    assert.equal(visible('jaeger-offer'), true);
    filter('scope', 'active');
    assert.equal(visible('jaeger-offer'), false, 'An explicit status still applies during goal planning');
    filter('search', 'Acquaintance');
    assert.equal(visible('jaeger-offer'), false, 'A search still respects the chosen status');

    filter('search', '');
    filter('goal', 'all');
    for (const scope of ['all', 'blocked', 'tracked']) {
      filter('scope', scope);
      assert.equal(visible('jaeger-offer'), true, 'Explicit scope ' + scope + ' includes the locked offer');
    }
    filter('scope', 'roster');
    assert.equal(visible('jaeger-offer'), false);
    ctx.availability.set('jaeger-offer', { status: 'blocked', traderLocked: false, reasons: [] });
    render();
    assert.equal(visible('jaeger-offer'), true, 'An unlocked trader can show tasks with other unmet requirements');
  });
}

test('Side tasks allows browsing a locked trader and opening a locked quest link', t => {
  const { ctx, render, element, filter, visible } = workspace(t, 'Side tasks');
  filter('trader', 'Ref');
  assert.equal(visible('ref-offer'), true);
  filter('trader', '');
  assert.equal(visible('ref-offer'), false);
  focusQuest('jaeger-offer');
  render();
  assert.equal(element('.q-dossier h2').textContent, 'Acquaintance');
  assert.equal(element('[data-quest-select="jaeger-offer"]').getAttribute('aria-current'), 'true');

  ctx.questTab = 'storyline';
  render();
  assert.equal(element('[data-q-filter="scope"]').value, 'all');
  assert.equal(visible('chapter'), true);
});

test('Introduction identifies its trader unlock reward in the seasonal dossier', async t => {
  const { ctx, render, element } = workspace(t, 'Side tasks');
  const snapshot = await readFile(new URL('../public/data/snapshot-seasonal.json.gz', import.meta.url));
  const introduction = JSON.parse(gunzipSync(snapshot)).quests.find(q => q.slug === 'introduction');
  assert.ok(introduction);
  ctx.mode = 'seasonal';
  ctx.data.source.mode = 'seasonal';
  ctx.data.quests = [introduction];
  ctx.availability.set(introduction.id, { status: 'available', reasons: [] });
  const jaeger = '5c0647fdd443bc2504c2d371';
  ctx.traderProgress = new Map([[jaeger, { id: jaeger, name: 'Jaeger' }]]);
  render();
  assert.match(element('.q-dossier').textContent, /Unlocks Jaeger on completion/i);
});

test('Side dossiers distinguish trader rewards triggered by accepting or failing a task', t => {
  const { ctx, render, element } = workspace(t, 'Side tasks');
  ctx.data.quests = [{
    id: 'alternate-rewards', trader: 'Therapist', name: 'Alternate rewards',
    traderUnlockRewards: [{ stage: 'start', traderId: 'ref' }, { stage: 'failure', traderId: 'skier' }],
  }];
  ctx.availability.set('alternate-rewards', { status: 'available', reasons: [] });
  ctx.traderProgress = new Map([['ref', { id: 'ref', name: 'Ref' }], ['skier', { id: 'skier', name: 'Skier' }]]);
  render();
  const dossier = element('.q-dossier').textContent;
  assert.match(dossier, /Unlocks Ref on acceptance/i);
  assert.match(dossier, /Unlocks Skier on failure/i);
});

test('Getting Acquainted cites its supplemental Lightkeeper unlock in permanent PvE', t => {
  const { ctx, render, element } = workspace(t, 'Side tasks');
  const quest = lightkeeper.quests.find(q => q.slug === 'getting-acquainted');
  const traderId = '638f541a29ffd1183d187f57';
  assert.ok(quest);
  ctx.data = { source: { mode: 'pve' }, quests: [quest] };
  ctx.availability.set(quest.id, { status: 'blocked', reasons: [] });
  ctx.traderProgress = new Map([[traderId, { id: traderId, name: 'Lightkeeper' }]]);
  render();
  assert.match(element('.q-trader-reward').textContent, /Unlocks Lightkeeper on completion/i);
  assert.match(element('.q-trader-reward a').href, /^https:\/\/steamcommunity\.com\//);
});
