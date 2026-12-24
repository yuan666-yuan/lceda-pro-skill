"""Read named copper LINE, via, pin, rule and equal-length metadata from EasyEDA Pro.
Reports planar geometry only. Never assumes pin-to-pin delay or impedance.
"""
import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import re
import zipfile
from pcb_finish import finish_report, arc_geometry

from pcb_geometry import documents, layer_map, round_mm as mm


def fields(key):
    if isinstance(key, str) and key.startswith("["):
        return json.loads(key)
    return []


def profile(document, r, pattern=None):
    layers = layer_map(r)
    if not layers:
        raise ValueError("No enabled copper layers")
    attrs = defaultdict(dict)
    for item in r["ATTR"].values():
        attrs[item.get("parentId")][item.get("key")] = item.get("value")
    pins = defaultdict(list)
    for key, item in r["PAD_NET"].items():
        f = fields(key)
        if len(f) >= 3 and item.get("padNet") and f[2] != "":
            ref = attrs[f[1]].get("Designator") or f[1]
            pins[item["padNet"]].append("{}.{}".format(ref, f[2]))
    for key, item in r["PAD"].items():
        if item.get("netName") and item.get("layerId") in set(layers) | {12}:
            pins[item["netName"]].append("PAD@" + key)
    selectors = {}
    for key, item in r["RULE_SELECTOR"].items():
        f = fields(key)
        if len(f) == 2 and isinstance(f[1], list) and len(f[1]) == 2 and item.get("ruleKeyValue"):
            selectors[tuple(f[1])] = item["ruleKeyValue"]
    metadata = {}
    for key, item in r["NET"].items():
        f = fields(key)
        if len(f) == 2:
            metadata[f[1]] = item
    lines, vias, others = defaultdict(list), defaultdict(list), defaultdict(Counter)
    for item in r["LINE"].values():
        if item["layerId"] in layers:
            lines[item.get("netName")].append(item)
    for item in r["VIA"].values():
        vias[item.get("netName")].append(item)
    for kind in ("ARC", "CARC", "POLY", "FILL", "POUR"):
        for item in r[kind].values():
            if item.get("layerId") in layers:
                others[item.get("netName")][kind] += 1
    arc_lengths = Counter()
    incomplete = Counter()
    td = Counter(a.get("netName") for a in r["TEARDROP"].values())
    for item in r["ARC"].values():
        if item.get("layerId") in layers:
            shape = arc_geometry(item)
            if shape is None:
                incomplete[item.get("netName")] += 1
            else:
                arc_lengths[item.get("netName")] += shape[1]
    nets = {}
    names = set(lines) | set(vias) | set(pins) | set(metadata) | set(others)
    for name in sorted(n for n in names if n and (not pattern or pattern.search(n))):
        meta = metadata.get(name, {})
        pair = meta.get("differentialName")
        lengths = Counter()
        for line in lines[name]:
            length = math.hypot(line["endX"] - line["startX"], line["endY"] - line["startY"])
            lengths[line["layerId"], line["width"]] += length
        sizes = Counter((v.get("holeDiameter"), v.get("viaDiameter")) for v in vias[name])
        nets[name] = {
            "special_color": meta.get("specialColor"), "teardrops": td[name],
            "arc_mm": round(arc_lengths[name], 6), "unmeasured_arcs": incomplete[name],
            "line_plus_arc_mm": round(sum(lengths.values())*.0254 + arc_lengths[name], 6),
            "pins": sorted(pins[name]), "net_class": meta.get("netType"),
            "class_selector": selectors.get(("NET_CLASS", meta.get("netType")), {}), "group": meta.get("equalLengthGroupName"), "pair": pair,
            "net_selector": selectors.get(("NET", name), {}),
            "pair_selector": selectors.get(("DIFF_PAIR", pair), {}) if pair else {},
            "line_count": len(lines[name]), "line_mm": mm(sum(lengths.values())),
            "by_layer_width": [{"layer": k, "width_mil": w, "line_mm": mm(total)}
                               for (k, w), total in sorted(lengths.items())],
            "via_count": len(vias[name]),
            "via_sizes": [{"hole_mm": mm(h) if h else None, "pad_mm": mm(p) if p else None, "count": n}
                          for (h, p), n in sizes.items()],
            "other_copper_objects": dict(others[name])
        }
    return {
        "pcb_id": document["uuid"], "title": r["META"].get("META", {}).get("title"),
        "layers": {k: v.get("layerName") for k, v in layers.items()},
        "stack_preference": next(iter(r["PREFERENCE"].values()), {}).get("preferenceConfig"),
        "components": len(r["COMPONENT"]), "all_vias": len(r["VIA"]),
        "named_line_count": sum(len(v) for n, v in lines.items() if n),
        "notes": ["Board totals are unfiltered. line_mm uses named copper LINE, line_plus_arc_mm also counts measurable copper ARC, including branches and overlaps.",
                  "No connectivity, plane, pin, via barrel, component or package delay is inferred. Pins are PAD_NET records, not validated endpoints.",
                  "Groups and direct selectors are stored metadata. No default resolution, rule priority, impedance or timing sign-off."],
        "nets": nets
    }


def compare_pair(report, positive, negative):
    """Sum explicitly selected net sections, preserving polarity and signed skew."""
    legs = [s.split(",") for s in (positive, negative)]
    all_names = legs[0] + legs[1]
    if len(set(all_names)) != len(all_names):
        raise ValueError("Repeated net in pair")
    for name in all_names:
        if name not in report["nets"] or not (report["nets"][name]["line_count"] or report["nets"][name]["arc_mm"]):
            raise ValueError("Missing or filtered net, or no measured LINE/ARC: " + name)
    totals = [round(sum(report["nets"][n]["line_mm"] for n in leg), 4) for leg in legs]
    planar = [round(sum(report["nets"][n]["line_plus_arc_mm"] for n in leg), 6) for leg in legs]
    return {"p_line_plus_arc_mm": planar[0], "n_line_plus_arc_mm": planar[1],
            "p_minus_n_with_arc_mm": round(planar[0]-planar[1],6),
            "unmeasured_arcs": sum(report["nets"][n]["unmeasured_arcs"] for n in all_names),
            "p": legs[0], "n": legs[1], "p_line_mm": totals[0], "n_line_mm": totals[1],
            "p_minus_n_mm": round(totals[0] - totals[1], 4),
            "via_counts": [sum(report["nets"][n]["via_count"] for n in leg) for leg in legs],
            "multiple_pin_nets": [n for n in all_names if len(report["nets"][n]["pins"]) > 2],
            "scope": "Legacy totals use LINE. Additional totals include valid ARC. Check branches, connectivity, pin order, local skew and missing lengths manually."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("--pcb-id")
    parser.add_argument("--net", help="Case insensitive regular expression")
    parser.add_argument("--pair", nargs=2, metavar=("P1,P2", "N1,N2"), action="append",
                        help="Compare two manually verified lists of net sections. Repeat for more pairs.")
    parser.add_argument("--finish", action="store_true", help="Add unfiltered board teardrop, arc, style, net color and zone data")
    args = parser.parse_args()
    try:
        pattern = re.compile(args.net, re.I) if args.net else None
        boards = list(documents(args.project))
        selected = [(d, r) for d, r in boards if not args.pcb_id or args.pcb_id == d["uuid"]]
        if len(selected) != 1:
            parser.error("Select one PCB with --pcb-id. Available: " + ", ".join(d["uuid"] for d, r in boards))
        report = profile(*selected[0], pattern=pattern)
        if pattern and not report["nets"]:
            parser.error("No matching net")
        if args.finish:
            report["finish"] = finish_report(selected[0][1])
        if args.pair:
            report["comparisons"] = [compare_pair(report, *pair) for pair in args.pair]
        print(json.dumps(report, indent=2, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile, re.error) as exc:
        parser.exit(2, "Unable to profile PCB: {}\n".format(exc))


if __name__ == "__main__":
    main()
