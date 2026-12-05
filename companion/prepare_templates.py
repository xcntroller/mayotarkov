"""Download public Tarkov.dev inventory artwork for the item IDs in a Mayotarkov character export."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener

from PIL import Image

FEEDS = {
    "regular": "https://json.tarkov.dev/regular/items",
    "pve": "https://json.tarkov.dev/pve/items",
    "seasonal": "https://json.tarkov.dev/pvp-season/items",
}
STARTER = Path(__file__).with_name("starter-items.txt")
LABEL_TYPES = {"ammo", "ammoBox", "keys", "gun", "preset"}


def type_label_policy(types):
    """True for classes that need a visible label, None for unpublished types."""
    if not isinstance(types, list) or not types or not all(isinstance(t, str) for t in types):
        return None
    return bool(LABEL_TYPES.intersection(types))


def requires_label(*policies):
    # A missing type list in an old character export is not evidence that an icon is distinctive.
    known = [value for value in policies if isinstance(value, bool)]
    return any(known) if known else True


class DirectDownload(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def retrieve(url):
    if url in FEEDS.values():
        limit = 64 * 1024 * 1024
    elif re.fullmatch(r"https://assets\.tarkov\.dev/[a-f0-9]{24}-grid-image\.webp", url):
        limit = 8 * 1024 * 1024
    else:
        raise ValueError("Unrecognized Tarkov template source.")
    request = Request(url, headers={"User-Agent": "Mayotarkov/1.0 (local inventory templates)"})
    with build_opener(DirectDownload).open(request, timeout=35) as response:
        payload = response.read(limit + 1)
    if len(payload) > limit:
        raise ValueError("Tarkov template response exceeds its size limit.")
    return payload


def prepare(output, pack=None):
    document = json.loads(Path(pack).read_text(encoding="utf-8-sig")) if pack else None
    mode = document.get("profile", {}).get("mode", "regular") if document is not None else "regular"
    if not isinstance(mode, str) or mode not in FEEDS:
        raise ValueError("Unknown character mode in the Mayotarkov export.")
    feed = FEEDS[mode]
    raw = json.loads(retrieve(feed))["data"]["items"]
    exported = {row["id"]: row for row in document["items"]} if document is not None else {}
    if document is not None:
        ids = set(exported)
    else:
        slugs = set(STARTER.read_text().split())
        ids = {row["id"] for row in raw.values() if row["normalizedName"] in slugs}
    output.mkdir(parents=True, exist_ok=True)

    def download(item_id):
        row = raw.get(item_id)
        if not row or not re.fullmatch(r"[a-f0-9]{24}", item_id):
            return None
        name = item_id + "-grid-image.webp"
        url = "https://assets.tarkov.dev/" + name
        if row.get("gridImageLink") != url or not row.get("width") or not row.get("height"):
            return None
        try:
            path = output / name
            image_bytes = path.read_bytes() if path.exists() else retrieve(url)
            with Image.open(io.BytesIO(image_bytes)) as image:
                image.verify()
            if not path.exists():
                tmp = path.with_suffix(".tmp")
                tmp.write_bytes(image_bytes)
                tmp.replace(path)
        except (OSError, ValueError):
            return None
        label_required = requires_label(type_label_policy(row.get("types")),
                                        type_label_policy(exported.get(item_id, {}).get("types")))
        return {"id": item_id, "slug": row["normalizedName"], "width": row["width"], "height": row["height"],
                "stackMaxSize": row.get("stackMaxSize"), "labelRequired": label_required, "file": name,
                "sha256": hashlib.sha256(image_bytes).hexdigest()}

    with ThreadPoolExecutor(max_workers=6) as pool:
        items = [row for row in pool.map(download, sorted(ids)) if row]
    if not items:
        raise SystemExit("No inventory artwork was available. Existing template index kept.")
    index = {"source": feed, "assetBase": "https://assets.tarkov.dev/", "items": items}
    target = output / "manifest.json"
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(target)
    print(f"Prepared {len(items)} of {len(ids)} requested inventory templates.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", type=Path, help="Local Mayotarkov character export JSON (default: starter item list)")
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("item-templates"))
    args = parser.parse_args()
    prepare(args.output, args.pack)
