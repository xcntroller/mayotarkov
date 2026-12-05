"""Found in Raid overlay tests. The drawn fixtures contain no player screenshots."""
from pathlib import Path
import sys
import unittest

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from raid_badge import found_in_raid


def inventory_corner(shape="checked", *, pitch=84, width=1, height=1, raised=False, color="#b6b9b5"):
    zoom = 5
    y,x = np.ogrid[:height*84*zoom,:width*84*zoom]
    grain = (x//(2*zoom)+3*(y//(2*zoom))) % 7 - 3
    image = Image.fromarray((np.array([36,44,48])+grain[:,:,None]).astype(np.uint8))
    draw = ImageDraw.Draw(image)
    cx,cy = width*84-13,height*84-(30 if raised else 12)
    def coords(points):
        return [(round((cx+x)*zoom),round((cy+y)*zoom)) for x,y in points]
    if shape in ("checked","ring","obscured"):
        draw.ellipse(coords([(-6.3,-6),(6.1,6.1)]),outline=color,width=round(1.7*zoom))
    if shape in ("checked","tick","square","obscured"):
        draw.line(coords([(-3,-.6),(-.2,2.1),(8,-5.7)]),fill=color,width=round(2.15*zoom))
    if shape == "square":
        draw.rectangle(coords([(-6,-6),(6,6)]),outline=color,width=zoom)
    if shape == "shield":
        draw.polygon(coords([(-6,-6),(6,-6),(5,1),(3,4),(0,7),(-3,4),(-5,1)]),outline=color,width=2*zoom)
    if shape == "obscured":
        draw.rectangle(coords([(-4,-9),(12,8)]),fill="#121317")
    image = image.resize((round(width*pitch),round(height*pitch)),Image.Resampling.LANCZOS)
    if raised:
        draw = ImageDraw.Draw(image)
        draw.text((image.width-2,image.height-2),"400",anchor="rb",font=ImageFont.load_default(size=round(pitch*.14)),
                  fill="#d0df69",stroke_width=1,stroke_fill="#141319")
    return np.asarray(image)


def read(pixels,pitch=84,**kwargs):
    return found_in_raid(pixels,pitch,**{"grid_observed":True,"complete":True,**kwargs})


class RaidBadgeTests(unittest.TestCase):
    def test_white_and_gold_marks_in_upright_and_turned_footprints_at_multiple_scales(self):
        for pitch in (63,71.4,84,126):
            for width,height,raised,color in [(1,2,False,"#b6b9b5"),(2,1,True,"#b4ac6c")]:
                with self.subTest(pitch=pitch,width=width,height=height):
                    image = inventory_corner(pitch=pitch,width=width,height=height,raised=raised,color=color)
                    self.assertIs(read(image,pitch),True)

    def test_ordinary_requires_a_readable_corner_and_correct_position_above_a_count(self):
        self.assertIs(read(inventory_corner("blank")),False)
        image = inventory_corner("blank",raised=True)
        self.assertIs(read(image,stackable=True,count_read=True),False)
        image = inventory_corner("obscured",raised=True)
        self.assertIsNone(read(image,stackable=True,count_read=True))
        self.assertIsNone(read(inventory_corner("blank"),grid_observed=False))
        self.assertIsNone(read(inventory_corner("blank"),complete=False))
        self.assertIsNone(read(np.zeros((84,84,3),np.uint8)))
        covered = inventory_corner("checked").copy()
        covered[-23:,-23:] = (33,38,43)
        self.assertIsNone(read(covered))
        self.assertIsNone(read(inventory_corner("checked",pitch=32),pitch=32))

    def test_other_status_marks_and_partial_checks_remain_unknown(self):
        for pitch in (42,63,84):
            for shape in ("ring","tick","shield","square","obscured"):
                with self.subTest(pitch=pitch,shape=shape):
                    self.assertIsNone(read(inventory_corner(shape,pitch=pitch),pitch))
        self.assertIsNone(read(inventory_corner(color="#f54721")))


if __name__ == "__main__":
    unittest.main()
