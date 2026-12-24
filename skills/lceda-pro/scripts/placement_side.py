"""Placement uses common board coordinates. 'both' reserves a full through-envelope."""


def side_of(item, keepout=False):
    side = item.get("side", "both" if keepout else "top")
    if side not in ("top", "bottom", "both"):
        raise ValueError("side 必须是 top、bottom 或 both")
    if not keepout and "mount_side" in item:
        if item["mount_side"] not in ("top", "bottom") or not shared(side, item["mount_side"]):
            raise ValueError("mount_side 必须与安装面一致")
    if not keepout and "layerId" in item:
        if type(item["layerId"]) != int or {1: "top", 2: "bottom"}.get(item["layerId"]) != item.get("mount_side", side):
            raise ValueError("请把 layerId 显式映射到安装面 side，贯穿包络单独标注")
    return side


def shared(a, b):
    return a == b or "both" in (a, b)
