import { normalizeGameAmmo } from './game-ammo-data.js';
import { normalizeBarters } from './barter-data.js';
import { providerMode, seasonSchedule, snapshotFile } from './modes.js';
import { recipeRequirements } from './craft-access.js';
import { cashRewardIndex, itemMarket, marketRules } from './market-data.js';
import { normalizeTraderRestocks, questStanding, traderProgressionData } from './trader-data.js';
export { enrichDiscountHistory, loadPriceHistory } from './market-history.js';
import { withTaskCatalog } from './task-catalog.js';
import { outdatedQuestVersion, retirementApplies } from './quest-retirements.js';
import { hideoutSource, normalizeHideout, withHideoutCatalog } from './hideout-data.js';
import { missingGateFields, objectiveFacts, questFacts } from './quest-objectives.js';
import storyReference from './story-chapters.json' with { type: 'json' };

const FEED_ROOT = 'https://json.tarkov.dev/';
const FEEDS = ['items', 'items_en', 'tasks', 'tasks_en', 'traders', 'traders_en', 'crafts', 'hideout', 'hideout_en', 'maps_en'];
const QUEST_SCHEMA = 5;
export const MARKET_SCHEMA = 6;
const REFRESH_INTERVAL = 15 * 60 * 1000;
const REFERENCE_PATH = '/data/skill-reference.json';

const positive = value => Number.isFinite(value) && value > 0;
const title = slug => (slug || '').split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
const localize = (dict, key, fallback) => dict[key] || fallback || '';
const imageName = url => url?.split('/').pop();

function imageUrl(url, bundled) {
  if (!url || !url.startsWith('https://assets.tarkov.dev/')) return '';
  const file = imageName(url);
  return bundled.has(file) ? '/data/images/' + file : url;
}

// The Tarkov fee formula uses separate coefficients for the offered item and requested roubles.
export function fleaFee(base, price, rates, count = 1, feeMultiplier = 1) {
  if (!positive(base) || !positive(price) || !Number.isInteger(count) || count < 1
    || !Number.isFinite(feeMultiplier) || feeMultiplier < 0 || !Number.isFinite(rates?.sellOfferFeeRate)
    || rates.sellOfferFeeRate < 0 || !Number.isFinite(rates.sellRequirementFeeRate) || rates.sellRequirementFeeRate < 0) return null;
  let itemExponent = Math.log10(base / price);
  let cashExponent = -itemExponent;
  if (base > price) itemExponent = itemExponent ** 1.08;
  else cashExponent = cashExponent ** 1.08;
  const total = count * (base * rates.sellOfferFeeRate * 4 ** itemExponent
    + price * rates.sellRequirementFeeRate * 4 ** cashExponent);
  return Math.round(Math.min(Number.MAX_SAFE_INTEGER, total * feeMultiplier));
}

function validSeason(season) {
  return typeof season?.id === 'string' && season.id.length > 0
    && typeof season.name === 'string' && season.name.length > 0
    && Number.isFinite(season.start) && Number.isFinite(season.end) && season.start < season.end;
}

function activeSeason(season) {
  const now = Date.now();
  return validSeason(season) && season.start <= now && now < season.end;
}

export async function fetchFeeds(fetcher = fetch, mode = 'regular') {
  const prefix = FEED_ROOT + providerMode(mode) + '/';
  const endpoints = mode === 'seasonal' ? [...FEEDS, 'season_en','barters'] : [...FEEDS,'barters'];
  async function getFeed(name) {
    const response = await fetcher(prefix + name, {
      cache: 'no-cache',
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw new Error('Tarkov.dev returned ' + response.status + ' for ' + name);
    const { data } = await response.json();
    if (!data || !Object.keys(data).length) throw new Error('Tarkov.dev returned an empty ' + name + ' feed.');
    return { name, data, modified: response.headers.get('last-modified') };
  }
  // A rollover can happen while the independent catalogues download.
  const before = mode === 'seasonal' ? seasonSchedule((await getFeed('season')).data) : null;
  if (mode === 'seasonal' && !activeSeason(before)) throw new Error('Waiting for the next active season.');
  // Missing barter data only prevents attaching supplemental quest unlocks to
  // cash purchases; the rest of the mode's market and journal still work.
  const values = await Promise.all(endpoints.map(name => name === 'barters'
    ? getFeed(name).catch(() => ({name,data:null})) : getFeed(name)));
  const feeds = Object.fromEntries(values.map(({ name, data }) => [name, data]));
  if (mode === 'seasonal') {
    const after = seasonSchedule((await getFeed('season')).data);
    if (!activeSeason(after) || after.id !== before.id || after.start !== before.start || !feeds.season_en[after.name]) {
      throw new Error('Season changed while loading the catalogues.');
    }
    const currentFeeds = values.filter(feed => feed.name === 'items' || feed.name === 'tasks');
    // HTTP Last-Modified is only precise to a second. Missing evidence also
    // leaves the previous complete catalogue in place until the mirror catches up.
    if (!currentFeeds.every(feed => Date.parse(feed.modified) >= Math.floor(after.start / 1000) * 1000)) {
      throw new Error('Waiting for this season’s dated quest and item catalogues.');
    }
    const barterFeed = values.find(feed => feed.name === 'barters');
    if (Date.parse(barterFeed?.modified) < Math.floor(after.start / 1000) * 1000 || !Number.isFinite(Date.parse(barterFeed?.modified))) feeds.barters = null;
    feeds.season = after;
  }
  const sourceTime = values.find(feed => feed.name === 'items').modified;
  const modified = name => {
    const time = Date.parse(values.find(feed => feed.name === name).modified);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
  };
  const itemTime = Object.values(feeds.items.items).reduce((latest, item) => item.updated > latest ? item.updated : latest, '');
  return { feeds, mode, updatedAt: new Date(sourceTime || itemTime).toISOString(), questUpdatedAt: modified('tasks'), traderUpdatedAt: modified('traders'),
    hideoutUpdatedAt: modified('hideout'), hideoutLocalizedAt: modified('hideout_en'), bartersUpdatedAt: modified('barters') };
}

function normalizeItems(feeds, traderNames, bundled, mode) {
  const { items, handbookCategories, itemCategories, fleaMarket } = feeds.items;
  const language = feeds.items_en;
  const rules = marketRules(fleaMarket);
  const access = cashRewardIndex(feeds.tasks.tasks,feeds.barters,mode,feeds.season?.id);
  return Object.values(items).map(raw => {
    const category = handbookCategories[raw.handbookCategories?.[0]] || itemCategories[raw.categories?.[0]];
    const name = localize(language, raw.name, title(raw.normalizedName));
    const props = raw.properties;
    const preset = props?.propertiesType === 'ItemPropertiesPreset' ? {
      baseItem: props.baseItem, default: props.default, ergonomics: props.ergonomics,
      recoilVertical: props.recoilVertical, recoilHorizontal: props.recoilHorizontal, moa: props.moa,
      parts: (raw.containsItems || []).map(({ item, count }) => ({ itemId: item, count })),
    } : undefined;
    return {
      id: raw.id, name, shortName: localize(language, raw.shortName, name), slug: raw.normalizedName,
      category: localize(language, category?.name, title(category?.normalizedName) || 'Other'),
      description: localize(language, raw.description),
      image: imageUrl(raw.baseImageLink || raw.iconLink, bundled), inspectImage: imageUrl(raw.inspectImageLink, bundled),
      ...itemMarket(raw, traderNames, rules, feeds.tasks.tasks, access),
      basePrice: raw.basePrice, weight: raw.weight, width: raw.width, height: raw.height,
      url: 'https://tarkov.dev/item/' + raw.normalizedName,
      types: raw.types, ...(preset ? { preset } : {}),
    };
  });
}

function traderUnlockRewards(task) {
  const stages = [['start', task.startRewards], ['finish', task.finishRewards], ['failure', task.failureOutcome]];
  return stages.flatMap(([stage, rewards]) => {
    if (!Array.isArray(rewards?.traderUnlock)) return [];
    return [...new Set(rewards.traderUnlock)].filter(id => typeof id === 'string' && id.length > 0)
      .map(traderId => ({ traderId, stage }));
  });
}

function normalizeQuests(feeds, traderNames, bundled) {
  const prestige = new Map((feeds.tasks.prestige || []).map(rank => [rank.id, rank.prestigeLevel]));
  const mapName = id => localize(feeds.maps_en, id + ' Name');
  return Object.values(feeds.tasks.tasks).map(task => {
    const objectives = (task.objectives || []).map(objective => {
      const description = localize(feeds.tasks_en, objective.description, title(objective.type));
      return {
        id: objective.id, description, optional: Boolean(objective.optional), count: objective.count || 1,
        ...objectiveFacts(objective, feeds, description),
      };
    });
    const missingFields = missingGateFields(task);
    const map = task.map ? mapName(task.map) : '';
    return {
      ...questFacts(task, feeds),
      id: task.id, slug: task.normalizedName, name: localize(feeds.tasks_en, task.name, title(task.normalizedName)),
      trader: traderNames[task.trader] || 'Unknown trader',
      traderImage: imageUrl(feeds.traders[task.trader]?.imageLink, bundled),
      traderUnlockRewards: traderUnlockRewards(task), ...questStanding(task),
      map: map || 'Various maps', maps: [...new Set([map, ...objectives.flatMap(objective => objective.maps)].filter(Boolean))],
      level: positive(task.minPlayerLevel) ? task.minPlayerLevel : null, xp: task.experience || 0, faction: task.factionName || '', objectives,
      prerequisites: (task.taskRequirements || []).map(req => req.task),
      requirements: (task.taskRequirements || []).map(req => ({ id: req.task, statuses: req.status })),
      gates: {
        minimumLevel: task.minPlayerLevel,
        traders: (task.traderRequirements || []).map(req => ({
          id: req.id, traderId: req.trader, trader: traderNames[req.trader] || 'Trader',
          type: req.requirementType, compare: req.compareMethod, value: req.value,
        })),
        other: (task.otherRequirements || []).map(req => ({
          id: req.id, type: req.type, traders: (req.traders || []).map(id => traderNames[id] || 'Trader'),
          ...(req.variableId ? { variableId: req.variableId, compare: req.compareMethod, value: req.value } : {}),
        })),
        delayMin: task.availableDelaySecondsMin || 0, delayMax: task.availableDelaySecondsMax || 0,
        modes: task.gameMode || [], prestige: task.requiredPrestige ? prestige.get(task.requiredPrestige) || task.requiredPrestige : null,
        excludes: (task.failConditions || []).filter(req => req.type === 'taskStatus')
          .map(req => ({ id: req.task, statuses: req.status })),
        incomplete: missingFields.length > 0,
        ...(missingFields.length ? { missingFields } : {}),
      },
      url: 'https://tarkov.dev/task/' + task.normalizedName,
      wikiUrl: task.wikiLink,
    };
  });
}

function normalizeSkills(feeds, reference, bundled) {
  const rawSkills = new Map(feeds.items.skills.map(skill => [skill.id, skill]));
  return Object.entries(reference.groups).flatMap(([category, group]) => Object.entries(group).flatMap(([id, effects]) => {
    const skill = rawSkills.get(id);
    if (!skill) return [];
    return [{
      id, name: localize(feeds.items_en, skill.name, title(skill.normalizedName)), category,
      description: reference.descriptions?.[id] || '', effects, image: imageUrl(skill.imageLink, bundled), url: skill.wikiLink,
    }];
  }));
}

export function normalizeCrafts(feeds, items) {
  const byId = new Map(items.map(item => [item.id, item]));
  const requirements = recipeRequirements(feeds.crafts,feeds.tasks?.tasks);
  return feeds.crafts.flatMap(recipe => {
    const output = byId.get(recipe.productItem.item);
    const station = feeds.hideout[recipe.station];
    // The farm is continuous production and depends on installed GPU count.
    if (!output || !station || station.normalizedName === 'bitcoin-farm') return [];
    const count = recipe.productItem.count;
    const inputs = recipe.requiredItems.map(row => {
      const item = byId.get(row.item);
      return {
        itemId: row.item, name: item?.name || 'Unknown item', count: row.count,
        price: item?.buyOffers[0]?.price ?? null, tool: Boolean(row.attributes?.tool),
      };
    });
    const consumed = inputs.filter(input => !input.tool);
    const cost = !recipe.requiredQuestItems?.length && consumed.every(input => positive(input.price))
      ? consumed.reduce((sum, input) => sum + input.price * input.count, 0) : null;
    const fee = fleaFee(output.basePrice, output.price, feeds.items.fleaMarket, count);
    const fleaSale = fee == null ? 0 : output.price * count - fee;
    const trader = output.sellOffers[0];
    const traderSale = (trader?.price || 0) * count;
    const revenue = Math.max(traderSale, fleaSale) || null;
    const profit = cost != null && revenue != null ? Math.round(revenue - cost) : null;
    return [{
      id: recipe.id, itemId: output.id, name: output.name, image: output.image,
      station: localize(feeds.hideout_en, station.name, title(station.normalizedName)), level: recipe.level,
      duration: recipe.duration, count, cost, revenue, profit,
      profitPerHour: profit != null && positive(recipe.duration) ? Math.round(profit * 3600 / recipe.duration) : null,
      saleVendor: fleaSale > traderSale ? 'Flea market' : trader?.vendor || null, inputs,
      // A chain cannot satisfy quest-inventory or undocumented special item requirements.
      chainRestricted: !Array.isArray(recipe.requiredQuestItems) || recipe.requiredQuestItems.length > 0 ||
        recipe.requiredItems.some(row => Object.keys(row.attributes || {}).some(key => key !== 'tool')) ||
        Object.keys(recipe.productItem.attributes || {}).length > 0,
      taskUnlock: recipe.taskUnlock || null, ...requirements.get(recipe.id),
    }];
  });
}

// A player's level can rule out a loyalty tier even when no trader record has been entered.
export function traderLevelFloors(traders) {
  const floors = {};
  for (const trader of Object.values(traders)) {
    const tiers = {};
    for (const tier of trader.levels || []) {
      if (Number.isInteger(tier.level) && tier.level > 0 && Number.isInteger(tier.requiredPlayerLevel) && tier.requiredPlayerLevel >= 0) {
        tiers[tier.level] = tier.requiredPlayerLevel;
      }
    }
    if (Object.keys(tiers).length) floors[trader.id] = tiers;
  }
  return floors;
}

export function normalizeFeeds({ feeds, mode = 'regular', updatedAt, questUpdatedAt = null, traderUpdatedAt = null, hideoutUpdatedAt = null, hideoutLocalizedAt = null, bartersUpdatedAt = null },
  reference, bundledImages = [], status = 'live') {
  const bundled = new Set(bundledImages);
  const season = seasonSchedule(feeds.season);
  const traderNames = Object.fromEntries(Object.values(feeds.traders).map(trader => [
    trader.id, localize(feeds.traders_en, trader.name, title(trader.normalizedName)),
  ]));
  const items = normalizeItems(feeds, traderNames, bundled, mode);
  return {
    gameAmmo: {mode, updatedAt, ...(season ? {seasonId:season.id} : {}), records:normalizeGameAmmo(feeds.items.items)},
    fleaMarket: marketRules(feeds.items.fleaMarket), priceHistory: {},
    barters: normalizeBarters(feeds,traderNames),
    barterSource: { mode, updatedAt:bartersUpdatedAt, taskUpdatedAt:questUpdatedAt, ...(season ? {seasonId:season.id} : {}) },
    ...traderProgressionData(feeds.traders, traderNames, mode, feeds.season?.id, traderUpdatedAt),
    traderRestocks: normalizeTraderRestocks(feeds.traders,mode,season?.id,traderUpdatedAt),
    items, quests: normalizeQuests(feeds, traderNames, bundled), skills: normalizeSkills(feeds, reference, bundled),
    crafts: normalizeCrafts(feeds, items), traderLevelFloors: traderLevelFloors(feeds.traders),
    hideoutStations: normalizeHideout(feeds.hideout, feeds.hideout_en),
    hideoutSource: { ...hideoutSource(mode, hideoutUpdatedAt, hideoutLocalizedAt, feeds.season?.id), status },
    source: {
      provider: 'tarkov.dev', mode, questSchema: QUEST_SCHEMA, marketSchema: MARKET_SCHEMA, status, updatedAt, questUpdatedAt, standingUpdatedAt: questUpdatedAt, fetchedAt: new Date().toISOString(), bundledImages,
      ...(season ? { season: { id: season.id, name: localize(feeds.season_en, season.name),
        start: season.start, end: season.end, ...(season.endSource ? { endSource: season.endSource } : {}) } } : {}),
    },
  };
}

function validData(data, mode) {
  return data?.source?.mode === mode && data.source.questSchema === QUEST_SCHEMA && data.source.marketSchema === MARKET_SCHEMA && Number.isFinite(Date.parse(data.source.updatedAt))
    && (mode !== 'seasonal' || validSeason(data.source.season))
    && ['items', 'quests', 'skills', 'crafts'].every(key => Array.isArray(data[key]) && data[key].length);
}

// Cache the complete normalized result in one transaction so different feed revisions never mix.
function cacheData(mode, value) {
  const key = mode + '-en-v1';
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('tarkov-buddy-feed', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('snapshots');
    open.onblocked = () => reject(new Error('Data cache is busy.'));
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('snapshots', value ? 'readwrite' : 'readonly');
      const table = tx.objectStore('snapshots');
      const result = value ? table.put(value, key) : table.get(key);
      tx.oncomplete = () => { db.close(); resolve(result.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

async function bundledData(mode) {
  const response = await fetch('/data/' + snapshotFile(mode));
  if (!response.ok) throw new Error('The bundled Tarkov data could not be loaded.');
  // Some static hosts apply Content-Encoding to .gz files, which the browser decodes automatically.
  const payload = await response.blob();
  const magic = new Uint8Array(await payload.slice(0, 2).arrayBuffer());
  const stream = magic[0] === 0x1f && magic[1] === 0x8b
    ? payload.stream().pipeThrough(new DecompressionStream('gzip')) : payload.stream();
  const snapshot = await new Response(stream).json();
  if (!validData(snapshot, mode)) throw new Error('The bundled ' + mode + ' data is unavailable or incomplete.');
  return snapshot;
}

async function loadProviderData(mode) {
  providerMode(mode);
  const cached = await cacheData(mode).catch(() => null);
  if (mode === 'seasonal' && cached?.source?.season) cached.source.season = seasonSchedule(cached.source.season);
  if (!validData(cached, mode)) return bundledData(mode);
  if (mode === 'seasonal' && !activeSeason(cached.source.season)) {
    // A later deployment can ship a new season before this browser has refreshed its old one.
    const bundled = await bundledData(mode).catch(() => null);
    if (bundled && (bundled.source.season.start > cached.source.season.start
      || bundled.source.season.id === cached.source.season.id && Date.parse(bundled.source.updatedAt) > Date.parse(cached.source.updatedAt))) {
      return bundled;
    }
  }
  return { ...cached, source: { ...cached.source, status: 'cached' } };
}

async function withCatalogs(data) {
  // Older caches predate normalized barters. A bundled catalogue supplies its
  // own date and season, without replacing the player's cached market prices.
  if (!Object.hasOwn(data,'barters')) {
    const snapshot = await bundledData(data.source.mode).catch(() => null);
    if (snapshot?.barterSource?.mode === data.source.mode && Array.isArray(snapshot.barters) &&
        (data.source.mode !== 'seasonal' || snapshot.barterSource.seasonId === data.source.season?.id)) {
      data = {...data,barters:snapshot.barters,barterSource:snapshot.barterSource};
    }
  }
  // An older cache (or a regressed upstream release) can still serve the old
  // numbered tasks under IDs now used for different objectives. Keep the rest
  // of that feed, and recover just those definitions from the same-mode bundle.
  if (retirementApplies(data.source.mode, data.source.season?.id) && data.quests.some(outdatedQuestVersion)) {
    const snapshot = await bundledData(data.source.mode).catch(() => null);
    if (snapshot && (data.source.mode !== 'seasonal' || data.source.season?.id === snapshot.source.season?.id)) {
      const current = new Map(snapshot.quests.filter(q => !outdatedQuestVersion(q)).map(q => [q.id, q]));
      data = { ...data, quests: data.quests.map(q => outdatedQuestVersion(q) ? current.get(q.id) || q : q) };
    }
  }
  return withTaskCatalog(withHideoutCatalog(data), storyReference);
}

export async function loadData(mode = 'regular') {
  return withCatalogs(await loadProviderData(mode));
}

const refreshing = new Map();
export function refreshData(current, { force = false } = {}) {
  const mode = current.source.mode;
  providerMode(mode);
  if (refreshing.has(mode)) return refreshing.get(mode);
  const age = Date.now() - Date.parse(current.source.fetchedAt);
  const seasonIsCurrent = mode !== 'seasonal' || activeSeason(current.source.season);
  if (!force && validData(current, mode) && seasonIsCurrent && ['live', 'cached'].includes(current.source.status) && age >= 0 && age < REFRESH_INTERVAL) {
    return Promise.resolve(withCatalogs(current));
  }
  const request = Promise.all([
    fetchFeeds(fetch, mode),
    fetch(REFERENCE_PATH, { signal: AbortSignal.timeout(15_000) }).then(response => {
      if (!response.ok) throw new Error('Skill reference is unavailable.');
      return response.json();
    }),
  ]).then(async ([raw, reference]) => {
    const next = normalizeFeeds(raw, reference, current.source.bundledImages);
    if (!validData(next, mode)) throw new Error('The feed is incomplete.');
    if (mode === 'seasonal' && current.source.season?.id !== next.source.season.id
      && current.source.season?.start >= next.source.season.start) throw new Error('Older season feed received.');
    if (mode !== 'seasonal' || next.source.season.id === current.source.season?.id) {
      next.priceHistory = current.priceHistory || {};
    }
    await cacheData(mode, next).catch(() => {});
    return withCatalogs(next);
  }).catch(() => withCatalogs({
    ...current,
    source: { ...current.source, status: 'offline' },
  })).finally(() => { refreshing.delete(mode); });
  refreshing.set(mode, request);
  return request;
}
