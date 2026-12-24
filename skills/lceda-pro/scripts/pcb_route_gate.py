# DEPRECATED (v5.9) for standard JSON workflow: authoritative gate is scripts/js/pcb_route_gate.js.
# Retained for offline .epro2/EasyEDA Pro record-stream cross-check and test_pcb_route_gate.py.
"""RT-13. Read a complete candidate in mm, a PCB snapshot or an EasyEDA Pro export.
Diagonal lengths are advisory. Exit 1 means a protected baseline changed.
Exit 2 means invalid or incomplete input. This tool does not check electrical compliance.
"""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import zipfile

from pcb_geometry import documents, layer_map, MM_PER_MIL

REPORT_MM = 2.0  # Comparison level only. Do not reject candidates by length.
GAP = 0.25
EPS = .0002
MIN_ANGLE = 5.0


def copper_layer(layer):
    return type(layer) is int and (layer in (1, 2) or 15 <= layer <= 46)


def number(value):
    if type(value) not in (float, int) or not math.isfinite(value):
        raise ValueError('Expected a finite coordinate or width')
    return value


def point(p, scale):
    if not isinstance(p, (tuple, list)) or len(p) != 2:
        raise ValueError('Expected an XY pair')
    return tuple(round(number(x) * scale, 5) for x in p)


def read_input(path, pcb_id):
    if path.suffix.lower() == '.json':
        obj = json.loads(path.read_text(encoding='utf-8-sig'))
        if obj.get('ok') is False:
            raise ValueError('Failed inventory')
        data = obj.get('value', obj)
        uuid = data.get('document', {}).get('id')
        if pcb_id and uuid != pcb_id:
            raise ValueError('PCB identity mismatch')
        if data.get('schema') != 'easyeda-pcb-snapshot/v1' and data.get('unit') != 'mm':
            raise ValueError('Plan requires unit=mm and lines with start_mm and end_mm')
        rows = {}
        for num, line in enumerate(data['lines']):
            layer = line['layer']
            if type(layer) is not int or layer < 1:
                raise ValueError('Invalid layer id')
            if not copper_layer(layer):
                if data.get('schema') == 'easyeda-pcb-snapshot/v1':
                    continue
                raise ValueError('Plan contains non-copper layer')
            key = str(line.get('id', num))
            if key in rows:
                raise ValueError('Duplicate line id: ' + key)
            x, y = point(line['start_mm'], 1)
            u, v = point(line['end_mm'], 1)
            rows[key] = dict(netName=line['net'], layerId=line['layer'],
                             startX=x, startY=y, endX=u, endY=v, width=line['width_mm'])
        return uuid, rows, 1, None
    candidates = [(d, r) for d, r in documents(path) if not pcb_id or d['uuid'] == pcb_id]
    if len(candidates) != 1:
        raise ValueError('Select exactly one PCB with --pcb-id')
    doc, rows = candidates[0]
    layers = layer_map(rows)
    lines = {k:v for k,v in rows['LINE'].items() if v['layerId'] in layers}
    return doc['uuid'], lines, MM_PER_MIL, rows


def layout(rows):
    return {k: tuple(c.get(f) for f in ('x','y','angle','layerId','locked'))
            for k,c in rows['COMPONENT'].items()}


def changes(before, after):
    """Only compare exports made using the same channel, not a separate reference design."""
    result = []
    if layout(before) != layout(after):
        result.append('COMPONENT_PLACEMENT')
    for k in ('RULE','RULE_SELECTOR','RULE_TEMPLATE','PAD_NET','NET','LAYER_PHYS'):
        if before.get(k, {}) != after.get(k, {}):
            result.append(k)
    # New exclusions are checked separately. Existing restrictions must survive routing.
    if any(after.get('REGION',{}).get(i) != r for i,r in before.get('REGION',{}).items()):
        result.append('REGION')
    for kind in ('LINE','POLY','ARC','FILL'):
        outline = lambda board: {i:p for i,p in board.get(kind, {}).items() if p.get('layerId') == 11}
        if outline(before) != outline(after):
            result.append('OUTLINE_' + kind)
    return result


def check_lines(lines, scale=MM_PER_MIL):
    """Measure sloping paths by net and layer without resetting at width changes or T junctions."""
    groups = defaultdict(list)
    for key, q in lines.items():
        net, layer = q['netName'], q['layerId']
        if not isinstance(net, str) or not net.strip() or type(layer) is not int or layer <= 0:
            raise ValueError('Unknown net or invalid layer: ' + str(key))
        if number(q['width']) <= 0:
            raise ValueError('Nonpositive width: ' + str(key))
        a,b = (point([q[p+'X'],q[p+'Y']],scale) for p in ('start','end'))
        if a == b:
            raise ValueError('Zero length: ' + str(key))
        if b < a:
            a,b = b,a
        groups[net,layer].append((a,b,str(key)))
    if not groups:
        raise ValueError('No named copper lines to inspect')
    long, review = [], []
    for (net, layer), edges in groups.items():
        # In each of the two possible diagonal directions, both coordinates must
        # advance monotonically. A short axial jog must not hide a diagonal trunk.
        for sign in (1,-1):
            slopes, jogs = [], defaultdict(list)
            for a,b,key in edges:
                dx,dy=b[0]-a[0],b[1]-a[1]
                length = math.hypot(dx,dy)
                if min(abs(dx),abs(dy)) <= EPS:
                    if length <= GAP + EPS:
                        if dx+sign*dy < 0:
                            a,b=b,a
                        jogs[a].append((b,key))
                    continue
                if dy*sign <= 0:
                    continue
                angle = math.degrees(math.atan2(min(dx,abs(dy)),max(dx,abs(dy))))
                if angle < MIN_ANGLE:
                    review.append(dict(net=net,layer=layer,code='off_axis',start_mm=a,
                                       end_mm=b,length_mm=round(length,5),line_ids=[key]))
                    continue
                slopes.append((a,b,key,length))
            # Best monotone chain ending at each vertex. Retain links across
            # a short jog, even at branch points. The jog does not count as diagonal length.
            ends, chains, continued = {}, {}, set()
            starts = {e[0] for e in slopes}
            for a,b,key,length in sorted(slopes, key=lambda s:s[0][0]+sign*s[0][1]):
                origin, distance, diag, links = ends.get(a, (a,0,(),()))
                if diag:
                    continued.add(diag[-1])
                chain = (origin, distance+length, diag+(key,), links)
                chains[key] = (b,chain)
                # Consecutive axial fragments may themselves have been split.
                # Keep only the shortest cumulative connector to each vertex.
                stack = [(b,0.,())]
                visited = {}
                while stack:
                    pos, walked, ids = stack.pop()
                    if walked >= visited.get(pos, math.inf):
                        continue
                    visited[pos] = walked
                    if pos in starts and (pos not in ends or ends[pos][1]<chain[1]):
                        ends[pos] = (*chain[:3], links+ids)
                    for dest, jid in jogs.get(pos, ()):
                        step = walked+math.hypot(dest[0]-pos[0],dest[1]-pos[1])
                        if step <= GAP+EPS:
                            stack.append((dest, step, ids+(jid,)))
            for key,(b,(origin,distance,diag,links)) in chains.items():
                if key in continued or distance < REPORT_MM-.00002:
                    continue
                long.append(dict(code='stair_diagonal' if links else 'long_diagonal',
                                 net=net,layer=layer,start_mm=origin,end_mm=b,
                                 length_mm=round(distance,5),line_ids=list(diag),jog_ids=list(links)))
    long.sort(key=lambda p:-p['length_mm'])
    return dict(status='ADVISORY' if long or review else 'NO_FLAGS_IN_SCOPE',
                threshold_mm=REPORT_MM, threshold_role='report_only', checked_lines=len(lines),
                blocked=0, diagonal_count=len(long), off_axis_count=len(review),
                longest_reported_mm=long[0]['length_mm'] if long else None,
                by_layer=dict(Counter(f['layer'] for f in long)), findings=long,
                review=review, scope='Straight copper only. Length and count are advisory. '
                'Check return paths, timing, coupling, DRC, vias and other design constraints separately.')


def inspect_file(path, pcb_id=None, before=None):
    uuid, lines, scale, rows = read_input(path, pcb_id)
    result=check_lines(lines,scale)
    result['pcb_id']=uuid
    if before:
        if rows is None or before.suffix.lower()=='.json':
            raise ValueError('--before needs two PCB exports from the same channel')
        prev, _, _, old = read_input(before,uuid)
        if prev!=uuid:
            raise ValueError('PCB changed')
        result['changed_sections']=changes(old,rows)
        if result['changed_sections']:
            result['status']='BLOCK'
            result['blocked']=len(result['changed_sections'])
    return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('--before',type=Path)
    parser.add_argument('--pcb-id')
    parser.add_argument('--output',type=Path)
    args=parser.parse_args()
    try:
        result=inspect_file(args.source,args.pcb_id,args.before)
        data=json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False)
        if args.output:
            if args.output.suffix.lower()!='.json' or args.output.resolve() in {
                    p.resolve() for p in (args.source,args.before) if p}:
                raise ValueError('Use a separate JSON output file')
            args.output.write_text(data+'\n',encoding='utf-8')
            print(result['status'], 'diagonals', result['diagonal_count'], 'off_axis', result['off_axis_count'],
                  'protected_changes',result['blocked'],args.output)
        else:
            print(data)
        return int(result['status']=='BLOCK')
    except (ValueError,AttributeError,TypeError,IndexError,KeyError,OSError,OverflowError,zipfile.BadZipFile) as exc:
        parser.error(str(exc))


if __name__=='__main__':
    raise SystemExit(main())
