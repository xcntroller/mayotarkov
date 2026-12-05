"""Windows desktop capture and global hotkeys. All rectangles are physical pixels."""
import ctypes
from ctypes import wintypes
import os
from queue import Empty, Queue
import threading
from PIL import ImageGrab

from companion_core import parse_hotkey


def enable_dpi_awareness():
    if os.name == "nt":
        try:
            if ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):
                return
        except AttributeError:
            pass
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except (AttributeError, OSError):
            ctypes.windll.user32.SetProcessDPIAware()


def desktop_bounds():
    metrics = ctypes.windll.user32.GetSystemMetrics
    x, y = metrics(76), metrics(77)
    return x, y, x + metrics(78), y + metrics(79)


def cursor():
    point = wintypes.POINT()
    if not ctypes.windll.user32.GetCursorPos(ctypes.byref(point)):
        raise OSError("Windows could not read the desktop cursor position.")
    return point.x, point.y


class MonitorInfo(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("monitor", wintypes.RECT),
                ("work", wintypes.RECT), ("flags", wintypes.DWORD)]


def _monitor_rect(point, work=False):
    user = ctypes.windll.user32
    user.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
    user.MonitorFromPoint.restype = wintypes.HANDLE
    monitor = user.MonitorFromPoint(wintypes.POINT(*point), 2)
    info = MonitorInfo()
    info.size = ctypes.sizeof(info)
    if user.GetMonitorInfoW(wintypes.HANDLE(monitor), ctypes.byref(info)):
        rect = info.work if work else info.monitor
        return rect.left, rect.top, rect.right, rect.bottom
    return desktop_bounds()


def monitor_bounds(point):
    return _monitor_rect(point)


def monitor_workarea(point):
    return _monitor_rect(point, work=True)


def screen_image(region=None):
    return ImageGrab.grab(bbox=region, all_screens=True, include_layered_windows=True).convert("RGB")


def place_window(widget, rect, passive=False):
    """Tk's negative geometry offsets are right-relative; use virtual-desktop coordinates directly."""
    widget.update_idletasks()
    user = ctypes.windll.user32
    user.GetAncestor.restype = wintypes.HWND
    hwnd = wintypes.HWND(user.GetAncestor(wintypes.HWND(widget.winfo_id()), 2))
    if passive:
        flags = user.GetWindowLongW(hwnd, -20)
        user.SetWindowLongW(hwnd, -20, flags | 0x08000000 | 0x00000080 | 0x00000020 | 0x00080000)
        user.SetLayeredWindowAttributes(hwnd, 0, 248, 2)
        # Map with NOACTIVATE already applied, then use physical coordinates after Tk's first layout.
        widget.deiconify()
        widget.update_idletasks()
    left, top, right, bottom = rect
    user.SetWindowPos(hwnd, wintypes.HWND(-1), left, top, right-left, bottom-top, 0x0010 | 0x0040)


def _hotkey_point(action, posted):
    # Some windowless WM_HOTKEY messages have an empty position. Resolve it
    # on the receiving thread, before Tk minimizes the app or the mouse moves.
    return cursor() if action == "price" and posted == (0, 0) else posted


class Hotkeys:
    """Register and receive WM_HOTKEY on the same thread, independently of Tk's message pump."""
    def __init__(self, events):
        self.events = events
        self.commands = Queue()
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def configure(self, stash, price):
        pair = tuple(parse_hotkey(value) for value in (stash, price))
        if pair[0] == pair[1]:
            raise ValueError("Choose different shortcuts for stash and price lookup.")
        self.commands.put((pair, (stash, price)))

    def close(self):
        self.commands.put(None)
        self.thread.join(timeout=1)

    def _run(self):
        user = ctypes.windll.user32
        ids = (0x4D21, 0x4D22)
        active = ()
        while True:
            try:
                request = self.commands.get(timeout=0.035)
            except Empty:
                request = False
            if request is None:
                break
            if request:
                desired, labels = request
                for shortcut in ids:
                    user.UnregisterHotKey(None, shortcut)
                for index, (modifiers, key) in enumerate(desired):
                    if not user.RegisterHotKey(None, ids[index], modifiers | 0x4000, key):
                        for shortcut in ids:
                            user.UnregisterHotKey(None, shortcut)
                        restored = all(user.RegisterHotKey(None, shortcut, mods | 0x4000, vk)
                                       for shortcut, (mods, vk) in zip(ids, active))
                        if not restored:
                            for shortcut in ids:
                                user.UnregisterHotKey(None, shortcut)
                            active = ()
                        self.events.put(("hotkey_error", f"Windows could not register {labels[index]}. Choose another shortcut."))
                        break
                else:
                    active = desired
                    self.events.put(("hotkeys", labels))
            message = wintypes.MSG()
            while user.PeekMessageW(ctypes.byref(message), None, 0x0312, 0x0312, 1):
                if message.wParam in ids:
                    action = "stash" if message.wParam == ids[0] else "price"
                    try:
                        point = _hotkey_point(action, (message.pt.x, message.pt.y))
                    except OSError:
                        self.events.put(("hotkey_error", "The cursor position could not be read. Try price lookup again."))
                        continue
                    self.events.put(("shortcut", (action, point)))
        for shortcut in ids:
            user.UnregisterHotKey(None, shortcut)
