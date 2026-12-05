"""Regression journeys for the browser interactions fixed in v1.0.1."""

from functools import partial
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import re
import threading
import unittest

from playwright.sync_api import expect, sync_playwright

from test.e2e.journal_journeys import StaticSite


ROOT = Path(__file__).resolve().parents[2]
PROFILE = "tarkov-buddy.profile.v1"


class InteractionRegressions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(StaticSite, directory=str(ROOT / "dist")))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        cls.url = f"http://127.0.0.1:{server.server_port}/"
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        cls.browser = playwright.chromium.launch()
        cls.addClassCleanup(cls.browser.close)

    def context(self, width=1280):
        ctx = self.browser.new_context(viewport={"width": width, "height": 820}, has_touch=width < 700)
        self.addCleanup(ctx.close)
        ctx.route(re.compile(r"^https://"), lambda route: route.abort())
        return ctx

    def open(self, route="", *, width=1280, fresh=False, context=None):
        page = (context or self.context(width)).new_page()
        if not fresh:
            page.add_init_script(f"""if (!localStorage.getItem('{PROFILE}')) {{
                localStorage.setItem('{PROFILE}', JSON.stringify({{
                    name: 'Regression', level: 35, faction: 'USEC', edition: 'standard'
                }}));
                localStorage.setItem('{PROFILE}.pve', localStorage.getItem('{PROFILE}'));
            }}""")
        page.goto(self.url + "#" + route)
        expect(page.locator("main")).to_have_attribute("aria-busy", "false")
        return page

    def vault(self, page):
        page.get_by_role("button", name="Open character profile").click()
        page.get_by_role("button", name="Journal backups").click()
        return page.get_by_role("dialog", name="Journal backups")

    def test_latest_backup_wins_and_cancel_invalidates_a_pending_read(self):
        page = self.open()
        page.evaluate("""() => {
            const read = Blob.prototype.text;
            File.prototype.text = function () {
                if (!this.name.startsWith('slow')) return read.call(this);
                return new Promise(resolve => {
                    window.finishRead = () => resolve(read.call(this));
                });
            };
        }""")
        vault = self.vault(page)

        def pick(name, character):
            backup = {"format": "mayotarkov-journal", "version": 1, "shopRewards": [],
                      "characters": {"regular": {"name": character, "level": 35, "faction": "USEC",
                                                  "edition": "standard"}}}
            vault.locator('[type="file"]').set_input_files({
                "name": name, "mimeType": "application/json", "buffer": json.dumps(backup).encode()
            })

        pick("slow-first.json", "Old selection")
        pick("second.json", "Latest selection")
        expect(vault.get_by_text("Latest selection")).to_be_visible()
        page.evaluate("window.finishRead()")
        vault.get_by_role("button", name="Restore backup").click()
        expect(page.locator(".profile-name")).to_have_text("Latest selection")
        pick("slow-cancelled.json", "Cancelled selection")
        vault.get_by_role("button", name="Cancel", exact=True).click()
        page.evaluate("window.finishRead()")
        expect(vault.get_by_role("button", name="Restore backup")).to_be_hidden()
        expect(page.locator(".profile-name")).to_have_text("Latest selection")

        pick("queued.json", "Dismissed restore")
        page.evaluate("""key => new Promise(ready => {
            navigator.locks.request(key + '.journal-write', () => new Promise(release => {
                window.releaseJournal = release;
                ready();
            }));
        })""", PROFILE)
        vault.get_by_role("button", name="Restore backup").click()
        page.keyboard.press("Escape")
        expect(vault).to_be_hidden()
        page.evaluate("""async key => {
            window.releaseJournal();
            await navigator.locks.request(key + '.journal-write', () => {});
        }""", PROFILE)
        expect(page.locator(".profile-name")).to_have_text("Latest selection")

    def test_dialog_navigation_preserves_editor_draft_and_returns_to_setup(self):
        page = self.open()
        page.get_by_role("button", name="Open character profile").click()
        operator = page.get_by_label("Operator name")
        operator.fill("Unsaved operator")
        operator.press("Control+k")
        expect(operator).to_have_value("Unsaved operator")
        page.get_by_role("button", name="Journal backups").click()
        expect(page.get_by_role("heading", name="Journal backups")).to_be_focused()

        fresh = self.open(fresh=True)
        fresh.get_by_role("button", name="Recover a journal").click()
        fresh.get_by_role("button", name="Close dialog").click()
        expect(fresh.get_by_role("dialog", name="Set up your character")).to_be_visible()
        expect(fresh.get_by_label("Faction")).to_be_focused()

    def test_quest_index_history_keeps_filters_and_character_mode(self):
        page = self.open("quests/side", width=390)
        search = page.get_by_role("searchbox", name="Search side tasks or objectives")
        search.fill("Chemical")
        row = page.locator("[data-quest-select]").first
        quest = row.get_attribute("data-quest-select")
        row.click()
        expect(page).to_have_url(re.compile(r"quest=" + quest))
        page.get_by_role("button", name=re.compile("Track quest|Tracked")).press("Space")
        expect(page.locator("[data-track]")).to_be_focused()
        page.go_back()
        expect(page).to_have_url(re.compile(r"#quests/side$"))
        expect(search).to_have_value("Chemical")
        expect(page.locator(f'[data-quest-select="{quest}"]')).to_be_focused()
        search.fill("no quest matches this query")
        page.go_forward()
        expect(page).to_have_url(re.compile(r"quest=" + quest))
        expect(page.locator(f'[data-track="{quest}"]')).to_be_visible()

        page.evaluate("location.hash = '#quests/map?map=customs&mode=pve'")
        expect(page.locator(".qm-sheet").first).to_be_visible()
        expect(page.get_by_label("Game mode")).to_have_value("pve")
        page.evaluate("location.hash = '#needed-items'")
        expect(page.get_by_role("heading", name="Needed items")).to_be_visible()
        page.reload()
        expect(page.get_by_label("Game mode")).to_have_value("pve")
        page.go_back()
        expect(page.locator(".qm-sheet").first).to_be_visible()
        page.go_back()
        expect(page.get_by_label("Game mode")).to_have_value("regular")
        expect(page).to_have_url(re.compile(r"quest=" + quest))
        page.get_by_label("Game mode").select_option("pve")
        expect(page.locator(f'[data-track="{quest}"]')).to_be_visible()
        page.locator("[data-q-back]").click()
        expect(page).to_have_url(re.compile(r"#quests/side$"))
        expect(page.get_by_label("Game mode")).to_have_value("pve")
        page.go_back()
        expect(page).to_have_url(re.compile(r"quest=" + quest))
        page.go_back()
        expect(page.get_by_label("Game mode")).to_have_value("regular")

    def test_stock_draft_survives_updates_and_conflicts_require_review(self):
        ctx = self.context(390)
        a = self.open("needed-items", context=ctx)
        b = self.open(context=ctx)

        def find_stock(page):
            page.get_by_role("searchbox", name="Search items, quests or stations").fill("MS2000")
            page.locator("[data-ni-expand]").first.click()
            return page.locator("form[data-ni-stock]").first

        form = find_stock(a)
        owned = form.get_by_label("Owned", exact=True)
        fir = form.get_by_label("Of these, FiR")
        owned.fill("5")
        b.get_by_role("button", name="Open character profile").click()
        b.get_by_label("Operator name").fill("Other tab")
        b.get_by_role("button", name="Save profile").click()
        expect(a.locator(".profile-name")).to_have_text("Other tab")
        expect(owned).to_have_value("5")
        expect(fir).to_have_value("0")

        b.goto(self.url + "#needed-items")
        other = find_stock(b)
        other.get_by_label("Owned", exact=True).fill("3")
        other.get_by_label("Of these, FiR").fill("1")
        other.get_by_role("button", name="Save stock").click()
        expect(form.get_by_role("button", name="Save stock")).to_be_disabled()
        expect(form.get_by_role("status")).to_contain_text("3 owned")
        form.get_by_role("button", name="Keep my draft").click()
        expect(owned).to_have_value("5")
        expect(fir).to_have_value("1")
        form.get_by_role("button", name="Save stock").click()
        expect(form.get_by_role("status")).to_have_text("Stock saved.")
        self.assertIn({"total": 5, "fir": 1}, a.evaluate(
            "(key) => Object.values(JSON.parse(localStorage[key]).materialStock)", PROFILE
        ))

    def test_search_destinations_and_compact_seasonal_toolbar(self):
        page = self.open(width=650)

        def search(query):
            page.get_by_role("button", name="Search Mayotarkov").click()
            field = page.get_by_role("dialog").get_by_role("searchbox")
            field.fill(query)
            field.press("Enter")

        search("ammo")
        expect(page.get_by_role("heading", name="Ammo reference")).to_be_visible()
        search("Journal backups")
        expect(page.get_by_role("dialog", name="Journal backups")).to_be_visible()
        page.get_by_role("button", name="Close dialog").click()
        search("Trader restock")
        expect(page.locator("[data-trader-restock-watch]")).to_have_attribute("open", "")
        search("Customs")
        expect(page).to_have_url(re.compile(r"^.*#quests/map\?.*map=Customs", re.I))
        page.get_by_label("Game mode").select_option("seasonal")
        expect(page.locator("main")).to_have_attribute("aria-busy", "false")
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), 650)

    def test_watch_targets_are_recoverable_and_offerings_can_be_undone(self):
        page = self.open("market", width=390)
        page.locator("[data-ec-query]").fill("Bolts")
        watch = page.locator("[data-econ-watch]").first
        watch.tap()
        expect(watch).to_have_attribute("aria-pressed", "true")
        page.locator("[data-ec-item]").first.tap()
        item = page.get_by_role("dialog", name="Item details")
        item.locator("details:has([data-ec-target-form]) summary").click()
        item.locator('[name="price"]').fill("35421")
        item.get_by_role("button", name="Save", exact=True).click()
        expect(item.get_by_text("Buy below ₽35,421", exact=False)).to_be_visible()
        item.get_by_role("button", name="Close dialog").click()
        watch.tap()
        expect(watch).to_have_attribute("aria-pressed", "false")
        watch.tap()
        expect(watch).to_have_attribute("aria-pressed", "true")
        page.locator("[data-ec-item]").first.tap()
        expect(item.get_by_text("Buy below ₽35,421", exact=False)).to_be_visible()

        page = self.open("cultist", width=390)
        page.locator("[data-ec-add]").nth(2).tap()
        page.locator("[data-ec-add]").nth(3).tap()
        slots = page.locator("[data-ec-remove]")
        expect(slots).to_have_count(2)
        original = slots.all_text_contents()
        page.locator("[data-ec-use]").first.tap()
        page.get_by_role("button", name="Undo replacement").tap()
        expect(slots).to_have_text(original)

    def test_budget_validation_and_filter_reset(self):
        ctx = self.context(390)
        page = self.open("stonks", context=ctx)
        other = self.open(context=ctx)
        page.locator("[data-st-select=access]").select_option("all")
        heading = page.locator(".st-result-heading span")
        before = heading.inner_text()
        page.locator(".st-budget summary").click()
        page.locator("[data-st-budget]").fill("-1")
        expect(page.locator("#st-budget-error")).to_be_visible()
        expect(heading).to_have_text(before)
        other.get_by_role("button", name="Open character profile").click()
        other.get_by_label("Operator name").fill("Updated operator")
        other.get_by_role("button", name="Save profile").click()
        expect(page.locator(".profile-name")).to_have_text("Updated operator")
        expect(page.locator("[data-st-budget]")).to_have_value("-1")
        expect(page.locator("#st-budget-error")).to_be_visible()
        page.locator("[data-st-budget]").fill("0")
        expect(page.locator("#st-budget-error")).to_be_hidden()
        expect(heading).to_have_text("0 comparisons")
        page.get_by_role("button", name="Reset filters").click()
        expect(page.locator("[data-st-budget]")).to_have_value("")
        expect(page.get_by_role("searchbox", name="Search opportunities")).to_be_focused()


if __name__ == "__main__":
    unittest.main(verbosity=2)
