import { craftAccess } from './craft-access.js';
import { directQuotes, purchaseEnvironment } from './purchase-comparison.js';

const maxSearch = 1800;
const maxDepth = 10;
const maxStages = 80;
const positiveInt = n => Number.isSafeInteger(n) && n > 0;

function plan() {
  return {cost:0, seconds:0, purchases:new Map(), steps:[], surplus:new Map(), tools:new Map()};
}

function copyPlan(value) {
  return {...value,purchases:new Map(value.purchases),steps:[...value.steps],
    surplus:new Map(value.surplus),tools:new Map(value.tools)};
}

function quantities(inputs, multiplier, tool) {
  const totals = new Map();
  for (const row of inputs.filter(row => Boolean(row.tool) === tool)) {
    const count = (totals.get(row.itemId) || 0) + row.count * multiplier;
    if (!positiveInt(row.count) || !positiveInt(count)) return null;
    totals.set(row.itemId,count);
  }
  return totals;
}

function eligible(recipe, access, items) {
  if (access.get(recipe.id)?.length !== 0 || recipe.chainRestricted === true ||
      !positiveInt(recipe.count) || !Number.isFinite(recipe.duration) || recipe.duration <= 0 ||
      !Array.isArray(recipe.inputs)) return false;
  // Older catalogues omitted the quest-only/special-item marker. An
  // unpriced legacy recipe may hide a required quest component, and a
  // condition-sensitive legacy input can carry an omitted configuration rule.
  if (recipe.chainRestricted !== false && (!Number.isFinite(recipe.cost) ||
      recipe.inputs.some(row => !row.tool && items.get(row.itemId)?.conditionSensitive !== false))) return false;
  return quantities(recipe.inputs,1,false) !== null && quantities(recipe.inputs,1,true) !== null;
}

function preferred(candidate, best) {
  return candidate && (!best || candidate.cost < best.cost ||
    candidate.cost === best.cost && candidate.seconds < best.seconds);
}

function buyPart(context, previous, id, quantity) {
  const item = context.items.get(id);
  if (!item) return null;
  const previousQuote = previous.purchases.get(id);
  const totalQty = (previousQuote?.quantity || 0) + quantity;
  if (!positiveInt(totalQty)) return null;
  // Quote the whole plan's accumulated requirement together: separate
  // branches cannot each use the same trader purchase limit.
  const key = id + '/' + totalQty;
  if (!context.quotes.has(key)) {
    context.quotes.set(key,directQuotes(context.ctx,item,totalQty,context.env).find(quote => !quote.gates.length) || null);
  }
  const quote = context.quotes.get(key);
  if (!quote) return null;
  const cost = previous.cost - (previousQuote?.total || 0) + quote.total;
  if (!Number.isSafeInteger(cost) || cost < 0) return null;
  const next = copyPlan(previous);
  next.cost = cost;
  next.purchases.set(id,{itemId:id,name:item.name,quantity:totalQty,...quote});
  return next;
}

function produce(context, previous, recipe, batches, path, buyOnly) {
  if (!positiveInt(batches) || previous.steps.length >= maxStages) return null;
  const ingredients = quantities(recipe.inputs,batches,false);
  const tools = quantities(recipe.inputs,1,true);
  const duration = recipe.duration * batches;
  if (!ingredients || !tools || !Number.isSafeInteger(duration)) return null;

  let next = copyPlan(previous);
  // Every tool is reusable. Record the largest number needed at once,
  // independently of consumable items with the same ID.
  for (const [id,count] of tools) next.tools.set(id,Math.max(next.tools.get(id) || 0,count));
  for (const [id,count] of ingredients) {
    next = fulfill(context,next,id,count,path,buyOnly);
    if (!next) return null;
  }
  if (next.steps.length >= maxStages || !Number.isSafeInteger(next.seconds + duration)) return null;
  next.seconds += duration;
  next.steps.push({recipeId:recipe.id,itemId:recipe.itemId,name:recipe.name,station:recipe.station,
    batches,quantity:batches*recipe.count,seconds:duration});
  return next;
}

function fulfill(context, prior, id, quantity, path, buyOnly) {
  const previous = copyPlan(prior);
  const stock = previous.surplus.get(id) || 0;
  const used = Math.min(stock,quantity);
  quantity -= used;
  if (used) previous.surplus.set(id,stock-used);
  if (!quantity) return previous;
  let best = buyPart(context,previous,id,quantity);
  if (buyOnly || path.has(id)) return best;
  const recipes = context.recipes.get(id) || [];
  if (path.size >= maxDepth) {
    if (recipes.length) context.limited = true;
    return best;
  }
  for (const recipe of recipes) {
    if (++context.work > maxSearch) { context.limited = true; break; }
    const batches = Math.ceil(quantity/recipe.count);
    if (!positiveInt(batches*recipe.count)) continue;
    const candidate = produce(context,previous,recipe,batches,new Set([...path,id]),false);
    if (!candidate) continue;
    // Pay for whole batches and reuse extra output where another step needs it.
    const remaining = batches*recipe.count-quantity + (candidate.surplus.get(id) || 0);
    if (!Number.isSafeInteger(remaining)) continue;
    candidate.surplus.set(id,remaining);
    if (preferred(candidate,best)) best = candidate;
  }
  return best;
}

function present(value,items) {
  if (!value) return null;
  const material = ([itemId,quantity]) => ({itemId,quantity,name:items.get(itemId)?.name || 'Unknown item'});
  return {...value,purchases:[...value.purchases.values()],
    tools:[...value.tools].map(material),
    surplus:[...value.surplus].filter(([,quantity]) => quantity > 0).map(material)};
}

export function planCraftChain(ctx, recipe, now = Date.now()) {
  const access = craftAccess(ctx);
  const items = new Map((ctx.data.items || []).map(item => [item.id,item]));
  const recipes = new Map();
  const env = purchaseEnvironment(ctx,now);
  const gates = access.get(recipe.id) || [];
  if (gates.length) return {reason:gates.join(' · ')};
  if (env.market.closed || env.market.modeMismatch) return {reason:'Current purchase data is unavailable for this character.'};
  if (!eligible(recipe,access,items)) return {reason:'This recipe has unknown, quest-only, resource or condition-specific requirements.'};
  for (const entry of ctx.data.crafts || []) {
    if (!eligible(entry,access,items)) continue;
    if (!recipes.has(entry.itemId)) recipes.set(entry.itemId,[]);
    recipes.get(entry.itemId).push(entry);
  }
  const context = {ctx,env,items,recipes,quotes:new Map(),work:0,limited:false};
  const path = new Set([recipe.itemId]);
  const direct = produce(context,plan(),recipe,1,path,true);
  let chain = produce(context,plan(),recipe,1,path,false);
  if (preferred(direct,chain)) chain = direct;
  if (!chain) return {reason:'No complete source for every ingredient could be verified.',limited:context.limited};
  return {direct:present(direct,items),chain:present(chain,items),limited:context.limited,
    oldestQuote:chain.purchases.size ? Math.min(...[...chain.purchases.values()].map(row=>row.observedAt)) : null};
}
