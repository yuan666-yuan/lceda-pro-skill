from collections import defaultdict
from pcb_finish import power_review
from pathlib import Path
import unittest
from tempfile import TemporaryDirectory

class PowerFinish(unittest.TestCase):
    def test_boundaries(self):
        r=defaultdict(dict)
        for k,p in enumerate(([0,0,'L',3,3,5,3,0,0],['R',0,10,10,10,0,0],['R',0,10,10,10,0,2],
                              [1,0,'ARC',90,0,1,'L',1,0])):
            r['FILL'][k]=dict(layerId=1,path=[p])
        r['FILL']['mask']=dict(layerId=5,path=[[0,0,'ARC',90,3,3]])
        r['POUR']['bot']=dict(layerId=2,path=[[0,0,'ARC',90,3,3]])
        r['REGION']['s']=dict(regionType='PROHIBIT',layerId=1,prohibitType=['COPPER'])
        r['REGION']['x']=dict(regionType='PROHIBIT',layerId=1,prohibitType=['COMPONENT'])
        r['LINE']['l']=dict(layerId=1,netName='VIN')
        data=power_review(r,{1,2})
        self.assertEqual(data['copper_boundaries']['FILL'],{'count':4,'with_curve_commands':2})
        self.assertEqual(data['copper_boundaries']['POUR']['with_curve_commands'],1)
        self.assertEqual([m['id'] for m in data['keepouts_to_review']],['s'])
        self.assertTrue(data['check_missing_teardrops'])
        r['POUR']['top']=dict(layerId=1)
        r['TEARDROP']['d']=dict(layerId=1)
        self.assertEqual(power_review(r,{1,2})['keepouts_to_review'],[])
        self.assertFalse(power_review(r,{1,2})['check_missing_teardrops'])

    def test_stream(self):
        try:
            from pcb_charger_review import footprint_pads
        except (ImportError,SystemExit):
            self.skipTest('Shapely required')
        with TemporaryDirectory() as td:
            f=Path(td)/'x.epcb2'
            f.write_bytes(b'{"type":"DOCHEAD"}||{"docType":"FOOTPRINT","uuid":"s"}|\n'
                          b'{"type":"PAD","id":"e1"}||{"num":"5"}|\n'
                          b'{"type":"DOCHEAD"}||{"docType":"PCB","uuid":"b"}|\n'
                          b'{"type":"PAD","id":"e1"}||{"num":"1"}|\n')
            self.assertEqual(footprint_pads(f,{'s'})['s']['e1']['num'],'5')

