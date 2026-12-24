import unittest
from pcb_kelvin import audit


def net(pins,layer=1,vias=0):
    return dict(pins=pins.split(),line_mm=1,via_count=vias,arc_mm=0,unmeasured_arcs=0,
                by_layer_width=[dict(layer=layer)] if layer else [],other_copper_objects={},teardrops=0)


class Kelvin(unittest.TestCase):
    def setUp(self):
        self.n={"a":net("R.1 U.1"),"b":net("R.2 U.2")}
        self.p="R.1/U.1"
        self.m="R.2/U.2"

    def test_no_auto_pass(self):
        self.assertEqual(audit(self.n,self.p,self.m,True)["status"],"REVIEW")

    def test_asymmetric(self):
        self.n["b"]=net("R.2 U.2 C.1",2,1)
        f=audit(self.n,self.p,self.m,True)["flags"]
        for flag in ("CHECK_SINGLE_LAYER_REQUIREMENT","LAYER_OR_VIA_ASYMMETRY","MINUS/b/OTHER_PINS"):
            self.assertIn(flag,f)

    def test_two_vias_each(self):
        for n in self.n.values():
            n["via_count"]=2
        self.assertIn("CHECK_SINGLE_LAYER_REQUIREMENT",audit(self.n,self.p,self.m,True)["flags"])

    def test_segments(self):
        self.n.update(a=net("R.1 F.1"),x=net("F.2 U.1"))
        self.assertEqual(len(audit(self.n,"R.1/F.1,F.2/U.1",self.m)["plus"]),2)

    def test_bad_map(self):
        for s in ["R.1/U.2","R.1/X.1",self.m,"R.1/U.1,R.2/U.2","R.1/R.1"]:
            with self.assertRaises(ValueError):
                audit(self.n,s,self.m)

    def test_pour(self):
        self.n["b"]=net("R.2 U.2",None)
        self.n["b"]["other_copper_objects"]={"POUR":1}
        f=audit(self.n,self.p,self.m)["flags"]
        self.assertIn("MINUS/b/OTHER_COPPER",f)
        self.assertIn("MINUS/b/NO_LINE",f)


if __name__=="__main__":
    unittest.main()
