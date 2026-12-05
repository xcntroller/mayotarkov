import reference from './craft-chain-reference.json' with {type:'json'};

function shape(recipe) {
  if (!Object.hasOwn(recipe,'taskUnlock') || !Array.isArray(recipe.inputs) ||
      recipe.inputs.some(input=>typeof input.tool !== 'boolean')) return null;
  return [
    recipe.itemId, recipe.count, recipe.stationId, recipe.level, recipe.duration,
    recipe.taskUnlock ?? null, recipe.gameEditions,
    recipe.inputs.map(item => [item.itemId,item.count,Boolean(item.tool)]),
  ];
}

// New provider-normalized records carry the complete restriction marker.
// Old records can only recover evidence from the exact reviewed bundled
// mode, season, feed and source revision with an identical recipe shape.
export function chainRestriction(data, recipe) {
  if (typeof recipe.chainRestricted === 'boolean') return recipe.chainRestricted;
  const source = data.source;
  const scope = source && Object.hasOwn(reference.scopes,source.mode) && reference.scopes[source.mode];
  if (!scope || source.provider !== 'tarkov.dev' || source.updatedAt !== scope.updatedAt ||
      source.fetchedAt !== scope.fetchedAt || (source.season?.id ?? null) !== scope.seasonId) return null;
  const overrides = reference.overrides[source.mode];
  const entry = Object.hasOwn(overrides,recipe.id) ? overrides[recipe.id]
    : Object.hasOwn(reference.common,recipe.id) ? reference.common[recipe.id] : null;
  if (!entry || JSON.stringify(shape(recipe)) !== JSON.stringify(entry[1])) return null;
  return entry[0];
}
