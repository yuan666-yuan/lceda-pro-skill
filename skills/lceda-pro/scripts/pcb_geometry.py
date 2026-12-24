"""Read-only PCB geometry screening for EasyEDA Pro .epro2 and PCB record streams."""

import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import zipfile


MM_PER_MIL = 0.0254
COPPER_TYPES = {"TOP", "BOTTOM", "SIGNAL", "PLANE"}


def stream_boards(stream, source, standalone):
    board = ({"uuid": Path(source).stem}, defaultdict(dict)) if standalone else None
    for number, raw in enumerate(stream, 1):
        row = raw.decode("utf-8-sig").strip()
        if not row:
            continue
        header, separator, body = row.partition("||")
        if not separator:
            raise ValueError("{}:{}: unexpected record framing".format(source, number))
        header = json.loads(header)
        payload = (body[:-1] if body.endswith("|") else body).strip()
        kind = header["type"]
        if kind == "DOCHEAD":
            if board is not None and (not standalone or "docType" in board[0] or board[1]):
                yield board
            document = json.loads(payload)
            board = (document, defaultdict(dict)) if document.get("docType") == "PCB" else None
        elif board is not None:
            records = board[1][kind]
            if payload:
                records[header["id"]] = json.loads(payload)
            else:
                records.pop(header["id"], None)
    if board is not None and (board[1] or not standalone):
        yield board


def documents(project):
    if project.suffix.lower() in {".epru", ".epcb2"}:
        with project.open("rb") as stream:
            yield from stream_boards(stream, project.name, project.suffix.lower() == ".epcb2")
        return
    if project.suffix.lower() == ".eprj3":
        raise ValueError("Use the target .epcb2 stream, an exported .epro2, or .epru; .eprj3 is a project entry")
    with zipfile.ZipFile(project) as archive:
        sources = [name for name in archive.namelist() if name.lower().endswith(".epru")]
        if not sources:
            raise ValueError("No .epru record stream in archive")
        for source in sources:
            with archive.open(source) as stream:
                yield from stream_boards(stream, source, False)


def layer_map(records):
    # Some exports store the layer number only in the structured key ["LAYER", id].
    layers = {}
    for key, item in records["LAYER"].items():
        if item["layerType"] not in COPPER_TYPES or not item.get("use", True):
            continue
        layer = item.get("layerId")
        if layer is None:
            parts = json.loads(key)
            if not isinstance(parts, list) or len(parts) != 2 or parts[0] != "LAYER" or type(parts[1]) is not int:
                raise ValueError("Cannot determine copper layer ID from {}".format(key))
            layer = parts[1]
            item = dict(item, layerId=layer)
        layers[layer] = item
    return layers


def line_runs(lines):
    """Join collinear, equal-width lines at degree-two endpoints on the same net/layer."""
    endpoints = defaultdict(list)
    edges = {}
    for key, line in lines.items():
        points = [
            (round(line[p + "X"], 3), round(line[p + "Y"], 3))
            for p in ("start", "end")
        ]
        if points[0] == points[1]:
            continue
        vertices = [(line["layerId"], line["netName"], *point) for point in points]
        edges[key] = vertices
        for vertex in vertices:
            endpoints[vertex].append(key)
    remaining = set(edges)
    for key, (start, end) in edges.items():
        if key not in remaining:
            continue
        remaining.remove(key)
        tips = [start, end]
        dx, dy = end[2] - start[2], end[3] - start[3]
        base = math.hypot(dx, dy)
        members = [key]
        for side, current in enumerate(tips):
            previous = key
            while len(endpoints[current]) == 2:
                candidate = next(edge for edge in endpoints[current] if edge != previous)
                if candidate not in remaining or lines[candidate]["width"] != lines[key]["width"]:
                    break
                a, b = edges[candidate]
                target = b if a == current else a
                cx, cy = target[2] - current[2], target[3] - current[3]
                away_x, away_y = current[2] - tips[1 - side][2], current[3] - tips[1 - side][3]
                if abs(dx * cy - dy * cx) > 0.002 * base or cx * away_x + cy * away_y <= 0:
                    break
                remaining.remove(candidate)
                members.append(candidate)
                previous, current = candidate, target
            tips[side] = current
        yield tips, members


def pour_parent(key, item):
    if item.get("targetId"):
        return item["targetId"]
    if isinstance(key, str) and key.startswith("["):
        parts = json.loads(key)
        if len(parts) == 2 and parts[0] == "POURED":
            return parts[1]
    return None


def has_result_geometry(item):
    if "pourFill" in item:
        return any(shape.get("path") for shape in item["pourFill"])
    return bool(item.get("path"))


def round_mm(value):
    return round(value * MM_PER_MIL, 4)


def inspect_board(document, records, diagonal_mm, route_settings=None):
    layers = layer_map(records)
    copper = {
        key: line for key, line in records["LINE"].items() if line["layerId"] in layers
    }
    named = {key: line for key, line in copper.items() if line.get("netName")}
    routes = defaultdict(list)
    for (start, end), members in line_runs(named):
        dx, dy = abs(end[2] - start[2]), abs(end[3] - start[3])
        angle = math.degrees(math.atan2(min(dx, dy), max(dx, dy)))
        length = math.hypot(dx, dy) * MM_PER_MIL
        routes[start[0]].append({
            "net": start[1], "length_mm": round(length, 4),
            "angle_from_axis_deg": round(angle, 4),
            "long_oblique": angle >= 5 and length >= diagonal_mm,
            "start_mm": [round_mm(value) for value in start[2:]],
            "end_mm": [round_mm(value) for value in end[2:]],
            "line_ids": members,
        })

    results_by_parent = Counter()
    unmatched = []
    for key, item in records["POURED"].items():
        parent = pour_parent(key, item)
        if parent not in records["POUR"]:
            unmatched.append(key)
        elif has_result_geometry(item):
            results_by_parent[parent] += 1

    plane_results = defaultdict(Counter)
    for record in records["LAYER_FILL"].values():
        for shape in record.get("fill", []):
            if shape.get("path"):
                plane_results[shape["layerId"]][shape.get("netName") or ""] += 1

    line_counts = Counter(line["layerId"] for line in named.values())
    copper_counts = Counter(line["layerId"] for line in copper.values())
    layer_reports = []
    for layer, info in layers.items():
        runs = routes[layer]
        oblique = sorted((run for run in runs if run["long_oblique"]),
                         key=lambda run: -run["length_mm"])
        layer_reports.append({
            "layer_id": layer, "layer": info["layerName"], "role": info["layerType"],
            "named_line_count": line_counts[layer],
            "unnamed_line_count": copper_counts[layer] - line_counts[layer],
            "centerline_mm": round(sum(run["length_mm"] for run in runs), 2),
            "long_oblique_mm": round(sum(run["length_mm"] for run in oblique), 2),
            "long_oblique_runs": oblique,
            "other_copper_paths_to_review": {
                kind: sum(item["layerId"] == layer for item in records[kind].values())
                for kind in ("ARC", "CARC", "POLY")
            },
            "pours": [
                {"id": key, "net": item.get("netName"), "order": item.get("order"),
                 "nonempty_saved_result_records": results_by_parent[key]}
                for key, item in records["POUR"].items() if item["layerId"] == layer
            ],
            "fixed_fills_by_net": dict(Counter(
                item.get("netName") or "" for item in records["FILL"].values()
                if item["layerId"] == layer
            )),
            "saved_plane_fill_shapes_by_net": dict(plane_results[layer]),
        })
    report = {
        "pcb_id": document["uuid"],
        "eda_edit_version": document.get("editVersion"),
        "diagonal_screen": {"min_length_mm": diagonal_mm, "min_angle_from_axis_deg": 5},
        "layers": layer_reports,
        "via_count_by_net": dict(Counter(item.get("netName") or "" for item in records["VIA"].values())),
        "board_plated_through_pads_by_net": dict(Counter(
            item.get("netName") or "" for item in records["PAD"].values()
            if item.get("hole") and item.get("plated")
        )),
        "unmatched_saved_pour_records": unmatched,
        "limitations": [
            "Length covers named copper LINE centerlines and counts branches and overlaps as drawn.",
            "Only equal-width collinear LINE endpoints are joined. Inspect actual turns, arcs, polylines, pads and vias in EDA.",
            "Matched nonempty saved results do not establish rebuild freshness, exported copper, area or connectivity.",
        ],
    }
    if route_settings is not None:
        from pcb_route_audit import audit_routes

        report["route_audit"] = audit_routes(routes, named, records, layers, route_settings)
        drills = Counter()
        missing = []
        for identifier, via in records["VIA"].items():
            diameter = via.get("holeDiameter")
            if type(diameter) in (int, float) and math.isfinite(diameter) and diameter > 0:
                drills[str(round_mm(diameter))] += 1
            else:
                missing.append(identifier)
        report["manufacturing_inventory"] = {
            "via_drills_mm": dict(drills),
            "vias_without_diameter": missing,
            "component_record_count": len(records["COMPONENT"]),
        }
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--pcb-id", help="Select one PCB by its DOCHEAD UUID")
    parser.add_argument("--diagonal-mm", type=float, default=2.0,
                        help="Review threshold for merged oblique runs, in mm (default: 2)")
    parser.add_argument("--route-audit", action="store_true", help="Include detailed route diagnostics")
    parser.add_argument("--route-profile", type=Path, help="JSON overrides for route audit thresholds")
    parser.add_argument("--compare", type=Path, help="Compare to a previous JSON report for the same PCB and profile")
    args = parser.parse_args()
    if not math.isfinite(args.diagonal_mm) or args.diagonal_mm <= 0:
        parser.error("--diagonal-mm must be finite and positive")
    try:
        boards = [(document, records) for document, records in documents(args.project)
                  if args.pcb_id is None or document["uuid"] == args.pcb_id]
        if len(boards) != 1:
            parser.error("Expected one PCB. Available PCB UUIDs: " +
                         ", ".join(document["uuid"] for document, _ in documents(args.project)))
        settings = None
        if args.route_audit or args.route_profile or args.compare:
            from pcb_route_audit import compare_audits, read_settings

            settings = read_settings(args.route_profile)
        report = inspect_board(*boards[0], args.diagonal_mm, settings)
        if args.compare:
            before = json.loads(args.compare.read_text(encoding="utf-8-sig"))
            report["route_comparison"] = compare_audits(before, report)
        print(json.dumps(report, ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as error:
        parser.exit(2, "Unable to parse PCB: {}\n".format(error))


if __name__ == "__main__":
    main()
