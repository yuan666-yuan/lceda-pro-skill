#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""布局质量评分与坐标优化。纯标准库，不连 EDA。

为什么需要它
------------
`place_check.py` 只回答"有没有违规"，不回答"摆得好不好"。违规清零的布局
依然可能飞线绕满板、模块被拆散、通道全堵死——这时布线只能靠绕，DRC 也不报错。
本脚本给出 LQI，按独立代价函数搜索候选。中心连线无法体现脚序与过孔空间，另做 PL-63/64。

用法
----
    # 只评分
    python scripts/place_opt.py score assets/placement-example.json

    # 评分 + 优化，输出新坐标
    python scripts/place_opt.py optimize assets/placement-example.json \\
        --out tmp/placement-optimized.json --iters 40000 --seed 7

    # 只看某一项指标
    python scripts/place_opt.py score placement.json --json

输入格式
--------
与 `place_check.py` 完全兼容（board / parts / keepouts / groups / rules），
额外识别三个可选字段：

- `nets`：`[{"name":"VCC","pins":["U1","C1"],"weight":1.0}]`，用于计算飞线长度。
  没有 nets 时只能评几何分（几何项占满分，飞线项标"未评估"）。
- `parts[].fixed`：`true` 表示优化时不许动。**`at_edge: true` 的连接器默认视为 fixed**
  （连接器位置由结构决定，让求解器挪它等于让板子装不进外壳）。
- `parts[].class`：器件类别，用于方向一致性与密度统计，不参与几何计算。

退出码：0 = 评分成功；1 = 质量指数低于 `--min-score`；2 = 输入错误。

指标定义（全部是估算值，不是实测）
----------------------------------
- **HPWL**：每根网络的半周长线长，`(max_x-min_x)+(max_y-min_y)`，用器件外框中心。
  这是学术界与 EDA 业界通用的飞线长度估计，**不等于**布线长度，但两者高度正相关。
- **交叉数**：对每根网络取曼哈顿最小生成树（MST），统计不同网络边之间的交点。
  只计异网边严格内部相交的线对。实际换层、绕行与回流须按真实焊盘试走。
- **占板率**：器件外框面积之和 / 板面积。超过 60% 时布线通道开始紧张。
- **密度离散度**：把板分成 8×8 网格，统计各格占板率的变异系数。太不均衡说明
  一头挤死、一头空着，回流与散热都不均匀。
"""

import argparse
import json
import math
import random
import sys
from placement_side import side_of, shared
from place_rats import crossing

EPS = 1e-9
GRID_CELLS = 8          # 密度均衡统计的网格划分数
EDGE_CAP = 1200         # 交叉统计的边数上限，超过则跳过并提示
HARD = 1e6              # 硬约束罚分基数

# 质量指数权重。调权重前先想清楚"这块板最怕什么"。
WEIGHTS = {
    "wire": 0.35,       # 飞线总长
    "cross": 0.15,      # 飞线交叉
    "geom": 0.20,       # 重叠/板边/禁布区（硬约束）
    "rules": 0.15,      # near/apart 规则
    "dfm": 0.15,        # 网格对齐/方向/密度均衡
}

GRADES = [(85, "优秀"), (70, "良好"), (55, "及格"), (0, "需重摆")]


# ---------------------------------------------------------------- 输入

def number(value, label, minimum=None, *, exclusive=False):
    if isinstance(value, bool):
        raise ValueError("%s 必须是有限数字" % label)
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError("%s 必须是有限数字" % label) from None
    if not math.isfinite(result):
        raise ValueError("%s 必须是有限数字" % label)
    if minimum is not None and (result < minimum or (exclusive and result == minimum)):
        raise ValueError("%s 必须%s %s" % (
            label, "大于" if exclusive else "不小于", minimum))
    return result


def text(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("%s 必须是非空字符串" % label)
    return value


class Part:
    __slots__ = ("ref", "x", "y", "w", "h", "rot", "cls", "fixed", "at_edge", "side", "_cache")

    def __init__(self, ref, x, y, w, h, rot=0.0, cls="", fixed=False, at_edge=False, side="top"):
        self.side = side
        self.ref, self.x, self.y = ref, x, y
        self.w, self.h, self.rot = w, h, rot
        self.cls, self.fixed, self.at_edge = cls, fixed, at_edge
        self._cache = (None, None)

    def rect(self):
        # 矩形构造要算 4 个角点与三角函数；退火里同一个器件会被反复查询，缓存住
        key = (self.x, self.y)
        if self._cache[0] == key:
            return self._cache[1]
        built = Rectangle(self.x, self.y, self.w, self.h, self.rot, self.side)
        self._cache = (key, built)
        return built

    def copy(self):
        return Part(self.ref, self.x, self.y, self.w, self.h,
                    self.rot, self.cls, self.fixed, self.at_edge, self.side)


class Placement:
    def __init__(self, board, band, grid, parts, nets, keepouts, rules):
        self.bw, self.bh = board
        self.band, self.grid = band, grid
        self.parts, self.nets, self.keepouts, self.rules = parts, nets, keepouts, rules
        self.index = {p.ref: i for i, p in enumerate(parts)}

    def clone(self):
        return Placement((self.bw, self.bh), self.band, self.grid,
                         [p.copy() for p in self.parts],
                         self.nets, self.keepouts, self.rules)


def parse(data):
    if not isinstance(data, dict) or not isinstance(data.get("board"), dict):
        raise ValueError("根节点必须是包含 board 对象的 JSON 对象")
    board = data["board"]
    bw = number(board.get("w"), "board.w", 0, exclusive=True)
    bh = number(board.get("h"), "board.h", 0, exclusive=True)
    band = number(board.get("edge_band", 2.5), "board.edge_band", 0)
    grid = number(data["grid_mm"], "grid_mm", 0) if "grid_mm" in data else 0.0

    raw_parts = data.get("parts")
    if not isinstance(raw_parts, list) or not raw_parts:
        raise ValueError("parts 必须是非空数组")
    parts, seen = [], set()
    for i, p in enumerate(raw_parts, 1):
        if not isinstance(p, dict):
            raise ValueError("parts[%d] 必须是对象" % i)
        ref = text(p.get("ref"), "parts[%d].ref" % i)
        if ref in seen:
            raise ValueError("器件位号重复：%s" % ref)
        seen.add(ref)
        at_edge = p.get("at_edge", False)
        if not isinstance(at_edge, bool):
            raise ValueError("%s.at_edge 必须是布尔值" % ref)
        fixed = p.get("fixed", None)
        if fixed is not None and not isinstance(fixed, bool):
            raise ValueError("%s.fixed 必须是布尔值" % ref)
        # 连接器默认不动：位置由结构决定，不是布局算法能决定的
        if fixed is None:
            fixed = at_edge
        cls = p.get("class", "")
        if cls and not isinstance(cls, str):
            raise ValueError("%s.class 必须是字符串" % ref)
        parts.append(Part(
            ref,
            number(p.get("x"), "%s.x" % ref),
            number(p.get("y"), "%s.y" % ref),
            number(p.get("w"), "%s.w" % ref, 0, exclusive=True),
            number(p.get("h"), "%s.h" % ref, 0, exclusive=True),
            number(p.get("rot", 0), "%s.rot" % ref),
            cls, fixed, at_edge, side_of(p)))

    nets = []
    raw_nets = data.get("nets", [])
    if not isinstance(raw_nets, list):
        raise ValueError("nets 必须是数组")
    for i, n in enumerate(raw_nets, 1):
        if not isinstance(n, dict):
            raise ValueError("nets[%d] 必须是对象" % i)
        name = text(n.get("name", "N%d" % i), "nets[%d].name" % i)
        pins = n.get("pins")
        if not isinstance(pins, list) or len(pins) < 2:
            raise ValueError("网络 %s 至少要有 2 个引脚" % name)
        members = []
        for ref in pins:
            text(ref, "网络 %s 的引脚" % name)
            if ref not in seen:
                raise ValueError("网络 %s 引用了不存在的器件 %s" % (name, ref))
            if ref not in members:
                members.append(ref)
        weight = number(n.get("weight", 1.0), "网络 %s.weight" % name, 0)
        if len(members) >= 2:
            nets.append({"name": name, "pins": members, "weight": weight})

    keepouts = []
    raw_ko = data.get("keepouts", [])
    if not isinstance(raw_ko, list):
        raise ValueError("keepouts 必须是数组")
    for i, ko in enumerate(raw_ko, 1):
        if not isinstance(ko, dict):
            raise ValueError("keepouts[%d] 必须是对象" % i)
        label = text(ko.get("name"), "keepouts[%d].name" % i)
        x = number(ko.get("x"), "禁布区 %s.x" % label)
        y = number(ko.get("y"), "禁布区 %s.y" % label)
        w = number(ko.get("w"), "禁布区 %s.w" % label, 0, exclusive=True)
        h = number(ko.get("h"), "禁布区 %s.h" % label, 0, exclusive=True)
        keepouts.append((label, Rectangle(x + w / 2, y + h / 2, w, h, side=side_of(ko, True))))

    groups = {p.ref: [p.ref] for p in parts}
    raw_groups = data.get("groups", {})
    if not isinstance(raw_groups, dict):
        raise ValueError("groups 必须是对象")
    for label, members in raw_groups.items():
        text(label, "组名")
        if label in groups:
            raise ValueError("组名与器件位号冲突：%s" % label)
        if not isinstance(members, list) or not members:
            raise ValueError("组 %s 必须是非空位号数组" % label)
        for ref in members:
            text(ref, "组 %s 的位号" % label)
            if ref not in seen:
                raise ValueError("组 %s 引用了不存在的器件 %s" % (label, ref))
        groups[label] = list(dict.fromkeys(members))

    rules = []
    raw_rules = data.get("rules", [])
    if not isinstance(raw_rules, list):
        raise ValueError("rules 必须是数组")
    for i, r in enumerate(raw_rules, 1):
        if not isinstance(r, dict):
            raise ValueError("rules[%d] 必须是对象" % i)
        label = text(r.get("id", "?"), "rules[%d].id" % i)
        kind = r.get("type")
        if kind not in ("near", "apart"):
            raise ValueError("规则 %s 的 type 必须是 near 或 apart" % label)
        a = text(r.get("a"), "规则 %s.a" % label)
        b = text(r.get("b"), "规则 %s.b" % label)
        if a not in groups or b not in groups:
            raise ValueError("规则 %s 引用了不存在的器件或组：%s → %s" % (label, a, b))
        field = "max" if kind == "near" else "min"
        limit = number(r.get(field), "规则 %s.%s" % (label, field), 0)
        rules.append((label, kind, groups[a], groups[b], limit))

    return Placement((bw, bh), band, grid, parts, nets, keepouts, rules)


# ---------------------------------------------------------------- 几何

class Rectangle:
    """旋转矩形。用分离轴（SAT）判重叠，与 place_check.py 保持同一套几何。"""

    __slots__ = ("x", "y", "w", "h", "rot", "axes", "corners", "bounds", "side")

    def __init__(self, x, y, w, h, rot=0.0, side="top"):
        self.side = side
        self.x, self.y, self.w, self.h, self.rot = x, y, w, h, rot
        angle = math.radians(rot % 360)
        cos, sin = math.cos(angle), math.sin(angle)
        self.axes = ((cos, sin), (-sin, cos))
        self.corners = [
            (x + dx * cos - dy * sin, y + dx * sin + dy * cos)
            for dx, dy in ((-w / 2, -h / 2), (w / 2, -h / 2),
                           (w / 2, h / 2), (-w / 2, h / 2))
        ]
        xs, ys = zip(*self.corners)
        self.bounds = (min(xs), min(ys), max(xs), max(ys))

    def overlap_depth(self, other):
        ax1, ay1, ax2, ay2 = self.bounds
        bx1, by1, bx2, by2 = other.bounds
        if min(ax2, bx2) - max(ax1, bx1) < -EPS or min(ay2, by2) - max(ay1, by1) < -EPS:
            return -1.0
        depth = min(min(ax2, bx2) - max(ax1, bx1), min(ay2, by2) - max(ay1, by1))
        for ux, uy in (*self.axes, *other.axes):
            a = [x * ux + y * uy for x, y in self.corners]
            b = [x * ux + y * uy for x, y in other.corners]
            depth = min(depth, min(max(a), max(b)) - max(min(a), min(b)))
            if depth < -EPS:
                break
        return depth

    def distance(self, other):
        if self.overlap_depth(other) >= -EPS:
            return 0.0
        return min(
            point_to_edge(point, start, end)
            for a, b in ((self, other), (other, self))
            for point in a.corners
            for start, end in zip(b.corners, b.corners[1:] + b.corners[:1])
        )


def point_to_edge(point, start, end):
    px, py = point[0] - start[0], point[1] - start[1]
    ex, ey = end[0] - start[0], end[1] - start[1]
    length = math.hypot(ex, ey)
    if length == 0:
        return math.hypot(px, py)
    ux, uy = ex / length, ey / length
    along = min(length, max(0, px * ux + py * uy))
    return math.hypot(px - along * ux, py - along * uy)


# ---------------------------------------------------------------- 全局网

GLOBAL_NET_PAD_LIMIT = 8
GLOBAL_NET_NAMES = frozenset((
    "GND", "AGND", "DGND", "PGND", "GNDA", "GNDD", "GNDP", "SGND", "VSS", "VSSA", "0V",
))
GLOBAL_NET_PREFIXES = ("VCC", "VDD", "VBUS", "VIN", "VOUT", "VSS", "VSYS", "VBAT", "PWR")


def is_global_net(name, pins):
    """全局网判定：GND 族 ∪ 电源族 ∪ pad 数 > 8。

    为什么必须剔除：全局网几乎连到每个器件，把它算进连线长度目标，等于给整板
    加了一个"向板中心收缩"的力，任何基于连线长度的优化都会把器件吸成一团，
    反而毁掉局部模块结构。这是 Konnect 废弃力导向布局的直接原因，也是
    easyeda-agent 聚类时排除全局网的原因（见 references/sources.md）。
    """
    if len(pins) > GLOBAL_NET_PAD_LIMIT:
        return True
    upper = name.strip().upper()
    if upper in GLOBAL_NET_NAMES:
        return True
    if upper.startswith(GLOBAL_NET_PREFIXES):
        return True
    # 3V3 / 5V / 1V8 / 12V / 3V3_A 这类电源轨命名
    head = upper.replace("-", "").replace("_", "")
    digits = ""
    for ch in head:
        if ch.isdigit() or ch == ".":
            digits += ch
        elif ch in "VP" and digits:
            return True
        else:
            break
    return False


def split_nets(placement):
    """返回 (局部网, 全局网)。局部网用于评分与优化。"""
    local, global_ = [], []
    for net in placement.nets:
        (global_ if is_global_net(net["name"], net["pins"]) else local).append(net)
    return local, global_


def local_nets(placement):
    return split_nets(placement)[0]


# ---------------------------------------------------------------- 指标

def hpwl(placement):
    """局部网的半周长线长之和（按 weight 加权）。全局网不计入，见 is_global_net。"""
    pos = {p.ref: (p.x, p.y) for p in placement.parts}
    total = 0.0
    for net in local_nets(placement):
        xs = [pos[r][0] for r in net["pins"]]
        ys = [pos[r][1] for r in net["pins"]]
        total += net["weight"] * ((max(xs) - min(xs)) + (max(ys) - min(ys)))
    return total


def hpwl_worst(placement):
    """最坏情况：每根局部网都横跨整块板。用于归一化。"""
    return sum(n["weight"] * (placement.bw + placement.bh)
               for n in local_nets(placement)) or 1.0


def net_edges(placement):
    """每根局部网用曼哈顿 MST 连起来，返回 [(x1,y1,x2,y2,net)]。"""
    pos = {p.ref: (p.x, p.y) for p in placement.parts}
    edges = []
    for net in local_nets(placement):
        pins = net["pins"]
        if len(pins) < 2:
            continue
        pts = [pos[r] for r in pins]
        inside = {0}
        outside = set(range(1, len(pts)))
        while outside:
            best = None
            for i in inside:
                for j in outside:
                    d = abs(pts[i][0] - pts[j][0]) + abs(pts[i][1] - pts[j][1])
                    if best is None or d < best[0]:
                        best = (d, i, j)
            _, i, j = best
            edges.append((pts[i][0], pts[i][1], pts[j][0], pts[j][1], net["name"]))
            inside.add(j)
            outside.discard(j)
    return edges


def _segment_hits(a, b):
    """MST 边可为斜线。仅统计严格内部相交，排除共用器件中心。"""
    return crossing(a[:2], a[2:4], b[:2], b[2:4]) is not None


def crossings(placement):
    """不同网络之间飞线交叉数。返回 (数量, 边数, 是否被截断)。

    先用外框做扫描线剪枝，只对可能相交的边做精确判定——否则 N 稍大就是 O(E²)。
    同时把边数带回去，省得调用方再算一遍 MST（那是 O(pins²) 的）。
    """
    edges = net_edges(placement)
    total = len(edges)
    truncated = total > EDGE_CAP
    if truncated:
        edges = edges[:EDGE_CAP]
    boxes = []
    for x1, y1, x2, y2, _ in edges:
        boxes.append((min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)))
    order = sorted(range(len(edges)), key=lambda i: boxes[i][0])
    count = 0
    for pos, i in enumerate(order):
        ax1, ay1, ax2, ay2 = boxes[i]
        for j in order[pos + 1:]:
            bx1, by1, bx2, by2 = boxes[j]
            if bx1 > ax2:
                break
            if edges[i][4] == edges[j][4]:
                continue
            if min(ay2, by2) < max(ay1, by1) - EPS:
                continue
            if _segment_hits(edges[i][:4], edges[j][:4]):
                count += 1
    return count, total, truncated


def _cell_map(placement, cell):
    """把器件按外框覆盖的网格单元建索引，用于 O(1) 邻居查询。"""
    cells = {}
    for i, p in enumerate(placement.parts):
        xmin, ymin, xmax, ymax = p.rect().bounds
        for cx in range(int(math.floor(xmin / cell)), int(math.floor(xmax / cell)) + 1):
            for cy in range(int(math.floor(ymin / cell)), int(math.floor(ymax / cell)) + 1):
                cells.setdefault((cx, cy), []).append(i)
    return cells


def _overlap_pairs(placement):
    """返回所有外框重叠的 (i, j, 深度)。用网格索引避免 O(N²)。"""
    parts = placement.parts
    if not parts:
        return []
    cell = max(max(p.w, p.h) for p in parts)
    if cell <= 0:
        cell = 1.0
    cells = _cell_map(placement, cell)
    seen = set()
    out = []
    for i, p in enumerate(parts):
        rect = p.rect()
        xmin, ymin, xmax, ymax = rect.bounds
        for cx in range(int(math.floor(xmin / cell)), int(math.floor(xmax / cell)) + 1):
            for cy in range(int(math.floor(ymin / cell)), int(math.floor(ymax / cell)) + 1):
                for j in cells.get((cx, cy), ()):
                    if j <= i or not shared(p.side, parts[j].side):
                        continue
                    key = (i, j)
                    if key in seen:
                        continue
                    seen.add(key)
                    depth = rect.overlap_depth(parts[j].rect())
                    if depth > EPS:
                        out.append((i, j, depth))
    return out


def geometry_violations(placement):
    """重叠、越界、板边、禁布区。返回 [(级别, 代码, 说明, 严重度)]。"""
    out = []
    parts = placement.parts
    for i, j, depth in _overlap_pairs(placement):
        out.append(("ERROR", "OVERLAP",
                    "%s-%s 外框重叠 %.2f mm" % (parts[i].ref, parts[j].ref, depth), depth))
    for p in parts:
        rect = p.rect()
        xmin, ymin, xmax, ymax = rect.bounds
        clearance = min(xmin, ymin, placement.bw - xmax, placement.bh - ymax)
        if p.at_edge:
            if rect.overlap_depth(Rectangle(placement.bw / 2, placement.bh / 2,
                                            placement.bw, placement.bh)) <= EPS:
                out.append(("ERROR", "OUTSIDE",
                            "%s 完全在板外或仅与板边相切" % p.ref, 1.0))
        elif clearance < -EPS:
            out.append(("ERROR", "OUTSIDE", "%s 超出板框 %.2f mm" % (p.ref, -clearance),
                        -clearance))
        elif clearance < placement.band - EPS:
            out.append(("ERROR", "EDGE", "%s 距板边 %.2f < %.2f mm" % (
                p.ref, clearance, placement.band), placement.band - clearance))
    for label, region in placement.keepouts:
        for p in parts:
            if not shared(p.side, region.side):
                continue
            depth = p.rect().overlap_depth(region)
            if depth > EPS:
                out.append(("ERROR", "KEEPOUT",
                            "%s 侵入禁布区 '%s' %.2f mm" % (p.ref, label, depth), depth))
    return out


def aabb_distance(a_bounds, b_bounds):
    """两个外框的轴对齐间隙。恒 ≤ 真实最小距离，可作快速判据。"""
    ax1, ay1, ax2, ay2 = a_bounds
    bx1, by1, bx2, by2 = b_bounds
    dx = max(0.0, max(ax1, bx1) - min(ax2, bx2))
    dy = max(0.0, max(ay1, by1) - min(ay2, by2))
    return math.hypot(dx, dy)


def rule_violations(placement):
    """near / apart 规则。语义与 place_check.py 一致：near 对每个 a 取最近的 b。

    先用外框间隙做快速判据，只有落在阈值附近才做精确的多边形距离计算。
    因为外框间隙恒不大于真实距离，两种判据都不会误判：
    - near：间隙 > 上限 ⇒ 真实距离必然 > 上限，直接判违规
    - apart：间隙 ≥ 下限 ⇒ 真实距离必然 ≥ 下限，直接判通过
    """
    out = []
    lookup = {p.ref: p for p in placement.parts}
    for label, kind, left, right, limit in placement.rules:
        pairs = []
        for a in left:
            best = None
            for b in right:
                if a == b:
                    continue
                ra, rb = lookup[a].rect(), lookup[b].rect()
                gap = aabb_distance(ra.bounds, rb.bounds)
                if kind == "near":
                    if gap > limit + EPS:
                        candidate = gap          # 已确定违规，不需要精确值
                    else:
                        candidate = ra.distance(rb)
                else:
                    if gap >= limit - EPS:
                        continue                 # 已确定通过
                    candidate = ra.distance(rb)
                if best is None or candidate < best[0]:
                    best = (candidate, a, b)
            if best is not None:
                pairs.append(best)
        if not pairs:
            continue
        if kind == "near":
            for distance, a, b in pairs:
                if distance > limit + EPS:
                    out.append(("ERROR", "FAR",
                                "[%s] %s->%s %.2f > %.2f mm（应靠近）" % (
                                    label, a, b, distance, limit),
                                distance - limit))
        else:
            distance, a, b = min(pairs)
            if distance < limit - EPS:
                out.append(("ERROR", "CLOSE",
                            "[%s] %s->%s %.2f < %.2f mm（应远离）" % (
                                label, a, b, distance, limit),
                            limit - distance))
    return out


def face_density(placement, face):
    """8×8 网格的占板率变异系数。0 表示完全均匀。"""
    cells = [[0.0] * GRID_CELLS for _ in range(GRID_CELLS)]
    area = placement.bw * placement.bh
    for p in placement.parts:
        if not shared(p.side, face):
            continue
        rect = p.rect()
        xmin, ymin, xmax, ymax = rect.bounds
        cx = min(GRID_CELLS - 1, max(0, int((xmin + xmax) / 2 / placement.bw * GRID_CELLS)))
        cy = min(GRID_CELLS - 1, max(0, int((ymin + ymax) / 2 / placement.bh * GRID_CELLS)))
        cells[cy][cx] += p.w * p.h
    per_cell = area / (GRID_CELLS * GRID_CELLS)
    ratios = [v / per_cell for row in cells for v in row]
    mean = sum(ratios) / len(ratios)
    if mean <= EPS:
        return 0.0
    var = sum((r - mean) ** 2 for r in ratios) / len(ratios)
    return math.sqrt(var) / mean


def density_balance(placement):
    return max(face_density(placement, face) for face in ("top", "bottom"))


def face_occupancy(placement, face):
    area = placement.bw * placement.bh
    return sum(p.w * p.h for p in placement.parts if shared(p.side, face)) / area if area > 0 else 0.0


def occupancy(placement):
    return max(face_occupancy(placement, face) for face in ("top", "bottom"))


def metrics(placement, with_crossings=True):
    geom = geometry_violations(placement)
    rules = rule_violations(placement)
    off_grid = 0
    off_step = 0
    for p in placement.parts:
        if placement.grid and any(abs(math.remainder(v, placement.grid)) > 0.02
                                  for v in (p.x, p.y)):
            off_grid += 1
        if abs(math.remainder(p.rot, 90)) > EPS:
            off_step += 1

    total_wire = hpwl(placement)
    local, global_ = split_nets(placement)
    worst = hpwl_worst(placement) if local else 0.0
    result = {
        "parts": len(placement.parts),
        "nets": len(placement.nets),
        "local_nets": len(local),
        "global_nets": [n["name"] for n in global_],
        "hpwl_mm": round(total_wire, 3),
        "hpwl_worst_mm": round(worst, 3),
        "hpwl_ratio": round(total_wire / worst, 4) if worst else None,
        "geometry_errors": len(geom),
        "rule_errors": len(rules),
        "off_grid": off_grid,
        "off_rotation_step": off_step,
        "occupancy": round(occupancy(placement), 4),
        "side_occupancy": {s: round(face_occupancy(placement, s), 4) for s in ("top", "bottom")},
        "xy_only": True,
        "density_cv": round(density_balance(placement), 4),
        "findings": [{"level": l, "code": c, "message": m}
                     for l, c, m, _ in sorted(geom + rules, key=lambda x: -x[3])],
    }
    if with_crossings and local:
        count, edges, truncated = crossings(placement)
        result["crossings"] = count
        result["crossings_edges"] = edges
        result["crossings_truncated"] = truncated
    else:
        result["crossings"] = None
        result["crossings_edges"] = None
        result["crossings_truncated"] = False
    return result


def score_of(m, rule_count=0):
    """把指标折成 0~100。每项先归一到 0~1，再按权重加权。

    违规类指标用指数衰减而不是线性扣分：线性扣分会在两三条违规时就归零，
    之后"3 条"和"30 条"看起来一样差，失去区分度，也没法指导优化方向。

    **硬失败优先于分数**：重叠、出板框、侵入禁布区是不可协商的，一旦出现，
    verdict 直接 FAIL，分数只用于同档内排序，绝不代表"可以收工"。
    这是为了防止"85 分"掩盖一颗器件压在另一颗身上的事实。
    """
    if m["nets"]:
        wire = 1.0 - min(1.0, m["hpwl_ratio"]) if m["hpwl_ratio"] is not None else None
    else:
        wire = None
    if m["crossings"] is None:
        cross = None
    else:
        pairs = max(1, m["crossings_edges"] * (m["crossings_edges"] - 1) / 2)
        ratio = m["crossings"] / pairs
        cross = math.exp(-ratio / 0.05)
    total_items = max(1, m["parts"])
    geom = math.exp(-m["geometry_errors"] / max(1.0, 0.05 * total_items))
    rules = math.exp(-m["rule_errors"] / max(1.0, rule_count))
    align = 1.0 - m["off_grid"] / total_items
    step = 1.0 - m["off_rotation_step"] / total_items
    balance = 1.0 - min(1.0, m["density_cv"] / 1.2)
    dfm = 0.4 * align + 0.2 * step + 0.4 * balance

    parts = [(wire, WEIGHTS["wire"]), (cross, WEIGHTS["cross"]),
             (geom, WEIGHTS["geom"]), (rules, WEIGHTS["rules"]),
             (dfm, WEIGHTS["dfm"])]
    used = [(v, w) for v, w in parts if v is not None]
    weight_sum = sum(w for _, w in used)
    lqi = sum(v * w for v, w in used) / weight_sum * 100 if weight_sum else 0.0

    hard_fail = m["geometry_errors"] > 0
    # 没有局部网时只评了几何，不能给"优秀"这种暗示布线也行的评级
    geometry_only = wire is None and cross is None
    grade = next(name for limit, name in GRADES if lqi >= limit)
    if geometry_only:
        grade = "仅几何（未评估飞线，不可跨板比较）"
    return {
        "lqi": round(lqi, 1),
        "g2": "TRIAL_REQUIRED",
        "crossing_model": "component_center_mst",
        "grade": grade,
        "scope": "geometry-only" if geometry_only else "full",
        "verdict": "FAIL" if hard_fail else "PASS",
        "hard_fail": hard_fail,
        "hard_fail_reason": (
            "%d 处硬约束违规（重叠/出板框/板边/禁布区），分数不构成通过理由"
            % m["geometry_errors"]) if hard_fail else None,
        "subscores": {
            "wire": None if wire is None else round(wire, 3),
            "cross": None if cross is None else round(cross, 3),
            "geom": round(geom, 3),
            "rules": round(rules, 3),
            "dfm": round(dfm, 3),
        },
        "weights_used": {k: w for k, (v, w) in zip(
            ("wire", "cross", "geom", "rules", "dfm"), parts) if v is not None},
    }


# ---------------------------------------------------------------- 优化

class Cost:
    """优化目标：飞线 + 交叉 + 硬约束罚分 + 模块内聚。数值越小越好。

    交叉项必须进代价函数。只优化 HPWL 会让求解器把器件拉成"长蛇"：
    总飞线确实短了一点，但网络之间的交叉翻倍，实际布线更难。
    """

    def __init__(self, placement, cross_weight=25.0):
        self.base = placement
        self.cross_weight = cross_weight
        self.groups = {}

    def attach(self, groups):
        self.groups = groups
        return self

    def __call__(self, placement):
        geom = geometry_violations(placement)
        penalty = sum(sev for _, _, _, sev in geom) * HARD
        penalty += sum(sev for _, _, _, sev in rule_violations(placement)) * 200.0
        wire = hpwl(placement) / hpwl_worst(placement) * 100.0 if placement.nets else 0.0
        cross = 0.0
        if placement.nets:
            count, edges, _ = crossings(placement)
            cross = count / max(1, edges) * self.cross_weight
        # 模块内聚：同组器件的外框中心平均距离，鼓励同模块聚拢
        cohesion = 0.0
        lookup = {p.ref: p for p in placement.parts}
        for label, members in self.groups.items():
            if len(members) < 2:
                continue
            pts = [(lookup[r].x, lookup[r].y) for r in members]
            cx = sum(p[0] for p in pts) / len(pts)
            cy = sum(p[1] for p in pts) / len(pts)
            cohesion += sum(math.hypot(x - cx, y - cy) for x, y in pts) / len(pts)
        return wire + cross + penalty + cohesion * 0.5


def snap(value, grid):
    return round(value / grid) * grid if grid else value


def auto_iters(placement, requested):
    """按器件数定迭代次数。单次代价与器件数近似线性，所以迭代数按 1/N 缩。

    160 个器件约 2500 次（7 秒），20 个器件约 20000 次（5 秒）。
    要更彻底可以显式传 --iters，但超过约 10 万次基本只是烧 CPU。
    """
    if requested > 0:
        return requested
    return max(2000, min(20000, 400000 // max(1, len(placement.parts))))


def optimize(placement, iterations, seed, groups, verbose=False):
    """模拟退火。硬约束（重叠/越界/板边/禁布区）用大罚分逼开，不做硬拒绝——
    硬拒绝会让求解器在拥挤区域卡死，罚分能靠逐步挪动走出来。"""
    rng = random.Random(seed)
    current = placement.clone()
    cost_fn = Cost(placement).attach(groups)
    current_cost = cost_fn(current)
    best, best_cost = current.clone(), current_cost

    movable = [i for i, p in enumerate(current.parts) if not p.fixed]
    if not movable:
        return best, best_cost, current_cost, 0

    grid = current.grid or 0.5
    t0 = max(1.0, current_cost * 0.05) if current_cost > 0 else 5.0
    t_end = 0.01
    history = 0

    for step in range(iterations):
        temp = t0 * (t_end / t0) ** (step / max(1, iterations - 1))
        trial = current.clone()
        op = rng.random()
        if op < 0.45:
            # 平移：多数是小步微调，少数是跳位
            i = rng.choice(movable)
            p = trial.parts[i]
            if rng.random() < 0.75:
                p.x = snap(p.x + rng.choice((-2, -1, 1, 2)) * grid, grid)
                p.y = snap(p.y + rng.choice((-2, -1, 1, 2)) * grid, grid)
            else:
                p.x = snap(rng.uniform(current.band, current.bw - current.band), grid)
                p.y = snap(rng.uniform(current.band, current.bh - current.band), grid)
        elif op < 0.80:
            # 交换两个同类器件的落点：保持模块内部排布不乱
            i, j = rng.choice(movable), rng.choice(movable)
            if i == j:
                continue
            a, b = trial.parts[i], trial.parts[j]
            if a.cls != b.cls or a.side != b.side:
                continue
            a.x, b.x = b.x, a.x
            a.y, b.y = b.y, a.y
        else:
            # 朝同模块质心靠拢：直接减少内聚距离
            i = rng.choice(movable)
            p = trial.parts[i]
            mate = None
            for label, members in groups.items():
                if p.ref in members and len(members) > 1:
                    others = [trial.parts[trial.index[r]] for r in members if r != p.ref]
                    if others:
                        mate = rng.choice(others)
                    break
            if mate is None:
                continue
            p.x = snap(p.x + (mate.x - p.x) * rng.uniform(0.2, 0.6), grid)
            p.y = snap(p.y + (mate.y - p.y) * rng.uniform(0.2, 0.6), grid)

        trial_cost = cost_fn(trial)
        delta = trial_cost - current_cost
        if delta <= 0 or rng.random() < math.exp(-delta / max(temp, 1e-9)):
            current, current_cost = trial, trial_cost
            history += 1
            if current_cost < best_cost - EPS:
                best, best_cost = current.clone(), current_cost

    return best, best_cost, cost_fn(placement), history


# ---------------------------------------------------------------- 输出

def render(m, s, title):
    lines = ["== %s ==" % title]
    if m["nets"]:
        if m["hpwl_ratio"] is None:
            lines.append("飞线 HPWL      : 未评估（全部网络都被判为全局网）")
        else:
            lines.append("飞线 HPWL      : %.2f mm（最坏 %.1f mm，占 %.1f%%）" % (
                m["hpwl_mm"], m["hpwl_worst_mm"], 100 * m["hpwl_ratio"]))
    else:
        lines.append("飞线 HPWL      : 未评估（输入没有 nets，布局质量只能评几何）")
    if m["global_nets"]:
        shown = ", ".join(m["global_nets"][:8])
        more = " 等 %d 根" % len(m["global_nets"]) if len(m["global_nets"]) > 8 else ""
        lines.append("已剔除全局网   : %s%s（全局网几乎连到每个器件，计入会把器件吸向板中心）"
                     % (shown, more))
    if m["crossings"] is None:
        lines.append("中心连线交叉   : 未评估")
    else:
        note = "（边数超过 %d，已截断）" % EDGE_CAP if m["crossings_truncated"] else ""
        lines.append("中心连线交叉   : %d 对 / %d 条边%s" % (
            m["crossings"], m["crossings_edges"], note))
    lines.append("几何违规       : %d（重叠/越界/板边/禁布区）" % m["geometry_errors"])
    lines.append("规则违规       : %d（near/apart）" % m["rule_errors"])
    lines.append("顶 / 底外框占比  %.1f%% / %.1f%%" % tuple(100 * m["side_occupancy"][s] for s in ("top", "bottom")))
    lines.append("交叉为器件中心 MST 的 XY 投影估计。另查跨层路径、回流、贯穿件和高度。")
    lines.append("密度离散度     : %.2f（0 最均匀）" % m["density_cv"])
    lines.append("未对齐网格     : %d / %d" % (m["off_grid"], m["parts"]))
    lines.append("非 90° 步进    : %d / %d" % (m["off_rotation_step"], m["parts"]))
    lines.append("布局质量指数   : %.1f / 100（%s）" % (s["lqi"], s["grade"]))
    sub = "  ".join("%s %s" % (k, "-" if v is None else "%.2f" % v)
                    for k, v in s["subscores"].items())
    lines.append("分项           : " + sub)
    lines.append("判定           : %s%s" % (
        s["verdict"],
        "（" + s["hard_fail_reason"] + "）" if s["hard_fail"] else "（输入范围内无几何违规）"))
    lines.append("G2 待验证      : 先核原生飞线与过孔共同扇出，再用 pcb_style.py 复核板框、线形与外观")
    if m["findings"]:
        lines.append("")
        for item in m["findings"][:12]:
            lines.append("%-5s %-9s %s" % (item["level"], item["code"], item["message"]))
        if len(m["findings"]) > 12:
            lines.append("… 另有 %d 条" % (len(m["findings"]) - 12))
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="布局质量评分与坐标优化（纯标准库）")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sc = sub.add_parser("score", help="只评分，不改坐标")
    sc.add_argument("placement", help="布局 JSON 文件")
    sc.add_argument("--json", action="store_true", help="以 JSON 输出")
    sc.add_argument("--min-score", type=float, default=None,
                    help="质量指数低于该值时返回退出码 1")

    op = sub.add_parser("optimize", help="搜索更优坐标")
    op.add_argument("placement", help="布局 JSON 文件")
    op.add_argument("--out", required=True, help="输出优化后的布局 JSON")
    op.add_argument("--iters", type=int, default=0,
                    help="退火迭代次数；0（默认）= 按器件数自动定，约 5~10 秒")
    op.add_argument("--seed", type=int, default=7, help="随机种子，默认 7（可复现）")
    op.add_argument("--json", action="store_true", help="以 JSON 输出对比结果")

    args = ap.parse_args(argv)

    try:
        with open(args.placement, encoding="utf-8-sig") as fh:
            raw = json.load(fh)
        placement = parse(raw)
    except json.JSONDecodeError as e:
        print("文件错误：第 %d 行第 %d 列：%s" % (e.lineno, e.colno, e.msg), file=sys.stderr)
        return 2
    except (OSError, ValueError) as e:
        print("输入错误：%s" % e, file=sys.stderr)
        return 2

    before = metrics(placement)
    before_score = score_of(before, len(placement.rules))

    if args.cmd == "score":
        if args.json:
            print(json.dumps({"metrics": before, "score": before_score},
                             ensure_ascii=False, indent=2))
        else:
            print(render(before, before_score, args.placement))
        if before_score["hard_fail"]:
            return 1
        if args.min_score is not None and before_score["lqi"] < args.min_score:
            if not args.json:
                print("\n质量指数 %.1f < %.1f：未达门槛" % (
                    before_score["lqi"], args.min_score))
            return 1
        return 0

    groups = {}
    for key, value in raw.get("groups", {}).items():
        groups[key] = list(value)
    for p in placement.parts:
        groups.setdefault(p.ref, [p.ref])

    best, best_cost, before_cost, accepted = optimize(
        placement, auto_iters(placement, args.iters), args.seed, groups)

    after = metrics(best)
    after_score = score_of(after, len(placement.rules))

    review = ("UNAVAILABLE" if any(m["crossings"] is None or m["crossings_truncated"]
                                    for m in (before, after))
              else "REVIEW" if after["crossings"] > before["crossings"] else "TRIAL_REQUIRED")
    out = json.loads(json.dumps(raw))
    for part, optimized in zip(out["parts"], best.parts):
        part["x"] = round(optimized.x, 4)
        part["y"] = round(optimized.y, 4)
    out.setdefault("_opt", {}).update({
        "tool": "place_opt.py",
        "center_crossing_review": review,
        "iters": args.iters,
        "seed": args.seed,
        "accepted": accepted,
        "lqi_before": before_score["lqi"],
        "lqi_after": after_score["lqi"],
        "note": "仅生成候选。先查几何、原生飞线交叉及回头线，再同时试走关键通道和回流孔。",
    })

    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    if args.json:
        print(json.dumps({"before": before, "after": after,
                          "score_before": before_score, "score_after": after_score,
                          "center_crossing_review": review,
                          "accepted_moves": accepted, "out": args.out},
                         ensure_ascii=False, indent=2))
    else:
        print(render(before, before_score, "优化前"))
        print()
        print(render(after, after_score, "优化后"))
        print()
        print("接受移动 %d 次；代价 %.1f → %.1f" % (accepted, before_cost, best_cost))
        if review == "REVIEW":
            print("中心连线交叉增加。先回查实际脚序、局部通道和可替代摆位，禁止按评分直接取用。")
        print("已写出候选 %s" % args.out)
        print("下一步：python scripts/place_check.py %s" % args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
