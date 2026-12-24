import io
import unittest
from sch_pages import inventory,read_stream,assess


class PageTests(unittest.TestCase):
    def setUp(self):
        def sheet(order,unit,uid='abc',net='S'):
            return dict(META={'m':dict(schematic='s',zIndex=order)},
                        COMPONENT={'x':dict(partId=unit,attrs={'Designator':'U1','Unique ID':uid,'Device':'d'})},
                        ATTR={'n':dict(parentId='wire',key='NET',value=net)})
        self.docs={('SCH','s'):dict(META={'m':dict(board='b')}),
                   ('DEVICE','d'):dict(META={'m':dict(attributes={'Symbol':'lib'})}),
                   ('SYMBOL','lib'):dict(PART={'one':{},'two':{}}),
                   ('SCH_PAGE','a'):sheet(2,'two'),('SCH_PAGE','b'):sheet(1,'one'),
                   ('PCB','p'):dict(META={'m':dict(board='b')},COMPONENT={'u':dict(attrs={'Unique ID':'abc','Designator':'U1','Device':'d'})})}

    def result_data(self):
        return inventory(self.docs)['schematics'][0]

    def test_shared_device(self):
        q=self.result_data()
        self.assertEqual([p['order'] for p in q['pages']],[1,2])
        self.assertEqual(q['distinct_references'],1)
        self.assertEqual(q['references_to_review']['U1']['flags'],[])
        self.assertEqual(len(q['cross_page_names']['S']),2)

    def test_mixed_ids(self):
        self.docs['SCH_PAGE','b']['COMPONENT']['x']['attrs']['Unique ID']='other'
        self.assertIn('MIXED_UID',self.result_data()['references_to_review']['U1']['flags'])

    def test_duplicate_unit(self):
        self.docs['SCH_PAGE','a']['COMPONENT']['x']['partId']='one'
        r=self.result_data()['references_to_review']['U1']
        self.assertIn('CHECK_REPEATED_OR_BLANK_PART',r['flags'])
        self.assertEqual(r['unplaced_library_units'],['two'])

    def test_uid_collision(self):
        self.docs['SCH_PAGE','a']['COMPONENT']['x']['attrs']['Designator']='U2'
        self.assertEqual(self.result_data()['uid_collisions'],{'abc':['U1','U2']})

    def test_isolation(self):
        self.docs['SCH_PAGE','a']['META']['m']['schematic']='other'
        self.docs['PCB','p']['META']['m']['board']='b2'
        r=inventory(self.docs)
        self.assertEqual(r['unassociated_pages'],['a'])
        self.assertFalse(r['schematics'][0]['cross_page_names'])
        self.assertFalse(self.result_data()['references_to_review']['U1']['pcb_candidates'])

    def test_tombstone(self):
        stream=io.BytesIO(b'{"type":"DOCHEAD"}||{"docType":"SCH_PAGE","uuid":"s"}|\n{"type":"ATTR","id":"x"}||{"key":"NET","value":"X"}|\n{"type":"ATTR","id":"x"}|||\n')
        self.assertEqual(read_stream(stream)['SCH_PAGE','s']['ATTR'],{})

    def test_board_bom_independent(self):
        row=dict(uid='one',device='d',part='A',in_bom='yes',to_pcb='no')
        self.assertEqual(assess([row],{},[])['flags'],[])
        self.assertIn('PCB_EXCLUSION_CONFLICT',assess([row],{},[{}])['flags'])
