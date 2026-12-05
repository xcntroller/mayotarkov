"""Exercise two independent journals and a scoped same-origin squad invitation."""
import json
import os
import re
import shutil
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root))
from server.app import Server
profile_key='tarkov-buddy.profile.v1'
quest='597a0b2986f77426d66c0633'
class SquadJourney(unittest.TestCase):
    def test_invited_friend_publishes_quest_progress_and_can_leave(self):
        with tempfile.TemporaryDirectory() as data:
            host=Server(('127.0.0.1',0),'http://127.0.0.1',root/'dist',Path(data))
            url=f'http://127.0.0.1:{host.server_port}'
            host.origin=url;host.host=url.removeprefix('http://')
            worker=threading.Thread(target=host.serve_forever,daemon=True);worker.start()
            try:
                with sync_playwright() as engine:
                    browser=engine.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),args=['--no-sandbox'])
                    def open_character(name,width,address=None,keys=None):
                        ctx=browser.new_context(viewport={'width':width,'height':820})
                        page=ctx.new_page()
                        page.route(re.compile(r'^https://'),lambda route:route.abort())
                        initial={'name':name,'level':25,'faction':'USEC','edition':'standard','activeQuests':[quest],'completedQuests':['5979f9ba86f7740f6c3fe9f2'],'ownedKeys':keys or [],'receivedQuestKeys':[quest]}
                        page.add_init_script(f"if (!localStorage.getItem({json.dumps(profile_key)})) localStorage.setItem({json.dumps(profile_key)}, {json.dumps(json.dumps(initial))});")
                        page.goto(address or url+'/#squad')
                        expect(page.get_by_role('heading',name='Squad',exact=True)).to_be_visible(timeout=20000)
                        return ctx,page
                    owner,op=open_character('Private owner name',1280)
                    op.get_by_role('button',name='Sign in to create a squad').click()
                    login=op.locator('[data-vault-login]')
                    login.get_by_label('Owner key').fill(host.store.owner_key())
                    login.get_by_role('button',name='Sign in to sync').click()
                    expect(op.locator('[data-vault-status]')).to_have_text('Saved on this device and your host.')
                    op.locator('[data-dismiss]').click()
                    expect(op.locator('[data-squad-room]')).to_be_visible(timeout=15000)
                    op.locator('[data-squad-room] input').fill('Raid friends')
                    op.get_by_role('button',name='Create squad').click()
                    code=op.locator('[data-squad-code]')
                    expect(code).to_be_visible(timeout=15000)
                    link=code.input_value()
                    token=link.split('join=')[1]
                    assert len(token)==43
                    key_id='5780cfa52459777dfb276eb1'
                    guest,gp=open_character('Private guest name',320,link,[key_id])
                    join=gp.locator('[data-squad-join]')
                    expect(join).to_be_visible(timeout=15000)
                    expect(join.locator('[name=code]')).to_have_count(0)
                    join.locator('[name=name]').fill('Friend alias')
                    join.locator('[name=consent]').check()
                    join.locator('[name=preparation]').check()
                    join.get_by_role('button',name='Join and share progress').click()
                    expect(gp.get_by_role('heading',name='Sharing your progress')).to_be_visible(timeout=20000)
                    # Wait for a confirmed first update.
                    expect(gp.get_by_text('Last confirmed update',exact=False)).to_be_visible(timeout=20000)
                    assert gp.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    assert 'join=' not in gp.url
                    second,sp=open_character('Private second name',320,link)
                    join2=sp.locator('[data-squad-join]')
                    expect(join2).to_be_visible(timeout=15000)
                    join2.locator('[name=name]').fill('Second friend')
                    join2.locator('[name=consent]').check()
                    join2.get_by_role('button',name='Join and share progress').click()
                    expect(sp.get_by_text('Last confirmed update',exact=False)).to_be_visible(timeout=20000)
                    # Guest credential is scoped to progress; journal stays local and private.
                    assert gp.evaluate("async()=> (await fetch('/api/v2/profile')).status")==401
                    op.get_by_role('button',name='Refresh progress').click()
                    friend=op.get_by_role('checkbox',name='Include Friend alias in raid')
                    expect(friend).to_be_enabled(timeout=20000)
                    friend.check()
                    op.get_by_role('checkbox',name='Include Second friend in raid').check()
                    expect(op.locator('.squad-comparison')).to_contain_text('common task')
                    expect(op.locator('.squad-map-list')).to_contain_text('Customs')
                    owner_snapshot=op.evaluate("async()=> (await (await fetch('/api/v2/squad/members')).json()).members")
                    record=owner_snapshot[0]
                    assert record['snapshot']['name']=='Friend alias'
                    assert record['snapshot']['version']==2 and key_id in record['snapshot']['keyring']
                    assert owner_snapshot[1]['snapshot']['version']==1 and 'keyring' not in owner_snapshot[1]['snapshot']
                    assert 'Private guest name' not in json.dumps(record) and token not in json.dumps(record)
                    op.goto(url+'/#quests/sweep')
                    expect(op.locator('[data-squad-sweep]')).to_contain_text('Customs',timeout=15000)
                    op.locator('[data-squad-sweep-map="Customs"]').click()
                    expect(op.locator('#sw-map')).to_have_text('Customs')
                    prep=op.locator('[data-squad-prep-map="Customs"]')
                    prep.locator('summary').first.click()
                    expect(prep).to_contain_text('Dorm room 220 key')
                    expect(prep).to_contain_text('Friend alias')
                    expect(prep).to_contain_text('Preparation not shared by Second friend')
                    expect(prep.get_by_role('button',name='Copy squad checklist')).to_be_visible()
                    # Guest progress changes in their own quest dossier. They keep their own mode/profile.
                    gp.goto(url+'/#quests/side?quest='+quest)
                    gp.locator('[data-complete="'+quest+'"]').click()
                    # Auto-publish is throttled. Wait for a normal real timer tick.
                    deadline=time.monotonic()+65
                    while time.monotonic()<deadline:
                        op.goto(url+'/#squad')
                        op.get_by_role('button',name='Refresh progress').click()
                        rec=op.evaluate("async()=> (await (await fetch('/api/v2/squad/members')).json()).members[0]")
                        if rec['snapshot']['completed']>record['snapshot']['completed']: break
                        op.wait_for_timeout(2500)
                    else: raise AssertionError('Guest completed quest did not reach hosted squad')
                    assert all(row['questId'] != quest for row in rec['snapshot']['ready'])
                    expect(op.locator('.squad-task-list')).not_to_contain_text('Chemical - Part 2',timeout=10000)
                    gp.goto(url+'/#squad')
                    gp.get_by_role('button',name='Leave squad').click()
                    expect(gp.get_by_role('button',name='Sign in to create a squad')).to_be_visible(timeout=15000)
                    transfer=gp.locator('[data-squad-transfer]')
                    transfer.locator('summary').click()
                    expect(transfer.get_by_label('Include raid preparation and my recorded keyring')).to_be_visible()
                    expect(transfer.get_by_label('Friend’s progress text')).to_be_visible()
                    assert gp.evaluate('document.documentElement.scrollWidth <= innerWidth')
                    sp.goto(url+'/#squad')
                    sp.get_by_role('button',name='Leave squad').click()
                    expect(sp.get_by_role('button',name='Sign in to create a squad')).to_be_visible(timeout=15000)
                    op.get_by_role('button',name='Refresh progress').click()
                    expect(op.get_by_text('No friend progress yet',exact=False)).to_be_visible(timeout=15000)
                    second.close();guest.close();owner.close();browser.close()
            finally:
                host.shutdown();host.server_close();worker.join()


if __name__ == '__main__':
    unittest.main(verbosity=2)
