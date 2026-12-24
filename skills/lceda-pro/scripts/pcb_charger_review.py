"""Read-only review of top-side thermal pads, GND clusters and sense keepouts in .epro2, .epru or full .epcb2."""
import argparse
from contextlib import contextmanager
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import zipfile
from pcb_geometry import documents, layer_map
from pcb_pour_keepout import MM, regions, pour_geom, shape, GEOSException
from shapely import Point, Polygon, box, union_all
from shapely.affinity import rotate, translate
TOL = .002  # coordinate grouping only, mm


def require(ok, message):
    if not ok:
        raise ValueError(message)


def positive(n):
    return type(n) in (int, float) and math.isfinite(n) and n > 0


@contextmanager
def _lib_streams(path):
    path = Path(path)
    if path.suffix.lower() in ('.epcb2','.epru'):
        with path.open('rb') as src:
            yield (src,)
    else:
        with zipfile.ZipFile(path) as archive:
            yield (archive.open(n) for n in archive.namelist() if n.lower().endswith('.epru'))


def footprint_pads(path, wanted):
    """Resolve live library records in the exported archive, not a cached snapshot."""
    pads, current = {}, None
    with _lib_streams(path) as streams:
        for stream in streams:
            current = None
            with stream as src:
                for raw in src:
                    line = raw.decode('utf-8-sig').strip()
                    if not line:
                        continue
                    head, body = line.split('||', 1)
                    h = json.loads(head)
                    body = body.removesuffix('|').strip()
                    if h['type'] == 'DOCHEAD':
                        d = json.loads(body)
                        current = None
                        if d['docType'] == 'FOOTPRINT' and d['uuid'] in wanted:
                            current = d['uuid']
                            require(current not in pads, 'Duplicate footprint ' + current)
                            pads[current] = {}
                    elif current and h['type'] == 'PAD':
                        if body:
                            pads[current][h['id']] = json.loads(body)
                        else:
                            pads[current].pop(h['id'], None)
    return pads


def pad_outline(comp, pad):
    """Only direct top-side placements and simple rectangular or absolute polygon lands."""
    require(comp['layerId'] == pad['layerId'] == 1 and not comp.get('mirror')
            and not pad.get('specialPad') and not pad.get('padAngle')
            and not (pad.get('hole') or {}).get('width'), 'Check mirrored, drilled or special land in editor')
    p = pad['defaultPad']
    if p['padType'] == 'RECT':
        require(not p.get('radius') and not pad.get('padOffsetX') and not pad.get('padOffsetY')
                and not pad.get('relativeAngle') and positive(p['width']) and positive(p['height']),
                'Unsupported rectangular land')
        x, y = pad['centerX'] * MM, pad['centerY'] * MM
        w, h = p['width'] * MM / 2, p['height'] * MM / 2
        local = box(x-w, y-h, x+w, y+h)
    elif p['padType'] == 'POLYGON':
        local = shape([p['path']], MM)
        require(local.covers(Point(pad['centerX']*MM, pad['centerY']*MM)),
                'Confirm absolute footprint polygon coordinates')
    else:
        raise ValueError('Unsupported land type')
    return translate(rotate(local, comp['angle'], origin=(0, 0)), comp['x']*MM, comp['y']*MM)


def grid(points):
    axes = []
    for i in (0, 1):
        vals = []
        for coord in sorted(p[i] for p in points):
            if not vals or coord - vals[-1] > TOL:
                vals.append(coord)
        axes.append(vals)
    cells = Counter(tuple(min(range(len(axis)), key=lambda j: abs(axis[j]-p[i]))
                          for i, axis in enumerate(axes)) for p in points)
    pitch = [[b-a for a, b in zip(axis, axis[1:])] for axis in axes]
    good = (bool(points) and len(points) == len(cells) == len(axes[0])*len(axes[1])
            and all(not steps or max(steps)-min(steps) <= TOL for steps in pitch))
    return dict(cols_rows=list(map(len,axes)), regular=good,
                pitch_xy_mm=[round(sum(st)/len(st),5) if st else None for st in pitch])


def via_table(z):
    ans = {}
    for key, v in z.get('VIA', {}).items():
        require(v['viaType'] == 'NORMAL' and positive(v['holeDiameter'])
                and v['viaDiameter'] > v['holeDiameter'], 'Check non-standard via ' + key)
        ans[key] = (v['centerX']*MM, v['centerY']*MM, v.get('netName'),
                    v['holeDiameter']*MM, v['viaDiameter']*MM)
    return ans


def pad_result(g, net, vias, spec):
    require(net and net == spec['net'], 'Unexpected pad net for ' + spec['pin'])
    cols, rows = spec['cols_rows']
    require(all(type(n) is int and n > 0 for n in (cols,rows)), 'Check planned cols_rows')
    inside, wrong, edge, clear, nearby, sizes = [], [], [], [], [], Counter()
    offset = spec.get('near_mm', 0)
    require(offset == 0 or positive(offset), 'Bad nearby distance')
    for k, (x,y,n,h,d) in vias.items():
        pt = Point(x,y)
        if pt.distance(g) > d/2:
            if n == net and pt.distance(g)-d/2 <= offset:
                nearby.append(k)
            continue
        if n != net:
            wrong.append(k)
        elif g.covers(pt) and pt.distance(g.boundary) >= d/2:
            inside.append((x,y))
            sizes[round(h,4),round(d,4)] += 1
            clear.append(pt.distance(g.boundary)-d/2)
        else:
            edge.append(k)
    result = grid(inside)
    flags = []
    if wrong:
        flags.append('OTHER_NET_AT_PAD')
    if edge:
        flags.append('VIA_TOUCHES_EDGE')
    if len(sizes)>1:
        flags.append('MIXED_VIA_SIZES')
    if not result['regular'] or result['cols_rows'] != [cols, rows]:
        flags.append('PAD_ARRAY_MISMATCH')
    return dict(pin=spec['pin'],net=net,contained=len(inside),edge=edge,wrong_net=wrong,
                nearby_same_net=nearby,sizes_hole_land_mm=[[a,b,n] for (a,b),n in sorted(sizes.items())],
                margin_mm=round(min(clear),5) if clear else None,flags=flags,**result)


def groups(vias, spec):
    """Count repeated axis-aligned 2 x 2 groups at an explicitly chosen pitch."""
    dx,dy = spec['pitch_xy_mm']
    require(positive(dx) and positive(dy) and min(dx,dy)>2*TOL and spec['net'], 'Bad group pitch or net')
    all_pts = {k:v for k,v in vias.items() if v[2] == spec['net']}
    used, origins = set(), []
    for k,(x,y,n,h,d) in sorted(all_pts.items(), key=lambda item:item[1][:2]):
        if k in used:
            continue
        ids = []
        for u,v in ((0,0),(0,dy),(dx,0),(dx,dy)):
            hits = [i for i,(a,b,_,hole,land) in all_pts.items()
                    if i not in used and math.hypot(x+u-a,y+v-b)<=TOL
                    and abs(h-hole)<=TOL and abs(d-land)<=TOL]
            if len(hits) != 1:
                break
            ids.append(hits[0])
        if len(set(ids)) == 4:
            used.update(ids)
            origins.append([round(x,5),round(y,5)])
    sizes = Counter((round(v[3],4),round(v[4],4)) for v in all_pts.values())
    flags = []
    if not all_pts:
        flags.append('NO_VIAS_ON_NET')
    if 'expected_groups' in spec:
        require(type(spec['expected_groups']) is int and spec['expected_groups']>=0, 'Bad expected count')
        if len(origins) != spec['expected_groups']:
            flags.append('GROUP_COUNT_MISMATCH')
    return dict(net=spec['net'],flags=flags,total=len(all_pts),groups_2x2=len(origins),origins_mm=origins,
                unmatched=len(all_pts)-len(used),sizes_hole_land_mm=[[a,b,n]for (a,b),n in sorted(sizes.items())])


def sense(spec, reg, pours, vias):
    layer = spec['layer']
    points = spec['polygon_mm']
    require(all(len(p)==2 and all(type(c) in (int,float) and math.isfinite(c) for c in p)
                for p in points), 'Bad polygon coordinates')
    g = Polygon(points)
    require(g.is_valid and g.area > 0, 'Invalid sense envelope')
    match = {k:p for k,(l,p) in reg.items() if l in (12,layer) and p.intersects(g)}
    gap = g.difference(union_all(list(match.values()))).area
    hit = {n:p.intersection(g).area for (l,n),p in pours.items() if l == layer}
    flags = []
    if not hit:
        flags.append('NO_SAVED_POUR_ON_LAYER')
    if gap > 1e-8:
        flags.append('MISSING_OR_PARTIAL_KEEPOUT')
    if sum(hit.values()) > 1e-8:
        flags.append('POURED_IN_WINDOW')
    near = [k for k,(x,y,_,h,d) in vias.items() if Point(x,y).distance(g) <= d/2]
    if near:
        flags.append('REVIEW_VIAS_IN_WINDOW')
    return dict(name=spec['name'],layer=layer,regions=sorted(match),uncovered_mm2=round(gap,8),
                poured_mm2={n:round(a,8) for n,a in hit.items()},via_ids=near,flags=flags)


def audit(path, plan):
    matches = [r for d,r in documents(path) if d['uuid']==plan['pcb_id']]
    require(len(matches)==1,'Specify exactly one matching PCB')
    z = matches[0]
    require(plan.get('pads') or plan.get('sense') or plan.get('groups'), 'Empty plan')
    attrs = defaultdict(dict)
    for a in z.get('ATTR',{}).values():
        attrs[a['parentId']][a['key']] = a.get('value')
    index = defaultdict(list)
    for k,v in z.get('PAD_NET',{}).items():
        fields = json.loads(k)
        if len(fields)==4 and fields[0]=='PAD_NET':
            _,c,n,p = fields
            index[str(attrs[c].get('Designator'))+'.'+str(n)].append((c,p,v['padNet']))
    vias = via_table(z)
    planned = plan.get('pads',[])
    require(len({s['pin'] for s in planned})==len(planned), 'Duplicate pad target')
    for s in planned:
        require(len(index[s['pin']])==1,'Missing or ambiguous pin '+s['pin'])
    libs = footprint_pads(path,{attrs[index[s['pin']][0][0]]['Footprint'] for s in planned}) if planned else {}
    pads, checks, errors, stale = [], [], [], []
    for s in planned:
        c,p,net = index[s['pin']][0]
        lib = attrs[c]['Footprint']
        require(lib in libs and p in libs[lib], 'Missing embedded footprint pad for '+s['pin']+
                '. Use the complete PCB file with libraries or a matching project export.')
        pad = libs[lib][p]
        require(str(pad['num'])==s['pin'].rsplit('.',1)[1], 'Library pin mismatch')
        g = pad_outline(z['COMPONENT'][c],pad)
        pads.append(pad_result(g,net,vias,s))
    if plan.get('sense'):
        scale = plan['poured_mm_per_unit']
        require(positive(scale), 'Confirm POURED units against the board outline')
        reg,_ = regions(z,errors)
        pours,stale = pour_geom(z,scale,errors)
        for s in plan['sense']:
            require(s['layer'] in layer_map(z), 'Inactive sense layer')
            checks.append(sense(s,reg,pours,vias))
    group_stats = [groups(vias,s) for s in plan.get('groups',[])]
    issue = errors or any(p['flags'] for p in pads+checks+group_stats)
    return dict(pcb_id=plan['pcb_id'],status='REVIEW' if issue else 'NO_FLAGS_IN_SCOPE',
                pads=pads,sense=checks,groups=group_stats,unparsed=errors,stale_pours=stale,
                scope='Plan geometry only. Check complete sense paths, plane returns, actual copper attachment, paste and fabrication separately. Group count is only checked against explicit targets.')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('project', type=Path)
    ap.add_argument('plan', type=Path)
    a = ap.parse_args()
    try:
        report = audit(a.project, json.loads(a.plan.read_text(encoding='utf-8-sig')))
        print(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False))
        return int(report['status']=='REVIEW')
    except (OSError,ValueError,TypeError,KeyError,IndexError,AttributeError,OverflowError,zipfile.BadZipFile,GEOSException) as exc:
        ap.error(str(exc))


if __name__=='__main__':
    raise SystemExit(main())
