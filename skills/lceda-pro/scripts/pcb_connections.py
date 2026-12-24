"""Inventory only. No rule precedence resolution, repour or connectivity inference."""
import argparse
from collections import Counter
import json
from pathlib import Path
import zipfile
from pcb_geometry import documents, layer_map, pour_parent, has_result_geometry


def inventory(doc, records):
    layers = layer_map(records)
    faces = Counter()
    for part in records["COMPONENT"].values():
        kind = layers.get(part.get("layerId"), {}).get("layerType", "")
        faces[kind.lower() if kind in ("TOP", "BOTTOM") else "unknown"] += 1
    kinds = ("COPPER", "PLANE")
    rules, selectors, unresolved = [], [], []
    for kind in ("RULE", "RULE_SELECTOR"):
        for key, rec in records[kind].items():
            try:
                token = json.loads(key)
            except (ValueError, TypeError):
                token = None
            if not isinstance(token, list) or len(token) < 2 or token[0] != kind:
                unresolved.append(key)
                continue
            if kind == "RULE":
                if token[1] in kinds:
                    rules.append(dict(key=token, raw=rec))
            else:
                direct = {k: v for k, v in (rec.get("ruleKeyValue") or {}).items() if k in kinds}
                copper = rec.get("copperValue")
                plane = rec.get("innerPlaneValue")
                if direct or copper or plane:
                    selectors.append(dict(key=token, order=rec.get("ruleOrder"),
                                          direct=direct, copperValue=copper, innerPlaneValue=plane))
    matched, orphan = set(), []
    for key, rec in records["POURED"].items():
        parent = pour_parent(key, rec)
        if parent not in records["POUR"]:
            orphan.append(key)
        elif has_result_geometry(rec):
            matched.add(parent)
    pours = [dict(id=k, layer=v.get("layerId"), net=v.get("netName"),
                  pattern=v.get("pourType"), has_saved_shape=k in matched)
             for k, v in records["POUR"].items()]
    pad_fields = ("connectMode", "spokeSpace", "spokeWidth", "spokeAngle")
    overrides = []
    for typ in ("PAD", "PAD_NET"):
        for key, rec in records[typ].items():
            for source in (rec, rec.get("attrsMap") or {}):
                if isinstance(source, dict):
                    fields = {k: source[k] for k in pad_fields if source.get(k) is not None}
                    if fields:
                        overrides.append(dict(kind=typ, id=key, fields=fields))
    return dict(pcb=doc["uuid"], parts={k: faces[k] for k in ("top", "bottom", "unknown")},
                rules=rules, selectors=selectors, unparsed_keys=unresolved,
                board_pad_settings=overrides, pours=pours, orphan_results=orphan,
                fixed_fill_records=len(records["FILL"]), plane_fill_keys=list(records["LAYER_FILL"]),
                limits="工程器件记录数。规则与选择器保留原值，未解析优先级或封装库继承。"
                       "未重铺，未验证辐条、过孔、平面、连通性及载流。")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("project", type=Path)
    ap.add_argument("--pcb-id")
    args = ap.parse_args()
    try:
        boards = [inventory(d, r) for d, r in documents(args.project)
                  if not args.pcb_id or args.pcb_id == d["uuid"]]
        if len(boards) != 1:
            raise ValueError("请用 --pcb-id 指定唯一 PCB")
        print(json.dumps(boards[0], ensure_ascii=False, indent=2, allow_nan=False))
    except (KeyError, TypeError, ValueError, OSError, zipfile.BadZipFile) as exc:
        ap.error(str(exc))


if __name__ == "__main__":
    main()
