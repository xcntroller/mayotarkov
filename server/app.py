"""Serve the built journal and its same-origin API on a small personal host."""

import argparse
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import threading
import time
from contextlib import closing
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

from .store import (
    BACKUP_LIMIT,
    BATCH_LIMIT,
    SESSION_TTL,
    SNAPSHOT_LIMIT,
    SQUAD_LIMIT,
    APIError,
    Store,
    encoded,
    invalid,
)

PREFIX = "/api/v2"
CSP = (
    "default-src 'self'; base-uri 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' https: data: blob:; connect-src 'self' https://json.tarkov.dev https://api.tarkov.dev; "
    "worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; form-action 'self'"
)


def site_origin(value):
    p = urlsplit(value)
    if (
        p.username is not None
        or not p.hostname
        or p.query
        or p.fragment
        or p.path not in ("", "/")
        or not re.fullmatch(r"[A-Za-z0-9.\[\]:-]+", p.netloc)
        or p.scheme not in ("https", "http")
        or p.scheme == "http"
        and p.hostname not in ("localhost", "127.0.0.1", "::1")
    ):
        raise ValueError(
            "MAYOTARKOV_ORIGIN must be the exact HTTPS origin, or an HTTP loopback development origin."
        )
    port = p.port
    if port == 0:
        raise ValueError("Invalid site origin port.")
    host = "[" + p.hostname + "]" if ":" in p.hostname else p.hostname
    default_port = 443 if p.scheme == "https" else 80
    authority = host if port in (None, default_port) else f"{host}:{port}"
    return p.scheme + "://" + authority


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 32

    def __init__(self, address, origin, static, data):
        self.origin = site_origin(origin)
        self.host = urlsplit(self.origin).netloc
        self.secure = self.origin.startswith("https://")
        self.cookie = "__Host-mayotarkov" if self.secure else "mayotarkov-dev"
        self.static = Path(static).resolve(strict=True)
        if not (self.static / "index.html").is_file():
            raise ValueError("Build the journal before running its host.")
        if Path(data).resolve().is_relative_to(self.static):
            raise ValueError("Data must live outside the static asset directory.")
        self.store = Store(data)
        self.clients = threading.BoundedSemaphore(24)
        self.heavy = threading.BoundedSemaphore(1)
        self.attempt_lock = threading.Lock()
        self.attempts = {}
        super().__init__(address, Handler)

    def auth_attempt(self, group, limit=30):
        # Constant-size counters. Never trust a client-supplied forwarding header.
        minute = int(time.monotonic() // 60)
        with self.attempt_lock:
            period, count = self.attempts.get(group, (-1, 0))
            count = count + 1 if period == minute else 1
            self.attempts[group] = (minute, count)
            if count > limit:
                raise APIError(429, "rate_limited", "Too many attempts. Try again in a minute.")

    def get_request(self):
        sock, peer = super().get_request()
        sock.settimeout(15)
        return sock, peer

    def process_request(self, request, address):
        if not self.clients.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.clients.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.clients.release()


def valid_json(raw):
    def reject(_):
        raise ValueError("Invalid numeric constant")

    try:
        data = json.loads(raw.decode("utf-8"), parse_constant=reject)
    except (ValueError, UnicodeError, RecursionError) as err:
        raise invalid("Send valid UTF-8 JSON.") from err
    if not isinstance(data, dict):
        raise invalid("Send a JSON object.")
    return data


class Handler(BaseHTTPRequestHandler):
    server_version = "Mayotarkov"
    sys_version = ""

    def log_message(self, *args):
        # Journal and auth traffic stays out of console and access logs.
        pass

    def one(self, name):
        values = self.headers.get_all(name, [])
        if len(values) > 1:
            raise invalid("Duplicate HTTP header.")
        return values[0] if values else ""

    def headers_for(self, status, mime, size, cache="no-store", **extra):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", cache)
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", CSP)
        for k, v in extra.items():
            self.send_header(k, str(v))
        self.end_headers()

    def reply(self, status, data, **extra):
        self.reply_json(status, encoded(data), **extra)

    def reply_json(self, status, raw, **extra):
        self.headers_for(status, "application/json; charset=utf-8", len(raw), **extra)
        if self.command != "HEAD":
            self.wfile.write(raw)

    def static_file(self, path):
        if self.command not in ("GET", "HEAD"):
            raise APIError(405, "method_not_allowed", "Unsupported HTTP method.")
        name = unquote(path, errors="strict")
        if (
            not name.startswith("/")
            or "\\" in name
            or any(part.startswith(".") for part in name.split("/"))
        ):
            raise APIError(404, "not_found", "Unknown asset.")
        target = (self.server.static / (name.lstrip("/") or "index.html")).resolve()
        if not target.is_relative_to(self.server.static) or not target.is_file():
            raise APIError(404, "not_found", "Unknown asset.")
        mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if target.suffix == ".gz":
            mime = "application/gzip"
        elif target.suffix in (".js", ".mjs"):
            mime = "text/javascript"
        with target.open("rb") as asset:
            st = os.fstat(asset.fileno())
            # Unversioned scripts must revalidate after an update.
            tag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
            if self.headers.get("If-None-Match") == tag:
                self.send_response(304)
                self.send_header("ETag", tag)
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                return
            self.headers_for(200, mime, st.st_size, cache="no-cache", ETag=tag)
            if self.command == "GET":
                shutil.copyfileobj(asset, self.wfile, 64 * 1024)

    def body(self, limit):
        if self.one("Content-Type").split(";", 1)[0].strip().lower() != "application/json":
            raise APIError(415, "media_type", "Send application/json.")
        length = self.one("Content-Length")
        if not re.fullmatch("[0-9]{1,10}", length):
            raise APIError(411, "length_required", "Supply the JSON content length.")
        size = int(length)
        if size > limit:
            raise APIError(413, "too_large", "This document exceeds the host limit.")
        raw = self.rfile.read(size)
        if len(raw) != size:
            raise invalid("Incomplete request body.")
        # Bound Python object allocation before parsing a compact hostile document.
        if raw.count(b"{") + raw.count(b"[") > 220000 or raw.count(b",") > 900000:
            raise APIError(413, "too_large", "The document contains too many records.")
        return valid_json(raw)

    def session_token(self):
        try:
            cookies = SimpleCookie(self.one("Cookie"))
            value = cookies.get(self.server.cookie)
            return value.value if value else None
        except CookieError:
            return None

    def session_header(self, token, ttl):
        return f"{self.server.cookie}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={ttl}" + (
            "; Secure" if self.server.secure else ""
        )

    def require_guest_session(self):
        # Sharing must not export a browser that currently syncs the owner's journal.
        try:
            self.server.store.check_session(self.session_token())
        except APIError:
            return
        raise APIError(403, "owner_session", "Guest sharing is unavailable in an owner session.")

    def api_request(self, path, query):
        store = self.server.store
        origin = self.one("Origin")
        if (origin and origin != self.server.origin) or self.one("Sec-Fetch-Site") == "cross-site":
            raise APIError(403, "origin_denied", "Use the journal on this host.")
        method = self.command
        if path == "/status" and method == "GET":
            try:
                store.check_session(self.session_token())
                signed = True
            except APIError:
                signed = False
            self.reply(200, {"hosted": True, "authenticated": signed})
            return
        if path == "/session" and method == "POST":
            self.server.auth_attempt("owner")
            token = store.login(self.body(4096).get("key"))
            self.reply(200, {"ok": True}, **{"Set-Cookie": self.session_header(token, SESSION_TTL)})
            return
        if path == "/squad/join":
            if method != "POST":
                raise APIError(405, "method_not_allowed", "Unsupported squad join operation.")
            self.server.auth_attempt("squad_join", limit=40)
            self.require_guest_session()
            self.reply(200, self.large_write(SQUAD_LIMIT + 4096, store.join_squad))
            return
        if path == "/squad/publish":
            if method not in ("PUT", "DELETE"):
                raise APIError(405, "method_not_allowed", "Unsupported squad publication.")
            self.server.auth_attempt("squad", limit=120)
            auth = self.one("Authorization")
            token = auth[7:] if auth.startswith("Bearer ") else ""
            # This endpoint authorizes only with a member capability; an owner
            # cookie or desktop grant alone cannot publish a member snapshot.
            if method == "DELETE":
                result = store.leave_squad(token)
            else:
                store.check_squad(token)
                self.require_guest_session()
                result = self.large_write(SQUAD_LIMIT, lambda body: store.publish_squad(token, body))
            self.reply(200, result)
            return
        if path == "/device" or path.startswith("/device/"):
            if self.one("Cookie") or origin:
                raise APIError(403, "device_only", "Use a desktop device credential.")
            if path == "/device/pair" and method == "POST":
                self.server.auth_attempt("device")
                self.reply(200, store.pair(self.body(4096)))
                return
            auth = self.one("Authorization")
            token = auth[7:] if auth.startswith("Bearer ") else ""
            if method == "GET" and path == "/device/snapshot":
                with store.read_pack(token) as (rev, size, file):
                    self.headers_for(
                        200,
                        "application/json; charset=utf-8",
                        size,
                        **{"X-Mayotarkov-Revision": rev},
                    )
                    shutil.copyfileobj(file, self.wfile, 64 * 1024)
                return
            if method == "GET" and path == "/device/state":
                result = store.state(token=token)
            elif method == "POST" and path == "/device/batches":
                store.check_device(token)
                result = store.approve(token, self.body(BATCH_LIMIT))
            elif method == "GET" and path.startswith("/device/batches/"):
                result = store.batch_status(token, path.removeprefix("/device/batches/"))
            elif method == "DELETE" and path == "/device":
                result = store.revoke(token=token)
            else:
                raise APIError(404, "not_found", "Unknown desktop operation.")
            self.reply(200, result)
            return
        token = self.session_token()
        store.check_session(token)
        if path == "/session" and method == "DELETE":
            store.logout(token)
            self.reply(200, {"ok": True}, **{"Set-Cookie": self.session_header("", 0)})
            return
        if path == "/squad/room" and method == "POST":
            self.reply(200, store.create_squad_room(self.body(4096)))
            return
        if path == "/squad/room/invite" and method == "DELETE":
            self.reply(200, store.revoke_squad_room_invite())
            return
        if path == "/squad/members" and method == "GET":
            self.reply_json(200, store.squad_members())
            return
        if path == "/squad/members" and method == "POST":
            self.reply(200, store.create_squad_member(self.body(4096)))
            return
        if path.startswith("/squad/members/") and method == "DELETE":
            self.reply(200, store.revoke_squad_member(path.removeprefix("/squad/members/")))
            return
        if path in ("/profile", "/profile/previous") and method == "GET":
            params = parse_qs(query, max_num_fields=4)
            since = params.get("since", [""])[0]
            expected = params.get("digest", [None])[0]
            since = int(since) if re.fullmatch(r"[0-9]{1,16}", since) else None
            with store.read_backup(since, expected, path.endswith("/previous")) as (
                rev,
                stamp,
                size,
                file,
            ):
                if since == rev and expected == stamp:
                    self.reply(200, {"revision": rev, "digest": stamp, "unchanged": True})
                elif not file:
                    self.reply(200, {"revision": rev, "digest": stamp, "profile": None})
                else:
                    head = (
                        '{"revision":' + str(rev) + ',"digest":"' + stamp + '","profile":'
                    ).encode()
                    self.headers_for(200, "application/json; charset=utf-8", len(head) + size + 1)
                    self.wfile.write(head)
                    shutil.copyfileobj(file, self.wfile, 64 * 1024)
                    self.wfile.write(b"}")
            return
        elif path == "/links" and method == "POST":
            result = store.link(self.body(4096))
        elif path == "/profile" and method == "PUT":
            result = self.large_write(BACKUP_LIMIT + 256, store.save_backup)
        elif match := re.fullmatch(r"/streams/([^/]+)(?:/(state|snapshot|ack))?", path):
            sid, action = match.groups()
            if action == "state" and method == "GET":
                result = store.state(sid=sid)
            elif action == "snapshot" and method == "PUT":
                result = self.large_write(SNAPSHOT_LIMIT, lambda body: store.save_pack(sid, body))
            elif action == "ack" and method == "POST":
                result = store.ack(sid, self.body(16384))
            elif action is None and method == "DELETE":
                result = store.revoke(sid=sid)
            else:
                raise APIError(405, "method_not_allowed", "Unsupported stream operation.")
        else:
            raise APIError(404, "not_found", "Unknown journal operation.")
        self.reply(200, result)

    def large_write(self, limit, operation):
        if not self.server.heavy.acquire(blocking=False):
            raise APIError(429, "busy", "Another character is being saved. Retry shortly.")
        try:
            return operation(self.body(limit))
        finally:
            self.server.heavy.release()

    def run(self):
        try:
            if self.one("Host").lower() != self.server.host:
                raise APIError(403, "invalid_host", "Use the configured journal address.")
            if self.one("Content-Encoding") or self.one("Transfer-Encoding"):
                raise invalid("Unsupported request encoding.")
            path = urlsplit(self.path)
            if path.scheme or path.netloc:
                raise invalid("Use a relative request target.")
            if path.path.startswith(PREFIX + "/"):
                self.api_request(path.path[len(PREFIX) :], path.query)
            else:
                self.static_file(path.path)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except APIError as err:
            self.reply(err.status, {"error": err.code, "message": str(err), **err.details})
        except (ValueError, UnicodeError, RecursionError, OverflowError):
            self.reply(400, {"error": "invalid_request", "message": "Invalid request data."})
        except (sqlite3.Error, OSError):
            self.reply(
                503,
                {
                    "error": "unavailable",
                    "message": "The host could not read or save its data. Check free disk space and retry.",
                },
            )

    do_HEAD = do_GET = do_POST = do_DELETE = do_PUT = do_OPTIONS = run


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action", nargs="?", default="serve", choices=("serve", "owner-key", "rotate-key", "backup")
    )
    parser.add_argument("--address", default=os.getenv("MAYOTARKOV_BIND", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("MAYOTARKOV_PORT", "8765")))
    parser.add_argument("--data", default=os.getenv("MAYOTARKOV_DATA", "./var"))
    parser.add_argument("--static", default=os.getenv("MAYOTARKOV_STATIC", "./dist"))
    parser.add_argument("--output", help="New SQLite file for an online backup")
    parser.add_argument("--origin", default=os.getenv("MAYOTARKOV_ORIGIN", "http://localhost:8765"))
    args = parser.parse_args()
    os.umask(0o077)
    if args.action == "serve":
        with Server((args.address, args.port), args.origin, args.static, args.data) as app:
            print("Serving Mayotarkov at " + app.origin, flush=True)
            app.serve_forever()
    elif args.action == "backup":
        if not args.output:
            parser.error("backup requires --output")
        # Exclusive destination; a typo cannot overwrite a journal or previous backup.
        with open(args.output, "xb"):
            pass
        try:
            with Store(args.data).db() as source, closing(sqlite3.connect(args.output)) as target:
                source.backup(target)
        except BaseException:
            Path(args.output).unlink(missing_ok=True)
            raise
    else:
        print(Store(args.data).owner_key(rotate=args.action == "rotate-key"))


if __name__ == "__main__":
    main()
