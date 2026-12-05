"""Run after npm run build with Python Playwright, Chromium and the bundled snapshots."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
import shutil
from threading import Thread
import unittest

from playwright.sync_api import expect, sync_playwright


class StaticSite(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


class JournalJourneys(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        dist = Path(__file__).resolve().parents[2] / "dist"
        if not (dist / "index.html").is_file():
            raise RuntimeError("Run npm run build first.")
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticSite, directory=str(dist)))
        cls.addClassCleanup(server.server_close)
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        cls.addClassCleanup(server.shutdown)
        cls.url = f"http://127.0.0.1:{server.server_port}/"
        engine = sync_playwright().start()
        cls.addClassCleanup(engine.stop)
        cls.browser = engine.chromium.launch(executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"))
        cls.addClassCleanup(cls.browser.close)

    def journey(self, width):
        phone = width < 700
        page = self.browser.new_page(viewport={"width": width, "height": 820}, has_touch=phone, is_mobile=phone)
        self.addCleanup(page.close)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        # Exercise the offline snapshot without changing market state or relying on a provider.
        page.route(re.compile(r"^https://"), lambda route: route.abort())
        page.goto(self.url)
        wizard = page.locator("#profile-setup")
        wizard.get_by_label("Faction").select_option("USEC")
        wizard.get_by_label("Game edition").select_option("standard")
        wizard.get_by_role("button", name="Save character").click()

        def visit(tool):
            if phone:
                page.get_by_role("button", name="Toggle tools menu").click()
            page.locator(f'[data-nav="{tool}"]').click()
            expect(page.locator(f'[data-nav="{tool}"]')).to_have_attribute("aria-current", "page")

        def quest_view(tab):
            if phone:
                page.get_by_label("Quest view").select_option(tab)
            else:
                page.locator(f'[data-quest-tab="{tab}"]').click()
            expect(page.locator(f'[data-quest-tab="{tab}"]')).to_have_attribute("aria-current", "page")

        visit("quests")
        quest_view("side")
        page.locator("[data-quest-select]").first.click()
        track = page.locator("[data-track]")
        expect(track).to_have_attribute("aria-pressed", "false")
        track.click()
        expect(track).to_have_attribute("aria-pressed", "true")
        quest_view("map")
        expect(page.locator(".qm-sheet").first).to_be_visible()
        quest_view("keyring")
        page.get_by_label("Find a key").fill("Labs access keycard")
        access_card = page.get_by_role("checkbox", name="Own TerraGroup Labs access keycard", exact=True)
        access_card.focus()
        page.keyboard.press("Space")
        expect(access_card).to_be_checked()
        expect(access_card).to_be_focused()
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), width)
        quest_view("sweep")
        expect(page.get_by_role("heading", name="Optimal Next Sweep")).to_be_visible()

        visit("needed-items")
        help_panel = page.locator(".ni-count-help")
        help_panel.locator("summary").click()
        expect(help_panel.locator("p")).to_contain_text("FiR")
        # The marker is present even in a fresh character's future quest requirements.
        page.get_by_role("searchbox", name="Search items, quests or stations").fill("MS2000")
        page.locator("[data-ni-expand]").first.click()
        stock = page.locator("form[data-ni-stock]").first
        stock.get_by_label("Owned").fill("3")
        stock.get_by_label("Of these, FiR").fill("1")
        stock.get_by_role("button", name="Save stock").click()
        expect(stock.get_by_label("Owned")).to_have_value("3")

        visit("skills")
        page.locator("[data-expand]").first.click()
        page.locator('[data-step="1"]').click()
        expect(page.locator("[data-skill-level]")).to_have_value("1")
        visit("hideout")
        page.locator("[data-ho-build]").first.click()
        expect(page.locator("[data-ho-level]")).to_have_value("1")
        visit("items")
        page.locator("[data-ec-item]").first.click()
        expect(page.get_by_role("dialog")).to_be_visible()
        page.get_by_role("button", name="Close dialog").click()
        visit("market")
        new_watch = page.locator('[data-econ-watch][aria-pressed="false"]').first
        item_id = new_watch.get_attribute("data-econ-watch")
        new_watch.click()
        page.locator('[data-ec-toggle="watched"]').click()
        expect(page.locator(f'[data-econ-watch="{item_id}"]')).to_have_attribute("aria-pressed", "true")

        if phone:
            page.get_by_role("button", name="Search Mayotarkov").click()
        else:
            page.keyboard.press("Control+k")
        palette = page.get_by_role("searchbox", name="Search Mayotarkov")
        palette.fill("Stonks")
        palette.press("Enter")
        expect(page.get_by_role("heading", name="Stonks")).to_be_visible()
        page.reload()
        expect(page.get_by_role("heading", name="Stonks")).to_be_visible()
        visit("needed-items")
        page.locator('[data-ni-filter="search"]').fill("MS2000")
        page.locator("[data-ni-expand]").first.click()
        expect(stock.get_by_label("Owned")).to_have_value("3")
        expect(stock.get_by_label("Of these, FiR")).to_have_value("1")

        page.get_by_label("Game mode").select_option("pve")
        wizard.get_by_label("Faction").select_option("BEAR")
        wizard.get_by_label("Game edition").select_option("standard")
        wizard.get_by_role("button", name="Save character").click()
        page.locator('[data-ni-filter="search"]').fill("MS2000")
        page.locator("[data-ni-expand]").first.click()
        expect(stock.get_by_label("Owned")).to_have_value("0")
        page.get_by_label("Game mode").select_option("regular")
        expect(page).to_have_title(re.compile(r"PvP · Mayotarkov"))
        expect(wizard).not_to_be_visible()

        page.locator("footer [data-overlay=source]").click()
        expect(page.locator("dialog .source-details")).to_contain_text("Release build")
        self.assertRegex(page.locator("dialog .source-details code").inner_text(), r"^[0-9a-f]{10}$")
        page.get_by_role("button", name="Close dialog").click()
        expect(page.locator("footer .release-version")).to_have_text(re.compile(r"v\d+\.\d+\.\d+"))
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), width)
        self.assertEqual(errors, [])

    def test_issued_quest_key_moves_between_dossier_map_and_sweep(self):
        page = self.browser.new_page(viewport={"width": 1280, "height": 820})
        self.addCleanup(page.close)
        page.route(re.compile(r"^https://"), lambda route: route.abort())
        page.add_init_script("""if (!localStorage.getItem('tarkov-buddy.profile.v1')) {
            localStorage.setItem('tarkov-buddy.profile.v1', JSON.stringify({
                level:25, faction:'USEC', edition:'standard', completedQuests:['5979f9ba86f7740f6c3fe9f2']
            }));
        }""")
        quest_id = "597a0b2986f77426d66c0633"  # Chemical – Part 2
        key_id = "5780cfa52459777dfb276eb1"  # Dorm room 220 key
        dossier = self.url + "#quests/side?quest=" + quest_id
        page.goto(dossier)
        key = page.locator(f'[data-quest-key="{key_id}"]')
        expect(key).not_to_be_checked()
        page.locator(f'[data-active="{quest_id}"]').click()
        expect(key).to_be_checked()
        page.goto(self.url + "#quests/map?map=customs&scope=active&mode=regular")
        page.locator(".qm-key-comparison > summary").click()
        page.get_by_label("Find a key or loot").fill("Dorm room 220 key")
        page.locator("[data-qm-key-apply]").click()
        page.locator(f'[data-qm-key-row="{key_id}"]').click()
        owned = page.locator(f'[data-qm-own="{key_id}"]').last
        expect(owned).to_have_attribute("aria-pressed", "true")
        owned.click()
        page.goto(dossier)
        expect(key).not_to_be_checked()
        page.goto(self.url + "#quests/sweep")
        page.locator("[data-sweep-available]").uncheck()
        page.get_by_label("Use my keyring").check()
        missing = page.locator(".sw-review").filter(has_text="Missing objective keys")
        expect(missing).to_contain_text("Dorm room 220 key")
        page.get_by_role("link", name="Keyring", exact=True).first.click()
        page.get_by_label("Find a key").fill("Dorm 220")
        page.get_by_label("Map", exact=True).select_option("Customs")
        ring_key = page.get_by_role("checkbox", name="Own Dorm room 220 key", exact=True)
        expect(ring_key).not_to_be_checked()
        ring_key.check()
        page.get_by_label("Ownership").select_option("owned")
        expect(page.locator("[data-kr-count]")).to_have_text("1 key shown")
        page.goto(self.url + "#quests/sweep")
        expect(missing).to_have_count(0)
        page.goto(dossier)
        expect(key).to_be_checked()
        page.goto(self.url + "#quests/keyring")
        ring_key.uncheck()
        expect(page.locator("[data-kr-count]")).to_have_text("0 keys shown")
        page.reload()
        page.get_by_label("Find a key").fill("Dorm 220")
        expect(ring_key).not_to_be_checked()

    def test_phone(self):
        self.journey(320)

    def test_desktop(self):
        self.journey(1280)


if __name__ == "__main__":
    unittest.main(verbosity=2)
