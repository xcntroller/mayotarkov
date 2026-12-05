import test from 'node:test';
import { checkedQuestChoices, setQuestChoices } from './helpers/quest-filters.js';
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
  { id: 'ref-offer', kind: 'side', name: 'Ref offer', trader: 'Ref' },
  { id: 'event-task', kind: 'event', eventId: 'promotion', name: 'Limited-time promotion', trader: 'Jaeger' },
  { id: 'chapter', name: 'Story chapter', kind: 'story' },
];

function workspace(t, page) {
  const window = new Window();
  t.after(() => window.happyDOM.close());
  const container = window.document.body;
  const ctx = {
    esc, icon, data: { quests, source: { season: { id: t.name } } },
    questTab: 'side', state: { activeQuests: ['accepted', 'event-task'], trackedQuests: ['jaeger-offer', 'event-task'] },
    availability: new Map([
      ['jaeger-offer', { status: 'blocked', reasons: [] }],
      ['direct', { status: 'available', reasons: [] }],
      ['accepted', { status: 'active', reasons: [] }],
      ['ref-offer', { status: 'blocked', reasons: [] }],
      ['event-task', { status: 'active', reasons: [] }],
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
  function filter(key, value) {
    if (key !== 'search') return setQuestChoices(container,key,value);
    const node = element(overview ? '[data-to-search]' : '[data-search]');
    node.value = value;
    node.dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  const row = id => container.querySelector(`[${overview ? 'data-to-quest' : 'data-quest-select'}="${id}"]`);
  ctx.rerender = render;
  return { ctx, render, element, filter, row, scope: () => checkedQuestChoices(container,'scope')[0] || 'all' };
}

for (const page of ['Overview', 'Side tasks']) {
  test(page + ' excludes event quests from the catalogue, tracked results and task counts', t => {
    const { ctx, render, element, filter, row } = workspace(t, page);
    assert.ok(row('jaeger-offer'), 'Legacy side tasks with no kind remain in the catalogue');
    assert.equal(row('event-task'), null);
    if (page === 'Overview') {
      assert.match(element('[role="status"]').textContent, /4 tasks across 2 traders/);
      assert.match(element('[data-to-trader="Jaeger"]').textContent, /1 Active/);
    } else {
      assert.equal(element('[data-quest-total]').textContent, '4');
      focusQuest('event-task');
      render();
      assert.notEqual(element('.q-dossier h2').textContent, 'Limited-time promotion');
      ctx.questTab = 'storyline';
      render();
      assert.ok(row('chapter'));
      assert.equal(row('event-task'), null);
      ctx.questTab = 'side';
      render();
    }
    filter('scope', 'tracked');
    assert.ok(row('jaeger-offer'));
    assert.equal(row('event-task'), null);
    filter('scope', 'active');
    assert.ok(row('accepted'));
    assert.equal(row('event-task'), null);
  });

  test(page + ' shows locked offers in its default catalogue and respects each filter independently', t => {
    const { element, filter, row, scope } = workspace(t, page);
    assert.equal(scope(), 'all');
    assert.doesNotMatch(element('[data-qf-toolbar]').textContent, /My traders/);
    assert.equal(row('jaeger-offer').querySelector('.q-status').textContent, 'Locked');
    assert.equal(row('direct').querySelector('.q-status').textContent, 'Available');
    assert.equal(row('accepted').querySelector('.q-status').textContent, 'Active');
    assert.equal(row('chapter'), null);
    if (page === 'Overview') {
      assert.match(element('[role="status"]').textContent, /4 tasks across 2 traders/);
      element('[data-to-trader="Ref"]').click();
    }
    assert.equal(row('ref-offer').querySelector('.q-status').textContent, 'Locked');

    filter('scope', 'active');
    filter('search', 'Acquaintance');
    assert.equal(row('jaeger-offer'), null);
    filter('search', '');
    assert.equal(scope(), 'active');
    assert.ok(row('accepted'));
    filter('goal', 'kappa');
    assert.equal(row('jaeger-offer'), null);
    filter('scope', 'blocked');
    assert.ok(row('jaeger-offer'));
    assert.equal(row('accepted'), null);
    filter('goal', 'all');
    assert.equal(scope(), 'blocked');
    filter('scope', 'tracked');
    assert.ok(row('jaeger-offer'));
    assert.equal(row('ref-offer'), null);
    assert.equal(row('direct'), null);
    filter('search', 'No matching task');
    element(page === 'Overview' ? '[data-to-reset]' : '[data-q-reset]').click();
    assert.equal(scope(), 'all');
    assert.ok(row('jaeger-offer'));
    assert.ok(row('accepted'));
  });
}

test('Side tasks keeps the chosen status when filtering traders and opens locked quest links directly', t => {
  const { ctx, render, element, filter, row, scope } = workspace(t, 'Side tasks');
  filter('trader', 'Ref');
  assert.ok(row('ref-offer'));
  assert.equal(row('jaeger-offer'), null);
  filter('trader', '');
  assert.ok(row('jaeger-offer'));
  filter('scope', 'active');
  filter('trader', 'Ref');
  assert.equal(row('ref-offer'), null);
  assert.equal(scope(), 'active');
  focusQuest('jaeger-offer');
  render();
  assert.equal(element('.q-dossier h2').textContent, 'Acquaintance');
  assert.equal(element('.q-dossier .q-status').textContent, 'Locked');
  assert.equal(row('jaeger-offer').getAttribute('aria-current'), 'true');

  ctx.questTab = 'storyline';
  render();
  assert.equal(scope(), 'all');
  assert.ok(row('chapter'));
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
  assert.equal(element('.q-trader-reward').querySelector('a'),null);
  const links = [...element('.q-start-notes').querySelectorAll('a')].filter(a => a.hostname === 'steamcommunity.com');
  assert.equal(links.length,1);
  assert.match(links[0].textContent,/Battlestate Games announcement/);
});
