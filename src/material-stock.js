const whole = value => Number.isSafeInteger(value) && value >= 0;
export const stockItemId = id => typeof id === 'string' && /^[a-z\d][a-z\d._:-]*$/i.test(id) && !Object.hasOwn(Object.prototype,id);
const valid = row => row && whole(row.total) && whole(row.fir) && row.fir <= row.total;

export function materialStockFor(state,id) {
  const row = stockItemId(id) && state?.materialStock?.[id];
  return valid(row) ? {total:row.total,fir:row.fir} : {total:0,fir:0};
}

export function normalizeMaterialStock(input) {
  const result = {};
  for (const [id,row] of Object.entries(input || {})) {
    if (stockItemId(id) && valid(row) && row.total > 0) result[id] = {total:row.total,fir:row.fir};
  }
  return result;
}

// Apply only the fields edited by the player. A form opened in another tab can
// change this item's FiR count without replacing a newer total or another item.
export function stockEditPatch(state,id,changes) {
  if (!stockItemId(id)) return null;
  const previous = materialStockFor(state,id);
  const next = {...previous,...changes};
  if (!valid(next)) return null;
  if (next.total === previous.total && next.fir === previous.fir) return {};
  const materialStock = {...state.materialStock};
  if (next.total) materialStock[id] = {total:next.total,fir:next.fir};
  else delete materialStock[id];
  return {materialStock};
}
