import unittest
from collections import defaultdict
from pcb_delivery_review import audit


def sample():
    z=defaultdict(dict)
    z["LAYER"]["a"]=dict(layerType="TOP",layerId=1)
    z["LAYER"]["b"]=dict(layerType="BOTTOM",layerId=2)
    z["LINE"]["p"]=dict(netName="DP",layerId=1,width=6,startX=0,startY=0,endX=80,endY=0)
    z["LINE"]["m"]=dict(z["LINE"]["p"],netName="DM",startY=20,endY=20)
    z["VIA"]["v"]=dict(netName="DP",centerX=0,centerY=0)
    z["TEARDROP"]["t"]=dict(netName="DP",layerId=1,refs=["p","v"],path=[1,2,"L",2,4,1,5,1,2])
    return z


class Delivery(unittest.TestCase):
    def test_primary_zero(self):
        z=sample()
        z["TEARDROP"].clear()
        self.assertEqual(audit(z)["status"],"BLOCK")

    def test_via_only(self):
        self.assertIn("NO_CONFIRMED_PAD_REFS_CHECK_PAD_COVERAGE",audit(sample())["review"])

    def test_same_count_different_path(self):
        z=sample()
        z["TEARDROP"]["t"]["path"][0]=1.3
        self.assertEqual(audit(z,sample())["status"],"BLOCK")

    def test_id_and_ref_order_irrelevant(self):
        z=sample()
        z["TEARDROP"]["u"]=z["TEARDROP"].pop("t")
        z["TEARDROP"]["u"]["refs"].reverse()
        self.assertFalse(audit(z,sample())["blocks"])

    def test_pairs(self):
        z=sample()
        z["LINE"]["m"]["endY"]=30
        r=audit(z,pairs=[("DP","DM")])["pairs"][0]
        self.assertIn("DIFFERENT_VIA_COUNTS",r["review"])
        self.assertIn("CHECK_ASYMMETRIC_DROPS",r["review"])
        self.assertTrue(r["nets"]["DM"]["layers"][1]["off_grid"])

    def test_cluster(self):
        try:
            import shapely
        except ImportError:
            self.skipTest("Requires Shapely")
        pins={"Q.1":[("DP",1,(0,0),2)],"R.1":[("DP",1,(1,1),2)]}
        z=sample()
        def check():
            return audit(z,groups=[list(pins)],pins=pins)["clusters"][0]["single_solid_covers_centers"]
        self.assertFalse(check())
        z["FILL"]["f"]=dict(netName="DP",layerId=1,fillStyle="SOLID",path=[["R",-1,2,4,4,0,0]])
        self.assertTrue(check())
        pins["R.1"]=[("DM",1,(1,1),2)]
        with self.assertRaises(ValueError):
            check()

    def test_offset_and_return(self):
        z=sample()
        pts=[(0,0),(10,0),(15,5),(30,5),(35,0),(60,0)]
        for i,(a,b) in enumerate(zip(pts,pts[1:])):
            z["LINE"]["p" if not i else str(i)]=dict(netName="DP",layerId=1,width=6,
                startX=a[0],startY=a[1],endX=b[0],endY=b[1])
        seg=audit(z,pairs=[("DP","DM")])["pairs"][0]["nets"]["DP"]["layers"][1]
        self.assertEqual(len(seg["out_and_back"]),1)
        self.assertAlmostEqual(seg["out_and_back"][0]["offset_mm"],.127)
