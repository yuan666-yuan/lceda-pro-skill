"""Small offline regression checks, no example projects required."""
from collections import defaultdict
import unittest

from pcb_geometry import layer_map
from pcb_net_profile import compare_pair, profile


class NetProfileTests(unittest.TestCase):
    def setUp(self):
        self.r = defaultdict(dict)
        self.r["LAYER"] = {
            '["LAYER",1]': {"layerType": "TOP", "layerName": "Top"},
            '["LAYER",2]': {"layerId": 2, "layerType": "BOTTOM", "layerName": "Bottom"},
            '["LAYER",16]': {"layerType": "SIGNAL", "use": False}
        }
        for i, (n, layer, length) in enumerate([("P", 1, 120), ("P", 16, 500), ("N", 2, 200),
                                               ("P2", 2, 80), ("P", 3, 900)]):
            self.r["LINE"][str(i)] = dict(netName=n, layerId=layer, width=4,
                                          startX=0, startY=0, endX=length, endY=0)
        self.r["VIA"]["v1"] = dict(netName="P", holeDiameter=10, viaDiameter=18)
        self.r["FILL"]["f"] = dict(layerId=1, netName="VBAT")
        self.r["ATTR"]["ref"] = dict(parentId="c", key="Designator", value="U1")
        self.r["PAD_NET"]['["PAD_NET","c","G2","p1"]'] = dict(padNet="P")
        self.r["NET"]['["NET","P"]'] = dict(differentialName="DP", equalLengthGroupName="LANE")
        self.r["RULE_SELECTOR"]['["RULE_SELECTOR",["DIFF_PAIR","DP"]]'] = dict(ruleKeyValue={"DIFFER_ENTAIL": "diff"})
        self.report = profile(dict(uuid="board"), self.r)

    def test_layer_keys_and_exclusions(self):
        self.assertEqual(set(layer_map(self.r)), {1, 2})
        self.assertEqual(self.report["named_line_count"], 3)
        self.assertEqual(self.report["nets"]["P"]["line_mm"], 3.048)
        self.assertEqual(self.report["nets"]["VBAT"]["other_copper_objects"], {"FILL": 1})

    def test_pin_and_rule(self):
        p = self.report["nets"]["P"]
        self.assertEqual(p["pins"], ["U1.G2"])
        self.assertEqual(p["group"], "LANE")
        self.assertEqual(p["pair_selector"], {"DIFFER_ENTAIL": "diff"})

    def test_pair_requires_sections(self):
        result = compare_pair(self.report, "P,P2", "N")
        self.assertEqual(result["p_minus_n_mm"], 0)
        self.assertEqual(result["via_counts"], [1, 0])
        for bad in ["P,P", "missing", "VBAT", "P,N"]:
            with self.assertRaises(ValueError):
                compare_pair(self.report, bad, "N")


if __name__ == "__main__":
    unittest.main()
