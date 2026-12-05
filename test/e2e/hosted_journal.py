"""Run after npm run build with Chromium and Python Playwright installed."""
import asyncio
import json
import os
from pathlib import Path
import shutil
import socket
import sys
import tempfile
import threading
import time
import unittest
import uuid
from urllib.request import Request, urlopen

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from server.app import Server

PROFILE = 'tarkov-buddy.profile.v1'
FIRST = '5ae4495086f77443c122bc40'  # Sew it Good – Part 1
FOLLOW = '5ae4497b86f7744cf402ed00'


class HostedJournal(unittest.IsolatedAsyncioTestCase):
    async def test_migration_device_approval_and_cross_browser_recovery(self):
        data = tempfile.TemporaryDirectory()
        self.addCleanup(data.cleanup)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        origin = f'http://127.0.0.1:{port}'
        server = Server(('127.0.0.1', port), origin, ROOT/'dist', data.name)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        owner = server.store.owner_key()
        old = {'format':'mayotarkov-journal', 'version':1, 'characters':{
            'regular':{'name':'Field test', 'level':35, 'edition':'standard', 'faction':'USEC', 'activeQuests':[FIRST]},
            'pve':{'name':'Second character', 'level':18}}, 'shopRewards':['kord-pass-qbz']}
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--no-proxy-server'])
            async def visit():
                ctx = await browser.new_context()
                await ctx.route(lambda u:u.startswith(('https:','http:')) and not u.startswith(origin+'/'),lambda route:route.abort())
                page = await ctx.new_page()
                await page.goto(origin+'/#companion')
                await page.locator('[data-open-vault]').first.click()
                await expect(page.locator('[data-vault-login]')).to_be_visible(timeout=20000)
                return ctx,page
            first,page = await visit()
            await page.locator('[data-vault-file]').set_input_files({'name':'journal.json','mimeType':'application/json','buffer':json.dumps(old).encode()})
            await expect(page.locator('[data-vault-records]')).to_contain_text('Second character')
            self.assertIsNone(await page.evaluate('key=>localStorage.getItem(key)',PROFILE))
            await page.locator('[data-vault-restore]').click()
            await expect(page.locator('[data-vault-feedback]')).to_have_text('Journal restored.')
            await page.locator('[data-vault-login] input').fill(owner)
            await page.locator('[data-vault-login] button').click()
            await expect(page.locator('[data-vault-status]')).to_have_text('Saved on this device and your host.')
            corrupt = {**old, 'characters': {'pve': {'name':'Operator','level':80,'completedQuests':'invalid','completedObjectives':[]}}}
            await page.locator('[data-vault-file]').set_input_files({'name':'damaged.json','mimeType':'application/json','buffer':json.dumps(corrupt).encode()})
            await expect(page.locator('[data-vault-feedback]')).to_contain_text('Invalid level')
            await expect(page.locator('[data-vault-preview]')).to_be_hidden()
            self.assertEqual(await page.evaluate('key=>JSON.parse(localStorage.getItem(key)).level',PROFILE+'.pve'),18)
            async with page.expect_download() as downloaded:
                await page.locator('[data-vault-export]').click()
            archive = await downloaded.value
            self.assertEqual(json.loads((await archive.path()).read_text()),old)
            await page.locator('[data-dismiss]').click()
            await page.locator('[data-hc-code]').click()
            await expect(page.locator('[data-hc-issued]')).to_be_visible()
            code = (await page.locator('[data-hc-value]').inner_text()).replace(' ','')
            def request(path,body=None,token=''):
                headers={'Authorization':'Bearer '+token} if token else {}
                if body is not None: headers['Content-Type']='application/json'
                req=Request(origin+'/api/v2'+path,data=json.dumps(body).encode() if body is not None else None,headers=headers)
                with urlopen(req,timeout=10) as response: return json.load(response)
            grant = request('/device/pair',{'code':code})
            async def until(fn):
                for _ in range(160):
                    result=fn()
                    if result:return result
                    await asyncio.sleep(.2)
                self.fail('Timed out waiting for the hosted journal')
            state=lambda:request('/device/state',token=grant['token'])
            revision=await until(lambda:state()['revision'])
            pack=request('/device/snapshot',token=grant['token'])
            self.assertEqual(pack['profile']['name'],'Field test')
            self.assertGreater(len(pack['items']),1000)
            await first.close()
            batch=str(uuid.uuid4())
            payload={'id':batch,'baseRevision':revision,'inbox':{'kind':'mayotarkov.quest-inbox','schemaVersion':1,'mode':'regular','seasonId':None,'profile':'a'*24,
                      'events':[{'questId':FIRST,'status':'completed','time':int(time.time()*1000)-1500,'timeSource':'message','eventId':'b'*24}]}}
            self.assertFalse(request('/device/batches',payload,grant['token'])['acked'])
            # This browser has no local profile, owner session, or prior receipt history.
            second,page = await visit()
            await page.locator('[data-vault-login] input').fill(owner)
            await page.locator('[data-vault-login] button').click()
            await expect(page.locator('[data-vault-status]')).to_have_text('Saved on this device and your host.')
            self.assertEqual(await page.evaluate('key=>JSON.parse(localStorage.getItem(key)).level',PROFILE+'.pve'),18)
            await page.locator('[data-dismiss]').click()
            await page.goto(origin+'/#quests/side?quest='+FOLLOW)
            await until(lambda:request('/device/batches/'+batch,token=grant['token'])['acked'])
            await expect(page.locator('.q-dossier .q-status')).to_have_text('Available')
            remote=await page.evaluate("async()=> (await (await fetch('/api/v2/profile')).json()).profile")
            self.assertIn(FIRST,remote['characters']['regular']['completedQuests'])
            self.assertEqual(remote['characters']['pve']['level'],18)
            await second.close()
            await browser.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)
