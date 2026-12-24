import unittest
from collections import defaultdict
try:
    import shapely
except ImportError:
    raise unittest.SkipTest('Requires Shapely 2.x')
from pcb_power_routing import inspect, MM


def example():
    z = defaultdict(dict)
    for l, role in [(1, 'TOP'), (2, 'BOTTOM'), (16, 'SIGNAL'), (15, 'PLANE')]:
        z['LAYER'][str(l)] = dict(layerId=l, layerType=role)
    z['ATTR']['a'] = dict(key='Designator', parentId='c', value='U3')
    z['COMPONENT']['c'] = dict(x=0, y=0, angle=90, layerId=1)
    plan = dict(pcb_id='board', targets=[dict(ref='U3', body_mm=[2, 1], layers=[1])],
                power_layers=[dict(layer=16, net='VDD', required_mm=[[['R',-2,2,4,4,0,0]]])],
                poured_mm_per_unit=MM)
    p = [['R',-100,100,200,200,0,0]]
    z['POUR']['p'] = dict(layerId=16, netName='VDD', path=p)
    z['POURED']['["POURED","p"]'] = dict(pourFill=[dict(path=p, fill=True)])
    return z, plan


def row(layer=2, net='HG', y=0):
    return dict(startX=-100, endX=100, startY=y, endY=y, width=6, layerId=layer, netName=net)


class PowerRouting(unittest.TestCase):
    def test_full_supply_and_no_tracks(self):
        z, p = example()
        self.assertEqual(inspect(z, p)['status'], 'NO_FLAGS_IN_SCOPE')

    def test_all_layers_rotation_and_same_net(self):
        z, p = example()
        for l in [1, 2, 15, 16]:
            z['LINE']['a'] = row(l, 'VDD')
            hit = inspect(z, p)['blocks'][0]
            self.assertEqual(hit['inside_mm'], 1)
            self.assertEqual(hit['layer'], l)

    def test_edge_and_round_end(self):
        z, p = example()
        z['LINE']['a'] = row(y=41)
        self.assertTrue(inspect(z, p)['blocks'][0]['edge_only'])
        z['LINE']['a'] = dict(row(), endX=-21)
        self.assertTrue(inspect(z, p)['blocks'][0]['edge_only'])
        z['LINE']['a'] = row(y=44)
        self.assertFalse(inspect(z, p)['blocks'])

    def test_arc_and_unknown(self):
        z, p = example()
        z['ARC']['a'] = dict(row(y=100), angle=180)
        self.assertTrue(inspect(z, p)['blocks'])
        z['ARC']['a']['angle'] = -180
        self.assertFalse(inspect(z, p)['blocks'])
        z['CARC']['x'] = row()
        self.assertEqual(inspect(z, p)['status'], 'REVIEW')

    def test_poly_and_disabled_layer(self):
        z, p = example()
        z['POLY']['xy'] = dict(layerId=2, width=6, path=[-80,0,'L',80,0])
        self.assertEqual(inspect(z,p)['status'], 'BLOCK')
        z['LAYER']['16']['use'] = False
        with self.assertRaises(ValueError):
            inspect(z, p)

    def test_assigned_signal_and_ordinary_layer(self):
        z, p = example()
        z['LINE']['a'] = row(16, 'VBUS_I', 60)
        self.assertEqual(inspect(z, p)['blocks'][0]['code'], 'FOREIGN_SUPPLY_TRACE')
        z['LINE']['a']['netName'] = 'VDD'
        self.assertEqual(inspect(z, p)['status'], 'REVIEW')
        p['power_layers'] = []
        self.assertEqual(inspect(z, p)['status'], 'NO_FLAGS_IN_SCOPE')

    def test_partial_and_missing_copper(self):
        z, p = example()
        z['POUR']['p']['path'] = [['R',-50,100,100,200,0,0]]
        self.assertEqual(inspect(z, p)['blocks'][0]['code'], 'PARTIAL_SUPPLY_OUTLINE')
        z, p = example()
        z['POURED']['["POURED","old"]'] = z['POURED'].pop('["POURED","p"]')
        self.assertEqual(inspect(z, p)['status'], 'REVIEW')

    def test_candidate_and_style(self):
        z, p = example()
        c = dict(unit='mm', pcb_id='board', lines=[
            dict(layer=2, net='LG', width_mm=.2, start_mm=[-2,2], end_mm=[2,2.2])])
        r = inspect(z, p, c)
        self.assertEqual(len(r['style_advisory']), 1)
        self.assertEqual(r['status'], 'NO_FLAGS_IN_SCOPE')
        c['lines'][0]['layer'] = 16
        self.assertEqual(inspect(z, p, c)['status'], 'BLOCK')
        c['pcb_id'] = 'other'
        with self.assertRaises(ValueError):
            inspect(z, p, c)


if __name__ == '__main__':
    unittest.main()
