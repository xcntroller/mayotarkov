import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from grid_regions import grid_regions


def framed(image,x,y,w,h):
    image[y:y+h,x:x+w] = (84,88,83)
    image[y+2:y+h-2,x+2:x+w-2] = (29,31,30)


class EquipmentCompartments(unittest.TestCase):
    def test_one_row_uses_independent_origins_and_rejects_a_clipped_slot(self):
        image = np.zeros((68,4*73-5,3),np.uint8)
        for x in range(0,image.shape[1],73):
            framed(image,x,0,68,68)
        for clip,expected in [(0,4),(30,3)]:
            selected = image[:,clip:]
            regions = grid_regions(selected,48)
            self.assertEqual(len(regions),expected)
            self.assertEqual(regions[0][0],1 if not clip else 73-clip+1)
            for x0,y0,x1,y1,pitch in regions:
                self.assertEqual((x1-x0,y1-y0,pitch),(66,66,66))

    def test_pouches_keep_horizontal_and_vertical_cell_counts(self):
        image = np.zeros((204,209,3),np.uint8)
        for x in [0,71,142]:
            framed(image,x,0,67,132)
        framed(image,0,138,132,66)
        framed(image,142,138,67,66)
        regions = grid_regions(image,64)
        self.assertEqual(len(regions),5)
        self.assertEqual([(round((r-l)/p),round((b-t)/p)) for l,t,r,b,p in regions],
                         [(1,2),(1,2),(1,2),(2,1),(1,1)])

    def test_uniform_cells_unframed_icons_and_sparse_panels_use_regular_scanner(self):
        flat = np.full((256,256,3),30,np.uint8)
        flat[::64] = flat[:,::64] = 90
        self.assertEqual(grid_regions(flat,64),[])
        blank = np.zeros((69,280,3),np.uint8)
        for x in range(0,280,71):
            blank[:,x:x+67] = 75
        self.assertEqual(grid_regions(blank,64),[])
        sparse = np.zeros((450,450,3),np.uint8)
        framed(sparse,5,45,68,68); framed(sparse,78,45,68,68)
        self.assertEqual(grid_regions(sparse,64),[])

    def test_scanner_keeps_two_separate_copies_and_respects_the_hovered_pocket(self):
        from PIL import Image
        from recognition import RecognitionEngine

        item = {'id':'57347c5b245977448d35f6e1', 'name':'Bolts', 'shortName':'Bolts', 'stackMaxSize':1}
        engine = RecognitionEngine([item])
        engine.tesseract = None
        folder = Path(__file__).resolve().parents[1] / 'item-templates'
        with Image.open(folder / (item['id'] + '-grid-image.webp')) as source:
            art = np.asarray(source.convert('RGB').resize((64,64)))
        frame = np.zeros((68,214,3),np.uint8)
        for x in (0,73,146):
            framed(frame,x,0,68,68)
        for x in (0,146):
            frame[2:66,x+2:x+66] = art
        scene = Image.new('RGB',(310,160))
        scene.paste(Image.fromarray(frame),(30,40))
        region = (30,40,244,108)
        scanned = engine.scan(scene,region=region,cell_size=48)
        self.assertEqual([r['itemId'] for r in scanned],[item['id']]*2)
        self.assertEqual(engine.last_scan['compartments'],3)
        self.assertEqual([r['bbox'] for r in scanned],[[31,41,97,107],[177,41,243,107]])
        self.assertEqual(engine.inspect(scene,(132,75),region=region,cell_size=48),[])
        found = engine.inspect(scene,(205,75),region=region,cell_size=48)
        self.assertEqual([r['bbox'] for r in found],[scanned[1]['bbox']])
