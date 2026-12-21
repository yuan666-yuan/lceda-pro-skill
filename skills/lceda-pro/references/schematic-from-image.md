# 抄画原理图：看图生成 spec 草稿工作流（v5.3）

适用场景：用户提供一张参考原理图（PNG/JPG/PDF 截图），要求**1:1 抄画/复刻**到嘉立创 EDA 专业版，但还没有手工整理好 `spec.json`。

> **强制边界**：本流程只做「识别与复刻」，**绝不臆测电路参数或连接**。参考图中任何看不清的位号、值、封装、引脚号或走线交叉点，必须显式写入 `uncertain[]` 并先向用户确认。

## 1. 四步工作流

1. **多模态读图 → 生成草稿 JSON（`draft-spec.json`）**
   - 逐区块扫描参考图（电源区 → 主控/核心 IC → 晶振/复位/烧录 → 接口/外设），提取 `components[]` 与 `nets[]`。
   - 为常见无源件/通用 IC 建议立创 C 编号（如 `C25744`=0402 10k、`C14663`=0603 100nF；避免 `C1523` 误当 10k）；不确定具体封装/料号时写入 `uncertain[]`。
   - 所有看不清或存在歧义的地方（模糊字符、十字交叉是否有黑点、未标引脚号）**不得猜测**，必须写入顶层 `uncertain[]`。
2. **离线校验草稿（强制门禁）**
   ```powershell
   node scripts/js/spec_draft_validate.js draft-spec.json
   ```
   - 若返回 `code: "UNCERTAIN_ITEMS_REMAINING"` 或 `INVALID_SPEC`，把 `uncertain[]` 与 `errors[]` 清单直接发给用户逐项确认。
3. **用户确认 → 生成干净 `spec.json`**
   - 按用户回复修正草稿并清空 `uncertain[]`，再次运行校验并导出无草稿字段的 `clean-spec.json`：
   ```powershell
   node scripts/js/spec_draft_validate.js draft-spec.json --clean-out clean-spec.json
   ```
4. **调用 `sch_from_spec` 落图 + 核对网表**
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/lceda-run.ps1 `
     -Tool sch_from_spec -ArgsJson '{"specFile":"C:/work/clean-spec.json","layout":"auto"}' -Headless
   ```
   - 必须检查 `data.verification.netlist.ok === true` 与 `attempted === true`。

## 2. 草稿 JSON 格式（含 `uncertain[]`）

```json
{
  "components": [
    { "designator": "U1", "library": "C8734", "value": "STM32F103C8T6", "confidence": "high" },
    { "designator": "R1", "library": "C25744", "value": "10k", "confidence": "high" },
    { "designator": "C1", "library": "", "value": "100nF?", "uncertain": true }
  ],
  "nets": [
    { "net": "VCC_3V3", "pins": ["U1.VDD_1", "R1.1", "C1.1"] },
    { "net": "NRST", "pins": ["U1.7", "R1.2", "C1.2"] }
  ],
  "uncertain": [
    { "item": "C1", "question": "C1 封装看不清（0402 还是 0603）且容值模糊（100nF 还是 10nF）？" },
    { "item": "U1.7", "question": "NRST 走线与右侧 GND 交叉处是否有节点黑点？" }
  ]
}
```
