import { materialStockFor, stockItemId } from './material-stock.js';

const rules = ['required','unknown','unrestricted'];

// A dedicated quest-inventory object has no interchangeable market copy.
const stockRule = row => row.fir === 'unknown' && row.need.role?.startsWith('quest-') ? 'unrestricted' : row.fir;

function claimsFor(group) {
  const claims = [];
  const shared = new Set(), tools = {required:0,unknown:0,unrestricted:0};
  let checkTool = false;
  for (const row of group.rows) {
    if (row.conditional || !Number.isSafeInteger(row.count) || row.count < 1) continue;
    const batch = row.need.batchId;
    if (batch?.startsWith('story-shared/')) {
      if (shared.has(batch)) continue;
      shared.add(batch);
    }
    const check = Boolean(row.restrictions?.length);
    const rule = stockRule(row);
    if (row.need.consumed === false) {
      tools[rule] = Math.max(tools[rule],row.count);
      checkTool ||= check;
    } else claims.push({count:row.count,rule,check});
  }
  // One reusable set can cover several objectives; keep it in addition to
  // material that will leave the stash. Stricter copies cover looser tool rules.
  let reserved = 0;
  for (const rule of rules) {
    const more = tools[rule] - reserved;
    if (more > 0) {
      claims.push({count:more,rule,check:checkTool});
      reserved += more;
    }
  }
  return claims;
}

function connect(from,to,capacity) {
  const forward = {to,capacity}, back = {to:from,capacity:0,reverse:forward};
  forward.reverse = back;
  from.edges.push(forward); to.edges.push(back);
  return forward;
}

// Quantities move in batches, including currency. Residual edges let a flexible
// group use a different acceptable item when a later group needs its first pick.
function allocate(start,sink,quantity) {
  while (quantity > 0) {
    const seen = new Map([[start,null]]), queue = [start];
    for (let i=0; i<queue.length && !seen.has(sink); i++) {
      for (const edge of queue[i].edges) {
        if (!edge.capacity || seen.has(edge.to)) continue;
        seen.set(edge.to,edge);
        queue.push(edge.to);
        if (edge.to === sink) break;
      }
    }
    if (!seen.has(sink)) break;
    const path = [];
    for (let edge=seen.get(sink); edge; edge=seen.get(edge.reverse.to)) path.push(edge);
    const used = Math.min(quantity,...path.map(e => e.capacity));
    for (const edge of path) {
      edge.capacity -= used;
      edge.reverse.capacity += used;
    }
    quantity -= used;
  }
}

// All displayed groups share one physical inventory. The returned owned totals
// describe their eligible items; only assigned copies reduce a plan's shortfall.
export function neededStock(groups,state) {
  const summaries = new Map(), pools = new Map(), claims = [], conditional = [], sink = {edges:[]};
  const pool = (id,kind,amount) => {
    const key = id + '/' + kind;
    if (!pools.has(key)) {
      const node = {edges:[]};
      node.remaining = connect(node,sink,amount);
      pools.set(key,node);
    }
    return pools.get(key);
  };
  for (const group of groups) {
    const ids = [...new Set(group.options.map(option => option.id).filter(stockItemId))].sort();
    const summary = {owned:0,ownedFir:0,required:0,missing:0,missingFir:0,verify:0,used:0,recordable:ids.length > 0};
    summaries.set(group.id,summary);
    const eligible = {ordinary:[],fir:[]};
    for (const id of ids) {
      const {total,fir} = materialStockFor(state,id);
      summary.owned += total; summary.ownedFir += fir;
      if (fir) eligible.fir.push(pool(id,'fir',fir));
      if (total > fir) eligible.ordinary.push(pool(id,'ordinary',total-fir));
    }
    for (const claim of claimsFor(group)) {
      summary.required += claim.count;
      claims.push({...claim,summary,eligible,options:ids.length,key:group.id});
    }
    if (!summary.required && group.conditional === 1 && !group.unspecified && Number.isSafeInteger(group.conditionalCount)) {
      const row = group.rows.find(row => row.conditional);
      if (row) conditional.push({summary,row,eligible});
    }
  }
  // FiR copies go to published strict requirements first. Prefer narrow item
  // pools within a rule, and ordinary copies for unrestricted requirements.
  const rank = {required:0,unrestricted:1,unknown:2};
  claims.sort((a,b) => rank[a.rule]-rank[b.rule] || a.options-b.options || a.key.localeCompare(b.key));
  for (const claim of claims) {
    const start = {edges:[]};
    claim.assignments = [];
    const origins = claim.rule === 'required' ? ['fir'] : claim.rule === 'unknown' ? ['fir','ordinary'] : ['ordinary','fir'];
    for (const origin of origins) for (const node of claim.eligible[origin]) {
      claim.assignments.push({origin,edge:connect(start,node,claim.count)});
    }
    allocate(start,sink,claim.count);
  }
  for (const claim of claims) {
    let used = 0;
    for (const {origin,edge} of claim.assignments) {
      const n = edge.reverse.capacity;
      used += n;
      if (claim.check || claim.rule === 'unknown' && origin === 'ordinary') claim.summary.verify += n;
    }
    const missing = claim.count-used;
    claim.summary.used += used;
    claim.summary.missing += missing;
    if (claim.rule === 'required') claim.summary.missingFir += missing;
  }
  // Show the cost of choosing a single optional route using only unassigned
  // stock. Previewing a route never reserves those copies for other groups.
  for (const {summary,row,eligible} of conditional) {
    const remaining = kind => eligible[kind].reduce((n,node) => n + node.remaining.capacity,0);
    const fir = Math.min(row.count,remaining('fir'));
    const rule = stockRule(row);
    const ordinary = rule === 'required' ? 0 : Math.min(row.count-fir,remaining('ordinary'));
    const missing = row.count - fir - ordinary;
    summary.ifChosen = {missing, missingFir:rule === 'required' ? missing : 0,
      verify:row.restrictions?.length ? fir + ordinary : rule === 'unknown' ? ordinary : 0};
  }
  return summaries;
}
