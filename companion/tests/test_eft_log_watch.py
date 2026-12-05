"""Public-format EFT receipts on a real filesystem; no game, network or personal logs."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import eft_log_watch as reader
from quest_inbox import make_binding, reconcile_buffer


FIRST = "5a0000000000000000000001"
SECOND = "5a0000000000000000000002"
QUEST = "5b0000000000000000000001"
SESSION = "log_2026.09.11_12-00-00"
BASE = int(datetime(2026, 9, 11, 12, tzinfo=timezone.utc).timestamp())


def line(second, channel, body):
    return f"2026-09-11 12:00:{second:02d}.000 +00:00|1.1.5.0.47242|Info|{channel}|{body}\r\n"


def selection(second, profile=FIRST, action="CompleteSelectedProfile"):
    return line(second, "application", f"{action} ProfileId:{profile} AccountId:90000001")


def mode(second, name="Pve"):
    return line(second, "application", "Session mode: " + name)


def payload(second=3, stage=12, suffix="successMessageText", event_id=None):
    value = {"type":"new_message", "message":{"type":stage, "templateId":QUEST + " " + suffix}}
    if second is not None:
        value["message"]["dt"] = BASE + second
    if event_id:
        value["message"]["_id"] = event_id
    return value


def notification(second, entry):
    return line(second, "push-notifications", "Got notification | ChatMessageReceived") + json.dumps(entry, ensure_ascii=False) + "\r\n"


class EftLogWatch(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "Logs"
        self.session = self.root / SESSION
        self.session.mkdir(parents=True)
        self.watcher = reader.LogWatcher(self.root)

    def put(self, name, content, parent=None):
        file = (parent or self.session) / name
        file.write_bytes(content if isinstance(content, bytes) else content.encode())
        return file

    def test_scopes_valid_markers_and_typed_receipts_with_no_raw_private_fields(self):
        app = mode(0) + selection(1) + line(2, "application", "Lobby ProfileId:" + SECOND + " AccountId:90000002")
        self.put("2026.09.11_12-00-00 application_000.log", app)
        accepted = payload(2, 10, "description", "11"*12)
        failed = payload(None, 11, "0", "33"*12)
        invalid = [payload(stage=2), payload(stage=12, suffix="description"),
                   payload(stage=12, suffix="successMessageText " + FIRST + " 0"),
                   {"type":"other", "message":accepted["message"]}, {"message":None},
                   {"type":"new_message", "message":{"type":{}, "templateId":QUEST + " description"}}]
        completed = payload(3, event_id="22"*12)
        completed["message"].update(text="private secret", x="終 } [", items={"data":["irrelevant"]})
        self.put("push-notifications_000.log", "".join(notification(4, entry) for entry in [accepted, completed, *invalid]))
        backend = "WebSocketSharp - message received: NOTIFICATION " + FIRST + " new_message "
        self.put("backend_001.log", line(5, "backend", backend + json.dumps([completed, failed, {"message":completed["message"]}])))
        self.put("2026.09.10_12-00-00 notifications_000.log", notification(2, payload(2)))
        self.put("output_000.log", mode(0, "regular") + selection(1, SECOND))
        self.put("requests.log", notification(3, completed))
        result = self.watcher.scan()
        self.assertEqual((result["files"], result["sessions"], result["skipped"], result["unassigned"]), (3,1,0,0))
        self.assertEqual(result["events"], [
            dict(questId=QUEST, status="active", time=(BASE+2)*1000, observedAt=(BASE+4)*1000, mode="pve", profile=FIRST, eventId="11"*12, timeSource="message"),
            dict(questId=QUEST, status="completed", time=(BASE+3)*1000, observedAt=(BASE+4)*1000, mode="pve", profile=FIRST, eventId="22"*12, timeSource="message"),
            dict(questId=QUEST, status="failed", time=(BASE+5)*1000, mode="pve", profile=FIRST, eventId="33"*12, timeSource="log"),
        ])
        for private in ("AccountId", "90000001", "private secret", "templateId", "irrelevant"):
            self.assertNotIn(private, json.dumps(result))
        self.assertEqual(reader.LogWatcher(self.session).scan(), result)

    def test_partial_utf8_multiline_json_unchanged_files_rotation_and_truncation(self):
        self.put("application.log", mode(1) + selection(1))
        event = payload()
        event["message"]["text"] = "☃"
        padding = line(1, "notifications", "noise") * 4000
        data = (line(3, "notifications", "Got notification | new_message") + json.dumps(event, indent=2, ensure_ascii=False)).encode()
        cut = data.index("☃".encode()) + 1
        file = self.put("notifications_000.log", padding.encode() + data[:cut])
        self.assertEqual(self.watcher.scan()["events"], [])
        with patch.object(reader, "_parse", wraps=reader._parse) as parse:
            self.watcher.scan()
            self.assertEqual(parse.call_count, 0)
            with file.open("ab") as stream:
                stream.write(data[cut:] + b"\n2026-09-")
            self.assertEqual(len(self.watcher.scan()["events"]), 1)
            self.assertLess(parse.call_count, 4)
        file.rename(self.session / "notifications_001.log")
        self.put(file.name, notification(7, payload(None, 11, "failMessageText")))
        self.assertEqual([e["status"] for e in self.watcher.scan()["events"]], ["completed", "failed"])
        file.write_bytes(b"")
        self.assertEqual([e["status"] for e in self.watcher.scan()["events"]], ["completed"])
        (self.session / "notifications_001.log").unlink()
        self.assertEqual(self.watcher.scan()["events"], [])
        with file.open("ab") as stream:
            stream.write(notification(8, payload(8)).encode())
        self.assertEqual([e["time"] for e in self.watcher.scan()["events"]], [(BASE+8)*1000])

    def test_switches_prepare_collisions_and_cross_session_replays_never_change_owner(self):
        context = (mode(0, "Pvp") + selection(0) + selection(4, SECOND, "PrepareSelectedProfileLocally")
                   + mode(5, "PvpSeason") + selection(5, SECOND, "PrepareSelectedProfileLocally") + selection(5, SECOND)
                   + mode(7, "FutureMode"))
        self.put("application.log", context)
        rows = [notification(3, payload(3, event_id="12"*12)), notification(4, payload(None)),
                notification(6, payload(3, event_id="12"*12)), notification(6, payload(3, event_id="13"*12)),
                notification(6, payload(6, 10, "description")), notification(8, payload(8))]
        self.put("notifications.log", "".join(rows))
        result = self.watcher.scan()
        self.assertEqual([(e["status"], e["mode"], e["profile"]) for e in result["events"]],
                         [("completed","regular",FIRST), ("active","seasonal",SECOND)])
        self.assertEqual(result["unassigned"], 3)
        other = self.root / "log_2026.09.11_11-52-01"
        other.mkdir()
        self.put("application.log", mode(0, "pve") + selection(0, SECOND), other)
        self.put("notifications.log", notification(3, payload(3, event_id="12"*12)), other)
        self.assertEqual([e["status"] for e in self.watcher.scan()["events"]], ["active"])

    def test_combined_output_offset_and_incomplete_context(self):
        mirror = (mode(0).replace("|application|", "|output|application|") +
                  selection(1).replace("|application|", "|output|application|") +
                  "2026-09-11 14:00:05.2345000 +0200 742|NOTIFICATION|" + FIRST + "|ChatMessageReceived|" +
                  json.dumps([payload(None)]) + "\n")
        self.put("output.log", "\ufeff" + mirror)
        self.assertEqual(self.watcher.scan()["events"][0]["time"], (BASE + 5)*1000 + 234)
        self.put("application_000.log", mode(0, "pvp") + selection(1, SECOND))
        self.put("application_001.log", "x" * 2048)
        self.put("notifications.log", notification(5, payload(5)))
        with patch.object(reader, "MAX_FILE", 1024):
            self.assertTrue(all(e["mode"] == "pve" for e in self.watcher.scan()["events"]))
            (self.session / "output.log").unlink()
            partial = self.watcher.scan()
        self.assertEqual((partial["events"], partial["skipped"], partial["unassigned"]), ([], 1, 1))

    def test_bare_files_and_cross_session_without_context_are_not_combined(self):
        self.put("application.log", mode(0) + selection(1), self.root)
        self.put("notifications.log", notification(3, payload(3)), self.root)
        self.put("notifications.log", notification(4, payload(4)))
        before = self.watcher.scan()
        self.assertEqual((before["events"], before["unassigned"]), ([], 2))
        self.put("application.log", mode(0) + selection(1))
        self.assertEqual([e["time"] for e in self.watcher.scan()["events"]], [(BASE+4)*1000])
        alternate = self.root / "other private logs"
        alternate.mkdir()
        self.put("output.log", mode(0) + selection(1) + notification(2, payload(2)), alternate)
        self.assertEqual(self.watcher.scan()["files"], 4)

    def test_cold_missing_partial_and_conflicted_ownership_change_private_queue_only_on_evidence(self):
        binding = make_binding("pve",None,FIRST)
        cache = self.root.parent/"buffer"/"queue.json"
        now = (BASE+60)*1000
        self.put("notifications.log",notification(3,payload()))
        def update():
            return reconcile_buffer(cache,binding,self.watcher.scan(),0,now,[],None)
        def app(text):
            return self.put("application.log",text)
        app(mode(0)+selection(1))
        saved = update()
        self.assertEqual(len(saved),1)
        app(mode(0))
        self.assertEqual(update(),saved)
        app(selection(1))
        self.assertEqual(update(),saved)
        app(mode(0)+selection(1)).unlink()
        self.assertEqual(update(),saved)
        # A sharing error withholding an entire application file is equivalent to rotation.
        app(mode(0)+selection(1))
        open_log = reader._open_log
        def lock_app(path):
            if path.name == "application.log":
                raise PermissionError("locked by EFT")
            return open_log(path)
        with patch.object(reader,"_open_log",side_effect=lock_app):
            self.assertEqual(update(),saved)
        for disputed in (selection(1,SECOND), mode(0,"regular"), mode(0)+selection(1)+selection(1,SECOND),
                         mode(0)+selection(1,FIRST,"PrepareSelectedProfileLocally")):
            app(disputed)
            self.assertEqual(update(),[],disputed)
            app(mode(0)+selection(1))
            self.assertEqual(update(),saved)

    def test_game_can_rotate_while_watcher_holds_read_handle(self):
        target = self.put("notifications_000.log", notification(3, payload(3)))
        with reader._open_log(target) as old:
            target.rename(self.session / "notifications_001.log")
            self.put(target.name, notification(7, payload(None, 11, "failMessageText")))
            self.assertIn(b"successMessageText", old.read())
            self.put("application.log", mode(0) + selection(1))
            self.assertEqual([row["status"] for row in self.watcher.scan()["events"]], ["completed", "failed"])

    def test_active_file_can_grow_beyond_initial_read_limit_and_skip_an_oversized_line(self):
        self.put("application.log", mode(0) + selection(1))
        file = self.put("notifications.log", notification(2, payload(2)))
        self.watcher.scan()
        with patch.object(reader, "MAX_FILE", 600), patch.object(reader, "MAX_RECORD", 500):
            with file.open("ab") as stream:
                stream.write(line(3, "notifications", "irrelevant").rstrip().encode() + b"x"*8000)
            self.assertEqual(len(self.watcher.scan()["events"]), 1)
            with file.open("ab") as stream:
                stream.write(b"more of the same line\r\n" + notification(4, payload(4)).encode())
            with patch.object(reader, "SCAN_BUDGET", 600):
                self.assertEqual([e["time"] for e in self.watcher.scan()["events"]], [(BASE+2)*1000, (BASE+4)*1000])
            self.assertEqual(reader.LogWatcher(self.root).scan()["skipped"], 1)

    def test_equal_length_replacement_same_timestamp_is_reparsed(self):
        self.put("application.log", mode(0) + selection(1))
        target = self.put("notifications.log", notification(3, payload(3)))
        original_time = target.stat().st_mtime_ns
        self.watcher.scan()
        swapped = self.put("replacement.tmp", notification(9, payload(9)))
        os.utime(swapped, ns=(original_time, original_time))
        os.replace(swapped, target)
        self.assertEqual([e["time"] for e in self.watcher.scan()["events"]], [(BASE+9)*1000])


if __name__ == "__main__":
    unittest.main()
