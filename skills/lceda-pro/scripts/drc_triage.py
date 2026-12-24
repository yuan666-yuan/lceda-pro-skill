"""Summarize measured DRC reports without modifying the PCB."""

import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path


def triage(report, history, grid_mm):
    entries = report.get("violations")
    groups = report.get("groups")
    zones, categories, seen = defaultdict(list), Counter(), set()
    unlocated = 0
    if entries is not None:
        if not isinstance(entries, list):
            raise ValueError("violations must be an array of objects")
        for item in entries:
            if not isinstance(item, dict):
                raise ValueError("violations must be an array of objects")
            category = str(item.get("category") or item.get("type") or "unknown")
            coordinates = (item.get("x_mm"), item.get("y_mm"))
            located = all(type(value) in (int, float) and math.isfinite(value) for value in coordinates)
            ids = item.get("object_ids") or []
            if not isinstance(ids, list) or any(not isinstance(identifier, str) for identifier in ids):
                raise ValueError("object_ids must be an array of strings")
            stamp = (category, item.get("rule"), item.get("net"), item.get("layer"),
                     tuple(sorted(ids)), tuple(round(value, 3) for value in coordinates) if located else (),
                     item.get("message"))
            if ids and stamp in seen:
                continue
            if ids:
                seen.add(stamp)
            categories[category] += 1
            if located:
                zone = tuple(math.floor(value / grid_mm) for value in coordinates)
                zones[zone].append(item)
            else:
                unlocated += 1
        count = len(entries)
        count_basis = "raw_violations"
    elif isinstance(groups, list) and all(isinstance(group, dict) for group in groups):
        values = [group.get("count") for group in groups]
        if all(type(value) is int and value >= 0 for value in values):
            for group in groups:
                categories[group.get("name") or "unknown"] += group["count"]
            count = sum(values)
        else:
            count = None
        count_basis = "native_group_count_sum"
    else:
        raise ValueError("Expected normalized violations or native groups with explicit counts")
    trend = history + [count] if count is not None else history
    decision = "no_count"
    if count == 0:
        decision = "no_reported_violations"
    elif count is not None:
        decision = "continue"
        if history and count > history[-1]:
            decision = "stop_count_increased"
        elif len(trend) >= 3 and trend[-1] == trend[-2] == trend[-3]:
            decision = "stop_two_batches_without_improvement"
    return {
        "count": count, "count_basis": count_basis, "history": trend, "decision": decision,
        "categorized_counts": dict(categories),
        "unlocated_violations": unlocated if entries is not None else None,
        "grid_mm": grid_mm,
        "congested_zones": [
            {"grid_xy": list(zone), "count": len(items), "violations": items}
            for zone, items in sorted(zones.items()) if len(items) >= 3
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("--history", default="", help="Earlier comparable raw counts in chronological order")
    parser.add_argument("--grid-mm", type=float, default=5.0)
    args = parser.parse_args()
    try:
        history = [int(item) for item in args.history.split(",")] if args.history else []
        if not math.isfinite(args.grid_mm) or args.grid_mm <= 0 or any(value < 0 for value in history):
            raise ValueError("Use a positive grid size and nonnegative counts")
        source = json.loads(args.report.read_text(encoding="utf-8-sig"))
        if not isinstance(source, dict):
            raise ValueError("Expected a JSON object")
        report = triage(source.get("value", source), history, args.grid_mm)
    except (OSError, ValueError, TypeError, AttributeError) as error:
        parser.exit(2, "{}\n".format(error))
    print(json.dumps(report, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
