# lceda-pro v5.8.0 final 交付说明

基线 stage08（153 文件）→ final。版本 5.8.0，工具 32，审板 43 项。

## 逐段
- 8.5 返工 1–7 全落地，P0 三项修完测试绿。偏差：第 2 项只修夹具仍挂，生产判定最小修正（显式请求 DRC 写无已核实路径→明确失败零 overwrite），CHANGES 已记录。
- 9上 差分耦合（allowCoupledDiff 默认关）+ BGA ≥3 排逃逸（盘中孔默认关+警告），13 测试。
- 9下 river（默认关，报长度散布）+ push-and-shove/gloss（连通性哈希证明），13 测试。合计 26 ≥14。
- 10 多页拆分/多单元/电路块库 6 块/连接契约 10 测试/几何独立校验 7 测试/原理图 20 测试/审板 39–43 项 14 测试/交付软门禁。
- 11 三桥接说明+断言门禁+结果校验器 22 测试；升版 5.8.0。

## 测试原文摘要
scripts/test/*.js 44 命令：42 退出码 0。失败 2：v55_wave1、v56_upgrades（无 PowerShell，基线一致，未跑不报 pass）。
benchmark --v58：旧 8 板不回归违规 0；coupled 2/2 偏差 0% skew 0；BGA 40/40 escapeOnly；river 16/16 散布 92.784mil；dense-qfp/dense-realistic 均 50/52（合成）。

## 未完成/UNMEASURED
见 CHANGES-v5.8.md 末尾汇总清单 1–7。无假装完成项；实机与桥接全部 UNMEASURED。
