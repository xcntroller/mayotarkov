"""Pair the Windows companion with a web journal and receive its published character."""
from queue import Empty, Queue
import threading
import time
import uuid
import tkinter as tk
from tkinter import messagebox, ttk

from companion_core import export_detail_level, load_pack

POLL_SECONDS = 1.0


def _service(directory):
    from hosted_link import HostedLink
    return HostedLink(directory)


def _active(status):
    return next((row for row in status.get("streams",()) if row.get("paired")
                 and row["streamId"] == status.get("activeStreamId")),None)


class JournalLink:
    def __init__(self, app, directory, factory=None):
        self.app, self.root, self.directory = app, app.root, directory
        self.factory = factory or _service
        self.window = self.button = self.thread = None
        self.commands, self.incoming = Queue(), Queue()
        self.stopping = threading.Event()
        self.status = {}
        self.service = self.active_info = self.applied = self.ready = None
        self.revoked = set()
        self.code = self.origin = self.issue = ""
        default_source = "file" if app.config.get("pack_path") else "paired"
        self.prefer = app.config.get("journalSource",default_source) != "file"
        self.follow_code = False
        self.waiting = False
        self.closed = False
        self._painted = None

    def start(self):
        if self.thread is None and not self.closed:
            self.thread = threading.Thread(target=self._run,daemon=True,name="Mayotarkov journal connection",
                                          args=(self.factory,self.directory,self.commands,self.incoming,self.stopping))
            self.thread.start()

    @staticmethod
    def _run(factory, directory, commands, incoming, stopping):
        # Socket startup, sqlite reads, and full JSON validation can all block.
        # The worker emits only an immutable pack + its revision to the UI thread.
        service = None
        previous_status = None
        loaded = None
        while not stopping.is_set():
            try:
                try:
                    action, argument = commands.get(timeout=POLL_SECONDS if previous_status is not None else .02)
                except Empty:
                    action, argument = "poll", None
                if stopping.is_set():
                    break
                if service is None:
                    if previous_status is False and action == "poll":
                        continue
                    service = factory(directory/"journal-api")
                    try:
                        service.start()
                    except Exception:
                        service.stop()
                        service = None
                        raise
                if action == "code":
                    from hosted_link import site_url
                    from local_api import PRODUCTION_ORIGIN
                    address, site_code = argument
                    origin = site_url(address) if address else PRODUCTION_ORIGIN
                    # The site already knows its code and can redeem it immediately.
                    with service.lock:
                        value = service.new_code(origin,site_code=site_code)
                        status = service.status()
                    incoming.put(("code",(value,origin,status["codeAttempt"],site_code is not None)))
                elif action == "host-pair":
                    service.pair_host(*argument)
                elif action == "cancel":
                    service.clear_code()
                    incoming.put(("clear",None))
                elif action == "revoke":
                    service.revoke(argument)
                elif action == "select":
                    service.select_stream(argument)
                if action == "reload":
                    loaded = None
                if action != "code":
                    status = service.status()
                if status != previous_status or action != "poll":
                    incoming.put(("state",(service,status)))
                    previous_status = status
                active = _active(status)
                stamp = (active["streamId"],active["revision"]) if active and active.get("revision") else None
                if stamp and loaded != stamp:
                    path = service.profile_path(*stamp)
                    if path is not None:
                        pack, items = load_pack(path)
                        level = export_detail_level(pack,items)
                        incoming.put(("pack",(stamp,pack,items,level)))
                        loaded = stamp
                elif not stamp:
                    loaded = None
                if action == "poll" and hasattr(service,"poll_host"):
                    service.poll_host()
            except (ValueError,OSError) as exc:
                if action == "host-pair":
                    incoming.put(("host-failed",argument[2]))
                incoming.put(("problem",str(exc)))
                if action == "poll" or service is None:
                    previous_status = False
        if service:
            service.stop()

    def request(self, action, arg=None):
        self.start()
        self.issue = ""
        self.waiting = True
        self.commands.put((action,arg))
        self.paint()

    def poll(self):
        if self.closed or self.thread is None:
            return
        repaint = False
        delivery_changed = False
        while True:
            try:
                event,value = self.incoming.get_nowait()
            except Empty:
                break
            repaint = True
            if event == "state":
                self.service, self.status = value
                active = _active(self.status)
                hosted_attempt = self.app.config.get("pendingHostedPair")
                confirmed = self.status.get("confirmedPair") or {}
                if hosted_attempt and active and confirmed.get("attempt") == hosted_attempt and confirmed.get("stream") == active["streamId"]:
                    self.app.config.pop("pendingHostedPair",None)
                    self.prefer_link()
                    self.commands.put(("reload",None))
                attempt = self.app.config.get("pendingJournalPair")
                if attempt and attempt != self.status.get("codeAttempt"):
                    # Code expiry, cancellation and another already-active stream are not
                    # evidence of a pair. This receipt also survives a quit before polling.
                    confirmed = self.status.get("confirmedPair") or {}
                    self.app.config.pop("pendingJournalPair",None)
                    if active and confirmed.get("attempt") == attempt and confirmed["stream"] == active["streamId"]:
                        self.prefer_link()
                        self.commands.put(("reload",None))
                    else:
                        self.app.save_preferences()
                self.revoked.update(s["streamId"] for s in self.status.get("streams",()) if not s.get("paired"))
                self.revoked.difference_update(s["streamId"] for s in self.status.get("streams",()) if s.get("paired"))
                stamp = (active["streamId"],active["revision"]) if active else None
                if self.ready and self.ready[0] != stamp:
                    self.ready = None
                if (active or {}).get("pendingBatches") != (self.active_info or {}).get("pendingBatches") or (
                        (active or {}).get("ackedBatches") != (self.active_info or {}).get("ackedBatches")):
                    delivery_changed = True
                self.active_info = active
                if not self.status.get("codeExpiresAt"):
                    self.code = ""
                self.waiting = False
                self.issue = ""
            elif event == "pack":
                self.ready = value
            elif event == "code":
                self.code, self.origin, attempt, from_site = value
                if from_site and self.window:
                    self.site_code.delete(0,"end")
                if self.follow_code and attempt:
                    self.app.config["pendingJournalPair"] = attempt
                    self.app.config["journalApiEnabled"] = True
                    self.app.save_preferences()
                self.follow_code = False
            elif event == "clear":
                self.code = ""
            elif event == "host-failed":
                if self.app.config.get("pendingHostedPair") == value:
                    self.app.config.pop("pendingHostedPair",None)
                    self.app.save_preferences()
            elif event == "problem":
                self.issue = value
                self.waiting = False
        # A screenshot worker and a modal lookup retain references to the previous
        # item index. Keep only the most recent revision until they have finished.
        safe = not self.app.busy and not self.root.tk.call("grab","current",self.root._w)
        if self.revoked and safe:
            for stream in self.revoked:
                self.app.log_sync.forget_stream(stream)
            self.revoked.clear()
        if self.prefer and safe:
            active = self.active_info
            stamp = (active["streamId"],active["revision"]) if active and active.get("revision") else None
            if self.applied and (not stamp or self.applied[0] != stamp[0]):
                revoked = not any(s.get("paired") and s["streamId"]==self.applied[0] for s in self.status.get("streams",()))
                self.app.release_linked_pack(forget=revoked)
                self.applied = None
                repaint = True
            if self.ready and self.ready[0] == stamp:
                _,pack,items,level = self.ready
                self.ready = None
                self.applied = stamp
                self.app.apply_pack(pack,items,(str(self.directory/"linked-journals"/stamp[0]),stamp[1]),level,"paired")
                repaint = True
        if delivery_changed and self.app.log_sync.window:
            self.app.log_sync.paint()
        if repaint or (self.window and self.code):
            self.paint()

    def log_target(self):
        info = self.active_info
        if self.prefer and self.service and info and self.applied == (info["streamId"],info["revision"]) and self.app.pack_source == "paired":
            return self.service, info["streamId"], info["revision"]
        return None

    def prefer_file(self):
        self.prefer = self.follow_code = False
        self.app.config.pop("pendingHostedPair",None)
        self.app.config.pop("pendingJournalPair",None)
        self.applied = self.ready = None
        self.app.config["journalSource"] = "file"
        self.paint()

    def prefer_link(self):
        self.prefer = True
        self.app.config["journalSource"] = "paired"
        self.app.config["journalApiEnabled"] = True
        self.app.save_preferences()

    def show(self):
        if self.root.grab_current():
            return
        if self.window:
            self.window.lift()
            return
        self.start()
        pop = self.window = tk.Toplevel(self.root)
        pop.title("Journal connection · Mayotarkov")
        pop.transient(self.root)
        pop.minsize(475,350)
        pop.protocol("WM_DELETE_WINDOW",self.hide)
        pop.bind("<Escape>",lambda _:self.hide())
        box = ttk.Frame(pop,padding=18)
        box.pack(fill="both",expand=True)
        ttk.Label(box,text="Journal connection",style="Section.TLabel").pack(anchor="w")
        self.summary = tk.StringVar(pop)
        ttk.Label(box,textvariable=self.summary,wraplength=485,justify="left").pack(anchor="w",pady=(4,9))
        self.streams = ttk.Combobox(box,state="readonly",width=57)
        self.streams.pack(fill="x")
        row = ttk.Frame(box)
        row.pack(fill="x",pady=(6,12))
        self.use = ttk.Button(row,text="Use selected journal",command=self.use_selected)
        self.use.pack(side="left")
        self.unlink = ttk.Button(row,text="Unpair…",command=self.revoke)
        self.unlink.pack(side="left",padx=6)
        tabs = ttk.Notebook(box)
        tabs.pack(fill="both",expand=True)
        hosted = ttk.Frame(tabs,padding=12)
        local = ttk.Frame(tabs,padding=12)
        tabs.add(hosted,text="Hosted journal")
        tabs.add(local,text="Same-PC pairing")
        ttk.Label(hosted,text="Get a device code in your site’s Journal → Desktop companion.",wraplength=460).pack(anchor="w")
        ttk.Label(hosted,text="Site address").pack(anchor="w",pady=(10,2))
        self.host_url = ttk.Entry(hosted,width=46)
        self.host_url.pack(fill="x")
        self.host_url.insert(0,self.app.config.get("hostedSite",""))
        ttk.Label(hosted,text="Device code").pack(anchor="w",pady=(8,2))
        host_row = ttk.Frame(hosted)
        host_row.pack(fill="x")
        self.host_code = ttk.Entry(host_row,width=21)
        self.host_code.pack(side="left")
        self.host_button = ttk.Button(host_row,text="Connect to site",command=self.connect_host,style="Primary.TButton")
        self.host_button.pack(side="left",padx=8)
        self.host_code.bind("<Return>",lambda _:self.connect_host())
        ttk.Label(local,text="Open Journal → Desktop companion in a browser on this PC.",wraplength=480).pack(anchor="w",pady=(3,6))
        ttk.Label(local,text="Journal site address",style="Muted.TLabel").pack(anchor="w")
        self.site = ttk.Entry(local,width=45)
        self.site.pack(fill="x")
        self.site.insert(0,self.app.config.get("pairingOrigin",""))
        ttk.Label(local,text="Leave blank to use the default Mayotarkov site.",style="Muted.TLabel").pack(anchor="w",pady=(2,8))
        self.code_var = tk.StringVar(pop)
        code_row = ttk.Frame(local)
        code_row.pack(fill="x")
        self.code_button = ttk.Button(code_row,text="Get pairing code",command=self.get_code,style="Primary.TButton")
        self.code_button.pack(side="left")
        self.code_field = ttk.Entry(code_row,textvariable=self.code_var,width=18,state="readonly")
        self.code_field.pack(side="left",padx=8)
        self.cancel = ttk.Button(code_row,text="Cancel code",command=lambda:self.request("cancel"))
        self.cancel.pack(side="left")
        ttk.Label(local,text="Or enter a code from the website",style="Muted.TLabel").pack(anchor="w",pady=(10,2))
        site_code_row = ttk.Frame(local)
        site_code_row.pack(fill="x")
        self.site_code = ttk.Entry(site_code_row,width=21)
        self.site_code.pack(side="left")
        self.site_code_button = ttk.Button(site_code_row,text="Use website code",command=self.use_site_code)
        self.site_code_button.pack(side="left",padx=8)
        self.site_code.bind("<Return>",lambda _:self.use_site_code())
        self.notice = tk.StringVar(pop)
        ttk.Label(local,textvariable=self.notice,style="Muted.TLabel",wraplength=475).pack(anchor="w",pady=(5,12))
        self.stream_ids = []
        self._painted = None
        self.paint()

    def connect_host(self):
        from hosted_link import site_url
        try:
            site = site_url(self.host_url.get())
        except ValueError as exc:
            self.issue = str(exc)
            self.paint()
            return
        code = self.host_code.get().strip()
        if not code:
            self.host_code.focus_set()
            return
        attempt = str(uuid.uuid4())
        self.host_code.delete(0,"end")
        self.app.config.update(hostedSite=site,pendingHostedPair=attempt,journalApiEnabled=True)
        self.app.save_preferences()
        self.request("host-pair",(site,code,attempt))

    def use_site_code(self):
        if self.waiting:
            return
        self.get_code(self.site_code.get().strip())

    def get_code(self, site_code=None):
        origin = self.site.get().strip()
        self.app.config["pairingOrigin"] = origin
        self.follow_code = True
        self.request("code",(origin,site_code))

    def use_selected(self):
        i = self.streams.current()
        if 0 <= i < len(self.stream_ids):
            self.prefer_link()
            self.request("select",self.stream_ids[i])
            self.commands.put(("reload",None))

    def revoke(self):
        i = self.streams.current()
        if 0 <= i < len(self.stream_ids) and messagebox.askyesno("Unpair journal","End this journal’s access to the companion?",parent=self.window):
            self.request("revoke",self.stream_ids[i])

    def paint(self):
        if self.button is not None:
            self.button.configure(text="Journal link…" if self.active_info or self.code else "Link journal…",
                                  style="TButton" if self.app.items else "Primary.TButton")
        if not self.window:
            return
        streams = [s for s in self.status.get("streams",()) if s.get("paired")]
        modes = {"regular":"PvP","pve":"PvE","seasonal":"Seasonal"}
        options = [(s["streamId"],f"{s.get('profileName') or 'Waiting for first update'} · {modes.get(s.get('mode'),'')} · {s['origin']}") for s in streams]
        names = [name for _,name in options]
        options = [(sid,name + " · " + sid[:8] if names.count(name)>1 else name) for sid,name in options]
        selected = self.streams.current()
        chosen = self.stream_ids[selected] if 0 <= selected < len(self.stream_ids) else None
        if options != self._painted:
            self.stream_ids = [s[0] for s in options]
            self.streams.configure(values=[s[1] for s in options])
            key = chosen if chosen in self.stream_ids else self.status.get("activeStreamId")
            if key in self.stream_ids:
                self.streams.current(self.stream_ids.index(key))
            elif options:
                self.streams.current(0)
            else:
                self.streams.set("")
            self._painted = options
        active = self.active_info
        if self.issue:
            summary = "Connection issue · " + self.issue
        elif not active:
            revoked = next((s.get("hostIssue") for s in self.status.get("streams",()) if s.get("hostIssue") and not s.get("paired")),None)
            summary = revoked or "No journal paired. Connect a hosted site or pair a browser on this PC."
        elif not self.prefer:
            summary = "A character file is open. Choose a paired journal to use its latest update."
        else:
            title = active.get("profileName") or "Journal"
            summary = (f"{title} · Revision {active['revision']}" if active.get("revision") else f"{title} · Waiting for the first character update")
            issue = active.get("hostIssue") if active.get("hosted") else self.status.get("listenerIssue")
            if issue:
                summary += "\n" + issue
            summary += f"\n{active.get('pendingBatches',0)} awaiting the journal · {active.get('ackedBatches',0)} acknowledged"
        self.summary.set(summary)
        self.code_var.set(self.code)
        expiry = self.status.get("codeExpiresAt") or 0
        if self.code:
            minutes,seconds = divmod(max(0,int(expiry-time.time())),60)
            self.notice.set(f"Finish pairing on {self.origin}. The code expires in {minutes}:{seconds:02d}.")
        else:
            self.notice.set("Each code pairs one browser journal and expires in five minutes.")
        state = "normal" if not self.waiting else "disabled"
        self.host_button.configure(state=state)
        self.code_button.configure(state=state)
        self.site_code_button.configure(state=state)
        self.cancel.configure(state=state if self.code else "disabled")
        self.use.configure(state=state if options else "disabled")
        self.unlink.configure(state=state if options else "disabled")

    def hide(self):
        if self.window:
            self.window.destroy()
            self.window = None
            self.host_url = self.host_code = self.host_button = None
            self.summary = self.code_var = self.notice = None
            self.streams = self.use = self.unlink = self.site = self.code_button = self.code_field = self.cancel = None
            self.site_code = self.site_code_button = None

    def close(self):
        if not self.closed:
            self.closed = True
            self.stopping.set()
            self.commands.put(("stop",None))
