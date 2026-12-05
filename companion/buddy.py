"""Tarkov Buddy desktop companion. Run with the included Windows launcher."""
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
from companion_core import (POOL_LABELS, allocation_sections, confidence, cursor_region, drag_region, export_time, flea_label,
                            group_quantity, load_pack, market_gate, matches, money, price_candidate_line, read_settings,
                            reserve_summary, sales, scan_feedback, scan_scale, stash_groups, valid_region, write_settings)

from stash_choices import stash_decisions

APP_DIR = Path(__file__).resolve().parent
USER_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "TarkovBuddy" / "Companion"


class Companion:
    def __init__(self, root):
        self.root = root
        self.config = read_settings(USER_DIR / "settings.json")
        self.events = Queue()
        self.hotkeys = native.Hotkeys(self.events)
        self.busy = False
        self.pack = {}
        self.pack_stamp = None
        self.items = {}
        self.engine = self.engine_stamp = None
        self.rows = []
        self.groups = {}
        self.decisions = {}
        self.last_price = self.unmatched_stash = None
        self.hud = self.selector = None
        self.profile = tk.StringVar(value="Choose a Buddy journal file to start.")
        self.status = tk.StringVar(value="Export or link your companion file from the Buddy journal.")
        self.reuse = tk.BooleanVar(value=self.config["reuse_region"])
        self.include_future = tk.BooleanVar(value=self.config["include_future"])
        self.shortcuts = tk.StringVar()
        root.title("Tarkov Buddy · Raid companion")
        root.geometry("950x615")
        root.minsize(630, 430)
        root.protocol("WM_DELETE_WINDOW", self.close)
        body = ttk.Frame(root, padding=14)
        body.pack(fill="both", expand=True)
        head = ttk.Frame(body)
        head.pack(fill="x")
        ttk.Label(head, text="Raid companion", font=("Segoe UI", 19, "bold")).pack(side="left")
        ttk.Button(head, text="Settings", command=self.settings).pack(side="right")
        ttk.Button(head, text="Open journal file…", command=self.choose_pack).pack(side="right", padx=5)
        ttk.Label(body, textvariable=self.profile, wraplength=800).pack(anchor="w", pady=(5, 12))
        actions = ttk.Frame(body)
        actions.pack(fill="x")
        ttk.Button(actions, text="Select stash area…", command=lambda: self.capture("select")).pack(side="left")
        ttk.Button(actions, text="Price lookup in 3s", command=self.delayed_price).pack(side="left", padx=5)
        ttk.Button(actions, text="Look up item…", command=lambda: self.edit_item(None)).pack(side="left")
        self.price_review = ttk.Button(actions, text="Review last price…", state="disabled", command=lambda: self.edit_item(None, price=True))
        self.price_review.pack(side="left", padx=5)
        ttk.Checkbutton(body, text="Reuse the last stash area with the stash hotkey", variable=self.reuse,
                        command=self.save_preferences).pack(anchor="w", pady=(8, 0))
        ttk.Label(body, textvariable=self.shortcuts).pack(anchor="w", pady=(2, 8))
        self.scope_toggle = ttk.Checkbutton(body, text="Include Hideout Next", variable=self.include_future, command=self.change_scope)
        self.scope_toggle.pack(anchor="w", pady=(1, 4))
        table = ttk.Frame(body)
        table.pack(fill="both", expand=True)
        columns = ["name", "count", "decision"]
        self.table = ttk.Treeview(table, columns=columns, show="headings", selectmode="browse", height=8)
        for col, label, width in zip(columns, ["Item", "Qty", "Keep / Sell"], [320, 90, 200]):
            self.table.heading(col, text=label)
            self.table.column(col, width=width, minwidth=55)
        scroll = ttk.Scrollbar(table, orient="vertical", command=self.table.yview)
        horizontal = ttk.Scrollbar(table, orient="horizontal", command=self.table.xview)
        self.table.configure(yscrollcommand=scroll.set, xscrollcommand=horizontal.set)
        self.table.grid(row=0, column=0, sticky="nsew")
        scroll.grid(row=0, column=1, sticky="ns")
        horizontal.grid(row=1, column=0, sticky="ew")
        table.rowconfigure(0, weight=1)
        table.columnconfigure(0, weight=1)
        self.table.bind("<<TreeviewSelect>>", lambda _: self.show_detail())
        self.table.bind("<ButtonRelease-1>", self.cell_clicked)
        self.table.bind("<Return>", lambda _: self.open_allocation())
        self.table.bind("<F2>", lambda _: self.review())
        self.table.bind("<Double-1>", lambda event: self.review() if self.table.identify_column(event.x) != "#3" else None)
        footer = ttk.Frame(body)
        footer.pack(fill="x", pady=6)
        ttk.Button(footer, text="Allocation details…", command=self.open_allocation).pack(side="left")
        ttk.Button(footer, text="Review stacks…", command=self.review).pack(side="left", padx=5)
        self.detail = tk.Text(body, height=5, wrap="word", borderwidth=0, background="#f3f2ed", padx=6, pady=4)
        self.detail.pack(fill="x")
        self.detail.configure(state="disabled")
        ttk.Label(body, textvariable=self.status, wraplength=770).pack(anchor="w", pady=(6, 0))
        self.update_shortcuts()
        try:
            self.hotkeys.configure(self.config["stash_hotkey"], self.config["price_hotkey"])
        except (ValueError, TypeError) as err:
            self.status.set(str(err))
        if self.config["pack_path"]:
            self.refresh_pack()
        root.after(60, self.poll)
        root.after(30_000, self.refresh_quotes)

    def update_shortcuts(self):
        self.shortcuts.set(f"Stash  {self.config['stash_hotkey']}       Cursor price  {self.config['price_hotkey']}")

    def change_scope(self):
        self.config["include_future"] = self.include_future.get()
        self.save_preferences()
        self.draw_rows(self.selected())

    def save_preferences(self):
        self.config["reuse_region"] = self.reuse.get()
        try:
            write_settings(USER_DIR / "settings.json", self.config)
        except OSError as err:
            self.status.set(f"Preferences could not be saved: {err}")

    def refresh_pack(self):
        try:
            filename = self.config["pack_path"]
            if not filename:
                raise ValueError("Choose the companion JSON file exported from your Buddy journal.")
            canonical = os.path.normcase(str(Path(filename).resolve()))
            stat = Path(canonical).stat()
            stamp = (canonical,stat.st_size,stat.st_mtime_ns)
            previous_file = self.pack_stamp[0] if self.pack_stamp else None
            if self.items and self.pack_stamp == stamp:
                return True
            pack, items = load_pack(filename)
            self.pack_stamp = stamp
        except (OSError, ValueError, TypeError) as err:
            self.items = {}
            self.profile.set("Journal file unavailable.")
            self.clear_rows()
            self.status.set(str(err))
            return False
        old_profile = self.pack.get("profile")
        self.pack, self.items = pack, items
        modern = any("reservationPlan" in (item.get("advice") or {}) for item in items.values())
        self.scope_toggle.configure(text="Include Hideout Next" if modern else "Include future plans (older journal)")
        profile = pack["profile"]
        if old_profile != profile or previous_file != canonical:
            self.clear_rows()
        else:
            self.rows = [row for row in self.rows if row["itemId"] in items]
            self.draw_rows()
        self.update_profile_label()
        return True

    def update_profile_label(self):
        profile = self.pack["profile"]
        season = profile.get("seasonName") or profile.get("mode") or "Unknown mode"
        gate = market_gate(self.pack)
        if gate:
            season += " · " + gate
        self.profile.set(f"{profile.get('name') or 'Operator'} · {season} · {len(self.items):,} items"
                         f" · Prices and access at export: {export_time(self.pack)}")

    def refresh_quotes(self):
        if self.items and not self.busy and not self.root.grab_current():
            self.update_profile_label()
            if self.rows:
                self.draw_rows(self.selected())
        self.root.after(30_000, self.refresh_quotes)

    def choose_pack(self):
        if self.busy:
            return
        path = filedialog.askopenfilename(title="Open the exported Buddy companion pack",
                                          filetypes=[("Buddy companion pack", "*.json"), ("All files", "*.*")])
        if path:
            self.config["pack_path"] = path
            self.save_preferences()
            if self.refresh_pack():
                self.status.set("Journal linked. Select a stash area or place your cursor over an item and press the price hotkey.")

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
            # If Buddy already is minimized there is no transition to wait for.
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
        cache = USER_DIR / "item-templates"
        stamp = (tuple((row["id"],row.get("width"),row.get("height"),row.get("stackMaxSize"))
                       for row in items.values()), cache.stat().st_mtime_ns if cache.is_dir() else 0)
        if screen_point is not None:
            self.toast("Cursor price", "Reading the visible item…", screen_point)
        else:
            self.root.deiconify()
            self.status.set("Matching visible stash icons…")
        def worker():
            try:
                from recognition import RecognitionEngine
                if stamp != self.engine_stamp:
                    self.engine = RecognitionEngine(list(items.values()), cache)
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
                self.events.put(("error", str(err)))
        threading.Thread(target=worker, daemon=True).start()

    def poll(self):
        try:
            while True:
                event, value = self.events.get_nowait()
                if event == "shortcut":
                    self.capture(*value)
                elif event == "result":
                    self.finish_result(*value)
                elif event == "error":
                    self.problem(value)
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
        profile = self.pack["profile"]
        mode = profile.get("seasonName") or profile.get("mode", "")
        if market_gate(self.pack):
            mode += " · " + market_gate(self.pack)
        details, help_text = scan_feedback(diagnostic, self.config["cell_size"], template_count, len(self.items))
        if point is not None:
            self.hide_hud()
            self.last_price = {"rows": rows, "preview": preview, "details": details}
            self.price_review.configure(state="normal")
            scale = scan_scale(diagnostic, self.config["cell_size"])
            if rows:
                lines = [price_candidate_line(self.items[row["itemId"]], row, self.pack) for row in rows[:3]]
                first = self.items[rows[0]["itemId"]]
                if len(rows) == 1:
                    lines.append((market_gate(self.pack) or reserve_summary(first)) + f" · Access at export {export_time(self.pack)}")
                self.toast(f"Price candidates · {mode} · {scale}", "\n\n".join(lines), point)
                self.status.set(f"Last price lookup: {first['name']} · {confidence(rows[0])}. {details} Use Review last price to check the item.")
            else:
                self.toast(f"No confident price match · {scale}", help_text + " Open Review last price in Buddy to look it up.", point)
                self.status.set(f"No price match. {help_text} {details}")
        else:
            self.rows = rows
            self.unmatched_stash = None if rows else preview
            self.draw_rows()
            self.root.deiconify()
            if rows:
                self.status.set(f"{len(self.groups)} distinct items across {len(rows)} detected slots. {details} Other slots may be unrecognized.")
            else:
                self.status.set(f"No item identified. {help_text} {details} Look up item shows the captured selection.")

    def clear_rows(self):
        self.rows.clear()
        self.last_price = self.unmatched_stash = None
        self.price_review.configure(state="disabled")
        if hasattr(self, "table"):
            self.draw_rows()

    def draw_rows(self, selected=None):
        self.table.delete(*self.table.get_children())
        self.groups = stash_groups(self.rows)
        self.decisions = stash_decisions(self.items, self.groups, self.include_future.get(), archived=bool(market_gate(self.pack)))
        for item_id, group in self.groups.items():
            decision = self.decisions[item_id]
            self.table.insert("", "end", iid=item_id, values=(self.items[item_id]["name"], group_quantity(group), decision["label"]))
        if self.groups:
            key = selected if selected in self.groups else next(iter(self.groups))
            self.table.selection_set(key)
            self.table.see(key)
        self.show_detail()

    def selected(self):
        selection = self.table.selection()
        return selection[0] if selection else None

    def cell_clicked(self, event):
        item_id = self.table.identify_row(event.y)
        if item_id and self.table.identify_column(event.x) == "#3":
            self.table.selection_set(item_id)
            self.open_allocation()

    def show_detail(self):
        item_id = self.selected()
        group = self.groups.get(item_id)
        lines = []
        if group:
            item = self.items[item_id]
            copies = [f"{n} {POOL_LABELS[pool]}" for pool,n in group["holdings"].items() if n]
            if group["unknownCounts"]:
                copies.append(f"{group['unknownCounts']} with unread quantity")
            count = len(group["indices"])
            lines.append(f"{count} captured stack{'s' if count != 1 else ''} · " + " · ".join(copies))
            gate = market_gate(self.pack)
            trader, _, flea = sales(item,self.pack)
            if gate:
                lines.append(gate + " · Sale offers unavailable")
            else:
                lines.append(f"Trader {trader}  |  Flea net {flea_label(flea)} · {flea.get('quality') or 'Unverified quote'}")
                if flea.get("reason"):
                    lines.append(flea["reason"])
            caution = ((item.get("advice") or {}).get("sale") or {}).get("caution")
            if caution:
                lines.append(caution)
        self.detail.configure(state="normal")
        self.detail.delete("1.0", "end")
        self.detail.insert("end", "\n".join(lines))
        self.detail.configure(state="disabled")

    def open_allocation(self):
        item_id = self.selected()
        if item_id not in self.groups or self.root.grab_current():
            return
        item, group = self.items[item_id], self.groups[item_id]
        future = self.include_future.get()
        decision = self.decisions[item_id]
        pop = tk.Toplevel(self.root)
        pop.title(item["name"] + " · Allocation")
        pop.transient(self.root)
        pop.grab_set()
        body = ttk.Frame(pop, padding=12)
        body.pack(fill="both", expand=True)
        ttk.Label(body, text=item["name"], font=("Segoe UI", 14, "bold")).pack(anchor="w")
        label = f"Qty {group_quantity(group)}"
        if decision["label"] != "—":
            label += " · " + decision["label"]
        ttk.Label(body,text=label).pack(anchor="w", pady=(2, 8))
        content = ttk.Frame(body)
        content.pack(fill="both", expand=True)
        text = tk.Text(content, height=17, width=65, wrap="word", borderwidth=0, padx=4)
        bar = ttk.Scrollbar(content, orient="vertical", command=text.yview)
        bar.pack(side="right", fill="y")
        text.configure(yscrollcommand=bar.set)
        text.pack(fill="both", expand=True)
        text.tag_configure("heading", font=("Segoe UI", 10, "bold"), spacing1=8, spacing3=2)
        for heading, lines in allocation_sections(item, group, decision, future, market_gate(self.pack)):
            text.insert("end",heading + "\n", "heading")
            for line in lines:
                text.insert("end",line + "\n")
        text.configure(state="disabled")
        close = ttk.Button(body, text="Close", command=pop.destroy)
        close.pack(anchor="e", pady=(8,0))
        close.focus_set()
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

    def edit_item(self, index, price=False):
        if self.busy:
            return
        if not self.items and not self.refresh_pack():
            return
        if price and not self.last_price:
            return
        if price:
            row = next(iter(self.last_price["rows"]), {})
        else:
            row = self.rows[index] if index is not None else {}
        entry = self.items.get(row.get("itemId"), {})
        pop = tk.Toplevel(self.root)
        pop.title("Review last price" if price else "Review item" if row else "Look up item")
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
        text = tk.StringVar(value=entry.get("name", ""))
        field = ttk.Entry(box, textvariable=text, width=58)
        field.pack(fill="x")
        results = tk.Listbox(box, height=8, exportselection=False)
        results.pack(fill="both", expand=True, pady=4)
        found = []
        def search(*_):
            found[:] = matches(self.items, text.get())
            results.delete(0, "end")
            for item in found:
                results.insert("end", item["name"])
            if found:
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
                quote.set(price_candidate_line(item, observed, self.pack) + "\n" + reserve_summary(item))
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
            if index is None:
                updated["method"] = "manual"
                self.rows.append(updated)
            else:
                self.rows[index] = updated
            pop.destroy()
            self.draw_rows(item["id"])
        actions = ttk.Frame(box)
        actions.pack(fill="x", pady=(5, 0))
        if index is not None:
            def remove_stack():
                self.rows.pop(index)
                pop.destroy()
                self.draw_rows(row["itemId"])
            ttk.Button(actions, text="Remove this stack", command=remove_stack).pack(side="left")
        ttk.Button(actions, text="Confirm item", command=save).pack(side="right")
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
            self.config["select_price"] = select_price.get()
            self.config["cell_size"] = size
            self.save_preferences()
            pop.destroy()
        ttk.Button(box, text="Save settings", command=save).pack(anchor="e")

    def prepare(self, parent):
        if self.busy or not self.refresh_pack():
            return
        if not messagebox.askyesno("Download item templates", "Download item artwork for this catalogue to the local Buddy cache? Larger collections take time and disk space.", parent=parent):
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
        for value, color, size in [(title,"#f1bc72",12),(text,"#f0efdd",10)]:
            tk.Label(pane, text=value, background="#22261e", foreground=color, font=("Segoe UI",size), justify="left",
                     wraplength=365, anchor="w").pack(anchor="w", pady=1)
        pop.update_idletasks()
        w,h = pop.winfo_reqwidth(),pop.winfo_reqheight()
        left,top,right,bottom = native.monitor_workarea(point)
        x,y = max(left,min(point[0]+22,right-w)),max(top,min(point[1]+28,bottom-h))
        native.place_window(pop,(x,y,x+w,y+h),passive=True)
        self.root.after(8500, lambda: self.hide_hud() if self.hud is pop else None)

    def hide_hud(self):
        if self.hud:
            self.hud.destroy()
            self.hud = None

    def problem(self, error):
        self.close_selector()
        self.hide_hud()
        self.busy = False
        self.root.deiconify()
        self.status.set("Could not complete the capture. " + str(error))

    def close(self):
        self.hotkeys.close()
        self.root.destroy()


if __name__ == "__main__":
    if os.name != "nt":
        raise SystemExit("The screen companion runs on Windows 10/11.")
    native.enable_dpi_awareness()
    window = tk.Tk()
    Companion(window)
    window.mainloop()
