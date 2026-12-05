export const MODES = Object.freeze({ regular: 'PvP', pve: 'PvE', seasonal: 'PvP Seasonal' });

export function providerMode(mode) {
  if (!Object.hasOwn(MODES, mode)) throw new RangeError('Unknown game mode: ' + mode);
  return mode === 'seasonal' ? 'pvp-season' : mode;
}

export function snapshotFile(mode) {
  providerMode(mode);
  return mode === 'regular' ? 'snapshot.json.gz' : 'snapshot-' + mode + '.json.gz';
}

export function questMapFile(mode) {
  providerMode(mode);
  return mode === 'regular' ? 'quest-maps.json' : 'quest-maps-' + mode + '.json';
}

export const KORD_SEASON_ID = '69e232a764dfe95549003f0f';
export const KORD_FINALE_START = Date.parse('2026-12-04T12:04:48Z');
export const KORD_FINALE_END = Date.parse('2026-12-07T12:00:00Z');
export const KORD_FINALE_URL = 'https://t.me/escapefromtarkovEN/7033';

// Two observed provider revisions published 09:00:39 and 12:00:39 UTC.
// BSG's announced shutdown is noon GMT. Preserve unrelated and unknown revisions.
export function seasonSchedule(season) {
  if (season?.id === KORD_SEASON_ID && [1796634039000, 1796644839000].includes(season.end)) {
    return { ...season, end: KORD_FINALE_END, endSource: KORD_FINALE_URL };
  }
  return season;
}
