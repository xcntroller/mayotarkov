"""Tk integration with real icon matching and a simulated Windows virtual desktop."""
import gc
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
    gc.collect()  # Finalize Tcl-backed widgets on the UI thread.


def descendants(widget):
    for child in widget.winfo_children():
        yield child
        yield from descendants(child)


@unittest.skipUnless(os.name == "nt" or os.environ.get("DISPLAY"), "A Tk desktop or virtual display is required.")
class StashReview(unittest.TestCase):
    def test_loot_priority_orders_scanned_allocations_and_value_then_restores_scan_order(self):
        stamp = "2026-12-01T10:00:00Z"
        entries = [dict(id=key,name=key,width=1,height=1,stackMaxSize=30,advice={
            "reserve":{"total":1,"any":1} if key == "needed" else {"total":0},
            "sale":{"caution":"","trader":{"net":value,"quotedAt":stamp}}})
            for key,value in (("cheap",10),("valuable",200),("needed",5))]
        with tempfile.TemporaryDirectory() as temp:
            root = tk.Tk()
            self.addCleanup(close_test_window,root)
            path = Path(temp)
            with patch.object(buddy,"USER_DIR",path),patch.object(buddy,"LEGACY_DIR",path/"old"),patch.object(buddy.native,"Hotkeys"):
                app = buddy.Companion(root)
                app.pack = {"profile":{"mode":"regular"}}
                app.items = {item["id"]:item for item in entries}
                app.include_future.set(False)
                app.rows = [dict(itemId=item["id"],quantity=3,foundInRaid=False) for item in entries]
                app.draw_rows()
                self.assertEqual(app.table.get_children(),("needed","valuable","cheap"))
                self.assertEqual(app.table.item("valuable","values")[2],"₽600")
                self.assertIn("Task / hideout reserve", app.detail.get("1.0","end"))
                app.sort_loot.set(False)
                app.change_loot_order()
                self.assertEqual(app.table.get_children(),("cheap","valuable","needed"))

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
            with (patch.object(buddy,"USER_DIR",path),patch.object(buddy,"LEGACY_DIR",path/"prior"),patch.object(buddy.native,"Hotkeys"),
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
                item_id = items[0]["id"]
                self.assertEqual(len(app.table.get_children()), 2)
                self.assertEqual([app.rows[i]["foundInRaid"] for i in bolts], [False, False])
                self.assertEqual(app.table.item(item_id,"values"), (items[0]["name"],"2","—","Sell 2"))
                # Doublets are reviewed individually. Editing one stack's origin preserves the other.
                for ordinal,origin in enumerate((1,2)):
                    app.table.selection_set(item_id)
                    app.review()
                    group_pop = root.grab_current()
                    group_widgets = list(descendants(group_pop))
                    stacks = next(el for el in group_widgets if isinstance(el,tk.Listbox))
                    stacks.selection_clear(0,"end")
                    stacks.selection_set(ordinal)
                    next(el for el in group_widgets if isinstance(el,ttk.Button)).invoke()
                    pop = root.grab_current()
                    children = list(descendants(pop))
                    count = next(el for el in children if isinstance(el,ttk.Entry) and el.cget("width")==7)
                    count.delete(0,"end")
                    count.insert(0,"1")
                    next(el for el in children if isinstance(el,ttk.Combobox)).current(origin)
                    next(el for el in children if isinstance(el,ttk.Button) and el.cget("text")=="Confirm item").invoke()
                app.table.selection_set(item_id)
                app.show_detail()
                self.assertIn("1 FiR · 1 ordinary",app.detail.get("1.0","end"))
                self.assertEqual(app.table.item(item_id,"values")[-1],"Keep 1, Sell 1")
                app.include_future.set(True)
                app.change_scope()
                self.assertEqual(app.table.item(item_id,"values")[-1],"Keep 2")
                root.update()
                x,y,w,h = app.table.bbox(item_id,"decision")
                app.table.event_generate("<ButtonPress-1>",x=x+w//2,y=y+h//2)
                app.table.event_generate("<ButtonRelease-1>",x=x+w//2,y=y+h//2)
                allocation = root.grab_current()
                area = next(el for el in descendants(allocation) if isinstance(el,tk.Text))
                self.assertIn("2 allocated of 2 required",area.get("1.0","end"))
                self.assertNotIn("older journal",area.get("1.0","end"))
                self.assertTrue(app.notice.winfo_ismapped())
                self.assertIn("reservation totals only",app.detail_notice.get())
                allocation.destroy()
                # A refreshed export at the same path retains reviewed inventory;
                # a separate file for the same name/mode is a different user's stash.
                packfile.write_text(packfile.read_text()+' ')
                self.assertTrue(app.refresh_pack())
                self.assertEqual(sum(bool(row.get("confirmed")) for row in app.rows),2)
                app.edit_item(bolts[0])
                pop=root.grab_current()
                next(el for el in descendants(pop) if isinstance(el,ttk.Button) and el.cget("text")=="Remove this stack").invoke()
                self.assertEqual(app.table.item(item_id,"values"), (items[0]["name"],"1","—","Keep 1"))
                self.assertEqual(app.groups[item_id]["holdings"]["ordinary"], 1)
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

    def test_refresh_retains_review_and_switches_from_summary_to_source_details(self):
        base = {"id":"a","name":"Bolts", "advice":{"reserve":{"total":1,"any":1},"all":{"total":1,"any":1}}}
        pack = {"schemaVersion":1,"profile":{"name":"Operator","mode":"pve"},"items":[base]}
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            prior, current = directory/"TarkovBuddy", directory/"Mayotarkov"
            prior.mkdir()
            export = directory/"before-name-change.json"
            export.write_text(json.dumps(pack))
            (prior/"settings.json").write_text(json.dumps({"pack_path":str(export),"cell_size":84}))
            root = tk.Tk()
            self.addCleanup(close_test_window,root)
            with patch.object(buddy,"USER_DIR",current),patch.object(buddy,"LEGACY_DIR",prior),patch.object(buddy.native,"Hotkeys"):
                app = buddy.Companion(root)
                root.update()
                self.assertEqual(app.config['cell_size'],84)
                self.assertEqual(app.detail_level,'summary')
                self.assertTrue(app.notice.winfo_ismapped())
                app.rows=[{"itemId":"a","quantity":2,"foundInRaid":True,"confirmed":True}]
                app.draw_rows()
                export.write_text('{')
                self.assertFalse(app.refresh_pack())
                self.assertEqual(app.rows[0]['quantity'],2)
                with patch.object(buddy.filedialog,"askopenfilename",return_value=str(directory/'missing.json')):
                    app.choose_pack()
                self.assertEqual(app.config['pack_path'],str(export))
                self.assertEqual(app.profile.get().split()[0],'Operator')
                pack['capabilities']={"reservationPlan":1}
                groups={"quests":{"total":2,"foundInRaid":2}}
                base['advice']['reservationPlan']={"now":groups,"all":groups,"uses":[
                    {"category":"quests","label":"Supplier","count":2,"fiR":"required","objective":"Hand over the items"}]}
                export.write_text(json.dumps(pack))
                self.assertTrue(app.refresh_pack())
                root.update()
                self.assertFalse(app.notice.winfo_ismapped())
                self.assertTrue(app.rows[0]['confirmed'])
                app.open_allocation()
                pop=root.grab_current()
                tabs=next(w for w in descendants(pop) if isinstance(w,ttk.Notebook))
                self.assertEqual([tabs.tab(t,'text') for t in tabs.tabs()],["Overview","Tasks"])
                tabs.select(1)
                text=next(w for w in descendants(tabs.nametowidget(tabs.select())) if isinstance(w,tk.Text)).get('1.0','end')
                for expected in ["Found in raid","Supplier · ×2","Hand over the items"]:
                    self.assertIn(expected,text)
                pop.destroy()
                app.save_preferences()
                self.assertEqual(json.loads((current/'settings.json').read_text())['pack_path'],str(export))
                self.assertTrue((prior/'settings.json').exists())

    def test_double_click_uses_the_row_under_the_pointer_and_scroll_preserves_view(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            root = tk.Tk()
            self.addCleanup(close_test_window,root)
            with patch.object(buddy,'USER_DIR',path), patch.object(buddy,'LEGACY_DIR',path/'old'), patch.object(buddy.native,'Hotkeys'):
                app = buddy.Companion(root)
                app.items = {str(i):{'id':str(i),'name':f'Item {i}'} for i in range(60)}
                app.rows = [{'itemId':key,'quantity':1,'foundInRaid':False} for key in app.items]
                app.draw_rows()
                root.update()
                tree = app.table
                x, y, width, height = tree.bbox('1', 'name')
                x, y = x+width//2, y+height//2
                def click(stamp):
                    tree.event_generate('<ButtonPress-1>', x=x, y=y, time=stamp)
                    tree.event_generate('<ButtonRelease-1>', x=x, y=y, time=stamp+5)
                    root.update()
                click(1000)
                tree.yview_scroll(14, 'units')
                root.update()
                visible = tree.identify_row(y)
                self.assertNotEqual(visible, '1')
                click(1120)
                self.assertIsNone(root.grab_current())
                # A price refresh keeps an off-screen selection and scroll offset.
                tree.selection_set('1')
                viewport = tree.yview()
                app.change_scope()
                root.update()
                self.assertEqual(tree.yview(), viewport)
                self.assertEqual(tree.identify_row(y), visible)
                click(2000)
                click(2100)
                pop = root.grab_current()
                self.assertEqual(pop.title(), f'Item {visible} · Allocation')
                pop.destroy()
                # A drag starting elsewhere or release in an empty area cannot open an old item.
                tree.event_generate('<ButtonPress-1>', x=x, y=y, time=3000)
                tree.event_generate('<ButtonRelease-1>', x=x, y=4, time=3010)
                root.update()
                self.assertIsNone(root.grab_current())

    def test_ambiguous_cursor_price_requires_an_explicit_variant_and_leaves_stash_alone(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            root = tk.Tk()
            self.addCleanup(close_test_window,root)
            with (patch.object(buddy,'USER_DIR',path), patch.object(buddy,'LEGACY_DIR',path/'old'),
                  patch.object(buddy.native,'Hotkeys'), patch.object(buddy.Companion,'toast') as toast):
                app = buddy.Companion(root)
                app.pack = {'profile':{'name':'Fixture','mode':'pve'}}
                app.items = {key:{'name':name,'id':key} for key,name in [('a','Tan A'),('b','Tan B')]}
                variant = {'name':'Tan','options':['a','b'],'bbox':[0,0,84,168],'quantity':1}
                diagnostic = {'variants':[variant], 'size':(100,190),'gridDetected':True,'pitch':84,'blank':False}
                app.finish_result([], (100,70), 2, diagnostic, None)
                self.assertIn('Choose variant', toast.call_args.args[0])
                app.price_review.invoke()
                pop=root.grab_current()
                choices=next(w for w in descendants(pop) if isinstance(w,tk.Listbox))
                self.assertEqual(list(choices.get(0,'end')), ['Tan A','Tan B'])
                self.assertEqual(choices.curselection(), ())
                choices.selection_set(1)
                choices.event_generate('<<ListboxSelect>>')
                root.update()
                self.assertEqual(app.rows, [])
                pop.destroy()
                recognized = [{"itemId":"a","score":.96},{"itemId":"b","score":.94}]
                app.finish_result(recognized,(100,70),2,{**diagnostic,"variants":[]},None)
                self.assertIn('2 possible matches',toast.call_args.args[0])
                self.assertIn('Quote date unverified',toast.call_args.args[1])
                app.price_review.invoke()
                pop = root.grab_current()
                choices = next(w for w in descendants(pop) if isinstance(w,tk.Listbox))
                self.assertEqual(list(choices.get(0,'end')), ['Tan A · Icon similarity 96%','Tan B · Icon similarity 94%'])
                self.assertEqual(choices.curselection(), ())
                pop.destroy()
                app.finish_result([], None, 2, diagnostic, None)
                self.assertEqual(app.rows, [])
                app.variant_button.invoke()
                pop=root.grab_current()
                choices=next(w for w in descendants(pop) if isinstance(w,tk.Listbox))
                choices.selection_set(1)
                next(w for w in descendants(pop) if isinstance(w,ttk.Button) and w.cget('text')=='Confirm item').invoke()
                self.assertEqual([(r['itemId'],r['quantity']) for r in app.rows], [('b',1)])
                self.assertEqual(app.variants, [])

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
            with (patch.object(buddy,"USER_DIR",path),patch.object(buddy,"LEGACY_DIR",path/"prior"),patch.object(buddy.native,"Hotkeys"),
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
