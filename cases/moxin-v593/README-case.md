# 案例：墨芯阅读器四层板（lceda-pro v5.9.3 AI 自动布局布线）

- 日期：2026-12-27
- 原理图来源：立创开源广场「墨芯阅读器」开源项目（ESP32-S3 墨水屏阅读器），原项目：https://oshwhub.com/eda_upxqimcb/project_xpvnsgor
- 展示说明：同一原理图下，由 lceda-pro v5.9.3（官方 CLI + 零依赖 Node 工具链，禁用官方自动布局/自动布线）完成 AI 自动布局与布线。本案例展示的是 PCB 布局布线能力，电路设计归原作者。
- 板框差异：原项目为 98.5 × 62.0 mm L 形板框；本板为 100.0 × 65.0 mm 矩形板框。
- EDA：嘉立创EDA专业版 V4.1.140，半离线模式

## 结果

- 4 层板（Top / Inner1_GND / Inner2_PWR / Bottom），110 器件 / 74 网络 / 386 焊盘
- 飞线 297 → 0，100% 连通
- 官方 DRC：8 大类全部 0 错误；43 项启发式审板全部执行
- 走线 744 直线段 + 424 真实圆弧，238 过孔，内层信号线 0 条（内层为完整 GND 平面与电源分区平面）
- USB 差分等长偏差 1.49 mil；天线四层净空；CO2/温湿度传感器热隔离岛
- Gerber / BOM（55 组，110 器件）/ PickPlace（110 器件）已导出

未确认项：阻抗叠层为占位介质厚度，USB 90Ω 为估算值，打样前需按嘉立创层压结构核验；未打样实测。

## 本包内容

| 文件 | 说明 |
|---|---|
| ProPrj_moxin_PCB3_v593.epro2 | 工程文件（PCB3） |
| board_PCB3.png | 布线完成板图 |
| Gerber_moxin_PCB3.zip | Gerber 生产文件（17 文件，含内层） |
| BOM_moxin_PCB3.csv | BOM 物料清单 |
| PickAndPlace_moxin_PCB3.csv | 贴片坐标文件 |
| run-report-moxin.md | 运行与导出报告（全部数字工具回读） |
