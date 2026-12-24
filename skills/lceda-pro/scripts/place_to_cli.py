#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# DEPRECATED (v5.9): Authoritative placement writer is scripts/js/pcb_place.js via scripts/lceda-run.ps1.
# Retained for offline placement JSON -> JS snippet inspection only.
"""把布局 JSON 转成嘉立创EDA专业版 CLI 可直接执行的 JS。

用法:
    python scripts/place_to_cli.py placement.json --out tmp/place.js
    python scripts/place_to_cli.py placement.json --out tmp/place.js --dry-run
    python scripts/place_to_cli.py placement.json --board-w 42 --board-h 42 --offset-mm 20,15

生成的 JS 用 `lceda-pro invoke --session <id> --code-file tmp/place.js` 执行。
脚本不连接 EDA、不写工程，只做纯文本转换。

坐标换算
--------
布局 JSON 用 mm、板框左下角为原点、y 向上。
PCB 用 mil、原点在板框左下角、y 向上（与布局同向）。
    mil = mm / 0.0254

输出分两段:
  1. 板框（可选，--board-outline）
  2. 器件摆放 + 回读校验

退出码: 0 = 生成成功, 2 = 输入错误
"""

import argparse
import json
import math
import os
import sys
from placement_side import side_of

MM_PER_MIL = 0.0254

# 布局 JSON 的 class → 嘉立创EDA 里常见的封装名提示。
# 只是提示，不替代真实器件选型；实际封装以 BOM/器件库为准。
FOOTPRINT_HINTS = {
    "res": "R0603", "cap": "C0603", "inductor": "L0603",
    "ic": "SOIC-8", "buck": "SOT-23-6", "conn": "HDR-1X4",
    "crystal": "Crystal-3225", "led": "LED0603", "diode": "SOD-123",
}


def mm_to_mil(mm):
    return mm / MM_PER_MIL


def is_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def load_placement(path):
    # utf-8-sig：兼容 Windows 记事本 / PowerShell Set-Content 写入的 BOM
    with open(path, "r", encoding="utf-8-sig") as fh:
        data = json.load(fh)

    if not isinstance(data, dict):
        raise ValueError("布局文件顶层必须是对象")

    board = data.get("board")
    if not isinstance(board, dict):
        raise ValueError("缺少 board 对象（需要 w / h）")
    for key in ("w", "h"):
        if key not in board:
            raise ValueError("board 缺少字段: %s" % key)
        if not is_number(board[key]) or board[key] <= 0:
            raise ValueError("board.%s 必须是正数" % key)

    parts = data.get("parts")
    if not isinstance(parts, list) or not parts:
        raise ValueError("缺少 parts 数组，或为空")

    seen = set()
    for idx, p in enumerate(parts):
        if not isinstance(p, dict):
            raise ValueError("parts[%d] 必须是对象" % idx)
        ref = p.get("ref")
        if not isinstance(ref, str) or not ref:
            raise ValueError("parts[%d] 缺少 ref" % idx)
        if ref in seen:
            raise ValueError("器件位号重复: %s" % ref)
        seen.add(ref)
        if side_of(p) == "both" and p.get("mount_side") not in ("top", "bottom"):
            raise ValueError("%s 贯穿包络必须另指定 mount_side 为 top 或 bottom" % ref)
        for key in ("x", "y"):
            if key not in p:
                raise ValueError("%s 缺少 %s" % (ref, key))
            if not is_number(p[key]):
                raise ValueError("%s.%s 必须是数字" % (ref, key))

        if not is_number(p.get("rot", 0)):
            raise ValueError("%s.rot 必须是有限数字" % ref)
        if not isinstance(p.get("class", ""), str):
            raise ValueError("%s.class 必须是字符串" % ref)

    return data


def build_js(data, opts):
    board = data["board"]
    parts = data["parts"]
    offset_x, offset_y = opts.offset

    lines = []
    add = lines.append

    add("// 由 place_to_cli.py 生成 —— 不要手工编辑，改布局 JSON 后重新生成")
    add("// 布局: mm / 板框左下角为原点；PCB: mil / 板框左下角为原点")
    add("// 执行前用 doc api 核对本文件用到的每个方法签名（客户端版本会变）。")
    add("const OFF_X = %r, OFF_Y = %r;   // 板框在 PCB 中的偏移 (mil)" % (
        round(mm_to_mil(offset_x), 3), round(mm_to_mil(offset_y), 3)))
    add("")
    add("const p = await eda.dmt_Project.getCurrentProjectInfo();")
    add("if (!p) throw new Error('没有打开的工程');")
    add("const requestedPcb = %s;" % json.dumps(opts.pcb_uuid))
    add("const pcbs = (p.data ?? []).map(board => board.pcb?.uuid).filter(Boolean);")
    add("const pcbUuid = requestedPcb ?? (pcbs.length === 1 ? pcbs[0] : null);")
    add("if (!pcbUuid || !pcbs.includes(pcbUuid)) throw new Error('请用 --pcb-uuid 指定当前工程中的目标 PCB');")
    add("const tabId = await eda.dmt_EditorControl.openDocument(pcbUuid);")
    add("if (!tabId || !await eda.dmt_EditorControl.activateDocument(tabId) ||")
    add("    !await eda.dmt_EditorControl.waitForDocumentReady(tabId)) throw new Error('目标 PCB 未就绪');")
    add("")

    add("// ---- 器件摆放 ----")
    add("const plan = [")
    for p in parts:
        ref = p["ref"]
        x = round(mm_to_mil(p["x"]), 3)
        y = round(mm_to_mil(p["y"]), 3)
        rot = p.get("rot", 0) or 0
        cls = p.get("class", "")
        hint = FOOTPRINT_HINTS.get(cls, "")
        note = "  // %s" % hint if hint else ""
        side = side_of(p)
        if side == "both":
            side = p["mount_side"]
        layer = {"top": "TOP", "bottom": "BOTTOM"}[side]
        add("  { ref: %s, x: %r, y: %r, rotation: %r, layer: EPCB_LayerId.%s },%s" % (
            json.dumps(ref), x, y, rot, layer, note))
    add("];")
    add("")
    add("// 先取全量器件，按位号建索引。不要假设存在 getByDesignator 之类的便捷方法。")
    add("const all = await eda.pcb_PrimitiveComponent.getAll();")
    add("const byRef = new Map();")
    add("for (const c of all) {")
    add("  const d = c.getState_Designator();")
    add("  if (d && byRef.has(d)) throw new Error('位号重复 ' + d);")
    add("  if (d) byRef.set(d, c);")
    add("}")
    add("")
    add("for (const it of plan) {")
    add("  const comp = byRef.get(it.ref);")
    add("  if (!comp || it.layer == null || comp.getState_Layer() !== it.layer)")
    add("    throw new Error('器件缺失或安装面不符，先在副本中核实翻面与针序 ' + it.ref);")
    add("}")
    if opts.board_outline:
        w = round(mm_to_mil(board["w"]), 3)
        h = round(mm_to_mil(board["h"]), 3)
        add("// ---- 板框（layerId 11 = BOARD_OUTLINE）----")
        add("const poly = eda.pcb_MathPolygon.createPolygon([")
        add("  OFF_X, OFF_Y, 'L', OFF_X + %r, OFF_Y, OFF_X + %r, OFF_Y + %r, OFF_X, OFF_Y + %r, OFF_X, OFF_Y"
            % (w, w, h, h))
        add("]);")
        add("if (!poly) throw new Error('无法构造矩形板框');")
        add("const existingOutline = await eda.pcb_PrimitivePolyline.getAll(undefined, 11);")
        add("if (existingOutline.length) throw new Error('目标 PCB 已有板框多段线');")
        add("if (!await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false)) throw new Error('板框创建失败');")
        add("")

    add("const placed = [];")
    add("const failed = [];")
    add("for (const it of plan) {")
    add("  const comp = byRef.get(it.ref);")
    add("  if (!comp) { failed.push({ ref: it.ref, reason: 'not on PCB' }); continue; }")
    add("  try {")
    add("    const id = comp.getState_PrimitiveId();")
    add("    const a = comp.toAsync();")
    add("    a.setState_X(it.x + OFF_X);")
    add("    a.setState_Y(it.y + OFF_Y);")
    add("    a.setState_Rotation(it.rotation);")
    add("    await a.done();")
    add("    placed.push({ ...it, id });")
    add("  } catch (e) {")
    add("    failed.push({ ref: it.ref, reason: String(e && e.message || e) });")
    add("  }")
    add("}")
    add("")
    add("const saved = await eda.pcb_Document.save();")
    add("")
    add("// 回读校验：位置必须与计划一致，否则视为未落地")
    add("const verify = [];")
    add("for (const it of placed) {")
    add("  const c = await eda.pcb_PrimitiveComponent.get(it.id);")
    add("  if (!c) { verify.push({ ref: it.ref, reason: 'readback missing', ok: false }); continue; }")
    add("  const dx = Math.abs(c.getState_X() - (it.x + OFF_X));")
    add("  const dy = Math.abs(c.getState_Y() - (it.y + OFF_Y));")
    add("  const dAngle = Math.abs((((c.getState_Rotation() - it.rotation + 180) % 360) + 360) % 360 - 180);")
    add("  const sameSide = c.getState_Layer() === it.layer;")
    add("  verify.push({ ref: it.ref, dx, dy, dAngle, sameSide, ok: sameSide && dx < 1 && dy < 1 && dAngle < 0.01 });")
    add("}")
    add("const mismatched = verify.filter(v => !v.ok);")
    add("return {")
    add("  placedCount: placed.length,")
    add("  failed: failed,")
    add("  mismatched: mismatched,")
    add("  saved,")
    add("  ok: saved === true && failed.length === 0 && mismatched.length === 0")
    add("};")
    add("")

    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(
        description="把布局 JSON 转成嘉立创EDA专业版 CLI 可执行的 JS")
    ap.add_argument("placement", help="布局 JSON 文件（与 place_check.py 同一格式）")
    ap.add_argument("--out", help="输出 JS 路径；省略则打印到 stdout")
    ap.add_argument("--offset-mm", default="0,0",
                    help="板框左下角在 PCB 中的偏移，单位 mm，格式 'x,y'，默认 0,0")
    ap.add_argument("--pcb-uuid", help="目标 PCB UUID；当前工程仅一块 PCB 时可省略")
    ap.add_argument("--board-outline", action="store_true",
                    help="额外生成板框（矩形，从 board.w/h 取）")
    ap.add_argument("--dry-run", action="store_true",
                    help="只解析并校验输入，不写文件")
    args = ap.parse_args(argv)

    try:
        ox, oy = [float(v) for v in args.offset_mm.split(",")]
        if not all(map(math.isfinite, (ox, oy))):
            raise ValueError("non-finite offset")
    except ValueError:
        sys.stderr.write("--offset-mm 需要 'x,y' 两个数字\n")
        return 2

    try:
        data = load_placement(args.placement)
    except (OSError, ValueError) as exc:
        sys.stderr.write("输入错误: %s\n" % exc)
        return 2

    js = build_js(data, argparse.Namespace(
        offset=(ox, oy), board_outline=args.board_outline, pcb_uuid=args.pcb_uuid))

    if args.dry_run:
        sys.stderr.write("输入校验通过：%d 个器件，板框 %g x %g mm\n" % (
            len(data["parts"]), data["board"]["w"], data["board"]["h"]))
        return 0

    if args.out:
        outdir = os.path.dirname(os.path.abspath(args.out))
        if outdir and not os.path.isdir(outdir):
            os.makedirs(outdir)
        with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(js)
        sys.stderr.write("已写出 %s（%d 个器件）\n" % (args.out, len(data["parts"])))
    else:
        sys.stdout.write(js)

    return 0


if __name__ == "__main__":
    sys.exit(main())
