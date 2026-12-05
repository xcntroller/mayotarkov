"""Shared, keyboard-focusable desktop controls in the Mayotarkov journal palette."""
from tkinter import font, ttk

BG = "#181c19"
PANEL = "#242923"
ROW_ALT = "#282e27"
TEXT = "#f1eee1"
MUTED = "#bbc1b3"
ACCENT = "#dfbf8a"
BORDER = "#3e453c"
SELECTION = "#4a5542"
BODY = ("Segoe UI", 10)
SMALL = ("Segoe UI", 9)


def configure(root):
    global BODY, SMALL
    available = {name.casefold(): name for name in font.families(root)}
    default_family = font.nametofont("TkDefaultFont", root=root).actual("family")
    family = next((available[n] for n in ("segoe ui", "tahoma", "arial", "helvetica") if n in available), default_family)
    serif = next((available[n] for n in ("georgia", "times new roman", "times") if n in available), family)
    BODY, SMALL = (family, 10), (family, 9)
    root.configure(background=BG)
    root.option_add("*Text.font", BODY)
    root.option_add("*Listbox.font", BODY)
    root.option_add("*Toplevel.background", BG)
    for kind in ("Listbox", "Text"):
        for option, value in (("background", PANEL), ("foreground", TEXT), ("selectBackground", SELECTION),
                              ("selectForeground", TEXT), ("highlightColor", ACCENT), ("highlightBackground", BORDER),
                              ("relief", "flat"), ("borderWidth", 0)):
            root.option_add(f"*{kind}.{option}", value)
    style = ttk.Style(root)
    style.theme_use("clam")
    style.configure(".", background=BG, foreground=TEXT, font=BODY, bordercolor=BORDER,
                    darkcolor=BORDER, lightcolor=BORDER, troughcolor=BG, focuscolor=ACCENT)
    style.configure("TFrame", background=BG)
    style.configure("TLabel", background=BG)
    style.configure("Muted.TLabel", foreground=MUTED, font=SMALL)
    style.configure("Section.TLabel", font=(family,12,"bold"))
    style.configure("Brand.TLabel", font=(serif,25,"bold"), foreground=TEXT)
    style.configure("Panel.TFrame", background=PANEL)
    style.configure("Panel.TLabel", background=PANEL)
    style.configure("PanelMuted.TLabel", background=PANEL, foreground=MUTED, font=SMALL)
    style.configure("PanelTitle.TLabel", background=PANEL, font=(family,14,"bold"))
    style.configure("PanelValue.TLabel", background=PANEL, foreground=ACCENT, font=(family,11,"bold"))
    style.configure("Warning.TLabel", foreground=ACCENT, font=SMALL)
    style.configure("TButton", background=PANEL, foreground=TEXT, padding=(9,5), borderwidth=1)
    style.map("TButton", background=[("pressed", SELECTION),("active", BORDER)],
              foreground=[("disabled", "#8c9587")])
    style.configure("Primary.TButton", background=ACCENT, foreground=BG, font=(family,10,"bold"), borderwidth=1)
    style.map("Primary.TButton", background=[("pressed", "#bfa075"),("active", "#ecd3a7")],
              foreground=[("disabled",BORDER),("!disabled",BG)], bordercolor=[("focus", TEXT)])
    style.configure("TCheckbutton", background=BG, foreground=MUTED, indicatorbackground=PANEL)
    style.map("TCheckbutton", background=[("active", BG)], indicatorbackground=[("selected", ACCENT)],
              indicatorforeground=[("selected",BG)])
    style.configure("Treeview", fieldbackground=PANEL, background=PANEL, foreground=TEXT, rowheight=31, padding=0)
    style.map("Treeview", background=[("selected",SELECTION)],foreground=[("selected",TEXT)])
    style.configure("Treeview.Heading", background=BG, foreground=MUTED, font=(family,9,"bold"),
                    padding=(6,6), relief="flat")
    style.map("Treeview.Heading",background=[("active",PANEL)])
    style.configure("TEntry", fieldbackground=PANEL,foreground=TEXT,insertcolor=TEXT,padding=4)
    style.configure("TCombobox", fieldbackground=PANEL,background=PANEL,foreground=TEXT)
    style.map("TCombobox", fieldbackground=[("readonly",PANEL)],foreground=[("readonly",TEXT)])
    root.option_add("*TCombobox*Listbox.background", PANEL)
    root.option_add("*TCombobox*Listbox.foreground", TEXT)
    style.configure("TNotebook", borderwidth=0, tabmargins=(0,4,0,0))
    style.configure("TNotebook.Tab",background=BG,foreground=MUTED,padding=(10,6))
    style.map("TNotebook.Tab",background=[("selected",PANEL)],foreground=[("selected",ACCENT)])
    style.configure("TScrollbar", background=BORDER, arrowcolor=MUTED, borderwidth=0, gripcount=0)
    style.configure("TSeparator", background=BORDER)
