"""Compare complete EasyEDA pad-to-pad ratlines (mil) on two placement snapshots (mm)."""
import argparse
import json
import math
import sys
from collections import Counter
from pathlib import Path


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def crossing(a, b, c, d):
    """Strict interior crossing. Exclude collinearity, endpoint touches and zero lengths."""
    ux, uy = b[0]-a[0], b[1]-a[1]
    vx, vy = d[0]-c[0], d[1]-c[1]
    det = ux*vy - uy*vx
    if abs(det) <= 1e-14 * math.hypot(ux,uy) * math.hypot(vx,vy):
        return None
    x, y = c[0]-a[0], c[1]-a[1]
    t, u = (x*vy-y*vx)/det, (x*uy-y*ux)/det
    if 1e-10 < t < 1-1e-10 and 1e-10 < u < 1-1e-10:
        return (a[0]+t*ux, a[1]+t*uy)
    return None


def xy(obj, unit=1):
    pt = tuple(float(obj[k])*unit for k in (("x_mm", "y_mm") if unit == 1 else ("x", "y")))
    if not all(map(math.isfinite, pt)):
        raise ValueError("坐标必须有限")
    return pt


def analyse(board, raw, focus, half, exclude):
    rats = raw.get("rats", raw)
    items = rats["items"]
    if rats["hasMore"] or rats["total"] != len(items) or not items:
        raise ValueError("需要未裁剪的非空飞线全集，检查分页和过滤器")
    parts, pads = {}, {}
    for p in board["parts"]:
        ref = p["ref"]
        if ref in parts:
            raise ValueError("重复位号 " + ref)
        parts[ref] = xy(p)
        for pad in p["pads"]:
            if pad["id"] in pads:
                raise ValueError("重复焊盘 ID")
            pads[pad["id"]] = (ref, str(pad["number"]), pad["net"], xy(pad))
    if focus and focus not in parts:
        raise ValueError("没有位号 " + focus)
    edges, seen, peak = [], set(), 0
    for item in items:
        ends, labels = [], []
        net = item["net"]
        key = frozenset([item["startId"], item["endId"]])
        if key in seen or len(key) != 2 or not net:
            raise ValueError("重复边、自环或空网络")
        seen.add(key)
        for side in ("start", "end"):
            ref, num, name, center = pads[item[side+"Id"]]
            point = tuple(round(v, 8) for v in xy(item[side], .0254))
            peak = max(peak, math.dist(point, center))
            if name != net or peak > .003:
                raise ValueError("飞线与焊盘不符，请核实网络、单位、原点或快照 " + ref+"."+num)
            ends.append(point)
            labels.append(ref+"."+num)
        length = math.dist(*ends)
        if "length" in item and not math.isclose(length, item["length"]*.0254, abs_tol=.003):
            raise ValueError("飞线长度与端点不符")
        edges.append(dict(net=net, pins=labels, ends_mm=ends, length_mm=length))

    pairs = []
    order = sorted(range(len(edges)), key=lambda i: min(p[0] for p in edges[i]["ends_mm"]))
    for ix, i in enumerate(order):
        a, b = edges[i]["ends_mm"]
        for jx in range(ix+1, len(order)):
            j = order[jx]
            c, d = edges[j]["ends_mm"]
            if min(c[0], d[0]) >= max(a[0], b[0]):
                break
            nets = [edges[k]["net"] for k in (i, j)]
            if nets[0] == nets[1]:
                continue
            pt = crossing(a, b, c, d)
            if pt is not None:
                local = bool(focus) and max(abs(x-y) for x,y in zip(pt, parts[focus])) <= half
                pairs.append(dict(edges=[i,j], nets=nets, xy_mm=pt, local=local))

    def stats(skip):
        lines = [e for e in edges if e["net"] not in skip]
        hits = [p for p in pairs if skip.isdisjoint(p["nets"])]
        return dict(edges=len(lines), zero_length=sum(e["length_mm"] < 1e-9 for e in lines),
                    length_mm=round(sum(e["length_mm"] for e in lines), 4),
                    crossings=len(hits), local=sum(p["local"] for p in hits) if focus else None,
                    by_net=dict(Counter(n for p in hits for n in p["nets"]).most_common()))
    summary = dict(all=stats(set()), filtered=stats(exclude), max_pad_error_mm=round(peak,6))
    return (dict(summary=summary, edges=edges, pairs=pairs),
            Counter(p[:3] for p in pads.values()), Counter(e["net"] for e in edges))


def compare(before, after, focus=None, half=4, exclude=()):
    if half <= 0 or not math.isfinite(half):
        raise ValueError("窗口半宽应为正数")
    skip = set(exclude)
    a, pads, nets = analyse(*before, focus, half, skip)
    b, pads_b, nets_b = analyse(*after, focus, half, skip)
    if pads != pads_b or nets != nets_b:
        raise ValueError("焊盘网表或逐网飞线数不一致，先核对连接状态和显示范围")
    if skip - set(nets):
        raise ValueError("排除列表含未出现的网络 " + str(skip-set(nets)))
    regressions = []
    for scope in ("all","filtered"):
        for key in ("crossings","local") if focus else ("crossings",):
            if b["summary"][scope][key] > a["summary"][scope][key]:
                regressions.append(scope+"."+key)
    return dict(focus=focus, half_mm=half, exclude=sorted(skip), before=a, after=b,
                regressions=regressions, g2="REVIEW" if regressions else "TRIAL_REQUIRED")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("base_board","base_rats","new_board","new_rats"):
        p.add_argument(name)
    p.add_argument("--focus")
    p.add_argument("--half", type=float, default=4)
    p.add_argument("--exclude", action="append", default=[])
    p.add_argument("--details", action="store_true")
    args = p.parse_args()
    try:
        result = compare((read(args.base_board),read(args.base_rats)),
                         (read(args.new_board),read(args.new_rats)),args.focus,args.half,args.exclude)
        if not args.details:
            for side in ("before","after"):
                result[side] = result[side]["summary"]
        print(json.dumps(result,ensure_ascii=False,indent=2))
        return int(bool(result["regressions"]))
    except (KeyError, TypeError, AttributeError, ValueError, OSError, OverflowError) as exc:
        print("输入错误 " + str(exc),file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
