from collections import defaultdict
import math
import unittest

from pcb_net_profile import profile, compare_pair
from pcb_finish import arc_geometry, finish_report


class FinishTests(unittest.TestCase):
    def setUp(self):
        self.r = defaultdict(dict)
        self.r['LAYER']['["LAYER",1]'] = dict(layerType='TOP',layerName='T')
        self.r['NET']['["NET","A"]'] = dict(specialColor='#ff00ff')
        self.r['LINE']['l1'] = dict(netName='A',startX=0,startY=0,endX=10,endY=0,width=4,layerId=1)
        self.r['ARC']['q'] = dict(netName='B',startX=0,startY=10,endX=10,endY=0,width=4,layerId=1,angle=-90)
        self.r['TEARDROP']['t'] = dict(netName='A',layerId=1,path=[0,0,'ARC',30,1,2],refs=['l1'])
        self.r['VIA']['v'] = dict(netName='A',holeDiameter=10,viaDiameter=20)
        self.r['TEARDROP']['u'] = dict(netName='A',layerId=1,path=[1,2],refs=['l1','v'])

    def test_scope(self):
        self.r['ARC']['silk']=dict(self.r['ARC']['q'],layerId=3)
        f=finish_report(self.r)
        self.assertEqual(f['net_colors'],{'#FF00FF':['A']})
        self.assertEqual(f['teardrop_refs'],{'LINE+VIA':1,'line_only':1})
        self.assertEqual(f['teardrops_with_arc_command'],1)
        self.assertEqual(len(f['native_copper_arcs']),1)
        self.assertEqual(f['line_style']['axis_percent'],100)

    def test_pair(self):
        p=profile({'uuid':'board'},self.r)
        vals=compare_pair(p,'A','B')
        self.assertEqual(vals['p_line_mm'],.254)
        self.assertEqual(vals['n_line_mm'],0)
        self.assertAlmostEqual(vals['n_line_plus_arc_mm'],math.pi*.127,places=6)
        self.assertEqual(p['nets']['A']['teardrops'],2)

    def test_invalid(self):
        a=self.r['ARC']['q']
        for ang in [None,0,-360,400]:
            self.assertIsNone(arc_geometry(dict(a,angle=ang)))
        a['angle']=0
        p=profile({'uuid':'board'},self.r)
        self.assertEqual(p['nets']['B']['unmeasured_arcs'],1)
        self.assertRaises(ValueError,compare_pair,p,'A','B')

    def test_major(self):
        radius,length=arc_geometry(dict(self.r['ARC']['q'],angle=270))
        self.assertAlmostEqual(radius,.254)
        self.assertAlmostEqual(length,1.5*math.pi*.254)
