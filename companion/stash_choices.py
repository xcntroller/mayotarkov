"""Allocate shared quest alternatives once across the visible stacks in a scan."""
from collections import defaultdict, deque
from math import inf

from companion_core import ORIGINS_FOR_REQUIREMENT, POOLS, allocate_holdings, stash_decision

ORIGIN_KIND = {"required": "foundInRaid", "unknown": "unverified", "unrestricted": "any"}
KINDS = tuple(ORIGINS_FOR_REQUIREMENT)


def _value(item):
    offers = (item.get("advice") or {}).get("sale") or {}
    trader, flea = offers.get("trader") or {}, offers.get("flea") or {}
    values = [trader.get("net"), flea.get("net") if flea.get("access") is True else None]
    return max((n for n in values if isinstance(n, (int, float)) and n > 0), default=inf)


def _target(uses):
    """The same tool or declared batch needs the largest set with each origin constraint."""
    required = max((count for kind,count in uses if kind == "foundInRaid"), default=0)
    strict = max(required, max((count for kind,count in uses if kind == "unverified"), default=0))
    total = max(strict, max((count for kind,count in uses if kind == "any"), default=0))
    return dict(foundInRaid=required, unverified=strict-required, any=total-strict)


def _pair_order(pool, kind, value, item_id):
    return (ORIGINS_FOR_REQUIREMENT[kind].index(pool), value, item_id)


def _assign_consumables(choices, supplies, values):
    """Integer maximum flow allows a scarce option to be reassigned to a more restrictive task."""
    graph = defaultdict(dict)
    start, end = object(), object()
    candidates = {}
    def edge(a,b,capacity):
        graph[a][b] = capacity
        graph[b][a] = 0
    for key, choice in sorted(choices.items(), key=lambda p: (len(p[1]["items"]), p[0])):
        demand = choice["count"]
        edge(start,key,demand)
        slots = []
        for item_id,kind in choice["items"].items():
            for pool in ORIGINS_FOR_REQUIREMENT[kind]:
                slot = item_id,pool
                if supplies.get(slot, 0):
                    slots.append((_pair_order(pool,kind,values[item_id],item_id),slot))
        candidates[key] = [slot for _,slot in sorted(slots)]
        for slot in candidates[key]:
            edge(key,slot,demand)
    for slot,capacity in supplies.items():
        if capacity:
            edge(slot,end,capacity)
    while True:
        previous = {start:None}
        queue = deque([start])
        while queue and end not in previous:
            node = queue.popleft()
            for adjacent,capacity in graph[node].items():
                if capacity and adjacent not in previous:
                    previous[adjacent] = node
                    queue.append(adjacent)
        if end not in previous:
            break
        path = []
        node = end
        while node != start:
            parent = previous[node]
            path.append((parent,node))
            node = parent
        used = min(graph[a][b] for a,b in path)
        for a,b in path:
            graph[a][b] -= used
            graph[b][a] += used
    return {key:{slot:graph[slot][key] for slot in slots if graph[slot][key]} for key,slots in candidates.items()}


def stash_decisions(items, groups, future, *, archived=False):
    scope = "all" if future else "now"
    decisions, choices, caps, targets, values = {}, {}, {}, {}, {}
    # These are finite claims whose existing units can also serve a choice.
    shared = defaultdict(list)
    for item_id,group in groups.items():
        item = items[item_id]
        plan = (item.get("advice") or {}).get("reservationPlan") or {}
        values[item_id] = _value(item)
        if "reviewWithoutChoices" not in plan or (item.get("advice") or {}).get("needsUpdatedReservations"):
            decisions[item_id] = stash_decision(item,group,future,archived=archived)
            continue
        cap = (plan["reviewWithoutChoices"].get(scope) or {}).copy()
        caps[item_id] = cap
        fixed = plan[scope]
        targets[item_id] = (cap.get("withRequired") or
                            {k:sum(r.get(k, 0) for r in fixed.values()) for k in KINDS}).copy()
        decisions[item_id] = stash_decision(item,group,future,archived=archived,review_override=cap)
        for use in plan["uses"]:
            if not future and use["category"] == "hideoutNext":
                continue
            kind = ORIGIN_KIND[use["fiR"]]
            amount = use["count"]
            token = "reusable" if use.get("reusable") else use.get("batch")
            if not use.get("choiceId"):
                if token and amount is not None:
                    shared[item_id,token].append((kind,amount))
                continue
            key = use.get("batch") or use["choiceId"]
            choice = choices.setdefault(key,{"items":{}, "count":amount, "ids":set(), "share":token})
            choice["items"][item_id] = kind
            choice["ids"].add(use["choiceId"])
            choice["count"] = None if amount is None or choice["count"] is None else max(choice["count"],amount)
    selected = defaultdict(lambda:defaultdict(int))
    separate = {}
    for key,choice in sorted(choices.items(), key=lambda p:(len(p[1]["items"]),p[0])):
        token, count = choice["share"], choice["count"]
        if count is None:
            continue
        if not token or token != "reusable" and not any((i,token) in shared for i in choice["items"]):
            separate[key] = choice
            continue
        # First use an already-protected unit of this specific tool or batch. A consumable reserved
        # for another hand-in stays unavailable. Recalculate the joint target if an origin gets stricter.
        options = []
        for item_id,kind in choice["items"].items():
            old = _target(shared[item_id,token])
            other = {k:max(0,targets[item_id].get(k,0)-old[k]) for k in KINDS}
            capacity = allocate_holdings(other,groups[item_id]["holdings"])["surplus"]
            # A previously held ordinary tool may be replaced by an eligible FiR copy of the same item.
            shared_count = max(0,capacity["total"]-sum(decisions[item_id]["sellPools"].values()))
            for pool in ORIGINS_FOR_REQUIREMENT[kind]:
                already = min(shared_count,capacity[pool])
                shared_count -= already
                for penalty,qty in ((0,already),(1,capacity[pool]-already)):
                    if qty:
                        options.append((penalty,_pair_order(pool,kind,values[item_id],item_id),item_id,qty))
        for _,_,item_id,available in sorted(options):
            n = min(count,available)
            selected[key][item_id] += n
            count -= n
            if not count:
                break
        for item_id,n in selected[key].items():
            evidence = shared[item_id,token]
            old = _target(evidence)
            evidence.append((choice["items"][item_id],n))
            new = _target(evidence)
            target = targets[item_id]
            for k in KINDS:
                target[k] = target.get(k,0) + new[k]-old[k]
            decisions[item_id] = stash_decision(items[item_id],groups[item_id],future,archived=archived,
                                                review_override={**caps[item_id],"withRequired":target})
    supplies = {(i,p):d["sellPools"][p] for i,d in decisions.items() if i in caps for p in POOLS}
    assignments = _assign_consumables(separate,supplies,values)
    def hold(key,item_id,pool,n):
        decision = decisions[item_id]
        selected[key][item_id] += n
        decision["keepPools"][pool] += n
        decision["sellPools"][pool] -= n
        decision["held"] += n
    for key, allocations in assignments.items():
        for (item_id,pool),n in allocations.items():
            hold(key,item_id,pool,n)
    for key,choice in choices.items():
        if choice["count"] is None:
            for item_id,kind in choice["items"].items():
                for pool in ORIGINS_FOR_REQUIREMENT[kind]:
                    available = decisions[item_id]["sellPools"][pool]
                    if available:
                        hold(key,item_id,pool,available)
        picked = [f"{n} × {items[i]['name']}" for i,n in sorted(selected[key].items()) if n]
        for i in choice["items"]:
            decisions[i].setdefault("choices",{}).update(dict.fromkeys(choice["ids"],picked))
    for i in caps:
        d = decisions[i]
        keep, excess = sum(d["keepPools"].values()), sum(d["sellPools"].values())
        d["excess"], d["sell"] = excess, 0 if archived else excess
        labels = [f"Keep {keep}"] if keep else []
        if d["sell"]:
            labels.append(f"Sell {d['sell']}")
        d["label"] = ", ".join(labels) or "—"
    return decisions
