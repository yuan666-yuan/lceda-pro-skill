# 案例三：工业 IO 控制板（许愿式自主设计）

> 一句话需求，AI 自主完成原理图设计、选型、布局、布线与制造文件导出全流程。
> 执行模型：Gemini + lceda-pro skill；全程零调用嘉立创 EDA 官方自动布局/自动布线。

## 需求原文

用 lceda-pro skill 从零自主设计一块工业 IO 控制板，不许抄现成工程：STM32F407 主控，24V 输入转 5V/3.3V，两路隔离 RS485，一路 CAN，8 路光耦隔离数字输入，4 路继电器输出，USB 转串口调试口。板子 100×80mm 四层，器件选立创商城有货的。原理图、布局、布线、导出一条龙做完。验收：飞线 0、官方 DRC 0 错误、隔离间距达标，Gerber/BOM/坐标文件齐全；没清零之前不许导出、不许自评分，先报飞线数和 DRC 结果。

## 板卡规格

- 100 × 80 mm 四层板（Top / Inner1 GND / Inner2 3V3 / Bottom）
- STM32F407VET6 主控，24V 输入 Buck 转 5V + LDO 3.3V
- 2 路隔离 RS485（CA-IS3092W）、1 路 CAN（TJA1051T/3）
- 8 路光耦隔离数字输入（EL814）、4 路继电器输出（HF46F/24）
- USB-C 转串口（CH340C）、SWD 调试口

## 终检门禁结果（实机实测）

| 检查项 | 结果 |
|---|---|
| 飞线数 | 0（115/115 网络、582 焊盘全连通） |
| 官方 PCB DRC（strict） | 通过，0 错误（重开前后双次实测） |
| 保存-关闭-重开幂等复核 | 通过，全项 diff = 0（lines=1059、vias=297、pours=6、components=176、nets=115） |
| 43 项审板 | 关键门禁全清零（short/acuteAngle/ratline/keepout/annularRing/groundSlot/silkscreen onPad 均为 0） |
| IPC-2221 载流核查 | 10/10 功率网通过（继电器触点 55mil，3A 要求 ≥35.5mil） |
| 四方对账 | Native/BOM/CPL/DNP = 176/176/176/0，176/176 器件含有效立创料号 |

## 隔离带铜距实测（全 4 层）

- ISO1（RS485_1）↔ 主逻辑区：2.88 mm
- ISO2（RS485_2）↔ 主逻辑区：3.36 mm
- ISO1 ↔ ISO2：3.19 mm
- DI 现场侧 ↔ 主逻辑区：1.51 mm（跨光耦隔离沟 2.73 mm）
- 继电器触点 ↔ 主逻辑区：1.93 mm（跨继电器 8.20 mm）

## 证据文件

- `board.png` — 全层板图
- `BOM_Industrial_IO_Control_Board_v1.csv` — BOM（73 组物料行，176 颗）
- `CPL_Industrial_IO_Control_Board_v1.csv` — SMT 贴片坐标（176 行）
- `Gerber_Industrial_IO_Control_Board_v1.zip` — Gerber 与钻孔包（17 项，含内层）

## 未测项（UNMEASURED）

BOM 实时库存/单价、物理阻抗、EMC 实测、打样通电——均未执行，不作宣称。
