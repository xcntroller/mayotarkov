from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from companion_core import loot_order, loot_priority, loot_value, price_candidate_line, stash_decision, stash_groups

NOW = datetime(2026, 12, 5, 12, tzinfo=timezone.utc)
STAMP = NOW.isoformat()
PACK = {"profile":{"mode":"regular"}}

def item(**changes):
    entry = {"id":"a","name":"Value","width":2,"height":1,
             "advice":{"reserve":{"total":1,"foundInRaid":1},"sale":{
                 "caution":"", "trader":{"net":200,"quotedAt":STAMP},
                 "flea":{"net":500,"scannedAt":STAMP,"access":True,"requiresFiR":True}
             }}}
    entry.update(changes)
    return entry

def group(*stacks):
    return stash_groups([{"itemId":"a","quantity":qty,"foundInRaid":origin} for qty,origin in stacks])["a"]

class LootPriority(unittest.TestCase):
    def test_actual_quantity_and_slot_count_mixed_fir(self):
        captured=group((3,True),(2,False),(1,None))
        value=loot_value(item(),captured,PACK,NOW)
        self.assertEqual(value["perSlot"],350)
        self.assertEqual((value["units"],value["slots"]),(6,6))
        self.assertEqual(value["source"],"flea net + trader quote")

    def test_only_known_obtainable_and_dated_quotes_count(self):
        captured=group((1,True),(1,None))
        entry=item()
        sale=entry["advice"]["sale"]
        sale["flea"]["access"]=False
        self.assertEqual(loot_value(entry,captured,PACK,NOW)["perSlot"],100)
        sale["flea"]["access"]=True
        sale["trader"]=None
        self.assertIsNone(loot_value(entry,captured,PACK,NOW))
        self.assertIsNone(loot_value(entry,group((1,None)),PACK,NOW))
        self.assertIsNone(loot_value(entry,group((None,True)),PACK,NOW))
        self.assertIsNone(loot_value(entry,group((1,True)),{**PACK,"readOnly":True},NOW))
        self.assertIsNone(loot_value(item(width=None),group((1,True)),PACK,NOW))
        self.assertIsNone(loot_value(item(stackMaxSize=2),group((3,True),(1,True)),PACK,NOW))
        sale["caution"]="Condition varies."
        self.assertIsNone(loot_value(entry,group((1,True)),PACK,NOW))

    def test_actual_allocation_beats_value_and_unconfirmed_fir_stays_review(self):
        entry=item()
        needed=group((1,True))
        extra=group((2,False))
        uncertain=group((1,None))
        priority=lambda captured:loot_priority(entry,captured,stash_decision(entry,captured,False),PACK,NOW)
        self.assertLess(loot_order(priority(needed)),loot_order(priority(extra)))
        self.assertEqual(priority(uncertain)["label"],"Check quantity / origin")
        self.assertEqual(priority(extra)["label"],"Sale value")

    def test_lookup_uses_actual_stack_or_explicit_one_unit_estimate(self):
        line=price_candidate_line(item(),{"quantity":4,"foundInRaid":True},PACK,NOW,False)
        self.assertIn("₽1,000/slot",line)
        self.assertIn("Task / hideout reserve",line)
        line=price_candidate_line(item(),{"quantity":None},PACK,NOW,False)
        self.assertIn("₽100/slot for one unit",line)
        self.assertIn("actual quantity unread",line)
