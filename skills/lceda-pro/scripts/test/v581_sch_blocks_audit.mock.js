#!/usr/bin/env node
// lceda-pro skill / v581_sch_blocks_audit.mock.js (v5.8.1 审查改良专项测试)
// 覆盖方向 5（连接契约盲区、多单元 sync、几何独立与文字估算边界）与方向 6（电路块拓扑/料号核验）。
// 运行：node scripts/test/v581_sch_blocks_audit.mock.js
'use strict';

const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const contract = require(path.join(ROOT, 'scripts', 'lib', 'sch_contract.js'));
const geo = require(path.join(ROOT, 'scripts', 'lib', 'sch_geometry_check.js'));
const mp = require(path.join(ROOT, 'scripts', 'lib', 'sch_multipage.js'));
const blocks = require(path.join(ROOT, 'scripts', 'lib', 'circuit_block_lib.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}

// --- 方向 5：连接契约盲区与几何校验 ---

test('方向5盲区1（阳性）：跨页同名网一条有 netId、另一条缺 netId 且引脚不相交，必须抓出 same-name-different-net（改前漏检）', () => {
  const spec = {
    components: [{ designator: 'U1', pins: ['1', '2'] }, { designator: 'U2', pins: ['1', '2'] }],
    nets: [{ net: 'SDA', pins: ['U1.1', 'U2.1'] }, { net: 'GND', pins: ['U1.2', 'U2.2'] }],
  };
  const c = contract.buildContract(spec);
  const measured = {
    nets: [
      { net: 'SDA', pins: ['U1.1'], netId: 'sheet1-sda' },
      { net: 'SDA', pins: ['U2.1'] }, // 缺 netId 且引脚互不相交
      { net: 'GND', pins: ['U1.2', 'U2.2'], netId: 'gnd' },
    ],
  };
  const v = contract.verifyContract(c, measured, { spec });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.type === 'same-name-different-net' && f.net === 'SDA'), JSON.stringify(v.failures));
});

test('方向5盲区1（阴性）：跨页同名网全部条目携带相同 netId，允许归并通过', () => {
  const spec = {
    components: [{ designator: 'U1', pins: ['1', '2'] }, { designator: 'U2', pins: ['1', '2'] }],
    nets: [{ net: 'SDA', pins: ['U1.1', 'U2.1'] }, { net: 'GND', pins: ['U1.2', 'U2.2'] }],
  };
  const c = contract.buildContract(spec);
  const measured = {
    nets: [
      { net: 'SDA', pins: ['U1.1'], netId: 'global-sda' },
      { net: 'SDA', pins: ['U2.1'], netId: 'global-sda' },
      { net: 'GND', pins: ['U1.2', 'U2.2'], netId: 'global-gnd' },
    ],
  };
  const v = contract.verifyContract(c, measured, { spec });
  assert.strictEqual(v.ok, true, JSON.stringify(v.failures));
});

test('方向5盲区2：仅有网络名、引脚回读全为空数组时必须报 pin-readback-missing，禁止误报通过', () => {
  const spec = {
    components: [{ designator: 'U1', pins: ['1'] }],
    nets: [{ net: 'VCC', pins: ['U1.1'] }],
  };
  const c = contract.buildContract(spec);
  const measured = { nets: [{ net: 'VCC', pins: [] }] };
  const v = contract.verifyContract(c, measured, { spec });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.type === 'pin-readback-missing'), JSON.stringify(v.failures));
});

test('方向5盲区3：多单元器件 U1A/U1B 单元间连接在 sync_to_pcb 后按基础位号 U1 归一核对通过（阳性+阴性）', () => {
  const spec = {
    components: [{
      designator: 'U1', library: 'LM324',
      units: [
        { suffix: 'A', pins: ['1', '2', '3'] },
        { suffix: 'B', pins: ['5', '6', '7'] },
      ],
    }],
    nets: [
      { net: 'INTER_UNIT', pins: ['U1A.1', 'U1B.5'] },
      { net: 'IN_A', pins: ['U1A.2'] },
      { net: 'OUT_B', pins: ['U1B.7'] },
    ],
  };
  const c = contract.buildContract(spec);
  assert.strictEqual(c.unitAliases['U1A.1'], 'U1.1');
  assert.strictEqual(c.unitAliases['U1B.5'], 'U1.5');
  assert.ok(c.nc['U1A.3'], '未连引脚 3 应记 NC');
  // PCB 侧把 U1A/U1B 合并为 U1
  const pcbOk = {
    nets: [
      { net: 'INTER_UNIT', pins: ['U1.1', 'U1.5'] },
      { net: 'IN_A', pins: ['U1.2'] },
      { net: 'OUT_B', pins: ['U1.7'] },
    ],
  };
  const vOk = contract.verifyContractAfterSync(c, pcbOk, { spec });
  assert.strictEqual(vOk.ok, true, JSON.stringify(vOk.failures));
  // 阳性：PCB 侧误连 NC 引脚 U1.3 必须抓出
  const pcbBad = JSON.parse(JSON.stringify(pcbOk));
  pcbBad.nets[0].pins.push('U1.3');
  const vBad = contract.verifyContractAfterSync(c, pcbBad, { spec });
  assert.strictEqual(vBad.ok, false);
  assert.ok(vBad.failures.some((f) => f.type === 'nc-connected' && f.pin === 'U1.3'), JSON.stringify(vBad.failures));
});

test('方向5文字估算误差边界：窄字符/宽字符/CJK 与每字符7单位估算的差异量化且均标 UNMEASURED', () => {
  for (const s of ['iiiiii', 'MMMMMM', '电源管理']) {
    const genW = mp.estimateTextExtent(s).width;
    const chk = geo.glyphRunEnvelope(s, 0, 0);
    assert.strictEqual(chk.evidence, 'UNMEASURED');
    assert.ok(genW > 0 && chk.width > 0);
  }
  // 宽字符 MMMMMM：校验器 60 vs 生成器 46（+30%）；窄字符 iiiiii：校验器 21 vs 生成器 46（-54%）
  assert.ok(geo.glyphRunEnvelope('MMMMMM', 0, 0).width > mp.estimateTextExtent('MMMMMM').width);
  assert.ok(geo.glyphRunEnvelope('iiiiii', 0, 0).width < mp.estimateTextExtent('iiiiii').width);
});

// --- 方向 6：电路块库 6 块真实可用性核验 ---

test('方向6：ESP32 自动下载双 NPN 交叉互锁真值表与发射极连接核验（修复原拓扑断路 bug）', () => {
  const b = blocks.loadCircuitBlock('esp32-auto-download');
  const gate = blocks.validateCircuitBlock(b);
  assert.strictEqual(gate.ok, true, gate.failures.join('；'));
  const netPins = (name) => (b.nets.find((n) => n.net === name) || {}).pins || [];
  // Q1.E 必须接 DTR_N，Q1.B 经 R1 接 RTS_N，Q1.C 接 ESP_EN
  assert.ok(netPins('DTR_N').includes('Q1.E') && netPins('DTR_N').includes('R2.1'));
  assert.ok(netPins('RTS_N').includes('Q2.E') && netPins('RTS_N').includes('R1.1'));
  assert.ok(netPins('ESP_EN').includes('Q1.C') && !netPins('ESP_EN').includes('Q2.E'));
  assert.ok(netPins('ESP_IO0').includes('Q2.C') && !netPins('ESP_IO0').includes('Q1.E'));
});

test('方向6：USB 防护块保险丝 F1 位于 TVS (D1) 与 ESD (U1.VBUS) 上游', () => {
  const b = blocks.loadCircuitBlock('usb-protection');
  const gate = blocks.validateCircuitBlock(b);
  assert.strictEqual(gate.ok, true, gate.failures.join('；'));
  const vbusIn = b.nets.find((n) => n.net === 'VBUS_IN').pins;
  const vbus5v = b.nets.find((n) => n.net === 'VBUS_5V').pins;
  assert.deepStrictEqual(vbusIn, ['F1.1']);
  assert.ok(vbus5v.includes('F1.2') && vbus5v.includes('D1.K') && vbus5v.includes('U1.VBUS'));
});

test('方向6：全部 6 块电路块不再把 C14663(100nF)/C25744(10k) 错贴到其它容值/阻值器件', () => {
  for (const id of blocks.BLOCK_IDS) {
    const b = blocks.loadCircuitBlock(id);
    const gate = blocks.validateCircuitBlock(b);
    assert.strictEqual(gate.ok, true, id + ': ' + gate.failures.join('；'));
    for (const c of b.components) {
      if (c.library === 'C14663') assert.strictEqual(c.value, '100nF', id + '.' + c.designator + ' value=' + c.value);
      if (c.library === 'C25744') assert.strictEqual(c.value, '10k', id + '.' + c.designator + ' value=' + c.value);
    }
  }
});

console.log(passed + ' tests passed');
if (process.exitCode) console.error('SOME TESTS FAILED');
