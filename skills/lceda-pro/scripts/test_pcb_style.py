"""Regression examples. Run with python scripts/test_pcb_style.py."""
import unittest
from collections import defaultdict
from pcb_style import (MM, Rectangle, compact, route_style, free_space, read_pads, pad_hit, check_snapshot, route_review_needed)


def screen(paths, net="SIG", layer=1, cap=False, fill=False):
    rows=defaultdict(dict)
    rows["LAYER"]={1:{"layerId":1,"layerType":"TOP"},2:{"layerId":2,"layerType":"BOTTOM"}}
    if fill:
        rows["FILL"]["f"] = dict(layerId=1,netName=net,fillStyle="SOLID",path=[
            [4/MM,4/MM,"L",6/MM,4/MM,6/MM,6/MM,4/MM,6/MM]])
    for i,(a,b) in enumerate(paths):
        rows["LINE"][str(i)]=dict(startX=a[0]/MM, startY=a[1]/MM, endX=b[0]/MM,
                                  endY=b[1]/MM,width=.2/MM,netName=net,layerId=layer)
    parts,pads = {},{}
    if cap:
        rows["COMPONENT"]["t"]=dict(layerId=1,attrs={"Designator":"C1"},x=5/MM,y=5/MM)
        parts["C1"]=(Rectangle(5,5,4,2),False)
        pads["C1"]=[("VM",1,Rectangle(3.5,5,1,1.5),"RECT"),
                    ("GND",1,Rectangle(6.5,5,1,1.5),"RECT")]
    return route_style(rows,parts,pads,[])


class Review(unittest.TestCase):
    def test_diagonal_can_be_kept(self):
        for distance in (.4,2,8,15):
            r=screen([((0,10),(distance,10+distance))],cap=True)
            self.assertFalse(route_review_needed(r))
            self.assertEqual(r['diagonal_percent'],100)

    def test_other_findings_still_need_review(self):
        r=screen([((0,0),(10,10))],cap=True)
        self.assertIn('long_45',r['counts'])
        self.assertTrue(route_review_needed(r))
        self.assertTrue(route_review_needed(screen([((0,0),(2,0)),((2,0),(2,1))],cap=True)))
        r=screen([((0,0),(8,8))])
        r['incomplete']=['pad_data']
        self.assertTrue(route_review_needed(r))

    def test_corner(self):
        lines=[((0,0),(4,0)),((4,0),(4.5,.5)),((4.5,.5),(4.5,4))]
        self.assertFalse(screen(lines)["findings"])
        self.assertFalse(screen([(end,start) for start,end in lines])["findings"])

    def test_noncorner(self):
        self.assertEqual(screen([((0,0),(.5,.5))])["counts"],{"noncorner_45":1})

    def test_long_split(self):
        self.assertEqual(screen([((0,0),(1,1)),((1,1),(2,2))])["counts"],{"long_45":1})

    def test_t_midspan_and_split(self):
        for lines in [[((0,5),(10,5))],[((0,5),(5,5)),((5,5),(10,5))]]:
            self.assertEqual(screen(lines+[((5,5),(5,9))])["counts"],{"t_branch":1})

    def test_cross(self):
        self.assertEqual(screen([((0,5),(10,5)),((5,1),(5,9))])["counts"],{"cross":1})

    def test_power_branch_context(self):
        result=screen([((0,5),(10,5)),((5,5),(5,9))],"VM",fill=True)
        self.assertEqual(result["node_context"][0]["context"],["solid_fill"])
        self.assertEqual(result["node_context"][0]["code"],"t_branch")
        self.assertNotIn("t_branch",result["counts"])

    def test_cap_offcenter(self):
        self.assertEqual(screen([((5.6,2),(5.6,8))],cap=True)["counts"],{"cap_gap":1})
        self.assertEqual(screen([((5.6,2),(5.6,8))],layer=2,cap=True)["counts"],{})

    def test_exit_vs_cross(self):
        self.assertFalse(screen([((3.5,5),(3.5,2))],"VM",cap=True)["findings"])
        self.assertEqual(screen([((3.5,5),(5.4,5))],"VM",cap=True)["counts"],{"cap_gap":1})

    def test_trace_width(self):
        self.assertEqual(screen([((1,6.05),(9,6.05))],cap=True)["counts"],{"cap_edge":1})

    def test_stale_document(self):
        with self.assertRaises(ValueError):
            read_pads({"document":{"id":"other"}}, "board", (0,0))

    def test_polygon_pad(self):
        shape=["POLYGON",[0,0,"L",100,0,100,100,0,100,0,0]]
        snap={"document":{"id":"d"},"parts":[{"ref":"Q1","pads":[dict(
            number="8",x_mm=1,y_mm=1,layer=1,net="D",shape_mil=shape)]}]}
        pads,issues=read_pads(snap,"d",(0,0))
        self.assertFalse(issues)
        self.assertTrue(pad_hit((1,1),pads["Q1"][0]))
        self.assertFalse(pad_hit((3,1),pads["Q1"][0]))

    def test_moved_component(self):
        snap={"parts":[dict(id="id",ref="C1",layer=1,x_mm=2,y_mm=0,rotation_deg=0)]}
        rows={"COMPONENT":{"id":dict(layerId=1,x=0,y=0,angle=0)}}
        with self.assertRaises(ValueError):
            check_snapshot(snap,rows)

    def test_reserved_union(self):
        free,largest,rect=free_space([(0,0,4,10),(1,1,4,3)],10,10)
        self.assertEqual((free,largest,rect),(60,60,[4,0,10,10]))

    def test_tight_and_space(self):
        items=[dict(ref="U%d"%i,w=3.5,h=3.5,x=x,y=y)
               for i,(x,y) in enumerate([(2.5,2.5),(2.5,7.5),(7.5,2.5),(7.5,7.5)])]
        def layout(w):
            return compact(dict(board=dict(w=w,h=10,edge_band=.5),parts=items))[0]
        self.assertNotIn("sparse_placement",layout(10)["review"])
        self.assertIn("sparse_placement",layout(22)["review"])
        self.assertIn("large_empty_rectangle",layout(22)["review"])
        self.assertIn("edge_space",layout(22)["review"])


if __name__=="__main__":
    unittest.main()
