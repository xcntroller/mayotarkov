"""Exercise the two real HTTP clients' contract against a temporary personal host."""

import http.client
import json
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from server.app import Server, site_origin

HOST = "journal.test"
ORIGIN = "https://" + HOST
PREFIX = "/api/v2"
SID = "095cc270-208e-4739-8afb-9153004f3d09"
EFT = "1" * 24
BACKUP = {
    "format": "mayotarkov-journal",
    "version": 1,
    "characters": {"pve": {"name": "Bear"}},
    "shopRewards": [],
}
PACK = {
    "schemaVersion": 1,
    "profile": {"mode": "pve", "name": "Bear", "seasonId": None},
    "items": [{"id": "bolt", "name": "Bolts"}],
}
EVENT = {"questId": "4" * 24, "status": "completed", "timeSource": "log", "time": 1500000000}
INBOX = {
    "kind": "mayotarkov.quest-inbox",
    "schemaVersion": 1,
    "mode": "pve",
    "seasonId": None,
    "profile": EFT,
    "events": [EVENT],
}


class Host(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.static = self.root / "public"
        self.static.mkdir()
        (self.static / "index.html").write_text("<h1>Mayotarkov</h1>")
        self.data = self.root / "store"
        self.start()
        self.addCleanup(self.stop)
        self.cookie = self.sign_in()

    def start(self):
        self.server = Server(("127.0.0.1", 0), ORIGIN, self.static, self.data)
        self.thread = threading.Thread(
            target=self.server.serve_forever, kwargs={"poll_interval": 0.02}
        )
        self.thread.start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, method, path, body=None, cookie=None, token=None, origin=None, host=HOST):
        c = http.client.HTTPConnection(*self.server.server_address, timeout=10)
        try:
            h = {"Host": host}
            if cookie:
                h["Cookie"] = cookie
            if token:
                h["Authorization"] = "Bearer " + token
            if origin:
                h["Origin"] = origin
            if body is not None:
                h["Content-Type"] = "application/json"
            c.request(
                method,
                path,
                headers=h,
                body=json.dumps(body).encode() if body is not None else None,
            )
            r = c.getresponse()
            payload = r.read()
            value = (
                json.loads(payload)
                if "application/json" in (r.getheader("Content-Type") or "")
                else payload
            )
            return r.status, dict(r.getheaders()), value
        finally:
            c.close()

    def sign_in(self):
        status, headers, _ = self.request(
            "POST", PREFIX + "/session", {"key": self.server.store.owner_key()}, origin=ORIGIN
        )
        self.assertEqual(status, 200)
        self.assertIn("Secure", headers["Set-Cookie"])
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", headers["Set-Cookie"])
        return headers["Set-Cookie"].split(";")[0]

    def browser(self, method, path, body=None, status=200):
        code, _, value = self.request(method, PREFIX + path, body, self.cookie, origin=ORIGIN)
        self.assertEqual(code, status, value)
        return value

    def device(self, token, method, path, body=None, status=200):
        code, _, value = self.request(method, PREFIX + path, body, token=token)
        self.assertEqual(code, status, value)
        return value

    def link(self, sid=SID, mode="pve", season=None):
        return self.browser("POST", "/links", {"streamId": sid, "mode": mode, "seasonId": season})[
            "code"
        ]

    def pair(self, code):
        return self.device(None, "POST", "/device/pair", {"code": code})["token"]

    def save(self, profile=BACKUP, base=0, status=200):
        return self.browser(
            "PUT",
            "/profile",
            {
                "baseRevision": base,
                "baseDigest": self.browser("GET", "/profile")["digest"],
                "profile": profile,
            },
            status,
        )

    def upload(self, pack=PACK, sid=SID, base=0, backup=1, status=200):
        return self.browser(
            "PUT",
            "/streams/" + sid + "/snapshot",
            {
                "baseRevision": base,
                "profileRevision": backup,
                "profileDigest": self.browser("GET", "/profile")["digest"],
                "pack": pack,
            },
            status,
        )

    def test_character_field_contract_preserves_host_revision_on_rejected_upload(self):
        samples = Path(__file__).resolve().parents[2] / "test/fixtures/profile-backup-cases.json"
        self.save()
        for sample in json.loads(samples.read_text(encoding="utf-8")):
            with self.subTest(sample["label"]):
                before = self.browser("GET", "/profile")
                candidate = {**BACKUP, "characters": {sample["scope"]: sample["character"]}}
                self.browser(
                    "PUT",
                    "/profile",
                    {
                        "baseRevision": before["revision"],
                        "baseDigest": before["digest"],
                        "profile": candidate,
                    },
                    200 if sample["valid"] else 400,
                )
                after = self.browser("GET", "/profile")
                if sample["valid"]:
                    self.assertEqual(after["profile"], candidate)
                else:
                    self.assertEqual(after, before)

    def test_backup_cas_previous_and_recovery(self):
        self.assertEqual(
            self.browser("GET", "/profile"), {"revision": 0, "digest": None, "profile": None}
        )
        saved = self.save()
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(
            self.browser("GET", "/profile?since=1&digest=" + saved["digest"]),
            {**saved, "unchanged": True},
        )
        self.assertEqual(self.browser("GET", "/profile?since=1&digest=old")["profile"], BACKUP)
        other = {**BACKUP, "characters": {"regular": {"name": "USEC"}}}
        self.save(other, status=409)
        self.assertEqual(self.save(other, base=1)["revision"], 2)
        self.assertEqual(self.save(other, base=1)["revision"], 2)
        self.assertEqual(self.browser("GET", "/profile/previous")["profile"], BACKUP)
        backup = self.root / "safe.sqlite3"
        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "server.app",
                "backup",
                "--data",
                str(self.data),
                "--output",
                str(backup),
            ],
            capture_output=True,
            check=False,
            timeout=10,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        with sqlite3.connect(backup) as copy:
            self.assertEqual(copy.execute("SELECT max(revision) FROM backups").fetchone()[0], 2)
        later = {**BACKUP, "characters": {"pve": {"name": "After backup"}}}
        offline = self.save(later, base=2)
        self.stop()
        backup.replace(self.data / "mayotarkov.sqlite3")
        self.start()
        self.assertEqual(self.browser("GET", "/profile")["profile"], other)
        restored = self.save(BACKUP, base=2)
        self.assertEqual(restored["revision"], offline["revision"])
        self.assertNotEqual(restored["digest"], offline["digest"])
        self.assertEqual(
            self.browser("GET", "/profile?since=3&digest=" + offline["digest"])["profile"], BACKUP
        )
        self.browser(
            "PUT",
            "/profile",
            {"baseRevision": 3, "baseDigest": offline["digest"], "profile": later},
            409,
        )

    def test_concurrent_profiles_keep_both_sides_of_conflict(self):
        self.save()

        def put(name):
            return self.request(
                "PUT",
                PREFIX + "/profile",
                {
                    "baseRevision": 1,
                    "baseDigest": self.browser("GET", "/profile")["digest"],
                    "profile": {**BACKUP, "characters": {"pve": {"name": name}}},
                },
                self.cookie,
                origin=ORIGIN,
            )[0]

        with ThreadPoolExecutor(2) as pool:
            statuses = list(pool.map(put, ["One", "Two"]))
        self.assertIn(200, statuses)
        self.assertTrue(any(x in (409, 429) for x in statuses))
        self.assertEqual(self.browser("GET", "/profile")["revision"], 2)
        self.assertEqual(self.browser("GET", "/profile/previous")["profile"], BACKUP)

    def test_same_revision_from_different_volume_cannot_replace_profile(self):
        saved = self.save()
        other = {**BACKUP, "characters": {"regular": {"name": "Other"}}}
        failure = self.browser(
            "PUT",
            "/profile",
            {"baseRevision": saved["revision"], "baseDigest": "0" * 64, "profile": other},
            409,
        )
        self.assertEqual(failure["error"], "revision_conflict")
        self.assertEqual(
            self.browser("GET", "/profile?since=1&digest=" + "0" * 64)["profile"], BACKUP
        )

    def test_code_rotation_and_separate_auth(self):
        first = self.link()
        second = self.link()
        self.device(None, "POST", "/device/pair", {"code": first}, 403)
        token = self.pair(second)
        self.device(None, "POST", "/device/pair", {"code": second}, 403)
        self.device(token, "GET", "/profile", status=401)
        self.assertEqual(self.browser("GET", "/streams/" + SID + "/state")["paired"], True)
        self.browser("GET", "/device/state", status=403)
        third = self.pair(self.link())
        self.device(token, "GET", "/device/state", status=401)
        self.device(third, "DELETE", "/device")
        self.device(third, "GET", "/device/state", status=401)
        self.assertFalse(self.browser("GET", "/streams/" + SID + "/state")["paired"])

    def test_character_scanner_and_approved_receipt_survive_restart(self):
        token = self.pair(self.link())
        self.save()
        self.upload()
        self.assertEqual(self.device(token, "GET", "/device/snapshot"), PACK)
        status, headers, _ = self.request("GET", PREFIX + "/device/snapshot", token=token)
        self.assertEqual((status, headers["X-Mayotarkov-Revision"]), (200, "1"))
        batch = {"id": str(uuid.uuid4()), "baseRevision": 1, "inbox": INBOX}
        self.assertFalse(self.device(token, "POST", "/device/batches", batch)["acked"])
        self.stop()
        self.start()
        state = self.browser("GET", "/streams/" + SID + "/state")
        self.assertEqual(state["eftProfile"], EFT)
        self.assertEqual(state["batches"], [{"id": batch["id"], "inbox": INBOX}])
        self.assertEqual(state["snapshotProfileRevision"], 1)
        self.upload({**PACK, "readOnly": True}, base=1)
        self.assertFalse(self.device(token, "POST", "/device/batches", batch)["acked"])
        self.save(
            {
                **BACKUP,
                "characters": {
                    "pve": {
                        "name": "Bear",
                        "companionStreamId": SID,
                        "companionReview": [{"id": batch["id"], "stream": SID, "settled": True}],
                    }
                },
            },
            base=1,
        )
        self.browser(
            "POST",
            "/streams/" + SID + "/ack",
            {
                "batchIds": [batch["id"]],
                "profileRevision": 2,
                "profileDigest": self.browser("GET", "/profile")["digest"],
            },
        )
        self.assertTrue(
            self.device(token, "POST", "/device/batches", {**batch, "baseRevision": 2})["acked"]
        )
        self.assertTrue(self.device(token, "GET", "/device/batches/" + batch["id"])["acked"])
        self.device(
            token,
            "POST",
            "/device/batches",
            {**batch, "inbox": {**INBOX, "events": [{**EVENT, "status": "failed"}]}},
            409,
        )
        self.device(
            token,
            "POST",
            "/device/batches",
            {**batch, "id": str(uuid.uuid4()), "baseRevision": 2},
            409,
        )

    def test_only_a_current_committed_marker_can_release_pending_payload(self):
        token = self.pair(self.link())
        self.save()
        self.upload()
        batch = {"id": str(uuid.uuid4()), "baseRevision": 1, "inbox": INBOX}
        self.device(token, "POST", "/device/batches", batch)
        seen = {
            **BACKUP,
            "characters": {
                "pve": {
                    "name": "Bear",
                    "companionStreamId": SID,
                    "companionReview": [{"id": batch["id"], "stream": SID, "inbox": INBOX}],
                }
            },
        }
        self.save(seen, base=1)
        second = self.sign_in()
        self.assertEqual(
            self.request(
                "PUT",
                PREFIX + "/profile",
                {
                    "baseRevision": 2,
                    "baseDigest": self.browser("GET", "/profile")["digest"],
                    "profile": BACKUP,
                },
                second,
                origin=ORIGIN,
            )[0],
            200,
        )
        stale = {"batchIds": [batch["id"]], "profileRevision": 2, "profileDigest": "0" * 64}
        self.assertEqual(
            self.browser("POST", "/streams/" + SID + "/ack", stale, 409)["error"],
            "profile_conflict",
        )
        self.assertEqual(
            self.browser(
                "POST",
                "/streams/" + SID + "/ack",
                {
                    **stale,
                    "profileRevision": 3,
                    "profileDigest": self.browser("GET", "/profile")["digest"],
                },
                409,
            )["error"],
            "ack_missing",
        )
        self.assertEqual(len(self.browser("GET", "/streams/" + SID + "/state")["batches"]), 1)
        self.save(seen, base=3)
        self.browser(
            "POST",
            "/streams/" + SID + "/ack",
            {
                **stale,
                "profileRevision": 4,
                "profileDigest": self.browser("GET", "/profile")["digest"],
            },
        )
        self.save(BACKUP, base=4)
        self.browser("POST", "/streams/" + SID + "/ack", stale)
        self.assertTrue(self.device(token, "GET", "/device/batches/" + batch["id"])["acked"])

    def test_device_isolation_and_fresh_pack_requirement(self):
        token = self.pair(self.link())
        self.save()
        self.upload()
        self.save({**BACKUP, "characters": {"pve": {"name": "New"}}}, base=1)
        self.assertEqual(self.upload(base=1, status=409)["error"], "profile_conflict")
        self.upload(base=1, backup=2)
        self.assertEqual(self.device(token, "GET", "/device/state")["snapshotProfileRevision"], 2)
        other = str(uuid.uuid4())
        second = self.pair(self.link(other, "regular"))
        self.upload(sid=other, backup=2, status=403)
        self.device(second, "GET", "/device/snapshot", status=404)
        batch = {"id": str(uuid.uuid4()), "baseRevision": 1, "inbox": INBOX}
        self.device(token, "POST", "/device/batches", batch)
        self.device(second, "GET", "/device/batches/" + batch["id"], status=404)
        self.browser("POST", "/streams/" + other + "/ack", {"batchIds": [batch["id"]]}, 400)
        self.device(
            token,
            "POST",
            "/device/batches",
            {**batch, "id": str(uuid.uuid4()), "inbox": {**INBOX, "profile": "a" * 24}},
            403,
        )
        self.assertEqual(self.device(second, "GET", "/device/state")["mode"], "regular")

    def test_safe_defaults_for_browser_sessions_and_static_files(self):
        self.assertEqual(self.request("GET", "/")[0], 200)
        self.assertIn("script-src 'self'", self.request("GET", "/")[1]["Content-Security-Policy"])
        self.assertEqual(self.request("GET", PREFIX + "/profile")[0], 401)
        self.assertEqual(
            self.request(
                "GET", PREFIX + "/profile", cookie=self.cookie, origin="https://other.example"
            )[0],
            403,
        )
        self.assertEqual(self.request("GET", PREFIX + "/status", host="other.example")[0], 403)
        self.assertEqual(self.request("GET", "/mayotarkov.sqlite3")[0], 404)
        deadline = self.link()
        self.server.store.clock = lambda: 4_000_000_000
        self.device(None, "POST", "/device/pair", {"code": deadline}, 403)
        self.assertFalse(
            self.request("GET", PREFIX + "/status", cookie=self.cookie)[2]["authenticated"]
        )
        self.assertEqual(site_origin("https://JOURNAL.test:443"), "https://journal.test")
        self.assertEqual(site_origin("http://[::1]:80"), "http://[::1]")
        for origin in (
            "http://journal.local",
            "https://journal.local/path",
            "https://user@example.com",
        ):
            with self.assertRaises(ValueError):
                site_origin(origin)

    def test_rotating_key_revokes_sessions_and_devices_without_losing_progress(self):
        old_key = self.server.store.owner_key()
        token = self.pair(self.link())
        self.save()
        self.server.store.owner_key(rotate=True)
        self.device(token, "GET", "/device/state", status=401)
        self.assertEqual(self.request("GET", PREFIX + "/profile", cookie=self.cookie)[0], 401)
        self.assertEqual(
            self.request("POST", PREFIX + "/session", {"key": old_key}, origin=ORIGIN)[0], 401
        )
        self.cookie = self.sign_in()
        self.assertEqual(self.browser("GET", "/profile")["profile"], BACKUP)

    def test_invalid_store_location_fails_before_creating_a_database(self):
        nested = self.static / "private"
        with self.assertRaises(ValueError):
            Server(("127.0.0.1", 0), ORIGIN, self.static, nested)
        self.assertFalse(nested.exists())

    def test_expired_season_cannot_accept_new_events(self):
        token = self.pair(self.link(mode="seasonal", season="s1"))
        self.save()
        pack = {
            **PACK,
            "profile": {**PACK["profile"], "mode": "seasonal", "seasonId": "s1"},
            "seasonEndsAt": "2025-01-01T00:00:00Z",
        }
        self.upload(pack)
        self.assertTrue(self.device(token, "GET", "/device/state")["readOnly"])
        self.device(
            token,
            "POST",
            "/device/batches",
            {
                "id": str(uuid.uuid4()),
                "baseRevision": 1,
                "inbox": {**INBOX, "mode": "seasonal", "seasonId": "s1"},
            },
            409,
        )


if __name__ == "__main__":
    unittest.main()
