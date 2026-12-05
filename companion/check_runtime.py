"""Check the installed Windows scanner environment before launching the GUI."""
from importlib.metadata import version
from pathlib import Path

import cv2
import numpy
import PIL.ImageTk
import tkinter


def main():
    pins = Path(__file__).with_name('requirements.txt').read_text(encoding='utf-8')
    for line in pins.splitlines():
        if line.strip() and not line.startswith('#'):
            name, expected = line.strip().split('==')
            if version(name) != expected:
                return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
