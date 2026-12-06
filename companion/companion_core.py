"""Portable profile, keyboard shortcut and capture-review rules for the companion."""
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path

from quest_sales import normalize_legacy_sales


DEFAULTS = {"stash_hotkey": "Ctrl+Shift+F8", "price_hotkey": "Ctrl+Shift+F9",
            "cell_size": 64, "reuse_region": False, "select_price": False, "include_future": True, "sort_loot": True, "pack_path": "", "region": None,
            "desktop": None}
MODIFIERS = {"alt": 1, "ctrl": 2, "shift": 4, "win": 8}


def parse_hotkey(text):
    parts = [part.strip().lower() for part in text.split("+")]
    if not parts or not all(parts) or len(set(parts)) != len(parts):
        raise ValueError("Choose one key and each modifier at most once.")
    modifiers = 0
    for part in parts[:-1]:
        if part not in MODIFIERS:
            raise ValueError("Supported modifiers are Ctrl, Alt, Shift and Win.")
        modifiers |= MODIFIERS[part]
    key = parts[-1]
    if key.startswith("f") and key[1:].isdigit() and 1 <= int(key[1:]) <= 24:
        return modifiers, 111 + int(key[1:])
    if len(key) == 1 and key.isascii() and key.isalnum() and modifiers:
        return modifiers, ord(key.upper())
    raise ValueError("Use a function key or a modified letter or number, such as Ctrl+Shift+P.")


def read_settings(path, legacy_path=None):
    if not path.exists() and legacy_path is not None:
        path = legacy_path
    try:
        values = json.loads(path.read_text(encoding="utf-8"))
        settings = {**DEFAULTS, **values}
        if type(settings["cell_size"]) is not int or not 20 <= settings["cell_size"] <= 192:
            settings["cell_size"] = DEFAULTS["cell_size"]
        return settings
    except (OSError, ValueError, TypeError):
        return dict(DEFAULTS)


def write_settings(path, values):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(values, indent=2), encoding="utf-8")
    os.replace(temporary, path)


def has_source_plan(advice):
    if not isinstance(advice, dict):
        return False
    plan = advice.get("reservationPlan")
    return (isinstance(plan, dict) and isinstance(plan.get("now"), dict) and isinstance(plan.get("all"), dict)
            and isinstance(plan.get("uses"), list))


def load_pack(filename):
    if not filename:
        raise ValueError("Choose the companion JSON file exported from your Mayotarkov journal.")
    path = Path(filename)
    if path.stat().st_size > 128 * 1024 * 1024:
        raise ValueError("The companion file is too large to open.")
    pack = json.loads(path.read_text(encoding="utf-8-sig"))
    if (not isinstance(pack, dict) or pack.get("schemaVersion") != 1
            or not isinstance(pack.get("profile"), dict) or not isinstance(pack.get("items"), list)):
        raise ValueError("Choose a Mayotarkov companion export from your journal.")
    items = {item["id"]: item for item in pack["items"]
             if isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("name"), str) and item["name"]}
    if not items:
        raise ValueError("This character export contains no catalogued items.")
    for item in items.values():
        advice = item.get("advice")
        if advice is not None and not isinstance(advice, dict):
            item.pop("advice")
        elif isinstance(advice, dict) and "reservationPlan" in advice and not has_source_plan(advice):
            # A partial plan cannot label all stock as surplus. Keep independently available totals.
            advice.pop("reservationPlan")
        if isinstance(advice, dict):
            normalize_legacy_sales(advice)
    return pack, items


def export_detail_level(pack, items):
    """Schema 1 spans three generations. Only actual source data or its declared capability identifies detail."""
    summary_only = False
    for item in items.values():
        advice = item.get("advice")
        if not isinstance(advice, dict):
            continue
        if has_source_plan(advice):
            return "detailed"
        summary_only |= isinstance(advice.get("reserve"), dict)
    capabilities = pack.get("capabilities")
    if isinstance(capabilities, dict) and capabilities.get("reservationPlan") == 1:
        return "detailed"
    return "summary" if summary_only else "unavailable"


def valid_region(region, desktop, minimum=20):
    if not isinstance(region, (list, tuple)) or len(region) != 4:
        return False
    if not all(isinstance(value, int) for value in region):
        return False
    left, top, right, bottom = region
    return (desktop[0] <= left and desktop[1] <= top and right <= desktop[2]
            and bottom <= desktop[3] and right - left >= minimum and bottom - top >= minimum)


def drag_region(start, end):
    return min(start[0], end[0]), min(start[1], end[1]), max(start[0], end[0]), max(start[1], end[1])


def cursor_region(point, desktop, cell):
    x, y = point
    return (max(desktop[0], x-5*cell), max(desktop[1], y-3*cell),
            min(desktop[2], x+5*cell), min(desktop[3], y+3*cell))


def price_popup_rect(point, workarea, size, gap=(22, 28)):
    left, top, right, bottom = workarea
    width, height = min(size[0], right-left), min(size[1], bottom-top)
    x, y = point
    dx, dy = gap
    # Prefer the space after the pointer, then the opposite side. Clamping
    # keeps the popup on the same display even when the pointer is over a taskbar.
    px = x+dx if x+dx+width <= right else x-dx-width
    py = y+dy if y+dy+height <= bottom else y-dy-height
    px = max(left, min(px, right-width))
    py = max(top, min(py, bottom-height))
    return px, py, px+width, py+height


def matches(items, query, maximum=80):
    query = query.strip().casefold()
    if not query:
        return []
    found = []
    for item in items.values():
        names = [str(item.get(key) or "").casefold() for key in ("name", "shortName")]
        if any(query in name for name in names):
            rank = 0 if query in names else 1 if any(name.startswith(query) for name in names) else 2
            found.append((rank, names[0], item["id"]))
    return [items[row[2]] for row in sorted(found)[:maximum]]


def money(value):
    return "—" if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) else f"₽{value:,.0f}"


def utc_time(value):
    if not isinstance(value, str):
        return None
    try:
        date = datetime.fromisoformat(value.replace("Z","+00:00"))
        return date.astimezone(timezone.utc) if date.tzinfo else None
    except (ValueError, OverflowError):
        return None


def export_time(pack):
    date = utc_time(pack.get("generatedAt"))
    return date.strftime("%Y-%m-%d %H:%M UTC") if date else "unverified time"


def market_gate(pack, now=None):
    if pack.get("readOnly"):
        return "Read-only archive"
    if (pack.get("profile") or {}).get("mode") == "seasonal":
        end = utc_time(pack.get("seasonEndsAt"))
        if not end:
            return "Season end unverified"
        if (now or datetime.now(timezone.utc)) >= end:
            return "Season ended"
    return ""


def quote_freshness(pack, quote, now=None):
    now = now or datetime.now(timezone.utc)
    gate = market_gate(pack,now)
    if gate:
        return gate
    scanned, fetched, exported = (utc_time(value) for value in (quote.get("scannedAt"),pack.get("dataAsOf"),pack.get("generatedAt")))
    if any(value is None or value > now for value in (scanned,fetched,exported)):
        return "Quote date unverified"
    age = (now-scanned).total_seconds()
    short_age = f"{int(age//86400)}d" if age>=86400 else f"{int(age//3600)}h" if age>=3600 else f"{int(age//60)}m"
    quality = quote.get("quality") or "Saved quote"
    if age > 6*3600 or (now-fetched).total_seconds()>86400:
        quality = "Older scan"
    return f"{quality} · {short_age} old"


def sales(item, pack=None, now=None):
    sale = (item.get("advice") or {}).get("sale") or {}
    trader, flea = sale.get("trader") or {}, sale.get("flea") or {}
    if pack is not None:
        gate = market_gate(pack,now)
        if gate:
            return "—", "—", {"access":False,"reason":gate,"quality":gate}
        flea = {**flea, "quality":quote_freshness(pack,flea,now)}
    native = ""
    if trader.get("currency") in ("USD","EUR") and isinstance(trader.get("nativePrice"),(int,float)):
        native = f" ({trader['nativePrice']:,.0f} {trader['currency']})"
    return f"{money(trader.get('net'))}{native} {trader.get('vendor') or ''}".strip(), money(flea.get("net")), flea


def visible_reason(reason, include_future):
    if include_future:
        return True
    if reason.get("scope") == "conditional":
        return reason.get("nearTerm") is not False
    return reason.get("scope") != "future"


def has_conditional(advice, include_future):
    counts = advice.get("reasonCounts") or {}
    if type(counts.get("conditionalNow")) is int and type(counts.get("conditionalFuture")) is int:
        return counts["conditionalNow"] > 0 or (include_future and counts["conditionalFuture"] > 0)
    # Older compact exports can omit the only relevant example. Keep their aggregate caution.
    return bool(counts.get("conditional") or any(
        reason.get("scope") == "conditional" for reason in advice.get("reasons",[])))


def reserve_summary(item, include_future=True):
    advice = item.get("advice") or {}
    if advice.get("needsUpdatedReservations"):
        return "Refresh character export to verify needs"
    if not isinstance(advice.get("reserve"), dict):
        return "Need data unavailable"
    now, future = advice["reserve"], advice.get("future") or {}
    immediate, later = now.get("total") or 0, future.get("total") or 0
    parts = []
    if immediate:
        fir = now.get("foundInRaid") or 0
        parts.append(f"Keep {immediate} now" + (f" ({fir} FiR)" if fir else ""))
    if include_future and later:
        parts.append(f"Later needs {later}")
    conditional = has_conditional(advice,include_future)
    if conditional:
        parts.append("Check conditional uses")
    relevant = advice.get("all") if include_future else now
    if (relevant or {}).get("unverified") or any(reason.get("fiR") == "unknown" and
            reason.get("scope") != "conditional" and visible_reason(reason,include_future) for reason in advice.get("reasons", [])):
        parts.append("Verify origin")
    if not parts:
        return "Sell candidate"
    return " · ".join(parts)


def scan_scale(diagnostic, fallback):
    if diagnostic.get("gridDetected"):
        return f"detected {diagnostic['pitch']} px slots"
    if diagnostic.get("method") in ("title", "hover-title"):
        return "read title text"
    return f"no measured grid · {fallback} px fallback"


def scan_feedback(diagnostic, fallback, template_count, item_count):
    width, height = diagnostic["size"]
    grid = scan_scale(diagnostic, fallback)
    details = f"{width} × {height} px · {grid} · {template_count:,} visual templates / {item_count:,} journal items."
    if diagnostic["blank"]:
        return details, "The selected pixels have no visible detail. Use a visible, borderless or windowed inventory and retry."
    if not template_count:
        return details, "No visual templates for this journal. Extract the full companion ZIP or download templates in Settings."
    if not diagnostic.get("gridDetected"):
        return details, "Include several complete slot borders or select an item title. Settings lets you enter a measured fallback slot width."
    return details, "Try a closer selection or look up the item by name."


def loot_value(item, group, pack, now=None):
    """Actual captured units per occupied slot; only count quotes usable by their origins."""
    now = now or datetime.now(timezone.utc)
    if market_gate(pack, now) or group["unknownCounts"]:
        return None
    width, height = item.get("width"), item.get("height")
    if any(type(n) is not int or n <= 0 for n in (width, height)):
        return None
    slots = width * height * len(group["indices"])
    units = sum(group["holdings"].values())
    maximum = item.get("stackMaxSize")
    if not slots or not units or (type(maximum) is int and maximum > 0 and
            group.get("maxQuantity", units) > maximum):
        return None
    sale = (item.get("advice") or {}).get("sale") or {}
    # A full-condition catalogue quote cannot establish a damaged item's proceeds.
    if sale.get("caution") != "":
        return None
    trader, flea = sale.get("trader") or {}, sale.get("flea") or {}
    def usable(quote, date_key):
        value, observed = quote.get("net"), utc_time(quote.get(date_key))
        return (value if type(value) in (int, float) and 0 < value <= 2**53-1
                and observed is not None and observed <= now else None)
    trader_net = usable(trader, "quotedAt")
    flea_net = usable(flea, "scannedAt") if flea.get("access") is True else None
    total, sources, dates = 0, set(), []
    for pool, count in group["holdings"].items():
        if not count:
            continue
        eligible = flea_net is not None and (flea.get("requiresFiR") is False or
                flea.get("requiresFiR") is True and pool == "foundInRaid")
        if eligible and (trader_net is None or flea_net > trader_net):
            total += count * flea_net
            sources.add("flea net")
            dates.append(utc_time(flea["scannedAt"]))
        elif trader_net is not None:
            total += count * trader_net
            sources.add("trader quote")
            dates.append(utc_time(trader["quotedAt"]))
        else:
            # No exact all-copies estimate (e.g. unconfirmed FiR with flea as the sole quote).
            return None
    if not math.isfinite(total):
        return None
    # Derive an age from the oldest contributing quote, never the retrieval time.
    oldest = min(dates)
    age = (now - oldest).total_seconds()
    age_label = f"{int(age // 86400)}d" if age >= 86400 else f"{int(age // 3600)}h" if age >= 3600 else f"{int(age // 60)}m"
    return {"perSlot": total / slots, "units": units, "slots": slots,
            "source": " + ".join(sorted(sources)), "age": age_label}


def loot_priority(item, group, decision, pack, now=None):
    value = loot_value(item, group, pack, now)
    if not decision.get("available"):
        rank, label = 2, "Needs unverified"
    else:
        categories = decision.get("categories") or {}
        current = sum(row["keep"]["total"] for key, row in categories.items() if key != "hideoutNext")
        later = categories.get("hideoutNext", {}).get("keep", {}).get("total", 0)
        verify = any(row.get("verifyFiR") for row in categories.values())
        if current and not verify:
            rank, label = 0, "Task / hideout reserve"
        elif later and not verify:
            rank, label = 1, "Later hideout reserve"
        elif group["unknownCounts"] or verify or decision.get("held"):
            rank, label = 2, "Check quantity / origin" if group["unknownCounts"] or verify else "Conditional uses"
        else:
            rank, label = (3, "Sale value") if value else (4, "Value unverified")
    return {"rank": rank, "label": label, "value": value}


def loot_order(priority):
    value = priority["value"]
    return priority["rank"], -(value["perSlot"] if value else 0)


def loot_value_label(value):
    if not value:
        return "Value per slot unavailable"
    return (f"{money(value['perSlot'])}/slot · {value['units']} × / {value['slots']} slot(s)"
            f" · {value['source']} · {value['age']} old")


def price_candidate_line(item, candidate, pack, now=None, include_future=True):
    trader, _, quote = sales(item,pack,now)
    detail = (f"{item['name']} · {confidence(candidate)}\nTrader {trader}  |  Flea net {flea_label(quote)}"
              f"\n{quote.get('quality') or 'Quote date unverified'}")
    row = {"itemId": item.get("id"), "quantity": candidate.get("quantity"), "foundInRaid": candidate.get("foundInRaid")}
    group = stash_groups([row])[row["itemId"]]
    decision = stash_decision(item, group, include_future, archived=bool(market_gate(pack,now)))
    priority = loot_priority(item, group, decision, pack,now)
    value = priority["value"]
    if group["unknownCounts"]:
        one_unit = stash_groups([{**row, "quantity": 1}])[row["itemId"]]
        per_unit = loot_value(item, one_unit, pack, now)
        value_text = (f"{money(per_unit['perSlot'])}/slot for one unit · actual quantity unread"
                      f" · {per_unit['source']} · {per_unit['age']} old" if per_unit else loot_value_label(None))
    else:
        value_text = loot_value_label(value)
    if candidate.get("method") == "grid":
        origin = {True:"Found in raid",False:"Ordinary",None:"Origin unread"}[row["foundInRaid"]]
        quantity = f"{row['quantity']:,} captured" if not group["unknownCounts"] else "Quantity unread"
        detail += f"\n{quantity} · {origin}"
    detail += "\nLoot priority: " + priority["label"] + " · " + value_text
    caution = ((item.get("advice") or {}).get("sale") or {}).get("caution")
    return detail + ("\n" + caution if caution else "")


def confidence(candidate):
    if candidate.get("method") == "manual":
        return "Manual"
    value = candidate.get("score")
    if isinstance(value, (int, float)) and math.isfinite(value):
        kind = "Title" if candidate.get("method") in ("title", "hover-title") else "Icon"
        return f"{kind} similarity {value:.0%}" if 0 <= value <= 1 else f"score {value:.2f}"
    return "Unrated match"

def flea_label(quote):
    if not quote or quote.get("net") is None:
        return "—"
    if quote.get("access") is False:
        return money(quote["net"]) + " · locked at export"
    if quote.get("requiresFiR"):
        return money(quote["net"]) + " · FiR only"
    return money(quote["net"])


POOLS = ("foundInRaid", "ordinary", "unknown")
POOL_LABELS = {"foundInRaid": "FiR", "ordinary": "ordinary", "unknown": "unknown origin"}


CATEGORIES = {"quests": "Tasks", "hideoutNow": "Hideout Now", "hideoutNext": "Hideout Next"}
ORIGINS_FOR_REQUIREMENT = {"foundInRaid": ("foundInRaid", "unknown"),
                           "unverified": ("foundInRaid", "unknown", "ordinary"),
                           "any": ("ordinary", "unknown", "foundInRaid")}


def allocate_categories(categories, holdings, preferred=None):
    """Reserve scarce FiR copies across all categories before unrestricted claims."""
    protected = {pool: (preferred or {}).get(pool, 0) for pool in POOLS}
    other = {pool: holdings.get(pool, 0) - protected[pool] for pool in POOLS}
    result = {key: {"keep": dict.fromkeys(POOLS, 0), "verifyFiR": 0, "missing": 0,
                    "reserve": reserve} for key, reserve in categories.items()}
    for kind, pools in ORIGINS_FOR_REQUIREMENT.items():
        for key, reserve in categories.items():
            needed = reserve.get(kind, 0)
            row = result[key]
            # Reuse copies protected by shared or conditional uses before adding another copy.
            for stock in (protected, other):
                for pool in pools:
                    used = min(needed, stock[pool])
                    row["keep"][pool] += used
                    stock[pool] -= used
                    needed -= used
                    if kind == "foundInRaid" and pool == "unknown":
                        row["verifyFiR"] += used
            row["missing"] += needed
    for row in result.values():
        row["keep"]["total"] = sum(row["keep"].values())
    remaining = {pool: protected[pool] + other[pool] for pool in POOLS}
    remaining["total"] = sum(remaining.values())
    return result, remaining, protected


def allocate_holdings(reserve, holdings):
    rows, surplus, _ = allocate_categories({"all": reserve}, holdings)
    row = rows["all"]
    return {"keep": row["keep"], "surplus": surplus, "verifyFiR": row["verifyFiR"], "missing": row["missing"]}


def stash_groups(rows):
    """Retain the individual stacks behind each visible item and pool measured quantities."""
    groups = {}
    for index, row in enumerate(rows):
        group = groups.setdefault(row["itemId"], {"indices": [], "holdings": dict.fromkeys(POOLS, 0), "unknownCounts": 0, "maxQuantity": 0})
        group["indices"].append(index)
        count = row.get("quantity")
        if type(count) is not int or count < 1:
            group["unknownCounts"] += 1
            continue
        origin = row.get("foundInRaid")
        pool = "foundInRaid" if origin is True else "ordinary" if origin is False else "unknown"
        group["holdings"][pool] += count
        group["maxQuantity"] = max(group["maxQuantity"], count)
    return groups


def group_quantity(group):
    total = sum(group["holdings"].values())
    if group["unknownCounts"]:
        return f"{total} + ?" if total else "?"
    return str(total)


def stash_decision(item, group, include_future, *, archived=False, review_override=None):
    advice = item.get("advice") or {}
    plan = advice.get("reservationPlan") or {}
    scope = "all" if include_future else "now"
    if advice.get("needsUpdatedReservations"):
        return {"label":"Review", "categories":{}, "held":0, "excess":0, "sell":0, "available":False}
    if scope in plan:
        categories = {key: plan[scope][key] for key in CATEGORIES if key in plan[scope]}
        review = (plan.get("review") or {}).get(scope, {})
        if not review and any(u.get("conditional") and (include_future or u.get("category") != "hideoutNext")
                              for u in plan.get("uses", [])):
            review = {"unbounded": True}
        if review_override is not None:
            review = review_override
    else:
        reserve = advice.get("all" if include_future else "reserve")
        if not isinstance(reserve, dict):
            return {"label": "—", "categories": {}, "held": 0, "excess": 0, "sell": 0, "available": False}
        # Old compact exports have totals and a few examples, no exact category totals or conditional bounds.
        reserve = dict(reserve)
        unspecified = reserve.get("total", 0) - sum(reserve.get(key, 0) for key in ORIGINS_FOR_REQUIREMENT)
        if unspecified > 0:
            reserve["unverified"] = reserve.get("unverified", 0) + unspecified
        categories = {"legacy": reserve}
        review = {"unbounded": has_conditional(advice, include_future)}
    combined = review.get("withRequired")
    preferred = allocate_holdings(combined, group["holdings"])["keep"] if combined is not None else None
    requirements, surplus, remaining_protected = allocate_categories(categories, group["holdings"], preferred)
    if combined is None:
        remaining_protected = allocate_holdings(review, surplus)["keep"]
    unbounded = review.get("unboundedOrigins", ["any"] if review.get("unbounded") else [])
    possible = {pool for kind in unbounded for pool in ORIGINS_FOR_REQUIREMENT.get(kind, ())}
    pending = {pool: surplus[pool] if pool in possible else remaining_protected[pool] for pool in POOLS}
    held = sum(pending.values())
    sell_pools = {pool: surplus[pool] - pending[pool] for pool in POOLS}
    keep_pools = {pool: group["holdings"].get(pool, 0) - sell_pools[pool] for pool in POOLS}
    excess = sum(sell_pools.values())
    kept = sum(row["keep"]["total"] for row in requirements.values()) + held
    labels = []
    if kept:
        labels.append(f"Keep {kept}")
    if excess and not archived:
        labels.append(f"Sell {excess}")
    return {"label": ", ".join(labels) or "—", "categories": requirements,
            "keepPools": keep_pools, "sellPools": sell_pools, "held": held,
            "excess": excess, "sell": 0 if archived else excess, "available": True}


def source_title(row):
    amount = row.get("count")
    return f"{row.get('label') or 'Unnamed requirement'} · ×{amount if amount is not None else '?'}"


def source_notes(row, decision, show_origin=True):
    labels = []
    if row.get("objective"):
        labels.append(row["objective"])
    if show_origin and row.get("fiR") == "required":
        labels.append("FiR required")
    elif show_origin and row.get("fiR") == "unknown":
        labels.append("origin requirement unverified")
    if row.get("conditional"):
        labels.append("conditional")
    if row.get("reusable"):
        labels.append("reusable")
    if row.get("note"):
        notes = row["note"].split(" · ")
        if row.get("category") == "quests":
            notes = [part for part in notes if part not in ("Active quest", "Future quest")]
        labels.extend(notes)
    if row.get("choiceId") in decision.get("choices", {}):
        chosen = decision["choices"][row["choiceId"]]
        labels.append("Allocated from this scan · " + ", ".join(chosen) if chosen else "None allocated from this scan")
    return labels


def source_rows(item, include_future):
    advice = item.get("advice") or {}
    plan = advice.get("reservationPlan")
    if plan is not None:
        return [row for row in plan.get("uses", []) if include_future or row.get("category") != "hideoutNext"]
    return [dict(row,category="legacy",conditional=row.get("scope") == "conditional")
            for row in advice.get("reasons", []) if visible_reason(row, include_future)]


def allocation_sections(item, group, decision, include_future, market_status):
    """Explain ownership separately from the catalogue requirement for each source."""
    sections = []
    advice = item.get("advice") or {}
    plan = advice.get("reservationPlan")
    if group["unknownCounts"]:
        count = group["unknownCounts"]
        sections.append(("Unread quantities", [f"{count} stack(s) need a quantity. The allocation includes only known units."]))
    if not decision["available"]:
        sections.append(("Journal needs unavailable", ["Export this character from the journal to see its outstanding requirements."]))
        return sections
    physical = []
    for key, label in (("keepPools", "Keep"), ("sellPools", "Above archived needs" if market_status else "Sell")):
        parts = [f"{count} {POOL_LABELS[pool]}" for pool,count in decision[key].items() if count]
        if parts:
            physical.append(label + " " + ", ".join(parts))
    if physical:
        sections.append(("Captured copies", [" · ".join(physical)]))
    if plan is not None:
        categories = [(key, label) for key, label in CATEGORIES.items() if include_future or key != "hideoutNext"]
    else:
        categories = [("legacy", "Journal requirements")]
    uses = source_rows(item, include_future)
    for key, name in categories:
        allocation = decision["categories"].get(key, {})
        reserve = allocation.get("reserve", {})
        target = reserve.get("total", 0)
        assigned = allocation.get("keep", {}).get("total", 0)
        lines = [f"{assigned} allocated of {target} required"]
        if reserve.get("foundInRaid"):
            lines[0] += f" · {reserve['foundInRaid']} must be FiR"
        if allocation.get("verifyFiR"):
            lines.append(f"Verify FiR on {allocation['verifyFiR']} allocated with unknown origin.")
        if reserve.get("unverified"):
            lines.append(f"Origin requirement unverified for {reserve['unverified']}.")
        sources = [row for row in uses if row.get("category") == key]
        if target or sources or key == "legacy":
            lines.extend(" · ".join([source_title(row), *source_notes(row, decision)]) for row in sources)
            sections.append((name, lines))
    if decision["held"]:
        sections.append(("Conditional uses", [f"Keep {decision['held']} additional copies pending verification of the listed uses."]))
    if market_status:
        sections.append((market_status, [f"{decision['excess']} above the archived requirements. Sale advice is unavailable."]))
    return sections
