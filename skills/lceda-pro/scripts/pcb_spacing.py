"""Read-only RT-04 screening of same-layer straight, parallel, named copper."""
import argparse
from collections import defaultdict, Counter
import json
import math
from pathlib import Path
import re
import zipfile
from pcb_geometry import documents, layer_map, line_runs


def measure(a,b,mode="center",basis="max"):
    (x,y),(u,v),w = a
    (i,j),(p,q),z = b
    length,other = math.hypot(u-x,v-y), math.hypot(p-i,q-j)
    if not length or not other or min(w,z)<=0:
        raise ValueError("线宽和长度必须为正")
    dx,dy = (u-x)/length,(v-y)/length
    if abs(dx*(q-j)-dy*(p-i)) > 1e-7*other:
        return None
    low,high = sorted(((i-x)*dx+(j-y)*dy,(p-x)*dx+(q-y)*dy))
    start,end = max(0,low), min(high,length)
    if end-start<=1e-7:
        return None
    center = abs(dx*(j-y)-dy*(i-x))
    gap = center - (w+z)/2
    ref = max(w,z) if basis=="max" else w
    target = 3*ref - ((w+z)/2 if mode=="center" else 0)
    return dict(center_mil=round(center,5),gap_mil=round(gap,5),
                target_gap_mil=round(target,5),overlap_mm=round((end-start)*.0254,5),
                start_xy_mil=[round(x+start*dx,4),round(y+start*dy,4)],
                end_xy_mil=[round(x+end*dx,4),round(y+end*dy,4)],
                below_3w=gap < target-1e-6)


def scan(r,subject,neighbor,mode="center",basis="max",pairs=()):
    layers = layer_map(r)
    lines = {k:v for k,v in r["LINE"].items() if v.get("layerId") in layers
             and v.get("netName") and (subject.search(v["netName"]) or neighbor.search(v["netName"]))}
    by_layer = defaultdict(list)
    for tips, members in line_runs(lines):
        layer,name = tips[0][:2]
        by_layer[layer].append((name,(tips[0][2:],tips[1][2:],lines[members[0]]["width"]),members))
    names = {v["netName"] for v in lines.values()}
    if not any(subject.search(n) for n in names) or not any(neighbor.search(n) for n in names):
        raise ValueError("选定网络没有可分析的带网 LINE")
    skip = {frozenset(x) for x in pairs}
    if any(len(x)!=2 or not x<=names for x in skip):
        raise ValueError("例外对须为两个不同且在筛选范围内的网络")
    rows, exceptions = [], []
    for layer,items in by_layer.items():
        for a,x,ids in items:
            if not subject.search(a):
                continue
            for b,y,other in items:
                if a==b or not neighbor.search(b):
                    continue
                if b<a and basis=="max" and subject.search(b) and neighbor.search(a):
                    continue
                result=measure(x,y,mode,basis)
                if result is None:
                    continue
                result.update(layer=layer,nets=[a,b],width_mil=[x[2],y[2]],line_ids=[ids,other])
                (exceptions if frozenset((a,b)) in skip else rows).append(result)
    rows.sort(key=lambda x:(not x["below_3w"],-x["overlap_mm"]))
    arc_review = Counter((v["layerId"],v["netName"]) for v in r.get("ARC",{}).values()
                         if v.get("layerId") in layers and v.get("netName") and
                         (subject.search(v["netName"]) or neighbor.search(v["netName"])))
    return dict(status="REVIEW",mode=mode,basis=basis,segments=rows,paired_review=exceptions,
                excluded_arcs=[dict(layer=k,net=n,count=q) for (k,n),q in sorted(arc_review.items())],
                below_count=sum(x["below_3w"] for x in rows),
                limits="仅同层异网平行直线，含非直接相邻走线。成对例外单列。漏查近似平行、弧、焊盘、覆铜、同网折返、层间耦合。未验阻抗、串扰与制造间距。")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("board",type=Path)
    p.add_argument("--pcb-id")
    p.add_argument("--subject",required=True,help="待查网络正则")
    p.add_argument("--neighbor",default=".",help="邻网正则")
    p.add_argument("--mode",choices=["center","gap"],default="center")
    p.add_argument("--basis",choices=["max","subject"],default="max")
    p.add_argument("--pair",nargs=2,action="append",default=[],help="已确认的一对网名，另列复查")
    a=p.parse_args()
    try:
        boards=[(d,r) for d,r in documents(a.board) if not a.pcb_id or d["uuid"]==a.pcb_id]
        if len(boards)!=1:
            raise ValueError("用 --pcb-id 指定唯一 PCB")
        d,r=boards[0]
        result=scan(r,re.compile(a.subject),re.compile(a.neighbor),a.mode,a.basis,a.pair)
        result["pcb"]=d["uuid"]
        print(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False))
    except (OSError,TypeError,KeyError,ValueError,re.error,zipfile.BadZipFile) as exc:
        p.error(str(exc))


if __name__=="__main__":
    main()
