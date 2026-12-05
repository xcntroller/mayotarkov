"""Exercise the desktop transport over real HTTP with controlled host responses."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
import uuid

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from hosted_link import HostedLink,SiteError,request,site_url
from quest_inbox import make_binding
from test_local_api import EFT,OTHER,observation,pack


class Site(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def reply(self,status,data,revision=None):
        raw = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(raw)))
        if revision is not None:
            self.send_header('X-Mayotarkov-Revision',str(revision))
        self.end_headers()
        self.wfile.write(raw)

    def serve(self):
        host = self.server
        path = self.path.removeprefix('/api/v2')
        host.paths.append((self.command,path))
        payload = json.loads(self.rfile.read(int(self.headers['Content-Length']))) if self.headers.get('Content-Length') else {}
        if host.redirect:
            self.send_response(307)
            self.send_header('Location',host.redirect)
            self.end_headers()
        elif path == '/device/pair' and payload == {'code':'ABCDEFGHIJKL2345'}:
            self.reply(201,{'token':host.token,'streamId':host.stream,'mode':'pve','seasonId':None,'revision':host.revision})
        elif self.headers.get('Authorization')!='Bearer '+host.token:
            self.reply(401,{})
        elif host.offline:
            self.reply(503,{})
        elif path == '/device/state':
            self.reply(200,{'streamId':host.stream,'mode':host.mode,'seasonId':None,'revision':host.revision,'readOnly':False,'eftProfile':host.eft})
        elif path == '/device/snapshot':
            self.reply(200,host.pack,host.revision)
        elif path == '/device/batches':
            bid = payload['id']
            if payload['baseRevision']!=host.revision or (bid in host.inboxes and host.inboxes[bid]!=payload['inbox']):
                self.reply(409,{})
            else:
                host.inboxes[bid] = payload['inbox']
                if host.lose_response:
                    host.lose_response = False
                    self.reply(503,{})
                else:
                    self.reply(200,{'id':bid,'acked':bid in host.acked})
        elif path.startswith('/device/batches/'):
            bid = path.rsplit('/',1)[1]
            self.reply(200 if bid in host.inboxes else 404,{'id':bid,'acked':bid in host.acked})
        elif path=='/device' and self.command=='DELETE':
            host.token = 'revoked'
            self.reply(200,{'ok':True})
        else:
            self.reply(403,{})

    do_GET = do_POST = do_DELETE = serve


class HostedSync(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.host = host = ThreadingHTTPServer(('127.0.0.1',0),Site)
        self.url = 'http://127.0.0.1:'+str(host.server_port)
        host.stream,host.token,host.mode = str(uuid.uuid4()),'sample-token-'*4,'pve'
        host.redirect,host.offline,host.lose_response = None,False,False
        host.revision,host.pack,host.eft = 1,pack(),None
        host.paths,host.inboxes,host.acked = [],{},set()
        thread = threading.Thread(target=host.serve_forever,kwargs={'poll_interval':.02},daemon=True)
        thread.start()
        self.addCleanup(host.server_close)
        self.addCleanup(host.shutdown)
        self.clock = 1796472000.0
        self.restart()
        self.binding = make_binding('pve',None,EFT)

    def restart(self):
        self.link = HostedLink(self.directory,clock=lambda:self.clock)
        self.link.start()
        self.assertIsNone(self.link.server,'Hosted-only mode must not open a loopback listener.')
        self.addCleanup(self.link.stop)

    def pair(self):
        self.attempt = str(uuid.uuid4())
        self.sid = self.link.pair_host(self.url,'abcd efgh ijkl 2345',self.attempt)
        self.sync()
        self.assertEqual(self.link.status()['confirmedPair'],{'attempt':self.attempt,'stream':self.sid})

    def sync(self):
        self.clock += 180
        self.link.poll_host()

    def stream(self):
        return self.link.status()['streams'][0]

    def test_outbound_pairing_offline_approval_and_restart_catch_up(self):
        self.pair()
        self.assertEqual(self.stream()['profileName'],'Mira')
        if os.name=='nt':
            self.assertNotIn(self.host.token.encode(),self.link.database.read_bytes())
        self.assertEqual(self.stream()['origin'],self.url)
        self.assertEqual(self.host.paths.count(('GET','/device/snapshot')),1)
        self.sync()
        self.assertEqual(self.host.paths.count(('GET','/device/snapshot')),1)
        self.host.offline = True
        self.sync()
        self.assertTrue(self.link.profile_path(self.sid).is_file())
        self.assertTrue(self.stream()['hostIssue'])
        self.assertEqual(self.link.approve(self.sid,self.binding,[observation()],expected_revision=1),1)
        self.assertFalse(self.host.inboxes)
        self.restart()
        self.host.offline = False
        self.host.revision = 8
        self.host.pack['items'][0]['name'] = 'New price'
        self.host.lose_response = True
        self.sync()
        self.assertEqual(self.stream()['revision'],2)
        self.assertEqual(self.stream()['pendingBatches'],1)
        self.assertEqual(len(self.host.inboxes),1)
        bid = next(iter(self.host.inboxes))
        self.assertEqual(self.host.inboxes[bid]['events'],[observation()])
        self.host.acked.add(bid)
        self.restart()
        self.sync()
        self.assertEqual(len(self.host.inboxes),1)
        self.assertEqual((self.stream()['pendingBatches'],self.stream()['ackedBatches']),(0,1))
        self.assertEqual(self.link.approve(self.sid,self.binding,[observation()]),0)
        self.assertFalse(self.stream()['hostIssue'])

    def test_received_batch_is_polled_until_ack_and_rebound_host_is_rejected(self):
        self.pair()
        self.link.approve(self.sid,self.binding,[observation()])
        self.sync()
        self.sync()
        self.assertEqual(self.host.paths.count(('POST','/device/batches')),1)
        self.assertEqual(self.stream()['pendingBatches'],1)
        self.host.eft = OTHER
        self.host.acked.update(self.host.inboxes)
        self.sync()
        self.assertEqual(self.stream()['pendingBatches'],1)
        self.assertIn('another EFT',self.stream()['hostIssue'])
        self.host.eft = EFT
        self.sync()
        self.assertEqual(self.stream()['ackedBatches'],1)
        self.link.revoke(self.sid)
        self.assertFalse(self.stream()['paired'])
        self.assertIsNone(self.link.profile_path(self.sid))
        self.assertIn(('DELETE','/device'),self.host.paths)

    def test_offline_unpair_removes_local_access_and_explains_server_revocation(self):
        self.pair()
        self.host.offline = True
        self.link.revoke(self.sid)
        self.assertFalse(self.stream()['paired'])
        self.assertIn('revoke this device',self.stream()['hostIssue'])
        self.restart()
        self.assertFalse(self.stream()['paired'])
        self.assertIsNone(self.link.profile_path(self.sid))

    def test_expired_code_and_device_revocation_do_not_link_a_different_character(self):
        with self.assertRaises(SiteError):
            self.link.pair_host(self.url,'ZZZZ ZZZZ ZZZZ ZZZZ',str(uuid.uuid4()))
        self.assertFalse(self.link.status()['streams'])
        self.pair()
        self.host.mode='regular'
        self.sync()
        self.assertIn('does not match',self.stream()['hostIssue'])
        self.host.token = 'different-token'
        self.sync()
        self.assertFalse(self.stream()['paired'])
        self.assertIsNone(self.link.status()['activeStreamId'])

    def test_origin_and_transport_limits(self):
        self.assertEqual(site_url(' HTTPS://Example.COM:443/ '),'https://example.com')
        for value in ('http://pi.local','https://user:pwd@pi.local','https://pi.local/token','https://pi.local?key=x','http://[::1]:0','https://pi.local\ninternal'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                site_url(value)
        self.host.redirect = self.url+'/forwarded'
        with self.assertRaises(SiteError):
            request(self.url,'GET','/device/state',self.host.token)
        self.assertEqual(self.host.paths,[('GET','/device/state')])
        self.host.redirect = None
        with self.assertRaisesRegex(ValueError,'size limit'):
            request(self.url,'GET','/device/state',self.host.token,limit=4)
