"""Release E2E: npm run build, then python test/e2e/companion_pairing.py.

Requires Chromium, Python Playwright, and OpenSSL. Set CHROMIUM to the browser
executable if it is not on PATH. The test only uses the built site and ZIP. It
needs the companion's usual 127.0.0.1:43129 port to be free.
"""

import asyncio
import base64
import functools
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from zipfile import ZipFile

from playwright.async_api import async_playwright, expect

DIST = Path(__file__).resolve().parents[2] / "dist"
PROFILE_KEY = "tarkov-buddy.profile.v1"
FIRST = "5ae4495086f77443c122bc40"  # Sew it Good – Part 1
FOLLOW = "5ae4497b86f7744cf402ed00"  # Sew it Good – Part 2
PILGRIM = "59e763f286f7742ee57895da"
FUTURE_ARMOR = "59e7643b86f7742cbf2c109a"
WORKBENCH = "5d484fda654e7600681d9315"
BOLTS = "57347c5b245977448d35f6e1"
EFT_PROFILE = "a" * 24
API = "http://127.0.0.1:43129/api/v1"
SITE = "journal.example.test"


class StaticFiles(SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        if self.path == "/_frame":
            self.send_response(200)
            self.send_header("Content-Type", "text/html")
            self.end_headers()
            self.wfile.write(b"<title>Third-party frame host</title>")
        else:
            super().do_GET()


def serve_https(directory, temp):
    key, cert = temp / "key.pem", temp / "cert.pem"
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            f"subjectAltName=IP:127.0.0.1,DNS:localhost,DNS:{SITE}",
            "-keyout",
            key,
            "-out",
            cert,
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
    )
    spki = subprocess.check_output(["openssl", "pkey", "-in", key, "-pubout", "-outform", "DER"])
    pin = base64.b64encode(hashlib.sha256(spki).digest()).decode("ascii")
    server = ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(StaticFiles, directory=directory)
    )
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(cert, key)
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, pin


async def until(check, timeout=30):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        result = check()
        if result:
            return result
        await asyncio.sleep(0.2)
    raise AssertionError("The expected desktop state did not arrive before the timeout")


class PairedRelease(unittest.IsolatedAsyncioTestCase):
    async def test_paired_character_offline_recovery_and_scanner(self):
        asyncio.get_running_loop().slow_callback_duration = 2
        self.assertTrue((DIST / "index.html").is_file(), "Run npm run build first")
        temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        native = temp / "installed-companion"
        with ZipFile(DIST / "downloads/mayotarkov-companion.zip") as archive:
            archive.extractall(native)
        sys.path.insert(0, str(native))
        self.addCleanup(sys.path.remove, str(native))
        from local_api import LocalAPI
        from companion_core import load_pack, stash_groups
        from stash_choices import stash_decisions

        journal, pin = serve_https(DIST, temp)
        self.addCleanup(journal.server_close)
        self.addCleanup(journal.shutdown)
        port = journal.server_port
        origin = f"https://{SITE}:{port}"
        api_dir = temp / "application-data"
        backend = LocalAPI(api_dir)
        backend.start()
        self.addCleanup(backend.stop)
        code = backend.new_code(origin=origin)

        exe = (
            os.environ.get("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
        )
        async with async_playwright() as pw:
            # Only this ephemeral certificate is trusted. The HTTPS server is
            # classified as public to exercise the hosted-site permission path.
            browser = await pw.chromium.launch(
                executable_path=exe,
                args=[
                    "--no-proxy-server",
                    f"--host-resolver-rules=MAP {SITE} 127.0.0.1",
                    "--ignore-certificate-errors-spki-list=" + pin,
                    f"--ip-address-space-overrides=127.0.0.1:{port}=public",
                ],
            )
            ctx = await browser.new_context()
            # The bundled snapshot is deterministic. No published site or game
            # service receives requests, and the HTTP API never gets intercepted.
            await ctx.route(
                lambda u: u.startswith("https://")
                and not u.startswith((origin + "/", f"https://localhost:{port}/")),
                lambda route: route.abort(),
            )
            await ctx.add_init_script(
                """if (!localStorage.getItem(%s)) localStorage.setItem(%s,%s)"""
                % (
                    json.dumps(PROFILE_KEY),
                    json.dumps(PROFILE_KEY),
                    json.dumps(
                        json.dumps(
                            {
                                "name": "API journal fixture",
                                "edition": "standard",
                                "faction": "USEC",
                                "level": 40,
                                "traderLevels": {"Ragman": 1},
                                "activeQuests": [FIRST],
                                "hideoutLevels": {WORKBENCH: 0},
                            }
                        )
                    ),
                )
            )
            downloads = []
            network = []
            ctx.on(
                "requestfailed",
                lambda r: network.append((r.method, r.url.rsplit("/", 1)[-1], r.failure))
                if r.url.startswith(API + "/")
                else None,
            )
            ctx.on(
                "console",
                lambda m: network.append(m.text[:360])
                if "43129" in m.text and m.type == "error"
                else None,
            )
            ctx.on(
                "response",
                lambda r: network.append((r.request.method, r.url.rsplit("/", 1)[-1], r.status))
                if r.url.startswith(API + "/")
                else None,
            )
            page = await ctx.new_page()
            page.on("download", lambda event: downloads.append(event.suggested_filename))
            await page.goto(origin + "/#companion")
            await expect(page.locator("[data-ca-code]")).to_be_visible(timeout=30000)
            self.assertTrue(await page.evaluate("window.isSecureContext"))
            tab_session = await ctx.new_cdp_session(page)
            browser_context = (await tab_session.send("Target.getTargetInfo"))["targetInfo"][
                "browserContextId"
            ]
            # Keep the test's site grant alive when the only journal tab closes.
            cdp = await browser.new_browser_cdp_session()
            permission = {
                "permission": {"name": "loopback-network"},
                "origin": origin,
                "browserContextId": browser_context,
            }
            await cdp.send("Browser.setPermission", {**permission, "setting": "denied"})
            await page.locator("[data-ca-code]").fill(code)
            await page.locator("[data-ca-submit]").click()
            await expect(page.locator("[data-ca-submit]")).to_be_enabled()
            self.assertFalse(backend.status()["streams"])
            await cdp.send("Browser.setPermission", {**permission, "setting": "granted"})
            await page.locator("[data-ca-code]").fill(" ".join(code[i:i+4] for i in range(0,16,4)))
            await page.locator("[data-ca-submit]").click()
            await expect(page.locator("[data-ca-status]")).to_have_text("Connected", timeout=30000)
            await page.locator("[data-ca-forget]").click()
            await page.locator("[data-ca-confirm-forget]").click()
            await until(lambda: not any(row["paired"] for row in backend.status()["streams"]))

            await page.get_by_text("Get a pairing code from this site", exact=True).click()
            await page.locator("[data-ca-issue]").click()
            site_code = await page.locator("[data-ca-issued-value]").input_value()
            self.assertRegex(site_code, r"^[A-Z2-7]{4}( [A-Z2-7]{4}){3}$")
            backend.new_code(origin=origin, site_code=site_code)
            await page.locator("[data-ca-finish]").click()
            streams = await until(lambda: [row for row in backend.status()["streams"] if row["paired"]])
            stream = streams[0]["streamId"]
            await until(lambda: backend.profile_path(stream))

            def snapshot():
                return load_pack(backend.profile_path(stream))

            def has_claim(items, item, owner, level=None):
                return any(
                    u["id"] == owner and (level is None or u.get("level") == level)
                    for u in items[item]["advice"]["reservationPlan"]["uses"]
                )

            _, items = snapshot()

            def scanner_surplus(items):
                quantities = stash_groups(
                    [{"itemId": PILGRIM, "quantity": 20, "foundInRaid": True}]
                )
                return stash_decisions(items, quantities, True)[PILGRIM]["sell"]

            before_handover = scanner_surplus(items)
            self.assertTrue(has_claim(items, PILGRIM, FIRST))
            self.assertTrue(has_claim(items, BOLTS, WORKBENCH, 1))
            await page.goto(origin + "/#quests/side?quest=" + FOLLOW)
            await expect(page.locator(".q-dossier .q-status")).to_have_text("Locked")

            # A cross-origin embed cannot inherit the top-level local-device
            # grant without explicit delegation from its embedding page.
            shell = await ctx.new_page()
            await shell.goto(f"https://localhost:{port}/_frame")
            await shell.evaluate(
                "url => { const f=document.createElement('iframe'); f.src=url; document.body.append(f); }",
                origin + "/_frame",
            )
            frame = shell.frame_locator("iframe")
            await frame.locator("title").wait_for(state="attached")
            self.assertEqual(
                await frame.locator("body").evaluate("() => document.title"),
                "Third-party frame host",
            )
            self.assertFalse(
                await frame.locator("body").evaluate(
                    "() => document.featurePolicy.allowsFeature('loopback-network')"
                )
            )
            self.assertEqual(
                await frame.locator("body").evaluate(
                    """async (_,url)=>{
                try { await fetch(url); return 'received'; } catch (e) { return e.name; }
            }""",
                    API + "/state",
                ),
                "TypeError",
            )
            await shell.close()

            # This is the native operation behind Send to journal. There is
            # no browser tab during approval, and the app is restarted before
            # the browser reconnects. Neither side transfers a manual file.
            await page.close()
            stamp = int(time.time() * 1000) - 1500
            binding = {"mode": "regular", "seasonId": None, "profile": EFT_PROFILE}
            event = {
                "questId": FIRST,
                "status": "completed",
                "time": stamp,
                "timeSource": "message",
                "eventId": "b" * 24,
            }
            revision = backend.status()["streams"][0]["revision"]
            self.assertEqual(
                backend.approve(stream, binding, [event], expected_revision=revision), 1
            )
            backend.stop()
            backend = LocalAPI(api_dir)
            backend.start()
            self.addCleanup(backend.stop)
            page = await ctx.new_page()
            page.on("download", lambda event: downloads.append(event.suggested_filename))
            await page.goto(origin + "/#companion")
            try:
                await page.wait_for_function(
                    "([key,id])=>JSON.parse(localStorage.getItem(key))?.completedQuests?.includes(id)",
                    arg=[PROFILE_KEY, FIRST],
                    timeout=30000,
                )
            except Exception as error:
                state = await page.locator("[data-ca-status]").inner_text()
                message = await page.locator("[data-ca-detail]").inner_text()
                metadata = backend.status()["streams"][0]
                network.append(
                    await page.evaluate(
                        "async()=>[await navigator.permissions.query({name:'loopback-network'}).then(p=>p.state),document.featurePolicy.allowsFeature('loopback-network'),document.visibilityState,window.isSecureContext]"
                    )
                )
                self.fail(
                    f"Delivery stalled ({state}, {message}, revision {metadata['revision']}, pending {metadata['pendingBatches']}, recent responses {network[-8:]}): {error}"
                )
            profile = json.loads(
                await page.evaluate("(key)=>localStorage.getItem(key)", PROFILE_KEY)
            )
            self.assertEqual(profile["questInboxProfile"], EFT_PROFILE)
            self.assertEqual(profile["completedQuests"].count(FIRST), 1)
            await until(lambda: snapshot()[0]["questLog"]["statuses"].get(FIRST) == "completed")
            _, items = snapshot()
            self.assertFalse(has_claim(items, PILGRIM, FIRST))
            self.assertTrue(has_claim(items, FUTURE_ARMOR, FOLLOW))
            self.assertEqual(scanner_surplus(items), before_handover + 1)
            await until(lambda: backend.status()["streams"][0]["ackedBatches"] == 1)
            self.assertEqual(backend.approve(stream, binding, [event]), 0)
            self.assertEqual(backend.status()["streams"][0]["pendingBatches"], 0)
            await page.goto(origin + "/#quests/side?quest=" + FOLLOW)
            await expect(page.locator(".q-dossier .q-status")).to_have_text("Available")
            await page.goto(origin + "/#hideout?station=" + WORKBENCH)
            # The journal can also change while the companion is closed. The
            # next authenticated connection must publish the latest local edit.
            backend.stop()
            await page.locator('[data-ho-level="' + WORKBENCH + '"]').select_option("1")
            await page.wait_for_function(
                "([key,id])=>JSON.parse(localStorage.getItem(key))?.hideoutLevels?.[id] === 1",
                arg=[PROFILE_KEY, WORKBENCH],
            )
            backend.start()
            await page.goto(origin + "/#companion")
            await page.locator("[data-ca-retry]").click()
            await until(lambda: not has_claim(snapshot()[1], BOLTS, WORKBENCH, 1))
            self.assertTrue(has_claim(snapshot()[1], BOLTS, WORKBENCH, 2))
            self.assertEqual(downloads, [])
            await browser.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
