"""Screen the two facing rectangular SMD lands of a specified shunt in a CLI snapshot."""
import argparse
import json
import math
from pathlib import Path


def entry(part, lines, tolerance=0.02):
    """Report centreline entry only. Fills, arcs, pours and connectivity need separate checks."""
    pads = part['pads']
    if len(pads) != 2 or pads[0]['net'] == pads[1]['net']:
        raise ValueError('Expected two pads on distinct nets')
    result = []
    for pad, other in (pads, pads[::-1]):
        shape = pad['shape_mil']
        if not shape or shape[0] != 'RECT' or pad['layer'] not in (1, 2) or not pad['net']:
            raise ValueError('Only named top/bottom rectangular SMD pads are supported')
        x, y = pad['x_mm'], pad['y_mm']
        dx, dy = other['x_mm'] - x, other['y_mm'] - y
        dist = math.hypot(dx, dy)
        if not dist:
            raise ValueError('Coincident pads')
        ux, uy = dx / dist, dy / dist
        angle = math.radians(pad['rotation_deg'])
        dot = abs(ux * math.cos(angle) + uy * math.sin(angle))
        if 0.001 < dot < 0.999999:
            raise ValueError('Pad and shunt axes are not aligned')
        i = 1 if dot > 0.5 else 2
        depth, half_width = shape[i] * .0127, shape[3-i] * .0127

        def project(point):
            a, b = point[0]-x, point[1]-y
            return a*ux+b*uy, b*ux-a*uy

        hits = []
        for wire in lines:
            if wire['layer'] != pad['layer'] or wire['net'] != pad['net']:
                continue
            (a, b), (c, d) = sorted(map(project, (wire['start_mm'], wire['end_mm'])))
            if not (-depth < a < depth < c and abs(b) < half_width):
                continue
            offset = b + (d-b)*(depth-a)/(c-a)
            if abs(offset) + wire['width_mm']/2 > half_width:
                continue
            hits.append(dict(id=wire.get('id'), offset_mm=round(offset, 5),
                             in_pad_mm=round(depth-a, 5), aligned=abs(offset) <= tolerance
                             and abs(d-b) <= tolerance))
        result.append(dict(ref=part['ref'], pad=pad['number'], net=pad['net'],
                           inner_mid_mm=[round(x+ux*depth, 5), round(y+uy*depth, 5)],
                           candidates=hits, centre_entry=len(hits)==1 and hits[0]['aligned']))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('refs', nargs='+')
    parser.add_argument('--tol-mm', type=float, default=.02, help='coordinate screen only')
    args = parser.parse_args()
    snapshot = json.loads(args.snapshot.read_text(encoding='utf-8-sig'))
    results = []
    for ref in args.refs:
        matches = [p for p in snapshot['parts'] if p['ref'] == ref]
        if len(matches) != 1:
            parser.error('Unknown or ambiguous designator '+ref)
        try:
            results.extend(entry(matches[0], snapshot['lines'], args.tol_mm))
        except ValueError as exc:
            parser.error(str(exc))
    print(json.dumps(dict(results=results, scope='Geometry only. Verify first contact with actual load copper separately.'), indent=2))
    return 0 if all(r['centre_entry'] for r in results) else 1


if __name__ == '__main__':
    raise SystemExit(main())
