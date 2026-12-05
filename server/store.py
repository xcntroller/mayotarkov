"""Durable state for a single-owner Mayotarkov host. Each mutation is a SQLite transaction."""

import base64
import gzip
import hashlib
import hmac
import json
import math
import re
import secrets
import sqlite3
import sys
import time
import uuid
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path

# The server and desktop accept exactly the same character packs and event records.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "companion"))
from local_api import APIError, invalid, scope, stream_id, validate_pack
from quest_inbox import KIND, make_binding, receipt

MIB = 1024 * 1024
SNAPSHOT_LIMIT = 12 * MIB
BACKUP_LIMIT = 8 * MIB
BATCH_LIMIT = 256 * 1024
SQUAD_LIMIT = 512 * 1024
SQUAD_TOTAL_LIMIT = 4 * MIB
SQUAD_MEMBER_LIMIT = 24
SESSION_TTL = 30 * 86400
CODE_TTL = 300
SCHEMA = """
CREATE TABLE IF NOT EXISTS owner (id INTEGER PRIMARY KEY CHECK(id=1), key TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS backups (revision INTEGER PRIMARY KEY, digest TEXT NOT NULL, payload BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS backup_markers (character TEXT NOT NULL, stream TEXT NOT NULL, batch TEXT NOT NULL, PRIMARY KEY(character,stream,batch));
CREATE TABLE IF NOT EXISTS streams (id TEXT PRIMARY KEY, mode TEXT NOT NULL, season TEXT,
    code TEXT UNIQUE, expiry INTEGER, device TEXT UNIQUE, revision INTEGER NOT NULL DEFAULT 0,
    name TEXT, eft TEXT, digest TEXT, read_only INTEGER NOT NULL DEFAULT 1, season_end REAL, profile_revision INTEGER NOT NULL DEFAULT 0, fingerprint TEXT);
CREATE TABLE IF NOT EXISTS packs (stream TEXT UNIQUE NOT NULL, payload BLOB NOT NULL, size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS batches (seq INTEGER PRIMARY KEY, id TEXT NOT NULL, stream TEXT NOT NULL,
    digest TEXT NOT NULL, inbox BLOB, UNIQUE(stream,id));
CREATE INDEX IF NOT EXISTS pending ON batches(stream,seq) WHERE inbox IS NOT NULL;
CREATE TABLE IF NOT EXISTS squad_room (id INTEGER PRIMARY KEY CHECK(id=1), name TEXT NOT NULL, invite_digest TEXT, revision TEXT);
CREATE TABLE IF NOT EXISTS squad_members (id TEXT PRIMARY KEY, name TEXT NOT NULL,
    token_digest TEXT UNIQUE NOT NULL, received_at INTEGER, snapshot BLOB);
"""


def encoded(value):
    return json.dumps(
        value, separators=(",", ":"), sort_keys=True, ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


def digest(value):
    return hashlib.sha256(value).hexdigest()


def credential(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", value):
        raise APIError(401, "unauthorized", "Sign in or pair the device again.")
    return digest(value.encode())


def revision(value):
    if type(value) is not int or not 0 <= value < 2**53:
        raise invalid("Supply the last accepted revision.")
    return value


# Source checkouts and the production image both ship the browser's field contract.
_ROOT = Path(__file__).resolve().parents[1]
_SCHEMA_PATH = _ROOT / "src/profile-schema.json"
if not _SCHEMA_PATH.is_file():
    _SCHEMA_PATH = _ROOT / "dist/src/profile-schema.json"
CHARACTER_FIELDS = json.loads(_SCHEMA_PATH.read_text(encoding="utf-8"))


def valid_field(value, rule):
    if "anyOf" in rule:
        return any(valid_field(value, item) for item in rule["anyOf"])
    if "enum" in rule:
        return any(type(value) is type(option) and value == option for option in rule["enum"])
    kind = rule["type"]
    if kind == "null":
        return value is None
    if kind == "boolean":
        return type(value) is bool
    if kind == "number":
        return type(value) in (int, float) and abs(value) <= sys.float_info.max
    if kind == "integer":
        return (
            type(value) in (int, float)
            and abs(value) < 2**53
            and int(value) == value
            and rule["minimum"] <= value <= rule.get("maximum", 2**53 - 1)
        )
    if kind == "string":
        if not isinstance(value, str):
            return False
        size = len(value.encode("utf-16-le", errors="surrogatepass")) // 2
        return rule.get("minLength", 0) <= size <= rule.get("maxLength", math.inf) and (
            "pattern" not in rule or re.search(rule["pattern"], value) is not None
        )
    if kind == "array":
        return (
            isinstance(value, list)
            and rule.get("minItems", 0) <= len(value) <= rule.get("maxItems", math.inf)
            and all(valid_field(item, rule["items"]) for item in value)
        )
    if kind == "object":
        if not isinstance(value, dict) or not all(k in value for k in rule.get("required", [])):
            return False
        if "additionalProperties" in rule:
            return all(
                key and valid_field(v, rule["additionalProperties"]) for key, v in value.items()
            )
        return all(
            key not in value or valid_field(value[key], field)
            for key, field in rule.get("properties", {}).items()
        )
    return False


def validate_backup(profile):
    if (
        not isinstance(profile, dict)
        or profile.get("format") != "mayotarkov-journal"
        or type(profile.get("version")) is not int
        or profile["version"] != 1
    ):
        raise invalid("Unsupported full journal backup format.")
    if set(profile) != {"format", "version", "characters", "shopRewards"}:
        raise invalid("Choose the full journal export from profile settings.")
    chars = profile["characters"]
    if not isinstance(chars, dict) or len(chars) > 128:
        raise invalid("Too many or unreadable characters in journal backup.")
    for key, char in chars.items():
        if (
            not re.fullmatch(r"regular|pve|seasonal\.[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}", key)
            or not isinstance(char, dict)
            or CHARACTER_FIELDS.keys().isdisjoint(char)
        ):
            raise invalid("Unsupported character or season in journal backup.")
        for field in CHARACTER_FIELDS.keys() & char.keys():
            if not valid_field(char[field], CHARACTER_FIELDS[field]):
                raise invalid(f"Invalid {field} in the {key} character.")
        if any(row["fir"] > row["total"] for row in char.get("materialStock", {}).values()):
            raise invalid("Found-in-raid counts exceed the saved stock total.")
    rewards = profile["shopRewards"]
    if (
        not isinstance(rewards, list)
        or len(rewards) > 1024
        or not all(
            isinstance(v, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,95}", v) for v in rewards
        )
    ):
        raise invalid("Invalid trader unlock evidence in backup.")

    def safe_tree(value, depth):
        if depth > 40:
            return False
        if isinstance(value, dict):
            return not {"__proto__", "prototype", "constructor"}.intersection(value) and all(
                safe_tree(v, depth + 1) for v in value.values()
            )
        return not isinstance(value, list) or all(safe_tree(v, depth + 1) for v in value)

    if not safe_tree(profile, 0):
        raise invalid("Unsupported fields or nesting in backup.")


def squad_label(value, maximum):
    return (
        isinstance(value, str)
        and bool(value)
        and value == value.strip()
        and not any(ord(c) < 32 or 127 <= ord(c) <= 159 or 0xD800 <= ord(c) <= 0xDFFF for c in value)
        and len(value.encode("utf-16-le")) // 2 <= maximum
    )


SQUAD_RESERVED_IDS = frozenset({
    "__proto__", "prototype", "constructor", "toString", "toLocaleString", "valueOf",
    "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__defineGetter__",
    "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
})


def squad_id(value):
    return (
        isinstance(value, str) and bool(re.fullmatch(r"[A-Za-z0-9_-]{1,100}", value))
        and value not in SQUAD_RESERVED_IDS
    )


def validate_squad_preparation(preparation, require):
    def exact(value, keys):
        return isinstance(value, dict) and set(value) == set(keys)

    def bounded(value, limit):
        return isinstance(value, list) and len(value) <= limit

    def ids(value):
        return bounded(value, 256) and bool(value) and all(squad_id(item) for item in value) and len(set(value)) == len(value)

    def note(value):
        return value == "" or squad_label(value, 160)

    require(exact(preparation, ("keys", "supplies", "equipment"))
            and bounded(preparation["keys"], 128) and bounded(preparation["supplies"], 128)
            and bounded(preparation["equipment"], 3))
    for key in preparation["keys"]:
        require(exact(key, ("kind", "ids", "note"))
                and key["kind"] in ("door", "optional", "reference", "entry", "extract")
                and ids(key["ids"]) and note(key["note"]))
    for supply in preparation["supplies"]:
        require(exact(supply, ("kind", "ids", "label", "count", "unit", "unlisted", "rules"))
                and supply["kind"] in ("bring", "collect")
                and (ids(supply["ids"]) or supply["ids"] == [] and squad_label(supply["label"], 160))
                and note(supply["label"]) and type(supply["count"]) is int and 0 <= supply["count"] <= 1000000
                and supply["unit"] in ("units", "uses", "reusable") and type(supply["unlisted"]) is bool
                and bounded(supply["rules"], 16) and all(squad_label(rule, 160) for rule in supply["rules"]))
    axes = set()
    for row in preparation["equipment"]:
        require(exact(row, ("axis", "kits")) and row["axis"] in ("weapon", "outfit", "mods")
                and row["axis"] not in axes and bounded(row["kits"], 256) and bool(row["kits"]) and all(ids(kit) for kit in row["kits"]))
        axes.add(row["axis"])


def validate_squad(snapshot, now):
    """Only quest IDs and their playable map/time choices may cross the sharing boundary."""
    def require(condition):
        if not condition:
            raise invalid("Choose a valid Mayotarkov squad progress snapshot.")

    fields = {"format", "version", "name", "mode", "seasonId", "updatedAt", "completed", "total", "ready", "raids"}
    require(isinstance(snapshot, dict) and set(snapshot) == (fields | {"keyring"} if snapshot.get("version") == 2 else fields))
    require(snapshot["format"] == "mayotarkov-squad-progress"
            and type(snapshot["version"]) is int and snapshot["version"] in (1, 2)
            and squad_label(snapshot["name"], 40))
    mode, season = snapshot["mode"], snapshot["seasonId"]
    require(mode in ("regular", "pve", "seasonal")
            and (squad_id(season) if mode == "seasonal" else season is None))
    require(type(snapshot["updatedAt"]) is int and 1 <= snapshot["updatedAt"] <= min(8640000000000000, now + 300000))
    require(type(snapshot["completed"]) is int and type(snapshot["total"]) is int
            and 0 <= snapshot["completed"] <= snapshot["total"] <= 5000)
    require(isinstance(snapshot["ready"], list)
            and len(snapshot["ready"]) <= min(1000, snapshot["total"] - snapshot["completed"]))
    require(isinstance(snapshot["raids"], list) and len(snapshot["raids"]) <= 200)

    if snapshot["version"] == 2:
        require(isinstance(snapshot["keyring"], list) and len(snapshot["keyring"]) <= 512
                and all(squad_id(item) for item in snapshot["keyring"]) and len(set(snapshot["keyring"])) == len(snapshot["keyring"]))
    ready = {}
    for quest in snapshot["ready"]:
        require(isinstance(quest, dict) and set(quest) == {"questId", "objectives"})
        quest_id, objectives = quest["questId"], quest["objectives"]
        require(squad_id(quest_id) and quest_id not in ready)
        require(isinstance(objectives, list) and len(objectives) <= 100
                and all(squad_id(obj) for obj in objectives))
        ready[quest_id] = set(objectives)
        require(len(ready[quest_id]) == len(objectives))

    for raid in snapshot["raids"]:
        require(isinstance(raid, dict) and set(raid) == ({"map", "objectives", "windows", "preparation"} if snapshot["version"] == 2 else {"map", "objectives", "windows"}))
        if snapshot["version"] == 2:
            validate_squad_preparation(raid["preparation"], require)
        require(squad_label(raid["map"], 80))
        require(isinstance(raid["objectives"], list) and 1 <= len(raid["objectives"]) <= 500)
        require(isinstance(raid["windows"], list) and 1 <= len(raid["windows"]) <= 24)
        refs = set()
        for ref in raid["objectives"]:
            require(isinstance(ref, list) and len(ref) == 2 and all(squad_id(part) for part in ref))
            pair = tuple(ref)
            require(ref[1] in ready.get(ref[0], ()) and pair not in refs)
            refs.add(pair)
        end = 0
        for window in raid["windows"]:
            require(isinstance(window, list) and len(window) == 2)
            left, right = window
            require(type(left) in (int, float) and type(right) in (int, float)
                    and end <= left < right <= 24)
            end = right


class Store:
    def __init__(self, path, *, clock=time.time):
        path = Path(path)
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.path = path / "mayotarkov.sqlite3"
        self.clock = clock
        with self.db() as db:
            # Keep clean stopped volumes self-contained and use one MiB of page cache per request.
            if db.execute("PRAGMA user_version").fetchone()[0] not in (0, 1):
                raise ValueError("This journal requires a newer Mayotarkov host.")
            db.execute("PRAGMA journal_mode=DELETE")
            db.executescript(SCHEMA + "PRAGMA user_version=1;")
            if "revision" not in {column["name"] for column in db.execute("PRAGMA table_info(squad_room)")}:
                db.execute("ALTER TABLE squad_room ADD COLUMN revision TEXT")
        with self.db(write=True) as db:
            db.execute("INSERT OR IGNORE INTO owner VALUES(1,?)", (secrets.token_urlsafe(32),))

    @contextmanager
    def db(self, write=False):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            db.execute("PRAGMA cache_size=-1024")
            db.execute("PRAGMA max_page_count=131072")  # 512 MiB at the default page size.
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db
            db.commit()
        finally:
            db.close()

    def owner_key(self, rotate=False):
        with self.db(write=rotate) as db:
            if rotate:
                db.execute("UPDATE owner SET key=?", (secrets.token_urlsafe(32),))
                db.execute("DELETE FROM sessions")
                db.execute("UPDATE streams SET code=NULL,device=NULL,expiry=NULL")
                db.execute("DELETE FROM squad_members")
                db.execute("UPDATE squad_room SET invite_digest=NULL,revision=NULL")
            return db.execute("SELECT key FROM owner").fetchone()[0]

    def login(self, key):
        cred = credential(key)
        with self.db(write=True) as db:
            expected = db.execute("SELECT key FROM owner").fetchone()[0]
            if not hmac.compare_digest(credential(expected), cred):
                raise APIError(401, "unauthorized", "Invalid owner key.")
            token = secrets.token_urlsafe(32)
            db.execute("DELETE FROM sessions WHERE expires<=?", (self.clock(),))
            db.execute(
                "DELETE FROM sessions WHERE digest IN (SELECT digest FROM sessions ORDER BY rowid DESC LIMIT -1 OFFSET 15)"
            )
            db.execute(
                "INSERT INTO sessions VALUES(?,?)",
                (credential(token), int(self.clock()) + SESSION_TTL),
            )
            return token

    def check_session(self, token):
        cred = credential(token)
        with self.db() as db:
            if not db.execute(
                "SELECT 1 FROM sessions WHERE digest=? AND expires>?", (cred, self.clock())
            ).fetchone():
                raise APIError(401, "unauthorized", "Sign in to your hosted journal.")

    def logout(self, token):
        with self.db(write=True) as db:
            db.execute("DELETE FROM sessions WHERE digest=?", (credential(token),))

    def squad_members(self):
        # Snapshots are validated and serialized when written. Reuse those bytes
        # and close the read transaction before sending the roster to the client.
        with self.db() as db, BytesIO() as raw:
            room = db.execute("SELECT name,revision FROM squad_room WHERE id=1").fetchone()
            metadata = encoded({
                "roomName": room["name"] if room else None,
                "roomRevision": room["revision"] if room else None,
            })
            raw.write(metadata[:-1] + b',"members":[')
            rows = db.execute("SELECT id,name,received_at,snapshot FROM squad_members ORDER BY rowid")
            for index, row in enumerate(rows):
                if index:
                    raw.write(b",")
                member = encoded({
                    "id": row["id"], "name": row["name"], "receivedAt": row["received_at"],
                })
                raw.write(member[:-1] + b',"snapshot":')
                raw.write(row["snapshot"] if row["snapshot"] is not None else b"null")
                raw.write(b"}")
            raw.write(b"]}")
            return raw.getvalue()

    def create_squad_room(self, body):
        name = body.get("name")
        if set(body) != {"name"} or not isinstance(name, str) or not squad_label(name.strip(), 60):
            raise invalid("Enter a squad name (up to 60 characters).")
        name = name.strip()
        invite = secrets.token_urlsafe(32)
        revision = str(uuid.uuid4())
        with self.db(write=True) as db:
            db.execute(
                "INSERT INTO squad_room(id,name,invite_digest,revision) VALUES(1,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET name=excluded.name,invite_digest=excluded.invite_digest,revision=excluded.revision",
                (name, credential(invite), revision),
            )
        return {"name": name, "token": invite, "revision": revision}

    def revoke_squad_room_invite(self):
        with self.db(write=True) as db:
            db.execute("UPDATE squad_room SET invite_digest=NULL,revision=NULL")
        return {"ok": True}

    def join_squad(self, body):
        if set(body) != {"invite", "token", "snapshot"}:
            raise invalid("Supply the squad invitation and the new member's progress.")
        invite, member = credential(body["invite"]), credential(body["token"])
        if hmac.compare_digest(invite, member):
            raise invalid("Use a separate member credential.")
        now = int(self.clock() * 1000)
        snapshot = body["snapshot"]
        with self.db(write=True) as db:
            previous = db.execute(
                "SELECT id,snapshot,received_at FROM squad_members WHERE token_digest=?", (member,)
            ).fetchone()
            if previous is None:
                room = db.execute("SELECT invite_digest FROM squad_room WHERE id=1").fetchone()
                if not room or not room["invite_digest"] or not hmac.compare_digest(room["invite_digest"], invite):
                    raise APIError(401, "unauthorized", "This squad link is no longer active.")
                if db.execute("SELECT count(*) FROM squad_members").fetchone()[0] >= SQUAD_MEMBER_LIMIT:
                    raise APIError(409, "squad_limit", "This squad has no free member slots.")
            validate_squad(snapshot, now)
            if previous is None:
                sid = str(uuid.uuid4())
                db.execute("INSERT INTO squad_members(id,name,token_digest) VALUES(?,?,?)",
                           (sid, snapshot["name"], member))
                previous = {"id": sid, "snapshot": None, "received_at": None}
            # An already-joined member holds its own independent capability.
            # A lost join reply can be retried even after the shared link rotates.
            receipt = self.write_squad_progress(db, member, snapshot, previous, now)
        return {"id": previous["id"], **receipt}

    def create_squad_member(self, body):
        name = body.get("name")
        if set(body) != {"name"} or not isinstance(name, str) or not squad_label(name.strip(), 60):
            raise invalid("Enter a name for this squad invitation (up to 60 characters).")
        name = name.strip()
        sid, token = str(uuid.uuid4()), secrets.token_urlsafe(32)
        with self.db(write=True) as db:
            if db.execute("SELECT count(*) FROM squad_members").fetchone()[0] >= SQUAD_MEMBER_LIMIT:
                raise APIError(409, "squad_limit", "Remove an invitation before creating another.")
            db.execute(
                "INSERT INTO squad_members(id,name,token_digest) VALUES(?,?,?)",
                (sid, name, credential(token)),
            )
        return {"id": sid, "name": name, "token": token, "receivedAt": None, "snapshot": None}

    def check_squad(self, token):
        with self.db() as db:
            self.squad_member(db, token)

    @staticmethod
    def squad_member(db, token):
        cred = credential(token)
        if not db.execute("SELECT 1 FROM squad_members WHERE token_digest=?", (cred,)).fetchone():
            raise APIError(401, "unauthorized", "This squad invitation is no longer valid.")
        return cred

    def publish_squad(self, token, snapshot):
        now = int(self.clock() * 1000)
        with self.db(write=True) as db:
            cred = self.squad_member(db, token)
            validate_squad(snapshot, now)
            previous = db.execute(
                "SELECT snapshot,received_at FROM squad_members WHERE token_digest=?", (cred,)
            ).fetchone()
            return self.write_squad_progress(db, cred, snapshot, previous, now)

    @staticmethod
    def write_squad_progress(db, cred, snapshot, previous, now):
        raw = encoded(snapshot)
        if len(raw) > SQUAD_LIMIT:
            raise APIError(413, "too_large", "This squad progress snapshot is too large.")
        if previous["snapshot"] is not None:
            if previous["snapshot"] == raw:
                return {"receivedAt": previous["received_at"]}
            last = json.loads(previous["snapshot"])
            if (last["mode"], last["seasonId"]) != (snapshot["mode"], snapshot["seasonId"]):
                raise APIError(409, "scope_mismatch", "Create another squad invitation for this mode or season.")
            if snapshot["updatedAt"] <= last["updatedAt"]:
                raise APIError(409, "stale_squad_progress", "This invitation already has newer progress.")
        stored = db.execute(
            "SELECT coalesce(sum(length(snapshot)),0) FROM squad_members WHERE token_digest<>?", (cred,)
        ).fetchone()[0]
        if stored + len(raw) > SQUAD_TOTAL_LIMIT:
            raise APIError(409, "squad_limit", "The host's shared progress budget is full.")
        db.execute(
            "UPDATE squad_members SET snapshot=?,received_at=? WHERE token_digest=?", (raw, now, cred)
        )
        return {"receivedAt": now}

    def revoke_squad_member(self, sid):
        with self.db(write=True) as db:
            db.execute("DELETE FROM squad_members WHERE id=?", (stream_id(sid),))
        return {"ok": True}

    def leave_squad(self, token):
        with self.db(write=True) as db:
            removed = db.execute(
                "DELETE FROM squad_members WHERE token_digest=?", (credential(token),)
            )
            if not removed.rowcount:
                raise APIError(401, "unauthorized", "This squad invitation is no longer valid.")
        return {"ok": True}

    @contextmanager
    def read_backup(self, since=None, expected=None, previous=False):
        with self.db() as db:
            row = db.execute(
                "SELECT revision,digest FROM backups ORDER BY revision DESC LIMIT 1 OFFSET ?",
                (int(previous),),
            ).fetchone()
            rev = row[0] if row else 0
            stamp = row[1] if row else None
            if not row or (since == rev and stamp == expected):
                yield rev, stamp, 0, None
                return
            with db.blobopen("backups", "payload", rev, readonly=True) as blob:
                # RFC 1952 ISIZE is exact for our bounded single-member gzip files.
                blob.seek(-4, 2)
                size = int.from_bytes(blob.read(4), "little")
                blob.seek(0)
                with gzip.GzipFile(fileobj=blob) as raw:
                    yield rev, stamp, size, raw

    def save_backup(self, body):
        base = revision(body.get("baseRevision"))
        profile = body.get("profile")
        validate_backup(profile)
        raw = encoded(profile)
        if len(raw) > BACKUP_LIMIT:
            raise APIError(413, "too_large", "This full journal exceeds eight MiB.")
        stamp = digest(raw)
        compressed = gzip.compress(raw, compresslevel=1, mtime=0)
        with self.db(write=True) as db:
            row = db.execute(
                "SELECT revision,digest FROM backups ORDER BY revision DESC LIMIT 1"
            ).fetchone()
            current = row["revision"] if row else 0
            if row and row["digest"] == stamp:
                return {"revision": current, "digest": stamp}
            if base != current or body.get("baseDigest") != (row["digest"] if row else None):
                raise APIError(
                    409, "revision_conflict", "The hosted journal has changed.", revision=current
                )
            db.execute("INSERT INTO backups VALUES(?,?,?)", (current + 1, stamp, compressed))
            db.execute("DELETE FROM backups WHERE revision<?", (current,))
            db.execute("DELETE FROM backup_markers")
            # Index only this revision's per-character delivery markers. During an ACK
            # this avoids reading a potentially multi-MiB journal into the Pi's RAM.
            for char_key, char in profile["characters"].items():
                sid = char.get("companionStreamId")
                held = char.get("companionReview")
                if not isinstance(sid, str) or not isinstance(held, list):
                    continue
                db.executemany(
                    "INSERT OR IGNORE INTO backup_markers VALUES(?,?,?)",
                    (
                        (char_key, sid, r["id"])
                        for r in held
                        if isinstance(r, dict)
                        and r.get("stream") == sid
                        and isinstance(r.get("id"), str)
                        and (r.get("settled") is True or isinstance(r.get("inbox"), dict))
                    ),
                )
            return {"revision": current + 1, "digest": stamp}

    @staticmethod
    def stream(db, sid):
        row = db.execute("SELECT * FROM streams WHERE id=?", (stream_id(sid),)).fetchone()
        if not row:
            raise APIError(404, "unknown_stream", "This character has no hosted link.")
        return row

    def link(self, body):
        sid, mode, season = stream_id(body.get("streamId")), body.get("mode"), body.get("seasonId")
        scope(mode, season)
        code = base64.b32encode(secrets.token_bytes(10)).decode()
        expires = int(self.clock()) + CODE_TTL
        with self.db(write=True) as db:
            row = db.execute("SELECT * FROM streams WHERE id=?", (sid,)).fetchone()
            if row and (row["mode"], row["season"]) != (mode, season):
                raise APIError(
                    403, "scope_mismatch", "This journal belongs to another mode or season."
                )
            if not row and db.execute("SELECT count(*) FROM streams").fetchone()[0] >= 128:
                raise APIError(
                    409, "stream_limit", "Archive storage has reached its character limit."
                )
            db.execute(
                """INSERT INTO streams(id,mode,season,code,expiry) VALUES(?,?,?,?,?)
                       ON CONFLICT(id) DO UPDATE SET code=excluded.code,expiry=excluded.expiry""",
                (sid, mode, season, digest(code.encode()), expires),
            )
        return {
            "code": code,
            "expiresAt": expires,
            "streamId": sid,
            "mode": mode,
            "seasonId": season,
        }

    @staticmethod
    def identity(row):
        return {
            "streamId": row["id"],
            "mode": row["mode"],
            "seasonId": row["season"],
            "revision": row["revision"],
        }

    def pair(self, body):
        code = body.get("code")
        if not isinstance(code, str) or not re.fullmatch("[A-Z2-7]{16}", code):
            raise APIError(403, "pairing_denied", "The pairing code is invalid or expired.")
        with self.db(write=True) as db:
            row = db.execute(
                "SELECT * FROM streams WHERE code=? AND expiry>?",
                (digest(code.encode()), self.clock()),
            ).fetchone()
            if not row:
                raise APIError(403, "pairing_denied", "The pairing code is invalid or expired.")
            token = secrets.token_urlsafe(32)
            db.execute(
                "UPDATE streams SET code=NULL,expiry=NULL,device=? WHERE id=?",
                (credential(token), row["id"]),
            )
            return {**self.identity(row), "token": token}

    @staticmethod
    def device(db, token):
        row = db.execute("SELECT * FROM streams WHERE device=?", (credential(token),)).fetchone()
        if not row:
            raise APIError(401, "unpaired", "This device has been disconnected.")
        return row

    def check_device(self, token):
        with self.db() as db:
            self.device(db, token)

    def state(self, sid=None, token=None):
        with self.db() as db:
            row = self.stream(db, sid) if sid else self.device(db, token)
            active = self.writable(row)
            result = {
                **self.identity(row),
                "paired": row["device"] is not None,
                "profileName": row["name"],
                "eftProfile": row["eft"],
                "readOnly": not active,
                "active": active,
                "snapshotProfileRevision": row["profile_revision"],
                "snapshotFingerprint": row["fingerprint"],
                "codeExpiresAt": row["expiry"]
                if row["code"] and row["expiry"] > self.clock()
                else None,
            }
            if sid:
                result["batches"] = []
                if active:
                    records = db.execute(
                        "SELECT id,inbox FROM batches WHERE stream=? AND inbox IS NOT NULL ORDER BY seq LIMIT 8",
                        (sid,),
                    )
                    for batch in records:
                        result["batches"].append(
                            {"id": batch["id"], "inbox": json.loads(batch["inbox"])}
                        )
            return result

    def writable(self, row):
        return bool(
            row["revision"]
            and not row["read_only"]
            and (
                row["mode"] != "seasonal" or row["season_end"] and row["season_end"] > self.clock()
            )
        )

    @staticmethod
    def current_profile(db, body):
        saved = db.execute(
            "SELECT revision,digest FROM backups ORDER BY revision DESC LIMIT 1"
        ).fetchone()
        if (
            not saved
            or revision(body.get("profileRevision")) != saved["revision"]
            or body.get("profileDigest") != saved["digest"]
        ):
            raise APIError(
                409,
                "profile_conflict",
                "The hosted journal has changed. Check its current revision.",
                profileRevision=saved["revision"] if saved else 0,
            )
        return saved["revision"]

    def save_pack(self, sid, body):
        base = revision(body.get("baseRevision"))
        fingerprint = body.get("snapshotFingerprint")
        if fingerprint is not None and (
            not isinstance(fingerprint, str) or not re.fullmatch("[a-f0-9]{64}", fingerprint)
        ):
            raise invalid("Invalid scanner fingerprint.")
        pack = body.get("pack")
        profile, eft, end = validate_pack(pack)
        raw = encoded(pack)
        size = len(raw)
        stamp = digest(raw)
        compressed = gzip.compress(raw, compresslevel=1, mtime=0)
        with self.db(write=True) as db:
            row = self.stream(db, sid)
            profile_rev = self.current_profile(db, body)
            if (profile["mode"], profile.get("seasonId")) != (row["mode"], row["season"]) or (
                eft and row["eft"] and row["eft"] != eft
            ):
                raise APIError(
                    403, "scope_mismatch", "This pack belongs to another character or season."
                )
            if row["digest"] == stamp:
                if row["profile_revision"] != profile_rev or row["fingerprint"] != fingerprint:
                    db.execute(
                        "UPDATE streams SET profile_revision=?,fingerprint=? WHERE id=?",
                        (profile_rev, fingerprint, sid),
                    )
                return {"revision": row["revision"]}
            if row["revision"] != base:
                raise APIError(
                    409,
                    "revision_conflict",
                    "The scanner pack has changed.",
                    revision=row["revision"],
                )
            db.execute(
                "INSERT OR REPLACE INTO packs(stream,payload,size) VALUES(?,?,?)",
                (sid, compressed, size),
            )
            db.execute(
                "UPDATE streams SET revision=revision+1,name=?,eft=coalesce(eft,?),digest=?,read_only=?,season_end=?,profile_revision=?,fingerprint=? WHERE id=?",
                (
                    profile["name"],
                    eft,
                    stamp,
                    int(pack.get("readOnly", False)),
                    end,
                    profile_rev,
                    fingerprint,
                    sid,
                ),
            )
            return {"revision": base + 1}

    @contextmanager
    def read_pack(self, token):
        # A consistent revision and bytes with no full catalogue in RAM on download.
        with self.db() as db:
            row = self.device(db, token)
            pack = db.execute(
                "SELECT rowid,size FROM packs WHERE stream=?", (row["id"],)
            ).fetchone()
            if not pack:
                raise APIError(404, "no_snapshot", "The web journal has not published a pack yet.")
            with (
                db.blobopen("packs", "payload", pack["rowid"], readonly=True) as blob,
                gzip.GzipFile(fileobj=blob) as raw,
            ):
                yield row["revision"], pack["size"], raw

    def revoke(self, sid=None, token=None):
        with self.db(write=True) as db:
            row = self.stream(db, sid) if sid else self.device(db, token)
            db.execute(
                "UPDATE streams SET code=NULL,expiry=NULL,device=NULL WHERE id=?", (row["id"],)
            )
            return {"ok": True}

    def approve(self, token, body):
        batch, base = stream_id(body.get("id")), revision(body.get("baseRevision"))
        inbox = body.get("inbox")
        if (
            not isinstance(inbox, dict)
            or inbox.get("kind") != KIND
            or type(inbox.get("schemaVersion")) is not int
            or inbox["schemaVersion"] != 1
        ):
            raise invalid("Unsupported approved quest inbox.")
        events = inbox.get("events")
        if not isinstance(events, list) or not 1 <= len(events) <= 500:
            raise invalid("Choose between one and 500 approved quest notifications.")
        try:
            bound = make_binding(inbox["mode"], inbox["seasonId"], inbox["profile"])
            normalized = {
                "kind": KIND,
                "schemaVersion": 1,
                **bound,
                "events": [receipt(event, bound) for event in events],
            }
        except (ValueError, TypeError, KeyError) as err:
            raise invalid(
                "The quest notifications do not match the selected game character."
            ) from err
        payload = encoded(normalized)
        stamp = digest(payload)
        with self.db(write=True) as db:
            row = self.device(db, token)
            sid = row["id"]
            if (
                (row["mode"], row["season"]) != (bound["mode"], bound["seasonId"])
                or row["eft"]
                and row["eft"] != bound["profile"]
            ):
                raise APIError(
                    403, "scope_mismatch", "These receipts belong to another game character."
                )
            old = db.execute(
                "SELECT digest,inbox IS NULL AS acked FROM batches WHERE stream=? AND id=?",
                (sid, batch),
            ).fetchone()
            if old:
                if old["digest"] != stamp:
                    raise APIError(
                        409, "batch_conflict", "This batch ID already identifies other receipts."
                    )
                return {"id": batch, "acked": bool(old["acked"])}
            if not self.writable(row):
                raise APIError(
                    409,
                    "inactive_journal",
                    "This journal is archived or has no writable scanner pack.",
                )
            if row["revision"] != base:
                raise APIError(
                    409,
                    "revision_conflict",
                    "Check the latest scanner pack.",
                    revision=row["revision"],
                )
            if (
                db.execute(
                    "SELECT count(*) FROM batches WHERE stream=? AND inbox IS NOT NULL", (sid,)
                ).fetchone()[0]
                >= 128
            ):
                raise APIError(429, "inbox_full", "Open this journal to collect pending approvals.")
            db.execute(
                "INSERT INTO batches(id,stream,digest,inbox) VALUES(?,?,?,?)",
                (batch, sid, stamp, payload),
            )
            db.execute("UPDATE streams SET eft=coalesce(eft,?) WHERE id=?", (bound["profile"], sid))
            return {"id": batch, "acked": False}

    def batch_status(self, token, batch):
        with self.db() as db:
            row = self.device(db, token)
            result = db.execute(
                "SELECT inbox IS NULL AS acked FROM batches WHERE stream=? AND id=?",
                (row["id"], stream_id(batch)),
            ).fetchone()
            if not result:
                raise APIError(404, "unknown_batch", "This device has no such batch.")
            return {"id": batch, "acked": bool(result["acked"])}

    def ack(self, sid, body):
        ids = body.get("batchIds")
        if not isinstance(ids, list) or not 1 <= len(ids) <= 100:
            raise invalid("Select one to 100 batches to acknowledge.")
        ids = {stream_id(value) for value in ids}
        with self.db(write=True) as db:
            row = self.stream(db, sid)
            pending = []
            for batch in ids:
                rec = db.execute(
                    "SELECT inbox IS NOT NULL FROM batches WHERE stream=? AND id=?", (sid, batch)
                ).fetchone()
                if not rec:
                    raise invalid("A batch does not belong to this character.")
                if rec[0]:
                    pending.append(batch)
            if pending:
                self.current_profile(db, body)
                char_key = "seasonal." + row["season"] if row["mode"] == "seasonal" else row["mode"]
                for batch in pending:
                    if not db.execute(
                        "SELECT 1 FROM backup_markers WHERE character=? AND stream=? AND batch=?",
                        (char_key, sid, batch),
                    ).fetchone():
                        raise APIError(
                            409,
                            "ack_missing",
                            "The saved character has not recorded this batch yet.",
                        )
                db.executemany(
                    "UPDATE batches SET inbox=NULL WHERE stream=? AND id=?",
                    ((sid, batch) for batch in pending),
                )
        return {"ok": True}
