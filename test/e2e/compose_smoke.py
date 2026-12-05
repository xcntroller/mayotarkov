"""Verify standalone Docker Compose with freshly loaded release images."""

import argparse
import http.client
import json
import os
import ssl
import subprocess
import tempfile
import time
import uuid
from contextlib import closing
from pathlib import Path


def check_stack(compose, port, ca, version):
    compose("up", "-d", "--no-build", "--pull", "never")
    compose("cp", "https:/certs/root.crt", str(ca))
    context = ssl.create_default_context(cafile=str(ca))

    def request(method, path, *, status=200, body=None, cookie=None):
        headers = {"Host": "localhost"}
        if body is not None:
            headers.update({"Content-Type": "application/json", "Origin": "https://localhost"})
        if cookie:
            headers["Cookie"] = cookie
        with closing(http.client.HTTPSConnection("localhost", port, context=context, timeout=5)) as conn:
            conn.request(method, path, json.dumps(body) if body is not None else None, headers)
            reply = conn.getresponse()
            raw = reply.read()
            assert reply.status == status, (method, path, reply.status)
            return raw, reply.headers

    def wait_for_https():
        for attempt in range(30):
            try:
                return request("GET", "/")
            except (OSError, AssertionError, http.client.HTTPException):
                if attempt == 29:
                    raise
                time.sleep(1)

    html, headers = wait_for_https()
    assert f'name="application-version" content="{version}"'.encode() in html
    assert headers["X-Content-Type-Options"] == "nosniff"
    request("GET", "/api/v2/profile", status=401)
    request("HEAD", "/downloads/mayotarkov-companion.zip")
    owner = compose("exec", "-T", "journal", "python", "-m", "server.app", "owner-key",
                    capture_output=True).stdout.strip()
    _, headers = request("POST", "/api/v2/session", body={"key": owner})
    session = headers["Set-Cookie"]
    assert session.startswith("__Host-mayotarkov=")
    assert all(flag in session for flag in ("Secure", "HttpOnly", "SameSite=Strict"))
    cookie = session.split(";", 1)[0]
    profile = {"format": "mayotarkov-journal", "version": 1, "shopRewards": [],
               "characters": {"regular": {"name": "Compose smoke test", "level": 12}}}
    request("PUT", "/api/v2/profile", cookie=cookie,
            body={"baseRevision": 0, "baseDigest": None, "profile": profile})
    compose("exec", "-T", "journal", "python", "-m", "server.app", "backup",
            "--output", "/var/lib/mayotarkov/smoke-backup.sqlite3")
    initial_ca = ca.read_bytes()
    compose("down")
    compose("up", "-d", "--no-build", "--pull", "never")
    compose("cp", "https:/certs/root.crt", str(ca))
    assert ca.read_bytes() == initial_ca
    wait_for_https()
    raw, _ = request("GET", "/api/v2/profile", cookie=cookie)
    assert json.loads(raw)["profile"] == profile
    compose("exec", "-T", "journal", "python", "-m", "server.app", "rotate-key",
            capture_output=True)
    request("GET", "/api/v2/profile", status=401, cookie=cookie)
    print("Standalone TLS, access controls, profile persistence, and backup passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("compose_file", type=Path)
    parser.add_argument("--port", type=int, default=443)
    parser.add_argument("--override", type=Path, help="Local port override for rootless Docker")
    args = parser.parse_args()
    version = json.loads((Path(__file__).resolve().parents[2] / "package.json").read_text())["version"]
    project = "mayotarkov-smoke-" + uuid.uuid4().hex[:8]
    command = ["docker", "compose", "-p", project, "-f", str(args.compose_file)]
    if args.override:
        command += ["-f", str(args.override)]

    def compose(*parts, **kwargs):
        return subprocess.run(command + list(parts), env={**os.environ, "MAYOTARKOV_HOST": "localhost"},
                              check=True, text=True, **kwargs)

    try:
        with tempfile.TemporaryDirectory() as temp:
            check_stack(compose, args.port, Path(temp) / "root.crt", version)
    except Exception:
        compose("logs", "--no-color")
        raise
    finally:
        compose("down", "--volumes")


if __name__ == "__main__":
    main()
