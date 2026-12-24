# DEPRECATED (v5.9) for primary delivery signoff: authoritative tool is scripts/js/pcb_delivery_check.js.
# Retained for optional Shapely 2.x offline deliverable cross-check and test_pcb_delivery_review.py.
"""Read-only audit of the actual EasyEDA Pro deliverable. No DRC or SI inference."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
import math
from pathlib import Path
import zipfile

from pcb_geometry import documents, layer_map, MM_PER_MIL as MM
from pcb_finish import endpoint_kind
from pcb_trace import library, pin_index


def select(path, uid):
    boards = [z for d, z in documents(path) if d.get("uuid") == uid and uid]
    if len(boards) != 1:
        raise ValueError("Choose one matching PCB UUID")
    return boards[0]


def signature(t):
    return (t.get("layerId"), t.get("netName"), tuple(sorted(t.get("refs") or [])))


def drops(z):
    layers, classify = layer_map(z), endpoint_kind(z)
    stats, signatures, detail, issues = Counter(), Counter(), [], []
    for key, t in z.get("TEARDROP", {}).items():
        l, n, refs = signature(t)
        kind = classify(t)
        stats[kind] += 1
        signatures[l, n, refs] += 1
        reason = []
        if not n or l not in layers or not t.get("path") or kind == "unresolved":
            reason.append("BAD_OR_UNRESOLVED_RECORD")
        if not ({"LINE", "ARC"} & set(kind.split("+"))) and kind != "multiple_lines":
            reason.append("CHECK_ENDPOINT")
        if signatures[l, n, refs] > 1:
            reason.append("REPEATED_REFS")
        for ref in refs:
            for typ in ("LINE", "ARC", "PAD", "FILL", "POUR"):
                rec = z.get(typ, {}).get(ref)
                if rec and rec.get("layerId") not in (l, 12):
                    reason.append("LAYER_MISMATCH")
        if reason:
            issues.append(dict(id=key, reasons=reason, layer=l, net=n, refs=refs))
        detail.append((l,n,refs,json.dumps(t.get("path"),separators=(",",":"))))
    return dict(count=sum(stats.values()), by_kind=dict(stats),
                by_layer=dict(Counter(t[0] for t in detail)), to_check=issues), Counter(detail)


def line(t):
    return [tuple(t[p+c]*MM for c in ("X", "Y")) for p in ("start", "end")]


def return_offsets(rows):
    """Locate a straight trunk shifted aside and back. Not a reason to delete tuning."""
    graph = defaultdict(list)
    for key, t in rows:
        a,b = (tuple(round(x,4) for x in p) for p in line(t))
        if a != b:
            graph[a].append((b,key))
            graph[b].append((a,key))
    hits = []
    for p, edges in graph.items():
        if len(edges)!=2:
            continue
        for q,first in edges:
            if abs(p[0]-q[0])<.0002 or abs(p[1]-q[1])<.0002:
                continue
            trail=[p,q]
            keys=[first]
            for _ in range(3):
                links=graph[trail[-1]]
                if len(links)!=2:
                    break
                choices=[(b,k) for b,k in links if k!=keys[-1]]
                if len(choices)!=1 or choices[0][0] in trail:
                    break
                trail.append(choices[0][0])
                keys.append(choices[0][1])
            if len(trail)!=5:
                continue
            a,b,c,d,e=trail
            predecessor=next((u for u,k in edges if k!=first),None)
            if predecessor is None:
                continue
            for axis in (0,1):
                cross=1-axis
                if (predecessor[axis]<a[axis]<b[axis]<c[axis]<d[axis]<e[axis] and
                        abs(predecessor[cross]-a[cross])<=.001 and
                        abs(a[cross]-d[cross])<=.001 and abs(d[cross]-e[cross])<=.001 and
                        abs(b[cross]-c[cross])<=.001 and abs(b[cross]-a[cross])>.001):
                    hits.append(dict(start_mm=a,end_mm=d,offset_mm=round(abs(b[cross]-a[cross]),4),
                                     line_ids=keys[:3]))
    return hits


def pair_info(z, pair):
    a, b = pair
    if not a or not b or a == b:
        raise ValueError("Provide two distinct verified nets")
    layers = layer_map(z)
    result, review, lines = {}, [], {}
    for n in pair:
        lines[n] = defaultdict(list)
        for key,t in z.get("LINE",{}).items():
            if t.get("netName") == n and t.get("layerId") in layers:
                lines[n][t["layerId"]].append((key, t))
        if not lines[n]:
            review.append([n, "NO_LINE_GEOMETRY"])
        summary = {}
        for l, rows in lines[n].items():
            ends, skew, widths, length = defaultdict(list), [], set(), 0
            for key,t in rows:
                p, q = line(t)
                d = math.dist(p,q)
                if d == 0:
                    review.append([n, l, key, "ZERO_LENGTH"])
                    continue
                length += d
                widths.add(round(t["width"]*MM,4))
                angle = math.degrees(math.atan2(q[1]-p[1],q[0]-p[0]))
                if abs((angle+22.5)%45-22.5) > 0.5 and d >= .1:
                    skew.append(dict(id=key, angle_deg=round(angle,2), length_mm=round(d,3),
                                     start_mm=[round(x,4) for x in p]))
                for xy in (p,q):
                    ends[tuple(round(x,4) for x in xy)].append(angle)
            bends = [pt for pt,ang in ends.items() if len(ang)==2 and abs((ang[0]-ang[1]+90)%180-90)>.5]
            summary[l] = dict(line_mm=round(length,4), width_mm=sorted(widths),
                              segments=len(rows), turns=len(bends), bend_points_mm=bends,
                              off_grid=skew, branches=[pt for pt,ang in ends.items() if len(ang)>2])
            shifts=return_offsets(rows)
            summary[l]["out_and_back"]=shifts
            if shifts:
                review.append([n,l,"CHECK_OBSTACLE_OR_TUNING"])
            if skew:
                review.append([n,l,"CHECK_OFF_GRID"])
        other = {k:sum(t.get("netName")==n and t.get("layerId") in layers for t in z.get(k,{}).values())
                 for k in ("ARC","CARC","POLY","FILL","POUR")}
        if any(other.values()):
            review.append([n,"CHECK_NON_LINE_GEOMETRY",other])
        via = [[round(t["centerX"]*MM,4),round(t["centerY"]*MM,4)]
               for t in z.get("VIA",{}).values() if t.get("netName")==n]
        result[n] = dict(layers=summary, via_mm=via, drops_by_layer=dict(Counter(
            t.get("layerId") for t in z.get("TEARDROP",{}).values() if t.get("netName")==n)))
    if set(lines[a]) != set(lines[b]):
        review.append("DIFFERENT_LAYER_SETS")
    if len(result[a]["via_mm"]) != len(result[b]["via_mm"]):
        review.append("DIFFERENT_VIA_COUNTS")
    if result[a]["drops_by_layer"] != result[b]["drops_by_layer"]:
        review.append("CHECK_ASYMMETRIC_DROPS")
    for l in sorted(set(lines[a]) & set(lines[b])):
        x,y = [result[n]["layers"][l] for n in pair]
        if x["width_mm"] != y["width_mm"] or len(x["width_mm"])>1:
            review.append([l,"CHECK_WIDTH_TRANSITIONS"])
        if x["turns"] != y["turns"]:
            review.append([l,"CHECK_BEND_LOCATIONS"])
    return dict(nets=result, review=review)


def cluster(z, pins, names):
    from pcb_pour_keepout import shape
    from shapely.geometry import Point
    from shapely.ops import unary_union
    if len(names) != len(set(names)) or len(set(names)) < 2 or any(len(pins.get(p,()))!=1 or not pins[p][0] for p in names):
        raise ValueError("Supply distinct, supported unambiguous SMD pins")
    rows = [pins[p][0] for p in names]
    if len({(n,l) for n,l,_,_ in rows}) != 1:
        raise ValueError("Local copper candidates require the same layer and net")
    n,l = rows[0][:2]
    pts = {p:Point(q[0]*MM,q[1]*MM) for p,(_,_,q,_) in zip(names,rows)}
    solids, unknown, pours = [], [], []
    for key,t in z.get("FILL",{}).items():
        if (t.get("netName"),t.get("layerId")) != (n,l):
            continue
        try:
            if t.get("fillStyle")!="SOLID":
                raise ValueError("Check fill type")
            solids.append(shape(t["path"],MM))
        except (KeyError, TypeError, IndexError, ValueError):
            unknown.append(key)
    for key,t in z.get("POUR",{}).items():
        if (t.get("netName"),t.get("layerId")) == (n,l):
            pours.append(key)
    merged = unary_union(solids)
    common = any(all(g.covers(p) for p in pts.values()) for g in getattr(merged,"geoms",[merged]))
    return dict(pins=names, net=n, layer=l, single_solid_covers_centers=common,
                fill_ids_to_check=unknown, pour_ids_check_actual_result=pours,
                action="VERIFY_REAL_COPPER" if common else "COMPARE_LOCAL_COPPER_OR_KEEP_TRACE")


def audit(z, expected=None, pairs=(), groups=(), pins=None):
    summary, actual = drops(z)
    block, review = [], []
    if not summary["count"] and any(t.get("netName") and t.get("layerId") in layer_map(z)
                                   for kind in ("LINE","ARC") for t in z.get(kind,{}).values()):
        block.append("NO_NATIVE_TEARDROPS_CHECK_ALL_ELIGIBLE_JOINTS")
    if summary["to_check"]:
        review.append("VERIFY_NATIVE_REFS")
    if summary["count"] and not any("pad" in k.lower() for k in summary["by_kind"]):
        review.append("NO_CONFIRMED_PAD_REFS_CHECK_PAD_COVERAGE")
    if expected is not None:
        baseline, wanted = drops(expected)
        if not baseline["count"]:
            raise ValueError("Expected copy has no native drops")
        missing, extra = wanted-actual, actual-wanted
        summary["expected_count"] = baseline["count"]
        summary["missing_or_changed"] = [dict(layer=l,net=n,refs=refs,count=v) for (l,n,refs,path),v in missing.items()]
        if missing:
            block.append("MISSING_OR_CHANGED_FROM_APPROVED_COPY")
        if extra:
            review.append("NEW_OR_CHANGED_FROM_APPROVED_COPY")
    pair_results = [pair_info(z,p) for p in pairs]
    if any(p["review"] for p in pair_results):
        review.append("CHECK_PAIR_GEOMETRY")
    areas = [cluster(z,pins,g) for g in groups]
    if areas:
        review.append("VERIFY_LOCAL_COPPER_CHOICE")
    return dict(status="BLOCK" if block else "REVIEW" if review else "NO_FLAGS_IN_SCOPE",
                blocks=block,review=review,teardrops=summary,pairs=pair_results,clusters=areas,
                limits="Saved records only. No endpoint coverage, copper clearance, impedance or timing proof. "
                       "Turns use common LINE endpoints only. Check actual pads, vias, branches, arcs and pours.")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("board",type=Path)
    ap.add_argument("--pcb-id",required=True)
    ap.add_argument("--approved",type=Path,help="Reviewed drop-bearing export of the SAME PCB revision")
    ap.add_argument("--pair",nargs=2,action="append",default=[])
    ap.add_argument("--cluster",nargs="+",action="append",default=[])
    args=ap.parse_args()
    try:
        doc=select(args.board,args.pcb_id)
        baseline=None
        if args.approved:
            if args.approved.samefile(args.board):
                raise ValueError("Use a separately reviewed file as baseline")
            baseline=select(args.approved,args.pcb_id)
        pins=pin_index(doc,library(args.board)) if args.cluster else None
        report=audit(doc,baseline,args.pair,args.cluster,pins)
        report.update(pcb_id=args.pcb_id,file=args.board.name,sha256=sha256(args.board.read_bytes()).hexdigest())
        print(json.dumps(report,indent=2,ensure_ascii=False,allow_nan=False))
        return int(report["status"]!="NO_FLAGS_IN_SCOPE")
    except (OSError,KeyError,TypeError,ValueError,IndexError,AttributeError,ImportError,zipfile.BadZipFile) as e:
        ap.error(str(e))


if __name__=="__main__":
    raise SystemExit(main())
