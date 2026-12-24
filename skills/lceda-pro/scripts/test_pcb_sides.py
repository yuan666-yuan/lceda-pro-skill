import unittest
from collections import defaultdict
from types import SimpleNamespace
import place_check as pc
import place_opt as po
import place_to_cli as cli
from pcb_style import compact
from pcb_connections import inventory


def fixture():
    return dict(board=dict(w=20,h=20), parts=[
        dict(ref="A", x=9,y=9,w=4,h=4,side="top"),
        dict(ref="B", x=9,y=9,w=2,h=2,side="bottom")])


class Placement(unittest.TestCase):
    def errors(self, data):
        got = [x["code"] for x in pc.check(*pc.parse_input(data)) if x["level"]=="ERROR"]
        opt = po.parse(data).clone()
        self.assertEqual(sorted(got), sorted(x[1] for x in po.geometry_violations(opt)))
        return got

    def test_faces(self):
        d = fixture()
        self.assertEqual(self.errors(d), [])
        self.assertEqual(po.metrics(po.parse(d))["side_occupancy"], {"top":.04,"bottom":.01})
        d["parts"][1].pop("side")
        self.assertEqual(self.errors(d), ["OVERLAP"])

    def test_cross_side(self):
        d = fixture()
        d["parts"][0].update(side="both",rot=45)
        self.assertEqual(self.errors(d), ["OVERLAP"])

    def test_keepout(self):
        d = fixture()
        k = dict(name="post",x=8,y=8,w=2,h=2)
        d["keepouts"]=[k]
        self.assertEqual(self.errors(d), ["KEEPOUT"]*2)
        k["side"]="bottom"
        self.assertEqual(self.errors(d), ["KEEPOUT"])
        d["parts"][1]["x"]=15
        self.assertEqual(self.errors(d), [])
        d["parts"][0]["side"]="both"
        self.assertEqual(self.errors(d), ["KEEPOUT"])

    def test_side_error(self):
        for wrong in [dict(side="bot"),dict(side="bottom",layerId=1),dict(side="top",mount_side="bottom")]:
            d = fixture()
            d["parts"][1].update(wrong)
            for parse in (pc.parse_input,po.parse):
                with self.assertRaises(ValueError):
                    parse(d)

    def test_projection(self):
        d = fixture()
        d["keepouts"]=[dict(name="post",x=3,y=3,w=2,h=2,side="bottom")]
        result, _ = compact(d)
        self.assertEqual(result["by_side"]["top"]["unassigned_mm2"],384)
        self.assertEqual(result["by_side"]["bottom"]["unassigned_mm2"],392)
        self.assertEqual(result["unassigned_mm2"],380)

    def test_apart_is_xy(self):
        d = fixture()
        d["rules"]=[dict(type="apart",a="A",b="B",min=1)]
        self.assertEqual(po.metrics(po.parse(d))["rule_errors"],1)
        self.assertIn("CLOSE",[x["code"] for x in pc.check(*pc.parse_input(d))])

    def test_preflight(self):
        js = cli.build_js(fixture(), SimpleNamespace(board_outline=True,offset=(0,0),pcb_uuid=None))
        self.assertIn("EPCB_LayerId.BOTTOM",js)
        self.assertLess(js.index("comp.getState_Layer()"),js.index("pcb_PrimitivePolyline.create"))
        self.assertIn("ok: sameSide &&",js)


class Copper(unittest.TestCase):
    def test_preserve_settings(self):
        r=defaultdict(dict)
        r["RULE"]['["RULE","PLANE","a"]']={"ruleState":"DEFAULT"}
        r["RULE_SELECTOR"]['["RULE_SELECTOR",["NET","n"]]']={"copperValue":{"COPPER":"Copper_1"}}
        r["PAD"]["p"]=dict(connectMode=0,spokeWidth=0)
        r["PAD"]["q"]=dict(connectMode=None,spokeWidth=None)
        r["POUR"]["bound"]={"pourType":{"pourType":"SOLID"}}
        r["POURED"]['["POURED","old"]']={"path":[1]}
        r["POURED"]['["POURED","bound"]']={"pourFill":[]}
        a=inventory({"uuid":"board"},r)
        self.assertFalse(a["pours"][0]["has_saved_shape"])
        self.assertEqual(len(a["orphan_results"]),1)
        self.assertEqual(a["selectors"][0]["copperValue"]["COPPER"],"Copper_1")
        self.assertEqual(a["board_pad_settings"],[dict(kind="PAD",id="p",fields=r["PAD"]["p"])])

    def test_copper_layer_mapping(self):
        r=defaultdict(dict)
        r["LAYER"]['["LAYER",22]']=dict(layerType="BOTTOM")
        r["COMPONENT"]=dict(a={"layerId":22},b={"layerId":99})
        a=inventory({"uuid":"board"},r)
        self.assertEqual(a["parts"],dict(top=0,bottom=1,unknown=1))


if __name__=="__main__":
    unittest.main()
