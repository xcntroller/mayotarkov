"""Tk integration with real icon matching and a simulated Windows virtual desktop."""
import json
import os
from pathlib import Path
import tempfile
import time
import tkinter as tk
from tkinter import ttk
import unittest
from unittest.mock import patch

from test_recognition import fixture, ITEMS
import buddy


def close_test_window(root):
    for callback in root.tk.splitlist(root.tk.call("after","info")):
        root.after_cancel(callback)
    root.destroy()


def descendants(widget):
    for child in widget.winfo_children():
        yield child
        yield from descendants(child)


@unittest.skipUnless(os.name == "nt" or os.environ.get("DISPLAY"), "A Tk desktop or virtual display is required.")
class StashReview(unittest.TestCase):
    def test_drag_scan_correct_and_allocate_across_rows(self):
        image = fixture()
        if isinstance(image, tuple):
            image = image[0]
        desktop = (-750, -80, image.width-750, image.height-80)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            packfile = path/"character.json"
            reserve = {"total":1,"foundInRaid":1,"unverified":0,"any":0}
            later = {"total":2,"foundInRaid":1,"unverified":0,"any":1}
            items = [dict(ITEMS[slug],advice={"reserve":reserve,"all":later,
                     "future":{"total":1,"any":1}, "reasons":[],"reasonCounts":{},"sale":{}})
                     for slug in ("bolts","graphics-card")]
            packfile.write_text(json.dumps({"schemaVersion":1,"profile":{"name":"Mira","mode":"pve"},"items":items}))
            root = tk.Tk()
            self.addCleanup(close_test_window,root)
            def place(window, rect, passive=False):
                window.geometry(f"{rect[2]-rect[0]}x{rect[3]-rect[1]}+0+0")
                window.update()
            with (patch.object(buddy,"USER_DIR",path),patch.object(buddy.native,"Hotkeys"),
                  patch.object(buddy.native,"cursor",return_value=(-700,0)),patch.object(buddy.native,"place_window",place)):
                app = buddy.Companion(root)
                app.config.update(pack_path=str(packfile),cell_size=63)
                self.assertTrue(app.refresh_pack())
                app.busy = True
                app.select_region(image,desktop)
                canvas = app.selector.winfo_children()[0]
                canvas.event_generate("<ButtonPress-1>",x=image.width-2,y=image.height-2)
                canvas.event_generate("<B1-Motion>",x=2,y=2)
                canvas.event_generate("<ButtonRelease-1>",x=2,y=2)
                self.assertEqual(app.config["region"],[-748,-78,desktop[2]-2,desktop[3]-2])
                deadline = time.monotonic()+15
                while app.busy and time.monotonic()<deadline:
                    root.update()
                    time.sleep(.02)
                self.assertFalse(app.busy,app.status.get())
                bolts = [i for i,row in enumerate(app.rows) if row["itemId"]==items[0]["id"]]
                self.assertEqual(len(bolts),2,app.status.get())
                app.include_future.set(False)
                app.change_scope()
                for index,origin in zip(bolts,(1,2)):
                    app.edit_item(index)
                    pop = root.grab_current()
                    children = list(descendants(pop))
                    count = next(el for el in children if isinstance(el,ttk.Entry) and el.cget("width")==7)
                    count.delete(0,"end")
                    count.insert(0,"1")
                    next(el for el in children if isinstance(el,ttk.Combobox)).current(origin)
                    next(el for el in children if isinstance(el,ttk.Button) and el.cget("text")=="Confirm item").invoke()
                app.table.selection_set(str(bolts[0]))
                app.show_detail()
                self.assertIn("Keep 1 FiR · 1 ordinary free to sell",app.detail.get("1.0","end"))
                app.include_future.set(True)
                app.change_scope()
                self.assertIn("Keep 1 FiR, 1 ordinary",app.detail.get("1.0","end"))
                # A refreshed export at the same path retains reviewed inventory;
                # a separate file for the same name/mode is a different user's stash.
                packfile.write_text(packfile.read_text()+' ')
                self.assertTrue(app.refresh_pack())
                self.assertEqual(sum(bool(row.get("confirmed")) for row in app.rows),2)
                other = path/"other.json"
                other.write_text(packfile.read_text())
                app.config["pack_path"] = str(other)
                self.assertTrue(app.refresh_pack())
                self.assertFalse(app.rows)
                saved = app.config["region"][:]
                app.busy = True
                app.select_region(image,desktop,price=True)
                app.selector.event_generate("<Escape>")
                root.update()
                self.assertIsNone(app.selector)
                self.assertEqual(app.config["region"],saved)

    def test_hotkey_to_hover_keeps_press_location_and_review_preserves_stash(self):
        image = fixture()
        if isinstance(image, tuple):
            image = image[0]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            chosen = dict(ITEMS["bolts"],advice={"reserve":{"total":0},"sale":{}})
            packfile = path/"journal.json"
            packfile.write_text(json.dumps({"schemaVersion":1,"profile":{"name":"Mira","mode":"pve"},"items":[chosen]}))
            root = tk.Tk()
            self.addCleanup(close_test_window,root)
            monitor = (-2560,-200,0,1240)
            point = (-10,200)
            class Inspect:
                template_count = 1
                last_scan = {"gridDetected":True,"pitch":84,"method":"grid"}
                def inspect(inner, crop, relative, cell_size):
                    self.assertEqual(relative,(425,255))
                    self.assertEqual(crop.size,(435,510))
                    self.assertEqual(cell_size,64)
                    return []
            def grab(rect):
                self.assertEqual(rect,(-435,-55,0,455))
                return image.resize((rect[2]-rect[0],rect[3]-rect[1]))
            with (patch.object(buddy,"USER_DIR",path),patch.object(buddy.native,"Hotkeys"),
                  patch.object(buddy.native,"cursor",side_effect=AssertionError("Hotkey must use the recorded pointer")),
                  patch.object(buddy.native,"desktop_bounds",return_value=(-2560,-200,1920,1240)),
                  patch.object(buddy.native,"monitor_bounds",return_value=monitor),
                  patch.object(buddy.native,"screen_image",side_effect=grab),
                  patch("recognition.RecognitionEngine",return_value=Inspect()),
                  patch.object(buddy.Companion,"toast") as toast):
                app = buddy.Companion(root)
                app.config["pack_path"] = str(packfile)
                app.events.put(("shortcut",("price",point)))
                deadline = time.monotonic()+10
                while app.last_price is None and time.monotonic()<deadline:
                    root.update()
                    time.sleep(.02)
                self.assertIsNotNone(app.last_price,app.status.get())
                self.assertIn("detected 84 px slots",app.status.get())
                self.assertIn("No price match",app.status.get())
                self.assertEqual(toast.call_args.args[2],point)
                self.assertIsNotNone(app.last_price["preview"])
                self.assertEqual(app.last_price["preview"].getbbox(),(0,0,*app.last_price["preview"].size))
                root.deiconify()
                root.update()
                app.price_review.invoke()
                pop = root.grab_current()
                widgets = list(descendants(pop))
                entry = next(el for el in widgets if isinstance(el,ttk.Entry))
                entry.insert(0,chosen["name"])
                root.update()
                self.assertTrue(any("Trader" in str(el.getvar(el.cget("textvariable"))) for el in widgets
                                    if isinstance(el,ttk.Label) and el.cget("textvariable")))
                self.assertEqual(app.rows,[])
                pop.destroy()
                self.assertTrue(app.refresh_pack())
                app.clear_rows()
                self.assertIsNone(app.last_price)
                self.assertTrue(app.price_review.instate(["disabled"]))
