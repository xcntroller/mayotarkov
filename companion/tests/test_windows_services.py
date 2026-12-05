"""Public Windows-service smoke tests for the companion's local message queue and pixel capture."""
import ctypes
import os
from pathlib import Path
from queue import Queue
import sys
import time
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import capture_windows as native


class HotkeyPosition(unittest.TestCase):
    def test_empty_price_message_samples_the_pointer_before_tk_dispatch(self):
        with patch.object(native, "cursor", return_value=(-972,374)) as live:
            self.assertEqual(native._hotkey_point("price", (0,0)), (-972,374))
            self.assertEqual(native._hotkey_point("price", (414,98)), (414,98))
            self.assertEqual(native._hotkey_point("stash", (0,0)), (0,0))
            live.assert_called_once_with()


@unittest.skipUnless(os.name=="nt","Real Windows desktop APIs required.")
class WindowsDesktop(unittest.TestCase):
    def test_hotkey_message_is_received_on_own_windowless_thread(self):
        events = Queue()
        hotkeys = native.Hotkeys(events)
        try:
            hotkeys.configure("Ctrl+Alt+Shift+F23","Ctrl+Alt+Shift+F24")
            event, result = events.get(timeout=3)
            if event == "hotkey_error":
                self.skipTest(result)
            self.assertEqual(event,"hotkeys")
            # Exercise the registered message's dispatch without synthesizing game input.
            for message_id,action in ((0x4D21,"stash"),(0x4D22,"price")):
                deadline = time.monotonic()+2
                while not ctypes.windll.user32.PostThreadMessageW(hotkeys.thread.native_id,0x0312,message_id,0):
                    if time.monotonic()>deadline:
                        self.fail("Windows hotkey thread did not own a message queue")
                    time.sleep(.01)
                event, (received, point) = events.get(timeout=3)
                self.assertEqual((event,received),("shortcut",action))
                self.assertEqual(len(point), 2)
        finally:
            hotkeys.close()

    def test_pixels_and_cursor_use_the_virtual_desktop(self):
        native.enable_dpi_awareness()
        left,top,right,bottom = native.desktop_bounds()
        x,y = native.cursor()
        self.assertTrue(left<=x<right and top<=y<bottom)
        work = native.monitor_workarea((x,y))
        self.assertLess(work[0],work[2])
        self.assertLess(work[1],work[3])
        self.assertEqual(native.screen_image((x,y,min(x+8,right),min(y+8,bottom))).size,
                         (min(8,right-x),min(8,bottom-y)))
