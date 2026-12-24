"""Diagnostics for named copper LINE runs assembled by pcb_geometry.py."""

from collections import Counter, defaultdict
import json
import math
import re


DEFAULTS = {
    "angle_tolerance_deg": 2.0,
    "long_45_mm": 3.0,
    "short_run_mm": 0.5,
    "nearby_bends_mm": 2.0,
    "max_path_bends": 4,
    "passive_origin_mm": 0.35,
    "return_via_mm": 1.0,
    "ground_nets": ["GND", "AGND", "PGND", "DGND"],
    "return_signal_nets": [],
}

WEIGHTS = {
    "nonstandard_heading": 500,
    "right_angle_turn": 500,
    "acute_foldback": 500,
    "bend": 50,
    "short_run": 200,
    "adjacent_bends": 300,
    "long_45": 0,  # Retain the count, avoid length-only penalties.
}
FEATURES = (
    *WEIGHTS, "many_bends", "branch_node", "passive_origin_crossing",
    "return_via_far", "return_via_missing",
)
MIL_TO_MM = 0.0254


def read_settings(path):
    overrides = json.loads(path.read_text(encoding="utf-8-sig")) if path else {}
    if not isinstance(overrides, dict) or overrides.keys() - DEFAULTS.keys():
        raise ValueError("Route profile contains unknown fields or is not an object")
    settings = {**DEFAULTS, **overrides}
    for name, default in DEFAULTS.items():
        value = settings[name]
        if isinstance(default, list):
            if not isinstance(value, list) or any(not isinstance(net, str) or not net for net in value):
                raise ValueError("{} must be a list of nonempty net names".format(name))
            settings[name] = sorted(set(value))
        elif (isinstance(value, bool) or not isinstance(value, (int, float))
              or not math.isfinite(value) or value <= 0):
            raise ValueError("{} must be finite and positive".format(name))
    if type(settings["max_path_bends"]) is not int or settings["angle_tolerance_deg"] >= 22.5:
        raise ValueError("Use an integer bend limit and an angle tolerance below 22.5 degrees")
    if set(settings["ground_nets"]) & set(settings["return_signal_nets"]):
        raise ValueError("Ground and return-signal nets must be disjoint")
    return settings


def turn_angle(point, side_a, side_b):
    ax, ay = point[0] - side_a[0], point[1] - side_a[1]
    bx, by = side_b[0] - point[0], side_b[1] - point[1]
    return math.degrees(math.atan2(abs(ax * by - ay * bx), ax * bx + ay * by))


def paths_from_graph(graph, edges):
    """Yield maximal chains, including closed cycles of degree-two vertices."""
    visited = set()
    start_order = sorted(graph, key=lambda vertex: len(graph[vertex]) == 2)
    for vertex in start_order:
        for edge in graph[vertex]:
            path = []
            current = vertex
            while edge not in visited:
                visited.add(edge)
                path.append(edge)
                a, b = edges[edge]
                current = b if a == current else a
                adjacent = graph[current]
                if len(adjacent) != 2:
                    break
                edge = adjacent[1] if adjacent[0] == edge else adjacent[0]
            if path:
                yield vertex, current, path


def projected_distance(point, start, end):
    dx, dy = end[0] - start[0], end[1] - start[1]
    squared = dx * dx + dy * dy
    if not squared:
        return math.inf, 0
    fraction = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / squared
    distance = math.hypot(point[0] - start[0] - fraction * dx, point[1] - start[1] - fraction * dy)
    return distance, fraction


def passive_origins(records, layer):
    designs = {}
    for attr in records["ATTR"].values():
        if str(attr.get("key")).casefold() == "designator" and attr.get("parentId"):
            designs[attr["parentId"]] = attr.get("value")
    for primitive, part in records["COMPONENT"].items():
        if part.get("layerId") != layer:
            continue
        attrs = part.get("attrs") or {}
        ref = designs.get(primitive) or attrs.get("Designator") or attrs.get("DESIGNATOR") or ""
        if not re.fullmatch(r"[RCL][0-9]+[A-Za-z]?", str(ref), re.IGNORECASE):
            continue
        x = part.get("positionX", part.get("x"))
        y = part.get("positionY", part.get("y"))
        if x is not None and y is not None:
            yield (primitive, ref, (x * MIL_TO_MM, y * MIL_TO_MM))


def audit_vias(records, settings, findings):
    measured, unknown = [], []
    for primitive, via in records["VIA"].items():
        x, y = via.get("centerX"), via.get("centerY")
        if x is None or y is None:
            unknown.append(primitive)
            continue
        measured.append((primitive, via.get("netName"), (x * MIL_TO_MM, y * MIL_TO_MM)))
    grounds = [(primitive, point) for primitive, net, point in measured if net in settings["ground_nets"]]
    signals = set(settings["return_signal_nets"])
    checked = 0
    for primitive, net, point in measured:
        if net not in signals:
            continue
        checked += 1
        evidence = {"via_id": primitive, "net": net, "xy_mm": [round(v, 4) for v in point]}
        nearest = min(((math.hypot(point[0] - ground[0], point[1] - ground[1]), identifier)
                       for identifier, ground in grounds), default=None)
        if nearest is None:
            findings["return_via_missing"].append(evidence)
        elif nearest[0] > settings["return_via_mm"]:
            findings["return_via_far"].append({
                **evidence, "distance_mm": round(nearest[0], 4), "candidate_via_id": nearest[1],
            })
    return {
        "status": "screened" if checked else "not_evaluated",
        "signal_vias_screened": checked,
        "ground_vias_available": len(grounds),
        "via_ids_without_coordinates": unknown,
    }


def audit_routes(routes, named, records, layers, settings):
    findings = {feature: [] for feature in FEATURES}
    tolerance = settings["angle_tolerance_deg"]
    screened_origins = 0
    raw_short = Counter()
    for line in named.values():
        length = math.hypot(line["endX"] - line["startX"], line["endY"] - line["startY"]) * MIL_TO_MM
        if length < settings["short_run_mm"]:
            raw_short[line["layerId"]] += 1

    for layer, info in layers.items():
        runs = routes[layer]
        name = info["layerName"]
        origins = list(passive_origins(records, layer))
        screened_origins += len(origins)
        graph = defaultdict(list)
        edges = []
        for index, run in enumerate(runs):
            net, angle, length = run["net"], run["angle_from_axis_deg"], run["length_mm"]
            start, end = tuple(run["start_mm"]), tuple(run["end_mm"])
            edge = ((net, *start), (net, *end))
            edges.append(edge)
            if start != end:
                for vertex in edge:
                    graph[vertex].append(index)
            evidence = {"layer": name, "layer_id": layer, **run}
            if length < settings["short_run_mm"]:
                findings["short_run"].append(evidence)
            if tolerance < angle < 45 - tolerance:
                findings["nonstandard_heading"].append(evidence)
            if angle >= 45 - tolerance and length > settings["long_45_mm"]:
                findings["long_45"].append(evidence)
            for comp_id, ref, point in origins:
                distance, fraction = projected_distance(point, start, end)
                if distance <= settings["passive_origin_mm"] and 0.15 < fraction < 0.85:
                    findings["passive_origin_crossing"].append({
                        **evidence, "component_id": comp_id, "ref": ref,
                        "origin_mm": [round(v, 4) for v in point], "distance_mm": round(distance, 4),
                    })

        bends = set()
        for vertex, adjacent in graph.items():
            net, x, y = vertex
            ids = [identifier for edge in adjacent for identifier in runs[edge]["line_ids"]]
            evidence = {
                "net": net, "layer": name, "layer_id": layer, "xy_mm": [x, y], "line_ids": ids,
            }
            if len(adjacent) >= 3:
                findings["branch_node"].append({**evidence, "degree": len(adjacent)})
            if len(adjacent) != 2:
                continue
            neighbors = [b if a == vertex else a for a, b in (edges[edge] for edge in adjacent)]
            angle = turn_angle((x, y), neighbors[0][1:], neighbors[1][1:])
            if angle <= tolerance:
                continue
            bends.add(vertex)
            evidence["turn_deg"] = round(angle, 3)
            findings["bend"].append(evidence)
            if abs(angle - 90) <= tolerance:
                findings["right_angle_turn"].append(evidence)
            elif angle > 90 + tolerance:
                findings["acute_foldback"].append(evidence)
        for index, (start, end) in enumerate(edges):
            run = runs[index]
            if start in bends and end in bends and run["length_mm"] < settings["nearby_bends_mm"]:
                findings["adjacent_bends"].append({"layer": name, "layer_id": layer, **run})
        for start, end, chain in paths_from_graph(graph, edges):
            involved = {vertex for index in chain for vertex in edges[index]}
            if start != end:
                involved -= {start, end}
            count = len(bends & involved)
            if count > settings["max_path_bends"]:
                findings["many_bends"].append({
                    "layer": name, "layer_id": layer, "net": start[0],
                    "start_mm": list(start[1:]), "end_mm": list(end[1:]), "bend_count": count,
                    "line_ids": [identifier for index in chain for identifier in runs[index]["line_ids"]],
                })

    return_vias = audit_vias(records, settings, findings)
    counts = {feature: len(items) for feature, items in findings.items()}
    length = round(sum(run["length_mm"] for runs in routes.values() for run in runs), 2)
    return {
        "schema": "easyeda-route-audit/v1",
        "settings": settings,
        "counts": counts,
        "total_run_length_mm": length,
        "score": round(length + sum(weights * counts[feature] for feature, weights in WEIGHTS.items()), 2),
        "score_weights": WEIGHTS,
        "raw_short_records_by_layer": dict(raw_short),
        "passive_origins_screened": screened_origins,
        "return_vias": return_vias,
        "findings": findings,
        "limitations": [
            "Screening and score cover named straight copper, not copper connectivity or DRC.",
            "Branches use shared endpoints; overlaps, arcs, and pad/via connections are not reconstructed.",
            "Passive proximity uses origins, not footprint body or pad copper. Inspect each hit in EDA.",
            "Return via distance uses project-selected nets and planar distance; reference planes need separate verification.",
        ],
    }


def compare_audits(before_report, after_report):
    before, after = before_report.get("route_audit"), after_report["route_audit"]
    if not before or before_report.get("pcb_id") != after_report["pcb_id"]:
        raise ValueError("Comparison requires a route audit for the same PCB UUID")
    if any(before[key] != after[key] for key in ("schema", "settings", "score_weights")):
        raise ValueError("Comparison requires matching route audit settings and score weights")
    return {
        "counts_delta": {feature: count - before["counts"][feature] for feature, count in after["counts"].items()},
        "score_delta": round(after["score"] - before["score"], 2),
        "total_run_length_delta_mm": round(after["total_run_length_mm"] - before["total_run_length_mm"], 2),
        "lower_score": after["score"] < before["score"],
    }
