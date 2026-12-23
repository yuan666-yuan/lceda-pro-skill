# 实机端到端回归测试（E2E Regression）

在真实嘉立创 EDA 专业版画布上验证全流程（布局→布线→铺铜→缝合→审板→官方 DRC→生产导出），避免仅靠离线 mock 漏检画布 API 变更。

## 1. 脚本与工作方式

- 脚本：`scripts/lceda-e2e-regression.ps1`
- 安全保障：自动复制一份隔离临时副本操作，**绝不修改原始样板工程**；单会话复用执行。
- 执行链路：
  `pcb_inspect` → `pcb_place(dryRun)` → `pcb_route_plan` → `pcb_route_solve` → `pcb_route(dryRun + confirmed)` → `pcb_pour(keepout + pour)` → `pcb_stitch` → `pcb_pour(rebuild)` → `pcb_review(43项)` → `run_drc(pcb)` → `export_gerber / export_bom / export_pnp`

## 2. 建立黄金基线与回归对比

```powershell
# 首次在固定标准样板工程上建立黄金基线
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-e2e-regression.ps1 `
  -Project "C:/work/golden-board.eprj3" `
  -SaveBaseline -BaselineFile "C:/work/golden-baseline.json"

# 后续每次升级工具/规则后跑回归并自动对比基线差异
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-e2e-regression.ps1 `
  -Project "C:/work/golden-board.eprj3" `
  -BaselineFile "C:/work/golden-baseline.json"
```

## 3. 离线测试与基准门槛（不启动客户端）

```powershell
node scripts/test/check_consistency.js
node scripts/test/pcb_tools.mock.js
node scripts/test/sch_from_spec.mock.js
node scripts/test/pcb_route_solve.mock.js
node scripts/test/highspeed_bus.mock.js
node scripts/test/pcb_calc.mock.js
node scripts/test/v51_fixes.mock.js
node scripts/test/v53_upgrades.mock.js
node scripts/test/v54_upgrades.mock.js
node scripts/test/v55_wave1.mock.js
node scripts/test/v55_wave2.mock.js
node scripts/test/v56_upgrades.mock.js
node scripts/test/v57_placement.mock.js
node scripts/test/v57_routing.mock.js
node scripts/test/v57_schematic.mock.js
node scripts/test/v57_board_setup.mock.js
node scripts/test/placement_benchmark.js
node scripts/test/route_benchmark.js --v57
node scripts/test/route_benchmark.js --gate
```

<!-- 后续新增离线测试与基准命令追加到上方代码块末尾。 -->
