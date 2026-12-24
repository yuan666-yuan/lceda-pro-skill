"""Read-only shunt sense screening. Pin pairs per net, not a connectivity or current solver."""
import argparse
import json
import zipfile
from pathlib import Path
from collections import defaultdict
from pcb_geometry import documents
from pcb_net_profile import profile


def audit(nets, plus, minus, single_layer=False):
    index = defaultdict(list)
    for name, info in nets.items():
        for pin in info["pins"]:
            index[pin].append(name)

    def leg(spec):
        # A pair describes one electrical net. Adjacent pairs may cross a verified series part.
        seen, result, previous = set(), [], None
        for section in spec.split(","):
            pair = section.split("/")
            if len(pair) != 2 or pair[0] == pair[1] or any("." not in p for p in pair):
                raise ValueError("每段应给出两个不同端点，如 R1.1/U1.2")
            if previous and (previous == pair[0] or previous.rsplit(".",1)[0] != pair[0].rsplit(".",1)[0]):
                raise ValueError("相邻段须经同一个已核实的串联器件的不同引脚")
            for pin in pair:
                if len(index[pin]) != 1:
                    raise ValueError("引脚缺失或不唯一 " + pin)
            net = index[pair[0]][0]
            if net != index[pair[1]][0] or net in seen:
                raise ValueError("同段两端须同网，不能重复计算 " + section)
            seen.add(net)
            item = nets[net]
            result.append(dict(net=net, endpoints=pair,
                               extra_pins=sorted(set(item["pins"])-set(pair)),
                               layers=sorted(set(x["layer"] for x in item["by_layer_width"])),
                               vias=item["via_count"], line_mm=item["line_mm"],
                               widths_by_layer=item["by_layer_width"],
                               arcs_mm=item["arc_mm"], unmeasured_arcs=item["unmeasured_arcs"],
                               copper=item["other_copper_objects"],teardrops=item["teardrops"]))
            previous = pair[-1]
        return result

    legs = [leg(plus),leg(minus)]
    if set(s["net"] for s in legs[0]) & set(s["net"] for s in legs[1]):
        raise ValueError("两路采样包含同一网络，请核对原理图、取点与极性")
    flags = []
    layers = [{v for s in leg for v in s["layers"]} for leg in legs]
    vias = [sum(s["vias"] for s in leg) for leg in legs]
    if layers[0] != layers[1] or vias[0] != vias[1]:
        flags.append("LAYER_OR_VIA_ASYMMETRY")
    if single_layer and (any(vias) or len(layers[0] | layers[1]) != 1):
        flags.append("CHECK_SINGLE_LAYER_REQUIREMENT")
    for tag, sections in zip(("PLUS","MINUS"),legs):
        for s in sections:
            for check, flag in [(s["extra_pins"],"OTHER_PINS"), (s["copper"],"OTHER_COPPER"),
                                (not s["layers"],"NO_LINE"),(s["vias"],"VIA"),
                                (s["arcs_mm"] or s["unmeasured_arcs"],"ARC")]:
                if check:
                    flags.append(tag + "/" + s["net"] + "/" + flag)
    return dict(status="REVIEW",plus=legs[0],minus=legs[1],flags=flags,
                limits="全网统计含分支。引脚名源自工程记录。另查取点、极性、串件、重铺铜、实际电流与回路。")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("board",type=Path)
    ap.add_argument("--pcb-id")
    ap.add_argument("--plus",required=True)
    ap.add_argument("--minus",required=True)
    ap.add_argument("--single-layer",action="store_true")
    a = ap.parse_args()
    try:
        boards = [(d,r) for d,r in documents(a.board) if not a.pcb_id or d["uuid"] == a.pcb_id]
        if len(boards) != 1:
            raise ValueError("用 --pcb-id 指定唯一 PCB")
        d,r = boards[0]
        result = audit(profile(d,r)["nets"],a.plus,a.minus,a.single_layer)
        result["pcb"] = d["uuid"]
        print(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False))
    except (KeyError,ValueError,TypeError,OSError,zipfile.BadZipFile) as exc:
        ap.error(str(exc))


if __name__ == "__main__":
    main()
