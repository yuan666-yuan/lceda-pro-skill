"""Tests for RT-13 on generated paths and saved PCB records. No editor access."""
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from pcb_route_gate import changes, check_lines, inspect_file


def line(a, b, layer=1, net='D', w=.15):
    return dict(netName=net,layerId=layer,width=w,startX=a[0],startY=a[1],endX=b[0],endY=b[1])


def report(*items):
    return check_lines({str(i):q for i,q in enumerate(items)},scale=1)


class Gate(unittest.TestCase):
    def test_axis_and_chamfer(self):
        self.assertEqual(report(line((0,0),(10,0)),line((10,0),(10.4,.4)),
                                line((10.4,.4),(10.4,5)))['status'],'NO_FLAGS_IN_SCOPE')

    def test_reporting_level_and_not_projection(self):
        a=math.sqrt(2)
        self.assertEqual(report(line((0,0),(a,a)))['diagonal_count'],1)
        self.assertEqual(report(line((0,0),(1.41,1.41)))['diagonal_count'],0)

    def test_width_branch_and_reversed_endpoints(self):
        for sign in (1,-1):
            result=report(line((2,2*sign),(1,sign),w=.22),
                          line((1,sign),(0,0)),line((1,sign),(3,sign)))
            self.assertEqual(result['diagonal_count'],1)
            self.assertEqual(set(result['findings'][0]['line_ids']),{'0','1'})

    def test_fragmented_stair(self):
        result=report(line((0,0),(.8,.8)),line((.8,.8),(.9,.8)),
                      line((.9,.8),(.98,.8)),line((.98,.8),(1.78,1.6)))
        self.assertEqual(result['findings'][0]['code'],'stair_diagonal')
        self.assertEqual(len(result['findings'][0]['jog_ids']),2)

    def test_separate_nets_layers_and_corners(self):
        a=line((0,0),(1,1))
        for b in (line((1,1),(2,2),layer=2),line((1,1),(2,2),net='B'),
                  line((1,1),(2,0)),line((1.01,1.01),(2,2))):
            self.assertEqual(report(a,b)['diagonal_count'],0)
        self.assertEqual(report(a,line((1,1),(1.6,1)),line((1.6,1),(2.6,2)))['diagonal_count'],0)

    def test_multiple_independent_jogs(self):
        self.assertEqual(report(line((0,0),(.5,.5)),line((.5,.5),(.5,.7)),
                                line((.5,.7),(1,1.2)),line((1,1.2),(1.1,1.2)),
                                line((1.1,1.2),(1.6,1.7)))['diagonal_count'],1)

    def test_off_angle(self):
        self.assertEqual(report(line((0,0),(3,2.9)))['status'],'ADVISORY')
        self.assertEqual(report(line((0,0),(4,.2)))['status'],'ADVISORY')

    def test_baseline(self):
        a={'COMPONENT':{'u':{'x':1}},'RULE':{'via':4}}
        self.assertEqual(changes(a,dict(a,LINE={'d':line((0,0),(1,1))})),[])
        self.assertEqual(changes(a,dict(a,RULE={'via':0})),['RULE'])
        self.assertIn('COMPONENT_PLACEMENT',changes(a,dict(a,COMPONENT={'u':{'x':0}})))

    def test_long_bundle_has_no_length_cap(self):
        r=report(line((0,0),(12,12)),line((0,1),(12,13),net='B'))
        self.assertEqual((r['status'],r['diagonal_count'],r['blocked']),('ADVISORY',2,0))
        self.assertEqual(r['threshold_role'],'report_only')

    def test_baseline_supersedes_advisory(self):
        from unittest.mock import patch
        from pcb_route_gate import inspect_file
        p=Path('same-board.epro2')
        board={'COMPONENT':{},'RULE':{'clearance':4}}
        rows={'1':line((0,0),(12,12))}
        with patch('pcb_route_gate.read_input',side_effect=[
                ('abc',rows,1,board),('abc',rows,1,{'COMPONENT':{},'RULE':{'clearance':0}})]):
            result=inspect_file(p,before=p)
        self.assertEqual(result['status'],'BLOCK')
        self.assertEqual(result['changed_sections'],['RULE'])
        self.assertEqual(result['blocked'],1)
        self.assertEqual(result['diagonal_count'],1)

    def test_cli_advisories_and_invalid_data(self):
        with TemporaryDirectory() as tmp:
            p=Path(tmp)/'plan.json'
            cmd=[sys.executable,str(Path(__file__).with_name('pcb_route_gate.py')),str(p)]
            row=dict(net='N',layer=1,start_mm=[0,0],end_mm=[2,2],width_mm=.12)
            for data,code in [({'unit':'mm','lines':[row]},0),
                              ({'unit':'mm','lines':[dict(row,end_mm=[4,0])]},0),
                              ({'unit':'mil','lines':[row]},2),
                              ({'unit':'mm','lines':[dict(row,layer=11)]},2),
                              ({'unit':'mm','lines':[dict(row,width_mm=0)]},2),
                              ({'unit':'mm','lines':[]},2)]:
                p.write_text(json.dumps(data),encoding='utf8')
                run=subprocess.run(cmd,capture_output=True)
                self.assertEqual(run.returncode,code,run.stderr)
            p.write_text(json.dumps({'ok':False}),encoding='utf8')
            with self.assertRaises(ValueError):
                inspect_file(p)


if __name__=='__main__':
    unittest.main()

