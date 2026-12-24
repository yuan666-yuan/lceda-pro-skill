"""Read-only inductor routing and reserved supply layer checks for EasyEDA Pro."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import zipfile

from pcb_geometry import documents, layer_map, pour_parent
from pcb_pour_keepout import (MM, GEOSException, arc_points, body_geometry,
                              ring, shape, unary_union)
from pcb_route_gate import number, point
from shapely.geometry import LineString


def board_routes(z, layers, issues):
    for kind in ('LINE', 'ARC', 'POLY', 'CARC'):
        for key, t in z.get(kind, {}).items():
            layer = t.get('layerId')
            if layer not in layers:
                if t.get('netName') or layer is None or layer == 12:
                    issues.append([kind, key, 'Check unrecognized layer', layer])
                continue
            try:
                width = number(t['width']) * MM
                if kind == 'POLY':
                    pts = ring(t['path'], MM)
                    if t.get('polyType', 'NORMAL') != 'NORMAL':
                        raise ValueError('Check special copper path')
                elif kind == 'CARC':
                    raise ValueError('Check circular record in editor')
                else:
                    a, b = (point([t[p+'X'], t[p+'Y']], MM) for p in ('start', 'end'))
                    pts = [a, b] if kind == 'LINE' else [a, *arc_points(a, b, number(t['angle']))]
                geom = LineString(pts)
                if width <= 0 or not geom.is_valid or not geom.length:
                    raise ValueError('Check width and path')
            except (ValueError, KeyError, IndexError, TypeError, GEOSException) as e:
                issues.append([kind, key, str(e)])
                continue
            yield kind, str(key), layer, t.get('netName') or '', width, geom


def candidate_routes(data, pcb_id, layers):
    """RT-13 plan for this PCB. Do not silently skip extra candidate entities."""
    if data.get('unit') != 'mm' or data['pcb_id'] != pcb_id:
        raise ValueError('Candidate unit or PCB mismatch')
    if set(data) - {'unit', 'pcb_id', 'lines', 'arcs'}:
        raise ValueError('Provide only lines and arcs. Check other candidate geometry separately.')
    if not (data.get('lines') or data.get('arcs')):
        raise ValueError('Empty candidate')
    for kind in ('LINE', 'ARC'):
        for i, row in enumerate(data.get(kind.lower()+'s', [])):
            l, w, n = row['layer'], number(row['width_mm']), row['net']
            a, b = point(row['start_mm'], 1), point(row['end_mm'], 1)
            if type(l) is not int or l not in layers or w <= 0 or a == b or not isinstance(n, str) or not n.strip():
                raise ValueError('Invalid candidate route')
            if kind == 'LINE' and ('angle_deg' in row or 'angle' in row):
                raise ValueError('Put arcs in arcs[] with signed angle_deg')
            pts = [a, b] if kind == 'LINE' else [a, *arc_points(a, b, number(row['angle_deg']))]
            yield kind, str(row.get('id', i)), l, n, w, LineString(pts)


def supply_geometry(z, spec, scale, issues, blocks):
    """Compare verified mandatory domain with source polygons, then inspect saved results separately."""
    layer, net = spec['layer'], spec['net']
    src = {k: t for k, t in z.get('POUR', {}).items() if t['layerId'] == layer}
    matching = {k for k, t in src.items() if t.get('netName') == net}
    area = {'layer': layer, 'net': net, 'pour_ids': sorted(matching)}
    for typ in ('POUR', 'FILL'):
        for key, t in z.get(typ, {}).items():
            if t.get('layerId') == layer and t.get('netName') != net:
                issues.append([layer, typ, key, t.get('netName'), 'Check against assigned domains'])
    if any(f.get('layerId') == layer for rec in z.get('LAYER_FILL', {}).values()
           for f in rec.get('fill', [])):
        issues.append([layer, 'Check dedicated LAYER_FILL in editor and manufacturing data'])
    if not matching:
        issues.append([layer, net, 'No matching positive POUR. Check plane type and actual copper'])
        return area
    try:
        source = unary_union([shape(src[k]['path'], MM) for k in sorted(matching)])
        area['outline_mm2'] = round(source.area, 5)
        area['bounds_mm'] = [round(x, 5) for x in source.bounds]
        domains = spec.get('required_mm')
        if not domains:
            issues.append([layer, 'Missing verified supply domain in mm'])
        else:
            domain = unary_union([shape(paths, 1) for paths in domains])
            gap = domain.difference(source)
            area['outside_outline_mm2'] = round(gap.area, 6)
            if gap.area > 1e-8:
                blocks.append(dict(code='PARTIAL_SUPPLY_OUTLINE', layer=layer, net=net,
                                   gap_mm2=round(gap.area, 6),
                                   example_mm=list(gap.representative_point().coords[0])))
    except (ValueError, TypeError, KeyError, IndexError, GEOSException) as e:
        issues.append([layer, 'Check source or required boundary', str(e)])
    found, pieces, failed = set(), [], False
    for key, row in z.get('POURED', {}).items():
        parent = pour_parent(key, row)
        if parent not in matching:
            continue
        for f in row.get('pourFill', []):
            try:
                if f.get('fill') is not True or f.get('strokeWidth', 0) != 0:
                    raise ValueError('Non-solid result')
                pieces.append(shape(f['path'], scale))
                found.add(parent)
            except (ValueError, TypeError, KeyError, IndexError, GEOSException) as e:
                failed = True
                issues.append([layer, key, 'Incomplete saved geometry', str(e)])
    if found != matching:
        issues.append([layer, 'Missing saved positive copper', sorted(matching-found)])
    elif not failed:
        saved = unary_union(pieces)
        count = len(getattr(saved, 'geoms', [saved]))
        area.update(saved_poured_mm2=round(saved.area, 5), saved_regions=count)
        if count != 1:
            issues.append([layer, net, 'Review separate saved copper regions', count])
        if 'bounds_mm' in area and saved.difference(source.buffer(.01)).area > 1e-6:
            issues.append([layer, 'Check POURED scale, outline and freshness'])
    return area


def inspect(z, plan, candidate=None):
    layers = layer_map(z)
    specs, power = plan['targets'], plan['power_layers']
    if not layers or not isinstance(specs, list) or not isinstance(power, list) or not (specs or power):
        raise ValueError('Provide verified targets and/or reserved layers')
    bodies, reserved = {}, {}
    for spec in specs:
        ref, side, body = body_geometry(z, spec)
        if side not in layers or ref in bodies or not body.is_valid:
            raise ValueError('Check target side and identity')
        bodies[ref] = body
    for spec in power:
        l, n = spec['layer'], spec['net']
        if type(l) is not int or l not in layers or l in reserved or not isinstance(n, str) or not n.strip():
            raise ValueError('Specify one verified supply per enabled reserved layer')
        reserved[l] = n
    issues, blocks, style, planes = [], [], [], []
    if candidate is None:
        stream = board_routes(z, layers, issues)
        if power:
            scale = number(plan['poured_mm_per_unit'])
            if scale <= 0:
                raise ValueError('Confirm saved pour scale')
            planes = [supply_geometry(z, s, scale, issues, blocks) for s in power]
    else:
        stream = candidate_routes(candidate, plan['pcb_id'], layers)
    counts = Counter()
    for kind, key, l, n, width, geo in stream:
        counts[kind] += 1
        info = dict(kind=kind, id=key, layer=l, net=n, width_mm=round(width, 6),
                    start_mm=list(geo.coords[0]), end_mm=list(geo.coords[-1]),
                    length_mm=round(geo.length, 5))
        # Use centerline distance to include round end caps and grazing edges.
        error = .001 if kind in ('ARC', 'POLY') else 0
        for ref, body in bodies.items():
            margin = geo.distance(body) - width/2
            if margin <= error + .00001:
                blocks.append(dict(info, code='INDUCTOR_TRACE', ref=ref,
                                   inside_mm=round(geo.intersection(body).length, 5),
                                   edge_only=not geo.intersects(body)))
        if l in reserved:
            if n != reserved[l]:
                blocks.append(dict(info, code='FOREIGN_SUPPLY_TRACE', supply=reserved[l]))
            else:
                issues.append(dict(info, code='CHECK_SAME_NET_ROUTE_ON_PLANE'))
        if kind == 'LINE' and geo.length >= .5:
            (x, y), (u, v) = geo.coords
            deviation = abs((math.degrees(math.atan2(v-y, u-x)) + 22.5) % 45 - 22.5)
            if deviation > .5:
                style.append(dict(info, deviation_deg=round(deviation, 4)))
    status = 'BLOCK' if blocks else ('REVIEW' if issues else 'NO_FLAGS_IN_SCOPE')
    return dict(status=status, scope='candidate_routes' if candidate is not None else 'saved_board',
                copper_layers=sorted(layers), checked=dict(counts),
                bodies_mm={k: [round(v, 6) for v in q.bounds] for k, q in bodies.items()},
                planes=planes, blocks=blocks, review=issues, style_advisory=style,
                limits='All body hits are held for rework or pad-level review. No net exemption. '
                       'Candidate checks supplied paths only. Inspect pads, vias, fills, teardrops, '
                       'regions, layer roles, supply necks, connectivity, return and rebuild separately.')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('board', type=Path)
    ap.add_argument('plan', type=Path)
    ap.add_argument('--candidate', type=Path)
    ap.add_argument('--output', type=Path)
    args = ap.parse_args()
    try:
        def load(path):
            return json.loads(path.read_text(encoding='utf-8-sig'))
        plan = load(args.plan)
        uid = plan['pcb_id']
        boards = [z for d, z in documents(args.board) if uid and d['uuid'] == uid]
        if len(boards) != 1:
            raise ValueError('Select one matching PCB in plan')
        report = inspect(boards[0], plan, load(args.candidate) if args.candidate else None)
        result = json.dumps(dict(pcb_id=uid, **report), ensure_ascii=False, indent=2, allow_nan=False)
        if args.output:
            if args.output.suffix.lower() != '.json' or any(
                args.output.resolve() == p.resolve() for p in (args.board, args.plan, args.candidate) if p):
                raise ValueError('Use a distinct JSON report path')
            args.output.write_text(result+'\n', encoding='utf-8')
        else:
            print(result)
        return int(report['status'] != 'NO_FLAGS_IN_SCOPE')
    except (OSError, KeyError, TypeError, IndexError, AttributeError, ValueError, OverflowError,
            GEOSException, zipfile.BadZipFile) as e:
        ap.error(str(e))


if __name__ == '__main__':
    raise SystemExit(main())
