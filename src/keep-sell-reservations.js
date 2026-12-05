// A plan covers all eligible unfinished quests. Upgrade imminence comes from
// the character's construction prerequisites; a pin only bookmarks an upgrade.
const categories = ['quests','hideoutNow','hideoutNext'];
const origins = {required:'foundInRaid',unknown:'unverified',unrestricted:'any'};
const rank = {required:0,unknown:1,unrestricted:2};
const empty = () => ({total:0,foundInRaid:0,any:0,unverified:0});
const hasCount = claim => Number.isSafeInteger(claim.count) && claim.count > 0;

function totals(uses) {
  const groups = {}, shared = new Map();
  function charge(use, count) {
    const group = groups[use.category] ??= empty();
    group[origins[use.fiR]] += count;
    group.total += count;
  }
  for (const use of uses) {
    if (!hasCount(use)) continue;
    // One copy of a tool can serve several steps. A declared batch is one
    // hand-in referenced by more than one step or chapter, never another cost.
    const key = use.reusable ? 'equipment' : use.batch;
    if (!key) { charge(use,use.count); continue; }
    if (!shared.has(key)) shared.set(key,[]);
    shared.get(key).push(use);
  }
  for (const uses of shared.values()) {
    let covered = 0;
    uses.sort((a,b) => rank[a.fiR]-rank[b.fiR] || categories.indexOf(a.category)-categories.indexOf(b.category));
    for (const use of uses) {
      if (use.count <= covered) continue;
      charge(use,use.count-covered);
      covered = use.count;
    }
  }
  return groups;
}

function sum(groups) {
  const result = empty();
  for (const target of Object.values(groups)) for (const key of Object.keys(result)) result[key] += target[key];
  return result;
}

function reviewCap(uses, required) {
  const optional = uses.filter(use => use.conditional);
  if (!optional.length) return null;
  const withRequired = sum(totals(uses));
  const unboundedOrigins = [...new Set(optional.filter(use => use.count === null).map(use => origins[use.fiR]))];
  const fixed = sum(required);
  // Conditional uses can require a stricter copy of a tool already counted as
  // unrestricted. Return the joint target as well, so scans can reuse that copy.
  const foundInRaid = Math.max(0,withRequired.foundInRaid-fixed.foundInRaid);
  const unverified = Math.max(0,withRequired.foundInRaid+withRequired.unverified-fixed.foundInRaid-fixed.unverified-foundInRaid);
  const any = Math.max(0,withRequired.total-fixed.total-foundInRaid-unverified);
  return {total:foundInRaid+unverified+any,foundInRaid,unverified,any,withRequired,unbounded:unboundedOrigins.length>0,unboundedOrigins};
}

export function companionReservations(claims, stationLevels) {
  if (!claims.length) return {now:{},all:{},uses:[]};
  const uses = [];
  for (const claim of claims) {
    const tier = claim.source === 'hideout' ? stationLevels.get(claim.id)?.levels.find(level => level.level === claim.level) : null;
    if (claim.source === 'hideout' && (!tier || tier.status === 'built')) continue;
    const category = !tier ? 'quests' : tier.status === 'eligible' ? 'hideoutNow' : 'hideoutNext';
    const usage = {category,id:claim.id,label:claim.label,count:claim.count,fiR:claim.fiR,
      conditional:claim.scope === 'conditional',reusable:claim.reusable, note:claim.note};
    if (tier) {
      const missing = tier.requirements.filter(rule => rule.state !== 'met').map(rule => rule.label);
      usage.note = tier.status === 'eligible' ? 'Construction prerequisites met' : (tier.status === 'locked' ? 'Upgrade locked' : 'Prerequisites unverified')
        + (missing.length ? ' · ' + missing.join(', ') : '');
      usage.level = claim.level;
    } else if (claim.objective) usage.objective = claim.objective;
    if (claim.batch) usage.batch = claim.batch;
    if (claim.choiceId) usage.choiceId = claim.choiceId;
    uses.push(usage);
  }
  const currentUses = uses.filter(use => use.category !== 'hideoutNext');
  const now = totals(currentUses.filter(use => !use.conditional));
  const all = totals(uses.filter(use => !use.conditional));
  function reviews(subset) {
    const reviewNow = reviewCap(subset.filter(use => use.category !== 'hideoutNext'),now);
    const reviewAll = reviewCap(subset,all);
    return reviewAll ? {...(reviewNow && {now:reviewNow}),all:reviewAll} : null;
  }
  const review = reviews(uses);
  const plan = {now,all,uses,...(review && {review})};
  if (uses.some(use => use.choiceId)) {
    // The scanner assigns a shared choice against all visible eligible item
    // types at once. Preserve all unrelated conditional and reusable needs.
    plan.reviewWithoutChoices = reviews(uses.filter(use => !use.choiceId)) || {};
  }
  return plan;
}
