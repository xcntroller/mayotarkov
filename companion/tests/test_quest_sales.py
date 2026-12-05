import json
from copy import deepcopy
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from companion_core import allocation_sections, load_pack, reserve_summary, source_rows, stash_groups
from quest_sales import surplus_quest_sales
from stash_choices import stash_decisions

BUILDING = '673f629c5b555b53460cf827'
CIRCULATE = '6663149f1d3ec95634095e75'
GENERIC = {'id':BUILDING,'label':'Building Foundations','objective':'Sell any items to Prapor','count':50}
TARGET = {'id':CIRCULATE,'label':'Circulate','objective':'Sell Ragman any backpacks or tactical rigs','count':2}

def reserve(fir=0,any_origin=0):
    return dict(total=fir+any_origin,foundInRaid=fir,any=any_origin,unverified=0)


def loaded(advice):
    pack={'schemaVersion':1,'profile':{'mode':'regular'},'items':[{'id':'bag','name':'Pilgrim tourist backpack','advice':advice}]}
    with tempfile.TemporaryDirectory() as temp:
        path=Path(temp,'character.json'); path.write_text(json.dumps(pack),'utf-8'); _,items=load_pack(path)
        assert json.loads(path.read_text('utf-8')) == pack
    return items


def scan(items, rows, archived=False):
    groups=stash_groups([dict(itemId='bag',quantity=quantity,foundInRaid=fir) for quantity,fir in rows]);group=groups['bag']
    decision=stash_decisions(items,groups,True,archived=archived)['bag']; item=items['bag']
    return decision, allocation_sections(item,group,decision,True,'Season ended' if archived else ''), surplus_quest_sales(item,decision)


class QuestSales(unittest.TestCase):
    def test_existing_exports_only_show_specific_active_sales_on_measured_surplus(self):
        target=dict(quests=reserve(1)); plan=dict(now=target,all=target,uses=[],sellUses=[dict(GENERIC,active=True),
            dict(TARGET,active=False),dict(TARGET,active=True)])
        items=loaded(dict(reservationPlan=plan));
        decision, details, hints=scan(items,[(1,True),(3,False)])
        self.assertEqual(decision['label'],'Keep 1, Sell 3'); self.assertEqual(len(hints),1)
        self.assertIn('up to 2 surplus copies',hints[0]);self.assertIn('Ragman',hints[0]);self.assertNotIn('Task sales',dict(details))
        self.assertEqual(scan(items,[(1,None),(None,False)])[2],[])
        self.assertEqual(scan(items,[(3,True)],True)[2],[])
        items['bag']['advice']['sale']['taskSales'][0]['fiR']='required'
        self.assertEqual(scan(items,[(1,True),(3,False)])[2],[])

    def test_old_source_plan_retains_a_verified_specific_active_sale_outside_keep(self):
        previous=dict(TARGET,category='quests',conditional=True,fiR='unrestricted',note='Active quest · One of 105 eligible items')
        cap=dict(reserve(0,2),withRequired=reserve(0,2))
        for note,expected in [('Active quest',True),('Future quest',False)]:
            previous['note']=note
            plan=dict(now={},all={},uses=[previous],review={'now':deepcopy(cap),'all':deepcopy(cap)})
            decision,details,hints=scan(loaded(dict(reservationPlan=plan)),[(3,False)])
            self.assertEqual(decision['label'],'Sell 3');self.assertNotIn('Circulate',str(details))
            self.assertEqual(bool(hints),expected)

    def test_old_detailed_mixed_sale_fir_and_hideout_allocates_only_actual_needs(self):
        sale=dict(GENERIC,conditional=True,reusable=False,fiR='unrestricted',category='quests',note='Future quest',choiceId='generic')
        required=dict(id='real',label='Sew it Good',category='quests',conditional=False,fiR='required',count=1)
        optional=dict(id='kit',label='Genuine kit handover',category='quests',conditional=True,fiR='required',count=1)
        target={'quests':reserve(1),'hideoutNow':reserve(0,1)}
        cap=dict(reserve(1,50),withRequired=reserve(2,51),unbounded=False,unboundedOrigins=[])
        plan=dict(now=target,all=target,uses=[sale,required,optional],review={'now':deepcopy(cap),'all':cap})
        items=loaded(dict(reservationPlan=plan,reserve=reserve(1,1),reasons=[],reasonCounts=dict(conditional=2,conditionalNow=1,conditionalFuture=1)))
        d,details,hints=scan(items,[(2,True),(3,False)])
        self.assertEqual(d['label'],'Keep 3, Sell 2'); self.assertEqual(d['keepPools'],{'foundInRaid':2,'ordinary':1,'unknown':0})
        self.assertNotIn('Building Foundations',str(details));self.assertEqual(hints,[])
        self.assertEqual(items['bag']['advice']['reasonCounts'],dict(conditional=1,conditionalNow=1,conditionalFuture=0))
        self.assertIn('Genuine kit handover',str(source_rows(items['bag'],True)))

    def test_legacy_compact_never_releases_unexplained_uses_or_ambiguous_totals(self):
        reason=dict(id=BUILDING,label='Building Foundations',scope='conditional',source='quest',nearTerm=False)
        compact=dict(reserve=reserve(),all=reserve(),reasons=[reason],reasonCounts={'conditional':1})
        items=loaded(compact); self.assertEqual(scan(items,[(4,False)])[0]['label'],'Sell 4')
        self.assertEqual(reserve_summary(items['bag']),'Sell candidate')
        compact['reasonCounts']['conditional']=2
        self.assertEqual(scan(loaded(compact),[(4,False)])[0]['sell'],0)
        del compact['reasonCounts']
        items=loaded(compact);self.assertEqual(scan(items,[(4,False)])[0]['label'],'Review')
        self.assertIn('Refresh character export',reserve_summary(items['bag']))
        corrupt=dict(reserve=reserve(),reservationPlan={'now':{},'all':{},'uses':[dict(GENERIC,category='quests',conditional=True,fiR='unrestricted')],
            'review':{'all':dict(reserve(0,2),withRequired=reserve(0,2))},'reviewWithoutChoices':{}})
        d,details,_=scan(loaded(corrupt),[(2,False)])
        self.assertEqual(d['sell'],0);self.assertNotIn('Building Foundations',str(details))
