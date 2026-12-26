# 案例：STM32CoreBoard（lceda-pro v5.9.2 实机闭环）

- 日期：2026-12-26
- 工程：STM32CoreBoard（STM32 核心板）
- 工具：lceda-pro v5.9.2（通用 Agent Skill，官方 lceda-pro CLI）
- EDA：嘉立创EDA专业版 V4.1.140，半离线模式
- 板规格：2 层，100.33 × 63.5 mm
- 器件 / 网络：64 器件 / 64 网络，0 飞线

## 结果

- 官方 DRC：126 项检查全部通过，未发现问题（见 drc-pass-v592.png）
- 布线特点：排针总线平行河道成束、统一 45° 倒角；顶层主导布线，底层短跳线；铺铜完整，过孔克制（见 board-v592.png）

## 本包内容

| 文件 | 说明 |
|---|---|
| STM32CoreBoard.eprj2 | 工程文件（含 v5.9.2 PCB 及历史版本页 V3.3/V5.1/V5.7deepseek/V5.8.1/v5.9/v5.9.1/v5.9a） |
| board-v592.png | v5.9.2 布线完成板图截图 |
| drc-pass-v592.png | 官方 DRC 通过截图（126 项检查，全部 0 问题） |
| Gerber_STM32CoreBoard_v592.zip | Gerber 生产文件 |
| BOM_STM32CoreBoard_v592.xlsx | BOM 物料清单 |
| PickPlace_STM32CoreBoard_v592.csv | PickPlace 贴片坐标文件 |
| run-report-v592.md | 本次运行报告 |
| README-case.md | 本说明 |

> 注：原工程位于桌面 STM32CoreBoard 文件夹，本包为复制件，原文件未改动。
