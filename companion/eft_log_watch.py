"""Incremental, read-only EFT log reader. Cache only quest receipts and self-selection markers."""
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import stat


STAMP = r"\d{4}[.-]\d{2}[.-]\d{2}_\d{1,2}-\d{2}-\d{2}(?:[ _]\d+(?:\.\d+)*)?"
SESSION = re.compile(r"log_(" + STAMP + r")", re.I)
LOG = re.compile(r"(?:(?:log_)?(" + STAMP + r")[ _]+)?(application|backend|push-notifications|notifications|output)(?:_\d+)?\.log", re.I)
from quest_inbox import observation_id

HEADER = re.compile(rb"^(?:\xef\xbb\xbf)?(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,7}))?(?:[ \t]*(Z|[+-]\d{2}:?\d{2}))?(?:[ \t]+\d+)?\|")
FIELDS = re.compile(r"(?:[\d.]+\|)?(?:Trace|Debug|Info|Warning|Warn|Error|Critical|Fatal)\|(?:output\|)?(application|backend|(?:push-)?notifications)\|(.*)", re.I)
PROFILE = re.compile(r"(Select(?:ed)?Profile|PrepareSelectedProfileLocally|CompleteSelectedProfile)\s+ProfileId:\s*([0-9a-f]{24})\s+AccountId:\s*\d+\s*", re.I)
CHAT = re.compile(r"Got notification\s*\|\s*(?:ChatMessageReceived|new_message)\s*(?:[|:]\s*)?([\[{].*)?", re.I)
BACKEND = re.compile(r"WebSocketSharp - message received:\s+NOTIFICATION\s+[0-9a-f]{24}\s+new_message\s+(\[.*)", re.I)
DIRECT = re.compile(r"NOTIFICATION\|[0-9a-f]{24}\|ChatMessageReceived\|\s*(\[.*)", re.I)
TEMPLATE = re.compile(r"([0-9a-f]{24})\s+(\S+)")
EVENT_ID = re.compile(r"(?:[0-9a-f]{24,64}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})", re.I)
MODES = {"regular":"regular", "pvp":"regular", "pve":"pve", "pvpseason":"seasonal", "seasonal":"seasonal", "szn":"seasonal"}
SUFFIXES = {"description":(10, "active"), "failMessageText":(11, "failed"), "0":(11, "failed"), "successMessageText":(12, "completed")}
MAX_RECORD = 512 * 1024
MAX_FILE = 128 * 1024 * 1024
SCAN_BUDGET = 256 * 1024 * 1024


def _timestamp(match):
    date, clock, fraction, zone = match.groups()
    stamp = date + b"T" + clock + b"." + (fraction or b"")[:3].ljust(3, b"0") + (zone or b"")
    # EFT records local wall time unless the prefix supplies an offset.
    return round(datetime.fromisoformat(stamp.decode("ascii")).timestamp() * 1000)


def _event(envelope, observed, batch):
    if not isinstance(envelope, dict) or ((batch or "type" in envelope) and envelope.get("type") != "new_message"):
        return None
    message = envelope.get("message")
    if not isinstance(message, dict) or not isinstance(message.get("templateId"), str):
        return None
    template = TEMPLATE.fullmatch(message["templateId"])
    status = SUFFIXES.get(template[2]) if template else None
    if not status or type(message.get("type")) is not int or status[0] != message["type"]:
        return None
    seconds = message.get("dt")
    has_time = type(seconds) is int and 0 < seconds < 253402300800
    row = {"questId":template[1], "status":status[1], "time":seconds * 1000 if has_time else observed,
           "timeSource":"message" if has_time else "log"}
    if row["time"] != observed:
        row["observedAt"] = observed
    for value in (message.get("_id"), envelope.get("eventId")):
        if isinstance(value, str) and EVENT_ID.fullmatch(value):
            row["eventId"] = value.lower()
            break
    return row


def _parse(record):
    header = HEADER.match(record)
    if not header:
        return []
    try:
        first, _, tail = record[header.end():].decode("utf-8").partition("\n")
        first = first.rstrip("\r")
        direct = DIRECT.fullmatch(first)
        if direct:
            body = direct[1]
        else:
            fields = FIELDS.fullmatch(first)
            if not fields:
                return []
            channel, body = fields[1].lower(), fields[2]
            if channel == "application":
                if body.lower().startswith("session mode:"):
                    return [{"time":_timestamp(header), "mode":MODES.get(body.partition(":")[2].strip().lower())}]
                marker = PROFILE.fullmatch(body)
                if not marker:
                    return []
                name = "preparing" if marker[1].lower() == "prepareselectedprofilelocally" else "profile"
                return [{"time":_timestamp(header), name:marker[2].lower()}]
            chat = (BACKEND if channel == "backend" else CHAT).fullmatch(body)
            if not chat:
                return []
            body = chat[1] or ""
        content = (body + "\n" + tail).lstrip()
        if not content.startswith(("{", "[")):
            return []
        # A partial next header can already follow the closing JSON delimiter.
        payload, _ = json.JSONDecoder().raw_decode(content)
        observed = _timestamp(header)
    except (ValueError, RecursionError, OverflowError, OSError):
        return []
    batch = isinstance(payload, list)
    entries = payload if batch else [payload]
    return [event for envelope in entries if (event := _event(envelope, observed, batch))]


if os.name == "nt":
    import ctypes
    from ctypes import wintypes
    import msvcrt

    GENERIC_READ, SHARE_READ_WRITE_DELETE, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL = 0x80000000, 7, 3, 0x80
    _kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    _create_file = _kernel.CreateFileW
    _create_file.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID,
                             wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    _create_file.restype = wintypes.HANDLE


def _open_log(path):
    if os.name != "nt":
        return path.open("rb")
    # Python's ordinary CRT file descriptor does not share delete access. EFT must
    # remain free to rotate/rename an active file throughout a scan.
    handle = _create_file(str(path), GENERIC_READ, SHARE_READ_WRITE_DELETE, None, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, None)
    if handle == wintypes.HANDLE(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY)
    except OSError:
        _kernel.CloseHandle(wintypes.HANDLE(handle))
        raise
    return os.fdopen(fd, "rb")


def _signature(stream, size):
    digest = hashlib.blake2s(digest_size=16)
    for position in (0, max(0, size - 256)):
        stream.seek(position)
        digest.update(stream.read(min(size, 256)))
    return digest.digest()


@dataclass
class _Snapshot:
    size: int
    modified: int
    identity: tuple
    signature: bytes
    tail_start: int
    oversized: bool
    mid_line: bool
    stable: list
    tail: list


def _read(path, old, budget):
    with _open_log(path) as stream:
        info = os.fstat(stream.fileno())
        size = info.st_size
        identity = (info.st_dev, info.st_ino)
        if old and identity == old.identity and (size, info.st_mtime_ns) == (old.size, old.modified):
            return old
        append = old and identity == old.identity and size > old.size and _signature(stream, old.size) == old.signature
        if not append and size > MAX_FILE:
            return None
        start = old.tail_start if append else 0
        if size - start > budget[0]:
            return None
        budget[0] -= size - start
        stable = list(old.stable) if append else []
        stream.seek(start)
        tail_start, position = start, start
        record = bytearray()
        oversized = bool(append and old.oversized)
        line_start = not (append and old.mid_line)
        last_line_start = start if line_start else None
        while position < size:
            part = stream.readline(min(MAX_RECORD + 1, size - position))
            if not part:
                # The game truncated/replaced this file after our initial fstat.
                return None
            if line_start:
                last_line_start = position
            if line_start and HEADER.match(part):
                if record and not oversized:
                    stable.extend(_parse(record))
                tail_start, record, oversized = position, bytearray(), False
            if not oversized:
                if len(record) + len(part) <= MAX_RECORD:
                    record.extend(part)
                else:
                    oversized = True
                    record.clear()
            position += len(part)
            line_start = part.endswith(b"\n")
        tail = _parse(record) if record and not oversized else []
        # Resume at the last header because the final UTF-8/JSON payload may still be open.
        mid_line = False
        if oversized:
            # Drop oversized raw records. Preserve a small incomplete line in case
            # it is the beginning of a new header; never rescan an enormous line.
            if not line_start and last_line_start is not None and size - last_line_start <= MAX_RECORD:
                tail_start = last_line_start
            else:
                tail_start, mid_line = size, not line_start
        return _Snapshot(size, info.st_mtime_ns, identity, _signature(stream, size), tail_start, oversized, mid_line, stable, tail)


def _canonical(stamp):
    return re.sub(r"^(\d{4})-(\d{2})-(\d{2})", r"\1.\2.\3", stamp).replace(" ", "_") if stamp else ""


def _linked(entry):
    # On Windows a junction could otherwise allow an unrelated directory outside Logs.
    return entry.is_symlink() or bool(getattr(entry.lstat(), "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _session_files(folder):
    sessions = defaultdict(lambda: defaultdict(list))

    def add(entry, session):
        match = LOG.fullmatch(entry.name)
        if not match or _linked(entry) or not entry.is_file():
            return
        embedded = _canonical(match[1])
        if session and embedded and session != embedded:
            return
        key = session or embedded or ("single/" + entry.name)
        sessions[key][match[2].lower()].append(entry)

    selected = SESSION.fullmatch(folder.name)
    for entry in folder.iterdir():
        sub = SESSION.fullmatch(entry.name)
        try:
            if not selected and sub and not _linked(entry) and entry.is_dir():
                for member in entry.iterdir():
                    add(member, _canonical(sub[1]))
            else:
                add(entry, _canonical(selected[1]) if selected else "")
        except FileNotFoundError:
            continue  # Session rotation during enumeration.
    return sessions


def _timeline(markers):
    times = defaultdict(lambda: defaultdict(set))
    for marker in markers:
        for field in ("mode", "profile", "preparing"):
            if field in marker:
                times[marker["time"]][field].add(marker[field])
    mode = profile = None
    disputed_mode = disputed_profile = False
    points = []
    for time, fields in sorted(times.items()):
        modes, profiles, prepares = fields["mode"], fields["profile"], fields["preparing"]
        if prepares and not (len(prepares) == 1 and prepares == profiles):
            profiles.add(None)
        old_mode = mode
        if modes:
            mode = next(iter(modes)) if len(modes) == 1 else None
            disputed_mode = mode is None
        if profiles:
            profile = next(iter(profiles)) if len(profiles) == 1 else None
            disputed_profile = profile is None
        elif old_mode and mode != old_mode:
            profile = None
            disputed_profile = False
        points.append((time, mode, profile, disputed_mode or disputed_profile))
    return points


def _context(times, points, event, observed):
    """Distinguish a missing shard from affirmative conflicting or transitional markers."""
    index = bisect_right(times, observed) - 1
    delivery = points[index] if index >= 0 else None
    original = []
    if event["timeSource"] == "message":
        start = event["time"]
        end = start + 999 if start > observed else min(start + 999, observed)
        lo = max(0, bisect_right(times, start) - 1)
        original = points[lo:bisect_right(times, end)]
    evidence = ([delivery] if delivery else []) + original
    modes = {p[1] for p in evidence if p[1]}
    profiles = {p[2] for p in evidence if p[2]}
    conflict = any(p[3] for p in evidence) or len(modes) > 1 or len(profiles) > 1
    binding = None
    if delivery and delivery[1] and delivery[2] and not conflict:
        reached = event["timeSource"] != "message" or any(p[1:3] == delivery[1:3] for p in original)
        if reached:
            binding = delivery[1:3]
    return binding, conflict, modes, profiles


def _resolve(sessions):
    profiles, receipts, evidence = {}, {}, {}
    for context, events in sessions:
        points = _timeline(context)
        times = [point[0] for point in points]
        for time, mode, profile, _ in points:
            if mode and profile:
                profiles[mode, profile] = max(time, profiles.get((mode, profile), 0))
        for event in events:
            observed = event.get("observedAt", event["time"])
            binding, conflict, modes, selected = _context(times, points, event, observed)
            identity = observation_id(event)
            old = evidence.get(identity)
            if old is None or observed < old[0]:
                evidence[identity] = (observed, bool(binding) or conflict, modes, selected)
            elif observed == old[0]:
                evidence[identity] = (observed, old[1] or bool(binding) or conflict, old[2] | modes, old[3] | selected)
            key = event.get("eventId") or (event["questId"], event["status"], event["time"], binding)
            previous = receipts.get(key)
            if previous is None or observed < previous[0]:
                receipts[key] = (observed, binding, event)
            elif observed == previous[0]:
                prior = previous[2]
                if previous[1] != binding or (event["questId"], event["status"]) != (prior["questId"], prior["status"]):
                    receipts[key] = (observed, None, prior)
                elif event["timeSource"] == "message":
                    receipts[key] = (observed, binding, event)
    result = []
    for observed, binding, event in receipts.values():
        if binding:
            profiles[binding] = max(observed, profiles.get(binding, 0))
            result.append(dict(event, mode=binding[0], profile=binding[1]))
    # Fully attributed or explicitly contradicted receipts replace cached evidence.
    # A partial timeline retracts only bindings it actually contradicts.
    observations, partial, received_at = [], {}, {}
    for identity, (when, replace, modes, selected) in evidence.items():
        received_at[identity] = when
        if replace or len(modes) > 1 or len(selected) > 1:
            observations.append(identity)
        elif modes or selected:
            partial[identity] = [next(iter(modes),None),next(iter(selected),None)]
    return {"events":sorted(result, key=lambda row: (row["time"], row["questId"], row["status"])),
            "profiles":[{"mode":m, "profile":p, "time":t} for (m, p), t in sorted(profiles.items(), key=lambda pair: (-pair[1], pair[0]))],
            "unassigned":len(receipts) - len(result), "observations":sorted(observations),
            "partialScopes":partial, "receivedAt":received_at}


class LogWatcher:
    """Scan only supported files inside the selected Logs folder (or one EFT session)."""

    def __init__(self, folder):
        self.folder = Path(folder)
        self._cache = {}

    def scan(self):
        files = _session_files(self.folder)
        seen = set()
        skipped = 0
        budget = [SCAN_BUDGET]
        sessions = []

        def read(paths):
            nonlocal skipped
            records = []
            complete = bool(paths)
            for path in paths:
                seen.add(path)
                try:
                    snapshot = _read(path, self._cache.get(path), budget)
                except OSError:
                    snapshot = None
                if snapshot is None:
                    skipped += 1
                    complete = False
                else:
                    self._cache[path] = snapshot
                    records.extend(snapshot.stable)
                    records.extend(snapshot.tail)
            return records, complete

        for session in sorted(files, reverse=True):
            group = files[session]
            app, app_ok = read(group["application"])
            notifications, notif_ok = read(group["push-notifications"] + group["notifications"])
            backend, backend_ok = read(group["backend"])
            mirror, mirror_ok = ([], False)
            if not app_ok or not (notif_ok or backend_ok):
                mirror, mirror_ok = read(group["output"])
            context = app + mirror if app_ok else mirror if mirror_ok else []
            sessions.append(([r for r in context if "questId" not in r],
                             [r for r in notifications + backend + mirror if "questId" in r]))
        self._cache = {p:s for p, s in self._cache.items() if p in seen}
        return dict(_resolve(sessions), files=len(seen), skipped=skipped, sessions=len(sessions))
