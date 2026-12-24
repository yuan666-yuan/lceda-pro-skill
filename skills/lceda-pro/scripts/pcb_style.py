"""Read-only placement and routing review. All reported geometry is in mm."""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import re
import zipfile

from pcb_geometry import documents, layer_map, line_runs, MM_PER_MIL as MM
from pcb_route_gate import check_lines
from placement_side import shared
from place_check import Rectangle, parse_input, check

EPS = 1e-5


def rounded(x):
    return round(x, 4)


def free_space(boxes, width, height):
    """Exact union and largest empty rectangle for clipped axis-aligned boxes."""
    xs = sorted({0, width} | {x for box in boxes for x in box[::2]})
    ys = sorted({0, height} | {y for box in boxes for y in box[1::2]})
    pos = {x: i for i, x in enumerate(xs)}
    events = defaultdict(list)
    for x, y, right, top in boxes:
        events[y].append((pos[x], pos[right], 1))
        events[top].append((pos[x], pos[right], -1))
    counts = [0] * len(xs)
    heights = [0] * len(xs)
    free, best, rect = 0, 0, None
    for y, top in zip(ys, ys[1:]):
        for start, stop, change in events[y]:
            counts[start] += change
            counts[stop] -= change
        stack, active = [], 0
        for i, x in enumerate(xs):
            active += counts[i]
            h = 0 if active or i == len(xs)-1 else heights[i] + top - y
            heights[i] = h
            if h:
                free += (xs[i+1]-x)*(top-y)
            left = x
            while stack and stack[-1][1] > h:
                left, old = stack.pop()
                area = (x-left)*old
                if area > best:
                    best, rect = area, [left, top-old, x, top]
            if h and (not stack or stack[-1][1] < h):
                stack.append((left, h))
    return free, best, rect


def compact(data):
    parsed = parse_input(data)
    board, band, _, parts, keepouts, _ = parsed
    width, height = board.w, board.h
    area = width*height

    def clip(boxes):
        for box in boxes:
            x, y, r, t = box.bounds
            x, y, r, t = max(x, 0), max(y, 0), min(r, width), min(t, height)
            if x < r and y < t:
                yield x, y, r, t

    faces = {}
    for side in ("top", "bottom"):
        bodies = list(clip(r for r, _ in parts.values() if shared(r.side, side)))
        blocked = list(clip(r for _, r in keepouts if shared(r.side, side)))
        clear, largest, empty = free_space(bodies + blocked, width, height)
        vacant = free_space(bodies, width, height)[0]
        faces[side] = dict(occupancy_pct=rounded(100*(1-vacant/area)),
                           unassigned_mm2=rounded(clear), largest_empty_mm2=rounded(largest),
                           empty_bounds_mm=list(map(rounded, empty)) if empty else None)
    boxes = list(clip(rect for rect, _ in parts.values()))
    reserved = list(clip(rect for _, rect in keepouts))
    free_parts, _, _ = free_space(boxes, width, height)
    free, biggest, rect = free_space(boxes + reserved, width, height)
    occupancy = 1 - free_parts/area
    margins = dict(zip(('left','bottom','right','top'), (
        min(x[0] for x in boxes+reserved), min(x[1] for x in boxes+reserved),
        width-max(x[2] for x in boxes+reserved), height-max(x[3] for x in boxes+reserved)
    ))) if boxes else {}
    review = []
    if occupancy < .35 and free/area > .45:
        review.append('sparse_placement')
    if biggest/area >= .08:
        review.append('large_empty_rectangle')
    if any(x-band > max(1, .03*min(width,height)) for x in margins.values()):
        review.append('edge_space')
    findings = [e for e in check(*parsed) if e['level'] != 'INFO']
    if findings:
        review.append('placement_checks')
    return dict(by_side=faces, board_mm=[width,height], area_mm2=rounded(area), parts=len(parts),
                projected_parts_mm2=rounded(area-free_parts), occupancy_pct=rounded(100*occupancy),
                unassigned_mm2=rounded(free), largest_empty_mm2=rounded(biggest),
                empty_bounds_mm=list(map(rounded,rect)) if rect else None,
                edge_gaps_mm={k:rounded(v) for k,v in margins.items()},
                review=review, placement_checks=findings), parts


def sub(a,b):
    return a[0]-b[0], a[1]-b[1]


def dot(a,b):
    return a[0]*b[0]+a[1]*b[1]


def cross(a,b):
    return a[0]*b[1]-a[1]*b[0]


def local(point, rect):
    delta = sub(point,(rect.x,rect.y))
    return tuple(dot(delta, axis) for axis in rect.axes)


def clip_segment(a,b,rect,extra=0):
    """Clip a centerline to an oriented rectangle. Optional conservative edge screen."""
    x,y = local(a,rect)
    dx,dy = sub(local(b,rect),(x,y))
    low,high = 0,1
    for start,delta,half in ((x,dx,rect.w/2+extra),(y,dy,rect.h/2+extra)):
        if abs(delta) < EPS:
            if abs(start) >= half-EPS:
                return None
        else:
            u,v = (-half-start)/delta,(half-start)/delta
            low,high = max(low,min(u,v)), min(high,max(u,v))
    return (low,high) if low+EPS < high else None


def between(p,a,b):
    d = sub(b,a)
    return abs(cross(d,sub(p,a))) <= EPS*math.hypot(*d) and dot(sub(p,a),sub(p,b)) <= EPS**2


def intersection(a,b,c,d):
    """For nonparallel segments return their intersection, including endpoint-to-middle."""
    u,v = sub(b,a),sub(d,c)
    den = cross(u,v)
    if abs(den) < 1e-12:
        return None
    t = cross(sub(c,a),v)/den
    p = (a[0]+t*u[0], a[1]+t*u[1])
    if between(p,a,b) and between(p,c,d):
        return tuple(map(rounded,p))
    return None


def topology(runs):
    nodes = defaultdict(dict)
    for i,(a,b,_) in enumerate(runs):
        nodes[a][i] = [b]
        nodes[b][i] = [a]
        for j in range(i):
            c,d,_ = runs[j]
            if max(min(a[0],b[0]),min(c[0],d[0])) > min(max(a[0],b[0]),max(c[0],d[0]))+EPS:
                continue
            p = intersection(a,b,c,d)
            if p is not None:
                for k, ends in ((i,(a,b)),(j,(c,d))):
                    nodes[p][k] = [q for q in ends if q != p]
    return nodes


def direction(v):
    x,y = map(abs,v)
    if min(x,y) <= .0002:
        return 'H' if x>y else 'V'
    return 'D' if abs(x-y) <= .0003 else 'other'


def transition(a,b,nodes):
    # A chamfer has one tangent on each side, each continuing forward.
    axes = set()
    for point,other in ((a,b),(b,a)):
        adjacent = [sub(q,point) for ends in nodes[point].values() for q in ends if q!=other]
        if len(adjacent)!=1 or dot(adjacent[0],sub(other,point)) >= 0:
            return False
        axes.add(direction(adjacent[0]))
    return axes == {'H','V'}


def pad_hit(p, pad):
    net,layer,rect,kind = pad
    if kind=='POLYGON':
        return in_poly(p,rect)
    x,y = local(p,rect)
    x,y = 2*x/rect.w,2*y/rect.h
    return x*x+y*y <= 1+EPS if kind=='ELLIPSE' else max(abs(x),abs(y))<=1+EPS


def gap_rect(items,body):
    """Use the projected inner edges of two pads, independent of body rotation."""
    if len(items)!=2 or any(item[3]=='POLYGON' for item in items):
        return None
    a,b=[entry[2] for entry in items]
    dx,dy=b.x-a.x,b.y-a.y
    dist=math.hypot(dx,dy)
    if dist<EPS:
        return None
    u=(dx/dist,dy/dist)
    def extent(r,axis):
        return (abs(dot(axis,r.axes[0]))*r.w+abs(dot(axis,r.axes[1]))*r.h)/2
    lo,hi=extent(a,u),dist-extent(b,u)
    if lo>=hi:
        return None
    middle=(lo+hi)/2
    return Rectangle(a.x+middle*u[0],a.y+middle*u[1],hi-lo,
                     2*extent(body,(-u[1],u[0])),math.degrees(math.atan2(dy,dx)))


def read_pads(snapshot, doc_id, origin):
    pads, issues = defaultdict(list), []
    if snapshot is None:
        return pads, ['no_pad_inventory']
    data = snapshot.get('value',snapshot)
    if snapshot.get('ok') is False or data.get('document',{}).get('id') != doc_id:
        raise ValueError('Inventory failed or belongs to another board.')
    for part in data['parts']:
        ref = part['ref']
        for pad in part['pads']:
            shape = pad.get('shape_mil')
            if shape and shape[0]=='POLYGON' and len(shape)==2 and isinstance(shape[1],list):
                # Only recognize absolute, closed linear contours in the same
                # coordinate frame as the pad center. No arcs or nested holes.
                flat=[v for v in shape[1] if v!='L']
                if len(flat)>=8 and len(flat)%2==0 and all(isinstance(v,(int,float)) for v in flat):
                    poly=[(x*MM-origin[0],y*MM-origin[1]) for x,y in zip(flat[::2],flat[1::2])]
                    center=(pad['x_mm']-origin[0],pad['y_mm']-origin[1])
                    if poly[0]==poly[-1] and in_poly(center,poly):
                        pads[ref].append((pad['net'],pad['layer'],poly,'POLYGON'))
                        continue
            if not shape or shape[0] not in ('RECT','ELLIPSE') or len(shape)<3 or pad.get('rotation_deg') is None:
                issues.append('pad_shape:'+str(ref)+'.'+str(pad.get('number')))
                continue
            rect = Rectangle(pad['x_mm']-origin[0],pad['y_mm']-origin[1],
                             MM*shape[1], MM*shape[2],pad['rotation_deg'])
            pads[ref].append((pad['net'],pad['layer'],rect,shape[0]))
    return pads,issues


def check_snapshot(snapshot,rows):
    if snapshot is None:
        return
    data=snapshot.get('value',snapshot)
    for item in data['parts']:
        key=item.get('id')
        if key is None:
            continue
        comp=rows['COMPONENT'].get(key)
        if not comp or item['layer']!=comp['layerId'] or any(
                abs(item[k+'_mm']-comp[k]*MM)>.02 for k in ('x','y')) or abs(
                math.remainder(item['rotation_deg']-comp.get('angle',0),360))>.1:
            raise ValueError('Inventory and PCB component mismatch: '+str(item['ref']))


def solid_paths(rows,origin):
    result = defaultdict(list)
    for item in rows['FILL'].values():
        paths = item.get('path',[])
        if item.get('fillStyle')!='SOLID' or len(paths)!=1:
            continue
        coords = [v for v in paths[0] if v!='L']
        if len(coords)<6 or len(coords)%2 or not all(isinstance(v,(int,float)) for v in coords):
            continue
        result[item['layerId'],item['netName']].append([
            (x*MM-origin[0],y*MM-origin[1]) for x,y in zip(coords[::2],coords[1::2])])
    return result


def in_poly(p,poly):
    hit = False
    for a,b in zip(poly,poly[1:]+poly[:1]):
        if (a[1]>p[1])!=(b[1]>p[1]) and p[0] < a[0]+(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1]):
            hit = not hit
    return hit


def route_style(rows,parts,pads,issues,origin=(0,0),limit=2):
    layers = layer_map(rows)
    refs = {v['parentId']:v['value'] for v in rows['ATTR'].values()
            if v.get('key','').lower()=='designator' and v.get('parentId')}
    bodies = defaultdict(list)
    seen = set()
    for key,c in rows['COMPONENT'].items():
        ref = refs.get(key) or (c.get('attrs') or {}).get('Designator')
        if not ref or ref not in parts:
            issues.append('missing_body:'+str(ref or key))
            continue
        seen.add(ref)
        actual = layers.get(c['layerId'], {}).get('layerType','').lower()
        if actual not in ('top','bottom') or not shared(actual, parts[ref][0].side):
            issues.append('check_mount_side:'+ref)
        if re.fullmatch(r'(?:C|EC|CT|CDEC|CAP)[_-]?\d+[A-Za-z]*',ref,re.I):
            rect = parts[ref][0]
            if len(pads.get(ref,[]))!=2:
                issues.append('check_cap_pads:'+ref)
            if abs(math.remainder(c.get('angle',0)-rect.rot,180))>.1:
                issues.append('check_body_rotation:'+ref)
            if max(abs(c[k]*MM-origin[i]-v) for i,(k,v) in enumerate([('x',rect.x),('y',rect.y)]))>.05:
                issues.append('check_body_origin:'+ref)
            gap=gap_rect(pads.get(ref,[]),rect)
            if gap is None:
                issues.append('check_gap:'+ref)
            bodies[c['layerId']].append((ref,rect,gap))
    for ref in sorted(set(parts)-seen):
        issues.append('missing_board_ref:'+ref)
    if not any(pads.values()):
        issues.append('no_pad_geometry')
    copper = {k:v for k,v in rows['LINE'].items() if v['layerId'] in layers and v.get('netName')}
    if not copper:
        issues.append('no_named_copper_lines')
    if any(v.get('layerId') in layers for typ in ('ARC','POLY','POLYLINE') for v in rows[typ].values()):
        issues.append('review_arcs_or_polylines')
    if any(v['layerId'] in layers and not v.get('netName') for v in rows['LINE'].values()):
        issues.append('unnamed_copper_lines')
    groups = defaultdict(list)
    for (a,b),ids in line_runs(copper):
        def point(q):
            return tuple(rounded(q[i+2]*MM-origin[i]) for i in range(2))
        if point(a)!=point(b):
            groups[a[:2]].append((point(a),point(b),ids))
    fills = solid_paths(rows,origin)
    findings,covered = [],[]
    lengths = Counter()
    for (layer,net),runs in groups.items():
        nodes = topology(runs)
        base = dict(net=net,layer=layer)
        for a,b,ids in runs:
            length = math.hypot(*sub(b,a))
            kind = direction(sub(b,a))
            lengths[kind] += length
            info = dict(base,start_mm=a,end_mm=b,length_mm=rounded(length),line_ids=ids)
            if kind=='other':
                findings.append(dict(info,code='nonstandard_heading'))
            elif kind=='D':
                if length>=limit:
                    findings.append(dict(info,code='long_45',corner=transition(a,b,nodes)))
                elif not transition(a,b,nodes):
                    findings.append(dict(info,code='noncorner_45'))
            radius = copper[ids[0]]['width']*MM/2
            for ref,rect,gap in bodies[layer]:
                center = clip_segment(a,b,rect)
                if not center and not clip_segment(a,b,rect,radius):
                    continue
                own = [pad for pad in pads.get(ref,[]) if pad[0]==net and pad[1] in (layer,12)]
                between_pads = bool(center and gap and clip_segment(a,b,gap))
                pad_end = any(pad_hit(a,pad) or pad_hit(b,pad) for pad in own)
                if pad_end and not between_pads:
                    continue
                code = 'cap_gap' if between_pads else ('cap_body' if center else 'cap_edge')
                findings.append(dict(info,ref=ref,code=code,same_net=bool(own),
                                     body_mm=[rect.x,rect.y,rect.w,rect.h,rect.rot]))
        for point,links in nodes.items():
            dirs = {round(math.degrees(math.atan2(q[1]-point[1],q[0]-point[0]))%360,2)
                    for ends in links.values() for q in ends}
            degree = len(dirs)
            if degree<2:
                continue
            seps = [abs((x-y+180)%360-180) for x in dirs for y in dirs if x!=y]
            if degree>=4:
                code='cross'
            elif degree==3:
                code='t_branch' if max(seps)>=179.9 else 'y_branch'
            elif min(seps)<89.9:
                code='foldback'
            elif abs(min(seps)-90)<.1:
                code='right_angle'
            else:
                continue
            evidence = dict(base,code=code,xy_mm=point,line_ids=[v for i in links for v in runs[i][2]])
            context = [ref for ref,items in pads.items() if any(
                pad[0]==net and pad[1] in (layer,12) and pad_hit(point,pad) for pad in items)]
            if any(in_poly(point,poly) for poly in fills[layer,net]):
                context.append('solid_fill')
            if context:
                covered.append(dict(evidence,context=context))
            else:
                findings.append(evidence)
    return dict(capacitors=sum(map(len,bodies.values())), named_lines=len(copper),
                pad_shapes=sum(map(len,pads.values())), long_45_mm=limit,
                length_mm={k:rounded(v) for k,v in lengths.items()},
                counts=dict(Counter(f['code'] for f in findings)), findings=findings,
                advisory_codes=['long_45','noncorner_45'],
                diagonal_percent=round(100*lengths.get('D',0)/sum(lengths.values()),2) if sum(lengths.values()) else None,
                node_context=covered, incomplete=sorted(set(issues)))


def route_review_needed(routes):
    # Length and location alone do not establish a routing defect.
    return bool(routes['incomplete'] or routes['node_context'] or
                any(f['code'] not in ('long_45','noncorner_45') for f in routes['findings']))


def load_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('placement', type=Path)
    parser.add_argument('--pcb', type=Path)
    parser.add_argument('--pcb-id')
    parser.add_argument('--inventory', type=Path,help='CLI snapshot with pad shapes')
    parser.add_argument('--origin-mm', nargs=2,type=float,default=[0,0],metavar=('X','Y'))
    parser.add_argument('--corner-mm',type=float,default=2)
    parser.add_argument('--strict',action='store_true',help='exit 1 on review items, excluding 45-degree length and fanout advisories')
    try:
        args=parser.parse_args()
        if not args.pcb and (args.inventory or args.pcb_id):
            parser.error('Use --pcb with --pcb-id or --inventory.')
        if args.corner_mm<=0 or not all(map(math.isfinite,[args.corner_mm]+args.origin_mm)):
            parser.error('Check the corner threshold and board origin.')
        layout,parts = compact(load_json(args.placement))
        report = dict(schema='pcb-style/v1',placement=layout,scope='placement')
        review = bool(layout['review'])
        if args.pcb:
            boards=[(d,r) for d,r in documents(args.pcb) if not args.pcb_id or d['uuid']==args.pcb_id]
            if len(boards)!=1:
                raise ValueError('Select exactly one board with --pcb-id.')
            doc,rows = boards[0]
            snapshot=load_json(args.inventory) if args.inventory else None
            pads,issues = read_pads(snapshot,doc['uuid'],args.origin_mm)
            check_snapshot(snapshot,rows)
            routes=route_style(rows,parts,pads,issues,args.origin_mm,args.corner_mm)
            report.update(scope='placement_and_routes',pcb_id=doc['uuid'],routes=routes)
            layer_map_cache = layer_map(rows)
            copper = {k: q for k, q in rows['LINE'].items()
                      if q.get('netName') and q['layerId'] in layer_map_cache}
            if copper:
                gate = check_lines(copper)
                report['routing_gate'] = gate
            review = review or route_review_needed(routes)
        advisory = (report.get('routing_gate',{}).get('status')=='ADVISORY' or
                    any(report.get('routes',{}).get('counts',{}).get(code)
                        for code in ('long_45','noncorner_45')))
        report['status']='REVIEW' if review else ('ADVISORY' if advisory else 'NO_FLAGS_IN_SCOPE')
        report['limits']=['Rectangular layout. Projected bounding boxes and keepouts only. Blank space may be needed.',
                          'Named straight copper, same-side capacitor bodies. Pad and simple fill context requires visual review.',
                          'Check actual copper, widths, pad gaps, return paths, labels, layer mapping and DRC separately.']
        print(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False))
        return int(args.strict and review)
    except (OSError,ValueError,TypeError,IndexError,KeyError,AttributeError,zipfile.BadZipFile) as exc:
        parser.error(str(exc))


if __name__=='__main__':
    raise SystemExit(main())
