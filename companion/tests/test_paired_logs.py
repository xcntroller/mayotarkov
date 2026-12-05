"""Drive the native log review window with a paired, revision-fenced outbox."""
from datetime import datetime
import gc
import json
import os
from pathlib import Path
import tempfile
import threading
import time
import tkinter as tk
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import test_eft_log_watch as logs
from log_sync_window import LogSync
from quest_inbox import receipt_key


class Outbox:
    def __init__(self):
        self.rows = {}
        self.stream = "pve-stream"
        self.revision = 1
        self.acked = 0
        self.fail_send = False
        self.revisions = []

    def approved_events(self, stream, binding):
        assert threading.current_thread() is not threading.main_thread()
        if self.stream != stream:
            raise ValueError("The journal connection changed.")
        return list(self.rows.get((stream,binding["profile"]),{}).values())

    def approve(self, stream, binding, rows, *, expected_revision):
        assert threading.current_thread() is not threading.main_thread()
        self.revisions.append(expected_revision)
        if self.fail_send or stream != self.stream or expected_revision != self.revision:
            raise ValueError("The journal revision changed.")
        accepted = self.rows.setdefault((stream,binding["profile"]),{})
        before = len(accepted)
        accepted.update((receipt_key(r),dict(r)) for r in rows)
        return len(accepted)-before


@unittest.skipUnless(os.name == "nt" or os.environ.get("DISPLAY"), "A Tk desktop is required.")
class PairedLogs(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.folder = self.directory/"Logs"
        self.session = self.folder/logs.SESSION
        self.session.mkdir(parents=True)
        (self.session/"application.log").write_text(logs.mode(0)+logs.selection(1)+logs.selection(9,logs.SECOND))
        self.notifications = self.session/"notifications.log"
        self.notifications.write_text(logs.notification(3,logs.payload())+logs.notification(7,logs.payload(7,11,"failMessageText","43"*12)))
        self.service = Outbox()
        self.root = tk.Tk()
        self.controllers = []
        self.addCleanup(self.close_windows)
        self.settings = self.directory/"prefs.json"
        short_poll = patch("log_sync_window.POLL_SECONDS",.1)
        short_poll.start()
        self.addCleanup(short_poll.stop)
        self.start()

    def close_windows(self):
        while self.controllers:
            self.controllers.pop().close()
        self.root.update_idletasks()
        self.root.destroy()
        self.sync = self.app = self.link = self.root = None
        # Collect Tk widget cycles on their owning thread before a new I/O worker starts.
        gc.collect()

    def start(self):
        self.pack = {"profile":{"mode":"pve","name":"Character"},"questLog":{"quests":{logs.QUEST:"Signal"}}}
        cfg = json.loads(self.settings.read_text()) if self.settings.is_file() else {}
        self.link = SimpleNamespace(active_info={})
        self.link.log_target = lambda:self.target
        self.app = SimpleNamespace(root=self.root,pack=self.pack,config=cfg,busy=False,refresh_pack=lambda:True,
                                   status=tk.StringVar(self.root),journal_link=self.link)
        self.app.save_preferences = lambda:self.settings.write_text(json.dumps(self.app.config))
        self.sync = LogSync(self.app,self.directory/"private")
        self.controllers.append(self.sync)
        self.sync._now = lambda:(logs.BASE+500)*1000
        self.publish(self.service.stream,self.service.revision)

    def publish(self,stream,revision):
        self.service.stream, self.service.revision = stream, revision
        self.target = (self.service,stream,revision)
        self.link.active_info = {"streamId":stream,"pendingBatches":int(bool(self.service.rows) and not self.service.acked),
                                 "ackedBatches":self.service.acked}
        self.sync.attach(self.pack, str(self.directory/(stream+"-pack")))

    def wait(self,condition):
        end = time.monotonic()+10
        while not condition() and time.monotonic()<end:
            self.root.update()
            time.sleep(.025)
        self.assertTrue(condition(),self.sync.issue)

    def connect(self):
        self.sync.open()
        with patch("log_sync_window.filedialog.askdirectory",return_value=str(self.folder)):
            self.sync.folder_button.invoke()
        self.wait(lambda:len(self.sync.profiles)==2)
        self.assertIsNone(self.sync.chosen_profile())
        self.assertFalse(self.sync.inbox_button.winfo_ismapped())
        self.sync.profile_var.set(next(self.sync.profile_label(p) for p in self.sync.profiles if p["profile"]==logs.FIRST))
        self.sync.date_var.set(datetime.fromtimestamp(logs.BASE).date().isoformat())
        self.sync.watch_button.invoke()
        self.assertTrue(self.sync.watch)
        self.assertIsNone(self.sync.inbox)

    def test_partial_approval_restart_ack_and_independent_pairings(self):
        self.connect()
        self.wait(lambda:len(self.sync.pending)==2)
        self.assertEqual(self.service.rows,{})
        self.sync.table.selection_set(self.sync.table.get_children()[0])
        self.sync.selection_status()
        self.sync.send_button.invoke()
        key = self.service.stream,logs.FIRST
        self.wait(lambda:len(self.service.rows.get(key,{}))==1 and len(self.sync.pending)==1)
        self.assertEqual([r["status"] for r in self.service.rows[key].values()],["completed"])
        self.assertEqual(self.service.revisions,[1])
        self.service.acked = 1
        self.publish(self.service.stream,2)
        self.wait(lambda:len(self.sync.pending)==1)
        self.assertIn("1 acknowledged",self.sync.inbox_var.get())
        self.sync.close()
        self.notifications.unlink()
        self.start()
        self.assertTrue(self.sync.watch)
        self.wait(lambda:len(self.sync.pending)==1)
        self.assertEqual(self.sync.pending[0]["status"],"failed")

        self.publish("different-pair",1)
        self.assertFalse(self.sync.watch)
        self.connect()
        self.wait(lambda:self.sync.result is not None and "pairedPending" in self.sync.result)
        self.assertEqual(self.sync.pending,[])  # Rotated private receipts stay with the original pairing.
        self.sync.detach(forget=True)
        self.assertNotIn("different-pair",self.app.config["pairedLogConnections"])
        self.assertEqual(len(self.service.rows[key]),1)
        self.assertFalse(list(self.directory.glob("*quest-inbox*.json")))

    def test_revision_changed_in_browser_before_desktop_refresh_cannot_deliver(self):
        self.connect()
        self.wait(lambda:len(self.sync.pending)==2)
        self.service.revision = 2  # Browser published a change that the UI has not yet observed.
        self.sync.select_all()
        self.sync.send_button.invoke()
        self.wait(lambda:self.service.revisions==[1] and self.sync.approval is None)
        self.assertEqual(self.service.rows,{})
        self.assertEqual(len(self.sync.pending),2)
        self.publish(self.service.stream,2)
        self.wait(lambda:len(self.sync.pending)==2)
        self.sync.select_all()
        self.sync.send_button.invoke()
        self.wait(lambda:len(self.sync.pending)==0 and self.sync.approval is None)
        self.assertEqual(self.service.revisions,[1,2])
        self.assertEqual(len(self.service.rows[self.service.stream,logs.FIRST]),2)

    def test_new_character_during_approval_reread_does_not_send_old_receipts(self):
        self.connect()
        self.wait(lambda:len(self.sync.pending)==2)
        entered, release = threading.Event(), threading.Event()
        previous_read = self.service.approved_events
        def delayed(stream, binding):
            entered.set()
            if not release.wait(5):
                raise ValueError("Timed out in fixture.")
            return previous_read(stream,binding)
        with patch.object(self.service,"approved_events",side_effect=delayed):
            self.sync.select_all()
            self.sync.send_button.invoke()
            self.wait(entered.is_set)
            self.publish("new-character",1)
            release.set()
            self.wait(lambda:self.sync.job is None)
        self.assertEqual(self.service.revisions,[])
        self.assertEqual(self.service.rows,{})
        self.assertFalse(self.sync.watch)
        self.publish("pve-stream",1)
        self.wait(lambda:len(self.sync.pending)==2)
        self.assertTrue(self.sync.watch)
