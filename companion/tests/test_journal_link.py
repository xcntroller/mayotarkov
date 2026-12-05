"""Tk integration through native pairing controls. No game or exported source file."""
import copy
import gc
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import tkinter as tk
import unittest
from unittest.mock import patch

from test_companion_ui import close_test_window
import buddy
import journal_link

FIRST = "8b60710a-f999-4683-86f3-f83833b70957"
SECOND = "96d44968-584a-497f-9432-2c5bdcc754c4"


class Service:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.current = {"activeStreamId":None,"streams":[],"running":False,"codeExpiresAt":None}
        self.started_on = None

    def start(self):
        self.current["running"] = True
        self.started_on = threading.get_ident()

    def stop(self):
        self.current["running"] = False

    def status(self):
        with self.lock:
            return copy.deepcopy(self.current)

    def new_code(self, origin=None):
        self.current["codeExpiresAt"] = time.time()+300
        return "DEMO-SYNC"

    def clear_code(self):
        self.current["codeExpiresAt"] = None

    def select_stream(self, sid):
        with self.lock:
            self.current["activeStreamId"] = sid

    def revoke(self, sid):
        with self.lock:
            self.current["streams"] = [s for s in self.current["streams"] if s["streamId"]!=sid]
            self.current["activeStreamId"] = None

    def profile_path(self, sid, revision=None):
        return self.path/(f"{sid}-{revision}.json")

    def publish(self,sid,name="Mira",mode="pve",revision=1,item="old",required=0):
        with self.lock:
            status = {"streamId":sid,"revision":revision,"profileName":name,"origin":"http://localhost:5173","mode":mode,
                      "seasonId":None,"eftProfile":None,"paired":True,"pendingBatches":0,"ackedBatches":0}
            pack = {"schemaVersion":1,"profile":{"name":name,"mode":mode,"seasonId":None},
                    "questLog":{"quests":{"aaa":"Signal"},"statuses":{"aaa":"active" if revision==1 else "completed"}},
                    "items":[{"id":item,"name":"Part","advice":{"reservationPlan":{
                        "now":{"hideoutNow":{"any":required,"total":required}},"all":{},"uses":[]}}}]}
            self.profile_path(sid,revision).write_text(json.dumps(pack),encoding="utf-8")
            self.current.update(activeStreamId=sid,codeExpiresAt=None)
            self.current["streams"] = [s for s in self.current["streams"] if s["streamId"]!=sid]+[status]


@unittest.skipUnless(os.name=="nt" or os.environ.get("DISPLAY"),"Tk desktop required")
class JournalLinkUI(unittest.TestCase):
    def setUp(self):
        gc.collect()
        self.addCleanup(gc.collect)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.server = Service(self.directory)
        for override in (patch.object(buddy,"USER_DIR",self.directory/"preferences"),patch.object(buddy,"LEGACY_DIR",self.directory/"old"),
                         patch.object(buddy.native,"Hotkeys"),patch.object(journal_link,"POLL_SECONDS",.035),
                         patch.object(journal_link,"_service",return_value=self.server)):
            override.start()
            self.addCleanup(override.stop)

    def launch(self):
        root = tk.Tk()
        self.addCleanup(close_test_window,root)
        app = buddy.Companion(root)
        self.addCleanup(self.close_link,app.journal_link)
        return root,app,app.journal_link

    @staticmethod
    def close_link(link):
        link.close()
        if link.thread:
            link.thread.join(3)

    def wait(self,root,check):
        deadline = time.monotonic()+7
        while not check() and time.monotonic()<deadline:
            root.update()
            time.sleep(.015)
        self.assertTrue(check())

    def pair(self,root,app,link):
        self.assertFalse(app.items)
        self.assertFalse(app.config["pack_path"])
        self.assertIsNone(self.server.started_on)
        link.button.invoke()
        link.site.insert(0,"http://localhost:5173")
        link.code_button.invoke()
        self.wait(root,lambda:link.code=="DEMO-SYNC")
        self.assertNotEqual(self.server.started_on,threading.get_ident())
        self.server.publish(FIRST)
        self.wait(root,lambda:app.pack_source=="paired")
        self.assertEqual(link.log_target(),(self.server,FIRST,1))
        self.assertEqual(app.log_sync.identity[1:3],("Mira","pve"))
        self.assertTrue(app.refresh_pack())

    def test_scanner_uses_new_journal_without_export_and_refreshes_idle_allocations(self):
        root,app,link = self.launch()
        self.pair(root,app,link)
        self.assertFalse(app.config["pack_path"])
        link.hide()
        app.rows = [{"itemId":"old","quantity":1,"foundInRaid":False,"method":"manual"}]
        app.include_future.set(False)
        app.draw_rows()
        self.assertEqual(app.table.item("old","values")[-1],"Sell 1")
        self.assertFalse(app.log_sync.watch)
        app.busy = True
        self.server.publish(FIRST,revision=2,required=1)
        self.wait(root,lambda:link.active_info["revision"]==2)
        self.assertEqual(app.pack["questLog"]["statuses"]["aaa"],"active")
        self.assertEqual(app.table.item("old","values")[-1],"Sell 1")
        app.busy = False
        modal = tk.Toplevel(root)
        modal.grab_set()
        link.poll()
        self.assertEqual(link.applied,(FIRST,1))
        modal.grab_release()
        modal.destroy()
        self.wait(root,lambda:link.applied==(FIRST,2))
        self.assertEqual(app.pack["questLog"]["statuses"]["aaa"],"completed")
        self.assertEqual(app.table.item("old","values")[-1],"Keep 1")
        self.server.publish(SECOND,"Other PMC","regular",item="new")
        self.wait(root,lambda:link.applied==(SECOND,1))
        self.assertFalse(app.rows)
        self.assertNotIn("old",app.items)
        self.assertEqual(app.log_sync.identity[1:3],("Other PMC","regular"))

    def test_restores_last_published_character_and_explicit_file_mode_and_unpair(self):
        root,app,link = self.launch()
        self.pair(root,app,link)
        self.close_link(link)
        root.withdraw()
        root,app,link = self.launch()
        self.wait(root,lambda:link.applied==(FIRST,1))
        self.assertFalse(app.config["pack_path"])
        manual = self.directory/"offline.json"
        manual.write_text(json.dumps({"schemaVersion":1,"profile":{"mode":"regular","name":"File"},
                                     "items":[{"id":"offline","name":"Saved"}]}))
        with patch.object(buddy.filedialog,"askopenfilename",return_value=str(manual)):
            app.choose_pack()
        self.assertEqual(app.pack_source,"file")
        self.assertIsNone(link.log_target())
        self.server.publish(FIRST,revision=2)
        self.wait(root,lambda:link.active_info["revision"]==2)
        self.assertIn("offline",app.items)
        link.button.invoke()
        link.use.invoke()
        self.wait(root,lambda:link.applied==(FIRST,2) and app.pack_source=="paired")
        with patch("journal_link.messagebox.askyesno",return_value=True):
            link.unlink.invoke()
        self.wait(root,lambda:link.active_info is None)
        self.assertFalse(app.items)
        self.assertIsNone(app.log_sync.identity)
        self.assertEqual(str(app.scan_button.cget("state")),"disabled")
