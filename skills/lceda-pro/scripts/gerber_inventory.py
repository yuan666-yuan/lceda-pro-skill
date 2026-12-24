"""Cross-check a saved PCB inventory against an EasyEDA Pro Gerber ZIP."""

import argparse
from collections import Counter
import json
import math
from pathlib import Path, PurePosixPath
import re
import zipfile


TOOL_DEF = re.compile(r"^(T\d+)C(\d+(?:\.\d+)?)(?:[FS].*)?$")
HIT = re.compile(r"^(?:X[+-]?\d+(?:\.\d+)?(?:Y[+-]?\d+(?:\.\d+)?)?|Y[+-]?\d+(?:\.\d+)?)$")


def read_via_drills(text):
    tools, hits = {}, Counter()
    unit, selected = None, None
    for source in text.splitlines():
        row = source.strip().upper()
        if not row or row.startswith(";") or row in {"M48", "M95", "%", "M30", "G90", "G05"}:
            continue
        if row.split(",")[0] in {"METRIC", "INCH"} or row in {"M71", "M72"}:
            next_unit = 25.4 if row.startswith("INCH") or row == "M72" else 1.0
            if unit is not None and unit != next_unit:
                raise ValueError("Mixed drill units")
            unit = next_unit
            continue
        match = TOOL_DEF.fullmatch(row)
        if match:
            name, diameter = match.groups()
            if name in tools or float(diameter) <= 0:
                raise ValueError("Invalid or duplicate drill tool " + name)
            tools[name] = float(diameter)
        elif re.fullmatch(r"T\d+", row):
            selected = row
        elif HIT.fullmatch(row) and selected in tools:
            hits[selected] += 1
        else:
            raise ValueError("Unsupported via drill record: " + row)
    if unit is None or not tools or not hits:
        raise ValueError("No measurable via hits or drill units")
    counts = Counter()
    for tool, count in hits.items():
        counts[round(tools[tool] * unit, 4)] += count
    return counts


def outline_dimensions(text):
    fmt = re.search(r"%FSLAX([0-9])([0-9])Y([0-9])([0-9])\*%", text)
    unit = re.search(r"%MO(MM|IN)\*%", text)
    if not fmt or not unit or re.search(r"G0?[23](?!\d)", text):
        raise ValueError("Outline dimensions require absolute linear Gerber coordinates in supported units")
    inches = 25.4 if unit[1] == "IN" else 1
    x_scale, y_scale = inches * 10 ** -int(fmt[2]), inches * 10 ** -int(fmt[4])
    xs, ys = [], []
    x, y = None, None
    for command in text.replace("\r", "").replace("\n", "").split("*"):
        command = command.lstrip("%")
        match = re.fullmatch(r"(?:G0?1)?(?:X(-?\d+))?(?:Y(-?\d+))?(?:D0?[12])?", command)
        if not match or not (match[1] or match[2]):
            continue
        x = int(match[1]) * x_scale if match[1] else x
        y = int(match[2]) * y_scale if match[2] else y
        if x is not None and y is not None:
            xs.append(x)
            ys.append(y)
    if not xs or max(xs) == min(xs) or max(ys) == min(ys):
        raise ValueError("No measurable two-dimensional outline")
    return [round(max(xs) - min(xs), 4), round(max(ys) - min(ys), 4)]


def checks(board, gerber_path, drill_names, required, outline_mm, tolerance):
    inventory = board["manufacturing_inventory"]
    layer_roles = Counter(layer["role"] for layer in board["layers"])
    if layer_roles["TOP"] != 1 or layer_roles["BOTTOM"] != 1:
        raise ValueError("Expected one enabled top and bottom copper layer")
    inner_count = layer_roles["SIGNAL"] + layer_roles["PLANE"]
    layer_extensions = [".gtl", ".gbl", ".gko", *(".g{}".format(n) for n in range(1, inner_count + 1))]
    result = []
    with zipfile.ZipFile(gerber_path) as archive:
        files = {}
        for item in archive.infolist():
            if not item.is_dir():
                name = PurePosixPath(item.filename).name.lower()
                if name in files:
                    raise ValueError("Ambiguous duplicate Gerber ZIP member " + name)
                files[name] = item
        by_ext = {}
        for extension in layer_extensions:
            matches = [item for name, item in files.items() if name.endswith(extension) and item.file_size]
            result.append({"check": "nonempty_" + extension[1:], "status": "match" if len(matches) == 1 else "mismatch"})
            if len(matches) == 1:
                by_ext[extension] = matches[0]
        for filename in required:
            item = files.get(filename.lower())
            result.append({"check": filename, "status": "match" if item and item.file_size else "mismatch"})
        if outline_mm and ".gko" in by_ext:
            try:
                actual = outline_dimensions(archive.read(by_ext[".gko"]).decode("ascii"))
                same = all(abs(a - b) <= 0.1 for a, b in zip(actual, outline_mm))
                result.append({"check": "outline_dimensions", "status": "match" if same else "mismatch",
                               "expected_mm": outline_mm, "actual_mm": actual})
            except ValueError as error:
                result.append({"check": "outline_dimensions", "status": "needs_review", "reason": str(error)})
        else:
            result.append({"check": "outline_dimensions", "status": "not_checked"})

        expected = sorted(float(size) for size, count in inventory["via_drills_mm"].items() for _ in range(count))
        via_counts = Counter()
        if inventory["vias_without_diameter"]:
            result.append({"check": "via_drill_sizes_and_counts", "status": "needs_review",
                           "reason": "Board inventory has vias without a verified hole diameter"})
        elif expected:
            names = [name.lower() for name in drill_names] or [name for name in files if name.endswith("via.drl")]
            try:
                if not names or len(set(names)) != len(names):
                    raise ValueError("Supply the unambiguous via-only drill filename(s)")
                for name in names:
                    if name not in files:
                        raise ValueError("Missing specified drill file " + name)
                    via_counts.update(read_via_drills(archive.read(files[name]).decode("ascii")))
                actual = sorted(size for size, count in via_counts.items() for _ in range(count))
                same = len(actual) == len(expected) and all(abs(a - b) <= tolerance for a, b in zip(actual, expected))
                result.append({"check": "via_drill_sizes_and_counts", "status": "match" if same else "mismatch",
                               "files": names, "expected_mm": inventory["via_drills_mm"], "actual_mm": dict(via_counts)})
            except ValueError as error:
                result.append({"check": "via_drill_sizes_and_counts", "status": "needs_review", "reason": str(error)})
        else:
            has_drills = bool(drill_names or any(name.endswith("via.drl") for name in files))
            result.append({"check": "via_drill_sizes_and_counts", "status": "needs_review" if has_drills else "not_applicable"})

        probe = files.get("flyingprobetesting.json")
        if probe:
            rows = json.loads(archive.read(probe)).get("components", {}).get("rows")
            if not isinstance(rows, list):
                raise ValueError("Unexpected flying probe component listing")
            expected_count = inventory["component_record_count"]
            result.append({"check": "flying_probe_component_count",
                           "status": "match" if len(rows) == expected_count else "needs_review",
                           "expected": expected_count, "actual": len(rows)})
        else:
            result.append({"check": "flying_probe_component_count", "status": "not_checked"})
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board_report", type=Path)
    parser.add_argument("gerber_zip", type=Path)
    parser.add_argument("--via-drill", action="append", default=[], help="Basename of each via-only drill file")
    parser.add_argument("--require", action="append", default=[], help="Require a specific nonempty archive member basename")
    parser.add_argument("--outline-mm", nargs=2, type=float, metavar=("WIDTH", "HEIGHT"))
    parser.add_argument("--drill-tolerance-mm", type=float, default=0.001)
    args = parser.parse_args()
    try:
        if any(not math.isfinite(value) or value <= 0
               for value in [args.drill_tolerance_mm, *(args.outline_mm or [])]):
            raise ValueError("Tolerance and outline dimensions must be finite and positive")
        board = json.loads(args.board_report.read_text(encoding="utf-8-sig"))
        result = checks(board, args.gerber_zip, args.via_drill, args.require, args.outline_mm, args.drill_tolerance_mm)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, zipfile.BadZipFile) as error:
        parser.exit(2, "{}\n".format(error))
    review_needed = any(item["status"] in {"mismatch", "needs_review"} for item in result)
    print(json.dumps({
        "pcb_id": board["pcb_id"], "archive": args.gerber_zip.name, "checks": result,
        "status": "review_needed" if review_needed else "checked_fields_match",
        "scope": "Inventory sampling only. Visual fabrication and electrical checks are separate.",
    }, ensure_ascii=True, indent=2))
    return int(review_needed)


if __name__ == "__main__":
    raise SystemExit(main())
