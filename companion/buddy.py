"""Mayotarkov desktop companion. Run with the included Windows launcher."""
import os
from pathlib import Path
from queue import Empty, Queue
import subprocess
import sys
import threading
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from PIL import ImageDraw, ImageTk

import capture_windows as native
import desktop_style as theme
from log_sync_window import LogSync
from journal_link import JournalLink
from companion_core import (CATEGORIES, POOL_LABELS, allocation_sections, confidence, cursor_region, drag_region, export_detail_level, export_time, flea_label,
                            group_quantity, load_pack, loot_order, loot_priority, loot_value_label, market_gate, matches, money, price_candidate_line, price_popup_rect, read_settings,
                            reserve_summary, sales, scan_feedback, scan_scale, source_notes, source_rows, source_title, stash_groups, valid_region, write_settings)

from stash_choices import stash_decisions
from quest_sales import surplus_quest_sales

APP_DIR = Path(__file__).resolve().parent
APP_DATA = Path(os.environ.get("LOCALAPPDATA") or Path.home())
USER_DIR = APP_DATA / "Mayotarkov" / "Companion"
LEGACY_DIR = APP_DATA / "TarkovBuddy" / "Companion"


class Companion:
    def __init__(self, root):
        self.root = root
        self.config = read_settings(USER_DIR / "settings.json", LEGACY_DIR / "settings.json")
        self.journal_link = JournalLink(self,USER_DIR)
        self.log_sync = LogSync(self,USER_DIR)
        self.events = Queue()
        self.hotkeys = native.Hotkeys(self.events)
        self.busy = False
        self.pack = {}
        self.pack_stamp = self.pack_source = None
        self.detail_level = None
        self.items = {}
        self.engine = self.engine_stamp = None
        self.rows = []
        self.variants = []
        self.groups = {}
        self.decisions = {}
        self.priorities = {}
        self.last_price = self.unmatched_stash = None
        self.hud = self.selector = None
        theme.configure(root)
        self.profile = tk.StringVar(value="No character linked")
        self.status = tk.StringVar()
        self.reuse = tk.BooleanVar(value=self.config["reuse_region"])
        self.include_future = tk.BooleanVar(value=self.config["include_future"])
        self.sort_loot = tk.BooleanVar(value=self.config["sort_loot"])
        self.shortcuts = tk.StringVar()
        self.scan_count = tk.StringVar()
        self.selected_name = tk.StringVar(value="Item details")
        self.detail_notice = tk.StringVar()
        root.title("Mayotarkov · Desktop companion")
        root.geometry("980x620")
        root.minsize(700, 500)
        root.protocol("WM_DELETE_WINDOW", self.close)
        body = ttk.Frame(root, padding=(18, 12, 18, 8))
        body.pack(fill="both", expand=True)
        head = ttk.Frame(body)
        head.pack(fill="x")
        ttk.Label(head, text="Mayotarkov", style="Brand.TLabel").pack(side="left")
        ttk.Button(head, text="Settings", command=self.settings).pack(side="right")
        self.log_sync.button = ttk.Button(head, text="Game logs", command=self.log_sync.open, state="disabled")
        self.log_sync.button.pack(side="right", padx=(0, 7))
        self.journal_link.button = ttk.Button(head,text="Link journal…",command=self.journal_link.show,style="Primary.TButton")
        self.journal_link.button.pack(side="right",padx=(0,7))
        self.journal_button = ttk.Button(head, text="Open journal file…", command=self.choose_pack)
        self.journal_button.pack(side="right", padx=(0, 7))
        ttk.Label(body, textvariable=self.profile, style="Muted.TLabel").pack(anchor="w", pady=(1, 5))
        self.notice = ttk.Label(body, textvariable=self.detail_notice, style="Warning.TLabel", wraplength=590)
        self.divider = ttk.Separator(body)
        self.divider.pack(fill="x", pady=(5, 11))
        actions = ttk.Frame(body)
        actions.pack(fill="x")
        self.scan_button = ttk.Button(actions, text="Scan stash", command=lambda: self.capture("select"), state="disabled")
        self.scan_button.pack(side="left")
        self.price_button = ttk.Button(actions, text="Price lookup in 3s", command=self.delayed_price, state="disabled")
        self.price_button.pack(side="left", padx=(7, 0))
        self.lookup_button = ttk.Button(actions, text="Item lookup…", command=lambda: self.edit_item(None), state="disabled")
        self.lookup_button.pack(side="left", padx=(7, 0))
        self.price_review = ttk.Button(actions, text="Last price…", state="disabled", command=lambda: self.edit_item(None, price=True))
        self.price_review.pack(side="left", padx=(7, 0))
        ttk.Label(body, textvariable=self.shortcuts, style="Muted.TLabel").pack(anchor="w", pady=(6, 12))
        section = ttk.Frame(body)
        section.pack(fill="x", pady=(0, 6))
        ttk.Label(section, text="Scanned inventory", style="Section.TLabel").pack(side="left")
        ttk.Label(section, textvariable=self.scan_count, style="Muted.TLabel").pack(side="left", padx=8)
        self.variant_button = ttk.Button(section, command=self.review_variant)
        self.scope_toggle = ttk.Checkbutton(section, text="Include Hideout Next", variable=self.include_future, command=self.change_scope)
        self.scope_toggle.pack(side="right")
        ttk.Checkbutton(section, text="Loot priority", variable=self.sort_loot, command=self.change_loot_order).pack(side="right", padx=8)
        workspace = ttk.Frame(body)
        workspace.pack(fill="both", expand=True)
        workspace.columnconfigure(0, weight=3, minsize=320)
        workspace.columnconfigure(1, weight=1, minsize=225)
        workspace.rowconfigure(0, weight=1)
        table = ttk.Frame(workspace, style="Panel.TFrame")
        table.grid(row=0, column=0, sticky="nsew", padx=(0, 9))
        columns = ["name", "count", "value", "decision"]
        self.table = ttk.Treeview(table, columns=columns, show="headings", selectmode="browse", height=7)
        for col,label,width,minimum in zip(columns,["Item", "Qty", "₽ / slot", "Keep / Sell"],[230,48,110,125],[100,40,75,95]):
            self.table.heading(col, text=label, anchor="center" if col == "count" else "w")
            self.table.column(col, width=width, minwidth=minimum, stretch=col != "count", anchor="center" if col == "count" else "w")
        self.table.tag_configure("alternate", background=theme.ROW_ALT)
        scroll = ttk.Scrollbar(table, orient="vertical", command=self.table.yview)
        self.table.configure(yscrollcommand=scroll.set)
        self.table.grid(row=0, column=0, sticky="nsew")
        scroll.grid(row=0, column=1, sticky="ns")
        table.rowconfigure(0, weight=1)
        table.columnconfigure(0, weight=1)
        self.empty = ttk.Label(table, text="Link your journal or open a character file to scan a stash.", style="PanelMuted.TLabel", wraplength=240, justify="center")
        self.empty.place(relx=.47, rely=.5, anchor="center")
        self.table.bind("<<TreeviewSelect>>", lambda _: self.show_detail())
        self.pressed_cell = self.previous_click = None
        self.table.bind("<ButtonPress-1>", self.cell_pressed)
        self.table.bind("<Double-ButtonPress-1>", lambda event: self.cell_pressed(event, double=True))
        self.table.bind("<ButtonRelease-1>", self.cell_clicked)
        self.table.bind("<Return>", lambda _: self.open_allocation())
        self.table.bind("<F2>", lambda _: self.review())
        sidebar = ttk.Frame(workspace, style="Panel.TFrame", padding=12)
        sidebar.grid(row=0, column=1, sticky="nsew")
        sidebar.columnconfigure(0, weight=1)
        sidebar.rowconfigure(1, weight=1)
        self.selected_title = ttk.Label(sidebar,textvariable=self.selected_name, style="PanelTitle.TLabel", wraplength=230)
        self.selected_title.grid(row=0,column=0,sticky="ew",pady=(0,5))
        self.detail = tk.Text(sidebar,height=4,width=24,wrap="word",background=theme.PANEL,foreground=theme.TEXT,
                              highlightthickness=0, borderwidth=0, cursor="arrow", takefocus=True)
        self.detail.grid(row=1,column=0,sticky="nsew")
        self.detail.tag_configure("label", foreground=theme.MUTED, font=theme.SMALL, spacing1=5)
        self.detail.tag_configure("value", foreground=theme.ACCENT, font=(theme.BODY[0],11,"bold"))
        self.detail.configure(state="disabled")
        self.allocation_button = ttk.Button(sidebar, text="Allocation details…", command=self.open_allocation)
        self.allocation_button.grid(row=2,column=0,sticky="ew",pady=(5,2))
        self.review_button = ttk.Button(sidebar, text="Review stacks…", command=self.review)
        self.review_button.grid(row=3,column=0,sticky="ew",pady=2)
        sidebar.bind("<Configure>", lambda e:self.selected_title.configure(wraplength=max(140,e.width-26)))
        self.status_label = ttk.Label(body, textvariable=self.status, style="Muted.TLabel", wraplength=650)
        self.status_label.pack(anchor="w",fill="x", pady=(7,0))
        body.bind("<Configure>", lambda e:self.status_label.configure(wraplength=max(300,e.width-40)))
        root.bind("<Control-o>", lambda _: self.choose_pack() if not root.grab_current() else None)
        self.show_detail()
        self.update_shortcuts()
        try:
            self.hotkeys.configure(self.config["stash_hotkey"], self.config["price_hotkey"])
        except (ValueError, TypeError) as err:
            self.status.set(str(err))
        if self.config.get("journalApiEnabled"):
            self.journal_link.start()
        if self.config["pack_path"] and (not self.config.get("journalApiEnabled") or not self.journal_link.prefer):
            self.refresh_pack()
        root.bind("<Destroy>",lambda event:self.journal_link.close() if event.widget is root else None,add="+")
        root.after(60, self.poll)
        root.after(30_000, self.refresh_quotes)

    def update_shortcuts(self):
        self.shortcuts.set(f"Scan  {self.config['stash_hotkey']}     ·     Price under cursor  {self.config['price_hotkey']}")

    def change_scope(self):
        self.config["include_future"] = self.include_future.get()
        self.save_preferences()
        self.draw_rows(self.selected(), preserve_view=True)

    def change_loot_order(self):
        self.config["sort_loot"] = self.sort_loot.get()
        self.save_preferences()
        self.draw_rows(self.selected(), preserve_view=True)

    def save_preferences(self):
        self.config["reuse_region"] = self.reuse.get()
        try:
            write_settings(USER_DIR / "settings.json", self.config)
        except OSError as err:
            self.status.set(f"Preferences could not be saved: {err}")

    def refresh_pack(self, filename=None):
        if filename is None and self.pack_source == "paired":
            if self.journal_link.log_target():
                return True
            self.status.set("Waiting for the current linked character update.")
            return False
        if filename is None and not self.pack_source and self.journal_link.prefer and self.config.get("journalApiEnabled"):
            self.status.set("Link a journal or open a character file to continue.")
            return False
        try:
            filename = filename or self.config["pack_path"]
            if not filename:
                raise ValueError("Choose the character export from Journal → Desktop companion in Mayotarkov.")
            canonical = os.path.normcase(str(Path(filename).resolve()))
            stat = Path(canonical).stat()
            stamp = (canonical,stat.st_size,stat.st_mtime_ns)
            if self.items and self.pack_stamp == stamp:
                return True
            pack, items = load_pack(filename)
        except (OSError, ValueError, TypeError) as err:
            if not self.items:
                self.profile.set("No character linked")
            self.status.set(f"Journal could not be opened. {err}")
            return False
        self.apply_pack(pack,items,stamp,export_detail_level(pack,items),"file")
        return True

    def apply_pack(self, pack, items, stamp, level, source):
        previous_file = self.pack_stamp[0] if self.pack_stamp else None
        old_profile = self.pack.get("profile")
        self.pack, self.items, self.pack_stamp, self.pack_source = pack,items,stamp,source
        canonical = stamp[0]
        self.scan_button.configure(style="Primary.TButton", state="normal")
        self.price_button.configure(state="normal")
        self.lookup_button.configure(state="normal")
        self.journal_button.configure(style="TButton")
        self.detail_level = level
        detailed = self.detail_level == "detailed"
        self.scope_toggle.configure(text="Include Hideout Next" if detailed else "Include future plans")
        if detailed:
            self.notice.pack_forget()
        else:
            reason = "This export contains reservation totals only." if self.detail_level == "summary" else "This export has no reservation totals."
            self.detail_notice.set(reason + " For task and hideout details, export your character from Journal → Desktop companion and open the new file.")
            self.notice.pack(before=self.divider, anchor="w", fill="x", pady=(2, 4))
        profile = pack["profile"]
        if old_profile != profile or previous_file != canonical:
            self.clear_rows()
        else:
            self.rows = [row for row in self.rows if row["itemId"] in items]
            self.variants = [row for row in self.variants if any(key in items for key in row["options"])]
            self.draw_rows(self.selected(), preserve_view=True)
        self.update_profile_label()
        self.log_sync.attach(pack,canonical)

    def release_linked_pack(self, *, forget=False):
        if self.pack_source != "paired":
            return
        self.log_sync.detach(forget=forget)
        self.pack_source = self.pack_stamp = self.detail_level = None
        self.pack, self.items = {}, {}
        self.engine_stamp = self.engine = None
        self.notice.pack_forget()
        for button in (self.scan_button,self.price_button,self.lookup_button):
            button.configure(state="disabled")
        self.clear_rows()
        self.profile.set("No character linked")

    def update_profile_label(self):
        profile = self.pack["profile"]
        season = profile.get("seasonName") or profile.get("mode") or "Unknown mode"
        gate = market_gate(self.pack)
        if gate:
            season += " · " + gate
        label = "Published" if self.pack_source == "paired" else "Exported"
        self.profile.set(f"{profile.get('name') or 'Operator'}    /    {season}    ·    {label} {export_time(self.pack)}")

    def refresh_quotes(self):
        if self.items and not self.busy and not self.root.grab_current():
            self.update_profile_label()
            if self.rows:
                self.draw_rows(self.selected(), preserve_view=True)
        self.root.after(30_000, self.refresh_quotes)

    def choose_pack(self):
        if self.busy:
            return
        path = filedialog.askopenfilename(title="Open Mayotarkov character export", parent=self.root,
                                          filetypes=[("Mayotarkov character export", "*.json"), ("All files", "*.*")])
        if path and self.refresh_pack(path):
            self.journal_link.prefer_file()
            self.config["pack_path"] = path
            self.save_preferences()
            self.status.set("")

    def delayed_price(self):
        if not self.busy:
            self.root.iconify()
            self.root.after(3000, lambda: self.capture("price"))

    def capture(self, action, point=None):
        if self.busy or self.selector or self.root.grab_current():
            return
        overlay_was_visible = self.hud is not None
        self.hide_hud()
        if not self.refresh_pack():
            self.root.deiconify()
            return
        self.busy = True
        try:
            if action == "price" and point is None:
                point = native.cursor()
            # If the companion already is minimized there is no transition to wait for.
            delay = 0 if self.root.state() == "iconic" and not overlay_was_visible else 180
            self.root.iconify()
            self.root.after(delay, lambda: self.start_capture(action, point))
        except (OSError, tk.TclError) as err:
            self.problem(err)

    def start_capture(self, action, point=None):
        try:
            desktop = native.desktop_bounds()
            cell = int(self.config["cell_size"])
            if action == "price" and self.config["select_price"]:
                self.select_region(native.screen_image(), desktop, price=True)
            elif action == "price":
                point = point if point is not None else native.cursor()
                monitor = native.monitor_bounds(point)
                if not (monitor[0] <= point[0] < monitor[2] and monitor[1] <= point[1] < monitor[3]):
                    raise ValueError("The display under the cursor changed. Hover over the item and try again.")
                # Leave room to find several real slot borders even when the user's
                # 1080p fallback is smaller than the current 1440p/4K inventory.
                radius = max(cell, min(192, round((monitor[3]-monitor[1])*64/1080)))
                rect = cursor_region(point, monitor, radius)
                self.recognize(native.screen_image(rect), (point[0]-rect[0], point[1]-rect[1]), point)
            elif (action == "stash" and self.reuse.get() and self.config["desktop"] == list(desktop)
                  and valid_region(self.config["region"], desktop)):
                self.recognize(native.screen_image(tuple(self.config["region"])))
            else:
                self.select_region(native.screen_image(), desktop)
        except Exception as err:
            if action == "price" and point is not None and not self.config["select_price"]:
                self.price_problem(point,err)
            else:
                self.problem(err)

    def select_region(self, image, desktop, price=False):
        if image.size != (desktop[2]-desktop[0], desktop[3]-desktop[1]):
            raise ValueError("The display size changed during capture. Select the area again.")
        pop = self.selector = tk.Toplevel(self.root)
        pop.overrideredirect(True)
        pop.attributes("-topmost", True)
        canvas = tk.Canvas(pop, cursor="crosshair", highlightthickness=0, background="#1a1c17")
        canvas.pack(fill="both", expand=True)
        pop.snapshot = ImageTk.PhotoImage(image)
        canvas.create_image(0, 0, image=pop.snapshot, anchor="nw")
        x, y = native.cursor()
        hint_x = min(max(4, x-desktop[0]-145), max(4, image.width-300))
        hint_y = min(max(4, y-desktop[1]+24), max(4, image.height-36))
        canvas.create_rectangle(hint_x, hint_y, hint_x+290, hint_y+30, fill="#21231c", outline="#eab66c")
        canvas.create_text(hint_x+8, hint_y+15, anchor="w", fill="white", text="Select inspect title or item · Esc cancels" if price else "Drag over stash slots · Esc cancels", font=("Segoe UI", 10))
        native.place_window(pop, desktop)
        pop.focus_force()
        pop.grab_set()
        start = []
        border = canvas.create_rectangle(0, 0, 0, 0, outline="#ffcc78", width=3)
        def local(event):
            return (min(image.width, max(0, event.x)), min(image.height, max(0, event.y)))
        def down(event):
            start[:] = local(event)
        def move(event):
            if start:
                canvas.coords(border, *drag_region(start, local(event)))
        def finish(event):
            if not start:
                return
            crop = drag_region(start, local(event))
            absolute = tuple(n+desktop[i%2] for i,n in enumerate(crop))
            if not valid_region(absolute, desktop):
                return
            self.close_selector()
            if price:
                self.recognize(image.crop(crop), screen_point=native.cursor())
            else:
                self.config.update(region=list(absolute), desktop=list(desktop))
                self.save_preferences()
                self.recognize(image.crop(crop))
        def cancel(_):
            self.close_selector()
            self.busy = False
            self.root.deiconify()
            self.status.set("Selection cancelled.")
        canvas.bind("<ButtonPress-1>", down)
        canvas.bind("<B1-Motion>", move)
        canvas.bind("<ButtonRelease-1>", finish)
        pop.bind("<Escape>", cancel)
        pop.bind("<Button-3>", cancel)

    def close_selector(self):
        if self.selector:
            self.selector.destroy()
            self.selector = None

    def recognize(self, image, point=None, screen_point=None):
        items = self.items
        cell = int(self.config["cell_size"])
        caches = [folder / "item-templates" for folder in (LEGACY_DIR, USER_DIR)]
        stamp = (tuple((row["id"],row.get("width"),row.get("height"),row.get("stackMaxSize"),tuple(row.get("types") or ()))
                       for row in items.values()), tuple((cache / "manifest.json").stat().st_mtime_ns
                                                         if (cache / "manifest.json").is_file() else 0 for cache in caches))
        if screen_point is not None:
            self.toast("Cursor price", "Reading the visible item…", screen_point)
        else:
            self.root.deiconify()
            self.status.set("Matching visible stash icons…")
        def worker():
            try:
                from recognition import RecognitionEngine
                if stamp != self.engine_stamp:
                    self.engine = RecognitionEngine(list(items.values()), caches)
                    self.engine_stamp = stamp
                result = (self.engine.inspect(image, point, cell_size=cell) if screen_point is not None
                          else self.engine.scan(image, cell_size=cell))
                # Retain only the cropped candidates needed to check visual matches.
                rows = []
                for item in result:
                    if item.get("itemId") in items:
                        row = dict(item)
                        box = row.get("bbox")
                        if box and len(box) == 4:
                            thumb = image.crop(tuple(box))
                            thumb.thumbnail((140, 90))
                            row["thumbnail"] = thumb
                        rows.append(row)
                diagnostic = dict(getattr(self.engine, "last_scan", {}) or {})
                if screen_point is None:
                    for variant in diagnostic.get("variants", []):
                        thumb = image.crop(tuple(variant["bbox"]))
                        thumb.thumbnail((140, 90))
                        variant["thumbnail"] = thumb
                diagnostic["size"] = image.size
                diagnostic["blank"] = not rows and all(high-low <= 1 for low, high in image.getextrema())
                preview = None
                if screen_point is not None or not rows:
                    preview = image.copy()
                    preview.thumbnail((340, 175))
                    if point is not None:
                        # Keep the original pixels for matching. Mark the sampled
                        # pointer on the small review image only.
                        x = round(point[0] * preview.width / image.width)
                        y = round(point[1] * preview.height / image.height)
                        draw = ImageDraw.Draw(preview)
                        for size, color in [(6,"#161812"),(5,"#ffd063")]:
                            draw.ellipse((x-size,y-size,x+size,y+size), outline=color)
                self.events.put(("result", (rows, screen_point, self.engine.template_count, diagnostic, preview)))
            except Exception as err:
                self.events.put(("price-error", (screen_point,str(err))) if screen_point is not None else ("error", str(err)))
        threading.Thread(target=worker, daemon=True).start()

    def poll(self):
        self.journal_link.poll()
        try:
            while True:
                event, value = self.events.get_nowait()
                if event == "shortcut":
                    self.capture(*value)
                elif event == "result":
                    self.finish_result(*value)
                elif event == "error":
                    self.problem(value)
                elif event == "price-error":
                    self.price_problem(*value)
                elif event == "hotkey_error":
                    self.status.set(value)
                elif event == "hotkeys":
                    self.config["stash_hotkey"], self.config["price_hotkey"] = value
                    self.save_preferences()
                    self.update_shortcuts()
                elif event == "templates":
                    ok, info = value
                    self.busy = False
                    self.engine_stamp = None
                    self.status.set(info if ok else "Template preparation failed. " + info)
        except Empty:
            pass
        self.root.after(60, self.poll)

    def finish_result(self, rows, point, template_count, diagnostic, preview):
        self.busy = False
        details, help_text = scan_feedback(diagnostic, self.config["cell_size"], template_count, len(self.items))
        if point is not None:
            self.hide_hud()
            variant = next(iter(diagnostic.get("variants", [])), None)
            self.last_price = {"rows": rows, "preview": preview, "details": details, "variant": variant}
            self.price_review.configure(state="normal")
            scale = scan_scale(diagnostic, self.config["cell_size"])
            if rows:
                first = self.items[rows[0]["itemId"]]
                if len(rows) == 1:
                    title, _, quote = price_candidate_line(first,rows[0],self.pack,include_future=self.include_future.get()).partition("\n")
                    advice = market_gate(self.pack) or reserve_summary(first,self.include_future.get())
                    self.toast(title,quote + "\n" + advice,point)
                    self.status.set(f"Last price lookup: {first['name']} · {confidence(rows[0])}. {details}")
                else:
                    choices = []
                    for row in rows[:3]:
                        item = self.items[row["itemId"]]
                        trader, _, flea = sales(item,self.pack)
                        quality = flea.get("quality") or "Quote date unverified"
                        choices.append(f"{item['name']} · {confidence(row)}\nTrader {trader}  |  Flea net {flea_label(flea)} · {quality}")
                    gate = market_gate(self.pack)
                    self.toast(f"{len(rows)} possible matches","\n\n".join(choices) + "\n" + (gate + " · " if gate else "") + "Open Last price for details.",point)
                    self.status.set(f"Last price lookup: {len(rows)} possible matches. {details} Open Last price to choose the item.")
            elif variant:
                self.toast(f"Choose variant · {variant['name']}", "These versions share this inventory label. Open Last price to choose the one you inspected.", point)
                self.status.set(f"Last price lookup: choose the {variant['name']} variant in Last price.")
            else:
                self.toast(f"No confident price match · {scale}", help_text + " Open Last price in Mayotarkov to look it up.", point)
                self.status.set(f"No price match. {help_text} {details}")
        else:
            self.rows = rows
            self.variants = diagnostic.get("variants", [])
            self.unmatched_stash = None if rows else preview
            self.draw_rows()
            self.root.deiconify()
            if rows:
                self.status.set("Last capture   " + details)
            elif self.variants:
                self.status.set("Choose the matching variant to add it to your scanned inventory.")
            else:
                self.status.set(f"No item identified. {help_text} {details} Item lookup shows the captured selection.")

    def clear_rows(self):
        self.rows.clear()
        self.variants.clear()
        self.last_price = self.unmatched_stash = None
        self.price_review.configure(state="disabled")
        if hasattr(self, "table"):
            self.draw_rows()

    def draw_rows(self, selected=None, preserve_view=False):
        first_visible = self.table.yview()[0]
        self.pressed_cell = self.previous_click = None
        self.table.delete(*self.table.get_children())
        if self.variants:
            count = len(self.variants)
            self.variant_button.configure(text=f"Review {count} variant" + ("…" if count == 1 else "s…"))
            self.variant_button.pack(side="left", padx=4)
        else:
            self.variant_button.pack_forget()
        self.groups = stash_groups(self.rows)
        if self.groups:
            self.empty.place_forget()
            self.scan_count.set(f"{len(self.groups)} items · {len(self.rows)} stacks")
        else:
            self.scan_count.set("")
            self.empty.configure(text=("Review the captured variants above." if self.variants
                                       else "No matches in this selection. Try Item lookup." if self.unmatched_stash is not None
                                       else "Scan your visible stash to see grouped items." if self.items
                                       else "Link your journal or open a character file to scan a stash."))
            self.empty.place(relx=.47, rely=.5, anchor="center")
        self.decisions = stash_decisions(self.items, self.groups, self.include_future.get(), archived=bool(market_gate(self.pack)))
        self.priorities = {item_id:loot_priority(self.items[item_id], group, self.decisions[item_id], self.pack)
                           for item_id, group in self.groups.items()}
        ordered = sorted(self.groups, key=lambda item_id: loot_order(self.priorities[item_id])) if self.sort_loot.get() else self.groups
        for index, item_id in enumerate(ordered):
            group, priority = self.groups[item_id], self.priorities[item_id]
            self.table.insert("", "end", iid=item_id, tags=("alternate",) if index % 2 else (),
                              values=(self.items[item_id]["name"], group_quantity(group),
                                      money(priority["value"]["perSlot"]) if priority["value"] else "—", self.decisions[item_id]["label"]))
        if self.groups:
            key = selected if selected in self.groups else next(iter(ordered))
            self.table.selection_set(key)
            if preserve_view:
                self.table.yview_moveto(first_visible)
            else:
                self.table.see(key)
        self.show_detail()

    def selected(self):
        selection = self.table.selection()
        return selection[0] if selection else None

    def cell_at_pointer(self, event):
        if self.table.identify_region(event.x, event.y) != "cell":
            return None
        item_id = self.table.identify_row(event.y)
        if item_id in self.groups:
            return item_id, self.table.identify_column(event.x), self.table.yview()
        return None

    def cell_pressed(self, event, double=False):
        target = self.cell_at_pointer(event)
        self.pressed_cell = (target, double and target == self.previous_click)
        self.previous_click = None

    def cell_clicked(self, event):
        target = self.cell_at_pointer(event)
        press, double = self.pressed_cell or (None, False)
        self.pressed_cell = None
        if not target or target != press:
            self.previous_click = None
            return
        self.previous_click = target
        item_id, column, _ = target
        if double or column == "#4":
            self.previous_click = None
            self.table.selection_set(item_id)
            self.open_allocation()

    def show_detail(self):
        item_id = self.selected()
        group = self.groups.get(item_id)
        self.allocation_button.configure(state="normal" if group else "disabled")
        self.review_button.configure(state="normal" if group else "disabled")
        self.detail.configure(state="normal")
        self.detail.delete("1.0", "end")
        def field(label, value, tag=None):
            self.detail.insert("end", label + "\n", "label")
            self.detail.insert("end", value + "\n", tag or ())
        if group:
            item = self.items[item_id]
            self.selected_name.set(item["name"])
            decision = self.decisions[item_id]
            copies = [f"{n} {POOL_LABELS[pool]}" for pool,n in group["holdings"].items() if n]
            if group["unknownCounts"]:
                copies.append(f"{group['unknownCounts']} unread")
            field("Captured", " · ".join(copies) or "Unread quantity")
            if decision["label"] != "—":
                field("Allocation", decision["label"], "value")
                for key, row in decision["categories"].items():
                    if row["keep"]["total"]:
                        self.detail.insert("end", f"{CATEGORIES.get(key, 'Journal')}   {row['keep']['total']}\n")
                if decision.get("held"):
                    self.detail.insert("end", f"Conditional uses   {decision['held']}\n")
            priority = self.priorities[item_id]
            field("Loot priority", priority["label"] + "\n" + loot_value_label(priority["value"]))
            gate = market_gate(self.pack)
            if gate:
                field("Market",gate)
            else:
                trader, _, flea = sales(item,self.pack)
                for line in surplus_quest_sales(item,decision):
                    field("Surplus for an active task",line)
                field("Value per item", f"Trader   {trader}\nFlea net   {flea_label(flea)}")
                self.detail.insert("end",flea.get("quality") or "Quote date unverified", "label")
        else:
            self.selected_name.set("Item details")
            self.detail.insert("end", "Select a scanned item for its allocation and prices.", "label")
        self.detail.configure(state="disabled")

    def open_allocation(self):
        item_id = self.selected()
        if item_id not in self.groups or self.root.grab_current():
            return
        item, group = self.items[item_id], self.groups[item_id]
        future = self.include_future.get()
        decision = self.decisions[item_id]
        gate = market_gate(self.pack)
        pop = tk.Toplevel(self.root)
        pop.title(item["name"] + " · Allocation")
        pop.transient(self.root)
        pop.grab_set()
        body = ttk.Frame(pop, padding=14)
        body.pack(fill="both", expand=True)
        ttk.Label(body, text=item["name"], font=(theme.BODY[0],16,"bold"), wraplength=560).pack(anchor="w")
        summary = f"Qty {group_quantity(group)}"
        if decision["label"] != "—":
            summary += "     ·     " + decision["label"]
        ttk.Label(body,text=summary, foreground=theme.ACCENT).pack(anchor="w", pady=(2, 8))
        tabs = ttk.Notebook(body)
        tabs.pack(fill="both",expand=True)
        def page(title):
            pane = ttk.Frame(tabs,style="Panel.TFrame",padding=5)
            tabs.add(pane,text=title)
            text = tk.Text(pane,height=16,width=65,wrap="word",padx=8,pady=4,highlightthickness=0)
            scroll = ttk.Scrollbar(pane,orient="vertical",command=text.yview)
            scroll.pack(side="right",fill="y")
            text.configure(yscrollcommand=scroll.set)
            text.pack(side="left",fill="both",expand=True)
            text.tag_configure("heading",foreground=theme.ACCENT,font=(theme.BODY[0],10,"bold"),spacing1=7,spacing3=2)
            text.tag_configure("detail",foreground=theme.MUTED,spacing3=3)
            return text
        overview = page("Overview")
        sections = allocation_sections(item, group, decision, future, gate)
        by_category = {label:key for key,label in CATEGORIES.items()}
        by_category["Journal requirements"] = "legacy"
        uses = source_rows(item, future)
        for heading, lines in sections:
            key = by_category.get(heading)
            rows = [row for row in uses if row.get("category") == key] if key else []
            overview.insert("end", heading + "\n", "heading")
            summary_lines = lines[:-len(rows)] if rows else lines
            for line in summary_lines:
                overview.insert("end",line + "\n")
            if rows:
                detail = page("Sources" if key == "legacy" else heading)
                for origin, label in (("required", "Found in raid"), ("unrestricted", "Any origin"), ("unknown", "Verify origin")):
                    matching = [r for r in rows if r.get("fiR") == origin or origin == "unknown" and r.get("fiR") not in ("required", "unrestricted")]
                    if matching:
                        detail.insert("end",label + "\n", "heading")
                    for row in matching:
                        detail.insert("end", source_title(row) + "\n")
                        notes = source_notes(row, decision, show_origin=False)
                        if notes:
                            detail.insert("end"," · ".join(notes) + "\n", "detail")
                detail.configure(state="disabled")
        priority = self.priorities[item_id]
        overview.insert("end","Loot priority\n", "heading")
        overview.insert("end", priority["label"] + "\n" + loot_value_label(priority["value"]) + "\n")
        if not gate:
            trader, _, flea = sales(item, self.pack)
            overview.insert("end","Value per item\n", "heading")
            overview.insert("end",f"Trader {trader} · Flea net {flea_label(flea)}\n")
            if flea.get("gross") is not None:
                overview.insert("end", f"Flea gross {money(flea['gross'])} · Fee {money(flea.get('fee'))}\n", "detail")
            for line in [flea.get("reason"), flea.get("quality"), ((item.get("advice") or {}).get("sale") or {}).get("caution")]:
                if line:
                    overview.insert("end",line + "\n", "detail")
        overview.configure(state="disabled")
        close = ttk.Button(body, text="Close", command=pop.destroy)
        close.pack(anchor="e", pady=(8,0))
        tabs.enable_traversal()
        tabs.focus_set()
        pop.bind("<Escape>", lambda _: pop.destroy())

    def review(self):
        group = self.groups.get(self.selected())
        if not group or self.root.grab_current():
            return
        indices = group["indices"]
        if len(indices) == 1:
            self.edit_item(indices[0])
            return
        pop = tk.Toplevel(self.root)
        pop.title("Review stacks · " + self.items[self.selected()]["name"])
        pop.transient(self.root)
        pop.grab_set()
        box = ttk.Frame(pop, padding=12)
        box.pack(fill="both", expand=True)
        ttk.Label(box,text="Select a captured stack to edit or remove.").pack(anchor="w")
        choices = tk.Listbox(box, height=min(len(indices),10), width=58, exportselection=False)
        choices.pack(fill="both", expand=True, pady=6)
        for ordinal, index in enumerate(indices, start=1):
            row = self.rows[index]
            origin = {True: "FiR", False: "ordinary"}.get(row.get("foundInRaid"), "unknown origin")
            location = row.get("bbox")
            position = f" · {location[0]}, {location[1]} px" if location else ""
            choices.insert("end", f"{ordinal}.  Qty {row.get('quantity') or '?'} · {origin} · {confidence(row)}{position}")
        choices.selection_set(0)
        def edit(*_):
            selection = choices.curselection()
            if selection:
                index = indices[selection[0]]
                pop.destroy()
                self.edit_item(index)
        ttk.Button(box, text="Review selected stack…", command=edit).pack(anchor="e")
        choices.bind("<Double-1>", edit)
        choices.bind("<Return>", edit)
        choices.focus_set()
        pop.bind("<Escape>", lambda _: pop.destroy())

    def review_variant(self):
        if self.variants:
            self.edit_item(None, variant=self.variants[0])

    def edit_item(self, index, price=False, variant=None):
        if self.busy:
            return
        if not self.items and not self.refresh_pack():
            return
        if price and not self.last_price:
            return
        if price:
            variant = self.last_price.get("variant")
        if variant is not None:
            row = variant
        elif price:
            row = next(iter(self.last_price["rows"]), {})
        else:
            row = self.rows[index] if index is not None else {}
        entry = self.items.get(row.get("itemId"), {})
        pop = tk.Toplevel(self.root)
        pop.title(f"Choose variant · {variant['name']}" if variant else "Review last price" if price else "Review item" if row else "Look up item")
        pop.transient(self.root)
        pop.grab_set()
        box = ttk.Frame(pop, padding=14)
        box.pack(fill="both", expand=True)
        thumb = self.last_price["preview"] if price else row.get("thumbnail") if row else self.unmatched_stash
        if price:
            ttk.Label(box, text=self.last_price["details"], wraplength=410).pack(anchor="w")
        if thumb is not None:
            pop.preview = ImageTk.PhotoImage(thumb)
            ttk.Label(box, image=pop.preview).pack(anchor="w")
        ttk.Label(box, text="Item name or short name").pack(anchor="w")
        text = tk.StringVar(value="" if price else entry.get("name", ""))
        field = ttk.Entry(box, textvariable=text, width=58)
        field.pack(fill="x")
        results = tk.Listbox(box, height=8, exportselection=False)
        results.pack(fill="both", expand=True, pady=4)
        found = []
        def search(*_):
            query = text.get().strip()
            recognized = {r["itemId"]:r for r in self.last_price["rows"]} if price else {}
            if variant and not query:
                found[:] = [self.items[key] for key in variant["options"] if key in self.items]
            elif price and not query:
                found[:] = [self.items[key] for key in recognized if key in self.items]
            else:
                found[:] = matches(self.items, query)
            results.delete(0, "end")
            for item in found:
                candidate = recognized.get(item["id"])
                results.insert("end", item["name"] + (f" · {confidence(candidate)}" if candidate else ""))
            if found and not variant and (not price or len(found) == 1):
                current = next((i for i,v in enumerate(found) if v["id"] == entry.get("id")), 0)
                results.selection_set(current)
            if price:
                show_price()
        text.trace_add("write", search)
        if price:
            quote = tk.StringVar()
            def show_price(*_):
                selected = results.curselection()
                if not selected:
                    quote.set("Select an item to see its exported prices.")
                    return
                item = found[selected[0]]
                observed = next((r for r in self.last_price["rows"] if r["itemId"] == item["id"]), {"method":"manual"})
                quote.set(price_candidate_line(item, observed, self.pack, include_future=self.include_future.get()) + "\n" + reserve_summary(item,self.include_future.get()))
            results.bind("<<ListboxSelect>>", show_price)
            ttk.Label(box, textvariable=quote, wraplength=410).pack(anchor="w", pady=6)
            search()
            ttk.Button(box, text="Close", command=pop.destroy).pack(anchor="e")
            pop.bind("<Escape>", lambda _: pop.destroy())
            field.focus_set()
            field.selection_range(0,"end")
            return
        search()
        fields = ttk.Frame(box)
        fields.pack(fill="x", pady=5)
        ttk.Label(fields, text="Quantity (blank if unknown)").pack(side="left")
        count = ttk.Entry(fields, width=7)
        count.insert(0, str(row.get("quantity") or ""))
        count.pack(side="left", padx=5)
        origin = ttk.Combobox(fields, values=["Origin unknown", "Found in raid", "Ordinary"], state="readonly", width=15)
        origin.current({True:1, False:2}.get(row.get("foundInRaid"), 0))
        origin.pack(side="left")
        def save():
            selection = results.curselection()
            if not selection:
                return
            raw = count.get().strip()
            if raw and not (raw.isascii() and raw.isdigit() and 0 < int(raw) <= 999999999):
                messagebox.showwarning("Quantity", "Enter a positive whole number or leave quantity blank.", parent=pop)
                return
            item = found[selection[0]]
            updated = dict(row, itemId=item["id"], name=item["name"], quantity=int(raw) if raw else None,
                           foundInRaid=[None,True,False][origin.current()], confirmed=True)
            if variant:
                self.variants.remove(variant)
                updated.pop("options", None)
            if index is None:
                updated["method"] = "manual"
                self.rows.append(updated)
            else:
                self.rows[index] = updated
            pop.destroy()
            self.draw_rows(item["id"])
        actions = ttk.Frame(box)
        actions.pack(fill="x", pady=(5, 0))
        if variant:
            def skip():
                self.variants.remove(variant)
                pop.destroy()
                self.draw_rows(self.selected(), preserve_view=True)
            ttk.Button(actions, text="Skip this slot", command=skip).pack(side="left")
        if index is not None:
            def remove_stack():
                self.rows.pop(index)
                pop.destroy()
                self.draw_rows(row["itemId"])
            ttk.Button(actions, text="Remove this stack", command=remove_stack).pack(side="left")
        ttk.Button(actions, text="Confirm item", style="Primary.TButton", command=save).pack(side="right")
        results.bind("<Double-1>", lambda _: save())
        pop.bind("<Escape>", lambda _: pop.destroy())
        field.focus_set()
        field.selection_range(0,"end")

    def settings(self):
        pop = tk.Toplevel(self.root)
        pop.title("Companion settings")
        pop.transient(self.root)
        pop.grab_set()
        box = ttk.Frame(pop, padding=14)
        box.pack(fill="both", expand=True)
        fields = {}
        for key,label in (("stash_hotkey","Stash hotkey"),("price_hotkey","Cursor price hotkey"),("cell_size","Fallback slot width (physical screen pixels)")):
            ttk.Label(box,text=label).pack(anchor="w")
            fields[key] = ttk.Entry(box,width=38)
            fields[key].insert(0,str(self.config[key]))
            fields[key].pack(fill="x",pady=(0,5))
        ttk.Label(box,text="Slot width is detected for each stash or hover scan. The fallback applies when the grid cannot be measured.", wraplength=330).pack(anchor="w")
        select_price = tk.BooleanVar(value=self.config["select_price"])
        reuse = tk.BooleanVar(value=self.reuse.get())
        ttk.Checkbutton(box, text="Reuse the last area with the stash hotkey", variable=reuse).pack(anchor="w",pady=4)
        ttk.Checkbutton(box, text="Draw a price area instead of using the cursor", variable=select_price).pack(anchor="w",pady=4)
        ttk.Button(box, text="Download more item templates…", command=lambda: self.prepare(pop)).pack(anchor="w",pady=8)
        def save():
            try:
                size = int(fields["cell_size"].get())
                if not 20 <= size <= 192:
                    raise ValueError("Choose a slot size between 20 and 192 screen pixels.")
                self.hotkeys.configure(fields["stash_hotkey"].get(), fields["price_hotkey"].get())
            except ValueError as err:
                messagebox.showwarning("Settings", str(err), parent=pop)
                return
            self.reuse.set(reuse.get())
            self.config["select_price"] = select_price.get()
            self.config["cell_size"] = size
            self.save_preferences()
            pop.destroy()
        ttk.Button(box, text="Save settings", command=save).pack(anchor="e")

    def prepare(self, parent):
        if self.busy or not self.refresh_pack():
            return
        if not messagebox.askyesno("Download item templates", "Download item artwork for this catalogue to the local Mayotarkov cache? Larger collections take time and disk space.", parent=parent):
            return
        self.busy = True
        parent.destroy()
        self.status.set("Preparing item templates…")
        pack_path = self.config["pack_path"]
        def worker():
            try:
                # The launcher starts pythonw for a console-free UI. Use its sibling for this command.
                python = Path(sys.executable).with_name("python.exe")
                result = subprocess.run([str(python), str(APP_DIR / "prepare_templates.py"), "--pack", pack_path,
                                         "--output", str(USER_DIR / "item-templates")],
                                        capture_output=True, text=True, errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)
                log = (result.stdout + "\n" + result.stderr).strip().splitlines()
                self.events.put(("templates",(result.returncode == 0,log[-1] if log else "Finished.")))
            except OSError as err:
                self.events.put(("templates",(False,str(err))))
        threading.Thread(target=worker,daemon=True).start()

    def toast(self, title, text, point):
        self.hide_hud()
        pop = self.hud = tk.Toplevel(self.root)
        pop.withdraw()
        pop.overrideredirect(True)
        pop.attributes("-topmost", True)
        pane = tk.Frame(pop, background="#22261e", padx=12, pady=10)
        pane.pack(fill="both", expand=True)
        workarea = native.monitor_workarea(point)
        wrap = max(60,min(365,workarea[2]-workarea[0]-28))
        for value, color, size in [(title,"#f1bc72",12),(text,"#f0efdd",10)]:
            tk.Label(pane, text=value, background="#22261e", foreground=color, font=(theme.BODY[0],size), justify="left",
                     wraplength=wrap, anchor="w").pack(anchor="w", pady=1)
        pop.update_idletasks()
        w,h = pop.winfo_reqwidth(),pop.winfo_reqheight()
        native.place_window(pop,price_popup_rect(point,workarea,(w,h)),passive=True)
        self.root.after(8500, lambda: self.hide_hud() if self.hud is pop else None)

    def hide_hud(self):
        if self.hud:
            self.hud.destroy()
            self.hud = None

    def price_problem(self, point, error):
        self.hide_hud()
        self.busy = False
        message = "Could not read the item under the cursor. " + str(error)
        self.status.set(message)
        try:
            self.toast("Cursor price unavailable",message,point)
        except (OSError,tk.TclError):
            self.hide_hud()

    def problem(self, error):
        self.close_selector()
        self.hide_hud()
        self.busy = False
        self.root.deiconify()
        self.status.set("Could not complete the capture. " + str(error))

    def close(self):
        self.journal_link.close()
        self.log_sync.close()
        self.hotkeys.close()
        self.root.destroy()


if __name__ == "__main__":
    if os.name != "nt":
        raise SystemExit("The screen companion runs on Windows 10/11.")
    native.enable_dpi_awareness()
    window = tk.Tk()
    Companion(window)
    window.mainloop()
