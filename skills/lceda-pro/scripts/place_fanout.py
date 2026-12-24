"""First-row via capacity for axis-aligned SMD pads. Millimeters, Y up. Geometry screen only."""
import argparse
import json
import math
import sys
from functools import lru_cache
from itertools import combinations
from pathlib import Path

EPS = 1e-9
DIRECTION = {"N": (0,1), "E": (1,0), "S": (0,-1), "W": (-1,0)}


def distance(a, b):
    """Minimum distance between closed rectangles, including points and axis segments."""
    return math.hypot(max(a[0]-b[2],b[0]-a[2],0), max(a[1]-b[3],b[1]-a[3],0))


def select(names, conflicts):
    """Exact independent set for a small local group. Select each site at most once."""
    adj = {n:set() for n in names}
    for a,b in conflicts:
        adj[a].add(b)
        adj[b].add(a)

    @lru_cache(None)
    def best(left):
        if not left:
            return ()
        n = min(left,key=lambda k:(-len(left & adj[k]), k))
        rest = left-{n}
        take = (n,)+best(rest-adj[n])
        if not (rest & adj[n]):
            return take
        return max(take, best(rest), key=len)
    return sorted(best(frozenset(names)))


def screen(data):
    def val(k):
        n = float(data["rules"][k])
        if not math.isfinite(n) or n < 0:
            raise ValueError(k)
        return n
    dia, hole, width = map(val,("diameter","drill","width"))
    vp, hp, tp = map(val,("via_pad","hole_pad","trace_pad"))
    vv, hh, tv, tt = map(val,("via_via","hole_hole","trace_via","trace_trace"))
    ht, hv, inset = map(val,("hole_trace","hole_via","extra"))
    if not 0 < hole < dia or not 0 < width <= dia:
        raise ValueError("复核孔、外径和试线宽度")
    vp_dist = max(dia/2+vp, hole/2+hp)
    vv_dist = max(dia+vv, hole+hh, (dia+hole)/2+hv)
    vt_dist = max(dia/2+tv, hole/2+ht)+width/2
    boxes, sides, escape = {}, {}, {}
    for row in data["pads"]:
        k, side, bounds = row["id"], row["side"], tuple(map(float,row["box"]))
        if not isinstance(k,str) or not k or k in boxes or side not in ("top","bottom","both"):
            raise ValueError("焊盘 ID 或面错误")
        if len(bounds)!=4 or not all(map(math.isfinite,bounds)) or bounds[0]>=bounds[2] or bounds[1]>=bounds[3]:
            raise ValueError("矩形应为 xmin,ymin,xmax,ymax")
        boxes[k], sides[k] = bounds, side
        if "out" in row:
            if side=="both" or row["out"] not in DIRECTION:
                raise ValueError("仅支持正交表贴出线")
            escape[k] = row["out"]
    if not 1 <= len(escape) <= 36:
        raise ValueError("一次核算 1 至 36 个出线位置，分组时另核跨组冲突")
    sites, blocked, conflicts = {}, {}, []
    for k, direction in escape.items():
        x1,y1,x2,y2 = boxes[k]
        dx,dy = DIRECTION[direction]
        cx,cy = (x1+x2)/2,(y1+y2)/2
        x = cx+dx*((x2-x1)/2+vp_dist+inset)
        y = cy+dy*((y2-y1)/2+vp_dist+inset)
        via, line = (x,y,x,y), (min(cx,x),min(cy,y),max(cx,x),max(cy,y))
        for other, rect in boxes.items():
            if distance(via,rect)+EPS < vp_dist or (
                    other != k and sides[other] in (sides[k],"both") and
                    distance(line,rect)+EPS < width/2+tp):
                blocked.setdefault(k,[]).append(other)
        sites[k] = dict(out=direction, via=via, line=line)
    viable = sorted(set(sites)-set(blocked))
    for i,j in combinations(viable,2):
        a,b = sites[i], sites[j]
        if (distance(a["via"],b["via"])+EPS < vv_dist or
            min(distance(a["via"],b["line"]),distance(b["via"],a["line"]))+EPS < vt_dist or
            (sides[i] == sides[j] and distance(a["line"],b["line"])+EPS < width+tt)):
            conflicts.append([i,j])
    selected = select(viable,conflicts)
    return dict(scope="straight_first_row_only", via_pad_center_mm=vp_dist,
                via_pitch_mm=vv_dist, capacity=len(selected), example=selected,
                individually_clear=viable, blocked_by=blocked, conflicts=conflicts, sites=sites)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest")
    args = parser.parse_args()
    try:
        data = json.loads(Path(args.manifest).read_text(encoding="utf-8-sig"))
        result = screen(data)
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except (KeyError,TypeError,ValueError,OSError,OverflowError) as exc:
        print("输入错误 " + str(exc),file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
