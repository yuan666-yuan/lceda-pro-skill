import unittest
from collections import defaultdict
try:
    import shapely
except ImportError:
    raise unittest.SkipTest("Requires Shapely 2.x")
from pcb_pour_keepout import inspect, shape, MM
from pcb_route_gate import changes


def sample():
    z=defaultdict(dict)
    z['ATTR']['a']=dict(key='Designator',value='L2',parentId='c')
    z['COMPONENT']['c']=dict(x=0,y=0,angle=0,layerId=2)
    for l,kind in [(1,'TOP'),(2,'BOTTOM')]:
        z['LAYER'][str(l)]=dict(layerId=l,layerType=kind)
    z['POUR']['p']=dict(layerId=2,netName='GND')
    z['POURED']['["POURED","p"]']=dict(pourFill=[dict(id='f',fill=True,strokeWidth=0,
        path=[['R',-10,10,20,20,0,0],['R',-2,1,4,2,0,0]])])
    z['REGION']['r']=dict(layerId=2,regionType='PROHIBIT',prohibitType=['COPPER'],
                          path=[['R',-20,10,40,20,0,0]])
    return z,dict(poured_mm_per_unit=10*MM,targets=[dict(ref='L2',body_mm=[40*MM,20*MM])])


class Tests(unittest.TestCase):
    def test_mounting_side_and_hole(self):
        z,p=sample()
        r=inspect(z,p)
        self.assertEqual(r['status'],'NO_FLAGS_IN_SCOPE')
        self.assertEqual(r['targets'][0]['poured_mm2']['GND'],0)
        z['REGION']['r']['layerId']=1
        self.assertEqual(inspect(z,p)['status'],'BLOCK')

    def test_constraint_not_prohibit(self):
        z,p=sample()
        z['REGION']['r']['regionType']='CONSTRAINT'
        self.assertEqual(inspect(z,p)['status'],'BLOCK')
        z['REGION']['r'].update(regionType='PROHIBIT',prohibitType=['COMPONENT'])
        self.assertEqual(inspect(z,p)['status'],'BLOCK')

    def test_wrong_zone_and_rotated_body(self):
        z,p=sample()
        z['COMPONENT']['c']['angle']=-90
        self.assertIn('MISSING_OR_PARTIAL_REGION',inspect(z,p)['targets'][0]['flags'])
        z['REGION']['r']['path']=[['R',10,20,40,20,-90,0]]
        z['POURED']['["POURED","p"]']['pourFill'][0]['path'][1]=['R',1,2,4,2,-90,0]
        self.assertEqual(inspect(z,p)['status'],'NO_FLAGS_IN_SCOPE')

    def test_center_only_fails(self):
        z,p=sample()
        z['REGION']['r']['path']=[['R',-5,5,10,10,0,0]]
        self.assertTrue(inspect(z,p)['targets'][0]['uncovered_mm2']>0)

    def test_actual_pour_in_region(self):
        z,p=sample()
        z['POURED']['["POURED","p"]']['pourFill'][0]['path'].pop()
        r=inspect(z,p)
        self.assertEqual(r['status'],'BLOCK')
        self.assertIn('POURED_UNDER_BODY',r['targets'][0]['flags'])
        self.assertTrue(r['region_pour_overlaps'])

    def test_multiple_regions_and_fixed_fill(self):
        z,p=sample()
        z['REGION']['r']['path'][0][3]=20
        z['REGION']['s']=dict(z['REGION']['r'],path=[['R',0,10,20,20,0,0]])
        z['FILL']['f']=dict(layerId=2,fillStyle='SOLID',netName='SW',path=[['R',0,3,3,6,0,0]])
        r=inspect(z,p)
        self.assertEqual(r['status'],'NO_FLAGS_IN_SCOPE')
        self.assertEqual(r['targets'][0]['fixed_fill_for_review'][0]['net'],'SW')

    def test_stale_and_missing(self):
        z,p=sample()
        z['POURED']['["POURED","old"]']=z['POURED'].pop('["POURED","p"]')
        r=inspect(z,p)
        self.assertEqual(r['status'],'REVIEW')
        self.assertEqual(len(r['ignored_unmatched_poured']),1)

    def test_keep_existing(self):
        z,p=sample()
        self.assertIn('REGION',changes(z,dict(z,REGION={})))
        self.assertIn('REGION',changes(z,dict(z,REGION={'r':dict(z['REGION']['r'],layerId=1)})))
        self.assertNotIn('REGION',changes(z,dict(z,REGION=dict(z['REGION'],new={}))))

    def test_bad_geometry(self):
        z,p=sample()
        p['targets'][0]['ref']='L9'
        with self.assertRaises(ValueError):
            inspect(z,p)
        with self.assertRaises(ValueError):
            shape([['R',0,1,1,1,0,1]],1)

    def test_arc(self):
        import math
        disc=shape([[1,0,'ARC',180,-1,0,'ARC',180,1,0]],1)
        self.assertAlmostEqual(disc.area,math.pi,2)


if __name__=='__main__':
    unittest.main()

