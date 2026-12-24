import math
import unittest
from collections import defaultdict
from pcb_trace import position,trace


class TraceTests(unittest.TestCase):
    def setUp(self):
        self.p = {"A.1":[("N",1,(0,0),1)],"B.2":[("N",1,(20,0),1)]}
        self.r = defaultdict(dict)
        self.r["LAYER"]={"t":dict(layerType="TOP",layerId=1),"b":dict(layerType="BOTTOM",layerId=2)}
        self.r["LINE"]["a"]=self.seg(0,10)
        self.r["ARC"]["b"]=dict(self.seg(10,20),angle=-180)

    def seg(self,a,b,layer=1):
        return dict(startX=a,endX=b,startY=0,endY=0,layerId=layer,width=2,netName="N")

    def runpath(self):
        return trace(self.r,self.p,"A.1","B.2")

    def test_offset_mirror(self):
        x,y=position(dict(x=5,y=7,angle=90,layerId=2),dict(centerX=9,centerY=8),dict(originX=5,originY=2))
        self.assertAlmostEqual(x,11)
        self.assertAlmostEqual(y,11)

    def test_length(self):
        self.assertAlmostEqual(self.runpath()["planar_mm"],.0254*(10+5*math.pi),places=6)

    def test_branch(self):
        self.r["LINE"]["c"]=self.seg(10,14)
        self.assertEqual(self.runpath()["status"],"BRANCH")

    def test_gap(self):
        self.r["LINE"]["a"]["endX"]=9.99
        self.assertEqual(self.runpath()["status"],"ENDPOINT_GAP")

    def test_separate_same_net(self):
        self.r["LINE"]["other"]=self.seg(100,150)
        self.assertEqual(self.runpath()["unused_tracks"],1)

    def test_via(self):
        self.r["ARC"]["b"]["layerId"]=2
        self.p["B.2"]=[("N",2,(20,0),1)]
        self.assertEqual(self.runpath()["status"],"ENDPOINT_GAP")
        self.r["VIA"]["v"]=dict(centerX=10,centerY=0,netName="N")
        self.assertEqual(self.runpath()["layers"],[1,2])

    def test_via_in_pad(self):
        self.p["A.1"]=[("N",2,(0,0),1)]
        self.r["VIA"]["v"]=dict(centerX=0,centerY=0,netName="N")
        self.assertEqual(self.runpath()["vias"][0]["id"],"v")
        self.assertEqual(self.runpath()["layers"],[2,1])

    def test_mismatch(self):
        self.p["A.1"]=[("P",1,(0,0),1)]
        with self.assertRaises(ValueError):
            self.runpath()

    def test_ambiguous(self):
        self.p["A.1"]*=2
        with self.assertRaises(ValueError):
            self.runpath()

    def test_unsupported_arc(self):
        self.r["ARC"]["b"]["angle"]=0
        self.assertEqual(self.runpath()["invalid_arcs"],["b"])
        self.assertNotEqual(self.runpath()["status"],"CANDIDATE")
