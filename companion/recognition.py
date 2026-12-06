"""Recognize visible EFT inventory cells and inspected-item titles using only selected pixels."""
from collections import defaultdict
import csv
from functools import lru_cache
from difflib import SequenceMatcher
from io import StringIO
import json
import os
from pathlib import Path
import re
import shutil
import subprocess

import cv2
import numpy as np
from grid_regions import grid_regions
from raid_badge import found_in_raid
from prepare_templates import requires_label, type_label_policy
from PIL import Image, ImageDraw, ImageFont

BUNDLED = Path(__file__).with_name("item-templates")
SIGNATURES = Path(__file__).with_name("item-signatures.npz")
FEATURE_SIDE = 16
MIN_SCORE = 0.79
MIN_MARGIN = 0.055
# These two source records have the same inventory artwork, footprint and printed short name.
# Other white drives carry different lettering and must still compete.
SECURE_FLASH_DRIVE = "590c621186f774138d11ea29"
FLASH_DRIVES = {SECURE_FLASH_DRIVE, "660bbc47c38b837877075e47"}
FLASH_DRIVE_ICON = "6531682a9788eea6c876d09d11e6e11b9bac45b6cd57e844bc6944854e515f29"


def _intersects(box, other):
    return box[0] < other[2] and box[2] > other[0] and box[1] < other[3] and box[3] > other[1]


def _pane_at_cursor(point, offset, shape, compartments):
    """Find a separate stash pane when the F9 crop straddles both inventories."""
    x, y = point[0]-offset[0], point[1]-offset[1]
    h, w = shape[:2]
    left, top = min(r[0] for r in compartments), min(r[1] for r in compartments)
    right, bottom = max(r[2] for r in compartments), max(r[3] for r in compartments)
    # The gaps inside a rig or next to its edge never belong to the stash.
    space = compartments[0][4] * .18
    panels = [(0,0,left,h,x < left-space), (right,0,w,h,x > right+space),
              (0,0,w,top,y < top-space), (0,bottom,w,h,y > bottom+space)]
    options = [(x0,y0,x1,y1) for x0,y0,x1,y1,inside in panels if inside and min(x1-x0,y1-y0) >= 1.8*compartments[0][4]]
    if options:
        x0,y0,x1,y1 = max(options, key=lambda r:(r[2]-r[0])*(r[3]-r[1]))
        return x0+offset[0], y0+offset[1], x1+offset[0], y1+offset[1]
    return None


def _image_region(image, region):
    if not isinstance(image, Image.Image):
        raise TypeError("Pass a captured PIL image")
    w, h = image.size
    left, top, right, bottom = map(int, region if region is not None else (0, 0, w, h))
    left, top, right, bottom = max(0, left), max(0, top), min(w, right), min(h, bottom)
    if right <= left or bottom <= top:
        return None, (left, top)
    # Cropping before any OCR or visual matching also bounds work on a multi-monitor image.
    return np.asarray(image.crop((left, top, right, bottom)).convert("RGB")), (left, top)


def _feature(image):
    # Exclude labels, durability and stack badges at the edges. A normalized RGB vector
    # retains color differences between variants and tolerates moderate brightness changes.
    h, w = image.shape[:2]
    dx, dy = max(1, round(w * .075)), max(1, round(h * .12))
    interior = image[dy:h-dy, dx:w-dx]
    if interior.size == 0:
        return None
    small = cv2.resize(interior, (FEATURE_SIDE, FEATURE_SIDE), interpolation=cv2.INTER_AREA).astype(np.float32)
    colors = small.reshape(-1, 3)
    brightness = colors.sum(axis=1)
    bright = colors[np.argpartition(brightness, len(colors)*2//3)[len(colors)*2//3:]].mean(axis=0)
    # Hue of the artwork matters for identically folded cloths and ammo variants.
    chroma = bright / max(1, bright.sum())
    small -= small.mean(axis=(0, 1))
    norm = np.linalg.norm(small)
    if norm < 70:  # bare dark cells have little more than the backdrop texture
        return None
    return (small / norm).ravel(), chroma


def _artwork(vectors):
    # EFT redraws labels and FiR, wish-list, quest and condition badges upright over the
    # inventory image. Mask those screen areas before comparing color and contrast.
    images = vectors.reshape(-1, FEATURE_SIDE, FEATURE_SIDE, 3)
    weights = np.ones((FEATURE_SIDE,FEATURE_SIDE,1),np.float32)
    weights[:3] = 0
    weights[10:,:5] = 0
    weights[10:,11:] = 0
    centered = (images - (images*weights).sum(axis=(1,2),keepdims=True) / weights.sum()) * weights
    features = centered.reshape(len(images),-1)
    return features / np.maximum(1e-8,np.linalg.norm(features,axis=1,keepdims=True))


def _grid(image, approximate):
    # Repeated, extended edges distinguish an inventory grid from the artwork inside it.
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY).astype(np.int16)
    profiles, edge_profiles = [], []
    for pixels in (gray, gray.T):
        steps = np.abs(np.diff(pixels, axis=1))
        edge_profiles.append(np.pad(np.minimum(steps,32).mean(axis=0),(1,0)))
        straight = cv2.blur((steps > 3).astype(np.float32), (1, 17))
        profiles.append(np.pad(.35 * np.minimum(steps, 24).mean(axis=0) + 22 * (straight > .8).mean(axis=0), (1, 0)))

    axes = [np.arange(len(signal)) for signal in profiles]
    def phases(axis,pitch,signal):
        bins = int(round(pitch))
        indices = np.rint((axes[axis] % pitch) * (bins/pitch)).astype(int) % bins
        return np.bincount(indices,weights=signal,minlength=bins) / np.maximum(1,np.bincount(indices,minlength=bins))

    def measure(pitch):
        strength, origin, supported = 0, [], 0
        for axis,profile in enumerate(profiles):
            if len(profile) < pitch * 1.75:
                origin.append(0)
                continue
            phase = phases(axis,pitch,profile)
            index = int(phase.argmax())
            origin.append(index if index < pitch - 3 else index - pitch)
            quality = (phase[index] - np.median(phase)) * min(1., (len(profile) / pitch - 1) / 2)
            strength += quality
            supported += quality >= 2.5
        return float(strength), supported, origin

    hint = max(20,min(220,int(round(approximate))))
    h,w = image.shape[:2]
    if max(h,w) < hint*1.6:
        # A tight individual slot has no repeating grid. Its complete square bounds give the scale.
        pitch = min(w,h) if abs(w-h) <= max(2,h*.045) and .65*hint <= w <= 1.5*hint else hint
        return pitch,(0,0),False
    evidence = {pitch: measure(pitch) for pitch in range(20, min(220,max(image.shape[:2]) // 2) + 1)}
    if not evidence:
        return hint, (0,0), False
    # Fractional pitches occur with Windows/game scaling and resized captures. A coarse
    # integer search alone can prefer the third harmonic, which happens to be an integer.
    strong = sorted(evidence,key=lambda p:evidence[p][0],reverse=True)[:8]
    seeds = {value/divisor for value in strong for divisor in (1,2,3) if value/divisor >= 20}
    candidates = {round(seed + delta/10,1) for seed in seeds for delta in range(-6,7)}
    for candidate in candidates:
        if 20 <= candidate <= 220 and candidate not in evidence:
            evidence[candidate] = measure(candidate)
    pitch = max(evidence,key=lambda p:evidence[p][0])
    for divisor in (4,3,2):
        nearby = [p for p in evidence if abs(p - pitch/divisor) <= .51]
        if nearby:
            candidate = max(nearby,key=lambda p:evidence[p][0])
            if evidence[candidate][0] >= .68 * evidence[pitch][0]:
                pitch = candidate
                break
    strength, supported_axes, origin = evidence[pitch]
    detected = strength >= 7 and (supported_axes == 2 or strength >= 13)
    if not detected:
        nearby = [p for p in evidence if abs(p - hint) <= max(2,round(hint*.06))]
        pitch = max(nearby,key=lambda p: evidence[p][0] - .15*abs(p-hint)) if nearby else hint
        origin = evidence.get(pitch,(0,0,[0,0]))[2]
    for axis, signal in enumerate(edge_profiles):
        if len(signal) >= pitch*1.75:
            levels = phases(axis,pitch,signal)
            index = int(levels.argmax())
            origin[axis] = index if index < pitch - 3 else index - pitch
    return pitch, origin, bool(detected)


def _label_signature(image, pitch):
    """Shape of the upright, top-right short name, independent of artwork orientation."""
    height, width = image.shape[:2]
    strip = image[:min(height,max(4,round(pitch*.21))), max(0,width-round(pitch*1.6)):]
    if strip.size == 0:
        return None
    gray = cv2.cvtColor(strip,cv2.COLOR_RGB2GRAY)
    mask = np.uint8((gray > 118) & (np.ptp(strip,axis=2) < 80))
    xs = np.flatnonzero(mask.any(axis=0))
    if len(xs) < 4 or mask.shape[1] - xs[-1] > max(4,pitch*.13):
        return None
    # Artwork to the left of the name is separated by a larger gap than adjacent letters.
    gaps = np.flatnonzero(np.diff(xs) > max(3,pitch*.065))
    start = xs[gaps[-1]+1] if gaps.size else xs[0]
    mask = mask[:,start:xs[-1]+1]
    ys = np.flatnonzero(mask.any(axis=1))
    mask = mask[ys[0]:ys[-1]+1]
    h, w = mask.shape
    if h < max(3,pitch*.055) or w < 4 or not .55 <= w/h <= 12:
        return None
    glyph = cv2.resize(mask*255,(48,12), interpolation=cv2.INTER_AREA).astype(np.float32)
    norm = np.linalg.norm(glyph)
    return (glyph.ravel()/norm, w/h) if norm else None


def template_record(pixels, width, height):
    features = [_feature(pixels),_feature(np.rot90(pixels))]
    if any(f is None for f in features):
        return None
    pitch = (pixels.shape[1] / width + pixels.shape[0] / height) / 2
    return np.stack([f[0] for f in features]), np.stack([f[1] for f in features]), _label_signature(pixels,pitch)


def _tesseract():
    executable = shutil.which("tesseract")
    if executable:
        return executable
    if os.name == "nt":
        candidate = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Tesseract-OCR" / "tesseract.exe"
        if candidate.is_file():
            return str(candidate)
    return None


def _ocr(image, executable, digits=False):
    if not executable or image.size == 0:
        return []
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    gray = cv2.resize(gray, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    binary = cv2.copyMakeBorder(binary, 12, 12, 12, 12, cv2.BORDER_CONSTANT, value=255)
    rows = _tsv(binary, executable, "7" if digits else "6", "0123456789/.,:" if digits else None)
    lines = defaultdict(list)
    for row in rows:
        if row.get("level") == "5" and row.get("text", "").strip():
            lines[(row["block_num"], row["par_num"], row["line_num"])].append((row["text"], float(row["conf"])))
    return list(lines.values())


def _tsv(binary, executable, page, whitelist=None):
    if not executable:
        return []
    flags = ["--psm", page, "-l", "eng"]
    if whitelist:
        flags += ["-c", "tessedit_char_whitelist=" + whitelist]
    try:
        # Only selected pixels are sent to a local process via stdin.
        result = subprocess.run([executable, "stdin", "stdout", *flags, "tsv"],
                                input=cv2.imencode(".png", binary)[1].tobytes(),
                                capture_output=True, timeout=8, check=True,
                                env={**os.environ, "OMP_THREAD_LIMIT": "1"},
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return []
    return list(csv.DictReader(StringIO(result.stdout.decode("utf-8", "replace")), delimiter="\t"))


def _gold_full_stack(crop, maximum):
    """Read the game's gold 1 + slashed zeros badge on a full decimal stack."""
    digits = str(maximum)
    if len(digits) < 3 or digits != "1" + "0" * (len(digits)-1):
        return False
    h, w = crop.shape[:2]
    scale = min(h, w)
    r, g, b = crop[-round(scale * .23):].astype(np.int16).transpose(2, 0, 1)
    gold = ((np.minimum(r, g)-b > 60) & (g > 75) & (np.abs(r-g) < 75)).astype(np.uint8)
    _, _, stats, _ = cv2.connectedComponentsWithStats(gold)
    boxes = sorted((x,y,cw,ch) for x,y,cw,ch,_ in stats[1:]
                   if scale*.08 <= ch <= scale*.19 and gold.shape[0]-y-ch < scale*.11)
    if len(boxes) != len(digits) or w-boxes[-1][0]-boxes[-1][2] > scale*.09:
        return False
    x0, y0, w0, h0 = boxes[0]
    one = gold[y0:y0+h0, x0:x0+w0]
    if w0 >= .59*h0 or one.sum(axis=0).max() < .82*h0:
        return False
    right = x0+w0
    for x, y, cw, ch in boxes[1:]:
        if abs(ch-h0) > 1 or abs(y-y0) > 1 or not 0 < x-right <= .5*ch or not .48*ch <= cw <= .95*ch:
            return False
        glyph = gold[y:y+ch, x:x+cw]
        # A slashed zero encloses two diagonally displaced holes. An eight
        # has vertically aligned holes; a dark zero or damaged badge is unread.
        contours, hierarchy = cv2.findContours(glyph, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        holes = [cv2.moments(c) for i,c in enumerate(contours) if hierarchy[0,i,3] >= 0 and cv2.contourArea(c) >= 2]
        if len(holes) != 2:
            return False
        upper, lower = sorted(((m['m01']/m['m00'], m['m10']/m['m00']) for m in holes))
        if lower[1]-upper[1] < .13*cw or not .12*ch <= lower[0]-upper[0] <= .53*ch:
            return False
        right = x+cw
    return True


def _grid_lines(origin,pitch,length):
    count = max(0,int(np.floor((length + 3 - origin)/pitch)))
    return [int(round(origin+i*pitch)) for i in range(count+1)]


def _cell_labels(image, pitch, xs, ys, executable):
    if not executable:
        return {}
    h, w = image.shape[:2]
    cells = []
    for row,y in enumerate(ys[:-1]):
        for col,x in enumerate(xs[:-1]):
            strip = image[max(0,y):max(0,y)+round(pitch*.22), max(0,x):min(w,xs[col+1])]
            gray = cv2.cvtColor(strip, cv2.COLOR_RGB2GRAY)
            # Ignore mostly blank ribbons without light lettering.
            if np.count_nonzero(gray > 155) < pitch * .3:
                continue
            big = cv2.resize(gray, (192,42), interpolation=cv2.INTER_CUBIC)
            _, text = cv2.threshold(big, 120, 255, cv2.THRESH_BINARY_INV)
            cells.append(((col,row),text))
    labels = {}
    for first in range(0,len(cells),64):
        batch = cells[first:first+64]
        tile_w, tile_h, columns = 226, 64, 4
        sheet = np.full((tile_h*((len(batch)+3)//4), tile_w*columns), 255, dtype=np.uint8)
        for i, (_, crop) in enumerate(batch):
            x, y = (i%columns)*tile_w+12, (i//columns)*tile_h+8
            sheet[y:y+42,x:x+192] = crop
        words = defaultdict(list)
        for word in _tsv(sheet, executable, "6"):
            if word["level"] != "5" or float(word["conf"]) < 48:
                continue
            x, y = int(word["left"]), int(word["top"])
            i = (y//tile_h)*columns + x//tile_w
            if i<len(batch) and (x + int(word["width"]) - 1)//tile_w == x//tile_w:
                words[i].append((x,word["text"]))
        for i, line in words.items():
            text = "".join(_words(word).replace(" ", "") for _,word in sorted(line))
            if len(text)>=3:
                labels[batch[i][0]] = text
    return labels


def _words(text):
    return " ".join(re.findall(r"[a-z0-9]+", text.casefold()))


@lru_cache(maxsize=8)
def _game_font(size):
    for path in (BUNDLED.parent / "bender-bold.woff2",BUNDLED.parent.parent / "public/fonts/bender-bold.woff2"):
        try:
            return ImageFont.truetype(str(path),size)
        except OSError:
            continue
    return None


@lru_cache(maxsize=2048)
def _render_name(name,size):
    font = _game_font(size)
    if font is None or not 1 <= len(name) <= 48:
        return None
    left,top,right,bottom = font.getbbox(name)
    if right <= left or bottom <= top:
        return None
    image = Image.new("L",(right-left+4,bottom-top+4))
    ImageDraw.Draw(image).text((2-left,2-top),name,font=font,fill=255)
    return np.asarray(image).astype(np.float32)


def _printed_name_scores(crop,pitch,names):
    # Check plausible visual candidates against the printed game font. Scoring only the
    # right edge of the same item prevents another slot's title from supplying evidence.
    if not _game_font(15):
        return {}
    strip = crop[:max(5,round(.255*pitch)),-round(2*pitch):]
    gray = cv2.cvtColor(strip,cv2.COLOR_RGB2GRAY)
    gray = cv2.resize(gray,None,fx=84/pitch,fy=84/pitch,interpolation=cv2.INTER_LINEAR).astype(np.float32)
    kernel = np.ones((3,3),np.uint8)
    signal = np.maximum(0,gray - cv2.morphologyEx(gray,cv2.MORPH_OPEN,kernel))
    scores = {}
    for name in names:
        score = 0
        for size in (14,15,16):
            glyph = _render_name(name,size)
            if glyph is None or glyph.shape[0] > signal.shape[0]:
                continue
            displays = [glyph]
            if glyph.shape[1] >= signal.shape[1]*.83 and len(name) >= 7:
                # The game clips a long short name when the item is turned into a narrow slot.
                # Multiple candidates sharing the same visible prefix must still compete.
                for end in range(len(name)-1,max(4,len(name)-8),-1):
                    prefix = _render_name(name[:end],size)
                    if prefix.shape[1] < signal.shape[1]*.72:
                        break
                    displays.append(prefix)
            for printed in displays:
                if printed.shape[1] <= signal.shape[1]:
                    right = signal[:,-(printed.shape[1]+7):]
                    score = max(score,float(cv2.matchTemplate(right,printed,cv2.TM_CCOEFF_NORMED).max()))
        scores[name] = score
    return scores


class RecognitionEngine:
    """A local matcher. Coordinates are relative to the original supplied image."""
    def __init__(self, catalog, asset_dir=None):
        rows = catalog.values() if isinstance(catalog, dict) else catalog
        self.catalog = {row["id"]: row for row in rows}
        self.tesseract = _tesseract()
        self.stacks = {}
        self.needs_label = set()
        self.glyphs = {}
        self.last_scan = {}
        self.short_names = {}
        self.templates = {}
        self.caption_checks = {}
        self.aliases = defaultdict(list)
        for item_id, row in self.catalog.items():
            for value in {row.get("name"), row.get("shortName")} - {None, ""}:
                alias = _words(value)
                if len(alias) >= 5:
                    self.aliases[alias].append(item_id)
        files = {}
        folders = asset_dir if isinstance(asset_dir, (list, tuple)) else [asset_dir] if asset_dir else []
        for folder in dict.fromkeys([BUNDLED, *(Path(folder) for folder in folders)]):
            try:
                entries = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))["items"]
            except (OSError, ValueError, KeyError):
                continue
            for entry in entries:
                item_id = entry.get("id")
                if item_id in self.catalog and re.fullmatch(r"[a-f0-9]{24}", item_id):
                    if entry.get("file") == item_id + "-grid-image.webp":
                        files[item_id] = (folder / entry["file"], entry)
        groups = defaultdict(list)
        indexed_policies = {}
        self.shared_drive_icons = set()

        def add(item_id, width, height, maximum, needs_label, image_hash, vectors, colors, glyph):
            self.stacks[item_id] = self.catalog[item_id].get("stackMaxSize",maximum)
            self.short_names[item_id] = _words(self.catalog[item_id].get("shortName","")).replace(" ","")
            if requires_label(needs_label, indexed_policies.get(item_id), type_label_policy(self.catalog[item_id].get("types"))):
                self.needs_label.add(item_id)
            if (item_id in FLASH_DRIVES and image_hash == FLASH_DRIVE_ICON
                    and (width,height) == (1,1) and self.short_names[item_id] == "flashdrive"):
                self.shared_drive_icons.add(item_id)
            if glyph is not None:
                self.glyphs[item_id] = glyph
            groups[(width,height)].append((item_id,vectors[0],colors[0]))
            quarter = vectors[1].reshape(FEATURE_SIDE,FEATURE_SIDE,3)
            groups[(height,width)].extend([(item_id,vectors[1],colors[1]),(item_id,quarter[::-1,::-1].ravel(),colors[1])])

        try:
            # Load compact numeric signatures once. The pack still controls which IDs exist in this mode.
            with np.load(SIGNATURES,allow_pickle=False) as index:
                if int(index["version"]) != 1:
                    raise ValueError("Unknown signature format")
                ids = index["ids"].astype(str)
                vectors, colors = index["vectors"].astype(np.float32), index["colors"].astype(np.float32)/255
                glyphs, aspects = index["glyphs"].astype(np.float32),index["aspects"]
                sizes, capacity, risky, hashes = index["sizes"],index["capacity"],index["risky"],index["hashes"]
                vectors /= np.maximum(1,np.linalg.norm(vectors,axis=2,keepdims=True))
                glyphs /= np.maximum(1,np.linalg.norm(glyphs,axis=1,keepdims=True))
                for i,item_id in enumerate(ids):
                    if item_id not in self.catalog:
                        continue
                    # Preserve identity policy even if a newer downloaded picture replaces these vectors.
                    indexed_policies[item_id] = bool(risky[i])
                    downloaded = files.get(item_id)
                    if downloaded and downloaded[0].parent != BUNDLED and downloaded[1].get("sha256") != hashes[i].decode():
                        continue  # Refreshed artwork replaces the signature built for older pixels.
                    files.pop(item_id,None)
                    manifest_policy = downloaded[1].get("labelRequired") if downloaded else None
                    add(item_id,*map(int,sizes[i]),int(capacity[i]) or None,manifest_policy,hashes[i].decode(),vectors[i],colors[i],
                        (glyphs[i],float(aspects[i])) if aspects[i] else None)
        except (OSError,ValueError,KeyError):
            pass  # The starter and any downloaded artwork work without the bundled index.
        for item_id, (path, entry) in files.items():
            try:
                width, height = int(entry["width"]), int(entry["height"])
                if not (1 <= width <= 16 and 1 <= height <= 16):
                    continue
                with Image.open(path) as template:
                    record = template_record(np.asarray(template.convert("RGB")),width,height)
                if record:
                    add(item_id,width,height,entry.get("stackMaxSize"),entry.get("labelRequired"),entry.get("sha256"),*record)
            except (OSError, ValueError, KeyError):
                continue
        for shape, examples in groups.items():
            ids = [row[0] for row in examples]
            unmasked = np.stack([row[1] for row in examples])
            self.templates[shape] = (ids,_artwork(unmasked),np.stack([row[2] for row in examples]))
            lookup = defaultdict(list)
            for i,item_id in enumerate(ids):
                lookup[self.short_names[item_id]].append(i)
            # Original unmasked artwork is sometimes clearer on old game captures. It can
            # corroborate an exact recognized name without competing across the whole catalogue.
            packed = np.rint(127*unmasked/np.maximum(1e-8,np.abs(unmasked).max(axis=1,keepdims=True))).astype(np.int8)
            self.caption_checks[shape] = lookup,packed
        self.template_count = len({item_id for ids, _, _ in self.templates.values() for item_id in ids})

    def _distinct_drive_caption(self, glyph, others):
        # Full-resolution source art can have the same silhouette as a quest USB.
        # Require the shared drive's actual letters and reject any unreadable competing label.
        reference = self.glyphs.get(SECURE_FLASH_DRIVE)
        if glyph is None or reference is None or abs(np.log(glyph[1]/reference[1])) > .12:
            return False
        score = float(glyph[0] @ reference[0])
        if score < .96:
            return False
        for item_id in others:
            other = self.glyphs.get(item_id)
            if other is None or self.short_names[item_id] == "flashdrive":
                return False
            if abs(np.log(glyph[1]/other[1])) <= .17 and float(glyph[0] @ other[0]) >= score-.10:
                return False
        return True

    def _worn_slot(self, crop, pitch, full, originals, ids, label, visual):
        # A red use counter and a hotkey badge can dominate a dark single-cell
        # icon. Compare the unobstructed center and independently verify its name.
        bottom = crop[round(.76 * crop.shape[0]):].astype(np.int16)
        red = (bottom[:,:,0] > 120) & (bottom[:,:,0] - bottom[:,:,1] > 70) & (bottom[:,:,0] - bottom[:,:,2] > 70)
        if np.count_nonzero(red) < .35 * pitch:
            return None
        mask = np.zeros((FEATURE_SIDE, FEATURE_SIDE), dtype=bool)
        mask[2:13, 1:15] = True
        mask[:6, :6] = False

        def centers(vectors):
            part = vectors.reshape(-1, FEATURE_SIDE, FEATURE_SIDE, 3)[:,mask].astype(np.float32)
            part -= part.mean(axis=1, keepdims=True)
            part = part.reshape(len(part), -1)
            return part / np.maximum(1e-8, np.linalg.norm(part, axis=1, keepdims=True))

        sample = centers(full)[0]
        # Packed references already exist for caption checks. Bound temporary
        # memory instead of retaining another copy of the full template index.
        scores = np.concatenate([centers(originals[i:i+128]) @ sample for i in range(0,len(ids),128)])
        best = int(scores.argmax())
        item_id, score = ids[best], float(scores[best])
        distinct = not any(ids[i] != item_id for i in np.flatnonzero(scores >= score - .09))
        if score >= .60 and distinct and item_id not in self.needs_label:
            if label and self.short_names[item_id] == label:
                return item_id, .65 + .35 * score
            ref, glyph = self.glyphs.get(item_id), _label_signature(crop,pitch)
            if ref is not None and glyph is not None and abs(np.log(glyph[1]/ref[1])) <= .10 and float(glyph[0] @ ref[0]) >= .77:
                name = self.catalog[item_id].get('shortName', '')
                if _printed_name_scores(crop,pitch,[name]).get(name, 0) >= .64:
                    return item_id, .65 + .35 * score

        # Updated artwork can differ from the reference, especially on partially
        # used consumables. Read the actual printed caption against competing
        # plausible items; never break a shared-caption variant tie here.
        plausible = np.flatnonzero(visual >= .42)
        if not 2 <= len(plausible) <= 192:
            return None
        names = {self.catalog[ids[i]].get("shortName", "") for i in plausible}
        printed = _printed_name_scores(crop, pitch, names)
        ordered = sorted(printed, key=printed.get, reverse=True)
        if len(ordered) < 2:
            return None
        first, second = ordered[:2]
        if len(first) < 4 or printed[first] < .74 or printed[first]-printed[second] < .13:
            return None
        matching = [i for i in plausible if self.catalog[ids[i]].get("shortName") == first]
        key = ids[matching[0]]
        if key in self.needs_label or any(entry.get("shortName") == first and item_id != key for item_id,entry in self.catalog.items()):
            return None
        return key, .52 + .28*printed[first] + .20*max(float(visual[i]) for i in matching)

    def _quantity(self, crop, item_id):
        maximum = self.stacks.get(item_id)
        if maximum == 1:
            return 1
        if not isinstance(maximum, int) or maximum < 2:
            return None
        if _gold_full_stack(crop, maximum):
            return maximum
        h = crop.shape[0]
        for words in _ocr(crop[round(h * .76):, :], self.tesseract, digits=True):
            if len(words) == 1:
                raw, confidence = words[0]
                if confidence >= 85 and re.fullmatch(r"[1-9][0-9]{0,6}", raw) and int(raw) <= maximum:
                    return int(raw)
        return None

    def scan(self, image, *, cell_size=64, region=None):
        return self._scan(image, cell_size, region, None)

    def _scan(self, image, cell_size, region, point, fixed_pitch=None, separate_pane=False):
        self.last_scan = {"pitch":None,"gridDetected":False,"method":"grid","templateCount":self.template_count}
        pixels, (left, top) = _image_region(image, region)
        if pixels is None or min(pixels.shape[:2]) < 20 or not 20 <= cell_size <= 220:
            return []
        compartments = grid_regions(pixels,cell_size) if fixed_pitch is None and not separate_pane else []
        if compartments:
            found = []
            variants = []
            for x1,y1,x2,y2,local_pitch in compartments:
                box = (left+x1,top+y1,left+x2,top+y2)
                if point is None or box[0] <= point[0] < box[2] and box[1] <= point[1] < box[3]:
                    found.extend(self._scan(image,local_pitch,box,point,fixed_pitch=local_pitch))
                    variants.extend(self.last_scan.get("variants", []))
            if point and not any(left+x1 <= point[0] < left+x2 and top+y1 <= point[1] < top+y2 for x1,y1,x2,y2,_ in compartments):
                pane = _pane_at_cursor(point, (left,top), pixels.shape, compartments)
                if pane:
                    return self._scan(image, cell_size, pane, point, separate_pane=True)
                self.last_scan['betweenFrames'] = any(left+x1-p*.14 <= point[0] < left+x2+p*.14 and top+y1-p*.14 <= point[1] < top+y2+p*.14
                                                     for x1,y1,x2,y2,p in compartments)
            self.last_scan.update(pitch=compartments[0][4],gridDetected=True,compartments=len(compartments),variants=variants)
            return found
        pitch, (x0,y0), detected = (fixed_pitch,(0,0),True) if fixed_pitch is not None else _grid(pixels,cell_size)
        self.last_scan.update(pitch=pitch,gridDetected=detected)
        if separate_pane and not detected:
            return []
        height, width = pixels.shape[:2]
        xs, ys = _grid_lines(x0,pitch,width), _grid_lines(y0,pitch,height)
        labels = _cell_labels(pixels,pitch,xs,ys,self.tesseract)
        proposals = []
        variants = []
        for (columns, rows), (ids, templates, colors) in self.templates.items():
            boxes, features, tints, captions = [], [], [], []
            for r,y in enumerate(ys[:-rows]):
                for c,x in enumerate(xs[:-columns]):
                    box = (max(0,x), max(0,y), min(width,xs[c+columns]), min(height,ys[r+rows]))
                    x1, y1, x2, y2 = box
                    if point and not (x1 + left <= point[0] < x2 + left and y1 + top <= point[1] < y2 + top):
                        continue
                    feature = _feature(pixels[y1:y2,x1:x2])
                    if feature is not None:
                        boxes.append(box)
                        features.append(feature[0])
                        tints.append(feature[1])
                        captions.append(labels.get((c+columns-1,r)))
            if not features:
                continue
            scores = cv2.gemm(_artwork(np.stack(features)), templates, 1, None, 0, flags=cv2.GEMM_2_T)
            lookup, originals = self.caption_checks[(columns,rows)]
            for box, row, tint, label, full in zip(boxes,scores,tints,captions,features):
                row -= 2.8 * np.abs(colors-tint).max(axis=1)
                visual = row.copy()
                caption_scores = {}
                for i in lookup.get(label,()):
                    ref = originals[i].astype(np.float32)
                    unmasked = float((ref @ full) / max(1.,np.linalg.norm(ref))) - 2.8*np.abs(colors[i]-tint).max()
                    similarity = max(row[i],unmasked)
                    if similarity >= .42:
                        caption_scores[i] = similarity
                caption_proven = bool(caption_scores)
                if caption_proven:
                    strongest = max(caption_scores.values())
                    # Text shared by differently colored variants must preserve their
                    # artwork margin, while corroborated distinct lettering can reject a lookalike.
                    if strongest >= .5:
                        row -= .10
                    for i,similarity in caption_scores.items():
                        row[i] = similarity + .68*(1-strongest)
                # Match the upright printed short name even when local OCR is unavailable.
                # Consider only visually plausible artwork, and keep the original near-tie rejection.
                if fixed_pitch and (columns, rows) == (1, 1) and row.max() < MIN_SCORE:
                    crop = pixels[box[1]:box[3],box[0]:box[2]]
                    worn = self._worn_slot(crop, pitch, full, originals, ids, label, visual)
                    if worn:
                        item_id, score = worn
                        proposals.append((score, item_id, box))
                        continue
                if row.max() < .48:
                    continue
                verified = set()
                crop = pixels[box[1]:box[3],box[0]:box[2]]
                glyph = _label_signature(crop,pitch)
                if glyph is not None:
                    for i in np.flatnonzero(row >= .48):
                        candidate = ids[i]
                        ref = self.glyphs.get(candidate)
                        if ref is None or abs(np.log(glyph[1]/ref[1])) > .17:
                            continue
                        text_score = float(glyph[0] @ ref[0])
                        risky = candidate in self.needs_label
                        if text_score >= (.94 if risky else .85) and (not risky or row[i] >= .65):
                            verified.add(candidate)
                            row[i] = max(row[i], .6 + .4*row[i])
                best = int(row.argmax())
                if row[best] >= .65 and not caption_proven:
                    # On the same footprint, phones, folders, ammunition and quest props can
                    # share nearly identical silhouettes. Use independently readable lettering
                    # before deciding between close alternatives.
                    likely = np.flatnonzero(visual >= max(.52,visual.max()-.26))
                    if len(likely) > 24:
                        likely = likely[np.argpartition(visual[likely],-24)[-24:]]
                    names = {self.catalog[ids[i]].get("shortName","") for i in likely}
                    if len(names) == 1 and fixed_pitch and ids[best] in self.needs_label and visual[best] >= .80:
                        # One distinctive silhouette still needs a readable name.
                        # Include the next closest shapes for a real caption margin.
                        runner_indices = np.argsort(visual)[-12:]
                        names.update(self.catalog[ids[i]].get("shortName", "") for i in runner_indices)
                    if len(names) >= 2:
                        printed = _printed_name_scores(crop,pitch,names)
                        ordered = sorted(printed,key=printed.get,reverse=True)
                        if len(ordered) >= 2:
                            first,second = ordered[:2]
                            # We use stricter text evidence when the artwork itself is weak.
                            strong_art = visual.max() >= .72
                            minimum, margin = (.59,.065) if strong_art else (.73,.12)
                            if len(_words(first)) >= 3 and printed[first] >= minimum and printed[first]-printed[second] >= margin:
                                for i in likely:
                                    if self.catalog[ids[i]].get("shortName","") == first:
                                        row[i] = max(row[i],.69+.31*visual[i])
                                        verified.add(ids[i])
                                    else:
                                        row[i] = min(row[i],visual[i]-.10)
                            elif len(likely) and not label and ids[best] not in verified:
                                runner = max((visual[i] for i in likely if ids[i] != ids[best]),default=0)
                                # Weak lettering and competing shapes do not establish which
                                # similarly shaped variant this is.
                                if runner >= .68 and visual[best]-runner < .12:
                                    continue
                best = int(row.argmax())
                item_id, score = ids[best], float(row[best])
                if caption_proven and self.short_names[item_id] != label:
                    continue
                if item_id in self.needs_label and item_id not in verified and (not label or label != self.short_names[item_id]):
                    continue
                if score < MIN_SCORE:
                    continue
                # Different orientations of the same item are not competing identifications.
                runners = np.flatnonzero(row >= score - MIN_MARGIN)
                competing_ids = {ids[i] for i in runners}
                if item_id in self.shared_drive_icons:
                    # The verified common icon is displayed as Secure Flash drive. A similar
                    # drive with different lettering or a changed local image does not inherit that alias.
                    others = competing_ids - self.shared_drive_icons
                    if (SECURE_FLASH_DRIVE not in self.shared_drive_icons
                            or (not verified.intersection(self.shared_drive_icons) and label != "flashdrive")
                            or (others and not self._distinct_drive_caption(glyph, others))):
                        continue
                    item_id = SECURE_FLASH_DRIVE
                elif len(competing_ids) > 1:
                    short = self.short_names[item_id]
                    if (fixed_pitch and (label == short or competing_ids <= verified)
                            and short and all(self.short_names[i] == short for i in competing_ids)):
                        # Identical captions occur on distinct inventory IDs. Include
                        # same-size names lacking template art so the user can choose.
                        options = set(competing_ids)
                        for key, entry in self.catalog.items():
                            if (key not in self.short_names and _words(entry.get("shortName") or "").replace(" ", "") == short
                                    and (entry.get("width"),entry.get("height")) in ((columns,rows),(rows,columns))):
                                options.add(key)
                        x1,y1,x2,y2 = box
                        variants.append({"name":self.catalog[item_id]["shortName"],
                                         "options":sorted(options,key=lambda key:self.catalog[key]["name"]),
                                         "bbox":[left+x1,top+y1,left+x2,top+y2], "score":score,
                                         "quantity":1 if all(self.catalog[i].get('stackMaxSize',self.stacks.get(i)) == 1 for i in options) else None})
                    continue
                proposals.append((score, item_id, box))
        accepted = []
        for score, item_id, (x1,y1,x2,y2) in sorted(proposals, reverse=True):
            box = [x1 + left, y1 + top, x2 + left, y2 + top]
            if any(_intersects(box, other["bbox"]) for other in accepted):
                continue
            crop = pixels[y1:y2,x1:x2]
            quantity = self._quantity(crop,item_id)
            maximum = self.stacks.get(item_id)
            dimensions = (x2-x1,y2-y1)
            complete = all(abs(span - round(span/pitch)*pitch) <= 1.5 for span in dimensions)
            origin = found_in_raid(crop,pitch,grid_observed=detected,complete=complete,
                                   stackable=isinstance(maximum,int) and maximum>1,count_read=quantity is not None)
            accepted.append({"itemId": item_id, "name": self.catalog[item_id]["name"], "bbox": box,
                             "score": round(score, 3), "quantity": quantity, "foundInRaid": origin, "method": "grid"})
        pending = []
        for variant in sorted(variants, key=lambda row: -row["score"]):
            if not any(_intersects(variant["bbox"], row["bbox"]) for row in accepted + pending):
                pending.append(variant)
        self.last_scan["variants"] = pending
        return sorted(accepted, key=lambda row: (row["bbox"][1], row["bbox"][0]))

    def _titles(self, lines, box, method, threshold=.88):
        matches = {}
        titles = set()
        for words in lines:
            text = _words(" ".join(words))
            text = re.sub(r"^(q|o|0) ", "", text)
            text = re.sub(r" (x|xx)$", "", text)
            if len(text) < 5:
                continue
            titles.add(text)
            for alias, item_ids in self.aliases.items():
                if abs(len(text)-len(alias)) > max(3,len(text)*.20):
                    continue
                score = SequenceMatcher(None,alias,text,autojunk=False).ratio()
                if score >= threshold:
                    for item_id in item_ids:
                        matches[item_id] = max(score,matches.get(item_id,0))
        if not matches:
            return []
        best = max(matches.values())
        best_ids = {item_id for item_id,score in matches.items() if score >= best-.055}
        if best_ids.intersection(FLASH_DRIVES) and not any(
                _words(self.catalog[i]["name"]) in titles for i in best_ids.intersection(FLASH_DRIVES)):
            return []  # A shared abbreviated title alone doesn't establish that the common icon is visible.
        self.last_scan.update(method=method,pitch=None,gridDetected=False)
        return [{"itemId": item_id,"name":self.catalog[item_id]["name"],"bbox":box,"score":round(score,3),
                 "quantity":None,"foundInRaid":None,"method":method}
                for item_id,score in sorted(matches.items(),key=lambda row:-row[1])[:5] if score >= best-.055]

    def _hover_title(self, pixels, point, offset, pitch):
        # Read the line underneath the pointer or the title starting immediately beside it.
        # Do not turn a readable label in a neighboring cell/window into the cursor's item.
        x,y = point[0]-offset[0],point[1]-offset[1]
        height,width = pixels.shape[:2]
        if not (0 <= x < width and 0 <= y < height) or not self.tesseract:
            return []
        top, bottom = max(0,y-round(pitch*.32)),min(height,y+round(pitch*.44)+1)
        band = pixels[top:bottom]
        gray = cv2.resize(cv2.cvtColor(band,cv2.COLOR_RGB2GRAY),None,fx=3,fy=3,interpolation=cv2.INTER_CUBIC)
        _,binary = cv2.threshold(gray,124,255,cv2.THRESH_BINARY_INV)
        lines = defaultdict(list)
        for word in _tsv(binary,self.tesseract,"11"):
            if word["level"] == "5" and word["text"].strip() and float(word["conf"]) >= 30:
                lines[(word["block_num"],word["par_num"],word["line_num"])].append(word)
        candidates = []
        for words in lines.values():
            words.sort(key=lambda word:int(word["left"]))
            left = int(words[0]["left"])/3
            right = max(int(w["left"])+int(w["width"]) for w in words)/3
            first = min(int(w["top"]) for w in words)/3+top
            last = max(int(w["top"])+int(w["height"]) for w in words)/3+top
            leading = .3*pitch
            on_line = left-leading <= x <= right+2 and first-3 <= y <= last+3
            beside = 0 <= left-x <= leading and 0 <= first-y <= leading
            if on_line or beside:
                box = [int(left)+offset[0],int(first)+offset[1],int(right+1)+offset[0],int(last+1)+offset[1]]
                gap = max(left-x,0,x-right) + max(first-y,0,y-last)
                candidates.append((not on_line,gap,box,[w["text"] for w in words]))
        for _,_,box,words in sorted(candidates,key=lambda candidate:candidate[:2]):
            hits = self._titles([words],box,"hover-title",.95)
            if hits:
                return hits
        return []

    def inspect(self, image, point=None, *, cell_size=64, region=None):
        self.last_scan = {"pitch":None,"gridDetected":False,"method":"grid","templateCount":self.template_count}
        pixels, (left,top) = _image_region(image,region)
        if pixels is None or min(pixels.shape[:2]) < 8:
            return []
        if point is not None:
            rows = self._scan(image,cell_size,region,point)
            if rows or self.last_scan.get("variants") or self.last_scan.get("betweenFrames"):
                return rows
            return self._hover_title(pixels,point,(left,top),self.last_scan["pitch"] or cell_size)
        h, w = pixels.shape[:2]
        band = pixels[:min(h,max(24,round(cell_size*.8)))]
        lines = [[word for word,_ in row] for row in _ocr(band,self.tesseract)[:2]]
        titles = self._titles(lines,[left,top,left+w,top+len(band)],"title")
        if titles:
            return titles
        rows = self.scan(image,cell_size=cell_size,region=region)
        return rows if len(rows) == 1 else []
