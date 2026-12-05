"""Defensive checks for the scoped, consented squad sharing API."""

import http.client
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path

from server.app import Server
from server.store import Store, credential, SQUAD_MEMBER_LIMIT

ORIGIN = "https://journal.test"
PREFIX = "/api/v2/squad/"


def snapshot(**changes):
    return {
        "format": "mayotarkov-squad-progress",
        "version": 1,
        "name": "Friend",
        "mode": "pve",
        "seasonId": None,
        "updatedAt": int(time.time() * 1000),
        "completed": 2,
        "total": 8,
        "ready": [{"questId": "q1", "objectives": ["o1", "o2"]}],
        "raids": [
            {"map": "Woods", "objectives": [["q1", "o1"]], "windows": [[0, 6], [21, 24]]}
        ],
        **changes,
    }


class Squad(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        static = root / "public"
        static.mkdir()
        (static / "index.html").write_text("Mayotarkov")
        self.data = root / "store"
        self.server = Server(("127.0.0.1", 0), ORIGIN, static, self.data)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.cookie = None
        headers, _ = self.call("POST", "/api/v2/session", {"key": self.server.store.owner_key()})
        self.cookie = headers["Set-Cookie"].split(";")[0]

    def call(self, method, path, body=None, *, token=None, owner=False, status=200, origin=ORIGIN):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=10)
        try:
            headers = {"Host": "journal.test", "Origin": origin}
            if body is not None:
                headers["Content-Type"] = "application/json"
            if owner:
                headers["Cookie"] = self.cookie
            if token:
                headers["Authorization"] = "Bearer " + token
            conn.request(method, path, headers=headers, body=json.dumps(body) if body is not None else None)
            response = conn.getresponse()
            value = json.loads(response.read())
            self.assertEqual(response.status, status, value)
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return dict(response.getheaders()), value
        finally:
            conn.close()

    def invite(self, name):
        return self.call("POST", PREFIX + "members", {"name":name}, owner=True)[1]

    def members(self):
        return self.call("GET", PREFIX + "members", owner=True)[1]["members"]

    def test_guest_publication_is_strictly_scoped_and_survives_restart(self):
        first = self.invite("Alex")
        second = self.invite("Sawyer")
        self.assertNotEqual(first["token"], second["token"])
        self.assertIsNone(first["receivedAt"])
        data = snapshot()
        receipt = self.call("PUT", PREFIX + "publish", data, token=first["token"])[1]
        previous = self.members()
        self.assertEqual(previous, [
            {"id":first["id"], "name":"Alex", "receivedAt":receipt["receivedAt"], "snapshot":data},
            {"id":second["id"], "name":"Sawyer", "receivedAt":None, "snapshot":None},
        ])
        restored = Store(self.data)
        self.assertEqual(restored.squad_members()["members"], previous)
        with restored.db() as db:
            row = db.execute("SELECT token_digest FROM squad_members WHERE id=?", (first["id"],)).fetchone()
            self.assertEqual(row[0], credential(first["token"]))
        # Guest permissions cover publication only. Existing owner operations keep their own sign-in.
        self.call("GET", PREFIX + "members", token=first["token"], status=401)
        self.call("GET", "/api/v2/profile", token=first["token"], status=401)
        self.call("DELETE", PREFIX + "members/" + second["id"], token=first["token"], status=401)
        self.call("PUT", PREFIX + "publish", data, owner=True, status=401)
        # The browser's owner session must also block an otherwise valid guest invite.
        _, result = self.call(
            "PUT", PREFIX + "publish", data, owner=True, token=first["token"], status=403
        )
        self.assertEqual(result["error"], "owner_session")
        # Old owner cookies do not make guest access depend on host authentication.
        owner_cookie = self.cookie
        self.cookie = self.server.cookie + "=" + "A" * 43
        try:
            self.call("PUT", PREFIX + "publish", data, owner=True, token=first["token"])
        finally:
            self.cookie = owner_cookie
        self.call("PUT", PREFIX + "publish", data, token=first["token"], origin="https://other.test", status=403)
        self.assertEqual(self.members(), previous)
        self.call("DELETE", PREFIX + "publish", token=first["token"])
        self.assertEqual(self.members(), previous[1:])
        self.call("PUT", PREFIX + "publish", data, token=first["token"], status=401)
        self.call("DELETE", PREFIX + "members/" + second["id"], owner=True)
        self.assertEqual(self.members(), [])

    def test_validation_and_rotation_preserve_only_explicit_shared_fields(self):
        member = self.invite("Guest")
        token = member["token"]
        good = snapshot()
        self.call("PUT", PREFIX + "publish", good, token=token)
        before = self.members()
        invalid = [
            snapshot(extra="not shared"),
            snapshot(name="A\nB"),
            snapshot(name="A\x81B"),
            snapshot(name="invalid\ud800"),
            snapshot(completed=9),
            snapshot(completed=8),
            snapshot(seasonId="Kord"),
            snapshot(updatedAt=int(time.time() * 1000) + 360000),
            snapshot(ready=[{"questId":"q1", "objectives": ["o1"], "private": True}]),
            snapshot(ready=[{"questId":"constructor", "objectives": []}], raids=[]),
            snapshot(raids=[{"map":"Woods", "objectives":[["q1","missing"]], "windows":[[0,24]]}]),
            snapshot(raids=[{"map":"Woods", "objectives":[["q1","o1"]], "windows":[[0,6],[5,24]]}]),
            snapshot(raids=[{"map":"Woods", "objectives":[["q1","o1"]], "windows":[]}]),
        ]
        for data in invalid:
            with self.subTest(data=data):
                self.call("PUT", PREFIX + "publish", data, token=token, status=400)
        self.assertEqual(self.members(), before)
        self.server.store.owner_key(rotate=True)
        self.call("PUT", PREFIX + "publish", good, token=token, status=401)
        self.call("GET", PREFIX + "members", owner=True, status=401)
        self.assertEqual(self.server.store.squad_members(), {"members":[]})

    def test_invite_capacity(self):
        for i in range(SQUAD_MEMBER_LIMIT):
            self.invite(f"Friend {i}")
        self.call("POST", PREFIX + "members", {"name":"Extra"}, owner=True, status=409)

    def test_invitation_scope_and_out_of_order_publications(self):
        token = self.invite("Guest")["token"]
        good = snapshot(mode="seasonal", seasonId="UNTAR")
        receipt = self.call("PUT", PREFIX + "publish", good, token=token)[1]
        self.assertEqual(self.call("PUT", PREFIX + "publish", good, token=token)[1], receipt)
        before = self.members()
        for changed in (
            {"mode": "pve", "seasonId": None},
            {"seasonId": "Another"},
            {"updatedAt": good["updatedAt"] - 1, "completed": 1},
            {"completed": 1},
        ):
            with self.subTest(changed=changed):
                self.call("PUT", PREFIX + "publish", {**good, **changed}, token=token, status=409)
        self.assertEqual(self.members(), before)
        newer = {**good, "completed": 3, "updatedAt": good["updatedAt"] + 1}
        self.call("PUT", PREFIX + "publish", newer, token=token)
        self.assertEqual(self.members()[0]["snapshot"], newer)


if __name__ == "__main__":
    unittest.main()
