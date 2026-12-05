"""Complete desktop flow from an appended EFT log to an approved portable inbox."""
from datetime import datetime
import json
import os
from pathlib import Path
import tempfile
import time
import tkinter as tk
import unittest
from unittest.mock import patch

import test_eft_log_watch as logs
from test_companion_ui import close_test_window
import buddy
from quest_inbox import pending_path


@unittest.skipUnless(os.name == "nt" or os.environ.get("DISPLAY"), "A Tk desktop or virtual display is required.")
class LogSyncWindow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        self.folder = self.path / "Logs"
        self.session = self.folder / logs.SESSION
        self.session.mkdir(parents=True)
        self.inbox = self.path / "mayotarkov-pve-quest-inbox.json"
        self.packfile = self.path/"Mira's character.json"
        self.pack = {"schemaVersion":1,"profile":{"mode":"pve","name":"Mira"},"questLog":{"quests":{logs.QUEST:"Signal"},"statuses":{logs.QUEST:"active"}},
                     "items":[{"id":"a","name":"Inventory item"}]}
        self.write_pack()
        (self.session/"application.log").write_text(logs.mode(0)+logs.selection(1)+logs.selection(10,logs.SECOND),encoding="utf-8")
        self.notifications = self.session/"notifications.log"
        self.notifications.write_text(logs.notification(3,logs.payload()),encoding="utf-8")
        for p in (patch.object(buddy,"USER_DIR",self.path/"preferences"),patch.object(buddy,"LEGACY_DIR",self.path/"old"),
                  patch.object(buddy.native,"Hotkeys"),patch("log_sync_window.POLL_SECONDS",.1),
                  patch.object(buddy.LogSync,"_now",return_value=(logs.BASE+450)*1000)):
            p.start(); self.addCleanup(p.stop)

    def write_pack(self):
        self.packfile.write_text(json.dumps(self.pack),encoding="utf8")

    def launch(self):
        root = tk.Tk()
        self.addCleanup(close_test_window,root)
        app = buddy.Companion(root)
        if not app.pack:
            with patch.object(buddy.filedialog,"askopenfilename",return_value=str(self.packfile)):
                app.choose_pack()
        self.assertEqual(app.log_sync.button.cget("state").__str__(),"normal")
        return root,app,app.log_sync

    def wait(self,root,predicate):
        deadline = time.monotonic()+12
        while not predicate() and time.monotonic()<deadline:
            root.update()
            time.sleep(.025)
        self.assertTrue(predicate())

    def connect(self,root,sync):
        sync.button.invoke()
        with patch("log_sync_window.filedialog.askdirectory",return_value=str(self.folder)):
            sync.folder_button.invoke()
        self.wait(root,lambda:len(sync.profiles)==2)
        with patch("log_sync_window.filedialog.asksaveasfilename",return_value=str(self.inbox)) as pick:
            sync.inbox_button.invoke()
            self.assertEqual(pick.call_args.kwargs["initialfile"],"mayotarkov-pve-quest-inbox.json")
        self.assertEqual(sync.chosen_profile(),None)
        sync.watch_button.invoke()
        self.assertFalse(self.inbox.exists())
        sync.profile_var.set(next(sync.profile_label(p) for p in sync.profiles if p["profile"]==logs.FIRST))
        sync.date_var.set(datetime.fromtimestamp(logs.BASE).date().isoformat())
        sync.watch_button.invoke()

    def test_tail_closed_window_review_selected_restart_and_character_boundary(self):
        root,app,sync = self.launch()
        original = self.packfile.read_bytes()
        self.connect(root,sync)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        self.assertEqual(len(sync.pending),1)
        first = sync.table.get_children()[0]
        self.assertEqual(sync.table.item(first,"values")[:2],("Signal","Accepted → Completed"))
        sync.window.geometry("630x480")
        sync.table.selection_set(first)
        root.update()
        self.assertTrue(sync.send_button.winfo_viewable())
        self.assertFalse(sync.send_button.instate(["disabled"]))
        self.assertEqual(sync.send_button.cget("text"),"Send 1 to journal")
        sync.hide()
        # One notification from the chosen character and one after an actual switch.
        with self.notifications.open("a",encoding="utf-8") as file:
            file.write(logs.notification(7,logs.payload(7,11,"failMessageText", "43"*12)))
            file.write(logs.notification(11,logs.payload(11,10,"description", "81"*12)))
        self.wait(root,lambda:len(sync.pending)==2)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        sync.open()
        sync.table.selection_set(sync.table.get_children()[0])
        root.update()
        sync.send_button.invoke()
        self.wait(root,lambda:len(json.loads(self.inbox.read_bytes())["events"])==1)
        sent = json.loads(self.inbox.read_bytes())
        self.assertEqual([e["status"] for e in sent["events"]],["completed"])
        self.assertEqual(sent["profile"],logs.FIRST)
        self.assertEqual(self.packfile.read_bytes(),original)
        # EFT may delete the session before the next companion launch.
        self.notifications.unlink()
        sync.close()
        root.withdraw()
        # Restore the same watch. Previously approved receipts never prompt twice.
        root2,app2,sync2 = self.launch()
        self.assertTrue(sync2.watch)
        self.wait(root2,lambda:len(sync2.pending)==1)
        self.assertEqual(sync2.pending[0]["status"],"failed")
        sync2.open()
        sync2.select_all()
        # A newer export explicitly binds the same journal name/path to another EFT character.
        self.pack["questLog"]["profile"] = logs.SECOND
        self.write_pack()
        sync2.send_button.invoke()
        self.wait(root2,lambda:not sync2.watch)
        self.assertFalse(sync2.watch)
        self.assertEqual(len(json.loads(self.inbox.read_bytes())["events"]),1)
        sync2.close()

    def test_numbered_renamed_export_recovers_rotated_receipt_from_verified_character(self):
        root,app,sync = self.launch()
        self.connect(root,sync)
        self.assertEqual(len(sync.pending),1)
        # First lose only application context; the notifications file can outlive it.
        (self.session/"application.log").unlink()
        self.wait(root,lambda:sync.result is not None and sync.result["unassigned"] == 1)
        self.assertEqual(len(sync.pending),1)
        self.notifications.unlink()
        self.wait(root,lambda:sync.result["files"] == 0)
        self.packfile = self.path/"mayotarkov-pve (4).json"
        self.pack["profile"]["name"] = "New callsign"
        self.pack["questLog"]["profile"] = logs.FIRST
        self.write_pack()
        with patch.object(buddy.filedialog,"askopenfilename",return_value=str(self.packfile)):
            app.choose_pack()
        self.assertTrue(sync.watch)
        self.wait(root,lambda:len(sync.pending)==1)
        self.assertEqual(sync.pending[0]["questId"],logs.QUEST)
        sync.open()
        sync.select_all()
        sync.send_button.invoke()
        self.wait(root,lambda:len(json.loads(self.inbox.read_bytes())["events"])==1)
        sync.close()

    def test_unbound_new_export_requires_explicit_prior_folder_and_character_selection(self):
        root,app,sync = self.launch()
        self.connect(root,sync)
        self.assertEqual(len(sync.pending),1)
        self.notifications.unlink()
        (self.session/"application.log").unlink()
        self.packfile = self.path/"Mira (2).json"
        self.write_pack()
        with patch.object(buddy.filedialog,"askopenfilename",return_value=str(self.packfile)):
            app.choose_pack()
        self.assertFalse(sync.watch)
        sync.open()
        with patch("log_sync_window.filedialog.askdirectory",return_value=str(self.folder)):
            sync.folder_button.invoke()
        self.wait(root,lambda:len(sync.profiles)==1)
        self.assertTrue(sync.profiles[0]["remembered"])
        self.assertIsNone(sync.chosen_profile())
        with patch("log_sync_window.filedialog.asksaveasfilename",return_value=str(self.inbox)):
            sync.inbox_button.invoke()
        sync.watch_button.invoke()
        self.assertFalse(sync.watch)
        sync.profile_var.set(sync.profile_label(sync.profiles[0]))
        sync.date_var.set(datetime.fromtimestamp(logs.BASE).date().isoformat())
        sync.watch_button.invoke()
        self.assertTrue(sync.watch)
        self.assertEqual(len(sync.pending),1)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        sync.close()

    def test_send_rechecks_catalog_conflict_and_private_file_errors(self):
        root,app,sync = self.launch()
        self.connect(root,sync)
        sync.select_all()
        self.pack["questLog"]["quests"] = {}
        self.write_pack()
        sync.send_button.invoke()
        self.wait(root,lambda:sync.approval is None)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        self.assertEqual(sync.pending,[])
        self.pack["questLog"]["quests"] = {logs.QUEST:"Signal"}
        self.write_pack()
        self.wait(root,lambda:len(sync.pending)==1)
        stored = pending_path(sync.directory,sync.folder,sync.binding)
        content = stored.read_bytes()
        sync.select_all()
        stored.write_text("{",encoding="utf-8")
        sync.send_button.invoke()
        self.wait(root,lambda:sync.approval is None)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        self.assertEqual(sync.pending,[])
        stored.write_bytes(content)
        self.wait(root,lambda:len(sync.pending)==1)
        sync.select_all()
        # The latest on-disk context changes before the next timer tick.
        (self.session/"application.log").write_text(logs.mode(0)+logs.selection(1)+logs.selection(1,logs.SECOND),encoding="utf-8")
        sync.send_button.invoke()
        self.wait(root,lambda:sync.approval is None)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        self.assertEqual(sync.pending,[])
        self.assertEqual(json.loads(stored.read_bytes())["events"],[])
        sync.close()

    def test_watch_does_not_replace_catalog_during_stash_scan_or_edit(self):
        root,app,sync = self.launch()
        self.connect(root,sync)
        sync.select_all()
        self.pack["profile"]["name"] = "Other operator"
        self.pack["items"] = [{"id":"b","name":"Other catalogue item"}]
        self.write_pack()
        app.busy = True
        sync.send()
        self.assertIsNone(sync.approval)
        # Drive the actual timer while a screenshot worker owns its original catalogue.
        def poll_once():
            if sync.timer is not None:
                root.after_cancel(sync.timer)
            sync.tick()
        poll_once()
        self.assertIn("a",app.items)
        app.busy = False
        modal = tk.Toplevel(root)
        modal.grab_set()
        poll_once()
        self.assertIn("a",app.items)
        modal.grab_release()
        modal.destroy()
        self.wait(root,lambda:"b" in app.items)
        self.assertFalse(sync.watch)
        self.assertEqual(json.loads(self.inbox.read_bytes())["events"],[])
        sync.close()
