import { providerMode } from './modes.js';

const DAY = 86_400_000;
const recent = new WeakMap();

// The provider combines daily history with more frequent recent observations.
// Preserve its actual observation times and distinguish a missing low from a missing price.
export function priceObservations(rows, until, seasonStart = 0) {
  if (!Array.isArray(rows) || !Number.isFinite(until)) return [];
  const since = Math.max(until - 9 * DAY, seasonStart);
  const byTime = new Map();
  for (const row of rows) {
    const time = row?.timestamp;
    if (!Number.isSafeInteger(time) || time < since || time > until) continue;
    const low = Number.isFinite(row.priceMin) && row.priceMin > 0 ? row.priceMin : null;
    const price = Number.isFinite(row.price) && row.price > 0 ? row.price : null;
    const count = row.offerCount;
    // Archived daily rows publish an average and minimum, with no observed maximum.
    const hasCount = !Object.hasOwn(row,'offerCountMin') && Number.isSafeInteger(count) && count >= 0;
    if (low !== null || price !== null || hasCount) {
      byTime.set(time, {time, low, price, ...(hasCount && {offerCount:count})});
    }
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

// One range per UTC day keeps frequently scanned hours from dominating the display.
export function dailyListingRanges(points, scan) {
  if (!Number.isFinite(scan)) return [];
  const firstDay = Math.floor(scan / DAY) - 6;
  const byDay = new Map();
  for (const point of points || []) {
    if (!Number.isSafeInteger(point?.time) || point.time > scan) continue;
    const day = Math.floor(point.time / DAY);
    const count = point.offerCount;
    if (day < firstDay || !Number.isSafeInteger(count) || count < 0) continue;
    const range = byDay.get(day);
    if (range) {
      range.low = Math.min(range.low, count);
      range.high = Math.max(range.high, count);
    } else byDay.set(day, {day:day * DAY, low:count, high:count});
  }
  return [...byDay.values()].sort((a,b) => b.day-a.day);
}

export async function loadPriceHistory(data, itemId, { fetcher = fetch, signal } = {}) {
  const mode = data.source.mode;
  const url = 'https://json.tarkov.dev/' + providerMode(mode) + '/prices/' + encodeURIComponent(itemId);
  const item = data.items.find(row => row.id === itemId);
  const season = data.source.season;
  const cap = Date.parse(item?.updatedAt);
  const since = Math.max(cap - 9 * DAY, mode === 'seasonal' ? season?.start ?? Infinity : 0);
  const bundled = (data.priceHistory?.[itemId] || []).filter(row => row.time >= since && row.time <= cap);
  const fallback = () => ({ points: bundled, source: bundled.length ? 'bundled' : 'unavailable', url });
  if (!item?.fleaEligible || !Number.isFinite(cap) || !/^[a-f0-9]{24}$/i.test(itemId)
    || mode === 'seasonal' && (!season?.id || !(season.start <= Date.now() && Date.now() < season.end))) return fallback();
  let cache = recent.get(data);
  if (!cache) { cache = new Map(); recent.set(data, cache); }
  if (cache.has(itemId)) return cache.get(itemId);
  try {
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetcher(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) return fallback();
    const payload = await response.json();
    const points = priceObservations(payload?.data, cap, mode === 'seasonal' ? season.start : 0);
    if (!points.length) return fallback();
    const result = { points, source: 'live', url };
    cache.set(itemId, result);
    return result;
  } catch {
    return fallback();
  }
}

export function discountCandidates(items) {
  return items.filter(item => item.fleaEligible === true && item.conditionSensitive === false
    && item.averagePrice >= 10_000 && item.price > 0 && item.price < .9 * item.averagePrice && item.lastOfferCount >= 3)
    .sort((a, b) => b.lastOfferCount - a.lastOfferCount || a.id.localeCompare(b.id));
}

// Bound requests when the app is opened days or weeks after its bundled history was recorded.
// Three distinct previous UTC days, including one recent day, can support a multi-day benchmark.
function recentDays(points = [], quote) {
  const end = Math.floor(Date.parse(quote) / DAY);
  const days = new Set(points.filter(point => point.low > 0).map(point => Math.floor(point.time / DAY))
    .filter(day => day >= end - 7 && day < end));
  return days.size >= 3 && Math.max(...days) >= end - 2;
}

export async function enrichDiscountHistory(data, {signal, fetcher = fetch, limit = 16} = {}) {
  const pending = discountCandidates(data.items).slice(0, Math.min(24, Math.max(0, limit)))
    .filter(item => !recentDays(data.priceHistory?.[item.id], item.updatedAt));
  const result = {};
  async function load() {
    while (pending.length && !signal?.aborted) {
      const item = pending.shift();
      const history = await loadPriceHistory(data, item.id, {fetcher, signal});
      if (history.source === 'live' && !signal?.aborted) result[item.id] = history.points;
    }
  }
  await Promise.all(Array.from({length: 3}, load));
  return result;
}
