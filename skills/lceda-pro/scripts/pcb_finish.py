"""Profile native teardrops, route arcs, net colors, copper zones and line style without editing EasyEDA."""
from collections import Counter, defaultdict
import json
import math
import re
from pcb_geometry import layer_map, line_runs, round_mm, has_result_geometry, pour_parent


def arc_geometry(a):
    """Unsigned centerline length. A full circle needs a center or a different record."""
    try:
        angle = math.radians(abs(a['angle']))
        chord = math.hypot(a["endX"]-a["startX"], a["endY"]-a["startY"])
        if not (0 < angle < 2*math.pi and 0 < chord < math.inf):
            return None
        radius = chord / (2*math.sin(angle/2))
        return radius * .0254, radius * angle * .0254
    except (ValueError, TypeError, KeyError, OverflowError):
        return None


def endpoint_kind(r):
    lookup = defaultdict(set)
    for k, item in r['PAD_NET'].items():
        if not k.startswith('['):
            continue
        parts = json.loads(k)
        if len(parts) == 4 and parts[2] and item.get('padNet'):
            for join in ('', '-'):
                lookup[str(parts[1])+join+str(parts[3])].add(item['padNet'])

    def classify(t):
        kinds = []
        for ref in t.get('refs') or []:
            match = [kind for kind in ('VIA','LINE','ARC','PAD','POUR','FILL') if ref in r[kind]]
            if len(match)==1 and r[match[0]][ref].get('netName')==t.get('netName'):
                kinds.append(match[0])
            elif not match and lookup.get(ref)=={t.get('netName')}:
                kinds.append('component_pad_candidate')
            else:
                return 'unresolved'
        if not kinds:
            return 'unresolved'
        if all(kind=='LINE' for kind in kinds):
            return 'line_only' if len(kinds)==1 else 'multiple_lines'
        return '+'.join(sorted(kinds))
    return classify


def power_review(r, layers):
    """Board-level hints. Boundary commands are distinct from poured results."""
    def curves(obj):
        paths = obj.get("path") or []
        if paths and not isinstance(paths[0], list):
            paths = [paths]
        return any(isinstance(p, list) and ("ARC" in p or "CARC" in p or
                   (len(p)==7 and p[0]=="R" and isinstance(p[-1],(int,float)) and p[-1]>0))
                   for p in paths)

    metrics = {}
    for kind in ("FILL","POUR"):
        items = [x for x in r.get(kind,{}).values() if x.get("layerId") in layers]
        metrics[kind] = {"count":len(items), "with_curve_commands":sum(map(curves,items))}
    targets = {p.get("layerId") for p in r.get("POUR",{}).values()}
    flags = []
    for key, item in r.get("REGION",{}).items():
        if item.get("regionType")!="PROHIBIT" or "COPPER" not in (item.get("prohibitType") or []):
            continue
        layer = item.get("layerId")
        if layer not in layers or layer not in targets:
            flags.append(dict(id=key,layer=layer,reason="CHECK_LAYER_SCOPE" if layer not in layers
                              else "NO_POUR_BOUNDARY_ON_LAYER"))
    count = len(r.get("TEARDROP",{}))
    return dict(copper_boundaries=metrics,keepouts_to_review=flags,
                check_missing_teardrops=not count and any(x.get("netName") and x.get("layerId") in layers
                    for k in ("LINE","ARC") for x in r.get(k,{}).values()),
                scope="Review only. Check arc tangency, copper, intersections, reservations and pad arrays separately.")


def finish_report(r):
    layers = layer_map(r)
    classify = endpoint_kind(r)
    drops, native, colors = Counter(), [], defaultdict(list)
    for k, meta in r['NET'].items():
        value = meta.get('specialColor')
        if value and k.startswith('['):
            parts = json.loads(k)
            if len(parts)==2 and parts[1]:
                colors[str(value).upper()].append(parts[1])
    saved = Counter()
    orphan = 0
    for key,obj in r['POURED'].items():
        pid = pour_parent(key,obj)
        if pid not in r['POUR']:
            orphan += 1
        elif has_result_geometry(obj):
            saved[pid] += 1
    lines = {k:a for k,a in r['LINE'].items() if a.get('netName') and a.get('layerId') in layers}
    run_lengths = Counter()
    run_counts = Counter()
    max45 = None
    for (a,b),keys in line_runs(lines):
        dx,dy = abs(a[2]-b[2]),abs(a[3]-b[3])
        kind = 'axis' if min(dx,dy)<.01 else 'diag45' if abs(dx-dy)<.01 else 'other'
        length = math.hypot(dx,dy)*.0254
        run_lengths[kind] += length
        run_counts[kind] += 1
        if kind=='diag45' and (not max45 or length>max45['mm']):
            max45 = dict(mm=length, layer=a[0], net=a[1], line_ids=keys)
    if max45:
        max45['mm']=round(max45['mm'],4)
    total = sum(run_lengths.values())
    layer_stats=[]
    for lid,desc in layers.items():
        def subset(kind):
            return [v for v in r[kind].values() if v.get('layerId')==lid]
        fills=Counter(v.get('netName') or '(unnamed)' for v in subset('FILL'))
        planes=Counter(s.get('netName') or '(unnamed)' for obj in r['LAYER_FILL'].values()
                       for s in obj.get('fill',[]) if s.get('layerId')==lid and s.get('path'))
        pours=[dict(net=v.get('netName'),order=v.get('order'),identifier=k,nonempty_results=saved[k])
               for k,v in r['POUR'].items() if v.get('layerId')==lid]
        layer_stats.append(dict(layer_id=lid, name=desc.get('layerName'),
             named_line_count=sum(a.get('layerId')==lid for a in lines.values()),
             teardrops=len(subset('TEARDROP')),fixed_fills=fills,plane_shapes=planes,pours=pours,
             copper_restrictions=sum('COPPER' in (a.get('prohibitType') or []) for a in subset('REGION'))))
    for t in r['TEARDROP'].values():
        drops[classify(t)] += 1
    for k,a in r['ARC'].items():
        if a.get('layerId') in layers and a.get('netName'):
            g=arc_geometry(a)
            native.append(dict(id=k,net=a['netName'],layer=a['layerId'],angle_deg=a.get('angle'),
                 radius_mm=round(g[0],6) if g else None,arc_mm=round(g[1],6) if g else None))
    return dict(power_review=power_review(r,layers),net_colors=dict(colors), colored_net_count=sum(len(x) for x in colors.values()),
        teardrop_count=sum(drops.values()),teardrop_refs=dict(drops),
        teardrops_with_arc_command=sum('ARC' in (v.get('path') or []) for v in r['TEARDROP'].values()),
        native_copper_arcs=native,layer_inventory=layer_stats,unmatched_poured=orphan,
        regions_by_layer=dict(Counter(str(v.get('layerId')) for v in r['REGION'].values() if 'COPPER' in (v.get('prohibitType') or []))),
        line_style=dict(runs=run_counts,mm={k:round(v,4) for k,v in run_lengths.items()},
                       axis_percent=round(100*run_lengths['axis']/total,2) if total else None, longest_45=max45),
        designator_visibility=dict(Counter(str(v.get('valueVisible')) for v in r['ATTR'].values() if v.get('key')=='Designator')),
        scope="Board totals, not filtered. LINE style excludes arcs. Refs are hints, not coverage. Saved boundaries, names, colors and results do not prove continuity or correct clearance.")
