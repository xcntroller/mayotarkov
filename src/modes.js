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
