"""Loopback pairing, durable transport and character isolation using the real HTTP handler."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from http.client import HTTPConnection
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import local_api
from companion_core import load_pack

ORIGIN = local_api.PRODUCTION_ORIGIN
DEV = "http://127.0.0.1:8000"
EFT, OTHER, QUEST = "ab"*12, "cd"*12, "12"*12


def pack(mode="pve",season=None):
    return {"schemaVersion":1,"profile":{"name":"Mira","mode":mode,"seasonId":season},
            "readOnly":False,"items":[{"id":"item","name":"Bandage","width":1,"height":1}],
            "questLog":{"quests":{QUEST:"Shortage"},"statuses":{}}}


def observation(index=1):
    return {"questId":QUEST,"time":1760000000000+index,"timeSource":"message","status":"completed"}


class LocalAPITest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.time = 1796472000.0
        self.api = local_api.LocalAPI(self.temp.name,clock=lambda:self.time)
        with patch.object(local_api,"PORT",0):
            self.api.start()
        self.port = self.api.server.server_port
        self.addCleanup(lambda: self.api.stop())

    def request(self,method,endpoint,body=None,token=None,origin=ORIGIN,headers=None):
        h = {"Origin":origin} if origin else {}
        if token:
            h["Authorization"]="Bearer "+token
        if body is not None:
            h["Content-Type"]="application/json"
            body=json.dumps(body).encode()
        h.update(headers or {})
        conn=HTTPConnection("127.0.0.1",self.port,timeout=5)
        try:
            conn.request(method,"/api/v1/"+endpoint,body,headers=h)
            response=conn.getresponse()
            raw=response.read()
            return response.status,dict(response.getheaders()),json.loads(raw) if raw else None
        finally:
            conn.close()

    def pair(self,mode="pve",season=None,origin=ORIGIN,sid=None):
        code=self.api.new_code(origin)
        sid=sid or str(uuid.uuid4())
        body={"code":code,"streamId":sid,"mode":mode,"seasonId":season}
        status,_,result=self.request("POST","pair",body,origin=origin)
        self.assertEqual(status,200,result)
        return sid,result["token"]

    def upload(self,token,content,base=0,origin=ORIGIN):
        return self.request("PUT","profile",{"pack":content,"baseRevision":base},token,origin)

    def test_exact_origins_hosts_preflight_and_one_time_codes(self):
        with self.assertRaises(ValueError):
            self.api.new_code("http://dev.localhost:3000")
        for value in ["null","http://127.0.0.1.example.org","https://127.0.0.1:65536","https://127.0.0.1/test",
                      "https://user@example.com", "https://127.0.0.1:123/"]:
            self.assertFalse(local_api.allowed_origin(value))
        opts={"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"Content-Type, Authorization",
              "Access-Control-Request-Private-Network":"true"}
        self.assertEqual(self.request("OPTIONS","pair",origin=DEV,headers=opts)[0],403)
        code=self.api.new_code(DEV)
        status,h,_=self.request("OPTIONS","pair",origin=DEV,headers=opts)
        self.assertEqual(status,204)
        self.assertEqual(h["Access-Control-Allow-Origin"],DEV)
        self.assertEqual(h["Access-Control-Allow-Private-Network"],"true")
        self.assertNotIn("Access-Control-Allow-Credentials",h)
        self.assertEqual(self.request("OPTIONS","pair",origin=DEV,headers={**opts,"Access-Control-Request-Headers":"Other"})[0],403)
        sid=str(uuid.uuid4())
        body={"code":code,"streamId":sid,"mode":"pve","seasonId":None}
        self.assertEqual(self.request("POST","pair",body,origin=ORIGIN)[0],403)
        self.assertEqual(self.request("POST","pair",body,origin=DEV,headers={"Host":"localhost:"+str(self.port)})[0],403)
        self.assertEqual(self.request("POST","pair",body,origin=DEV,headers={"Cookie":"session=sample"})[0],400)
        self.assertEqual(self.request("POST","pair",body,origin=DEV)[0],200)
        self.assertEqual(self.request("POST","pair",body,origin=DEV)[0],403)
        self.assertEqual(self.request("GET","state",origin=None)[0],403)
        self.assertEqual(self.request("GET","state")[0],401)
        self.assertEqual(self.request("GET","state?token=sample")[0],404)
        self.assertIsNone(self.api.status()["codeExpiresAt"])
        self.assertTrue(local_api.allowed_origin("https://[::1]:8080"))

    def test_explicit_localhost_development_origins_pair_and_ports_stay_isolated(self):
        for origin, other in [("http://localhost:3000","http://localhost:5173"),
                              ("http://localhost:5173","http://localhost:3000")]:
            sid,token=self.pair(origin=origin)
            self.assertEqual(self.upload(token,pack(),origin=origin)[0],200)
            status,headers,state=self.request("GET","state",token=token,origin=origin)
            self.assertEqual(status,200)
            self.assertEqual(headers["Access-Control-Allow-Origin"],origin)
            self.assertEqual(state["streamId"],sid)
            self.assertEqual(self.request("GET","state",token=token,origin=other)[0],403)
            self.assertEqual(self.request("GET","state",token=token,origin="http://127.0.0.1:3000")[0],403)
        self.assertFalse(local_api.allowed_origin("http://localhost.invalid:3000"))
        self.assertFalse(local_api.allowed_origin("http://sub.localhost:5173"))
        self.assertFalse(local_api.allowed_origin("http://localhost.:3000"))

    def test_explicit_https_site_code_enables_only_that_origin(self):
        site = "https://journal.example.test"
        other = "https://other.example.test"
        headers = {"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"Content-Type"}
        self.assertEqual(self.request("OPTIONS","pair",origin=site,headers=headers)[0],403)
        with self.assertRaises(ValueError):
            self.api.new_code(site,site_code="malformed")
        self.assertEqual(self.api.new_code(site,site_code="abcd efgh-2345 67xy\n"),"ABCDEFGH234567XY")
        self.assertEqual(self.request("OPTIONS","pair",origin=site,headers=headers)[0],204)
        self.assertEqual(self.request("OPTIONS","pair",origin=other,headers=headers)[0],403)
        body = {"code":"ABCDEFGH234567XY","streamId":str(uuid.uuid4()),"mode":"pve","seasonId":None}
        self.assertEqual(self.request("POST","pair",body,origin=other)[0],403)
        status,_,result = self.request("POST","pair",body,origin=site)
        self.assertEqual(status,200)
        token = result["token"]
        self.assertEqual(self.request("GET","state",token=token,origin=site)[0],200)
        self.assertEqual(self.request("GET","state",token=token,origin=other)[0],403)
        self.assertEqual(self.request("POST","pair",body,origin=site)[0],403)

    def test_limited_attempts_expiry_and_replacement(self):
        code=self.api.new_code()
        body={"streamId":str(uuid.uuid4()),"mode":"regular","seasonId":None,"code":"incorrect"}
        for _ in range(local_api.PAIR_ATTEMPTS):
            self.assertEqual(self.request("POST","pair",body)[0],403)
        self.assertEqual(self.request("POST","pair",{**body,"code":code})[0],403)
        code=self.api.new_code()
        self.time+=local_api.PAIR_TTL
        self.assertEqual(self.request("POST","pair",{**body,"code":code})[0],403)
        older=self.api.new_code()
        newer=self.api.new_code()
        self.assertEqual(self.request("POST","pair",{**body,"code":older})[0],403)
        self.assertEqual(self.request("POST","pair",{**body,"code":newer})[0],200)

    def test_atomic_profile_compare_and_swap_rejects_stale_tabs_and_malformed_revisions(self):
        sid,token=self.pair()
        initial=pack()
        self.assertEqual(self.upload(token,initial)[2],{"revision":1})
        self.assertEqual(self.upload(token,initial)[2],{"revision":1},"identical retry after a dropped response")
        path=self.api.profile_path(sid,1)
        self.assertEqual(load_pack(path)[0],initial)
        variants=[deepcopy(initial) for _ in range(2)]
        for idx,c in enumerate(variants):
            c["profile"]["name"]+=" "+str(idx)
        with ThreadPoolExecutor(2) as threads:
            results=list(threads.map(lambda c:self.upload(token,c,1),variants))
        self.assertCountEqual([r[0] for r in results],[200,409])
        self.assertEqual(next(r for r in results if r[0]==409)[2]["revision"],2)
        self.assertEqual(self.request("GET","state",token=token)[2]["revision"],2)
        self.assertEqual(load_pack(path)[0],initial)
        self.assertIsNone(self.api.profile_path(sid,3))
        self.assertEqual(self.upload(token,{**initial,"items":[{},{}]},2)[0],400)
        self.assertEqual(self.upload(token,initial,True)[0],400)
        self.assertEqual(self.upload(token,{**initial,"items":[initial["items"][0]]*2},2)[0],400)
        self.assertEqual(self.upload(token,pack("regular"),2)[0],403)
        self.assertEqual(self.upload(token,initial,1)[0],409)
        self.assertEqual(self.request("GET","state",token=token)[2]["revision"],2)

    def test_failed_install_keeps_prior_revision_and_has_no_partial_files(self):
        sid, token = self.pair()
        initial = pack()
        self.upload(token,initial)
        revised = deepcopy(initial)
        revised["profile"]["name"] = "Updated"
        with patch.object(local_api.os,"replace",side_effect=OSError("test write error")):
            self.assertEqual(self.upload(token,revised,1)[0],503)
        self.assertEqual(self.request("GET","state",token=token)[2]["revision"],1)
        path = self.api.profile_path(sid)
        self.assertEqual([p.name for p in path.parent.iterdir()],["1.json"])
        self.assertEqual(load_pack(path)[0],initial)
        self.assertEqual(self.upload(token,revised,1)[0],200)

    def test_authenticated_profile_requires_bounded_json_and_rejects_bad_nested_item_shapes(self):
        sid,token=self.pair()
        with patch.object(local_api,"PROFILE_LIMIT",100):
            self.assertEqual(self.upload(token,pack())[0],413)
        wrong=pack()
        wrong["items"][0]["advice"]={"sale":{"flea":"not an object"}}
        self.assertEqual(self.upload(token,wrong)[0],400)
        self.assertEqual(self.request("PUT","profile",{"pack":pack(),"baseRevision":0},token,
                                      headers={"Content-Type":"text/plain"})[0],415)
        self.assertIsNone(self.api.profile_path(sid))

    def test_pending_pages_advance_after_independent_acks(self):
        sid,token=self.pair()
        self.upload(token,pack())
        binding={"mode":"pve","seasonId":None,"profile":EFT}
        for n in range(12):
            self.api.approve(sid,binding,[observation(n)])
        first=self.request("GET","state",token=token)[2]["batches"]
        self.assertEqual(len(first),10)
        self.assertEqual(self.request("POST","ack",{"batchIds":[b["id"] for b in first]},token)[0],200)
        next_page=self.request("GET","state",token=token)[2]["batches"]
        self.assertEqual([b["inbox"]["events"][0]["time"] for b in next_page],
                         [observation(10)["time"],observation(11)["time"]])

    def test_stream_origin_mode_season_and_eft_identity_are_immutable(self):
        sid,token=self.pair()
        initial=pack()
        initial["questLog"]["profile"]=EFT
        self.assertEqual(self.upload(token,initial)[0],200)
        self.assertEqual(self.request("GET","state",token=token,origin=DEV)[0],403)
        newer=deepcopy(initial); newer["questLog"]["profile"]=OTHER
        self.assertEqual(self.upload(token,newer,1)[0],403)
        body={"streamId":sid,"code":self.api.new_code(),"mode":"regular","seasonId":None}
        self.assertEqual(self.request("POST","pair",body)[0],403)
        body.update(mode="pve",code=self.api.new_code(DEV))
        self.assertEqual(self.request("POST","pair",body,origin=DEV)[0],403)
        _,replacement=self.pair(sid=sid)
        self.assertEqual(self.request("GET","state",token=token)[0],401)
        self.assertEqual(self.request("GET","state",token=replacement)[2]["eftProfile"],EFT)
        seasonal,other=self.pair("seasonal","season-a",DEV)
        self.assertEqual(self.upload(other,pack("seasonal","season-b"),origin=DEV)[0],403)
        self.assertEqual(self.request("GET","state",token=other)[0],403)
        self.assertEqual(self.request("DELETE","pair",token=other,origin=DEV)[0],200)
        self.assertIsNone(self.api.profile_path(seasonal))
        self.assertEqual(self.request("GET","state",token=replacement)[0],200)

    def test_outbox_is_durable_and_acknowledgment_is_scoped_atomic_and_idempotent(self):
        sid,token=self.pair()
        self.upload(token,pack())
        binding={"mode":"pve","seasonId":None,"profile":EFT}
        events=[observation(i) for i in range(503)]
        self.assertEqual(self.api.approve(sid,binding,events,expected_revision=1),503)
        self.assertEqual(self.api.approve(sid,binding,events,expected_revision=1),0)
        state=self.request("GET","state",token=token)[2]
        self.assertEqual(state["eftProfile"],EFT)
        self.assertEqual([len(b["inbox"]["events"]) for b in state["batches"]],[500,3])
        self.assertEqual(state["batches"][0]["inbox"]["kind"],"mayotarkov.quest-inbox")
        ids=[b["id"] for b in state["batches"]]
        self.assertEqual(self.request("POST","ack",{"batchIds":[ids[0],str(uuid.uuid4())]},token)[0],400)
        self.assertEqual(len(self.request("GET","state",token=token)[2]["batches"]),2)
        other,other_token=self.pair()
        self.upload(other_token,pack())
        self.assertEqual(self.request("POST","ack",{"batchIds":ids},other_token)[0],400)
        with self.assertRaisesRegex(ValueError,"Select an active"):
            self.api.approve(sid,binding,[observation(700)])
        self.api.select_stream(sid)
        with self.assertRaisesRegex(ValueError,"different character"):
            self.api.approved_events(sid,{**binding,"profile":OTHER})
        with self.assertRaisesRegex(ValueError,"journal has changed"):
            self.api.approve(sid,binding,[observation(700)],expected_revision=0)
        with self.assertRaisesRegex(ValueError,"another journal"):
            self.api.approve(sid,binding,[observation(600),{**observation(601),"mode":"regular"}])
        self.assertEqual(self.request("POST","ack",{"batchIds":ids},token)[0],200)
        self.assertEqual(self.request("POST","ack",{"batchIds":ids},token)[0],200)
        self.assertEqual(self.request("GET","state",token=token)[2]["batches"],[])
        self.assertEqual(len(self.api.approved_events(sid,binding)),503)
        self.assertEqual(self.api.approve(sid,binding,events),0)
        self.assertEqual(next(s for s in self.api.status()["streams"] if s["streamId"]==sid)["ackedBatches"],2)

    def test_server_restart_keeps_tokens_immutable_profile_and_pending_receipts_until_revocation(self):
        sid,token=self.pair()
        self.assertEqual(self.upload(token,pack())[0],200)
        bind={"mode":"pve","seasonId":None,"profile":EFT}
        self.api.approve(sid,bind,[observation()])
        pending=self.request("GET","state",token=token)[2]
        with patch.object(local_api,"PORT",self.port):
            with self.assertRaises(OSError):
                local_api.LocalAPI(self.temp.name).start()
            self.api.stop()
            self.api=local_api.LocalAPI(self.temp.name,clock=lambda:self.time)
            self.api.start()
        self.assertEqual(self.request("GET","state",token=token)[2],pending)
        self.assertEqual(self.api.profile_path(sid,1).name,"1.json")
        self.api.revoke(sid)
        self.assertEqual(self.request("GET","state",token=token)[0],401)
        self.assertIsNone(self.api.profile_path(sid))
        _,new_token=self.pair(sid=sid)
        self.assertEqual(self.request("GET","state",token=new_token)[2]["batches"],pending["batches"])

    def test_archived_and_readonly_profiles_never_publish_or_ack_receipts(self):
        sid,token=self.pair("seasonal","kord")
        profile=pack("seasonal","kord"); profile["seasonEndsAt"]="2027-01-01T00:00:00Z"
        self.upload(token,profile)
        binding={"mode":"seasonal","seasonId":"kord","profile":EFT}
        self.api.approve(sid,binding,[observation()])
        batch=self.request("GET","state",token=token)[2]["batches"][0]["id"]
        self.assertEqual(self.upload(token,{**profile,"readOnly":True},1)[0],200)
        self.assertEqual(self.request("GET","state",token=token)[2]["batches"],[])
        self.assertEqual(self.request("POST","ack",{"batchIds":[batch]},token)[0],409)
        with self.assertRaises(ValueError):
            self.api.approve(sid,binding,[observation(2)])
        self.upload(token,profile,2)
        self.time=1800000000
        self.assertEqual(self.request("GET","state",token=token)[2]["batches"],[])
        with self.assertRaises(ValueError):
            self.api.approve(sid,binding,[observation(3)])


if __name__=="__main__":
    unittest.main()
