#!/usr/bin/env python3
"""检查矩形板框上的器件布局。输入格式与距离定义见 references/block-rules.md 第十四节。"""

import argparse
import json
import math
import sys
from placement_side import side_of, shared

EPS = 1e-9


def number(value, label, minimum=None, *, exclusive=False):
    if isinstance(value, bool):
        raise ValueError(f"{label} 必须是有限数字")
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{label} 必须是有限数字") from None
    if not math.isfinite(result):
        raise ValueError(f"{label} 必须是有限数字")
    if minimum is not None and (result < minimum or (exclusive and result == minimum)):
        comparison = "大于" if exclusive else "不小于"
        raise ValueError(f"{label} 必须{comparison} {minimum}")
    return result


def name(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{label} 必须是非空字符串")
    return value


def parse_input(data):
    if not isinstance(data, dict) or not isinstance(data.get("board"), dict):
        raise ValueError("根节点必须是包含 board 对象的 JSON 对象")
    board = data["board"]
    bw = number(board.get("w"), "board.w", 0, exclusive=True)
    bh = number(board.get("h"), "board.h", 0, exclusive=True)
    band = number(board.get("edge_band", 2.5), "board.edge_band", 0)
    grid = number(data["grid_mm"], "grid_mm", 0) if "grid_mm" in data else 0

    if not isinstance(data.get("parts"), list) or not data["parts"]:
        raise ValueError("parts 必须是非空数组")
    parts = {}
    for index, part in enumerate(data["parts"], 1):
        if not isinstance(part, dict):
            raise ValueError(f"parts[{index}] 必须是对象")
        ref = name(part.get("ref"), f"parts[{index}].ref")
        if ref in parts:
            raise ValueError(f"器件位号重复：{ref}")
        at_edge = part.get("at_edge", False)
        if not isinstance(at_edge, bool):
            raise ValueError(f"{ref}.at_edge 必须是布尔值")
        x = number(part.get("x"), f"{ref}.x")
        y = number(part.get("y"), f"{ref}.y")
        w = number(part.get("w"), f"{ref}.w", 0, exclusive=True)
        h = number(part.get("h"), f"{ref}.h", 0, exclusive=True)
        rot = number(part.get("rot", 0), f"{ref}.rot")
        parts[ref] = (Rectangle(x, y, w, h, rot, side_of(part)), at_edge)

    keepouts = []
    if not isinstance(data.get("keepouts", []), list):
        raise ValueError("keepouts 必须是数组")
    for index, ko in enumerate(data.get("keepouts", []), 1):
        if not isinstance(ko, dict):
            raise ValueError(f"keepouts[{index}] 必须是对象")
        label = name(ko.get("name"), f"keepouts[{index}].name")
        x = number(ko.get("x"), f"禁布区 {label}.x")
        y = number(ko.get("y"), f"禁布区 {label}.y")
        w = number(ko.get("w"), f"禁布区 {label}.w", 0, exclusive=True)
        h = number(ko.get("h"), f"禁布区 {label}.h", 0, exclusive=True)
        keepouts.append((label, Rectangle(x + w / 2, y + h / 2, w, h, side=side_of(ko, True))))

    groups = {ref: [ref] for ref in parts}
    if not isinstance(data.get("groups", {}), dict):
        raise ValueError("groups 必须是对象")
    for label, members in data.get("groups", {}).items():
        name(label, "组名")
        if label in groups:
            raise ValueError(f"组名与器件位号冲突：{label}")
        if not isinstance(members, list) or not members:
            raise ValueError(f"组 {label} 必须是非空位号数组")
        for ref in members:
            if name(ref, f"组 {label} 的位号") not in parts:
                raise ValueError(f"组 {label} 引用了不存在的器件 {ref}")
        groups[label] = list(dict.fromkeys(members))

    rules = []
    if not isinstance(data.get("rules", []), list):
        raise ValueError("rules 必须是数组")
    for index, rule in enumerate(data.get("rules", []), 1):
        if not isinstance(rule, dict):
            raise ValueError(f"rules[{index}] 必须是对象")
        label = name(rule.get("id", "?"), f"rules[{index}].id")
        kind = rule.get("type")
        if kind not in ("near", "apart"):
            raise ValueError(f"规则 {label} 的 type 必须是 near 或 apart")
        a, b = (name(rule.get(field), f"规则 {label}.{field}") for field in ("a", "b"))
        if a not in groups or b not in groups:
            raise ValueError(f"规则 {label} 引用了不存在的器件或组：{a} → {b}")
        left, right = groups[a], groups[b]
        if len(right) == 1 and (left == right or (kind == "near" and right[0] in left)):
            raise ValueError(f"规则 {label} 含有无法找到不同器件的检查项")
        field = "max" if kind == "near" else "min"
        limit = number(rule.get(field), f"规则 {label}.{field}", 0)
        rules.append((label, kind, left, right, limit))

    return Rectangle(bw / 2, bh / 2, bw, bh), band, grid, parts, keepouts, rules


class Rectangle:
    def __init__(self, x, y, w, h, rot=0, side="top"):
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
        depth = min(min(ax2, bx2) - max(ax1, bx1), min(ay2, by2) - max(ay1, by1))
        if depth < -EPS:
            return depth
        for ux, uy in (*self.axes, *other.axes):
            a = [x * ux + y * uy for x, y in self.corners]
            b = [x * ux + y * uy for x, y in other.corners]
            depth = min(depth, min(max(a), max(b)) - max(min(a), min(b)))
            if depth < -EPS:
                break
        return depth

    def distance(self, other):
        if self.overlap_depth(other) >= -EPS:
            return 0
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


def check(board, band, grid, parts, keepouts, rules):
    items = []

    def add(level, code, message):
        items.append({"level": level, "code": code, "message": message})

    refs = list(parts)
    for index, ref in enumerate(refs):
        rect, at_edge = parts[ref]
        for other in refs[index + 1:]:
            if not shared(rect.side, parts[other][0].side):
                continue
            depth = rect.overlap_depth(parts[other][0])
            if depth > EPS:
                add("ERROR", "OVERLAP", f"{ref}-{other} 外框重叠 {depth:.2f} mm")

        xmin, ymin, xmax, ymax = rect.bounds
        clearance = min(xmin, ymin, board.w - xmax, board.h - ymax)
        if at_edge:
            if rect.overlap_depth(board) <= EPS:
                add("ERROR", "OUTSIDE", f"{ref} 外框完全位于板外或仅与板边相切")
        elif clearance < -EPS:
            add("ERROR", "OUTSIDE", f"{ref} 超出板框 {-clearance:.2f} mm")
        elif clearance < band - EPS:
            add("ERROR", "EDGE", f"{ref} 距板边 {clearance:.2f} < {band:.2f} mm")

    for label, region in keepouts:
        for ref, (rect, _) in parts.items():
            if not shared(rect.side, region.side):
                continue
            depth = rect.overlap_depth(region)
            if depth > EPS:
                add("ERROR", "KEEPOUT", f"{ref} 侵入禁布区 '{label}' {depth:.2f} mm")

    for label, kind, left, right, limit in rules:
        nearest = [
            min((parts[a][0].distance(parts[b][0]), a, b) for b in right if a != b)
            for a in left
            if len(right) > 1 or a != right[0]
        ]
        if kind == "near":
            for distance, a, b in nearest:
                if distance > limit + EPS:
                    add("ERROR", "FAR", f"[{label}] {a}->{b} {distance:.2f} > {limit:.2f} mm（应靠近）")
        else:
            distance, a, b = min(nearest)
            if distance < limit - EPS:
                add("ERROR", "CLOSE", f"[{label}] {a}->{b} {distance:.2f} < {limit:.2f} mm（应远离）")

    off_grid = []
    for ref, (rect, _) in parts.items():
        if grid and any(abs(math.remainder(v, grid)) > 0.02 for v in (rect.x, rect.y)):
            off_grid.append(ref)
        if abs(math.remainder(rect.rot, 90)) > EPS:
            add("WARN", "ROT", f"{ref} 旋转 {rect.rot:g}°，建议 90° 步进")
    if off_grid:
        listed = ", ".join(off_grid[:8])
        add("INFO", "GRID", f"{len(off_grid)} 个器件未对齐 {grid:g} mm 网格："
            f"{listed}{' 等' if len(off_grid) > 8 else ''}")

    if any(r.side != "top" for r, _ in parts.values()):
        add("INFO", "SIDES", "仅检查已输入的两面包络。另验贯穿障碍、高度、实焊盘和跨层路径。")
    for face in ("top", "bottom"):
        group = [r for r, _ in parts.values() if shared(face, r.side)]
        if not group:
            continue
        ratio = sum(r.w * r.h for r in group) / (board.w * board.h)
        if ratio < 0.35:
            add("INFO", "COMPACTNESS", f"{face} 留白较多，结合另一面与机械预留复核")
        add("WARN" if ratio > .6 else "INFO", "OCCUPANCY", f"{face} 外框面积占比 {ratio:.0%}")

    order = {"ERROR": 0, "WARN": 1, "INFO": 2}
    return sorted(items, key=lambda item: order[item["level"]])


def main():
    parser = argparse.ArgumentParser(description="矩形板框布局检查器")
    parser.add_argument("placement", help="布局 JSON 文件")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出")
    parser.add_argument("--strict", action="store_true", help="存在 WARN 时判定 FAIL 并返回非零")
    args = parser.parse_args()

    try:
        with open(args.placement, encoding="utf-8-sig") as source:
            items = check(*parse_input(json.load(source)))
    except json.JSONDecodeError as error:
        print(f"文件错误：第 {error.lineno} 行第 {error.colno} 列：{error.msg}", file=sys.stderr)
        return 2
    except (OSError, ValueError) as error:
        print(f"文件错误：{error}", file=sys.stderr)
        return 2

    summary = {level: sum(item["level"] == level for item in items)
               for level in ("ERROR", "WARN", "INFO")}
    failed = bool(summary["ERROR"] or (args.strict and summary["WARN"]))
    if args.json:
        print(json.dumps({"findings": items, "summary": summary,
                          "verdict": "FAIL" if failed else "PASS"}, ensure_ascii=False, indent=2))
    else:
        for item in items:
            print(f"{item['level']:<5} {item['code']:<10} {item['message']}")
        print("SUMMARY " + ", ".join(f"{level} {count}" for level, count in summary.items()))
        if not failed:
            print("布局几何检查：PASS")
        elif args.strict and not summary["ERROR"]:
            print("布局几何检查：FAIL（严格模式下存在警告）")

    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
