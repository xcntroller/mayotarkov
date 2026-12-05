"""Defensive checks for the scoped, consented squad sharing API."""

import http.client
import json
import secrets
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
        second = self.invite('Sawyer "É"')
        self.assertNotEqual(first["token"], second["token"])
        self.assertIsNone(first["receivedAt"])
        data = snapshot()
        receipt = self.call("PUT", PREFIX + "publish", data, token=first["token"])[1]
        previous = self.members()
        self.assertEqual(previous, [
            {"id":first["id"], "name":"Alex", "receivedAt":receipt["receivedAt"], "snapshot":data},
            {"id":second["id"], "name":'Sawyer "É"', "receivedAt":None, "snapshot":None},
        ])
        restored = Store(self.data)
        self.assertEqual(json.loads(restored.squad_members())["members"], previous)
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
        self.assertEqual(json.loads(self.server.store.squad_members()), {"roomName":None,"roomRevision":None, "members":[]})

    def room(self, name):
        return self.call("POST", PREFIX + "room", {"name":name}, owner=True)[1]

    def test_reusable_room_link_creates_independent_member_capabilities(self):
        self.assertIsNone(json.loads(self.server.store.squad_members())["roomName"])
        self.call("POST", PREFIX + "room", {"name":"Raid night"}, status=401)
        self.call("DELETE", PREFIX + "room/invite", status=401)
        room = self.room("Raid night")
        first_token, second_token = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        data = snapshot(name="Ash")
        first = {"invite":room["token"], "token":first_token, "snapshot":data}
        self.call("POST", PREFIX + "join", first, owner=True, status=403)
        self.call("POST", PREFIX + "join", first, origin="https://other.test", status=403)
        self.call("POST", PREFIX + "join", {**first, "token":room["token"]}, status=400)
        self.call("POST", PREFIX + "join", {**first, "snapshot":{**data,"private":"no"}}, status=400)
        self.assertEqual(self.members(), [])
        receipt = self.call("POST", PREFIX + "join", first)[1]
        self.assertEqual(self.call("POST", PREFIX + "join", first)[1], receipt)

        # New guests can use the exact same invitation and share v2 preparation.
        preparation = {
            "keys":[{"kind":"door","ids":["key1"],"note":"Access"}],
            "supplies":[{"kind":"bring","ids":["item1"],"label":"","count":2,
                         "unit":"units","unlisted":False,"rules":[]}],
            "equipment":[{"axis":"outfit","kits":[["item2"]]}],
        }
        raid = {"map":"Woods","objectives":[["q1","o1"]],
                "windows":[[0,24]],"preparation":preparation}
        second_data = snapshot(name="Birch",mode="regular",version=2,keyring=["key1"],raids=[raid])
        second = {"invite":room["token"], "token":second_token, "snapshot":second_data}
        for malformed in (
            {**second_data,"keyring":["key1","key1"]},
            {**second_data,"raids":[{**raid,"preparation":{**preparation,"private":"no"}}]},
            {**second_data,"raids":[{**raid,"preparation":{**preparation,
                "supplies":[{**preparation["supplies"][0],"count":-1}]}}]},
        ):
            with self.subTest(payload=malformed):
                self.call("POST", PREFIX + "join", {**second,"snapshot":malformed}, status=400)
        self.assertEqual(len(self.members()),1)
        other = self.call("POST", PREFIX + "join", second)[1]
        self.assertNotEqual(receipt["id"], other["id"])
        visible = self.call("GET", PREFIX + "members", owner=True)[1]
        self.assertEqual(visible, {"roomName":"Raid night","roomRevision":room["revision"],"members":[
            {"id":receipt["id"],"name":"Ash","snapshot":data,"receivedAt":receipt["receivedAt"]},
            {"id":other["id"],"name":"Birch","snapshot":second_data,"receivedAt":other["receivedAt"]},
        ]})
        self.assertFalse(any(secret in json.dumps(visible) for secret in (room["token"],first_token,second_token)))
        self.assertEqual(json.loads(Store(self.data).squad_members()), visible)
        with self.server.store.db() as db:
            self.assertEqual(db.execute("SELECT invite_digest FROM squad_room").fetchone()[0],credential(room["token"]))
            self.assertEqual(db.execute("SELECT token_digest FROM squad_members WHERE id=?",(receipt["id"],)).fetchone()[0],
                             credential(first_token))

        # Each member can publish only their own snapshot and in its original scope.
        self.call("PUT", PREFIX + "publish", data, token=room["token"], status=401)
        self.call("GET", PREFIX + "members", token=first_token, status=401)
        self.call("GET", "/api/v2/profile", token=first_token, status=401)
        self.call("DELETE", PREFIX + "members/" + other["id"], token=first_token, status=401)
        self.call("POST", PREFIX + "join", {**first, "snapshot":{**data,"mode":"regular"}}, status=409)
        self.call("POST", PREFIX + "join", {**first, "snapshot":{**data,"updatedAt":data["updatedAt"]-1}}, status=409)
        fresh = {**data,"completed":3,"updatedAt":data["updatedAt"]+1}
        self.call("PUT", PREFIX + "publish", fresh, token=first_token)
        self.assertEqual(self.members()[0]["snapshot"],fresh)
        self.assertEqual(self.members()[1]["snapshot"],second_data)

    def test_room_invite_rotation_revocation_and_owner_rotation(self):
        room = self.room("Our squad")
        data = snapshot()
        member = secrets.token_urlsafe(32)
        joined = {"invite":room["token"],"token":member,"snapshot":data}
        receipt = self.call("POST", PREFIX + "join", joined)[1]
        renamed = self.room("New name")
        self.assertNotEqual(room["token"], renamed["token"])
        new_auth = {**joined,"token":secrets.token_urlsafe(32)}
        self.call("POST", PREFIX + "join", new_auth, status=401)
        self.assertEqual(self.call("POST", PREFIX + "join", joined)[1], receipt)
        self.call("DELETE", PREFIX + "room/invite", owner=True)
        self.call("POST", PREFIX + "join", {**new_auth,"invite":renamed["token"]}, status=401)
        self.assertEqual(self.call("GET", PREFIX + "members", owner=True)[1]["roomName"],"New name")
        self.call("PUT", PREFIX + "publish", data, token=member)
        self.assertEqual(len(self.members()),1)
        latest = self.room("New name")
        self.server.store.owner_key(rotate=True)
        self.assertEqual(json.loads(self.server.store.squad_members()),{"roomName":"New name","roomRevision":None,"members":[]})
        self.call("POST", PREFIX + "join", {**new_auth,"invite":latest["token"]}, status=401)
        self.call("PUT", PREFIX + "publish", data, token=member, status=401)

    def test_room_link_and_individual_invites_share_capacity(self):
        room = self.room("Full squad")
        for index in range(SQUAD_MEMBER_LIMIT - 1):
            self.invite(f"Friend {index}")
        payload = {"invite":room["token"],"token":secrets.token_urlsafe(32),"snapshot":snapshot()}
        receipt = self.call("POST", PREFIX + "join", payload)[1]
        self.call("POST", PREFIX + "join", {**payload,"token":secrets.token_urlsafe(32)}, status=409)
        self.assertEqual(self.call("POST", PREFIX + "join", payload)[1], receipt)
        self.call("POST", PREFIX + "members", {"name":"Extra"}, owner=True, status=409)
        self.assertEqual(len(self.members()), SQUAD_MEMBER_LIMIT)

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
