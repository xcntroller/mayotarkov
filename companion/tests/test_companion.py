import ctypes
import json
from datetime import datetime, timezone
from pathlib import Path
from queue import Queue
import sys
import shutil
import subprocess
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))

from capture_windows import Hotkeys
from companion_core import (allocate_holdings, reviewed_groups, region_advice, cursor_region, drag_region, flea_label, load_pack, matches, parse_hotkey,
                            price_candidate_line, reserve_summary, sales, scan_feedback, valid_region, read_settings)


class DesktopRules(unittest.TestCase):
    def test_virtual_desktop_and_selection(self):
        desktop = (-1920, -180, 2560, 1440)
        area = drag_region((20,120),(-1050,-50))
        self.assertEqual(area,(-1050,-50,20,120))
        self.assertTrue(valid_region(area,desktop))
        self.assertFalse(valid_region(area,(0,0,2560,1440)))
        self.assertFalse(valid_region((20,30,20,90),desktop))
        self.assertFalse(valid_region((20,30,39,50),desktop))
        self.assertTrue(valid_region((20,30,40,50),desktop))
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)/"settings.json"
            path.write_text('{"cell_size":16}')
            self.assertEqual(read_settings(path)["cell_size"],64)
            path.write_text('{"cell_size":20}')
            self.assertEqual(read_settings(path)["cell_size"],20)
        self.assertEqual(cursor_region((-1900,-160),desktop,64),(-1920,-180,-1580,32))

    def test_scan_feedback_distinguishes_capture_failures_from_unmatched_art(self):
        base = {"size":(840,504),"blank":False}
        text, suggestion = scan_feedback(base,64,5375,5498)
        self.assertIn("no measured grid · 64 px fallback",text)
        self.assertIn("complete slot borders",suggestion)
        self.assertIn("no visible detail",scan_feedback(dict(base,blank=True),64,0,10)[1])
        self.assertIn("No visual templates",scan_feedback(base,64,0,10)[1])
        self.assertIn("read title text",scan_feedback(dict(base,method="hover-title"),64,10,10)[0])
        self.assertIn("detected 84 px",scan_feedback(dict(base,gridDetected=True,pitch=84),64,10,10)[0])

    def test_hotkeys_validate_and_rollback_on_collision(self):
        self.assertEqual(parse_hotkey("Ctrl+Shift+F8"),(6,119))
        self.assertEqual(parse_hotkey("alt+P"),(1,80))
        for value in ["a","Ctrl+Ctrl+K","Win++A","F25","Ctrl+Shift"]:
            with self.assertRaises(ValueError):
                parse_hotkey(value)
        class Keyboard:
            def __init__(self):
                self.active = {}
                self.pending = Queue()
            def RegisterHotKey(self,hwnd,key,mod,vk):
                if vk == ord("Z"):
                    return 0
                self.active[key] = (mod,vk)
                return 1
            def UnregisterHotKey(self,hwnd,key):
                self.active.pop(key,None)
            def PeekMessageW(self,ptr,*args):
                if self.pending.empty():
                    return 0
                ptr._obj.wParam = self.pending.get_nowait()
                ptr._obj.pt.x, ptr._obj.pt.y = -432, 317
                return 1
        keyboard = Keyboard()
        events = Queue()
        with patch.object(ctypes,"windll",types.SimpleNamespace(user32=keyboard),create=True):
            hotkeys = Hotkeys(events)
            try:
                hotkeys.configure("F8","F9")
                self.assertEqual(events.get(timeout=2),("hotkeys",("F8","F9")))
                old = dict(keyboard.active)
                for key,action in zip(old,("stash","price")):
                    keyboard.pending.put(key)
                    self.assertEqual(events.get(timeout=2),("shortcut",(action,(-432,317))))
                hotkeys.configure("F10","Ctrl+Z")
                self.assertEqual(events.get(timeout=2)[0],"hotkey_error")
                self.assertEqual(keyboard.active,old)
            finally:
                hotkeys.close()
            self.assertFalse(keyboard.active)

    def test_loaded_profile_keeps_exact_variant_and_advice(self):
        item = {"id":"a","shortName":"Fuel","name":"Expeditionary fuel tank","advice":{
            "reserve":{"total":2,"foundInRaid":1},"future":{"total":3},"all":{"total":3},
            "reasons":[],"sale":{"trader":{"vendor":"Therapist","net":5000},
                "flea":{"gross":7000,"fee":1000,"net":6000,"access":True,"requiresFiR":True}}}}
        with tempfile.TemporaryDirectory() as folder:
            filename = Path(folder)/"journal.json"
            filename.write_text(json.dumps({"schemaVersion":1,"profile":{"name":"T","mode":"pve"},"items":[item]}))
            self.assertEqual(load_pack(filename)[0]["profile"]["mode"],"pve")
            self.assertEqual(matches(load_pack(filename)[1],"fuel")[0]["id"],"a")
            filename.write_text("{}")
            with self.assertRaises(ValueError):
                load_pack(filename)
        self.assertIn("Keep 2 now (1 FiR)",reserve_summary(item))
        self.assertNotIn("above",reserve_summary(item))
        self.assertEqual(sales(item)[0],"₽5,000 Therapist")
        self.assertEqual(flea_label(sales(item)[2]),"₽6,000 · FiR only")
        self.assertEqual(flea_label({"net":3800,"access":False}),"₽3,800 · locked at export")
        self.assertEqual(reserve_summary({}),"Need data unavailable")

class MarketClock(unittest.TestCase):
    def test_price_and_access_age_without_a_new_export(self):
        quote = {"access":True,"quality":"Recent scan","scannedAt":"2026-12-01T10:00:00Z","net":400}
        item = {"advice":{"sale":{"trader":{"vendor":"Fence","net":200},"flea":quote}}}
        pack = {"profile":{"mode":"regular"},"generatedAt":"2026-12-01T10:10:00Z","dataAsOf":"2026-12-01T10:05:00Z"}
        now = datetime(2026,12,8,11,tzinfo=timezone.utc)
        self.assertEqual(sales(item,pack,now)[2]["quality"],"Older scan · 7d old")
        item["name"] = "Salewa first aid kit"
        item["advice"]["sale"]["caution"] = "Condition, remaining uses or installed parts can change the payout."
        line = price_candidate_line(item,{"score":0.97},pack,now)
        self.assertIn("remaining uses",line)
        self.assertIn("Older scan · 7d old",line)
        self.assertIn("Icon similarity 97%",line)
        pack.update(profile={"mode":"seasonal"},seasonEndsAt="2026-12-08T11:00:00Z")
        trader,net,closed = sales(item,pack,now)
        self.assertEqual((trader,net,closed["reason"]),("—","—","Season ended"))
        self.assertFalse(closed["access"])
        del pack["seasonEndsAt"]
        self.assertEqual(sales(item,pack,now)[2]["reason"],"Season end unverified")


class ReviewedRegion(unittest.TestCase):
    def test_multiple_stacks_and_partial_region(self):
        item = {"id":"a","advice":{"reserve":{"foundInRaid":1,"any":0,"unverified":0,"total":1},
                "all":{"foundInRaid":1,"any":1,"unverified":0,"total":2},"reasons":[]}}
        def stack(item_id, fir, count=1, reviewed=True):
            return {"itemId":item_id,"quantity":count,"confirmed":reviewed,"foundInRaid":fir}
        rows = [stack("a",True),stack("a",False),stack("b",False,20)]
        group = reviewed_groups(rows)["a"]
        self.assertEqual(region_advice(item,group,False),"Keep 1 FiR · 1 ordinary free to sell")
        self.assertEqual(region_advice(item,group,True),"Keep 1 FiR, 1 ordinary")
        self.assertIn("above archived needs",region_advice(item,group,False,archived=True))
        self.assertNotIn("free to sell",region_advice(item,group,False,archived=True))
        unknown = reviewed_groups([stack("a",None)])["a"]
        self.assertIn("Verify FiR on 1",region_advice(item,unknown,False))
        self.assertNotIn("sell",region_advice(item,unknown,False))
        incomplete = reviewed_groups(rows + [stack("a",False,None),stack("a",True,8,False)])["a"]
        self.assertIn("2 row(s) to review",region_advice(item,incomplete,False))
        self.assertNotIn("free to sell",region_advice(item,incomplete,False))
        item["advice"]["reasonCounts"] = {"conditional":2}
        self.assertIn("Check conditional uses",region_advice(item,group,False))
        self.assertNotIn("free to sell",region_advice(item,group,False))
        # Future conditional claims are deliberately excluded from current-only decisions.
        item["advice"]["reasonCounts"].update(conditionalNow=0,conditionalFuture=2)
        self.assertIn("1 ordinary free to sell",region_advice(item,group,False))
        self.assertIn("Check conditional uses",region_advice(item,group,True))

    def test_parity_with_website_allocation(self):
        root = Path(__file__).resolve().parents[2]
        if not shutil.which("node") or not (root/"src/keep-sell.js").is_file():
            self.skipTest("Website source and Node are needed to cross-check the allocator.")
        cases = []
        for fir in (0,1,3):
            for uncertain in (0,1,2):
                for any_origin in (0,2):
                    for counts in ((0,1,0),(1,3,1),(0,0,2),(4,2,3)):
                        cases.append(({"foundInRaid":fir,"unverified":uncertain,"any":any_origin},
                            dict(zip(("foundInRaid","ordinary","unknown"),counts))))
        script = """import {readFileSync} from 'node:fs'; import {allocateHoldings} from './src/keep-sell.js';
          console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(([r,h])=>allocateHoldings(r,h))));"""
        actual = subprocess.run(["node","--input-type=module","-e",script],input=json.dumps(cases),
                                text=True,capture_output=True,check=True,cwd=root)
        self.assertEqual([allocate_holdings(r,h) for r,h in cases],json.loads(actual.stdout))

if __name__ == "__main__":
    unittest.main()
