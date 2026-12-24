#!/usr/bin/env python3
# DEPRECATED (v5.9): Authoritative calculator is scripts/js/pcb_calc.js (zero-dep Node + JLC stackup bridge).
# Retained for backward-compatibility cross-check and test_pcb_calc_copper.py only; do not diverge formulas.
"""PCB 布局布线常用工程计算器（无第三方依赖）。
[DEPRECATED in v5.9 -> use scripts/js/pcb_calc.js as authoritative implementation]

覆盖：IPC-2221 载流/线宽、过孔载流、微带/带状线单端与差分阻抗、
IPC-2221B 表 6-1 电气间距、传播延迟与等长换算、热过孔热阻。

用法示例：
  python pcb_calc.py width --current 3 --rise 10 --oz 1 --layer outer
  python pcb_calc.py current --width 0.5 --oz 0.5 --rise 10 --layer inner
  python pcb_calc.py via --current 2 --drill 0.3 --plating 25 --rise 10
  python pcb_calc.py z0 --type microstrip --w 0.2 --h 0.2 --t 0.035 --er 4.4
  python pcb_calc.py zdiff --type microstrip --w 0.15 --s 0.15 --h 0.2 --t 0.035 --er 4.4
  python pcb_calc.py spacing --voltage 48 --where outer_bare
  python pcb_calc.py delay --er 4.4 --microstrip --w 0.2 --h 0.2
  python pcb_calc.py thermal --count 9 --drill 0.3 --plating 25 --thickness 1.6
  python pcb_calc.py table --rise 10

显式长度参数默认按 mm 解读，可用 `--mil` 切换为 mil。省略参数时保留原物理默认值。
结果供设计决策参考，最终以板厂工艺文件、叠层报告和实测为准。
"""

import argparse
import json
import math
import sys

# ---------------------------------------------------------------- 单位换算
MIL_PER_MM = 39.3700787
MM_PER_MIL = 0.0254
MM2_PER_OZ = 0.0348  # 1 oz 铜厚 ≈ 34.8 µm


# 省略参数时，默认值始终以 mm 表示。
LENGTH_DEFAULTS_MM = {
    "current": {"width": None},
    "via": {"drill": 0.3},
    "z0": {"w": None, "h": None, "b": None, "t": 0.035},
    "zdiff": {"w": None, "s": None, "h": None, "b": None, "t": 0.035},
    "delay": {"w": 0.2, "h": 0.2},
    "thermal": {"drill": 0.3, "thickness": 1.6},
    "inset": {"h": 0.2},
    "viaind": {"length": 1.6, "drill": 0.3},
    "path": {"width": 1.0, "via_drill": 0.3},
    "tiers": {"min_width": 0.10, "signal": 0.20},
}


def normalize_lengths(args):
    for field, default_mm in LENGTH_DEFAULTS_MM.get(args.cmd, {}).items():
        value = getattr(args, field)
        if value is None:
            if field == "t" and args.cmd in ("z0", "zdiff") and args.type == "stripline":
                default_mm = 0.0175
            setattr(args, field, default_mm)
        elif args.mil:
            setattr(args, field, value * MM_PER_MIL)


def to_mil(v_mm):
    return v_mm * MIL_PER_MM


DEFAULT_OZ = {"outer": 1.0, "inner": 0.5}


def resolve_copper(args):
    # A missing --oz is layer-specific. An explicit zero must still fail validation.
    if args.cmd in ("width", "current", "path") and args.oz is None:
        args.oz = DEFAULT_OZ[args.layer]
    if args.cmd == "table":
        args.layer_oz = {layer: default if args.oz is None else args.oz
                         for layer, default in DEFAULT_OZ.items()}


def copper_thickness_mm(oz):
    return oz * MM2_PER_OZ


# ---------------------------------------------------------------- 载流
K_OUTER = 0.048
K_INNER = 0.024


def ipc2221_area_mil2(current, rise, layer):
    """IPC-2221: I = k * dT^0.44 * A^0.725  ->  A (mil^2)"""
    k = K_OUTER if layer == "outer" else K_INNER
    return (current / (k * rise ** 0.44)) ** (1.0 / 0.725)


def ipc2221_current(area_mil2, rise, layer):
    k = K_OUTER if layer == "outer" else K_INNER
    return k * rise ** 0.44 * area_mil2 ** 0.725


def cmd_width(a):
    t_mil = to_mil(copper_thickness_mm(a.oz))
    area = ipc2221_area_mil2(a.current * a.margin, a.rise, a.layer)
    w_mil = area / t_mil
    w_mm = w_mil * MM_PER_MIL
    out = {
        "command": "width",
        "input": {
            "current_A": a.current,
            "margin": a.margin,
            "temp_rise_C": a.rise,
            "copper_oz": a.oz,
            "layer": a.layer,
        },
        "min_width_mm": round(w_mm, 3),
        "min_width_mil": round(w_mil, 1),
        "area_mil2": round(area, 1),
        "note": "IPC-2221 保守值；IPC-2152 在同等条件下通常允许更窄，"
                "但内层、密集铜区、无风环境应按更严的一侧取值。",
    }
    print_out(out, a)
    if not a.json:
        print(f"建议线宽 ≥ {w_mm:.2f} mm ({w_mil:.0f} mil)，"
              f"铜厚 {a.oz} oz，{a.layer}，ΔT={a.rise}°C，余量 ×{a.margin}")


def cmd_current(a):
    w_mm = a.width
    t_mil = to_mil(copper_thickness_mm(a.oz))
    area = to_mil(w_mm) * t_mil
    i = ipc2221_current(area, a.rise, a.layer)
    out = {
        "command": "current",
        "input": {
            "width_mm": round(w_mm, 3),
            "copper_oz": a.oz,
            "temp_rise_C": a.rise,
            "layer": a.layer,
        },
        "max_current_A": round(i, 2),
        "note": "该值为 ΔT 上限对应的电流，工程上建议取 50%~70% 作为长期工作电流。",
    }
    print_out(out, a)
    if not a.json:
        print(f"宽 {w_mm:.2f} mm / {a.oz} oz / {a.layer}："
              f"ΔT={a.rise}°C 时约 {i:.2f} A，长期工作建议 ≤ {i*0.6:.2f} A")


def cmd_table(a):
    rows = []
    for i in [0.5, 1, 2, 3, 4, 5, 8, 10]:
        row = {"current_A": i}
        for layer in ("outer", "inner"):
            t_mil = to_mil(copper_thickness_mm(a.layer_oz[layer]))
            area = ipc2221_area_mil2(i, a.rise, layer)
            row[f"{layer}_mm"] = round(area / t_mil * MM_PER_MIL, 2)
        rows.append(row)
    out = {"command": "table", "copper_oz": a.oz, "copper_oz_by_layer": a.layer_oz,
           "temp_rise_C": a.rise, "rows": rows}
    print_out(out, a)
    if not a.json:
        print(f"外层 {a.layer_oz['outer']} oz，内层 {a.layer_oz['inner']} oz，ΔT={a.rise}°C 所需最小线宽 (mm)")
        print(f"{'电流A':>6} {'外层':>8} {'内层':>8}")
        for r in rows:
            print(f"{r['current_A']:>6} {r['outer_mm']:>8} {r['inner_mm']:>8}")


def cmd_via(a):
    d_mm = a.drill
    tp_mm = a.plating / 1000.0
    t_mil = to_mil(tp_mm)
    # 电镀层圆筒的等效导电截面（展开为矩形）
    area = to_mil(math.pi * d_mm) * t_mil
    i = ipc2221_current(area, a.rise, "outer")
    need = max(1, math.ceil(a.current / max(i * 0.6, 0.01)))
    out = {
        "command": "via",
        "input": {"drill_mm": round(d_mm, 3), "plating_um": a.plating,
                  "temp_rise_C": a.rise, "target_current_A": a.current},
        "barrel_area_mil2": round(area, 1),
        "max_current_per_via_A": round(i, 2),
        "vias_needed": need,
        "note": "过孔载流按电镀层圆筒截面估算；实际受孔壁均匀性、填充、"
                "散热与相邻铜影响，大电流路径建议 ≥2 个过孔并联并留余量。",
    }
    print_out(out, a)
    if not a.json:
        print(f"钻孔 {d_mm:.2f} mm / 镀层 {a.plating} µm："
              f"单孔 ΔT={a.rise}°C 约 {i:.2f} A；"
              f"承载 {a.current} A 建议 ≥{need} 个并联")


# ---------------------------------------------------------------- 阻抗
def microstrip_z0(w, h, t, er):
    z0 = 87.0 / math.sqrt(er + 1.41) * math.log(5.98 * h / (0.8 * w + t))
    eeff = (er + 1) / 2 + (er - 1) / 2 / math.sqrt(1 + 12 * h / w)
    return z0, eeff


def stripline_z0(w, b, t, er):
    """对称带状线，b 为上下参考面之间的总介质厚度。"""
    z0 = 60.0 / math.sqrt(er) * math.log(4 * b / (0.67 * math.pi * (0.8 * w + t)))
    return z0, er


def cmd_z0(a):
    w, h, t = a.w, a.h, a.t
    if a.type == "microstrip":
        z0, eeff = microstrip_z0(w, h, t, a.er)
        basis = "IPC-2141 微带近似，适用 0.1<w/h<2.0"
    else:
        b = a.b if a.b is not None else h * 2
        z0, eeff = stripline_z0(w, b, t, a.er)
        basis = "IPC-2141 对称带状线近似，b 为两参考面总介质厚度"
    need(math.isfinite(z0) and z0 > 0, "几何超出阻抗近似公式的有效范围")
    out = {
        "command": "z0", "type": a.type,
        "input": {"w_mm": round(w, 4), "h_mm": round(h, 4),
                  "t_mm": round(t, 4), "er": a.er},
        "z0_ohm": round(z0, 2), "eeff": round(eeff, 3),
        "tpd_ps_per_mm": round(3.3356 * math.sqrt(eeff), 3),
        "basis": basis,
        "note": "解析式误差约 ±10%，正式投板用板厂阻抗计算/叠层报告确认。",
    }
    if a.type == "stripline":
        out["input"]["b_mm"] = round(b, 4)
    print_out(out, a)
    if not a.json:
        print(f"Z0 ≈ {z0:.1f} Ω，εeff={eeff:.2f}，"
              f"延迟 {3.3356*math.sqrt(eeff):.2f} ps/mm")


def cmd_zdiff(a):
    w, h, t = a.w, a.h, a.t
    s = a.s
    if a.type == "microstrip":
        z0, eeff = microstrip_z0(w, h, t, a.er)
        zdiff = 2 * z0 * (1 - 0.48 * math.exp(-0.96 * s / h))
    else:
        b = a.b if a.b is not None else h * 2
        z0, eeff = stripline_z0(w, b, t, a.er)
        zdiff = 2 * z0 * (1 - 0.347 * math.exp(-2.9 * s / b))
    need(math.isfinite(zdiff) and zdiff > 0, "几何超出阻抗近似公式的有效范围")
    out = {
        "command": "zdiff", "type": a.type,
        "input": {"w_mm": round(w, 4), "s_mm": round(s, 4),
                  "h_mm": round(h, 4), "t_mm": round(t, 4), "er": a.er},
        "z0_single_ohm": round(z0, 2),
        "zdiff_ohm": round(zdiff, 2),
        "eeff": round(eeff, 3),
        "note": "差分阻抗强耦合近似；实际以板厂叠层计算为准。"
                "USB/以太网/HDMI 等目标值以对应规范为准。",
    }
    if a.type == "stripline":
        out["input"]["b_mm"] = round(b, 4)
    print_out(out, a)
    if not a.json:
        print(f"单端 {z0:.1f} Ω → 差分 Zdiff ≈ {zdiff:.1f} Ω")


# ---------------------------------------------------------------- 间距
# IPC-2221B（2012）Table 6-1，第 57 页，按 DC 或交流峰值电压（mm）
# 各列为电压上限、B1、B2、B3、B4。
SPACING_B = [
    (15, 0.05, 0.10, 0.10, 0.05),
    (30, 0.05, 0.10, 0.10, 0.05),
    (50, 0.10, 0.64, 0.64, 0.13),
    (100, 0.10, 0.64, 1.50, 0.13),
    (150, 0.20, 0.64, 3.20, 0.40),
    (170, 0.20, 1.25, 3.20, 0.40),
    (250, 0.20, 1.25, 6.40, 0.40),
    (300, 0.20, 1.25, 12.50, 0.40),
    (500, 0.25, 2.50, 12.50, 0.80),
]
SPACING_OVER500 = (0.0025, 0.005, 0.025, 0.00305)


def cmd_spacing(a):
    v = a.voltage
    idx = {"inner": 1, "outer_bare": 3 if a.altitude > 3050 else 2,
           "outer_coated": 4}[a.where]
    if v <= 500:
        row = next(r for r in SPACING_B if v <= r[0])
        base = row[idx]
    else:
        base = SPACING_B[-1][idx] + SPACING_OVER500[idx - 1] * (v - 500)
    out = {
        "command": "spacing",
        "input": {"voltage_V_peak": v, "where": a.where, "altitude_m": a.altitude},
        "category": f"B{idx}",
        "min_spacing_mm": base,
        "min_spacing_mil": round(to_mil(base), 1),
        "source": "IPC-2221B Table 6-1",
        "note": "适用于裸板导体。outer_coated 指永久聚合物涂层；"
                "装配后的三防涂层、元件引脚和端子按其对应类别检查。"
                "有安规要求时另按产品适用标准校核爬电距离与电气间隙。",
    }
    print_out(out, a)
    if not a.json:
        print(f"{v} V ({a.where}, B{idx}) 最小电气间距 {base:.8g} mm "
              f"({to_mil(base):.1f} mil)")


# ---------------------------------------------------------------- 延迟
def cmd_delay(a):
    if a.microstrip:
        w, h = a.w, a.h
        _, eeff = microstrip_z0(w, h, 0.035, a.er)
    else:
        eeff = a.er
    ps_mm = 3.3356 * math.sqrt(eeff)
    out = {
        "command": "delay",
        "input": {"er": a.er, "microstrip": a.microstrip},
        "eeff": round(eeff, 3),
        "ps_per_mm": round(ps_mm, 3),
        "ps_per_inch": round(ps_mm * 25.4, 1),
        "mm_per_100ps": round(100 / ps_mm, 2),
        "note": "等长匹配时把允许的时偏 (ps) 除以 ps_per_mm 得到允许长度差 (mm)。",
    }
    print_out(out, a)
    if not a.json:
        print(f"延迟 {ps_mm:.2f} ps/mm（{ps_mm*25.4:.0f} ps/inch），"
              f"100 ps ≈ {100/ps_mm:.2f} mm")


# ---------------------------------------------------------------- 热过孔
def cmd_thermal(a):
    d = a.drill
    tp = a.plating / 1000.0
    length = a.thickness
    area = math.pi * d * tp  # mm²
    area_m2 = area * 1e-6
    r_one = (length * 1e-3) / (385.0 * area_m2) if area_m2 > 0 else float("inf")
    r_total = r_one / a.count + a.spreading
    out = {
        "command": "thermal",
        "input": {"count": a.count, "drill_mm": round(d, 3),
                  "plating_um": a.plating, "board_thickness_mm": round(length, 3)},
        "r_single_K_per_W": round(r_one, 2),
        "r_array_K_per_W": round(r_total, 3),
        "note": "只计铜筒导热，未含焊料填充、铜面扩散与对流；"
                "实际热阻通常低于该估算。焊盘下热过孔需按工艺做塞孔/树脂填充。",
    }
    print_out(out, a)
    if not a.json:
        print(f"{a.count} 个 Ø{d:.2f} mm 过孔：单孔 {r_one:.1f} K/W，"
              f"阵列 ≈ {r_total:.2f} K/W")


# ---------------------------------------------------------------- EMI / 回流
def cmd_viafence(a):
    """λ/20 判据：缝合过孔与屏蔽开孔的最大间距。"""
    lam_mm = 3.0e5 / (a.freq * math.sqrt(a.er))  # λ = c/(f·√εr)，f 单位 MHz
    spacing = lam_mm / a.div
    out = {
        "command": "viafence",
        "input": {"max_freq_MHz": a.freq, "er": a.er, "divisor": a.div},
        "wavelength_mm": round(lam_mm, 1),
        "max_spacing_mm": round(spacing, 2),
        "note": f"缝合过孔间距、屏蔽罩开孔尺寸应 < λ/{a.div}。"
                "低频板不必按此加密，取 3~5 mm 已足够；"
                "关键是围栏要接到同一个完整参考平面。",
    }
    print_out(out, a)
    if not a.json:
        print(f"{a.freq} MHz / εr={a.er}：λ≈{lam_mm/10:.1f} cm，"
              f"λ/{a.div} ≈ {spacing:.1f} mm")


def cmd_inset(a):
    """20H 原则：电源平面相对地平面的内缩量。"""
    inset = a.ratio * a.h
    out = {
        "command": "inset",
        "input": {"h_mm": round(a.h, 3), "ratio": a.ratio},
        "inset_mm": round(inset, 2),
        "note": "20H 抑制电源/地平面边缘辐射，代价是电源平面面积减小。"
                "面积紧张时可退到 3H~5H，但必须在地平面边缘补缝合过孔。",
    }
    print_out(out, a)
    if not a.json:
        print(f"介质厚 {a.h:.2f} mm：电源平面内缩 {inset:.2f} mm"
              f"（{a.ratio}H）")


def cmd_viaind(a):
    """过孔等效电感 L = 2h[ln(2h/r) − 1] nH（h、r 单位 cm）。"""
    length = a.length
    d = a.drill
    h_cm, r_cm = length / 10.0, d / 20.0
    L = 2 * h_cm * (math.log(2 * h_cm / r_cm) - 1)
    need(math.isfinite(L) and L > 0, "长径比超出过孔电感近似公式的有效范围")
    out = {
        "command": "viaind",
        "input": {"length_mm": round(length, 3), "drill_mm": round(d, 3)},
        "inductance_nH": round(L, 3),
        "note": "过孔电感与板厚成正比、与孔径弱相关。"
                "减小回流电感靠并联过孔和缩短板厚，不是靠加大孔径。",
    }
    print_out(out, a)
    if not a.json:
        print(f"Ø{d:.2f} × {length:.2f} mm 过孔：L ≈ {L:.2f} nH；"
              f"2 个并联 ≈ {L/2:.2f} nH")


def cmd_pdn(a):
    """PDN 目标阻抗：Z = ΔV / ΔI。"""
    dv = a.dv if a.dv else a.voltage * a.tol / 100.0
    z = dv / a.di
    out = {
        "command": "pdn",
        "input": {"voltage_V": a.voltage, "tolerance_pct": a.tol,
                  "allowed_ripple_V": round(dv, 4), "transient_A": a.di},
        "target_impedance_ohm": round(z, 4),
        "note": "这是整个 PDN 在关注频段内必须低于的阻抗上限，"
                "不是单个电容的 ESR。频率越高越难满足，"
                "靠平面电容 + 就近去耦 + 多过孔并联共同压低。",
    }
    print_out(out, a)
    if not a.json:
        print(f"{a.voltage} V ±{a.tol}% / ΔI={a.di} A："
              f"目标阻抗 ≤ {z*1000:.1f} mΩ（ΔV={dv*1000:.0f} mV）")


def cmd_path(a):
    """电源路径评级：逐段算容量，指出最弱环节。"""
    elems = []
    w_mm = a.width
    t_mil = to_mil(copper_thickness_mm(a.oz))
    i_trace = ipc2221_current(to_mil(w_mm) * t_mil, a.rise, a.layer)
    elems.append({"element": f"走线 {w_mm:.2f}mm/{a.oz}oz/{a.layer}",
                  "kind": "copper", "capacity_A": i_trace})
    if a.vias:
        d = a.via_drill
        varea = to_mil(math.pi * d) * to_mil(a.plating / 1000.0)
        i_via = ipc2221_current(varea, a.rise, "outer")
        elems.append({"element": f"{a.vias}× 过孔 Ø{d:.2f}mm",
                      "kind": "copper", "capacity_A": i_via * a.vias})
    for name, val in (("连接器", a.connector), ("保险丝", a.fuse),
                      ("0Ω 电阻/磁珠", a.resistor), ("其他串联件", a.other)):
        if val:
            elems.append({"element": name, "kind": "part", "capacity_A": val})
    for e in elems:
        e["derate"] = a.derate if e["kind"] == "copper" else a.derate_part
        e["usable_A"] = e["capacity_A"] * e["derate"]
    weakest = min(elems, key=lambda e: e["usable_A"])
    rating = weakest["usable_A"]
    ok = rating >= a.current or math.isclose(rating, a.current, rel_tol=1e-12)
    verdict = "不足" if not ok else "估算通过" if a.complete else "资料不全"
    warn = ""
    if ok and weakest["kind"] == "part" and a.current > 0.95 * weakest["capacity_A"]:
        warn = "；瓶颈件已接近额定值，须确认温升与降额曲线"
    out = {
        "command": "path",
        "input": {"target_current_A": a.current, "layer": a.layer, "copper_oz": a.oz,
                  "derate_copper": a.derate, "derate_part": a.derate_part,
                  "coverage_confirmed_by_caller": a.complete},
        "elements": elems,
        "weakest_element": weakest["element"],
        "path_rating_A": weakest["usable_A"],
        "verdict": verdict,
        "note": "铜箔按 --derate 降额（IPC-2221 的 ΔT 本身已是限值）；"
                "器件按 --derate-part 降额，默认 1.0 表示直接用额定值。"
                "该值只覆盖输入环节。分别核对供电与回流，并用实际工况、压降和温升复核。",
    }
    print_out(out, a)
    if not a.json:
        print(f"目标 {a.current} A，铜箔降额 ×{a.derate}，"
              f"器件降额 ×{a.derate_part}")
        for e in elems:
            flag = "  ← 瓶颈" if e is weakest else ""
            print(f"  {e['element']:<28} 额定 {e['capacity_A']:>7.6g} A  "
                  f"可用 {e['usable_A']:>7.6g} A{flag}")
        print(f"结论：已输入环节 {rating:.6g} A"
              f"（{out['verdict']}{warn}）")
    if not ok:
        return 1
    return 0 if a.complete else 3


# ---------------------------------------------------------------- 输入校验
def need(cond, msg):
    if not cond:
        print(f"输入错误：{msg}", file=sys.stderr)
        sys.exit(2)


def validate(a):
    for field, value in vars(a).items():
        if isinstance(value, float):
            need(math.isfinite(value), f"--{field.replace('_', '-')} 必须是有限数字")
    c = a.cmd
    if c == "width":
        need(a.current > 0, f"--current 必须大于 0（当前 {a.current}）")
        need(a.oz > 0, f"--oz 必须大于 0（当前 {a.oz}）")
        need(a.rise > 0, f"--rise 必须大于 0（当前 {a.rise}）")
        need(a.margin > 0, f"--margin 必须大于 0（当前 {a.margin}）")
    elif c == "current":
        need(a.width > 0, f"--width 必须大于 0（当前 {a.width}）")
        need(a.oz > 0, f"--oz 必须大于 0（当前 {a.oz}）")
        need(a.rise > 0, f"--rise 必须大于 0（当前 {a.rise}）")
    elif c == "table":
        need(a.oz is None or a.oz > 0, f"--oz 必须大于 0（当前 {a.oz}）")
        need(a.rise > 0, f"--rise 必须大于 0（当前 {a.rise}）")
    elif c == "via":
        need(a.drill > 0, f"--drill 必须大于 0（当前 {a.drill}）")
        need(a.plating > 0, f"--plating 必须大于 0（当前 {a.plating}）")
        need(a.current > 0, f"--current 必须大于 0（当前 {a.current}）")
        need(a.rise > 0, "--rise 必须大于 0")
    elif c in ("z0", "zdiff"):
        need(a.w > 0, f"--w 必须大于 0（当前 {a.w}）")
        need(a.h > 0, f"--h 必须大于 0（当前 {a.h}）")
        need(a.er >= 1, f"--er 必须 ≥ 1（当前 {a.er}）")
        if getattr(a, "t", 0) < 0:
            need(False, "--t 不能为负")
        if c == "zdiff":
            need(a.s > 0, f"--s 必须大于 0（当前 {a.s}）")
        if a.type == "stripline":
            b = a.b if a.b is not None else 2 * a.h
            need(b > a.t, "两参考面间距必须大于铜厚 --t")
    elif c == "spacing":
        need(a.voltage >= 0, f"--voltage 不能为负（当前 {a.voltage}）")
    elif c == "delay":
        need(a.er >= 1, f"--er 必须 ≥ 1（当前 {a.er}）")
        if a.microstrip:
            need(a.w > 0 and a.h > 0, "微带模式需要 --w 与 --h 大于 0")
    elif c == "thermal":
        need(a.count > 0, f"--count 必须大于 0（当前 {a.count}）")
        need(a.drill > 0, f"--drill 必须大于 0（当前 {a.drill}）")
        need(a.plating > 0, f"--plating 必须大于 0（当前 {a.plating}）")
        need(a.thickness > 0, f"--thickness 必须大于 0（当前 {a.thickness}）")
        need(a.spreading >= 0, "--spreading 不能为负")
    elif c == "viafence":
        need(a.freq > 0, f"--freq 必须大于 0（当前 {a.freq}）")
        need(a.er >= 1, f"--er 必须 ≥ 1（当前 {a.er}）")
        need(a.div > 0, f"--div 必须大于 0（当前 {a.div}）")
    elif c == "inset":
        need(a.h > 0, f"--h 必须大于 0（当前 {a.h}）")
        need(a.ratio > 0, f"--ratio 必须大于 0（当前 {a.ratio}）")
    elif c == "viaind":
        need(a.length > 0, f"--length 必须大于 0（当前 {a.length}）")
        need(a.drill > 0, f"--drill 必须大于 0（当前 {a.drill}）")
    elif c == "pdn":
        need(a.di > 0, f"--di 必须大于 0（当前 {a.di}）")
        if a.dv is not None:
            need(a.dv > 0, f"--dv 必须大于 0（当前 {a.dv}）")
        else:
            need(a.voltage > 0, f"--voltage 必须大于 0（当前 {a.voltage}）")
            need(a.tol > 0, f"--tol 必须大于 0（当前 {a.tol}）")
    elif c == "tiers":
        need(a.oz > 0, f"--oz 必须大于 0（当前 {a.oz}）")
        need(a.rise > 0, f"--rise 必须大于 0（当前 {a.rise}）")
        need(a.min_width > 0, f"--min-width 必须大于 0（当前 {a.min_width}）")
        need(a.signal > a.min_width, "--signal 必须大于 --min-width")
        need(a.max_current > 0, f"--max-current 必须大于 0（当前 {a.max_current}）")
    elif c == "path":
        need(a.current > 0, f"--current 必须大于 0（当前 {a.current}）")
        need(a.width > 0, f"--width 必须大于 0（当前 {a.width}）")
        need(0 < a.derate <= 1, f"--derate 必须在 (0, 1] 之间（当前 {a.derate}）")
        need(0 < a.derate_part <= 1,
             f"--derate-part 必须在 (0, 1] 之间（当前 {a.derate_part}）")
        need(a.oz > 0, f"--oz 必须大于 0（当前 {a.oz}）")

        need(a.rise > 0, "--rise 必须大于 0")
        need(a.vias >= 0, "--vias 不能为负")
        if a.vias:
            need(a.via_drill > 0, "--via-drill 必须大于 0")
            need(a.plating > 0, "--plating 必须大于 0")
        for field in ("connector", "fuse", "resistor", "other"):
            rating = getattr(a, field)
            if rating is not None:
                need(rating > 0, f"--{field} 必须大于 0")


def cmd_tiers(a):
    """生成线宽四档规则表（min/def/max），可直接填进 EDA 网络类。"""
    t_mil = to_mil(copper_thickness_mm(a.oz))

    def w_for(i):
        area = ipc2221_area_mil2(i, a.rise, "outer")
        return area / t_mil * MM_PER_MIL

    mn = a.min_width
    rows = [
        {"class": "扇出/细信号", "min": mn, "def": round(mn * 1.2, 3),
         "max": round(mn * 2, 3), "basis": "板厂能力 + 余量"},
        {"class": "普通信号", "min": mn, "def": a.signal,
         "max": round(a.signal * 1.3, 3), "basis": "经验"},
    ]
    for cur in (1, 2, 3):
        d = w_for(cur)
        rows.append({"class": f"电源 {cur}A", "min": max(mn, round(d * 0.7, 3)),
                     "def": max(mn, round(d, 3)), "max": max(mn, round(d * 2, 3)),
                     "basis": f"IPC-2221 ΔT={a.rise}°C"})
    d = w_for(a.max_current)
    rows.append({"class": f"大电流 {a.max_current}A", "min": max(mn, round(d * 0.7, 3)),
                 "def": max(mn, round(d, 3)), "max": max(mn, round(d * 2, 3)),
                 "basis": f"IPC-2221 ΔT={a.rise}°C"})

    out = {
        "command": "tiers",
        "input": {"copper_oz": a.oz, "temp_rise_C": a.rise,
                  "min_width_mm": mn, "max_current_A": a.max_current},
        "tiers": rows,
        "advice": ("超过约 5 A 建议改用铺铜/平面载流，走线只做把引脚连到铜皮的连接件"
                   if a.max_current > 5 else
                   "5 A 以内用加宽走线仍可行，但需逐段查颈缩"),
        "note": "min 决定布线器能否在密集区通过，max 防止信号线被走成过宽；"
                "三值缺一，规则会在实战中失效。",
    }
    print_out(out, a)
    if not a.json:
        print(f"{a.oz} oz 外层，ΔT={a.rise}°C，四档线宽（mm）")
        print(f"{'类别':<14}{'min':>7}{'def':>7}{'max':>7}   依据")
        for r in rows:
            print(f"{r['class']:<14}{r['min']:>7}{r['def']:>7}{r['max']:>7}   {r['basis']}")
        print(f"\n{out['advice']}")


# ---------------------------------------------------------------- 输出
def print_out(obj, a):
    if a.json:
        print(json.dumps(obj, ensure_ascii=False, indent=2))


def build_parser():
    p = argparse.ArgumentParser(description="PCB 布局布线计算器")
    p.add_argument("--json", action="store_true", help="以 JSON 输出")
    sub = p.add_subparsers(dest="cmd", required=True)

    def add_common(sp):
        sp.add_argument("--mil", action="store_true", help="显式长度按 mil 解读，省略参数保留原物理默认值")
        sp.add_argument("--json", action="store_true", default=argparse.SUPPRESS,
                        help=argparse.SUPPRESS)

    sp = sub.add_parser("width", help="按电流算最小线宽 (IPC-2221)")
    sp.add_argument("--current", type=float, required=True, help="电流 A")
    sp.add_argument("--rise", type=float, default=10, help="允许温升 °C，默认 10")
    sp.add_argument("--oz", type=float, help="铜厚 oz，默认外层 1、内层 0.5")
    sp.add_argument("--layer", choices=["outer", "inner"], default="outer")
    sp.add_argument("--margin", type=float, default=1.0, help="电流余量倍数，建议 1.5~2")
    add_common(sp)
    sp.set_defaults(func=cmd_width)

    sp = sub.add_parser("current", help="按线宽算载流 (IPC-2221)")
    sp.add_argument("--width", type=float, required=True)
    sp.add_argument("--rise", type=float, default=10)
    sp.add_argument("--oz", type=float, help="铜厚 oz，默认外层 1、内层 0.5")
    sp.add_argument("--layer", choices=["outer", "inner"], default="outer")
    add_common(sp)
    sp.set_defaults(func=cmd_current)

    sp = sub.add_parser("table", help="常用电流-线宽对照表")
    sp.add_argument("--rise", type=float, default=10)
    sp.add_argument("--oz", type=float, help="显式值同时用于两层，省略时外层 1、内层 0.5")
    add_common(sp)
    sp.set_defaults(func=cmd_table)

    sp = sub.add_parser("via", help="过孔载流")
    sp.add_argument("--drill", type=float, help="钻孔 mm，默认 0.3")
    sp.add_argument("--plating", type=float, default=25, help="孔壁镀层 µm，默认 25")
    sp.add_argument("--rise", type=float, default=10)
    sp.add_argument("--current", type=float, default=2.0, help="需要承载的电流 A")
    add_common(sp)
    sp.set_defaults(func=cmd_via)

    sp = sub.add_parser("z0", help="单端阻抗")
    sp.add_argument("--type", choices=["microstrip", "stripline"], default="microstrip")
    sp.add_argument("--w", type=float, required=True, help="线宽")
    sp.add_argument("--h", type=float, required=True, help="介质厚度（带状线时为半层厚）")
    sp.add_argument("--b", type=float, default=None, help="带状线两参考面总介质厚")
    sp.add_argument("--t", type=float, help="铜厚 mm，默认微带 0.035、带状线 0.0175")
    sp.add_argument("--er", type=float, default=4.4, help="介电常数，默认 4.4")
    add_common(sp)
    sp.set_defaults(func=cmd_z0)

    sp = sub.add_parser("zdiff", help="差分阻抗")
    sp.add_argument("--type", choices=["microstrip", "stripline"], default="microstrip")
    sp.add_argument("--w", type=float, required=True)
    sp.add_argument("--s", type=float, required=True, help="线间距")
    sp.add_argument("--h", type=float, required=True)
    sp.add_argument("--b", type=float, default=None)
    sp.add_argument("--t", type=float, help="铜厚 mm，默认微带 0.035、带状线 0.0175")
    sp.add_argument("--er", type=float, default=4.4)
    add_common(sp)
    sp.set_defaults(func=cmd_zdiff)

    sp = sub.add_parser("spacing", help="IPC-2221B 电气间距")
    sp.add_argument("--voltage", type=float, required=True, help="DC 或交流峰值电压 V")
    sp.add_argument("--where", choices=["inner", "outer_bare", "outer_coated"],
                    default="outer_bare")
    sp.add_argument("--altitude", type=float, default=0, help="海拔 m")
    add_common(sp)
    sp.set_defaults(func=cmd_spacing)

    sp = sub.add_parser("delay", help="传播延迟/等长换算")
    sp.add_argument("--er", type=float, default=4.4)
    sp.add_argument("--microstrip", action="store_true", help="按微带算有效介电常数")
    sp.add_argument("--w", type=float)
    sp.add_argument("--h", type=float)
    add_common(sp)
    sp.set_defaults(func=cmd_delay)

    sp = sub.add_parser("thermal", help="热过孔热阻")
    sp.add_argument("--count", type=int, default=9)
    sp.add_argument("--drill", type=float)
    sp.add_argument("--plating", type=float, default=25)
    sp.add_argument("--thickness", type=float, help="板厚 mm")
    sp.add_argument("--spreading", type=float, default=2.0, help="扩散热阻 K/W")
    add_common(sp)
    sp.set_defaults(func=cmd_thermal)

    sp = sub.add_parser("viafence", help="缝合过孔/屏蔽开孔的 λ/20 最大间距")
    sp.add_argument("--freq", type=float, default=1000, help="最高关注频率 MHz")
    sp.add_argument("--er", type=float, default=4.4)
    sp.add_argument("--div", type=float, default=20, help="判据分母，默认 20")
    add_common(sp)
    sp.set_defaults(func=cmd_viafence)

    sp = sub.add_parser("inset", help="20H 原则：电源平面内缩量")
    sp.add_argument("--h", type=float, help="信号层到参考面的介质厚")
    sp.add_argument("--ratio", type=float, default=20, help="H 的倍数，默认 20")
    add_common(sp)
    sp.set_defaults(func=cmd_inset)

    sp = sub.add_parser("viaind", help="过孔等效电感")
    sp.add_argument("--length", type=float, help="过孔长度/板厚 mm")
    sp.add_argument("--drill", type=float)
    add_common(sp)
    sp.set_defaults(func=cmd_viaind)

    sp = sub.add_parser("pdn", help="PDN 目标阻抗")
    sp.add_argument("--voltage", type=float, default=3.3)
    sp.add_argument("--tol", type=float, default=5, help="允许电压偏差 %%")
    sp.add_argument("--dv", type=float, default=None, help="直接给定允许压降 V")
    sp.add_argument("--di", type=float, default=1.0, help="瞬态电流阶跃 A")
    add_common(sp)
    sp.set_defaults(func=cmd_pdn)

    sp = sub.add_parser("path", help="电源路径评级（找最弱环节）")
    sp.add_argument("--current", type=float, required=True, help="目标电流 A")
    sp.add_argument("--derate", type=float, default=0.7, help="铜箔降额系数，默认 0.7")
    sp.add_argument("--derate-part", type=float, default=1.0,
                    help="器件降额系数，默认 1.0（直接用额定值）")
    sp.add_argument("--width", type=float, help="最窄处线宽")
    sp.add_argument("--oz", type=float, help="铜厚 oz，默认外层 1、内层 0.5")
    sp.add_argument("--layer", choices=["outer", "inner"], default="outer")
    sp.add_argument("--rise", type=float, default=10)
    sp.add_argument("--vias", type=int, default=0, help="并联过孔数量")
    sp.add_argument("--via-drill", type=float)
    sp.add_argument("--plating", type=float, default=25)
    sp.add_argument("--connector", type=float, default=None, help="连接器额定 A")
    sp.add_argument("--fuse", type=float, default=None, help="保险丝额定 A")
    sp.add_argument("--resistor", type=float, default=None, help="0Ω/磁珠额定 A")
    sp.add_argument("--other", type=float, default=None, help="其他串联件额定 A")
    sp.add_argument("--complete", action="store_true", help="调用方已核对该路径的所有适用环节均已录入")
    add_common(sp)
    sp.set_defaults(func=cmd_path)

    sp = sub.add_parser("tiers", help="生成线宽四档规则表（min/def/max）")
    sp.add_argument("--oz", type=float, default=1)
    sp.add_argument("--rise", type=float, default=10)
    sp.add_argument("--min-width", type=float,
                    help="最小线宽（板厂能力+余量），默认 0.10")
    sp.add_argument("--signal", type=float, help="普通信号默认线宽")
    sp.add_argument("--max-current", type=float, default=5.0, help="大电流档目标电流 A")
    add_common(sp)
    sp.set_defaults(func=cmd_tiers)
    return p


def main():
    args = build_parser().parse_args()
    normalize_lengths(args)
    resolve_copper(args)
    validate(args)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
