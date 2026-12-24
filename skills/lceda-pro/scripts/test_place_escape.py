import unittest
import place_opt
from place_rats import compare, crossing
from place_fanout import screen, select


def snapshot(lines):
    parts, items = [], []
    for i,(net,a,b) in enumerate(lines):
        item = dict(net=net)
        for label,point in zip(("start","end"), (a,b)):
            x,y = point
            ref = label+str(i)
            pad = dict(id=ref,number=str(i),net=net,x_mm=x,y_mm=y)
            parts.append(dict(ref=ref,x_mm=x,y_mm=y,pads=[pad]))
            item[label+"Id"] = ref
            item[label] = dict(x=x/.0254,y=y/.0254)
        items.append(item)
    return dict(parts=parts), dict(items=items,hasMore=False,total=len(items))


class EscapeTests(unittest.TestCase):
    def setUp(self):
        self.rules = dict(diameter=.61,drill=.305,width=.127,extra=.01,
                          via_pad=.152,hole_pad=.176,trace_pad=.152,
                          via_via=.152,hole_hole=.3,trace_via=.152,
                          trace_trace=.102,hole_trace=.176,hole_via=.176)
        self.pads = [dict(id=str(i),side="top",box=[i*.4,0,i*.4+.2,.66],out="N")
                     for i in range(3)]
        self.a = snapshot([("A",(0,0),(2,2)),("B",(0,1),(0,2))])
        self.b = snapshot([("A",(0,0),(2,2)),("B",(0,2),(2,0))])

    def test_diagonal(self):
        self.assertTrue(place_opt._segment_hits((0,0,2,2),(0,2,2,0)))
        self.assertEqual(crossing((1,0),(1,2),(0,1),(2,1)),(1,1))
        for p,q in [((1,1),(2,2)), ((0,0),(0,2)), ((1,1),(1,1)), ((1,1),(2,0))]:
            self.assertIsNone(crossing((0,0),(2,2),p,q))

    def test_near_endpoint(self):
        self.assertIsNone(crossing((0,0),(1,1),(1,0),(1-1e-14,2)))
        self.assertIsNotNone(crossing((0,0),(1,1),(1,0),(1-1e-5,2)))

    def test_same_axis_after_unit_conversion(self):
        s = snapshot([("A",(34.2,36.45),(34.2,38.30)),("B",(34.2,35.05),(34.2,39.70))])
        s[1]["items"][0]["start"]["x"] += 1e-12
        s[1]["items"][1]["end"]["x"] += 1e-12
        self.assertEqual(compare(s,s)["before"]["pairs"],[])

    def test_comparison(self):
        r = compare(self.a,self.b,"start0",1.5,{"B"})
        self.assertEqual(r["regressions"],["all.crossings","all.local"])
        self.assertEqual(compare(self.b,self.a)["g2"],"TRIAL_REQUIRED")
        self.b[1]["items"][0]["start"]["x"] = 20
        with self.assertRaises(ValueError):
            compare(self.a,self.b)

    def test_same_net_and_pagination(self):
        s = snapshot([("A",(0,0),(2,2)),("A",(0,2),(2,0))])
        self.assertEqual(compare(s,s)["before"]["pairs"],[])
        with self.assertRaises(ValueError):
            compare(self.a,s)
        self.a[1]["hasMore"] = True
        with self.assertRaises(ValueError):
            compare(self.a,self.b)

    def test_conflicts(self):
        r = screen(dict(rules=self.rules,pads=self.pads))
        self.assertEqual(r["capacity"],2)
        self.assertEqual(r["example"],["0","2"])
        self.assertEqual(len(r["individually_clear"]),3)
        self.assertEqual(len(select("abc",[("a","b"),("b","c"),("a","c")])),1)

    def test_bottom_pad_and_drill(self):
        self.pads.append(dict(id="back",side="bottom",box=[-1,1.32,2,2]))
        self.assertEqual(screen(dict(rules=self.rules,pads=self.pads))["capacity"],0)
        self.rules["hole_hole"] = .60
        self.assertEqual(screen(dict(rules=self.rules,pads=self.pads[:-1]))["capacity"],1)
        self.rules["drill"] = .8
        with self.assertRaises(ValueError):
            screen(dict(rules=self.rules,pads=self.pads))

    def test_shared_site(self):
        self.pads = self.pads[:1]+[dict(id="B",side="bottom",out="S",box=[0,1.594,.2,2.254])]
        r=screen(dict(rules=self.rules,pads=self.pads))
        self.assertEqual(len(r["individually_clear"]),2)
        self.assertEqual(r["capacity"],1)


if __name__ == "__main__":
    unittest.main()
