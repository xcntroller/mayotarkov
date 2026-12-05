import card from './untar-control.json' with { type: 'json' };
import { KORD_SEASON_ID } from './modes.js';

export const untarCard = card;
export const personalModifiers = [...card.positive, ...card.negative];
const personal = new Map(personalModifiers.map(row => [row.id, row]));

// Until the provider publishes Season 2's ID, require its published English name.
// Never treat an arbitrary new seasonal character as UNTAR.
export function isUntarSeason(mode, season) {
  return mode === 'seasonal' && Boolean(season?.id) && season.id !== KORD_SEASON_ID &&
    season.name?.trim().toLowerCase() === 'untar control';
}

export function modifierView(mode, season) {
  if (isUntarSeason(mode, season)) return 'character';
  return mode === 'seasonal' && season?.id === KORD_SEASON_ID ? 'draft' : null;
}

export function normalizeSeasonModifiers(ids) {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter(id => personal.has(id)))];
}

export function activeSeasonModifiers(ctx) {
  if (ctx.data?.source?.mode && ctx.data.source.mode !== ctx.mode) return null;
  if (!isUntarSeason(ctx.mode, ctx.data?.source?.season)) return null;
  return new Set(normalizeSeasonModifiers(ctx.state?.seasonModifiers));
}

export function modifierPoints(ids) {
  return normalizeSeasonModifiers(ids).reduce((sum, id) => sum + personal.get(id).points, 0);
}
