"""Recognize visible EFT inventory cells and inspected-item titles using only selected pixels."""
from collections import defaultdict
import csv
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
from PIL import Image

BUNDLED = Path(__file__).with_name("item-templates")
FEATURE_SIDE = 16
MIN_SCORE = 0.79
MIN_MARGIN = 0.055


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


def _grid(image, approximate):
    # Game inventory borders are repeated long straight lines. Estimate their common pitch
    # and phase on both axes inside the selection, independent of desktop coordinates.
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY).astype(np.int16)
    profiles = []
    for pixels in (gray, gray.T):
        steps = np.abs(np.diff(pixels, axis=1))
        profiles.append(np.pad(np.minimum(steps, 32).mean(axis=0), (1, 0)))
    best = None
    for pitch in range(max(20, round(approximate * .94)), min(220, round(approximate * 1.06)) + 1):
        strength, origin = 0, []
        for profile in profiles:
            # Exclude tiny trailing partial cells from dominating the estimate.
            if len(profile) < pitch * 1.75:
                origin.append(0)
                continue
            sums = np.bincount(np.arange(len(profile)) % pitch, weights=profile, minlength=pitch)
            count = np.bincount(np.arange(len(profile)) % pitch, minlength=pitch)
            phase = sums / count
            index = int(phase.argmax())
            origin.append(index if index < pitch - 3 else index - pitch)
            strength += phase[index] - np.median(phase)
        rank = strength - .08 * abs(pitch - approximate)
        if best is None or rank > best[0]:
            best = (rank, pitch, origin)
    return best[1], best[2]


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


def _cell_labels(image, pitch, x0, y0, executable):
    if not executable:
        return {}
    h, w = image.shape[:2]
    cells = []
    for y in range(y0, h-pitch+4, pitch):
        for x in range(x0, w-pitch+4, pitch):
            strip = image[max(0,y):max(0,y)+round(pitch*.22), max(0,x):max(0,x)+pitch]
            gray = cv2.cvtColor(strip, cv2.COLOR_RGB2GRAY)
            # Ignore mostly blank ribbons without light lettering.
            if np.count_nonzero(gray > 155) < pitch * .3:
                continue
            big = cv2.resize(gray, (192,42), interpolation=cv2.INTER_CUBIC)
            _, text = cv2.threshold(big, 120, 255, cv2.THRESH_BINARY_INV)
            cells.append(((x,y),text))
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


class RecognitionEngine:
    """A local matcher. Coordinates are relative to the original supplied image."""
    def __init__(self, catalog, asset_dir=None):
        rows = catalog.values() if isinstance(catalog, dict) else catalog
        self.catalog = {row["id"]: row for row in rows}
        self.tesseract = _tesseract()
        self.stacks = {}
        self.needs_label = set()
        self.short_names = {}
        self.templates = {}
        self.aliases = defaultdict(list)
        for item_id, row in self.catalog.items():
            for value in {row.get("name"), row.get("shortName")} - {None, ""}:
                alias = _words(value)
                if len(alias) >= 5:
                    self.aliases[alias].append(item_id)
        files = {}
        for folder in dict.fromkeys([BUNDLED, Path(asset_dir) if asset_dir else BUNDLED]):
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
        for item_id, (path, entry) in files.items():
            try:
                with Image.open(path) as template:
                    template = np.asarray(template.convert("RGB"))
                width, height = int(entry["width"]), int(entry["height"])
            except (OSError, ValueError, KeyError):
                continue
            if not (1 <= width <= 16 and 1 <= height <= 16):
                continue
            # New character packs carry mode-specific capacity. A reported unknown
            # stays unknown. Older packs can use the native template catalogue value.
            self.stacks[item_id] = self.catalog[item_id].get("stackMaxSize", entry.get("stackMaxSize"))
            self.short_names[item_id] = _words(self.catalog[item_id].get("shortName", "")).replace(" ", "")
            if entry.get("labelRequired") or set(self.catalog[item_id].get("types", [])) & {"ammo", "ammoBox", "keys", "gun", "preset"}:
                self.needs_label.add(item_id)
            # Tarkov rotates the model but keeps its text and badges upright.
            for rotation in (0, 1, 3):
                feature = _feature(np.rot90(template, rotation))
                if feature is not None:
                    shape = (height, width) if rotation else (width, height)
                    groups[shape].append((item_id, *feature))
        for shape, examples in groups.items():
            self.templates[shape] = ([row[0] for row in examples], np.stack([row[1] for row in examples]),
                                     np.stack([row[2] for row in examples]))
        self.template_count = len({item_id for ids, _, _ in self.templates.values() for item_id in ids})

    def _quantity(self, crop, item_id):
        maximum = self.stacks.get(item_id)
        if maximum == 1:
            return 1
        if not isinstance(maximum, int) or maximum < 2:
            return None
        h = crop.shape[0]
        for words in _ocr(crop[round(h * .76):, :], self.tesseract, digits=True):
            if len(words) == 1:
                raw, confidence = words[0]
                if confidence >= 85 and re.fullmatch(r"[1-9][0-9]{0,6}", raw) and int(raw) <= maximum:
                    return int(raw)
        return None

    def scan(self, image, *, cell_size=64, region=None):
        return self._scan(image, cell_size, region, None)

    def _scan(self, image, cell_size, region, point):
        pixels, (left, top) = _image_region(image, region)
        if pixels is None or min(pixels.shape[:2]) < 20 or not 20 <= cell_size <= 220:
            return []
        pitch, (x0, y0) = _grid(pixels, cell_size)
        height, width = pixels.shape[:2]
        labels = _cell_labels(pixels, pitch, x0, y0, self.tesseract)
        proposals = []
        for (columns, rows), (ids, templates, colors) in self.templates.items():
            boxes, features, tints = [], [], []
            for y in range(y0, height - pitch * rows + 4, pitch):
                for x in range(x0, width - pitch * columns + 4, pitch):
                    box = (max(0,x), max(0,y), min(width,x + pitch * columns), min(height,y + pitch * rows))
                    x1, y1, x2, y2 = box
                    if point and not (x1 + left <= point[0] < x2 + left and y1 + top <= point[1] < y2 + top):
                        continue
                    feature = _feature(pixels[y1:y2,x1:x2])
                    if feature is not None:
                        boxes.append(box)
                        features.append(feature[0])
                        tints.append(feature[1])
            if not features:
                continue
            scores = cv2.gemm(np.stack(features), templates, 1, None, 0, flags=cv2.GEMM_2_T)
            for box, row, tint in zip(boxes, scores, tints):
                row -= 2.8 * np.abs(colors-tint).max(axis=1)
                label = labels.get((x0 + round((box[2] - pitch - x0)/pitch)*pitch,
                                    y0 + round((box[1]-y0)/pitch)*pitch))
                if label:
                    # An exact visible top-right label can corroborate an altered icon.
                    # Never identify an inventory cell from OCR alone.
                    for i in np.flatnonzero(row >= .42):
                        short = self.short_names[ids[i]]
                        if label == short:
                            row[i] = .68 + .32 * row[i]
                best = int(row.argmax())
                item_id, score = ids[best], float(row[best])
                if item_id in self.needs_label and (not label or label != self.short_names[item_id]):
                    continue
                if score < MIN_SCORE:
                    continue
                # Different orientations of the same item are not competing identifications.
                runners = np.flatnonzero(row >= score - MIN_MARGIN)
                if any(ids[i] != item_id for i in runners):
                    continue
                proposals.append((score, item_id, box))
        accepted = []
        for score, item_id, (x1,y1,x2,y2) in sorted(proposals, reverse=True):
            box = [x1 + left, y1 + top, x2 + left, y2 + top]
            if any(box[0] < other[2] and box[2] > other[0] and box[1] < other[3] and box[3] > other[1]
                   for other in (row["bbox"] for row in accepted)):
                continue
            accepted.append({"itemId": item_id, "name": self.catalog[item_id]["name"], "bbox": box,
                             "score": round(score, 3), "quantity": self._quantity(pixels[y1:y2,x1:x2], item_id),
                             "foundInRaid": None, "method": "grid"})
        return sorted(accepted, key=lambda row: (row["bbox"][1], row["bbox"][0]))

    def inspect(self, image, point=None, *, cell_size=64, region=None):
        if point is not None:
            # A title in a neighboring window does not identify the cell under the pointer.
            return self._scan(image, cell_size, region, point)
        pixels, (left,top) = _image_region(image,region)
        if pixels is None or min(pixels.shape[:2]) < 8:
            return []
        h, w = pixels.shape[:2]
        # An inspected window's title sits at its top edge. A selected tooltip or title
        # can be passed directly, with no full-screen OCR or scanning of surrounding UI.
        band = pixels[:min(h, max(24, round(cell_size * .8))), :]
        matches = {}
        for line in _ocr(band, self.tesseract)[:2]:
            text = _words(" ".join(word for word, _ in line))
            text = re.sub(r"^(q|o|0) ", "", text)
            text = re.sub(r" (x|xx)$", "", text)
            if len(text) < 5:
                continue
            for alias, item_ids in self.aliases.items():
                if abs(len(text)-len(alias)) > max(3, len(text)*.20):
                    continue
                score = SequenceMatcher(None, alias, text, autojunk=False).ratio()
                if score >= .88:
                    for item_id in item_ids:
                        matches[item_id] = max(score, matches.get(item_id, 0))
        if matches:
            top_score = max(matches.values())
            return [{"itemId": item_id, "name": self.catalog[item_id]["name"], "bbox": [left,top,left+w,top+len(band)],
                     "score": round(score, 3), "quantity": None, "foundInRaid": None, "method": "title"}
                    for item_id,score in sorted(matches.items(), key=lambda row: -row[1])[:5] if score >= top_score-.055]
        rows = self.scan(image, cell_size=cell_size, region=region)
        return rows if len(rows) == 1 else []
