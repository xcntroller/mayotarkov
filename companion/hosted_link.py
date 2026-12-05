"""Outbound journal sync. The active scanner cache and receipt ledger work offline."""
import ctypes
from ctypes import wintypes
import json
from http.client import HTTPConnection, HTTPSConnection, HTTPException
import os
import re
import ssl
import time
from urllib.parse import urlsplit
import uuid

from local_api import LocalAPI, PROFILE_LIMIT, scope, stream_id
from quest_inbox import KIND

SCHEMA = """
CREATE TABLE IF NOT EXISTS hosts (
    stream TEXT PRIMARY KEY, site TEXT NOT NULL, remote_id TEXT NOT NULL,
    credential BLOB, remote_revision INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS hosted_deliveries (
    batch TEXT PRIMARY KEY, checked REAL NOT NULL, received INTEGER NOT NULL);
"""


def site_url(value):
    value = value.strip()
    if len(value) > 1024 or not value.isascii() or any(ord(char) <= 32 or ord(char) == 127 for char in value):
        raise ValueError('Enter the HTTPS address of your Mayotarkov site.')
    parts = urlsplit(value)
    if (not parts.hostname or parts.path not in ('', '/') or parts.query or parts.fragment or parts.username is not None
            or parts.password is not None or not re.fullmatch(r'[a-zA-Z0-9.\[\]:-]+', parts.netloc)
            or parts.port == 0):
        raise ValueError('Use the site address without a path, login, query or fragment.')
    local = parts.hostname in ('localhost','127.0.0.1','::1')
    if parts.scheme != 'https' and not (local and parts.scheme == 'http'):
        raise ValueError('Use HTTPS for a hosted journal. HTTP is available only on this computer.')
    hostname = f'[{parts.hostname}]' if ':' in parts.hostname else parts.hostname
    suffix = f':{parts.port}' if parts.port and parts.port != (443 if parts.scheme=='https' else 80) else ''
    return f'{parts.scheme}://{hostname}{suffix}'


class SiteError(ValueError):
    def __init__(self,status,reason):
        super().__init__(reason)
        self.status = status


def request(site, method, route, token=None, body=None, limit=65536):
    """Direct connections never forward a bearer to a redirect or an HTTP proxy."""
    url = urlsplit(site_url(site))
    transport = HTTPSConnection if url.scheme == 'https' else HTTPConnection
    conn = transport(url.hostname, url.port, timeout=9)
    headers = {'Accept':'application/json','User-Agent':'Mayotarkov-Companion'}
    if token:
        headers['Authorization'] = 'Bearer '+token
    encoded = None
    if body is not None:
        encoded = json.dumps(body, separators=(',',':'),allow_nan=False).encode()
        headers['Content-Type'] = 'application/json'
    try:
        conn.request(method, '/api/v2'+route, body=encoded, headers=headers)
        reply = conn.getresponse()
        if reply.status != 200 and reply.status != 201:
            errors = {401:'The site revoked this device. Pair again with a new code.',
                      403:'The character or pairing code does not match the hosted journal.',
                      404:'The hosted journal has no record here yet.',
                      409:'The hosted journal changed or is archived. Pending approvals stay on this PC.',
                      429:'The host is busy. The companion will retry.'}
            raise SiteError(reply.status, errors.get(reply.status, f'The site returned HTTP {reply.status}.'))
        length = reply.getheader('Content-Length')
        if length and (not length.isdecimal() or len(length)>10 or int(length)>limit):
            raise ValueError('The hosted response exceeded its size limit.')
        payload = reply.read(limit+1)
        if len(payload)>limit:
            raise ValueError('The hosted response exceeded its size limit.')
        try:
            result = json.loads(payload.decode('utf-8'))
        except (ValueError,RecursionError) as err:
            raise ValueError('The site returned an unreadable journal response.') from err
        if not isinstance(result,dict):
            raise ValueError('The site returned an invalid journal response.')
        return result,reply.getheader('X-Mayotarkov-Revision')
    except ssl.SSLCertVerificationError as err:
        raise OSError('Windows could not verify the site certificate. Check the site address and trusted certificates.') from err
    except (HTTPException,OSError) as err:
        raise OSError('Could not reach the hosted journal. Your last scanner data and approved findings are saved.') from err
    finally:
        conn.close()


def protect(value, *, decrypt=False):
    # DPAPI binds the bearer to the current Windows user. On Unix the private
    # companion directory is mode 0700, and is also used for the integration tests.
    if os.name != 'nt':
        return value

    class Blob(ctypes.Structure):
        _fields_ = [('size',wintypes.DWORD),('data',ctypes.POINTER(ctypes.c_ubyte))]

    data = ctypes.create_string_buffer(value)
    source = Blob(len(value),ctypes.cast(data,ctypes.POINTER(ctypes.c_ubyte)))
    dest = Blob()
    crypt = ctypes.windll.crypt32
    method = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    if not method(ctypes.byref(source),None,None,None,None,1,ctypes.byref(dest)):
        raise OSError('Windows could not access the hosted device credential for this user.')
    try:
        return ctypes.string_at(dest.data,dest.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(dest.data,ctypes.c_void_p))


class HostedLink(LocalAPI):
    """Use a single native stream selector for hosted journals and legacy local ones."""
    def __init__(self,directory,*,fetch=request,clock=time.time):
        super().__init__(directory,clock=clock)
        if os.name != "nt":
            self.database.chmod(0o600)
        self.fetch = fetch
        self.next_poll = {}
        self.issues = {}
        self.failures = {}
        self.listener_issue = ""
        with self._db() as db:
            db.executescript(SCHEMA)

    def start(self):
        # Outbound mode does not need an incoming port. Resume it only for PCs
        # where a browser already has permission for the old loopback flow.
        with self._db() as db:
            legacy = db.execute("SELECT 1 FROM streams WHERE token_hash IS NOT NULL AND id NOT IN (SELECT stream FROM hosts) LIMIT 1").fetchone()
        if legacy:
            try:
                super().start()
            except OSError:
                # A legacy listener collision must not prevent connecting to the Pi.
                self.listener_issue = 'Same-PC pairing could not open its port. Close the other companion and request a new code.'

    def new_code(self,origin):
        super().start()
        self.listener_issue = ""
        return super().new_code(origin)

    def _can_approve(self,row):
        return row['origin'].startswith('hosted+') or super()._can_approve(row)

    def status(self):
        state = super().status()
        state['listenerIssue'] = self.listener_issue
        for stream in state['streams']:
            if stream['origin'].startswith('hosted+'):
                stream['origin'] = stream['origin'][7:]
                stream['hosted'] = True
                stream['hostIssue'] = self.issues.get(stream['streamId'],'')
        return state

    def pair_host(self,site,code,attempt):
        site = site_url(site)
        code = re.sub(r'[\s-]', '', code, flags=re.ASCII).upper() if isinstance(code,str) and len(code) <= 80 and code.isascii() else ''
        if not re.fullmatch(r'[A-Z2-7]{16}',code):
            raise ValueError('Enter the one-time device code from the hosted journal.')
        result,_ = self.fetch(site,'POST','/device/pair',body={'code':code})
        remote = stream_id(result.get('streamId'))
        mode,season = result.get('mode'),result.get('seasonId')
        scope(mode,season)
        secret = result.get('token')
        if not isinstance(secret,str) or not re.fullmatch(r'[a-zA-Z0-9._~-]{24,256}',secret):
            raise ValueError('The host returned an invalid device credential.')
        credential = protect(secret.encode('ascii'))
        sid = str(uuid.uuid5(uuid.NAMESPACE_URL,site+'/streams/'+remote))
        with self.lock,self._db(True) as db:
            existing = db.execute('SELECT origin,mode,season FROM streams WHERE id=?',(sid,)).fetchone()
            if existing and tuple(existing) != ('hosted+'+site,mode,season):
                raise ValueError('The host changed this journal’s character. Choose a separate journal.')
            # The sentinel cannot equal a SHA256 browser bearer digest. Only the
            # outbound worker can act on this stream, even on a localhost test site.
            db.execute('''INSERT INTO streams(id,origin,mode,season,token_hash) VALUES(?,?,?,?,?)
                       ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash''',(sid,'hosted+'+site,mode,season,'hosted:'+sid))
            db.execute('''INSERT INTO hosts(stream,site,remote_id,credential) VALUES(?,?,?,?)
                       ON CONFLICT(stream) DO UPDATE SET credential=excluded.credential, remote_revision=0''',(sid,site,remote,credential))
            db.execute('INSERT OR REPLACE INTO selection(id,stream) VALUES(1,?)',(sid,))
            db.execute('INSERT OR REPLACE INTO last_pair(id,attempt,stream) VALUES(1,?,?)',(attempt,sid))
        self.next_poll.pop(sid,None)
        self.issues.pop(sid,None)
        self.failures.pop(sid,None)
        return sid

    def _forget(self,sid):
        with self.lock,self._db(True) as db:
            self._revoke(db,sid)
            db.execute('UPDATE hosts SET credential=NULL WHERE stream=?',(sid,))

    def revoke(self,sid):
        with self._db() as db:
            host = db.execute('SELECT * FROM hosts WHERE stream=? AND credential IS NOT NULL',(sid,)).fetchone()
        if not host:
            return super().revoke(sid)
        try:
            self.fetch(host['site'],'DELETE','/device',self._token(host))
        except (ValueError,OSError) as err:
            if not isinstance(err,SiteError) or err.status!=401:
                self.issues[sid] = 'Disconnected on this PC. Open the hosted journal and revoke this device there as well.'
        self._forget(sid)

    @staticmethod
    def _token(host):
        try:
            token = protect(host['credential'],decrypt=True).decode('ascii')
        except UnicodeError as err:
            raise ValueError('Reconnect the hosted device to replace its unreadable credential.') from err
        if not re.fullmatch(r'[a-zA-Z0-9._~-]{24,256}',token):
            raise ValueError('Reconnect the hosted device to replace its invalid credential.')
        return token

    def _deliver(self,host,token,revision,writable):
        sid = host['stream']
        with self._db() as db:
            batches = db.execute('''SELECT b.id,b.eft,d.received FROM batches b LEFT JOIN hosted_deliveries d ON d.batch=b.id
                WHERE b.stream=? AND b.acked=0 ORDER BY COALESCE(d.checked,0),b.ordinal LIMIT 4''',(sid,)).fetchall()
        for batch in batches:
            bid = batch['id']
            received = bool(batch['received'])
            if received or not writable:
                try:
                    result,_ = self.fetch(host['site'],'GET','/device/batches/'+bid,token)
                except SiteError as err:
                    if err.status != 404:
                        raise
                    received = False
                    result = None
            else:
                result = None
            if result is None and writable:
                with self._db() as db:
                    events = [json.loads(row[0]) for row in db.execute('SELECT payload FROM receipts WHERE stream=? AND batch=? ORDER BY rowid',(sid,bid))]
                inbox = dict(kind=KIND,schemaVersion=1,mode=host['mode'],seasonId=host['season'],profile=batch['eft'],events=events)
                result,_ = self.fetch(host['site'],'POST','/device/batches',token,{'id':bid,'baseRevision':revision,'inbox':inbox})
            if result is not None:
                if result.get('id')!=bid or type(result.get('acked')) is not bool:
                    raise ValueError('The site returned an invalid batch acknowledgment.')
                received = True
            with self.lock,self._db(True) as db:
                if result and result['acked']:
                    db.execute('UPDATE batches SET acked=1 WHERE stream=? AND id=?',(sid,bid))
                    db.execute('DELETE FROM hosted_deliveries WHERE batch=?',(bid,))
                else:
                    db.execute('INSERT OR REPLACE INTO hosted_deliveries(batch,checked,received) VALUES(?,?,?)',(bid,self.clock(),int(received)))

    def _sync_host(self,host):
        sid,site = host['stream'],host['site']
        token = self._token(host)
        state,_ = self.fetch(site,'GET','/device/state',token)
        if (state.get('streamId'),state.get('mode'),state.get('seasonId')) != (host['remote_id'],host['mode'],host['season']):
            raise ValueError('The hosted character does not match this paired journal.')
        remote_eft = state.get('eftProfile')
        if remote_eft and host['eft'] and remote_eft!=host['eft']:
            raise ValueError('The host is bound to another EFT character. Check the selected journal.')
        rev = state.get('revision')
        if type(rev) is not int or rev < host['remote_revision'] or rev < 0:
            raise ValueError('The host returned an earlier or invalid revision. Re-pair after restoring a host backup.')
        if rev and (rev != host['remote_revision'] or not self.profile_path(sid)):
            pack,header = self.fetch(site,'GET','/device/snapshot',token,limit=PROFILE_LIMIT)
            if not header or not re.fullmatch(r'[1-9][0-9]{0,15}',header) or int(header)<rev:
                raise ValueError('The hosted snapshot changed while downloading. Retrying shortly.')
            rev = int(header)
            # Reuse the local validator, scope guard, atomic write and pruning.
            # Reapplying an identical snapshot after a crash reuses the same cache revision.
            self._save_pack({'baseRevision':host['revision'],'pack':pack},lambda db:self._connected(db,sid))
            with self.lock,self._db(True) as db:
                db.execute('UPDATE hosts SET remote_revision=? WHERE stream=?',(rev,sid))
        self._deliver(host,token,rev,rev>0 and state.get('readOnly') is False)

    def poll_host(self):
        with self._db() as db:
            active = self._selected(db)
            hosts = db.execute('''SELECT h.*,s.mode,s.season,s.revision,s.eft FROM hosts h JOIN streams s ON s.id=h.stream
                WHERE h.credential IS NOT NULL AND (s.id=? OR EXISTS(SELECT 1 FROM batches b WHERE b.stream=s.id AND b.acked=0))''',(active,)).fetchall()
        due = [h for h in hosts if self.next_poll.get(h['stream'],0)<=self.clock()]
        if not due:
            return
        host = min(due,key=lambda h:(self.next_poll.get(h['stream'],0),h['stream']!=active))
        sid = host['stream']
        try:
            self._sync_host(host)
        except (ValueError,OSError) as err:
            self.issues[sid] = str(err)
            if isinstance(err,SiteError) and err.status==401:
                self._forget(sid)
                return
            self.failures[sid] = min(5,self.failures.get(sid,0)+1)
            delay = min(120,4*2**self.failures[sid])
        else:
            self.failures.pop(sid,None)
            self.issues.pop(sid,None)
            delay = 8 if sid==active else 30
        self.next_poll[sid] = self.clock()+delay
