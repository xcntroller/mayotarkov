import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from companion_core import allocation_sections, stash_groups
from stash_choices import stash_decisions


def option(choice, count, origin='unrestricted', *, reusable=False, batch=None):
    return dict(category='quests',id='quest',label='Supply request',choiceId=choice,count=count,
                fiR=origin,conditional=True,reusable=reusable,batch=batch)


def entry(name, value, options, fixed=None):
    groups={'quests':fixed} if fixed else {}
    return {'name':name,'advice':{'sale':{'trader':{'net':value}},'reservationPlan':{
        'now':groups,'all':groups,'uses':options,'reviewWithoutChoices':{}}}}


def stack(i,n,origin):
    return dict(itemId=i,quantity=n,foundInRaid=origin)


class SharedChoices(unittest.TestCase):
    def test_selects_two_across_options_and_reallocates_after_a_correction(self):
        use=option('mix',2)
        items={'x':entry('Cheap',50,[use]), 'y':entry('Valuable',250,[use])}
        rows=[stack('y',2,False),stack('x',2,False)]
        decisions=stash_decisions(items,stash_groups(rows),True)
        self.assertEqual((decisions['x']['label'],decisions['y']['label']),('Keep 2','Sell 2'))
        self.assertEqual(decisions['y']['choices']['mix'], ['2 × Cheap'])
        rows[1]['quantity']=1
        decisions=stash_decisions(items,stash_groups(rows),True)
        self.assertEqual(decisions['y']['label'],'Keep 1, Sell 1')
        self.assertEqual(decisions['x']['choices']['mix'], ['1 × Cheap','1 × Valuable'])

    def test_required_claims_and_fir_origin_precede_shared_alternatives(self):
        use=option('mix',2,'required')
        items={'x':entry('X',50,[use],{'total':1,'any':1}), 'y':entry('Y',150,[use])}
        group=stash_groups([stack('x',3,False),stack('y',1,True),stack('y',1,None)])
        out=stash_decisions(items,group,True)
        self.assertEqual(out['x']['label'],'Keep 1, Sell 2')
        self.assertEqual(out['y']['label'],'Keep 2')
        self.assertEqual(out['x']['choices']['mix'], ['2 × Y'])
        self.assertEqual(out['y']['keepPools'],{'ordinary':0,'foundInRaid':1,'unknown':1})
        self.assertIn('Keep 1 FiR, 1 unknown origin',dict(allocation_sections(items['y'],group['y'],out['y'],True,''))['Captured copies'])

    def test_overlapping_choices_reassign_units_to_cover_all_objectives(self):
        a,b,c = option('a',1),option('b',1),option('c',1)
        items={'x':entry('X',1,[a,b]),'y':entry('Y',3,[a,c]),'z':entry('Z',4,[b,c])}
        groups=stash_groups([stack('x',1,False),stack('y',1,False),stack('z',1,False)])
        out=stash_decisions(items,groups,True)
        self.assertTrue(all(d['label']=='Keep 1' for d in out.values()))
        self.assertTrue(all(d['choices'][k] for d in out.values() for k in d['choices']))

    def test_reuses_fixed_tool_and_deduplicates_declared_batch(self):
        normal=dict(category='quests',label='Tools',count=1,fiR='unrestricted',reusable=True,conditional=False)
        use=option('choice',1,'required',reusable=True)
        items={'x':entry('Existing tool',400,[normal,use],{'total':1,'any':1}), 'y':entry('Other tool',200,[use])}
        rows=[stack('x',1,True),stack('x',1,False),stack('y',1,True)]
        out=stash_decisions(items,stash_groups(rows),True)
        self.assertEqual(out['x']['label'],'Keep 1, Sell 1')
        self.assertEqual(out['x']['sellPools']['ordinary'],1)
        self.assertEqual(out['y']['label'],'Sell 1')
        self.assertEqual(out['y']['choices']['choice'], ['1 × Existing tool'])
        shared=[option('first-step',2,batch='one delivery'),option('second-step',2,batch='one delivery')]
        items={'x':entry('X',1,shared),'y':entry('Y',2,shared)}
        out=stash_decisions(items,stash_groups(rows),True)
        self.assertEqual(sum(sum(d['keepPools'].values()) for d in out.values()),2)
        self.assertEqual(out['y']['choices']['first-step'],out['x']['choices']['second-step'])
