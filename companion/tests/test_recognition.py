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

from PIL import Image, ImageDraw, ImageFont

COMPANION = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(COMPANION))
from recognition import RecognitionEngine, _tesseract  # noqa: E402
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

    def test_selected_pixels_multi_cell_rotation_and_repeat_counts(self):
        image, region = fixture()
        rows = self.engine.scan(image, region=region, cell_size=64)
        ids = Counter(row["itemId"] for row in rows)
        self.assertEqual(ids,Counter({ITEMS["bolts"]["id"]:2,ITEMS["graphics-card"]["id"]:1,ITEMS["euros"]["id"]:1}))
        for row in rows:
            self.assertIsNone(row["foundInRaid"])
            self.assertEqual(row["quantity"], None if row["itemId"] == ITEMS["euros"]["id"] else 1)
            x, y, right, bottom = row["bbox"]
            self.assertTrue(region[0]<=x<right<=region[2] and region[1]<=y<bottom<=region[3])
        self.assertGreater(self.engine.template_count,80)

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


if __name__ == "__main__":
    unittest.main()
