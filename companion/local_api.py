"""Loopback transport for one explicitly paired Mayotarkov browser journal per stream."""
import base64
from contextlib import contextmanager
from datetime import datetime
import hashlib
import errno
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import socket
import sqlite3
import tempfile
import threading
import time
from urllib.parse import urlsplit
import uuid

from quest_inbox import HEX_ID, KIND, MODES, make_binding, receipt, receipt_key

PRODUCTION_ORIGIN = "https://tarkov-buddy-ops.reedystarling6.chatgpt.site"
PORT = 43129
PREFIX = "/api/v1"
PROFILE_LIMIT = 48 * 1024 * 1024
PAIR_TTL = 300
PAIR_ATTEMPTS = 5
PAIR_CODE = re.compile(r"[A-Z2-7]{16}")
ROUTES = {"/pair": {"POST", "DELETE"}, "/state": {"GET"}, "/profile": {"PUT"}, "/ack": {"POST"}}
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
ITEM_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
SCHEMA = """
CREATE TABLE IF NOT EXISTS streams (
    id TEXT PRIMARY KEY, origin TEXT NOT NULL, mode TEXT NOT NULL, season TEXT,
    token_hash TEXT UNIQUE, revision INTEGER NOT NULL DEFAULT 0, name TEXT, eft TEXT,
    digest TEXT, read_only INTEGER NOT NULL DEFAULT 1, season_end REAL);
CREATE TABLE IF NOT EXISTS selection (id INTEGER PRIMARY KEY CHECK(id=1), stream TEXT);
CREATE TABLE IF NOT EXISTS last_pair (id INTEGER PRIMARY KEY CHECK(id=1), attempt TEXT NOT NULL, stream TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS batches (
    ordinal INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, stream TEXT NOT NULL,
    eft TEXT NOT NULL, acked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS batch_scope ON batches(stream,acked,ordinal);
CREATE TABLE IF NOT EXISTS receipts (
    stream TEXT NOT NULL, key TEXT NOT NULL, batch TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY(stream,key));
CREATE INDEX IF NOT EXISTS receipt_batch ON receipts(batch);
"""


class APIError(ValueError):
    def __init__(self, status, code, message, **details):
        super().__init__(message)
        self.status, self.code, self.details = status, code, details


def invalid(message):
    return APIError(400, "invalid_request", message)


def allowed_origin(origin):
    if not isinstance(origin, str) or not re.fullmatch(r"https?://(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::[1-9][0-9]{0,4})?", origin):
        return False
    try:
        parts = urlsplit(origin)
        return (parts.port is None or 1 <= parts.port <= 65535) and (
            parts.scheme == "https" or parts.hostname in ("localhost", "127.0.0.1", "::1"))
    except ValueError:
        return False


def normalize_pair_code(value):
    code = re.sub(r"[\s-]", "", value).upper() if isinstance(value, str) and len(value) <= 80 and value.isascii() else ""
    return code if PAIR_CODE.fullmatch(code) else ""


def stream_id(value):
    try:
        if isinstance(value, str) and str(uuid.UUID(value)) == value:
            return value
    except ValueError:
        pass
    raise invalid("Choose the UUID of this browser journal.")


def scope(mode, season):
    if not isinstance(mode, str) or mode not in MODES or (mode != "seasonal" and season is not None):
        raise invalid("Invalid journal mode or season.")
    if mode == "seasonal" and (not isinstance(season, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}", season)):
        raise invalid("A seasonal journal requires a season ID.")


def compact(value):
    return json.dumps(value, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def validate_pack(pack):
    if not isinstance(pack, dict) or type(pack.get("schemaVersion")) is not int or pack["schemaVersion"] != 1:
        raise invalid("Choose a supported Mayotarkov companion export.")
    profile, items = pack.get("profile"), pack.get("items")
    if not isinstance(profile, dict) or not isinstance(profile.get("name"), str) or not 1 <= len(profile["name"].strip()) <= 256:
        raise invalid("The character export needs a journal name.")
    mode, season = profile.get("mode"), profile.get("seasonId")
    scope(mode, season)
    if not isinstance(items, list) or not 1 <= len(items) <= 50000:
        raise invalid("The character export needs a catalogue of items.")
    ids = set()
    for item in items:
        if (not isinstance(item, dict) or not isinstance(item.get("id"), str) or not ITEM_ID.fullmatch(item["id"])
                or item["id"] in ids or not isinstance(item.get("name"), str) or not 1 <= len(item["name"]) <= 1024):
            raise invalid("An item in this export has an invalid or duplicate identity.")
        ids.add(item["id"])
        for field in ("width", "height"):
            if field in item and (type(item[field]) is not int or not 1 <= item[field] <= 128):
                raise invalid("An item in this export has invalid dimensions.")
        advice = item.get("advice")
        if advice is not None:
            if not isinstance(advice, dict):
                raise invalid("Invalid item advice.")
            for key in ("reserve", "all", "future", "reasonCounts", "sale", "reservationPlan"):
                if key in advice and not isinstance(advice[key], dict):
                    raise invalid("Invalid item advice details.")
            reasons = advice.get("reasons", [])
            if not isinstance(reasons, list) or not all(isinstance(r, dict) for r in reasons):
                raise invalid("Invalid item advice rows.")
            sale = advice.get("sale", {})
            if any(sale.get(key) is not None and not isinstance(sale[key], dict) for key in ("trader","flea")):
                raise invalid("Invalid item sale data.")
            plan = advice.get("reservationPlan")
            if plan is not None and (not all(isinstance(plan.get(key),dict) for key in ("now","all"))
                    or not isinstance(plan.get("uses"),list) or not all(isinstance(r,dict) for r in plan["uses"])):
                raise invalid("Invalid item reservation plan.")
    if "readOnly" in pack and type(pack["readOnly"]) is not bool:
        raise invalid("Invalid journal read-only state.")
    journal = pack.get("questLog", {})
    if not isinstance(journal, dict):
        raise invalid("Invalid quest journal index.")
    for key in ("quests", "statuses"):
        data = journal.get(key, {})
        if not isinstance(data, dict) or len(data) > 20000 or not all(isinstance(k, str) and HEX_ID.fullmatch(k)
                and isinstance(v, str) and (len(v) <= 1024 if key == "quests" else v in ("active", "completed", "failed")) for k, v in data.items()):
            raise invalid("Invalid quest journal index.")
    eft = journal.get("profile")
    if eft is not None and (not isinstance(eft, str) or not HEX_ID.fullmatch(eft)):
        raise invalid("Invalid EFT profile identifier.")
    end = pack.get("seasonEndsAt")
    if end is not None:
        try:
            moment = datetime.fromisoformat(end.replace("Z", "+00:00"))
            if moment.tzinfo is None:
                raise ValueError()
            end = moment.timestamp()
        except (ValueError, AttributeError, OSError, OverflowError) as err:
            raise invalid("Invalid seasonal end date.") from err
    return profile, eft.lower() if eft else None, end


def sync_directory(path):
    if not hasattr(os, "O_DIRECTORY"):
        return
    descriptor = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            os.fsync(descriptor)
        except OSError as err:
            if err.errno not in (errno.EINVAL, errno.ENOTSUP):
                raise
    finally:
        os.close(descriptor)


class LocalAPI:
    def __init__(self, data_dir, *, clock=time.time):
        self.directory = Path(data_dir)
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.database = self.directory / "journal.sqlite3"
        self.clock = clock
        self.lock = threading.RLock()
        self.server = self.thread = self.pairing = None
        self.uploads = threading.BoundedSemaphore(2)
        with self._db() as db:
            db.executescript(SCHEMA)

    @contextmanager
    def _db(self, write=False):
        db = None
        try:
            db = sqlite3.connect(self.database, timeout=5)
            db.row_factory = sqlite3.Row
            if write:
                db.execute("BEGIN IMMEDIATE")
            yield db
            if write:
                db.commit()
        except sqlite3.Error as err:
            raise OSError("Could not read or save the local journal connection.") from err
        finally:
            if db is not None:
                db.close()

    def start(self):
        with self.lock:
            if self.server:
                return
            server = _Server(("127.0.0.1", PORT), _Handler)
            server.api = self
            self.server = server
            self.thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .1}, daemon=True)
            self.thread.start()

    def stop(self):
        with self.lock:
            server, thread = self.server, self.thread
            self.server = self.thread = self.pairing = None
        if server:
            server.shutdown()
            server.server_close()
            thread.join()

    def clear_code(self):
        with self.lock:
            self.pairing = None

    def new_code(self, origin=PRODUCTION_ORIGIN, *, site_code=None):
        if not allowed_origin(origin):
            raise invalid("Enter the journal's HTTPS origin or an HTTP loopback development origin.")
        code = base64.b32encode(secrets.token_bytes(10)).decode() if site_code is None else normalize_pair_code(site_code)
        if not code:
            raise invalid("Enter the 16-character pairing code shown on the website.")
        with self.lock:
            if not self.server:
                raise APIError(409, "offline", "Start the companion connection first.")
            self.pairing = {"attempt":str(uuid.uuid4()), "digest": sha(code.encode()), "origin": origin, "expires": self.clock()+PAIR_TTL, "attempts": PAIR_ATTEMPTS}
            return code

    def _current_code(self):
        if self.pairing and self.pairing["expires"] <= self.clock():
            self.pairing = None
        return self.pairing

    def accepts_origin(self, origin):
        if origin == PRODUCTION_ORIGIN:
            return True
        if not allowed_origin(origin):
            return False
        with self.lock, self._db() as db:
            code = self._current_code()
            return bool(code and code["origin"] == origin or db.execute(
                "SELECT 1 FROM streams WHERE origin=? AND token_hash IS NOT NULL LIMIT 1", (origin,)).fetchone())

    def _pair(self, origin, body):
        sid = stream_id(body.get("streamId"))
        mode, season = body.get("mode"), body.get("seasonId")
        scope(mode, season)
        with self.lock, self._db(True) as db:
            code = self._current_code()
            supplied = body.get("code")
            if not code or code["origin"] != origin:
                raise APIError(403, "pairing_denied", "Create a new pairing code for this site in the companion.")
            candidate = normalize_pair_code(supplied)
            if not secrets.compare_digest(code["digest"], sha(candidate.encode())):
                code["attempts"] -= 1
                if code["attempts"] <= 0:
                    self.pairing = None
                raise APIError(403, "pairing_denied", "The pairing code is invalid or expired.")
            row = db.execute("SELECT * FROM streams WHERE id=?", (sid,)).fetchone()
            if row and (row["origin"], row["mode"], row["season"]) != (origin, mode, season):
                raise APIError(403, "scope_mismatch", "This browser journal belongs to another mode, season or site.")
            token = secrets.token_urlsafe(32)
            digest = sha(token.encode())
            db.execute("""INSERT INTO streams(id,origin,mode,season,token_hash) VALUES(?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash""", (sid,origin,mode,season,digest))
            db.execute("INSERT OR REPLACE INTO selection(id,stream) VALUES(1,?)", (sid,))
            db.execute("INSERT OR REPLACE INTO last_pair(id,attempt,stream) VALUES(1,?,?)", (code["attempt"],sid))
            self.pairing = None
            return {"token":token, "streamId":sid, "mode":mode, "seasonId":season, "revision":row["revision"] if row else 0}

    def _authorized(self, db, origin, bearer):
        if not isinstance(bearer, str) or not TOKEN.fullmatch(bearer):
            raise APIError(401, "unpaired", "Reconnect this journal to the desktop companion.")
        row = db.execute("SELECT * FROM streams WHERE token_hash=?", (sha(bearer.encode()),)).fetchone()
        if not row:
            raise APIError(401, "unpaired", "This journal connection has been revoked.")
        if row["origin"] != origin:
            raise APIError(403, "origin_mismatch", "This connection belongs to another site.")
        return row

    def validate_token(self, origin, token):
        with self._db() as db:
            self._authorized(db,origin,token)

    def _connected(self, db, sid):
        row = db.execute("SELECT * FROM streams WHERE id=? AND token_hash IS NOT NULL", (stream_id(sid),)).fetchone()
        if not row:
            raise APIError(409, "disconnected", "This journal is no longer paired.")
        return row

    @staticmethod
    def _selected(db):
        row = db.execute("SELECT stream FROM selection WHERE id=1").fetchone()
        return row["stream"] if row else None

    def select_stream(self, sid):
        with self.lock, self._db(True) as db:
            self._connected(db,sid)
            db.execute("INSERT OR REPLACE INTO selection VALUES(1,?)", (sid,))

    @staticmethod
    def _revoke(db, sid):
        db.execute("UPDATE streams SET token_hash=NULL WHERE id=?", (sid,))
        db.execute("DELETE FROM selection WHERE stream=?", (sid,))

    def revoke(self, sid):
        with self.lock, self._db(True) as db:
            self._connected(db,sid)
            self._revoke(db,sid)

    def status(self):
        with self.lock, self._db() as db:
            code = self._current_code()
            rows = db.execute("""SELECT s.*,COUNT(b.id)-COALESCE(SUM(b.acked),0) AS pending,
                COALESCE(SUM(b.acked),0) AS acknowledged FROM streams s LEFT JOIN batches b ON s.id=b.stream
                GROUP BY s.id ORDER BY s.rowid DESC""")
            confirmed = db.execute("SELECT attempt,stream FROM last_pair WHERE id=1").fetchone()
            return {"running":self.server is not None, "codeExpiresAt":code["expires"] if code else None,
                    "codeAttempt":code["attempt"] if code else None,
                    "confirmedPair":{"attempt":confirmed["attempt"],"stream":confirmed["stream"]} if confirmed else None,
                    "activeStreamId":self._selected(db), "streams":[{"streamId":row["id"], "origin":row["origin"],
                    "mode":row["mode"], "seasonId":row["season"], "revision":row["revision"],
                    "profileName":row["name"], "eftProfile":row["eft"], "paired":row["token_hash"] is not None,
                    "pendingBatches":row["pending"], "ackedBatches":row["acknowledged"]} for row in rows]}

    def _path(self, sid, revision):
        return self.directory / "profiles" / sid / (str(revision)+".json")

    def profile_path(self, sid, revision=None):
        with self.lock, self._db() as db:
            row = db.execute("SELECT revision,token_hash FROM streams WHERE id=?", (stream_id(sid),)).fetchone()
            if not row or not row["token_hash"]:
                return None
            rev = row["revision"] if revision is None else revision
            if type(rev) is not int or not 1 <= rev <= row["revision"]:
                return None
            path = self._path(sid,rev)
            return path if path.is_file() else None

    def _write_pack(self, origin, token, body):
        return self._save_pack(body, lambda db: self._authorized(db,origin,token))

    def _save_pack(self, body, resolve_stream):
        base, pack = body.get("baseRevision"), body.get("pack")
        if type(base) is not int or not 0 <= base <= 9007199254740991:
            raise invalid("Supply the last accepted profile revision.")
        profile, eft, end = validate_pack(pack)
        encoded = json.dumps(pack, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        digest = sha(encoded)
        with self.lock, self._db(True) as db:
            row = resolve_stream(db)
            if (row["mode"],row["season"]) != (profile["mode"],profile.get("seasonId")) or (eft and row["eft"] and eft != row["eft"]):
                raise APIError(403, "scope_mismatch", "This profile belongs to a different character, mode or season.")
            if row["digest"] == digest:
                return {"revision":row["revision"]}
            if base != row["revision"]:
                raise APIError(409, "revision_conflict", "Another update has already changed this journal.", revision=row["revision"])
            revision = base+1
            path = self._path(row["id"],revision)
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            tmpname = None
            try:
                with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
                    tmpname = tmp.name
                    tmp.write(encoded)
                    tmp.flush()
                    os.fsync(tmp.fileno())
                os.replace(tmpname,path)
                sync_directory(path.parent)
                if revision == 1:
                    sync_directory(path.parent.parent)
                    sync_directory(self.directory)
            finally:
                if tmpname:
                    Path(tmpname).unlink(missing_ok=True)
            db.execute("UPDATE streams SET revision=?,digest=?,name=?,eft=COALESCE(eft,?),read_only=?,season_end=? WHERE id=?",
                       (revision,digest,profile["name"],eft,int(pack.get("readOnly",False)),end,row["id"]))
        # Retain the newest revisions while a native worker finishes reading an earlier one.
        if revision > 3:
            try:
                self._path(row["id"],revision-3).unlink(missing_ok=True)
            except OSError:
                pass
        return {"revision":revision}

    def _writable(self, row):
        return bool(row["revision"] and not row["read_only"]
                    and (row["mode"] != "seasonal" or row["season_end"] and self.clock() < row["season_end"]))

    def _binding(self, row, binding):
        try:
            expected = make_binding(binding["mode"], binding["seasonId"], binding["profile"])
        except (ValueError, KeyError, TypeError) as err:
            raise invalid("Choose the verified EFT character for this journal.") from err
        if ((row["mode"],row["season"]) != (expected["mode"],expected["seasonId"])
                or row["eft"] is not None and row["eft"] != expected["profile"]):
            raise APIError(403, "scope_mismatch", "These receipts belong to a different character, mode or season.")
        return expected

    def approved_events(self, sid, binding):
        with self.lock, self._db() as db:
            row = self._connected(db,sid)
            self._binding(row,binding)
            return [json.loads(r["payload"]) for r in db.execute(
                "SELECT payload FROM receipts WHERE stream=? ORDER BY rowid", (sid,))]

    def _can_approve(self, row):
        return self.server is not None

    def approve(self, sid, binding, events, *, expected_revision=None):
        if not isinstance(events, list) or len(events) > 30000:
            raise invalid("Review at most 30,000 quest notifications at once.")
        with self.lock, self._db(True) as db:
            row = self._connected(db,sid)
            if not self._can_approve(row) or self._selected(db) != sid or not self._writable(row):
                raise APIError(409, "inactive_journal", "Select an active, writable journal in the desktop companion.")
            if expected_revision is not None and (type(expected_revision) is not int or expected_revision != row["revision"]):
                raise APIError(409, "revision_conflict", "The journal has changed. Review these receipts again.", revision=row["revision"])
            bound = self._binding(row,binding)
            try:
                approved = [receipt(r,bound) for r in events]
            except (TypeError, ValueError) as err:
                raise invalid("A quest notification is invalid or belongs to another journal.") from err
            count = 0
            for index in range(0,len(approved),500):
                batch = str(uuid.uuid4())
                rows = [(sid,compact(receipt_key(r)),batch,compact(r)) for r in approved[index:index+500]]
                added = db.executemany("INSERT OR IGNORE INTO receipts VALUES(?,?,?,?)", rows).rowcount
                if added:
                    db.execute("INSERT INTO batches(id,stream,eft) VALUES(?,?,?)", (batch,sid,bound["profile"]))
                    count += added
            if count:
                db.execute("UPDATE streams SET eft=COALESCE(eft,?) WHERE id=?", (bound["profile"],sid))
            return count

    def _state(self, origin, token):
        with self.lock, self._db() as db:
            row = self._authorized(db,origin,token)
            result = {"streamId":row["id"], "mode":row["mode"], "seasonId":row["season"], "revision":row["revision"],
                      "profileName":row["name"], "eftProfile":row["eft"], "active":row["id"] == self._selected(db), "batches":[]}
            if not self._writable(row):
                return result
            size = 0
            for batch in db.execute("SELECT id,eft FROM batches WHERE stream=? AND acked=0 ORDER BY ordinal LIMIT 10", (row["id"],)):
                rows = db.execute("SELECT payload FROM receipts WHERE batch=? ORDER BY rowid", (batch["id"],)).fetchall()
                size += sum(len(r["payload"])+1 for r in rows)
                if size > 1024*1024 and result["batches"]:
                    break
                inbox = {"kind":KIND, "schemaVersion":1, "mode":row["mode"], "seasonId":row["season"],
                         "profile":batch["eft"], "events":[json.loads(r["payload"]) for r in rows]}
                result["batches"].append({"id":batch["id"], "inbox":inbox})
            return result

    def _ack(self, origin, token, body):
        ids = body.get("batchIds")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 100:
            raise invalid("Choose between one and 100 approved batches to acknowledge.")
        ids = {stream_id(value) for value in ids}
        with self.lock, self._db(True) as db:
            row = self._authorized(db,origin,token)
            if not self._writable(row):
                raise APIError(409, "inactive_journal", "This journal is archived or not yet writable.")
            for batch in ids:
                cursor = db.execute("UPDATE batches SET acked=1 WHERE stream=? AND id=?", (row["id"],batch))
                if not cursor.rowcount:
                    raise invalid("An acknowledged batch does not belong to this journal.")
        return {"ok":True}

    def _dispatch(self, method, route, origin, token, body):
        if route == "/pair":
            if method == "POST":
                return self._pair(origin,body)
            with self.lock, self._db(True) as db:
                self._revoke(db,self._authorized(db,origin,token)["id"])
            return {"ok":True}
        if route == "/state":
            return self._state(origin,token)
        if route == "/profile":
            return self._write_pack(origin,token,body)
        return self._ack(origin,token,body)


class _Server(ThreadingHTTPServer):
    daemon_threads = True
    # POSIX can reuse TIME_WAIT sockets without admitting a second live listener.
    # Windows has different SO_REUSEADDR semantics and supports an exclusive bind.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

    def __init__(self,address,handler):
        self.slots = threading.BoundedSemaphore(12)
        super().__init__(address,handler)

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(15)
        return sock, address

    def process_request(self,request,address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request,address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self,request,address):
        try:
            super().process_request_thread(request,address)
        finally:
            self.slots.release()

    # Requests never write tokens, codes, payloads, or HTTP logs to a console.
    def handle_error(self,request,client_address):
        pass


class _Handler(BaseHTTPRequestHandler):
    server_version = "Mayotarkov"
    sys_version = ""

    def log_message(self,format,*args):
        pass

    def _header(self,key):
        values = self.headers.get_all(key) or []
        if len(values) > 1:
            raise invalid("Duplicate request header.")
        return values[0] if values else None

    def _reply(self, status, result=None, preflight=False):
        data = compact(result).encode() if result is not None else b""
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers")
        if self.cors:
            self.send_header("Access-Control-Allow-Origin", self.cors)
            if preflight:
                self.send_header("Access-Control-Allow-Methods", self.headers["Access-Control-Request-Method"])
                self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
                if self.headers.get("Access-Control-Request-Private-Network") == "true":
                    self.send_header("Access-Control-Allow-Private-Network", "true")
        if data:
            self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def _body(self, limit):
        if self.headers.get_content_type() != "application/json" or self._header("Content-Type") is None:
            raise APIError(415, "media_type", "Send an application/json request.")
        length = self._header("Content-Length")
        if length is None or not length.isascii() or not length.isdecimal():
            raise APIError(411, "length_required", "Supply the JSON content length.")
        if len(length) > 10 or int(length) > limit:
            raise APIError(413, "too_large", "This JSON payload exceeds the companion limit.")
        raw = self.rfile.read(int(length))
        if len(raw) != int(length):
            raise invalid("Incomplete JSON payload.")
        try:
            value = json.loads(raw.decode("utf-8"), parse_constant=_invalid_number)
        except (UnicodeError, ValueError, RecursionError) as err:
            raise invalid("The request must contain valid UTF-8 JSON.") from err
        if not isinstance(value,dict):
            raise invalid("The request must be a JSON object.")
        return value

    def _serve(self):
        self.cors = None
        api = self.server.api
        upload_slot = False
        try:
            if self._header("Host") != "127.0.0.1:" + str(self.server.server_port):
                raise APIError(403, "invalid_host", "Use the companion loopback endpoint.")
            origin = self._header("Origin")
            if not api.accepts_origin(origin):
                raise APIError(403, "origin_denied", "This site has no desktop journal connection.")
            self.cors = origin
            if self._header("Cookie") is not None or self._header("Transfer-Encoding") is not None or self._header("Content-Encoding") is not None:
                raise invalid("Send an uncompressed request without cookies.")
            route = self.path[len(PREFIX):] if self.path.startswith(PREFIX + "/") else ""
            if route not in ROUTES:
                raise APIError(404, "not_found", "Unknown companion endpoint.")
            if self.command == "OPTIONS":
                method = self._header("Access-Control-Request-Method")
                requested = self._header("Access-Control-Request-Headers") or ""
                headers = {h.strip().lower() for h in requested.split(",") if h.strip()}
                if method not in ROUTES[route] or not headers <= {"authorization", "content-type"}:
                    raise APIError(403, "preflight_denied", "This request is not allowed.")
                self._reply(204,preflight=True)
                return
            if self.command not in ROUTES[route]:
                raise APIError(405, "method_not_allowed", "Unsupported method for this endpoint.")
            header = self._header("Authorization") or ""
            token = header[7:] if header.startswith("Bearer ") else ""
            if (route,self.command) != ("/pair","POST"):
                api.validate_token(origin,token)
            if route == "/profile":
                upload_slot = api.uploads.acquire(blocking=False)
                if not upload_slot:
                    raise APIError(429, "busy", "Another journal update is in progress. Retry shortly.")
            body = self._body(PROFILE_LIMIT if route == "/profile" else 16384) if self.command in ("POST","PUT") else {}
            with api.lock:
                if api.server is not self.server:
                    raise APIError(503, "offline", "The desktop connection has stopped.")
                result = api._dispatch(self.command,route,origin,token,body)
            self._reply(200,result)
        except APIError as err:
            self._reply(err.status, {"error":err.code, "message":str(err), **err.details})
        except (ValueError, RecursionError):
            self._reply(400, {"error":"invalid_request", "message":"Invalid or excessively nested request data."})
        except OSError:
            self._reply(503, {"error":"unavailable", "message":"The companion could not complete this request."})
        finally:
            if upload_slot:
                api.uploads.release()

    do_GET = do_POST = do_PUT = do_DELETE = do_OPTIONS = _serve


def _invalid_number(_):
    raise ValueError("Invalid JSON number")
