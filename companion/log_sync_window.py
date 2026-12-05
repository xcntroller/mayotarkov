"""Desktop log connection and explicit staging of quest receipts for the web journal."""
from datetime import datetime
import os
from pathlib import Path
from queue import Empty, Queue
import threading
import time
import tkinter as tk
from tkinter import filedialog, ttk

from eft_log_watch import LogWatcher
from quest_inbox import HEX_ID, MODES, cutoff, make_binding, merge_approved, migrate_pending, pending_path, read_inbox, receipt_key, reconcile_buffer

LABELS = {"active":"Accepted","completed":"Completed","failed":"Failed"}
MODES_LABEL = {"regular":"PvP","seasonal":"Seasonal","pve":"PvE"}
POLL_SECONDS = 5


def _identity(pack, filename):
    profile = (pack or {}).get("profile") or {}
    return (os.path.normcase(str(Path(filename).resolve())),profile.get("name"),profile.get("mode"),profile.get("seasonId"))


def _declared_profile(pack):
    value = (pack.get("questLog") or {}).get("profile")
    return value.lower() if isinstance(value,str) and HEX_ID.fullmatch(value) else None


def _active(pack, now):
    if not pack or pack.get("readOnly") or pack["profile"].get("mode") not in MODES:
        return False
    if pack["profile"].get("mode") == "seasonal":
        try:
            end = datetime.fromisoformat(pack["seasonEndsAt"].replace("Z","+00:00")).timestamp()*1000
            return bool(pack["profile"].get("seasonId")) and now < end
        except (TypeError,KeyError,AttributeError,ValueError,OverflowError):
            return False
    return True


class LogSync:
    def __init__(self, app, directory):
        self.app, self.root = app, app.root
        self.directory = directory
        self.window = self.button = self.timer = None
        self.folder = self.inbox = self.watcher = self.binding = self.identity = None
        self.linked_profile = None
        self.names = None
        self.statuses = {}
        self.minimum = 0
        self.watch = False
        self.pending = []
        self.profiles = []
        self.result = None
        self.last_check = 0
        self.issue = ""
        self.day = datetime.now().date().isoformat()
        self.generation = 0
        self.job = self.approval = None
        self.results = Queue()

    def previous_connection(self):
        cfg = self.app.config.get("logConnection")
        previous = cfg.get("journal") if isinstance(cfg,dict) else None
        if isinstance(previous,list) and len(previous) == 4 and previous[2:] == list(self.identity[2:]):
            return cfg
        return {}

    def attach(self, pack, filename):
        identity = _identity(pack, filename)
        declared = _declared_profile(pack)
        meta = pack.get("questLog") or {}
        names = meta.get("quests") if isinstance(meta.get("quests"),dict) else None
        self.minimum = meta.get("since")
        statuses = meta.get("statuses") if isinstance(meta.get("statuses"),dict) else {}
        if self.window and (names != self.names or statuses != self.statuses):
            self.displayed = {}
        self.names, self.statuses = names, statuses
        if identity != self.identity or (declared and declared != self.linked_profile and
                self.binding and self.binding["profile"] != declared):
            self.reset()
            self.identity = identity
            cfg = self.previous_connection()
            previous = cfg.get("journal")
            if cfg and (declared == cfg.get("profile") if declared else previous == list(identity)):
                try:
                    self.binding = make_binding(identity[2],identity[3],cfg["profile"])
                    self.folder, self.inbox = Path(cfg["folder"]), Path(cfg["inbox"])
                    self.day = cfg["day"]
                    self._check_paths()
                    migrate_pending(self.directory,self.folder,self.binding,previous)
                    self.watcher = LogWatcher(self.folder)
                    self.watch = cfg.get("watching") is True
                except (KeyError,TypeError,ValueError,OSError) as exc:
                    self.reset()
                    self.issue = f"Reconnect your game logs. {exc}"
        self.linked_profile = declared
        if not _active(pack,self._now()):
            self.watch = False
            self.invalidate()
            self.issue = "Log sync is unavailable for this archived or unverified character."
        self.paint()
        self.schedule(100)

    def invalidate(self):
        self.generation += 1
        self.result = self.job = self.approval = None
        self.profiles, self.pending = [], []
        self.last_check = 0

    def reset(self):
        self.invalidate()
        self.folder = self.inbox = self.watcher = self.binding = None
        self.day = datetime.now().date().isoformat()
        self.watch = False
        self.issue = ""
        if self.window:
            self.window.destroy()
            self.window = None

    @staticmethod
    def _now():
        return int(time.time()*1000)

    def _check_paths(self):
        target = self.inbox.resolve()
        if target == Path(self.identity[0]).resolve() or target.suffix.lower() != ".json":
            raise ValueError("Choose a separate .json changes file, outside your character export.")
        if target.is_relative_to(self.folder.resolve()):
            raise ValueError("Save the changes file outside the EFT Logs folder.")

    def _save(self):
        if self.binding:
            self.app.config["logConnection"] = {
                "journal":list(self.identity), "profile":self.binding["profile"], "folder":str(self.folder),
                "inbox":str(self.inbox), "day":self.day, "watching":self.watch,
            }
        else:
            self.app.config.pop("logConnection",None)
        self.app.save_preferences()

    def source_profiles(self, observed):
        choices = [p for p in observed if p["mode"] == self.identity[2] and
                   (not self.linked_profile or p["profile"] == self.linked_profile)]
        cfg = self.previous_connection()
        profile = cfg.get("profile")
        if (isinstance(profile,str) and HEX_ID.fullmatch(profile) and (not self.linked_profile or profile == self.linked_profile)
                and isinstance(cfg.get("folder"),str) and Path(cfg["folder"]).resolve() == self.folder.resolve()
                and all(p["profile"] != profile for p in choices)):
            choices.append({"profile":profile,"mode":self.identity[2],"remembered":True})
        return choices

    def schedule(self, ms=250):
        discovering = self.window and self.watcher and self.last_check == 0
        if self.timer is None and (self.watch or discovering or self.job is not None):
            self.timer = self.root.after(ms,self.tick)

    def tick(self):
        self.timer = None
        # Native lookup/correction dialogs own their item catalogue until they close.
        # Keep worker results queued while a capture or modal operation uses it.
        if self.app.busy or self.root.grab_current():
            self.schedule(300)
            return
        while True:
            try:
                gen,result,error,approval = self.results.get_nowait()
            except Empty:
                break
            if gen != self.generation:
                continue
            self.job = None
            self.last_check = time.monotonic()
            if error:
                self.result = None
                self.pending = []
                self.approval = None
                self.issue = f"Could not read the logs. {error}"
            else:
                self.result = result
                self.profiles = self.source_profiles(result["profiles"])
                if approval is not None and self.approval is approval:
                    self.finish_approval(approval)
                else:
                    self.evaluate()
            self.paint()
        due = self.watch and (self.approval is not None or time.monotonic()-self.last_check >= POLL_SECONDS)
        discovering = self.window and self.last_check == 0
        if self.watcher and (due or discovering) and self.job is None:
            if not self.app.refresh_pack():
                self.pending = []
                self.approval = None
                self.issue = "Waiting for the linked character export to become readable."
                self.last_check = time.monotonic()
                self.paint()
            elif self.watcher and _active(self.app.pack,self._now()):
                token, watcher, selected = self.generation, self.watcher, self.approval
                self.job = token
                def run():
                    try:
                        self.results.put((token,watcher.scan(),None,selected))
                    except (OSError,ValueError) as err:
                        self.results.put((token,None,str(err),selected))
                threading.Thread(target=run,daemon=True,name="Mayotarkov quest logs").start()
            elif self.watch:
                self.stop("This character is archived. Watching has stopped.")
        self.schedule(300 if self.job is not None else 1000)

    def evaluate(self):
        self.issue = ""
        old = {receipt_key(r) for r in self.pending}
        self.pending = []
        if not self.watch or self.result is None:
            return False
        try:
            # Missing/deleted/replaced inbox is never silently recreated while watching.
            if not self.inbox.is_file():
                raise ValueError("Changes file missing. Stop watching and reconnect it.")
            saved = read_inbox(self.inbox,self.binding)
            now = self._now()
            path = pending_path(self.directory,self.folder,self.binding)
            self.pending = reconcile_buffer(path,self.binding,self.result,cutoff(self.day,self.minimum,now),now,saved,self.names)
        except (ValueError,OSError) as exc:
            self.issue = str(exc)
            return False
        if self.pending and not self.window and any(receipt_key(r) not in old for r in self.pending):
            self.app.status.set(f"{len(self.pending)} quest notifications waiting. Open Game logs to review.")
            if os.name == "nt":
                from ctypes import windll
                windll.user32.FlashWindow(self.root.winfo_id(), True)
        return True

    def pick_folder(self):
        folder = filedialog.askdirectory(parent=self.window,title="Choose the Escape from Tarkov Logs folder",mustexist=True)
        if folder:
            self.invalidate()
            self.folder = Path(folder)
            self.watcher = LogWatcher(self.folder)
            self.binding = None
            self.issue = ""
            self.paint()
            self.schedule(50)

    def refresh_profiles(self):
        self.last_check = 0
        self.schedule(50)

    def pick_inbox(self):
        if not self.identity:
            return
        filename = filedialog.asksaveasfilename(parent=self.window,title="Connect a Mayotarkov quest inbox",
            initialdir=str(Path(self.identity[0]).parent),initialfile="mayotarkov-"+self.identity[2]+("-"+self.identity[3] if self.identity[3] else "")+"-quest-inbox.json",
            defaultextension=".json",filetypes=[("Quest inbox","*.json")],confirmoverwrite=False)
        if filename:
            self.inbox = Path(filename)
            self.issue = ""
            self.paint()

    def connect(self):
        if self.watch or not _active(self.app.pack,self._now()):
            return
        try:
            if not self.folder or not self.inbox:
                raise ValueError("Choose your EFT Logs folder and a separate changes file.")
            self._check_paths()
            profile = self.chosen_profile()
            if not profile:
                raise ValueError("Select the EFT character identified in these logs.")
            binding = make_binding(self.identity[2],self.identity[3],profile)
            self.day = self.date_var.get().strip()
            cutoff(self.day,self.minimum,self._now())
            previous = self.previous_connection()
            if previous.get("profile") == profile:
                migrate_pending(self.directory,self.folder,binding,previous["journal"])
            merge_approved(self.inbox,binding,[],create=True)
        except (ValueError,OSError) as exc:
            self.issue = str(exc)
            self.paint()
            return
        self.binding = binding
        self.watch = True
        self._save()
        self.evaluate()
        self.paint()
        self.schedule()

    def stop(self, message="Watching paused. Previously sent changes remain in the inbox."):
        self.watch = False
        self.approval = None
        self.pending = []
        self.issue = message
        self._save()
        self.paint()

    def chosen_profile(self):
        if self.linked_profile:
            return self.linked_profile if any(p["profile"] == self.linked_profile for p in self.profiles) else None
        selected = self.profile_var.get()
        return next((p["profile"] for p in self.profiles if self.profile_label(p) == selected),None)

    @staticmethod
    def profile_label(p):
        when = "previous connection" if p.get("remembered") else datetime.fromtimestamp(p["time"]/1000).strftime("%Y-%m-%d %H:%M")
        return p["profile"] + "   ·   " + when

    def send(self):
        if (not self.watch or not _active(self.app.pack,self._now()) or not self.window or self.approval
                or self.app.busy or self.root.grab_current()):
            return
        rows = [self.displayed[k] for k in self.table.selection() if k in self.displayed]
        if rows:
            self.approval = (self.identity,dict(self.binding),rows)
            self.issue = "Checking the selected notifications…"
            self.paint()
            self.schedule(50)

    def finish_approval(self, approval):
        identity, binding, rows = approval
        self.approval = None
        try:
            if (not self.app.refresh_pack() or self.identity != identity or self.binding != binding or not self.watch
                    or not _active(self.app.pack,self._now())):
                raise ValueError("The linked character changed. Reconnect its game logs.")
            if not self.evaluate():
                return
            latest = {receipt_key(r):r for r in self.pending}
            reviewed = [r for r in rows if latest.get(receipt_key(r)) == r]
            if not reviewed:
                self.issue = "The selected notifications changed. Review the current list."
                return
            added = merge_approved(self.inbox,binding,reviewed)
            if self.evaluate():
                self.issue = f"Sent {added} notification{'s' if added != 1 else ''}. Open this inbox in the journal’s Game log sync."
        except (ValueError,OSError) as exc:
            self.pending = []
            self.issue = str(exc)

    def open(self):
        if not self.app.pack or self.root.grab_current():
            return
        if self.window:
            self.window.deiconify()
            self.window.lift()
            return
        pop = self.window = tk.Toplevel(self.root)
        pop.title("Game log sync · Mayotarkov")
        pop.transient(self.root)
        pop.geometry("790x600")
        pop.minsize(630,480)
        pop.protocol("WM_DELETE_WINDOW",self.hide)
        pop.bind("<Escape>",lambda _:self.hide())
        box = ttk.Frame(pop,padding=16)
        box.pack(fill="both",expand=True)
        ttk.Label(box,text="Game log sync",style="Section.TLabel").pack(anchor="w")
        ttk.Label(box,text=f"{self.identity[1] or 'Character'} · {MODES_LABEL.get(self.identity[2],self.identity[2])}",style="Muted.TLabel").pack(anchor="w",pady=(0,8))
        form = ttk.Frame(box)
        form.pack(fill="x")
        form.columnconfigure(1,weight=1)
        self.folder_var, self.inbox_var, self.profile_var, self.info, self.count = [tk.StringVar(pop) for _ in range(5)]
        self.date_var = tk.StringVar(pop,value=self.day)
        self.folder_button = ttk.Button(form,text="Choose EFT Logs…",command=self.pick_folder)
        self.inbox_button = ttk.Button(form,text="Choose changes file…",command=self.pick_inbox)
        for i,(button,var) in enumerate(((self.folder_button,self.folder_var),(self.inbox_button,self.inbox_var))):
            button.grid(row=i,column=0,sticky="ew",pady=2)
            ttk.Label(form,textvariable=var,wraplength=450).grid(row=i,column=1,sticky="w",padx=8)
        ttk.Label(form,text="EFT character").grid(row=2,column=0,sticky="w",pady=4)
        self.profile_box = ttk.Combobox(form,textvariable=self.profile_var,state="readonly",width=44)
        self.profile_box.grid(row=2,column=1,sticky="ew",padx=8)
        ttk.Label(form,text="Include from (local date)").grid(row=3,column=0,sticky="w",pady=4)
        self.date_entry = ttk.Entry(form,textvariable=self.date_var,width=14)
        self.date_entry.grid(row=3,column=1,sticky="w",padx=8)
        line = ttk.Frame(box)
        line.pack(fill="x",pady=(8,10))
        self.watch_button = ttk.Button(line,command=lambda:self.stop() if self.watch else self.connect())
        self.watch_button.pack(side="left")
        self.refresh_button = ttk.Button(line,text="Refresh characters",command=self.refresh_profiles)
        self.refresh_button.pack(side="left",padx=(6,0))
        ttk.Label(line,text="Closing this window leaves an active watch running.",style="Muted.TLabel").pack(side="left",padx=8)
        ttk.Separator(box).pack(fill="x",pady=(0,8))
        ttk.Label(box,textvariable=self.count,style="Section.TLabel").pack(anchor="w")
        ttk.Label(box,text="Select notifications to send. In the web journal, open Game log sync and connect the same changes file.",wraplength=640,style="Muted.TLabel").pack(anchor="w",pady=(2,6))
        area = ttk.Frame(box)
        area.pack(fill="both",expand=True)
        self.table = ttk.Treeview(area,columns=("name","state","time"),show="headings",selectmode="extended",height=6)
        for key,label,width in (("name","Quest",295),("state","Journal → log",165),("time","Local time",145)):
            self.table.heading(key,text=label,anchor="w")
            self.table.column(key,width=width,minwidth=70,stretch=key=="name")
        self.table.pack(side="left",fill="both",expand=True)
        scroll = ttk.Scrollbar(area,orient="vertical",command=self.table.yview)
        scroll.pack(side="right",fill="y")
        self.table.configure(yscrollcommand=scroll.set)
        self.table.bind("<<TreeviewSelect>>",lambda _:self.selection_status())
        self.table.bind("<Control-a>",lambda _:self.select_all())
        self.displayed = {}
        self.info_label = ttk.Label(box,textvariable=self.info,wraplength=710,style="Muted.TLabel")
        self.info_label.pack(anchor="w",pady=6)
        self.info_label.bind("<Configure>",lambda e:self.info_label.configure(wraplength=max(320,box.winfo_width()-24)))
        actions = ttk.Frame(box)
        actions.pack(fill="x")
        ttk.Button(actions,text="Select all",command=self.select_all).pack(side="left")
        self.send_button = ttk.Button(actions,style="Primary.TButton",command=self.send)
        self.send_button.pack(side="right")
        self.paint()
        self.schedule(50)

    def select_all(self):
        self.table.selection_set(self.table.get_children())
        self.selection_status()
        return "break"

    def selection_status(self):
        if self.window:
            qty = len(self.table.selection())
            self.send_button.configure(text=f"Send {qty} to journal" if qty else "Send to journal",
                                       state="normal" if qty and self.watch and self.approval is None else "disabled")

    def paint(self):
        count = len(self.pending)
        if self.button is not None:
            self.button.configure(text="Game logs" + (f" ({count})" if count else ""), state="normal" if self.identity else "disabled")
        if not self.window:
            return
        self.folder_var.set(str(self.folder) if self.folder else "Select EFT’s Logs folder or a session inside it.")
        self.inbox_var.set(str(self.inbox) if self.inbox else "Choose where to save approved notifications.")
        for control in (self.folder_button,self.inbox_button,self.date_entry):
            control.configure(state="disabled" if self.watch else "normal")
        labels = [self.profile_label(p) for p in self.profiles]
        previous = self.profile_var.get().split("   ·   ")[0]
        self.profile_box.configure(values=labels,state="disabled" if self.watch or self.linked_profile else "readonly")
        expected = self.binding["profile"] if self.watch else self.linked_profile or previous
        match = next((self.profile_label(p) for p in self.profiles if p["profile"] == expected),None)
        self.profile_var.set(match or (expected if (self.watch or self.linked_profile) else (labels[0] if len(labels)==1 and not self.profiles[0].get("remembered") else "")))
        self.watch_button.configure(text="Pause watching" if self.watch else "Start watching",state="normal" if _active(self.app.pack,self._now()) else "disabled")
        self.refresh_button.configure(state="normal" if self.folder and not self.watch else "disabled")
        self.count.set(f"Awaiting approval · {count}" if self.watch else "Notifications")
        if self.issue:
            self.info.set(self.issue)
        elif self.result:
            summary = f"{self.result['files']} log files · {self.result['unassigned']} unassigned · {self.result['skipped']} unreadable"
            if not self.profiles:
                summary += " · Waiting for a character selection in this mode."
            elif self.watch and not count:
                summary += " · No new notifications to review."
            self.info.set(summary)
        else:
            self.info.set("Reading selected logs…" if self.folder else "")
        rows = {str(receipt_key(row)):row for row in self.pending}
        if rows != self.displayed:
            selected = set(self.table.selection())
            self.table.delete(*self.table.get_children())
            for key,row in rows.items():
                name = (self.names or {}).get(row["questId"]) or row["questId"]
                prior = self.statuses.get(row["questId"])
                status = (LABELS[prior] + " → " if prior in LABELS and prior != row["status"] else "") + LABELS[row["status"]]
                self.table.insert("","end",iid=key,values=(name,status,datetime.fromtimestamp(row["time"]/1000).strftime("%Y-%m-%d %H:%M:%S")))
            self.table.selection_set(tuple(selected.intersection(rows)))
            self.displayed = rows
        self.selection_status()

    def hide(self):
        self.approval = None
        if self.window:
            self.window.destroy()
            self.window = None

    def close(self):
        self.hide()
        if self.timer is not None:
            self.root.after_cancel(self.timer)
            self.timer = None
        self.invalidate()
