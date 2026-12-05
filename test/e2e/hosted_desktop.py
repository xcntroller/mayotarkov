"""Real hosted API, trusted test HTTPS and desktop pairing. Run with the companion
Python requirements installed, OpenSSL on PATH and a Tk display (or Xvfb).
"""
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import tkinter as tk
import unittest
from unittest.mock import patch
from urllib.request import build_opener, HTTPSHandler, ProxyHandler, Request
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT),str(ROOT/'companion')]
import buddy
import journal_link
from quest_inbox import make_binding
from server.app import Server


@contextmanager
def desktop():
    root = tk.Tk()
    app = buddy.Companion(root)
    try:
        yield root,app,app.journal_link
    finally:
        app.journal_link.close()
        if app.journal_link.thread:
            app.journal_link.thread.join(12)
        for callback in root.tk.splitlist(root.tk.call('after','info')):
            root.after_cancel(callback)
        root.destroy()


def wait_for(root,predicate):
    deadline = time.monotonic()+25
    while time.monotonic()<deadline:
        root.update()
        if predicate():
            return
        time.sleep(.05)
    raise AssertionError('The desktop did not reach its expected sync state.')


class HostedDesktop(unittest.TestCase):
    def test_owner_publishes_desktop_approves_and_both_recover(self):
        with ExitStack() as cleanup:
            temp = Path(cleanup.enter_context(tempfile.TemporaryDirectory()))
            web = temp/'public'
            web.mkdir()
            (web/'index.html').write_text('Mayotarkov')
            host = Server(('127.0.0.1',0),'https://127.0.0.1',web,temp/'host')
            cleanup.callback(host.server_close)
            address = f'https://127.0.0.1:{host.server_port}'
            host.origin,host.host = address,address.removeprefix('https://')
            key,cert = temp/'key.pem',temp/'cert.pem'
            subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-keyout',str(key),'-out',str(cert),'-days','1','-nodes',
                            '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],capture_output=True,check=True)
            tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            tls.load_cert_chain(cert,key)
            host.socket = tls.wrap_socket(host.socket,server_side=True)
            cleanup.enter_context(patch.dict(os.environ,SSL_CERT_FILE=str(cert)))
            thread = threading.Thread(target=host.serve_forever,daemon=True)
            thread.start()
            cleanup.callback(thread.join)
            cleanup.callback(host.shutdown)
            client = build_opener(ProxyHandler({}),HTTPSHandler(context=ssl.create_default_context(cafile=str(cert))))
            cookie = None

            def owner(method,route,body=None):
                data = None if body is None else json.dumps(body).encode()
                headers = {'Origin':address,'Content-Type':'application/json'}
                if cookie:
                    headers['Cookie'] = cookie
                req = Request(address+'/api/v2'+route,data,headers,method=method)
                with client.open(req,timeout=5) as response:
                    return json.load(response),response.headers

            cookie = owner('POST','/session',{'key':host.store.owner_key()})[1]['Set-Cookie'].split(';')[0]
            sid = str(uuid.uuid4())
            link = owner('POST','/links',dict(streamId=sid,mode='pve',seasonId=None))[0]
            character = {'name':'Mira','companionStreamId':sid}
            journal = {'format':'mayotarkov-journal','version':1,'characters':{'pve':character},'shopRewards':[]}
            saved = owner('PUT','/profile',{'baseRevision':0,'baseDigest':None,'profile':journal})[0]
            quest = '12'*12
            pack = {'schemaVersion':1,'profile':{'name':'Mira','mode':'pve'},'items':[{'id':'part','name':'Bolts'}],
                    'questLog':{'quests':{quest:'Fixture task'},'statuses':{}}}
            route = '/streams/'+sid
            owner('PUT',route+'/snapshot',{'baseRevision':0,'profileRevision':saved['revision'],
                                           'profileDigest':saved['digest'],'pack':pack})
            for setting in (patch.object(buddy,'USER_DIR',temp/'desktop'),patch.object(buddy,'LEGACY_DIR',temp/'legacy'),
                            patch.object(buddy.native,'Hotkeys'),patch.object(journal_link,'POLL_SECONDS',.05)):
                cleanup.enter_context(setting)
            with desktop() as (root,app,pair):
                pair.button.invoke()
                pair.host_url.insert(0,address)
                pair.host_code.insert(0,' '.join(link['code'][i:i+4] for i in range(0,16,4)))
                pair.host_button.invoke()
                wait_for(root,lambda:app.pack_source=='paired' and 'part' in app.items)
                service,local_sid,revision = pair.log_target()
                self.assertIsNone(service.server)
                event = dict(questId=quest,time=1760000000000,timeSource='message',status='completed')
                self.assertEqual(service.approve(local_sid,make_binding('pve',None,'ab'*12),[event],expected_revision=revision),1)
            # Cold-start the outbound client with its approved batch on disk.
            with desktop() as (root,app,pair):
                wait_for(root,lambda:app.pack_source=='paired' and 'part' in app.items)
                wait_for(root,lambda:len(owner('GET',route+'/state')[0]['batches'])==1)
                batch = owner('GET',route+'/state')[0]['batches'][0]
                self.assertEqual(batch['inbox']['events'],[event])
                # The web owner saves its journal before acknowledging the desktop. Both
                # the progress and its receipt must belong to this character and revision.
                character.update(completedQuests=[quest],questCompletedAt={quest:event['time']},
                                 questInboxProfile=batch['inbox']['profile'],
                                 companionReview=[{'id':batch['id'],'stream':sid,'settled':True}])
                saved = owner('PUT','/profile',{'baseRevision':saved['revision'],'baseDigest':saved['digest'],
                                               'profile':journal})[0]
                self.assertEqual(owner('GET','/profile')[0]['profile']['characters']['pve'],character)
                owner('POST',route+'/ack',{'batchIds':[batch['id']],'profileRevision':saved['revision'],
                                          'profileDigest':saved['digest']})
                wait_for(root,lambda:pair.active_info.get('ackedBatches')==1)
                self.assertFalse(owner('GET',route+'/state')[0]['batches'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
