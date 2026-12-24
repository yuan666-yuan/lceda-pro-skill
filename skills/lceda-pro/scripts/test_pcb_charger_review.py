import unittest
try:
    from shapely import box
except ImportError:
    raise unittest.SkipTest("Requires Shapely 2.x")
from pcb_charger_review import pad_result, sense, groups, grid, pad_outline

class Tests(unittest.TestCase):
    def test_true_pad(self):
        g = box(0,0,4,4)
        spec = dict(pin='Q.9',net='SW',cols_rows=[2,2],near_mm=.6)
        vias = {str((x,y)):(x,y,'SW',.3,.6) for x in (1,3) for y in (1,3)}
        self.assertEqual(pad_result(g,'SW',vias,spec)['flags'],[])
        vias.update(wrong=(2,2,'GND',.3,.6),edge=(.1,2,'SW',.3,.6),outer=(-.55,2,'SW',.3,.6))
        r = pad_result(g,'SW',vias,spec)
        self.assertEqual((r['contained'],r['edge'],r['wrong_net'],r['nearby_same_net']),(4,['edge'],['wrong'],['outer']))
        with self.assertRaises(ValueError):
            pad_result(g,'GND',vias,spec)

    def test_partial_and_wrong_layer(self):
        s = dict(name='turn',layer=1,polygon_mm=[[0,0],[0,1],[1,1],[1,0]])
        r = sense(s,{'r':(2,box(0,0,1,1))},{(1,'GND'):box(0,0,.5,1)},{})
        self.assertEqual(r['uncovered_mm2'],1)
        self.assertEqual(r['poured_mm2']['GND'],.5)
        self.assertEqual(len(r['flags']),2)
        r = sense(s,{'r':(1,box(0,0,.5,1))},{(1,'GND'):box(2,2,3,3)},{})
        self.assertEqual(r['uncovered_mm2'],.5)
        self.assertTrue(r['flags'])
        r = sense(s,{'r':(1,box(0,0,1,1))},{(1,'GND'):box(2,2,3,3)},{})
        self.assertEqual(r['flags'],[])
        self.assertIn('NO_SAVED_POUR_ON_LAYER',sense(s,{}, {}, {})['flags'])

    def test_array(self):
        self.assertFalse(grid([(0,0),(0,1),(1,0),(1,0)])['regular'])
        self.assertFalse(grid([(0,0),(1,0),(2.1,0)])['regular'])
        self.assertFalse(grid([])['regular'])
        self.assertTrue(grid([(0,0),(0,1),(1,0),(1.0001,1)])['regular'])

    def test_group(self):
        v = {(x,y):(x,y,'GND',.3,.6) for x in range(3) for y in range(2)}
        spec = dict(net='GND',pitch_xy_mm=[1,1],expected_groups=1)
        self.assertEqual(groups(v,spec)['groups_2x2'],1)
        del v[1,1]
        self.assertIn('GROUP_COUNT_MISMATCH',groups(v,spec)['flags'])

    def test_rotated(self):
        c = dict(x=0,y=0,layerId=1,angle=90)
        p = dict(centerX=20,centerY=0,layerId=1,defaultPad=dict(padType='RECT',width=30,height=40))
        self.assertAlmostEqual(pad_outline(c,p).centroid.y,.508)
        c['layerId']=2
        with self.assertRaises(ValueError):
            pad_outline(c,p)

if __name__=='__main__':
    unittest.main()