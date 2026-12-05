import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Window } from 'happy-dom';
import { esc, formatMoney, icon } from '../src/ui.js';
import { renderOverview } from '../src/overview.js';

const input = { itemId: 'bolt', name: 'Bolts', count: 2, price: 500, tool: false };
const tool = { itemId: 'wrench', name: 'Wrench', count: 1, price: 5000, tool: true };
const sample = { id: 'a', name: 'Med pack', itemId: 'kit', station: 'Medstation', level: 2, duration: 7200,
  count: 2, cost: 1000, revenue: 1600, profit: 600, profitPerHour: 300, saleVendor: 'Therapist', inputs: [input, tool], taskUnlock: 'q', stationId:'med', gameEditions:[], unlockPaths:[{taskUnlock:'q',unlockStages:['start']}] };
const sampleData = { hideoutStations:[{id:'med',name:'Medstation',levels:[{level:1},{level:2}]},{id:'bench',name:'Workbench',levels:[{level:1}]}], quests: [{ id: 'q', name: 'First Aid' }], crafts: [sample,
  { ...sample, id: 'b', name: 'Wire', station: 'Workbench', stationId:'bench', level: 1, cost: 200, revenue: 400, profit: 200, profitPerHour: 400, duration: 1800, inputs: [] },
  { ...sample, id: 'c', name: 'Zero cost', cost: 0, revenue: 50, profit: 50, profitPerHour: null, duration: 0, inputs: [] },
  { ...sample, id: 'd', name: 'Unquoted', cost: null, revenue: 100, profit: null, profitPerHour: null },
  { ...sample, id: 'e', name: 'Loss', cost: 500, revenue: 400, profit: -100, profitPerHour: -50 },
  { ...sample, id: 'f', name: 'No sale', cost: 300, revenue: null, profit: null, profitPerHour: null },
] };

async function view(t, data = sampleData) {
  const window = new Window({ settings: { enableImageFileLoading: false } });
  t.after(() => window.happyDOM.close());
  const root = window.document.createElement('main');
  window.document.body.append(root);
  const { renderEconomy, bindEconomy } = await import('../src/economy.js?crafts=' + encodeURIComponent(t.name));
  const opened = [];
  const ctx = { route: 'crafts', data, state: {}, esc, formatMoney, icon, openItem: id => opened.push(id), rerender() {
    root.innerHTML = renderEconomy(ctx);
    bindEconomy(ctx, root);
  } };
  ctx.rerender();
  const get = selector => { const el = root.querySelector(selector); assert.ok(el, selector); return el; };
  const set = (selector, value, event) => {
    const el = get(selector);
    el.value = value;
    el.dispatchEvent(new window.Event(event, { bubbles: true }));
  };
  return { ctx, opened, get, rows: () => [...root.querySelectorAll('.ec-craft-row')], names: () => [...root.querySelectorAll('.ec-craft-title strong')].map(e => e.textContent),
    filter: (key, value) => set(`[data-ec-filter="${key}"]`, value, 'change'),
    numeric: (key, value) => set(`[data-craft-limit="${key}"]`, value, 'input'), search: value => set('[data-ec-query]', value, 'input') };
}

const cell = (row, label) => row.querySelector(`[data-label="${label}"]`).textContent;

test('craft ledger displays batch cost, net sale proceeds, profit, ROI and rate with expandable unlocks and ingredients', async t => {
  const page = await view(t);
  page.filter('access','all');
  page.search('wrench');
  assert.deepEqual(page.names(), ['Med pack ×2']);
  const row = page.rows()[0];
  assert.match(row.querySelector('small').textContent, /Medstation · Lv. 2 · 2h 0m/);
  assert.deepEqual(['Craft cost', 'Sale proceeds', 'Est. profit', 'Profit %', 'Profit / hour'].map(label => cell(row, label)),
    ['₽1,000', '₽1,600', '+₽600', '+60%', '+₽300']);
  const trigger = row.querySelector('[data-craft-detail]');
  const detail = page.get('#' + trigger.getAttribute('aria-controls'));
  assert.equal(detail.hidden, true);
  trigger.click();
  assert.equal(detail.hidden, false);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  for (const phrase of ['Accept First Aid', 'Reusable tool', 'Excluded', 'Therapist', 'base fee', '₽500 each']) assert.ok(detail.textContent.includes(phrase), phrase);
  detail.querySelector('[data-ec-item="bolt"]').click();
  detail.querySelector('[data-ec-item="kit"]').click();
  assert.deepEqual(page.opened, ['bolt', 'kit']);
  trigger.click();
  assert.equal(detail.hidden, true);
});

test('craft rankings and station, level, cost and ROI filters handle missing quotes, losses and a zero cost', async t => {
  const page = await view(t);
  page.filter('access','all');
  assert.equal(page.names()[0], 'Wire ×2');
  page.filter('sort', 'profit'); assert.equal(page.names()[0], 'Med pack ×2');
  page.filter('sort', 'revenue'); assert.equal(page.names()[0], 'Med pack ×2');
  page.filter('sort', 'roi'); assert.equal(page.names()[0], 'Wire ×2');
  page.filter('sort', 'cost'); assert.equal(page.names()[0], 'Zero cost ×2');
  assert.equal(cell(page.rows()[0], 'Profit %'), 'N/A');
  assert.equal(cell(page.rows()[0], 'Profit / hour'), '—');
  page.filter('sort', 'duration'); assert.equal(page.names()[0], 'Wire ×2');
  assert.equal(page.names().at(-1), 'Zero cost ×2');
  page.get('[data-ec-toggle="profitable"]').click();
  page.filter('sort', 'cost'); assert.equal(page.names().at(-1), 'Unquoted ×2');
  assert.equal(cell(page.rows().at(-1), 'Est. profit'), '—');
  assert.equal(cell(page.rows().find(row => row.textContent.includes('No sale')), 'Sale proceeds'), '—');
  page.numeric('maxCost', '0'); assert.deepEqual(page.names(), ['Zero cost ×2']);
  page.numeric('maxCost', '500'); assert.ok(!page.names().includes('Unquoted ×2'));
  page.numeric('minRoi', '-20'); assert.deepEqual(page.names(), ['Wire ×2', 'Loss ×2']);
  page.numeric('minRoi', '61'); assert.deepEqual(page.names(), ['Wire ×2']);
  page.numeric('maxCost', '-2'); assert.equal(page.get('[data-craft-limit="maxCost"]').getAttribute('aria-invalid'), 'true');
  assert.equal(page.get('#ec-cost-error').hidden, false);
  page.numeric('maxCost', '2.5'); assert.equal(page.get('#ec-cost-error').hidden, false);
  page.numeric('maxCost', ''); assert.equal(page.get('#ec-cost-error').hidden, true);
  page.numeric('minRoi', ''); page.filter('maxLevel', '1'); assert.deepEqual(page.names(), ['Wire ×2']);
  page.filter('station', 'Medstation'); assert.deepEqual(page.names(), []);
  page.filter('maxLevel', ''); assert.equal(page.names().length, 5);
});

test('craft estimates follow the selected PvP, PvE and seasonal datasets', async t => {
  const page = await view(t);
  const revenues = new Set();
  for (const suffix of ['', '-pve', '-seasonal']) {
    const bytes = await readFile(new URL(`../public/data/snapshot${suffix}.json.gz`, import.meta.url));
    page.ctx.data = JSON.parse(gunzipSync(bytes));
    page.ctx.rerender();
    page.filter('access','all');
    const expected = page.ctx.data.crafts.filter(c => c.profit > 0).sort((a,b) => b.profitPerHour - a.profitPerHour || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))[0];
    assert.ok(page.names()[0].startsWith(expected.name));
    assert.equal(cell(page.rows()[0], 'Sale proceeds'), formatMoney(expected.revenue));
    assert.equal(cell(page.rows()[0], 'Craft cost'), formatMoney(expected.cost));
    revenues.add(expected.revenue);
  }
  assert.ok(revenues.size > 1, 'Mode-specific quotes produce distinct actual estimates');
});

test('craft limits show the number applied and retain the open panel and focused field after sorting', async t => {
  const page = await view(t);
  const panel = page.get('[data-craft-limits]');
  assert.equal(panel.open,false);
  panel.open = true;
  page.numeric('minRoi','0');
  assert.equal(page.get('[data-craft-limit-count]').textContent,'(1)');
  page.filter('maxLevel','2');
  const next = page.get('[data-ec-filter="maxLevel"]');
  assert.equal(next.ownerDocument.activeElement,next);
  assert.equal(page.get('[data-craft-limits]').open,true);
  assert.equal(page.get('[data-craft-limit-count]').textContent,'(2)');
  page.numeric('minRoi','');
  assert.equal(page.get('[data-craft-limit-count]').textContent,'(1)');
  page.filter('maxLevel','');
  assert.equal(page.get('[data-craft-limit-count]').textContent,'');
});

test('My hideout opens with built and quest-unlocked recipes and provides explicit full browsing',async t => {
  const page = await view(t);
  assert.equal(page.get('[data-ec-filter="access"]').value,'character');
  assert.deepEqual(page.names(),[]);
  page.get('[data-ec-all-crafts]').click();
  assert.ok(page.names().includes('Med pack ×2'));
  assert.match(page.get('#craft-detail-a').textContent,/Build Medstation to level 2 \(currently 0\)/);
  page.ctx.state = {hideoutLevels:{med:1,bench:1},activeQuests:['q']};
  page.filter('access','character');
  assert.deepEqual(page.names(),['Wire ×2']);
  page.ctx.state.hideoutLevels.med = 2;page.ctx.rerender();
  assert.ok(page.names().includes('Med pack ×2'));
  page.ctx.state.activeQuests=[];page.ctx.rerender();
  assert.deepEqual(page.names(),[]);
});

test('Journal and Crafts rank the same accessible recipes using the UNTAR character’s own sale prices', async t => {
  const data = {
    ...sampleData, quests:[], source:{mode:'seasonal',season:{id:'next',name:'UNTAR Control'}},
    fleaMarket:{enabled:true}, items:[], crafts:[],
  };
  // The old feed ranks the flea-only winner first. Under No Flea Market
  // its trader payout is a loss, so the two tied cash sales lead instead.
  for (const [name,baseProfit,payout,level] of [
    ['Flea winner',9000,10,1], ['Zeta',600,460,1], ['Alpha',300,460,1], ['Locked',9500,9000,2],
  ]) {
    data.items.push({id:name,sellOffers:[{vendor:'Therapist',traderId:'therapist',price:payout}]});
    data.crafts.push({...sample,id:name,itemId:name,name,station:'Workbench',stationId:'bench',level,
      duration:3600,count:1,cost:60,profit:baseProfit,profitPerHour:baseProfit,
      inputs:[{...input,count:1}],taskUnlock:null,unlockPaths:[]});
  }
  data.items.push({id:'bolt',buyOffers:[{traderId:'mechanic',vendor:'Mechanic',price:60}]});
  const original = structuredClone(data);
  const page = await view(t,data);
  Object.assign(page.ctx,{mode:'seasonal',availability:new Map(),state:{level:1,hideoutLevels:{bench:1},seasonModifiers:['no-flea-market']}});
  page.ctx.rerender();
  const craftRows = page.rows().map(row => [row.querySelector('.ec-craft-title strong').textContent,cell(row,'Profit / hour')]);
  const journal = page.rows()[0].ownerDocument.createElement('main');
  journal.innerHTML = renderOverview(page.ctx);
  const journalRows = [...journal.querySelectorAll('.craft-ledger tbody tr')].map(row => [
    row.querySelector('th strong').textContent,row.cells[3].textContent,
  ]);
  assert.deepEqual(craftRows,[['Alpha','+₽400'],['Zeta','+₽400']]);
  assert.deepEqual(journalRows,craftRows);
  assert.deepEqual(data,original);
});
