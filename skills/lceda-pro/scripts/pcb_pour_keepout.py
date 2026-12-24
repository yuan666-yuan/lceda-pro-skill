"""Offline checks for EasyEDA Pro copper-pour exclusions. Requires Shapely 2.x."""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import zipfile

from pcb_geometry import documents, layer_map, pour_parent, MM_PER_MIL as MM
try:
    from shapely.geometry import Polygon, Point, box
    from shapely.affinity import rotate
    from shapely.ops import unary_union
    from shapely.errors import GEOSException
except ImportError:
    raise SystemExit("Requires Shapely 2.x. Use a temporary Python environment or inspect the geometry manually.")


def arc_points(a, b, angle):
    """Signed sweep in Y-up board coordinates. Keep chord sag below 0.001 mm."""
    ax, ay = a
    bx, by = b
    if a == b or not 0 < abs(angle) < 360:
        raise ValueError("Ambiguous arc")
    t = math.radians(angle)
    h = .5 / math.tan(t / 2)
    cx, cy = (ax+bx)/2 - (by-ay)*h, (ay+by)/2 + (bx-ax)*h
    radius = math.hypot(ax-cx, ay-cy)
    da = min(math.pi/24, math.sqrt(.008/radius))
    steps = max(1, math.ceil(abs(t)/da))
    if steps > 50000:
        raise ValueError("Unreasonable arc")
    for i in range(1, steps):
        c, s = math.cos(t*i/steps), math.sin(t*i/steps)
        yield (cx+c*(ax-cx)-s*(ay-cy), cy+s*(ax-cx)+c*(ay-cy))
    yield b


def ring(p, scale):
    if p[0] == "R":
        if len(p) != 7 or p[-1] or min(p[3:5]) <= 0:
            raise ValueError("Unsupported rectangle")
        x, y, w, h = (n*scale for n in p[1:5])
        return list(rotate(box(x, y-h, x+w, y), p[5], origin=(x,y)).exterior.coords)
    pts, i = [], 0
    while i < len(p):
        tok = p[i]
        if tok == "ARC":
            pts.extend(arc_points(pts[-1], (p[i+2]*scale,p[i+3]*scale), p[i+1]))
            i += 4
        elif tok == "L":
            i += 1
        elif isinstance(tok, str):
            raise ValueError("Unsupported shape token " + tok)
        else:
            pts.append((p[i]*scale,p[i+1]*scale))
            i += 2
    return [(round(x,8),round(y,8)) for x,y in pts]


def shape(paths, scale):
    geom = Polygon(ring(paths[0], scale), [ring(p,scale) for p in paths[1:]])
    if not geom.is_valid or geom.is_empty or geom.area <= 0:
        raise ValueError("Invalid polygon or hole")
    return geom


def pour_geom(z, scale, problems):
    active, seen, stale = defaultdict(list), set(), []
    for key, row in z.get('POURED',{}).items():
        parent = pour_parent(key, row)
        if parent not in z.get('POUR',{}):
            stale.append(key)
            continue
        src = z['POUR'][parent]
        for f in row.get("pourFill",[]):
            try:
                if f.get('fill') is not True or f.get('strokeWidth',0) != 0:
                    raise ValueError("Not a simple solid pour result")
                g = shape(f['path'],scale)
                active[src['layerId'],src['netName']].append(g)
                seen.add(parent)
            except (ValueError,IndexError,KeyError,TypeError,GEOSException) as e:
                problems.append([key, f.get('id'), str(e)])
    for parent in set(z.get('POUR',{}))-seen:
        problems.append([parent, "Missing or empty POURED"])
    return {key:unary_union(items) for key,items in active.items()}, stale


def regions(z, problems):
    copper, others = {}, []
    for key, r in z.get('REGION',{}).items():
        flags = r.get('prohibitType') or []
        if r.get('regionType') == 'PROHIBIT' and 'COPPER' in flags:
            try:
                copper[key] = (r['layerId'],shape(r['path'],MM))
            except (ValueError,IndexError,KeyError,TypeError,GEOSException) as e:
                problems.append([key,str(e)])
        if r.get('regionType') != 'PROHIBIT' or set(flags) != {'COPPER'}:
            others.append(dict(id=key,layer=r['layerId'],kind=r.get('regionType'),flags=flags))
    return copper, others

def body_geometry(z, spec):
    """body_mm is a checked, centered, unrotated outline. No inferred courtyard."""
    ref = spec['ref']
    ids = [p['parentId'] for p in z.get('ATTR',{}).values()
           if p.get('key') == 'Designator' and p.get('value') == ref]
    if len(ids) != 1 or not ref:
        raise ValueError("Missing or ambiguous component: " + str(ref))
    c = z['COMPONENT'][ids[0]]
    x,y = c['x']*MM, c['y']*MM
    w,h = spec['body_mm']
    if not all(type(t) in (int,float) and math.isfinite(t) and t>0 for t in (w,h)):
        raise ValueError("Expected two positive dimensions")
    side = c['layerId']
    if side not in (1,2):
        raise ValueError("Unclear mounting side")
    body = rotate(box(x-w/2,y-h/2,x+w/2,y+h/2), c['angle'], origin=(x,y))
    return ref, side, body


def body_check(z, reg, pours, spec, problems):
    ref, side, body = body_geometry(z, spec)
    w, h = spec['body_mm']
    required = spec.get('layers',[side])
    if not isinstance(required,list) or not required or not all(type(l) is int and l in layer_map(z) for l in required):
        raise ValueError("Specify actual copper layers")
    if len(set(required))!=len(required):
        raise ValueError("Duplicate layer")
    result=[]
    for layer in required:
        covering = {k:g for k,(l,g) in reg.items() if l in (12,layer) and body.intersects(g)}
        missing = body.difference(unary_union(list(covering.values()))).area
        actual = {n:g.intersection(body).area for (l,n),g in pours.items() if l==layer}
        fixed = []
        for key,f in z.get('FILL',{}).items():
            if f.get('layerId')!=layer:
                continue
            try:
                if f.get('fillStyle') != 'SOLID':
                    raise ValueError("Unsupported fill style")
                area=shape(f['path'],MM).intersection(body).area
                if area>1e-8:
                    fixed.append(dict(id=key,net=f.get('netName'),mm2=round(area,6)))
            except (ValueError,IndexError,TypeError,KeyError,GEOSException) as e:
                problems.append([key,str(e)])
        flags = []
        if missing > 1e-8:
            flags.append('MISSING_OR_PARTIAL_REGION')
        if sum(actual.values()) > 1e-8:
            flags.append('POURED_UNDER_BODY')
        if not actual:
            problems.append([ref,layer,"No matching pour result for this layer"])
        result.append(dict(ref=ref,mount=side,layer=layer,body_mm=[w,h],bounds_mm=[round(t,6) for t in body.bounds],
                           regions=sorted(covering),uncovered_mm2=round(missing,7),
                           poured_mm2={n:round(a,6) for n,a in actual.items()},
                           fixed_fill_for_review=fixed,flags=flags))
    return result


def inspect(z, plan):
    scale = plan['poured_mm_per_unit']
    if type(scale) not in (int,float) or not math.isfinite(scale) or scale<=0:
        raise ValueError("Confirm POURED units first")
    specs=plan['targets']
    if not isinstance(specs,list) or not specs or len({s['ref'] for s in specs})!=len(specs):
        raise ValueError("Provide unique, verified targets")
    problems=[]
    reg, others = regions(z,problems)
    pours, stale = pour_geom(z,scale,problems)
    if z.get('LAYER_FILL'):
        problems.append(['LAYER_FILL','Check dedicated planes separately'])
    if not pours:
        problems.append(['POURED','No current copper geometry'])
    layers=layer_map(z)
    for (layer,net) in pours:
        if layer not in layers:
            problems.append([layer,net,'Check disabled or unknown pour layer'])
    intrusions=[]
    for key,(layer,poly) in reg.items():
        if layer!=12 and layer not in layers:
            problems.append([key,layer,'Unrecognized or disabled region layer'])
        for (l,n),g in pours.items():
            if layer in (12,l):
                area=poly.intersection(g).area
                if area>1e-8:
                    intrusions.append(dict(id=key,layer=l,net=n,mm2=round(area,8)))
    results=[rr for spec in specs for rr in body_check(z,reg,pours,spec,problems)]
    status='BLOCK' if intrusions or any(t['flags'] for t in results) else ('REVIEW' if problems else 'NO_FLAGS_IN_SCOPE')
    return dict(status=status,parsed_copper_regions=len(reg),by_layer=dict(Counter(l for l,g in reg.values())),
                other_or_mixed_regions=others,targets=results,region_pour_overlaps=intrusions,
                unverified=problems,ignored_unmatched_poured=stale,
                limits="Board REGION and saved POURED only. Verify scale, centered body, actual layers, pad connections, "
                       "fixed copper, traces, vias, planes, reference returns, library regions and rebuild in EDA.")


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('board',type=Path)
    ap.add_argument('plan',type=Path)
    ap.add_argument('--pcb-id')
    args=ap.parse_args()
    try:
        plan=json.loads(args.plan.read_text(encoding='utf-8-sig'))
        pcb_id=args.pcb_id or plan.get('pcb_id')
        if not pcb_id or plan.get('pcb_id',pcb_id)!=pcb_id:
            raise ValueError("Specify a matching PCB ID in plan or via --pcb-id")
        matches=[(d,z) for d,z in documents(args.board) if d['uuid']==pcb_id]
        if len(matches)!=1:
            raise ValueError("Select exactly one PCB")
        report=inspect(matches[0][1],plan)
        report['pcb_id']=pcb_id
        print(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False))
        return int(report['status']!='NO_FLAGS_IN_SCOPE')
    except (OSError,KeyError,TypeError,IndexError,AttributeError,ValueError,OverflowError,GEOSException,zipfile.BadZipFile) as e:
        ap.error(str(e))


if __name__=='__main__':
    raise SystemExit(main())

