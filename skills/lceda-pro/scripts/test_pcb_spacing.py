import unittest
import re
from collections import defaultdict
from pcb_spacing import measure,scan


class Spacing(unittest.TestCase):
    a=((0,0),(100,0),4)
    b=((120,12),(50,12),4)

    def test_boundary(self):
        result=measure(self.a,self.b)
        self.assertFalse(result["below_3w"])
        self.assertEqual(result["gap_mil"],8)
        self.assertEqual(result["overlap_mm"],1.27)
        self.assertTrue(measure(self.a,self.b,"gap")["below_3w"])

    def test_mixed(self):
        wide=(self.b[0],self.b[1],6)
        self.assertEqual(measure(self.a,wide)["target_gap_mil"],13)
        self.assertEqual(measure(self.a,wide,basis="subject")["target_gap_mil"],7)

    def test_axis(self):
        self.assertIsNone(measure(self.a,((101,1),(110,1),5)))
        self.assertIsNone(measure(self.a,((0,1),(110,3),5)))
        self.assertAlmostEqual(measure(((0,0),(10,10),3),((0,5),(10,15),3))["center_mil"],3.53553)

    def test_scope(self):
        r=defaultdict(dict)
        for layer in (1,2):
            r["LAYER"][layer]=dict(layerId=layer,layerType="TOP" if layer==1 else "BOTTOM")
        for i,(name,y,z) in enumerate([("P",0,1),("N",8,1),("X",11,1),("Y",5,2)]):
            r["LINE"][str(i)]=dict(netName=name,layerId=z,startX=0,startY=y,endX=20,endY=y,width=4)
        res=scan(r,re.compile("^P$"),re.compile("."),pairs=[["P","N"]])
        self.assertEqual(res["below_count"],1)
        self.assertEqual(len(res["paired_review"]),1)
        self.assertEqual(res["segments"][0]["nets"],["P","X"])
