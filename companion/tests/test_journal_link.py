"""Tk integration through native pairing controls. No game or exported source file."""
import copy
import gc
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import tkinter as tk
import unittest
import uuid
from unittest.mock import patch

from test_companion_ui import close_test_window
import buddy
import journal_link
import local_api

FIRST = "8b60710a-f999-4683-86f3-f83833b70957"
SECOND = "96d44968-584a-497f-9432-2c5bdcc754c4"


class Service:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.current = {"activeStreamId":None,"streams":[],"running":False,"codeExpiresAt":None,
                        "codeAttempt":None,"confirmedPair":None}
        self.started_on = None

    def start(self):
        self.current["running"] = True
        self.started_on = threading.get_ident()

    def stop(self):
        self.current["running"] = False
        self.clear_code()

    def status(self):
        with self.lock:
            return copy.deepcopy(self.current)

    def new_code(self, origin=None, *, site_code=None):
        self.current["codeAttempt"] = str(uuid.uuid4())
        self.current["codeExpiresAt"] = time.time()+300
        return "DEMO-SYNC"

    def clear_code(self):
        self.current.update(codeAttempt=None,codeExpiresAt=None)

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
            if self.current["codeAttempt"]:
                self.current["confirmedPair"] = {"attempt":self.current["codeAttempt"], "stream":sid}
            self.current.update(activeStreamId=sid,codeAttempt=None,codeExpiresAt=None)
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

    def select_file(self,app):
        manual = self.directory/"offline.json"
        manual.write_text(json.dumps({"schemaVersion":1,"profile":{"mode":"regular","name":"File"},
                                     "items":[{"id":"offline","name":"Saved"}]}))
        with patch.object(buddy.filedialog,"askopenfilename",return_value=str(manual)):
            app.choose_pack()
        self.assertIn("offline",app.items)
        return manual

    def real_server(self):
        # Only the clock and OS-selected port are controlled. Pair and profile
        # updates still go through the running HTTP handler and persistent store.
        self.clock = time.time()
        def service(directory):
            return local_api.LocalAPI(directory,clock=lambda:self.clock)
        for override in (patch.object(local_api,"PORT",0),patch.object(journal_link,"_service",side_effect=service)):
            override.start()
            self.addCleanup(override.stop)

    def send(self,link,method,path,body,token=None,origin=local_api.PRODUCTION_ORIGIN):
        headers = {"Content-Type":"application/json","Origin":origin}
        if token:
            headers["Authorization"] = "Bearer " + token
        connection = HTTPConnection("127.0.0.1",link.service.server.server_port,timeout=4)
        try:
            connection.request(method,"/api/v1/"+path,json.dumps(body),headers)
            response = connection.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status,200,result)
            return result
        finally:
            connection.close()

    def test_abandoned_expired_and_invalid_pair_attempts_restore_selected_file(self):
        self.real_server()
        root,app,link = self.launch()
        manual = self.select_file(app)
        for case in ("cancel","expire","abandon","invalid"):
            with self.subTest(case=case):
                link.button.invoke()
                if case=="invalid":
                    link.site.insert(0,"http://invalid.example")
                link.code_button.invoke()
                if case=="invalid":
                    self.wait(root,lambda:"HTTPS" in link.issue)
                else:
                    self.wait(root,lambda:bool(link.code))
                    self.assertIn("pendingJournalPair",app.config)
                    if case=="cancel":
                        link.cancel.invoke()
                    elif case=="expire":
                        self.clock += local_api.PAIR_TTL
                    if case!="abandon":
                        self.wait(root,lambda:not link.code)
                self.assertEqual(app.config["journalSource"],"file")
                self.close_link(link)
                root.withdraw()
                root,app,link = self.launch()
                self.assertEqual(app.config["pack_path"],str(manual))
                self.assertIn("offline",app.items)
                self.wait(root,lambda:"pendingJournalPair" not in app.config)
                self.assertEqual(app.pack_source,"file")

    def test_successful_pair_switches_from_file_even_when_quitting_before_ui_poll(self):
        self.real_server()
        root,app,link = self.launch()
        self.select_file(app)
        link.button.invoke()
        link.code_button.invoke()
        self.wait(root,lambda:bool(link.code))
        body = {"code":link.code,"streamId":FIRST,"mode":"pve","seasonId":None}
        result = self.send(link,"POST","pair",body)
        pack = {"schemaVersion":1,"profile":{"name":"Mira","mode":"pve","seasonId":None},
                "items":[{"id":"part","name":"Parts"}]}
        self.send(link,"PUT","profile",{"pack":pack,"baseRevision":0},result["token"])
        self.assertEqual(app.config["journalSource"],"file")
        self.close_link(link)
        root.withdraw()
        root,app,link = self.launch()
        self.wait(root,lambda:app.pack_source=="paired")
        self.assertEqual(app.pack["profile"]["name"],"Mira")
        self.assertEqual(app.config["journalSource"],"paired")
        self.assertNotIn("pendingJournalPair",app.config)
        self.select_file(app)
        link.button.invoke()
        link.code_button.invoke()
        self.wait(root,lambda:bool(link.code))
        link.cancel.invoke()
        self.wait(root,lambda:not link.code)
        self.assertEqual(app.pack_source,"file")
        origin = "https://journal.example.test"
        link.site.insert(0,origin + "/")
        link.site_code.insert(0,"abcd efgh-2345 67xy")
        link.site_code_button.invoke()
        self.wait(root,lambda:link.code=="ABCDEFGH234567XY")
        self.assertEqual(link.origin,origin)
        self.assertEqual(link.site_code.get(),"")
        self.assertEqual(app.pack_source,"file")
        result = self.send(link,"POST","pair",{**body,"streamId":SECOND,"code":link.code},origin=origin)
        self.send(link,"PUT","profile",{"pack":pack,"baseRevision":0},result["token"],origin=origin)
        self.wait(root,lambda:app.pack_source=="paired")
        self.assertEqual(link.applied,(SECOND,1))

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
        self.select_file(app)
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
