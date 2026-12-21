# v4.0 离线 PCB 工程计算器 `pcb_calc.js`

> 来源：移植/改自 yyy-skill（MIT, Copyright © 2026 shizhiyuan）的 `scripts/pcb_calc.py`；
> 见 `THIRD-PARTY-NOTICES.md`。纯 Node，无第三方依赖，不连 EDA 画布。
> **所有结果是公式估算，不是实测或投板签核**：最后必须以板厂叠层/阻抗报告、器件手册、温升实测为准。

```powershell
node scripts/js/pcb_calc.js <命令> [选项]         # 输出 JSON（--json 可放任意位置）
```

长度默认 mm；加 `--mil` 后**显式传入的长度**按 mil 解读（省略参数的默认值始终是按 mm 的物理默认）。
`path` 未通过退出码 1，资料不全退出码 3；参数/公式输入非法退出码 2。`--json` 始终输出 JSON。

## 14 个命令

| 命令 | 作用 / 关键输入 | 关键输出 |
|---|---|---|
| `width` | IPC-2221 按电流算最小线宽：`--current A --rise C --oz? --layer outer|inner --margin?` | `min_width_mm`, `min_width_mil`, `area_mil2` |
| `current` | 按线宽算载流：`--width mm --oz? --rise? --layer?` | `max_current_A` |
| `table` | 0.5–10A 常用线宽对照表：`--rise? --oz?` | `rows[]`，默认铜厚外 1oz / 内 0.5oz |
| `via` | 过孔电镀圆筒载流：`--current A --drill? --plating? --rise?` | `barrel_area_mil2`, `max_current_per_via_A`, `vias_needed` |
| `z0` | 微带/带状线单端阻抗：`--type microstrip|stripline --w --h --t? --er? [--b]` | `z0_ohm`, `eeff`, `tpd_ps_per_mm` |
| `zdiff` | 差分阻抗近似：`--w --s --h --t? --er? [--type --b]` | `z0_single_ohm`, `zdiff_ohm`, `eeff` |
| `spacing` | IPC-2221B 表 6-1 电气间距：`--voltage V --where inner|outer_bare|outer_coated --altitude?` | `category` B1–B4、`min_spacing_mm/mil` |
| `delay` | 传播延迟：`--er --microstrip? --w? --h?` | `eeff`, `ps_per_mm`, `ps_per_inch`, `mm_per_100ps` |
| `thermal` | 热过孔铜筒热阻：`--count? --drill? --plating? --thickness? --spreading?` | `r_single_K_per_W`, `r_array_K_per_W` |
| `viafence` | 缝合孔/屏蔽开孔 λ/20 最大间距：`--freq MHz --er? --div?` | `wavelength_mm`, `max_spacing_mm` |
| `inset` | 20H：`--h mm --ratio?` | `inset_mm` |
| `viaind` | 过孔等效电感：`--length mm --drill mm` | `inductance_nH` |
| `pdn` | PDN 目标阻抗：`--voltage V --tol % --di A [--dv]` | `target_impedance_ohm`, `allowed_ripple_V` |
| `path` | 电源路径评级：`--current A --width? --oz? --layer? --vias? --via-drill? --plating? --connector? --fuse? --resistor? --other? --derate? --derate-part? --complete` | `elements[]`, `weakest_element`, `path_rating_A`, `verdict` 不足/资料不全/估算通过 |

默认（沿用 yyy 参考实现）：`rise=10°C`，`margin=1`，`plating=25µm`，`er=4.4`，微带 `t=0.035mm`、带状线
`t=0.0175mm`，`thermal count=9/drill=.3/thickness=1.6/spreading=2`，`viafence freq=1000MHz/div=20`，
`inset ratio=20`，`pdn voltage=3.3/tol=5/di=1`，`path width=1mm/viaDrill=.3/derate=.7/deratePart=1`。

## 公式（对应 `scripts/js/pcb_calc.js` 顶部常量）

- IPC-2221: `I = k·ΔT^0.44·A^0.725`，外部 k=0.048、内层 k=0.024，A=mil²。
  铜厚：1oz ≈ 0.0348mm；`width` 将 `current×margin` 代回，`current` 反过来求。
- 过孔：电镀圆筒展平截面积 `π·drill·plating`；`vias_needed = ceil(current / (0.6·I_via))`（按 60% 使用）。
- 微带（IPC-2141 近似）：`Z0 = 87/√(er+1.41)·ln(5.98h/(0.8w+t))`，
  `εeff = (er+1)/2 + (er−1)/2 / √(1+12h/w)`；带状线 `Z0 = 60/√er·ln(4b/(0.67π(0.8w+t)))`，
  `b`=上下参考面总介质厚（默认 2h）。
- 差分（强耦合近似）：微带 `Zdiff = 2Z0(1−0.48e^(−0.96s/h))`；带状线 `2Z0(1−0.347e^(−2.9s/b))`。
- IPC-2221B 表 6-1 按 DC/峰值电压取 B1–B4：`inner`→B1，`outer_bare`（≤3050m→B2；>3050m→B3），
  `outer_coated`→B4；>500V 按最后一行 + 每 V 增量线性外推（与 yyy 实现一致）。
- 延迟：`tpd = 3.3356·√εeff` ps/mm。热过孔：`R = t/(385·A)` K/W（只算铜筒），均分到 count 个加 spreading。
- λ：`λ_mm = 3e5 / (f_MHz·√er)`；`λ/20` 是缝合孔/屏蔽开孔间距的筛选。
- 过孔电感：`L = 2h[ln(2h/r)−1]` nH（h、r 用 cm）。
- PDN：`Ztarget = ΔV/ΔI`，ΔV 默认 = V×tol%。
- `path`：把输入的走线（最窄宽）/并联孔/连接器/保险丝/0Ω或磁珠/其他串联件逐项算 capacity×derate，
  取最小 `usable_A` 当最弱环节；`--complete` 表示“已录入全部适用环节”。铜箔默认降额 0.7，器件默认 1.0。

## 例子（v4.0 测试断言）

```powershell
node scripts/js/pcb_calc.js width --current 3 --rise 10 --oz 1 --layer outer
# min_width_mm 1.375, min_width_mil 54.1, area_mil2 74.2

node scripts/js/pcb_calc.js via --current 2 --drill 0.3 --plating 25 --rise 10
# max_current_per_via_A 1.8, vias_needed 2

node scripts/js/pcb_calc.js z0 --type microstrip --w 0.2 --h 0.2 --t 0.035 --er 4.4
# z0_ohm 65.46, eeff 3.171, tpd_ps_per_mm 5.94

node scripts/js/pcb_calc.js spacing --voltage 48 --where outer_bare
# category B2, min_spacing_mm 0.64

node scripts/js/pcb_calc.js delay --er 4.4 --microstrip --w 0.2 --h 0.2
# ps_per_mm 5.94, mm_per_100ps 16.83

node scripts/js/pcb_calc.js path --current 3 --width 0.8 --oz 1 --layer outer --vias 2 --connector 3 --complete
# 走线 usable 1.418A → verdict 不足（最弱为走线；必须改宽/加铜/加层或降流）
```

以上数字与 yyy 的 `pcb_calc.py` **同一组输入逐字段比对**（仅 `path` 显示用的 `1.0oz` 文本格式不同）通过。
完整比对脚本不在包内；v4.0 的 8 项测试 `scripts/test/pcb_calc.mock.js` 覆盖了这些数值。

## 已知局限

- 阻抗公式是 IPC-2141 近似（误差约 ±10%）；只适用于抄出公式的典型范围，强耦合/共面/多层/铜厚过大等需板厂场解。
- IPC-2221 是偏保守的电流公式；IPC-2152 在同条件下通常允许更窄。内层、密集铜、无风、高温环境取更严一侧；
  没有计算温升实测、压降、均流或瞬态。`via` 未含孔壁不均匀、填充、邻近铜；大电流至少 2 孔并联并留余量。
- `spacing` 查表是**裸板导体**间距（IPC-2221B Table 6-1），不是安规/爬电/电气间隙；有认证要求另核。
- `thermal` 只算铜筒导热；未含焊料填充、扩散、对流；实际热阻通常更低，盘下热孔按工艺塞孔/树脂填充。
- `delay` 是理想传播延迟，不含驱动器/负载、过孔/分支/串扰/公差。
- `path` 只评级**已输入的环节**；`资料不全` 不等于通过，`估算通过` 不是实测。
- 所有结果以板厂叠层/阻抗报告、最终 Gerber/钻孔、器件手册和实测为准。
