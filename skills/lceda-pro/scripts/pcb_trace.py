"""Read-only endpoint-chain screening for EasyEDA Pro exports. No copper connectivity inference."""
import argparse
from collections import defaultdict, Counter
import json
import math
from pathlib import Path
import zipfile
from pcb_geometry import documents, layer_map
from pcb_finish import arc_geometry
from pcb_net_profile import fields


def library(path):
    result = {}
    def parse(stream):
        current = None
        for raw in stream:
            if not raw.strip():
                continue
            header, body = raw.decode("utf-8-sig").strip().split("||", 1)
            if body.endswith("|"):
                body = body[:-1]
            hdr = json.loads(header)
            kind = hdr["type"]
            if kind == "DOCHEAD":
                doc = json.loads(body)
                current = None
                if doc.get("docType") == "FOOTPRINT":
                    uid = doc["uuid"]
                    if uid in result:
                        raise ValueError("Duplicate footprint document " + uid)
                    current = result[uid] = defaultdict(dict)
            elif current is not None and kind in ("PAD", "CANVAS"):
                if body.strip():
                    current[kind][hdr["id"]] = json.loads(body)
                else:
                    current[kind].pop(hdr["id"], None)
    if path.suffix.lower() == ".epru":
        with path.open("rb") as stream:
            parse(stream)
    else:
        with zipfile.ZipFile(path) as archive:
            for source in archive.namelist():
                if source.lower().endswith(".epru"):
                    with archive.open(source) as stream:
                        parse(stream)
    return result


def position(c, pad, origin):
    x = pad["centerX"] - origin["originX"]
    y = pad["centerY"] - origin["originY"]
    if c["layerId"] == 2:
        y = -y
    angle = math.radians(c.get("angle", 0))
    return (c["x"]+x*math.cos(angle)-y*math.sin(angle),
            c["y"]+x*math.sin(angle)+y*math.cos(angle))


def pin_index(r, lib):
    attrs = defaultdict(dict)
    for a in r["ATTR"].values():
        attrs[a["parentId"]][a["key"]] = a.get("value")
    pins = defaultdict(list)
    for key, item in r["PAD_NET"].items():
        f = fields(key)
        if len(f) != 4 or not item.get("padNet"):
            continue
        _, ident, num, pid = f
        name = str(attrs[ident].get("Designator") or ident)+"."+str(num)
        c = r["COMPONENT"].get(ident, {})
        fp = lib.get(attrs[ident].get("Footprint"), {})
        pad = fp.get("PAD", {}).get(pid, {})
        origins = list(fp.get("CANVAS", {}).values())
        datum = None
        if (c.get("layerId") in (1, 2) and len(origins) == 1 and
                all(k in origins[0] for k in ("originX","originY")) and
                pad.get("layerId") == 1 and pad.get("num") == num and not pad.get("hole")):
            size = pad.get("defaultPad", {})
            radius = min(size.get("width",0), size.get("height",0))/2
            if radius > 0 and size.get("padType") in ("RECT","ELLIPSE","OVAL"):
                datum = (item["padNet"], c["layerId"], position(c,pad,origins[0]), radius)
        pins[name].append(datum)
    return pins


def trace(r, pins, start, end):
    if start == end or any(len(pins.get(k,[])) != 1 or not pins[k][0] for k in (start,end)):
        raise ValueError("Need distinct, unique supported SMD pins with local footprint geometry: "+start+"/"+end)
    a,b = pins[start][0], pins[end][0]
    net = a[0]
    if b[0] != net:
        raise ValueError("Different nets: "+start+"/"+end)
    layers = layer_map(r)
    adj = defaultdict(list)
    edges = {}
    bad = []
    def point(v, prefix):
        return tuple(round(v[prefix+k],4) for k in ("X","Y"))
    for kind in ("LINE","ARC"):
        for ident,v in r[kind].items():
            if v.get("netName") != net or v["layerId"] not in layers:
                continue
            s,t = [(v["layerId"],)+point(v,k) for k in ("start","end")]
            if kind == "ARC":
                shape = arc_geometry(v)
                if shape is None:
                    bad.append(ident)
                    continue
                length = shape[1]
            else:
                length = math.hypot(v["startX"]-v["endX"],v["startY"]-v["endY"])*.0254
            key = kind,ident
            edges[key] = (length,v)
            adj[s].append((t,key))
            adj[t].append((s,key))
    by_xy = defaultdict(list)
    for node in adj:
        by_xy[node[1:]].append(node)
    for ident,v in r["VIA"].items():
        if v.get("netName") != net:
            continue
        mouths = by_xy.get(point(v,"center"),[])
        for _, lid, pt, _radius in (a,b):
            center = point(v, "center")
            if mouths and math.hypot(center[0]-pt[0],center[1]-pt[1])<=.0002 and (lid,)+center not in mouths:
                mouths.append((lid,)+center)
        if len(mouths) < 2:
            continue
        key = ("VIA",ident)
        edges[key] = (0,v)
        for s in mouths:
            for t in mouths:
                if t != s:
                    adj[s].append((t,key))
    out = dict(net=net,pins=[start,end],status="REVIEW",invalid_arcs=bad,
               other_objects={kind:sum(v.get("netName")==net for v in r[kind].values())
                              for kind in ("POUR","FILL","POLY","CARC","TEARDROP","VIA")})
    nodes = []
    offsets = []
    for _,layer,pt,radius in (a,b):
        hits = sorted((math.hypot(x-pt[0],y-pt[1]),(lid,x,y))
                      for lid,x,y in adj if lid==layer and math.hypot(x-pt[0],y-pt[1])<=radius)
        tips = [hit for hit in hits if len(adj[hit[1]]) == 1]
        if len(tips) == 1:
            hits = tips
        if len(hits)!=1:
            return dict(out,status="PAD_ENDPOINT_REVIEW",candidate_count=len(hits),pin=out["pins"][len(nodes)])
        offsets.append(round(hits[0][0],5))
        nodes.append(hits[0][1])
    out["pad_offsets_mil"] = offsets
    now,goal = nodes
    used = set()
    chain = []
    if now==goal:
        return dict(out,status="COINCIDENT_ENDPOINTS")
    if len(adj[now]) != 1:
        return dict(out,status="BRANCH",stop_layer_xy_mil=now)
    while now != goal:
        options = [(t,k) for t,k in adj[now] if k not in used]
        if len(options)!=1:
            near = sorted((math.hypot(x-now[1],y-now[2]), (lid,x,y))
                          for lid,x,y in adj if lid == now[0] and (lid,x,y)!=now and len(adj[lid,x,y])==1 and math.hypot(x-now[1],y-now[2]) <= 1.0)
            if not options and near:
                out["nearby_tip_within_1mil"] = [round(near[0][0],6),near[0][1]]
            return dict(out,status="BRANCH" if options else "ENDPOINT_GAP",
                        stop_layer_xy_mil=now,steps=len(chain))
        now,k = options[0]
        used.add(k)
        chain.append(k)
    if len(adj[goal])!=1:
        return dict(out,status="BRANCH",stop_layer_xy_mil=goal)
    breakdown = Counter()
    via_list = []
    order = [a[1]]
    for kind,ident in chain:
        length,v = edges[kind,ident]
        if kind == "VIA":
            via_list.append(dict(id=ident,xy_mil=point(v,"center"),type=v.get("viaType"),
                                 drill_mil=v.get("holeDiameter"),land_mil=v.get("viaDiameter")))
        else:
            layer = v["layerId"]
            if not order or order[-1]!=layer:
                order.append(layer)
            breakdown[layer,v["width"],kind]+=length
    if order[-1] != b[1]:
        order.append(b[1])
    return dict(out,status="CANDIDATE",layers=order,vias=via_list,
                planar_mm=round(sum(breakdown.values()),6),
                by_layer=[dict(layer=k,width_mil=w,kind=kind,mm=round(x,6))
                          for (k,w,kind),x in sorted(breakdown.items())],
                unused_tracks=sum(k[0]!="VIA" for k in edges if k not in used),
                track_ids=[i for kind,i in chain if kind!="VIA"])


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("project",type=Path)
    ap.add_argument("--pcb-id")
    ap.add_argument("--path",nargs=2,action="append",required=True,metavar=("PIN","PIN"))
    args=ap.parse_args()
    try:
        boards=[(d,r) for d,r in documents(args.project) if not args.pcb_id or d["uuid"]==args.pcb_id]
        if len(boards)!=1:
            raise ValueError("Select one PCB with --pcb-id")
        d,r=boards[0]
        pins=pin_index(r,library(args.project))
        print(json.dumps(dict(pcb=d["uuid"],paths=[trace(r,pins,*pair) for pair in args.path],
              limits="仅为端点几何候选。优先盘内唯一线端，孔心与焊盘中心差不超过 0.0002 mil 时补入该盘层。坐标保留四位 mil，过孔按同心端点候选换层。未解铜形、交叠、中段分支、孔跨层或封装延时。断点不等于开路。"),
              ensure_ascii=False,indent=2,allow_nan=False))
    except (KeyError,ValueError,TypeError,OSError,zipfile.BadZipFile) as exc:
        ap.error(str(exc))


if __name__=="__main__":
    main()
