"""Approved, character-bound receipts exchanged with the local Mayotarkov journal."""
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile

HEX_ID = re.compile(r"[0-9a-f]{24}", re.I)
EVENT_ID = re.compile(r"(?:[a-f0-9]{24,64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})", re.I)
MODES = {"regular", "pve", "seasonal"}
MAX_EVENTS = 30000
MAX_BYTES = 16 * 1024 * 1024
KIND = "mayotarkov.quest-inbox"
PRIVATE_KIND = "mayotarkov.pending-local-review"


def make_binding(mode, season, profile):
    if (mode not in MODES or not isinstance(profile,str) or not HEX_ID.fullmatch(profile)
            or (mode == "seasonal" and (not isinstance(season,str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}",season)))
            or (mode != "seasonal" and season is not None)):
        raise ValueError("Choose a game character identified in this journal’s mode.")
    return {"mode":mode, "seasonId":season, "profile":profile.lower()}


def epoch(value):
    return type(value) is int and 0 < value < 253402300800000


def receipt(event, binding=None):
    if (not isinstance(event,dict) or not isinstance(event.get("questId"),str)
            or not HEX_ID.fullmatch(event["questId"]) or event.get("status") not in ("active","failed","completed")
            or event.get("timeSource") not in ("message","log") or not epoch(event.get("time"))):
        raise ValueError("Unsupported quest notification.")
    if binding:
        for field, expected in binding.items():
            if field in event:
                provided = event[field]
                if field == "profile" and isinstance(provided,str):
                    provided = provided.lower()
                if provided != expected:
                    raise ValueError("A quest notification belongs to a different character, mode or season.")
    row = {key:event[key] for key in ("questId","status","time","timeSource")}
    row["questId"] = row["questId"].lower()
    if "observedAt" in event:
        if not epoch(event["observedAt"]):
            raise ValueError("Invalid quest notification time.")
        row["observedAt"] = event["observedAt"]
    if "eventId" in event:
        if not isinstance(event["eventId"],str) or not EVENT_ID.fullmatch(event["eventId"]):
            raise ValueError("Invalid quest notification ID.")
        row["eventId"] = event["eventId"].lower()
    return row


def receipt_key(row):
    # A redelivery can share a message ID but conflict on status, or improve upon a
    # fallback log timestamp. Preserve those distinctions for the journal reconciler.
    return (row["questId"], row["status"], row.get("eventId",""), row["timeSource"],
            row["time"] if not row.get("eventId") or row["timeSource"] == "message" else 0)


def read_inbox(path, binding, kind=KIND):
    try:
        with path.open("rb") as stream:
            raw = stream.read(MAX_BYTES + 1)
    except FileNotFoundError:
        return []
    if len(raw) > MAX_BYTES:
        raise ValueError("The changes file is too large. Choose a separate inbox.")
    try:
        doc = json.loads(raw.decode("utf-8-sig"))
    except (ValueError, UnicodeError) as err:
        raise ValueError("The selected file is not a readable Mayotarkov quest inbox.") from err
    if not isinstance(doc,dict) or doc.get("kind") != kind or (type(doc.get("schemaVersion")) is not int or doc["schemaVersion"] != 1):
        raise ValueError("Choose a new file or an existing Mayotarkov quest inbox. Your character export stays separate.")
    if any(field not in doc or doc[field] != value for field,value in binding.items()):
        raise ValueError("This changes file belongs to a different game character, mode or season.")
    rows = doc.get("events")
    if not isinstance(rows,list) or len(rows) > MAX_EVENTS:
        raise ValueError("The changes file contains too many or unreadable notifications.")
    return [receipt(row,binding) for row in rows]


@contextmanager
def _exclusive(path):
    # Keep one stable sibling lock across atomic replace and process crashes.
    lock = path.with_name(path.name + ".lock")
    with lock.open("a+b") as handle:
        if handle.tell() == 0:
            handle.write(b"0")
            handle.flush()
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(handle,fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == "nt":
                msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)
            else:
                fcntl.flock(handle,fcntl.LOCK_UN)


def merge_approved(path, binding, approved, *, create=False):
    """Create a user-chosen inbox or merge only a reviewed batch into its latest contents."""
    with _exclusive(path):
        if not create and not path.is_file():
            raise ValueError("The changes file is missing. Reconnect it before sending.")
        old = read_inbox(path,binding)
        seen = {receipt_key(row) for row in old}
        merged = list(old)
        for event in approved:
            row = receipt(event,binding)
            key = receipt_key(row)
            if key not in seen:
                merged.append(row)
                seen.add(key)
        if len(merged) > MAX_EVENTS:
            raise ValueError("This changes file is full. Choose a new inbox.")
        if path.exists() and len(old) == len(merged):
            return 0
        _replace(path, KIND, binding, merged)
        return len(merged)-len(old)


def _replace(path, kind, binding, rows):
    if len(rows) > MAX_EVENTS:
        raise ValueError("This changes file is full.")
    doc = {"schemaVersion":1,"kind":kind,**binding,"events":rows}
    encoded = json.dumps(doc,ensure_ascii=True,separators=(",",":")).encode()
    if len(encoded) > MAX_BYTES:
        raise ValueError("This changes file is full.")
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".mayotarkov-", delete=False) as tmp:
            tmp_path = Path(tmp.name)
            tmp.write(encoded)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp_path,path)
    finally:
        if tmp_path:
            tmp_path.unlink(missing_ok=True)


def observation_id(row):
    return row.get("eventId") or "/".join((row["questId"],row["status"],str(row["time"])))


def _path_for(directory, scope):
    digest = hashlib.sha256(json.dumps(scope).encode()).hexdigest()
    return directory/"log-review"/(digest+".json")


def pending_path(directory, folder, binding):
    scope = [os.path.normcase(str(folder.resolve())),binding["mode"],binding["seasonId"],binding["profile"]]
    return _path_for(directory,scope)


def migrate_pending(directory, folder, binding, journal):
    # Early installations used a filename and display name in the private queue key.
    # Migrate only the verified original connection and never scan unrelated buffers.
    legacy = _path_for(directory,[*journal,os.path.normcase(str(folder.resolve())),binding["profile"]])
    if not legacy.is_file():
        return
    target = pending_path(directory,folder,binding)
    with _exclusive(legacy), _exclusive(target):
        old = read_inbox(legacy,binding,PRIVATE_KIND)
        current = read_inbox(target,binding,PRIVATE_KIND)
        seen = {receipt_key(row) for row in current}
        current.extend(row for row in old if receipt_key(row) not in seen)
        _replace(target,PRIVATE_KIND,binding,current)
        legacy.unlink(missing_ok=True)


def reconcile_buffer(path, binding, result, since, now, approved, names):
    # Source evidence supersedes cached receipts. If a rotation removes the original
    # altogether, retain the earlier scoped observation until the user reviews it.
    path.parent.mkdir(parents=True,exist_ok=True)
    observed = set(result["observations"])
    partial = result.get("partialScopes",{})
    times = result.get("receivedAt",{})
    def retained(row):
        identity = observation_id(row)
        if times.get(identity,0) > row.get("observedAt", row["time"]):
            return True  # A later redelivery cannot change the first verified owner.
        if identity in observed:
            return False
        mode, profile = partial.get(identity,(None,None))
        return (not mode or mode == binding["mode"]) and (not profile or profile == binding["profile"])
    with _exclusive(path):
        old = read_inbox(path,binding,PRIVATE_KIND)
        old_ids = {observation_id(row) for row in old}
        prior = [dict(row,**binding) for row in old if retained(row)]
        # Changing the display date or exporting a different quest catalogue must
        # not discard a previously collected receipt after its source rotates.
        recent = [row for row in result["events"] if observation_id(row) in old_ids or
                  (row["time"] >= since and (names is None or row["questId"] in names))]
        stored = pending_events([*prior,*recent],binding,0,now,approved)
        if stored != old:
            _replace(path,PRIVATE_KIND,binding,stored)
        return [row for row in stored if row["time"] >= since and (names is None or row["questId"] in names)]


def cutoff(day, minimum, now):
    try:
        parsed = datetime.strptime(day, "%Y-%m-%d")
        if parsed.strftime("%Y-%m-%d") != day:
            raise ValueError()
        start = int(parsed.timestamp()*1000)
    except (ValueError, TypeError, OSError, OverflowError) as err:
        raise ValueError("Enter the starting date as YYYY-MM-DD.") from err
    if start < 0 or start > now:
        raise ValueError("Choose today or an earlier starting date.")
    return max(start,minimum if epoch(minimum) else 0)


def pending_events(events, binding, since, now, approved, names=None):
    seen = {receipt_key(row) for row in approved}
    pending = []
    for event in sorted(events,key=lambda e:e["time"]):
        if event.get("profile") != binding["profile"] or event.get("mode") != binding["mode"]:
            continue
        row = receipt(event)
        key = receipt_key(row)
        if key in seen or not since <= row["time"] <= now or (names is not None and row["questId"] not in names):
            continue
        seen.add(key)
        pending.append(row)
    return pending
