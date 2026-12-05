"""Portable profile, keyboard shortcut and capture-review rules for the companion."""
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path


DEFAULTS = {"stash_hotkey": "Ctrl+Shift+F8", "price_hotkey": "Ctrl+Shift+F9",
            "cell_size": 64, "reuse_region": False, "select_price": False, "include_future": True, "pack_path": "", "region": None,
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


def read_settings(path):
    try:
        values = json.loads(path.read_text(encoding="utf-8"))
        settings = {key: values.get(key, default) for key, default in DEFAULTS.items()}
        if type(settings["cell_size"]) is not int or not 20 <= settings["cell_size"] <= 192:
            settings["cell_size"] = DEFAULTS["cell_size"]
        return settings
    except (OSError, ValueError, AttributeError):
        return dict(DEFAULTS)


def write_settings(path, values):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(values, indent=2), encoding="utf-8")
    os.replace(temporary, path)


def load_pack(filename):
    if not filename:
        raise ValueError("Choose the companion JSON file exported from your Buddy journal.")
    path = Path(filename)
    if path.stat().st_size > 128 * 1024 * 1024:
        raise ValueError("The companion file is too large to open.")
    pack = json.loads(path.read_text(encoding="utf-8-sig"))
    if (not isinstance(pack, dict) or pack.get("schemaVersion") != 1
            or not isinstance(pack.get("profile"), dict) or not isinstance(pack.get("items"), list)):
        raise ValueError("Choose a version 1 Tarkov Buddy companion pack from your journal.")
    items = {item["id"]: item for item in pack["items"]
             if isinstance(item, dict) and isinstance(item.get("id"), str) and isinstance(item.get("name"), str) and item["name"]}
    if not items:
        raise ValueError("This companion pack contains no catalogued items.")
    return pack, items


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


def price_candidate_line(item, candidate, pack, now=None):
    trader, _, quote = sales(item,pack,now)
    detail = (f"{item['name']} · {confidence(candidate)}\nTrader {trader}  |  Flea net {flea_label(quote)}"
              f"\n{quote.get('quality') or 'Quote date unverified'}")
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


def allocate_holdings(reserve, holdings):
    """Match the website's allocateHoldings ordering, reserving unresolved origin conservatively."""
    surplus = {key: holdings.get(key, 0) for key in POOLS}
    keep = dict.fromkeys(POOLS, 0)

    def use(pool, needed):
        used = min(needed, surplus[pool])
        keep[pool] += used
        surplus[pool] -= used
        return needed - used

    fir = use("foundInRaid", reserve.get("foundInRaid", 0))
    remaining_fir = use("unknown", fir)
    unverified = reserve.get("unverified", 0)
    for pool in ("foundInRaid", "unknown", "ordinary"):
        unverified = use(pool, unverified)
    any_origin = reserve.get("any", 0)
    for pool in ("ordinary", "unknown", "foundInRaid"):
        any_origin = use(pool, any_origin)
    keep["total"] = sum(keep.values())
    surplus["total"] = sum(surplus.values())
    return {"keep":keep, "surplus":surplus, "verifyFiR":fir-remaining_fir, "missing":remaining_fir+unverified+any_origin}


def reviewed_groups(rows):
    groups = {}
    for row in rows:
        group = groups.setdefault(row["itemId"], {"holdings":dict.fromkeys(POOLS,0), "unreviewed":0})
        count = row.get("quantity")
        if not row.get("confirmed") or type(count) is not int or count < 1:
            group["unreviewed"] += 1
            continue
        origin = row.get("foundInRaid")
        pool = "foundInRaid" if origin is True else "ordinary" if origin is False else "unknown"
        group["holdings"][pool] += count
    return groups


def region_advice(item, group, include_future, *, archived=False):
    """Describe only confirmed copies in this screenshot and keep uncertain sale candidates provisional."""
    advice = item.get("advice") or {}
    reserve = advice.get("all" if include_future else "reserve")
    if not isinstance(reserve,dict):
        return "Need data unavailable"
    if not sum(group["holdings"].values()):
        return "Review archived counts" if archived else "Review · " + reserve_summary(item,include_future)
    allocation = allocate_holdings(reserve,group["holdings"])
    conditional = has_conditional(advice,include_future)
    parts = []
    keep, surplus = allocation["keep"], allocation["surplus"]
    counts = [f"{keep[key]} {POOL_LABELS[key]}" for key in POOLS if keep[key]]
    if counts:
        parts.append("Keep " + ", ".join(counts))
    for pool in POOLS:
        amount = surplus[pool]
        if amount:
            firm = pool != "unknown" and not conditional and not group["unreviewed"]
            wording = "above archived needs" if archived else "free to sell" if firm else "above listed needs · review"
            parts.append(f"{amount} {POOL_LABELS[pool]} {wording}")
    if allocation["verifyFiR"]:
        parts.append(f"Verify FiR on {allocation['verifyFiR']}")
    if allocation["missing"]:
        parts.append(f"{allocation['missing']} still needed")
    if conditional:
        parts.append("Check conditional uses")
    if reserve.get("unverified"):
        parts.append("Verify requirement origins")
    if group["unreviewed"]:
        parts.append(f"{group['unreviewed']} row(s) to review")
    return " · ".join(parts)
