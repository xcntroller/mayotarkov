import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from quest_inbox import KIND, PRIVATE_KIND, migrate_pending, pending_path, _exclusive, cutoff, make_binding, observation_id, reconcile_buffer, merge_approved, pending_events, read_inbox


class QuestInbox(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.file = Path(temp.name)/"inbox.json"
        self.binding = make_binding("pve",None,"ab"*12)
        self.sample = {"questId":"12"*12,"status":"completed","time":1800000000000,"timeSource":"message","eventId":"bc"*12}
        self.now = self.sample["time"] + 6000

    def test_only_selected_receipts_reach_portable_file_and_duplicates_are_idempotent(self):
        self.assertEqual(merge_approved(self.file,self.binding,[],create=True),0)
        events = [{**self.sample,**self.binding,"raw":"private"}, {**self.sample,**self.binding,"time":self.now+1},
                  {**self.sample,**self.binding,"profile":"cd"*12}, {**self.sample,**self.binding,"mode":"regular"}]
        pending = pending_events(events,self.binding,0,self.now,read_inbox(self.file,self.binding))
        self.assertEqual(pending,[self.sample])
        self.assertEqual(json.loads(self.file.read_bytes())["events"],[])
        self.assertEqual(merge_approved(self.file,self.binding,pending),1)
        self.assertEqual(json.loads(self.file.read_bytes()),{"kind":KIND,"schemaVersion":1,**self.binding,"events":[self.sample]})
        self.assertEqual(merge_approved(self.file,self.binding,pending),0)
        self.assertEqual(pending_events(events,self.binding,0,self.now,read_inbox(self.file,self.binding)),[])
        self.assertFalse(pending_events(events,self.binding,self.now,self.now,[]))
        self.assertFalse(pending_events(events,self.binding,0,self.now,[],{}))

    def test_other_character_export_corrupt_or_missing_inbox_never_replaced(self):
        for wrong in ({"schemaVersion":1,"profile":{"name":"Mira"},"items":[]},
                      {"schemaVersion":1,"kind":KIND,**self.binding,"mode":"regular","events":[]},
                      {"schemaVersion":1,"kind":KIND,**self.binding,"profile":"bd"*12,"events":[]},
                      {"schemaVersion":1,"kind":KIND,**self.binding,"events":[{"bad":True}]}):
            old = json.dumps(wrong).encode()
            self.file.write_bytes(old)
            with self.assertRaises(ValueError):
                merge_approved(self.file,self.binding,[self.sample])
            self.assertEqual(self.file.read_bytes(),old)
        self.file.unlink()
        with self.assertRaises(ValueError):
            merge_approved(self.file,self.binding,[self.sample])
        self.assertFalse(self.file.exists())

    def test_per_receipt_identity_cannot_be_erased_by_a_later_approved_merge(self):
        for mismatch in ({"mode":"regular"},{"profile":"cd"*12},{"seasonId":"expired"}):
            wrong = {**self.sample,**mismatch}
            document = {"schemaVersion":1,"kind":KIND,**self.binding,"events":[wrong]}
            old = json.dumps(document).encode()
            self.file.write_bytes(old)
            with self.assertRaises(ValueError):
                merge_approved(self.file,self.binding,[self.sample])
            self.assertEqual(self.file.read_bytes(),old)
            self.file.unlink()
            merge_approved(self.file,self.binding,[],create=True)
            before = self.file.read_bytes()
            with self.assertRaises(ValueError):
                merge_approved(self.file,self.binding,[wrong])
            self.assertEqual(self.file.read_bytes(),before)
        precise = {**self.sample,"profile":self.binding["profile"].upper(), "mode":"pve","seasonId":None}
        self.assertEqual(merge_approved(self.file,self.binding,[precise]),1)

    def test_atomic_retry_and_latest_file_merge_preserve_other_process_receipts(self):
        merge_approved(self.file,self.binding,[],create=True)
        other = {**self.sample,"questId":"76"*12,"eventId":"ad"*12}
        merge_approved(self.file,self.binding,[other])
        before = self.file.read_bytes()
        with _exclusive(self.file), self.assertRaises(OSError):
            merge_approved(self.file,self.binding,[self.sample])
        self.assertEqual(self.file.read_bytes(),before)
        with patch("quest_inbox.os.replace",side_effect=PermissionError("locked")), self.assertRaises(PermissionError):
            merge_approved(self.file,self.binding,[self.sample])
        self.assertEqual(self.file.read_bytes(),before)
        self.assertEqual(merge_approved(self.file,self.binding,[self.sample]),1)
        self.assertEqual(read_inbox(self.file,self.binding),[other,self.sample])

    def test_fallback_timestamp_replays_and_conflicts(self):
        fallback = {**self.sample,"timeSource":"log"}
        later = {**fallback,"time":fallback["time"]+2000}
        conflicting = {**fallback,"status":"failed"}
        events = [{**row,**self.binding} for row in (self.sample,fallback,later,conflicting)]
        result = pending_events(events,self.binding,0,self.now,[])
        self.assertCountEqual(result,[self.sample,fallback,conflicting])

    def test_rotated_source_survives_review_but_late_ambiguous_marker_retracts_it(self):
        cache = self.file.parent/"local"/"review.json"
        event = {**self.sample,**self.binding}
        observed = [observation_id(event)]
        def stage(rows,keys):
            return reconcile_buffer(cache,self.binding,{"events":rows,"observations":keys},0,self.now,[],None)
        self.assertEqual(stage([event],observed),[self.sample])
        with self.assertRaises(ValueError):
            read_inbox(cache,self.binding)  # The private review file cannot be imported as an approved inbox.
        self.assertEqual(stage([],[]),[self.sample])
        self.assertEqual(stage([],observed),[])
        self.assertEqual(stage([event],observed),[self.sample])
        self.assertEqual(stage([{**event,"profile":"fe"*12}],observed),[])
        self.assertEqual(stage([],[]),[])

    def test_renamed_export_queue_migration_and_narrowed_cutoff_or_catalog(self):
        root = self.file.parent
        folder = root/"Logs"
        scope = ["old character.json","Old callsign","pve",None]
        path = pending_path(root,folder,self.binding)
        old_scope = [*scope,os.path.normcase(str(folder.resolve())),self.binding["profile"]]
        old_path = path.with_name(hashlib.sha256(json.dumps(old_scope).encode()).hexdigest()+".json")
        old_path.parent.mkdir(exist_ok=True)
        old_path.write_text(json.dumps({"schemaVersion":1,"kind":PRIVATE_KIND,**self.binding,"events":[self.sample]}))
        migrate_pending(root,folder,self.binding,scope)
        self.assertFalse(old_path.exists())
        empty = {"events":[],"observations":[]}
        visible = lambda cutoff,names:reconcile_buffer(path,self.binding,empty,cutoff,self.now,[],names)
        self.assertEqual(visible(0,{}),[])
        self.assertEqual(visible(self.now,None),[])
        self.assertEqual(visible(0,{self.sample["questId"]:"Signal"}),[self.sample])
        for mode,season,profile,other in (("regular",None,self.binding["profile"],folder),
                ("pve",None,"ab"*11+"aa",folder),("seasonal","other",self.binding["profile"],folder),
                ("pve",None,self.binding["profile"],root/"OtherLogs")):
            self.assertNotEqual(path,pending_path(root,other,make_binding(mode,season,profile)))

    def test_cutoff_honors_real_season_boundary_dates_and_no_future(self):
        minimum = self.now - 200
        self.assertEqual(cutoff("2022-01-01",minimum,self.now),minimum)
        for day in ("2022-02-31","2022-13-01","2030-01-01","2022-1-2"):
            with self.assertRaises(ValueError):
                cutoff(day,0,self.now)
        with self.assertRaises(ValueError):
            make_binding("seasonal",None,"aa"*12)
        with self.assertRaises(ValueError):
            make_binding("pve","bb"*12,"aa"*12)
