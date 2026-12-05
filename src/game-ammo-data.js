import bundled from './game-ammo-reference.json' with { type: 'json' };

const rating = value => Number.isFinite(value) && value >= 0 ? value : null;

// Only the virtual balancing fields supplied by the Escape from Tarkov data
// feed belong in this catalogue. Missing fields stay unknown, including zeroes.
export function normalizeGameAmmo(items) {
  return Object.fromEntries(Object.values(items || {}).flatMap(item => {
    const properties = item?.properties;
    if (!item || typeof item.id !== 'string' || !Array.isArray(item.types) || !item.types.includes('ammo') || properties?.propertiesType !== 'ItemPropertiesAmmo' ||
      typeof properties.caliber !== 'string' || !/^Caliber[0-9A-Za-z]+$/.test(properties.caliber)) return [];
    return [[item.id,{
      caliber:properties.caliber,
      damage:rating(properties.damage),
      penetrationPower:rating(properties.penetrationPower),
      armorDamage:rating(properties.armorDamage),
      projectileCount:Number.isSafeInteger(properties.projectileCount) && properties.projectileCount > 0 ? properties.projectileCount : null,
    }]];
  }));
}

export function gameAmmoSource(data, now = Date.now()) {
  const { mode, season } = data.source || {};
  // Live and bundled game stats have their own dates; never substitute the
  // bundle's stats for a later seasonal catalogue.
  if (!Object.hasOwn(bundled.sources,mode)) return null;
  const fallback = bundled.sources[mode] && {...bundled.sources[mode],records:bundled.records,status:'bundled'};
  const reference = Object.hasOwn(data,'gameAmmo') ? {...data.gameAmmo,status:data.source?.status} : fallback;
  const date = Date.parse(reference?.updatedAt);
  if (!reference || reference.mode !== mode || !Number.isFinite(date) || date > now ||
    !reference.records || mode === 'seasonal' &&
      (!season?.id || !Number.isFinite(season.start) || !Number.isFinite(season.end) ||
        reference.seasonId !== season.id || date < season.start || date >= season.end)) return null;
  return reference;
}

const caliberLabels = Object.freeze({
  Caliber1143x23ACP:'.45 ACP', Caliber127x33:'.50 AE', Caliber127x55:'12.7×55', Caliber127x99:'.50 BMG',
  Caliber12g:'12/70 (12 gauge)', Caliber20g:'20/70 (20 gauge)', Caliber20x1mm:'20×1', Caliber23x75:'23×75', Caliber26x75:'26×75',
  Caliber366TKM:'.366 TKM', Caliber40mmRU:'40 mm RU', Caliber40x46:'40×46', Caliber46x30:'4.6×30',
  Caliber545x39:'5.45×39', Caliber556x45NATO:'5.56×45 NATO', Caliber57x28:'5.7×28', Caliber58x42:'5.8×42',
  Caliber68x51:'6.8×51', Caliber762x25TT:'7.62×25 TT', Caliber762x35:'.300 Blackout', Caliber762x39:'7.62×39',
  Caliber762x51:'7.62×51', Caliber762x54R:'7.62×54 R', Caliber784x49:'.308 ME', Caliber86x70:'.338 Lapua Magnum',
  Caliber93x64:'9.3×64', Caliber9x18PM:'9×18 PM', Caliber9x19PARA:'9×19 PARA', Caliber9x21:'9×21',
  Caliber9x33R:'.357 Magnum', Caliber9x39:'9×39',
});
export const gameCaliberLabel = caliber => caliberLabels[caliber] || caliber.replace(/^Caliber/,'');
