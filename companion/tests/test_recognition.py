"""Offline image-level regression tests; optionally exercise pinned public gameplay captures."""
from collections import Counter
import gzip
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image, ImageDraw, ImageFont

COMPANION = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COMPANION))
from recognition import RecognitionEngine, SIGNATURES, _grid, _game_font, _tesseract  # noqa: E402
from prepare_templates import prepare  # noqa: E402

ROOT = COMPANION.parent
CATALOG = json.loads(gzip.decompress((ROOT / "public/data/snapshot.json.gz").read_bytes()))["items"]
ITEMS = {item["slug"]: item for item in CATALOG}
MANIFEST = {row["id"]: row for row in json.loads((COMPANION / "item-templates/manifest.json").read_text())["items"]}


def icon(slug):
    item_id = ITEMS[slug]["id"]
    with Image.open(COMPANION / "item-templates" / MANIFEST[item_id]["file"]) as image:
        return image.convert("RGB")


def fixture():
    # A user selection can include small borders, excluding items in a neighboring pane.
    cell, x, y = 63, 24, 31
    image = Image.new("RGB", (410, 250), "#333330")
    draw = ImageDraw.Draw(image)
    for col in range(6):
        for row in range(3):
            draw.rectangle((x+cell*col,y+cell*row,x+cell*(col+1),y+cell*(row+1)), fill="#202020", outline="#555555")
    image.paste(icon("bolts"), (x,y))
    image.paste(icon("bolts"), (x+2*cell,y+cell))
    image.paste(icon("graphics-card").transpose(Image.Transpose.ROTATE_270), (x+cell,y))
    image.paste(icon("screw-nuts"), (x+4*cell,y))
    image.paste(icon("euros"), (x+2*cell,y+2*cell))
    draw.ellipse((x+3*cell+12,y+cell+12,x+3*cell+42,y+cell+38),fill="fuchsia")
    return image, (x-2,y-2,x+4*cell+1,y+3*cell+1)


class RecognitionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = RecognitionEngine(CATALOG)

    def test_template_download_uses_only_provider_urls_for_exported_ids(self):
        item_id = ITEMS["bolts"]["id"]
        name = item_id + "-grid-image.webp"
        url = "https://assets.tarkov.dev/" + name
        raw = {"id":item_id, "normalizedName":"bolts","width":1,"height":1,"stackMaxSize":1,
               "gridImageLink":url, "types":["barter"]}
        ignored = {**raw, "id":ITEMS["graphics-card"]["id"]}
        for mode, provider in [(None,"regular"),("regular","regular"),("pve","pve"),("seasonal","pvp-season")]:
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                feed = f"https://json.tarkov.dev/{provider}/items"
                payloads = {feed:json.dumps({"data":{"items":{item_id:raw,ignored["id"]:ignored}}}).encode(),
                            url:(COMPANION / "item-templates" / name).read_bytes()}
                directory = Path(tmp)
                pack = directory / "pack.json"
                document = {"items":[{"id":item_id,"image":"https://example.invalid/private"}]}
                if mode:
                    document["profile"] = {"mode":mode}
                pack.write_text(json.dumps(document))
                path = directory / "templates"
                with patch("prepare_templates.retrieve", side_effect=payloads.__getitem__) as network:
                    prepare(path, pack)
                self.assertEqual([call.args[0] for call in network.call_args_list],[feed,url])
                index = json.loads((path/"manifest.json").read_text())
                self.assertEqual(index["source"],feed)
                record, = index["items"]
                self.assertEqual(record["id"],item_id)
                self.assertEqual(record["sha256"],MANIFEST[item_id]["sha256"])
                self.assertEqual(record["stackMaxSize"],1)
                self.assertFalse(record["labelRequired"])

    def test_downloading_art_preserves_strict_identity_when_one_source_lacks_types(self):
        item_id = ITEMS["secure-flash-drive"]["id"]
        record = MANIFEST[item_id]
        url = "https://assets.tarkov.dev/" + record["file"]
        for feed_types, exported_types, expected in [(None, ["keys"], True), (["keys"], ["barter"], True),
                                                     (None, None, True), (None, ["barter"], False)]:
            with self.subTest(feed_types=feed_types, exported_types=exported_types), tempfile.TemporaryDirectory() as tmp:
                row = {"id":item_id, "width":1, "height":1, "normalizedName":record["slug"], "gridImageLink":url,
                       "types":feed_types}
                responses = {"https://json.tarkov.dev/regular/items":json.dumps({"data":{"items":{item_id:row}}}).encode(),
                             url:(COMPANION / "item-templates" / record["file"]).read_bytes()}
                directory = Path(tmp)
                pack = directory / "pack.json"
                pack.write_text(json.dumps({"items":[{"id":item_id, "types":exported_types}]}))
                with patch("prepare_templates.retrieve", side_effect=responses.__getitem__):
                    prepare(directory, pack)
                entry, = json.loads((directory / "manifest.json").read_text())["items"]
                self.assertIs(entry["labelRequired"], expected)

    def test_index_protects_variants_in_every_mode_even_in_legacy_exports(self):
        with np.load(SIGNATURES, allow_pickle=False) as index:
            flags = dict(zip(index["ids"].astype(str), index["risky"]))
        for snapshot in (ROOT / "public/data").glob("snapshot*.json.gz"):
            rows = json.loads(gzip.decompress(snapshot.read_bytes()))["items"]
            protected = {row["id"] for row in rows
                         if set(row.get("types") or []) & {"ammo", "ammoBox", "keys", "gun", "preset"}}
            self.assertFalse([item for item in protected.intersection(flags) if not flags[item]], snapshot.name)
        self.assertFalse(flags[ITEMS["bolts"]["id"]])

    def test_adjacent_dark_slots_and_two_secure_flash_drives_in_a_legacy_export(self):
        legacy = [{key:value for key,value in row.items() if key != "types"} for row in CATALOG]
        engine = RecognitionEngine(legacy)
        engine.tesseract = None
        pitch, offset = 84, 10
        image = Image.new("RGB", (8*pitch + 23, 5*pitch + 19), "#1c1c1c")
        draw = ImageDraw.Draw(image)
        for x in range(offset, image.width, pitch):
            draw.line((x, offset, x, image.height), fill="#4c4c4c")
        for y in range(offset, image.height, pitch):
            draw.line((offset, y, image.width, y), fill="#4c4c4c")
        artwork = icon("secure-flash-drive").resize((pitch, pitch))
        draw_item = ImageDraw.Draw(artwork)
        draw_item.rectangle((1,1,pitch-1,18), fill="#242424")
        draw_item.text((pitch-2,3), "Flash drive", font=_game_font(15), anchor="rt",
                       fill="#c4c7ca", stroke_width=1, stroke_fill="#1a1b1b")
        slots = [(3,1), (6,2)]
        for col,row in slots:
            image.paste(artwork, (offset + col*pitch, offset + row*pitch))
        expected = ITEMS["secure-flash-drive"]["id"]
        rows = engine.scan(image)
        self.assertEqual([(r["itemId"],r["quantity"],r["method"]) for r in rows], [(expected,1,"grid")]*2)
        self.assertEqual(engine.last_scan["pitch"], pitch)
        for row,(col,r) in zip(rows, slots):
            point = (offset + col*pitch + 30, offset + r*pitch + 30)
            self.assertEqual(engine.inspect(image, point)[0]["bbox"], row["bbox"])
            self.assertEqual(engine.inspect(image, point)[0]["itemId"], expected)
        self.assertEqual(engine.inspect(image, (offset + 2*pitch + 30, offset + pitch + 30)), [])
        # A quest USB may use this white drive silhouette but display different letters.
        draw_item.rectangle((1,1,pitch-1,18), fill="#242424")
        draw_item.text((pitch-2,3), "Mr.Kerman", font=_game_font(15), anchor="rt",
                       fill="#c4c7ca", stroke_width=1, stroke_fill="#1a1b1b")
        image.paste(artwork, (offset + 3*pitch, offset + pitch))
        result = engine.inspect(image, (offset + 3*pitch + 30, offset + pitch + 30))
        self.assertNotIn(expected, [r["itemId"] for r in result])

    def test_drive_alias_needs_the_verified_art_and_a_secure_entry_but_titles_stay_specific(self):
        secure, encrypted = ITEMS["secure-flash-drive"], ITEMS["encrypted-flash-drive"]
        im = icon("secure-flash-drive")
        engine = RecognitionEngine([encrypted])
        engine.tesseract = None
        self.assertEqual(engine.scan(im), [])
        self.assertEqual(engine._titles([["Flash", "drive"]], [0,0,64,18],"title"), [])
        for entry in (encrypted, secure):
            result, = self.engine._titles([entry["name"].split()], [0,0,64,18], "title")
            self.assertEqual((result["itemId"],result["method"]), (entry["id"],"title"))
        with patch.object(self.engine,"tesseract",None):
            self.assertEqual(self.engine.scan(im)[0]["itemId"], secure["id"])
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            other = MANIFEST[ITEMS["bolts"]["id"]]
            updated = {**other, "id":secure["id"], "file":secure["id"]+"-grid-image.webp"}
            (directory/updated["file"]).write_bytes((COMPANION/"item-templates"/other["file"]).read_bytes())
            (directory/"manifest.json").write_text(json.dumps({"items":[updated]}))
            refreshed = RecognitionEngine([secure, encrypted], directory)
            refreshed.tesseract = None
            self.assertEqual(refreshed.scan(im), [])

    def test_refreshed_art_from_an_old_manifest_keeps_the_index_identity_policy(self):
        pistol = ITEMS["lebedev-pl-15-9x19-pistol"]
        new_item = "abcdef1234567890abcdef12"
        source = MANIFEST[ITEMS["secure-flash-drive"]["id"]]
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            entries = []
            for item_id in (pistol["id"], new_item):
                entry = {**source, "id":item_id, "file":item_id+"-grid-image.webp"}
                entry.pop("labelRequired", None)
                entries.append(entry)
                (directory / entry["file"]).write_bytes((COMPANION / "item-templates" / source["file"]).read_bytes())
            (directory / "manifest.json").write_text(json.dumps({"items":entries}))
            engine = RecognitionEngine([{"id":pistol["id"], "name":pistol["name"]},
                                        {"id":new_item, "name":"New variant"}], directory)
            self.assertEqual(engine.template_count, 2)
            self.assertEqual(engine.needs_label, {pistol["id"], new_item})

    def test_selected_pixels_multi_cell_rotation_and_repeat_counts(self):
        image, region = fixture()
        rows = self.engine.scan(image, region=region, cell_size=64)
        ids = Counter(row["itemId"] for row in rows)
        self.assertEqual(ids,Counter({ITEMS["bolts"]["id"]:2,ITEMS["graphics-card"]["id"]:1,ITEMS["euros"]["id"]:1}))
        for row in rows:
            # The bolts have empty badge corners. The turned GPU artwork and the euro
            # stack obscure the relevant area in this source-art fixture.
            self.assertIs(row["foundInRaid"], False if row["itemId"] == ITEMS["bolts"]["id"] else None)
            self.assertEqual(row["quantity"], None if row["itemId"] == ITEMS["euros"]["id"] else 1)
            x, y, right, bottom = row["bbox"]
            self.assertTrue(region[0]<=x<right<=region[2] and region[1]<=y<bottom<=region[3])
        self.assertGreater(self.engine.template_count,80)

    def test_scaled_stash_with_active_overlays_uses_actual_pitch_without_ocr(self):
        # The source icons are 63px slots. Rendering at QHD and then resizing to
        # 85% makes the resulting 71.4px lattice impossible to represent with an integer.
        names = ["bolts","screw-nuts","power-cord","cpu-fan","water-filter"]
        cols, rows, pitch = 8, 6, 84
        origin = (13,19)
        image = Image.new("RGB",(cols*pitch+24,rows*pitch+31),"#252728")
        draw = ImageDraw.Draw(image)
        for col in range(cols):
            for row in range(rows):
                x,y = origin[0]+col*pitch,origin[1]+row*pitch
                draw.rectangle((x,y,x+pitch-1,y+pitch-1),fill="#232323",outline="#636466")
        placed = [(0,1,names[0]),(2,1,names[0]),(3,3,names[1]),(4,4,names[2]),(0,4,names[3]),(6,0,names[4])]
        for col,row,name in placed:
            x,y = origin[0]+col*pitch,origin[1]+row*pitch
            source = icon(name)
            width,height = ITEMS[name]["width"]*pitch,ITEMS[name]["height"]*pitch
            image.paste(source.resize((width,height),Image.Resampling.LANCZOS),(x,y))
            draw.ellipse((x+3,y+height-18,x+15,y+height-6),outline="white",width=2)
            draw.rectangle((x+width-13,y+height-15,x+width-5,y+height-7),outline="white",width=2)
        scaled = image.resize(tuple(round(n*.85) for n in image.size),Image.Resampling.LANCZOS)
        with patch.object(self.engine,"tesseract",None):
            hits = self.engine.scan(scaled)
            self.assertTrue(self.engine.last_scan["gridDetected"])
            self.assertAlmostEqual(self.engine.last_scan["pitch"],71.4,delta=.7)
            self.assertEqual(Counter(r["itemId"] for r in hits),Counter(ITEMS[n]["id"] for _,_,n in placed))
            for col,row,name in [placed[1],placed[-1]]:
                point = (round((origin[0]+(col+.5)*pitch)*.85),round((origin[1]+(row+.5)*pitch)*.85))
                self.assertEqual(self.engine.inspect(scaled,point)[0]["itemId"],ITEMS[name]["id"])
        self.assertGreater(self.engine.template_count,5000)

    def test_inventory_noise_and_tooltip_outside_pointer_do_not_produce_a_quote(self):
        image = Image.new("RGB",(480,300),"#262527")
        draw = ImageDraw.Draw(image)
        for x in range(13,470,65):
            draw.line((x,30,x,282),fill="#38403a",width=1)
        for y in range(30,283,65):
            draw.line((13,y,468,y),fill="#38403a",width=1)
        draw.text((135,35),"Graphics card",font=ImageFont.load_default(size=17),fill="white")
        with patch.object(self.engine,"tesseract",None):
            self.assertEqual(self.engine.inspect(image,(47,138)),[])
            self.assertEqual(self.engine.inspect(image,(2,2),region=(500,0,700,25)),[])
            self.assertIsNone(self.engine.last_scan["pitch"])

    def test_character_pack_capacity_overrides_even_a_known_singleton(self):
        bolt = ITEMS["bolts"]
        for capacity in (None, 42):
            engine = RecognitionEngine([{**bolt, "stackMaxSize": capacity}])
            engine.tesseract = None
            self.assertIsNone(engine.scan(icon("bolts"))[0]["quantity"])

    def test_blank_or_disjoint_selection_is_not_an_item(self):
        im = Image.new("RGB",(127,127),"#222222")
        self.assertEqual(self.engine.scan(im),[])
        self.assertEqual(self.engine.inspect(im,region=(1000,90,1200,190)),[])

    def test_competing_ids_with_the_same_art_do_not_become_a_positive(self):
        bolt = ITEMS["bolts"]
        other = {**bolt, "id":"abcdef1234567890abcdef12", "name":"Ambiguous variant"}
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            first = MANIFEST[bolt["id"]]
            duplicate = {**first,"id":other["id"],"file":other["id"]+"-grid-image.webp"}
            (directory/duplicate["file"]).write_bytes((COMPANION/"item-templates"/first["file"]).read_bytes())
            (directory/"manifest.json").write_text(json.dumps({"items":[duplicate]}))
            engine = RecognitionEngine([bolt, other], directory)
            self.assertEqual(engine.scan(icon("bolts")),[])

    def test_cursor_on_crop_returns_only_corresponding_item(self):
        image,region = fixture()
        had_ocr = self.engine.tesseract
        try:
            self.engine.tesseract = None
            self.assertEqual(self.engine.inspect(image, (44,56), region=region)[0]["itemId"], ITEMS["bolts"]["id"])
            self.assertEqual(self.engine.inspect(image, (340,140), region=region), [])
            self.assertEqual(self.engine.inspect(image, region=region), [])
        finally:
            self.engine.tesseract = had_ocr

    @unittest.skipUnless(_tesseract(),"Optional English Tesseract OCR is unavailable")
    def test_inspection_requires_a_catalogue_title_and_never_treats_body_as_a_title(self):
        image=Image.new("RGB",(500,180),"#141516")
        draw=ImageDraw.Draw(image)
        # Pillow's built-in font makes this fixture independent of installed system fonts.
        font=ImageFont.load_default(size=20)
        draw.text((10,6),"Graphics card",font=font,fill="white")
        draw.text((10,90),"Car battery",font=font,fill="white")
        results=self.engine.inspect(image)
        self.assertEqual([r["itemId"] for r in results],[ITEMS["graphics-card"]["id"]])
        self.assertIsNone(results[0]["quantity"])
        self.assertEqual(results[0]["method"],"title")
        draw.rectangle((0,0,500,60),fill="#141516")
        self.assertEqual(self.engine.inspect(image),[])

    @unittest.skipUnless(_tesseract(),"Optional English Tesseract OCR is unavailable")
    def test_cursor_ignores_nearby_inspection_title_and_partial_cell(self):
        image = Image.new("RGB",(400,250),"#161617")
        ImageDraw.Draw(image).text((12,8),"Car battery",font=ImageFont.load_default(size=20),fill="white")
        self.assertEqual(self.engine.inspect(image,point=(245,170)),[])
        source=icon("graphics-card")
        self.assertEqual(self.engine.scan(source,region=(0,0,85,64)),[])

    @unittest.skipUnless(_tesseract(),"Optional English Tesseract OCR is unavailable")
    def test_stack_ocr_requires_a_visible_in_range_numeric_badge(self):
        image=icon("euros")
        draw=ImageDraw.Draw(image)
        font=ImageFont.load_default(size=13)
        draw.rectangle((14,49,63,63),fill="#181818")
        draw.text((32,49),"240",font=font,fill="white",stroke_width=0)
        rows=self.engine.scan(image)
        self.assertEqual(len(rows),1)
        self.assertEqual(rows[0]["quantity"],240)

    @unittest.skipUnless(os.environ.get("RATSCANNER_EXAMPLES"),"Pinned public captures not installed")
    def test_genuine_qhd_with_default_hint_offsets_fractional_scale_and_no_ocr(self):
        captures = Path(os.environ["RATSCANNER_EXAMPLES"])
        with Image.open(captures/"QHD_Container.png") as screen, patch.object(self.engine,"tesseract",None):
            # Two adjacent water filters are separate objects. The stash was cropped
            # from a 1440p game; its actual pitch is 84px and the fallback remains 64.
            point = (910,160)
            crop = (425,65,1120,382)
            rows = self.engine.inspect(screen,point,region=crop)
            self.assertEqual([r["itemId"] for r in rows],[ITEMS["water-filter"]["id"]])
            self.assertIs(rows[0]["foundInRaid"],True)  # A visible white check directly above 100/100.
            self.assertAlmostEqual(self.engine.last_scan["pitch"],84,delta=.6)
            reduced = screen.resize(tuple(round(n*.85) for n in screen.size),Image.Resampling.LANCZOS)
            rows = self.engine.scan(reduced,region=tuple(round(n*.85) for n in (830,95,1130,360)))
            self.assertEqual(Counter(r["itemId"] for r in rows)[ITEMS["water-filter"]["id"]],2)
            filters = sorted((r for r in rows if r["itemId"] == ITEMS["water-filter"]["id"]),key=lambda r:r["bbox"][0])
            self.assertIs(filters[0]["foundInRaid"],True)
            self.assertIsNot(filters[1]["foundInRaid"],True)

    @unittest.skipUnless(os.environ.get("RATSCANNER_EXAMPLES") and _tesseract(),"Pinned public captures not installed")
    def test_public_container_and_inspect_screens(self):
        captures=Path(os.environ["RATSCANNER_EXAMPLES"])
        with Image.open(captures/"QHD_Container.png") as screen:
            rows=self.engine.scan(screen,region=(0,35,1192,1220),cell_size=84)
            counts=Counter(r["itemId"] for r in rows)
            self.assertEqual(counts[ITEMS["metal-fuel-tank"]["id"]],10)
            self.assertEqual(counts[ITEMS["water-filter"]["id"]],6)
            self.assertEqual(counts[ITEMS["fleece-fabric"]["id"]],3)
            self.assertEqual(counts[ITEMS["aramid-fiber-fabric"]["id"]],2)
        with Image.open(captures/"FHD_Container.png") as screen:
            rows=self.engine.scan(screen,region=(16,38,334,419),cell_size=64)
            self.assertIn(ITEMS["car-first-aid-kit"]["id"], {r["itemId"] for r in rows})
        for name,slug,pitch in [("FHD_Item.png","gssh-01-active-headset",64),("QHD_Item.png","car-battery",84)]:
            with Image.open(captures/name) as screen:
                self.assertEqual(self.engine.inspect(screen,cell_size=pitch)[0]["itemId"],ITEMS[slug]["id"])
                self.assertEqual(self.engine.last_scan["method"],"title")
                hover = self.engine.inspect(screen,point=(60,14),region=(0,0,600,300))
                self.assertEqual(hover[0]["itemId"],ITEMS[slug]["id"])
                self.assertEqual(self.engine.last_scan["method"],"hover-title")


if __name__ == "__main__":
    unittest.main()
