"""Desktop log connection and explicit staging of quest receipts for the web journal."""
from datetime import datetime
import hashlib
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
        self.target = None
        self.pending = []
        self.profiles = []
        self.result = None
        self.last_check = 0
        self.issue = ""
        self.delivery_note = ""
        self.day = datetime.now().date().isoformat()
        self.generation = 0
        self.job = self.approval = None
        self.delivery_cancel = None
        self.epoch_cancel = threading.Event()
        self.results = Queue()

    def current_target(self):
        link = getattr(self.app,"journal_link",None)
        return link.log_target() if link else None

    def previous_connection(self):
        if self.target:
            records = self.app.config.get("pairedLogConnections",{})
            cfg = records.get(self.target[1]) if isinstance(records,dict) else None
        else:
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
        target = self.current_target()
        if target and not declared:
            info = self.app.journal_link.active_info or {}
            eft = info.get("eftProfile")
            if info.get("streamId") == target[1] and isinstance(eft,str) and HEX_ID.fullmatch(eft):
                declared = eft.lower()
        old_target = self.target
        switched_source = (target or ())[:2] != (old_target or ())[:2]
        if switched_source or identity != self.identity or (declared and declared != self.linked_profile and
                self.binding and self.binding["profile"] != declared):
            self.reset()
            self.identity, self.target = identity, target
            cfg = self.previous_connection()
            previous = cfg.get("journal")
            known_character = declared == cfg.get("profile") if declared else bool(self.target) or previous == list(identity)
            if cfg and known_character:
                try:
                    self.binding = make_binding(identity[2],identity[3],cfg["profile"])
                    self.folder = Path(cfg["folder"])
                    self.day = cfg["day"]
                    if not self.target:
                        self.inbox = Path(cfg["inbox"])
                        self._check_paths()
                        migrate_pending(self.directory,self.folder,self.binding,previous)
                    self.watcher = LogWatcher(self.folder)
                    self.watch = cfg.get("watching") is True
                except (KeyError,TypeError,ValueError,OSError) as exc:
                    self.reset()
                    self.issue = f"Reconnect your game logs. {exc}"
        elif target and target != old_target:
            # Discard previews and approvals based on an older browser revision. The
            # private review queue survives and is checked against the new catalogue.
            self.target = target
            self.delivery_note = ""
            self.invalidate()
            if self.window:
                self.issue = "The journal updated. Checking its quest notifications."
        self.linked_profile = declared
        if not _active(pack,self._now()):
            self.watch = False
            self.invalidate()
            self.issue = "Log sync is unavailable for this archived or unverified character."
        self.paint()
        self.schedule(100)

    def forget_stream(self, stream_id):
        """Remove this connection's watch consent; unsent receipts remain private."""
        records = self.app.config.get("pairedLogConnections",{})
        if isinstance(records,dict) and records.pop(stream_id,None) is not None:
            self.app.save_preferences()

    def detach(self, *, forget=False):
        if forget and self.target:
            self.forget_stream(self.target[1])
        self.reset()
        self.identity = self.target = self.linked_profile = None
        self.paint()

    def cancel_approval(self):
        if self.delivery_cancel:
            self.delivery_cancel.set()
            self.delivery_cancel = None
        self.approval = None

    def invalidate(self):
        self.epoch_cancel.set()
        self.epoch_cancel = threading.Event()
        self.generation += 1
        # A previous worker may still be reading the same logs or private queue.
        # Let it finish before another revision starts a reader on that directory.
        self.result = None
        self.cancel_approval()
        self.profiles, self.pending = [], []
        self.last_check = 0

    def reset(self):
        self.invalidate()
        self.folder = self.inbox = self.watcher = self.binding = None
        self.day = datetime.now().date().isoformat()
        self.watch = False
        self.issue = self.delivery_note = ""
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
        if self.target:
            key = self.target[1]
            records = self.app.config.get("pairedLogConnections")
            if not isinstance(records,dict):
                records = self.app.config["pairedLogConnections"] = {}
        else:
            key, records = "logConnection", self.app.config
        if self.binding:
            cfg = {"journal":list(self.identity), "profile":self.binding["profile"], "folder":str(self.folder),
                   "day":self.day, "watching":self.watch}
            if not self.target:
                cfg["inbox"] = str(self.inbox)
            records[key] = cfg
        else:
            records.pop(key,None)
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
                gen,kind,result,error,approval = self.results.get_nowait()
            except Empty:
                break
            if gen != self.generation:
                if self.job == gen:
                    self.job = None
                continue
            self.job = None
            self.last_check = time.monotonic()
            if kind == "delivery":
                current = self.approval is approval
                if current:
                    self.cancel_approval()
                self.last_check = 0
                if not current:
                    continue
                if error:
                    self.delivery_note = "Could not queue these notifications. " + error
                else:
                    added, keys = result
                    self.pending = [row for row in self.pending if receipt_key(row) not in keys]
                    self.delivery_note = (f"Queued {added} notification{'s' if added != 1 else ''} for the linked journal."
                                          if added else "These notifications were already queued.")
                self.issue = ""
                self.paint()
                continue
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
                self.start_scan()
            elif self.watch:
                self.stop("This character is archived. Watching has stopped.")
        self.schedule(300 if self.job is not None else 1000)

    def start_scan(self):
        token, watcher, selected = self.generation, self.watcher, self.approval
        target = self.target
        binding = dict(self.binding) if self.watch and self.binding else None
        folder, day, minimum, names = self.folder, self.day, self.minimum, self.names
        now = self._now()
        directory, results, cancel = self.directory, self.results, self.epoch_cancel
        self.job = token

        def run():
            try:
                result = watcher.scan()
                if target and binding:
                    service, stream, _ = target
                    approved = service.approved_events(stream,binding)
                    if cancel.is_set():
                        results.put((token,"scan",None,None,selected))
                        return
                    scope = hashlib.sha256(stream.encode()).hexdigest()
                    path = pending_path(directory/"paired-review"/scope,folder,binding)
                    result["pairedPending"] = reconcile_buffer(path,binding,result,cutoff(day,minimum,now),now,approved,names)
                results.put((token,"scan",result,None,selected))
            except (OSError,ValueError) as err:
                results.put((token,"scan",None,str(err),selected))
        threading.Thread(target=run,daemon=True,name="Mayotarkov quest logs").start()

    def evaluate(self):
        self.issue = ""
        old = {receipt_key(r) for r in self.pending}
        self.pending = []
        if not self.watch or self.result is None:
            return False
        if self.target:
            if self.current_target() != self.target:
                self.issue = "The linked character changed. Waiting for the journal update."
                return False
            if "pairedPending" not in self.result:
                return False
            self.pending = self.result["pairedPending"]
        else:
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
        if not self.identity or self.target:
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
            if not self.folder:
                raise ValueError("Choose your EFT Logs folder.")
            if self.target:
                if self.current_target() != self.target:
                    raise ValueError("Wait for the linked character to finish updating.")
            elif not self.inbox:
                raise ValueError("Choose a separate changes file.")
            else:
                self._check_paths()
            profile = self.chosen_profile()
            if not profile:
                raise ValueError("Select the EFT character identified in these logs.")
            binding = make_binding(self.identity[2],self.identity[3],profile)
            self.day = self.date_var.get().strip()
            cutoff(self.day,self.minimum,self._now())
            if not self.target:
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
        if self.target:
            self.last_check = 0
        self._save()
        self.evaluate()
        self.paint()
        self.schedule()

    def stop(self, message="Watching paused."):
        self.watch = False
        self.cancel_approval()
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
            self.delivery_note = ""
            self.approval = (self.identity,dict(self.binding),rows)
            self.issue = "Checking the selected notifications…"
            self.paint()
            self.schedule(50)

    def finish_approval(self, approval):
        identity, binding, rows = approval
        try:
            if (not self.app.refresh_pack() or self.identity != identity or self.binding != binding or not self.watch
                    or self.approval is not approval or not _active(self.app.pack,self._now())):
                raise ValueError("The linked character changed. Reconnect its game logs.")
            if not self.evaluate():
                self.cancel_approval()
                return
            latest = {receipt_key(r):r for r in self.pending}
            reviewed = [r for r in rows if latest.get(receipt_key(r)) == r]
            if not reviewed:
                self.issue = "The selected notifications changed. Review the current list."
            elif self.target:
                self.deliver_paired(approval,binding,reviewed)
                return
            else:
                added = merge_approved(self.inbox,binding,reviewed)
                if self.evaluate():
                    self.issue = f"Sent {added} notification{'s' if added != 1 else ''}. Open this inbox in the journal’s Game log sync."
        except (ValueError,OSError) as exc:
            self.pending = []
            self.issue = str(exc)
        self.cancel_approval()

    def deliver_paired(self, approval, binding, reviewed):
        # The API transaction checks the expected revision and current character again,
        # including switches or revocations that the Tk polling loop has not seen yet.
        service, stream, revision = self.target
        token, results = self.generation, self.results
        cancel = self.delivery_cancel = threading.Event()
        self.job = token
        def run():
            try:
                added = 0 if cancel.is_set() else service.approve(stream,binding,reviewed,expected_revision=revision)
                keys = {receipt_key(row) for row in reviewed}
                results.put((token,"delivery",(added,keys),None,approval))
            except (OSError,ValueError) as err:
                results.put((token,"delivery",None,str(err),approval))
        threading.Thread(target=run,daemon=True,name="Mayotarkov journal delivery").start()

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
        self.folder_button.grid(row=0,column=0,sticky="ew",pady=2)
        ttk.Label(form,textvariable=self.folder_var,wraplength=450).grid(row=0,column=1,sticky="w",padx=8)
        if self.target:
            ttk.Label(form,text="Journal delivery").grid(row=1,column=0,sticky="w",pady=2)
        else:
            self.inbox_button.grid(row=1,column=0,sticky="ew",pady=2)
        ttk.Label(form,textvariable=self.inbox_var,wraplength=450).grid(row=1,column=1,sticky="w",padx=8)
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
        help_text = ("Select notifications to send to this linked character. They stay queued until the journal acknowledges them."
                     if self.target else "Select notifications to send. In the web journal, open Game log sync and connect the same changes file.")
        ttk.Label(box,text=help_text,wraplength=640,style="Muted.TLabel").pack(anchor="w",pady=(2,6))
        area = ttk.Frame(box)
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
        self.info_label.bind("<Configure>",lambda e:self.info_label.configure(wraplength=max(320,box.winfo_width()-24)))
        actions = ttk.Frame(box)
        # Reserve space for the review controls and status before the list grows.
        actions.pack(side="bottom",fill="x")
        self.info_label.pack(side="bottom",anchor="w",pady=6)
        area.pack(fill="both",expand=True)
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
        if self.target:
            info = getattr(self.app.journal_link,"active_info",None) or {}
            if info.get("streamId") == self.target[1]:
                pending = info.get("pendingBatches",0)
                acked = info.get("ackedBatches",0)
                self.inbox_var.set(f"Linked journal · {pending} batch{'es' if pending != 1 else ''} waiting · {acked} acknowledged")
            else:
                self.inbox_var.set("Waiting for the linked journal.")
        else:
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
        elif self.target and self.delivery_note:
            self.info.set(self.delivery_note)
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
        self.cancel_approval()
        if self.window:
            self.window.destroy()
            self.window = None

    def close(self):
        self.hide()
        if self.timer is not None:
            self.root.after_cancel(self.timer)
            self.timer = None
        self.invalidate()
