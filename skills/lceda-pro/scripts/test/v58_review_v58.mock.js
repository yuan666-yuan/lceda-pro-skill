// v58_review_v58.mock.js — v5.8 第10段审板新增 5 类（39-43）+ delivery 软门禁
// 每类阳性（抓得到）+ 阴性（不误报）；检查总数 43 全包文档同步核对。
// 运行：node scripts/test/v58_review_v58.mock.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const rv = require(path.join(ROOT, 'scripts', 'lib', 'review_checks_v58.js'));
const soft = require(path.join(ROOT, 'scripts', 'lib', 'delivery_soft_gates.js'));
const { runDeliveryCheck } = require(path.join(ROOT, 'scripts', 'js', 'pcb_delivery_check.js'));

let passed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
const classify = (net) => (/^(CLK|USB_D|ETH_)/.test(net) ? 'highSpeed' : 'signal');

test('1 跨分割参考面阳性：高速线跨平面缝隙抓出', () => {
  const board = {
    segments: [{ net: 'CLK_50M', layer: 1, x1: 0, y1: 100, x2: 500, y2: 100, width: 6 }],
    planeSplits: [{ layer: 2, net: 'GND', gap: { minX: 200, minY: 0, maxX: 260, maxY: 300 } }],
    referenceLayers: { 1: 2 },
  };
  const f = rv.checkSplitPlaneCrossing(board, { classify });
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].category, 'splitPlaneCrossing');
  assert.strictEqual(f[0].severity, 'error');
});

test('2 跨分割参考面阴性：绕开缝隙/普通信号线不误报，无数据标 UNMEASURED', () => {
  const board = {
    segments: [
      { net: 'CLK_50M', layer: 1, x1: 0, y1: 400, x2: 500, y2: 400, width: 6 },
      { net: 'LED', layer: 1, x1: 0, y1: 100, x2: 500, y2: 100, width: 6 },
    ],
    planeSplits: [{ layer: 2, net: 'GND', gap: { minX: 200, minY: 0, maxX: 260, maxY: 300 } }],
    referenceLayers: { 1: 2 },
  };
  assert.strictEqual(rv.checkSplitPlaneCrossing(board, { classify }).length, 0);
  const noData = rv.checkSplitPlaneCrossing({ segments: board.segments }, { classify });
  assert.strictEqual(noData.length, 1);
  assert.strictEqual(noData[0].evidence, 'UNMEASURED');
});

test('3 酸角阳性：锐角夹铜楔形抓出', () => {
  const board = { segments: [
    { net: 'SIG', layer: 1, x1: 0, y1: 0, x2: 300, y2: 0, width: 6 },
    { net: 'SIG', layer: 1, x1: 0, y1: 0, x2: 290, y2: 60, width: 6 },
  ], pads: [] };
  const f = rv.checkAcidTrap(board, {});
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].category, 'acidTrap');
  assert.ok(f[0].wedgeDeg < 50);
});

test('4 酸角阴性：135° 钝角拐弯不误报', () => {
  const board = { segments: [
    { net: 'SIG', layer: 1, x1: 0, y1: 0, x2: 300, y2: 0, width: 6 },
    { net: 'SIG', layer: 1, x1: 300, y1: 0, x2: 400, y2: 100, width: 6 },
    { net: 'SIG', layer: 1, x1: 400, y1: 100, x2: 400, y2: 300, width: 6 },
  ], pads: [] };
  assert.strictEqual(rv.checkAcidTrap(board, {}).length, 0);
});

test('5 爬电间隙阳性：48V 与 GND 焊盘间距不足抓出', () => {
  const board = {
    pads: [
      { comp: 'J1', padNumber: '1', net: 'VIN_48V', box: { minX: 0, minY: 0, maxX: 60, maxY: 60 } },
      { comp: 'J1', padNumber: '2', net: 'GND', box: { minX: 80, minY: 0, maxX: 140, maxY: 60 } },
    ],
    segments: [],
    netVoltages: { VIN_48V: 48, GND: 0 },
  };
  const f = rv.checkCreepageClearance(board, {});
  assert.ok(f.some((x) => x.category === 'creepageClearance' && x.severity === 'error' && x.gapMil === 20), JSON.stringify(f));
});

test('6 爬电间隙阴性：间距充足不误报；电压缺失标 UNMEASURED 不猜', () => {
  const board = {
    pads: [
      { comp: 'J1', padNumber: '1', net: 'VIN_48V', box: { minX: 0, minY: 0, maxX: 60, maxY: 60 } },
      { comp: 'J1', padNumber: '2', net: 'GND', box: { minX: 200, minY: 0, maxX: 260, maxY: 60 } },
    ],
    segments: [],
    netVoltages: { VIN_48V: 48, GND: 0 },
  };
  assert.strictEqual(rv.checkCreepageClearance(board, {}).length, 0);
  const missing = rv.checkCreepageClearance({ pads: board.pads, segments: [] }, {});
  assert.strictEqual(missing.length, 1);
  assert.strictEqual(missing[0].evidence, 'UNMEASURED');
  assert.ok(/不猜电压/.test(missing[0].message));
});

test('7 散热孔阳性：大散热焊盘过孔不足抓出', () => {
  const board = {
    components: [{ designator: 'U1', thermalPad: { net: 'GND', box: { minX: 0, minY: 0, maxX: 200, maxY: 200 } } }],
    vias: [{ net: 'GND', x: 50, y: 50 }, { net: 'GND', x: 150, y: 150 }],
    pads: [],
  };
  const f = rv.checkThermalViaDensity(board, {});
  assert.strictEqual(f.length, 1);
  assert.strictEqual(f[0].category, 'thermalViaDensity');
  assert.ok(f[0].requiredVias > f[0].viaCount);
});

test('8 散热孔阴性：过孔充足不误报；无散热数据标 UNMEASURED', () => {
  const vias = [];
  for (let x = 25; x <= 175; x += 50) for (let y = 25; y <= 175; y += 50) vias.push({ net: 'GND', x, y });
  const board = {
    components: [{ designator: 'U1', thermalPad: { net: 'GND', box: { minX: 0, minY: 0, maxX: 200, maxY: 200 } } }],
    vias, pads: [],
  };
  assert.strictEqual(rv.checkThermalViaDensity(board, {}).length, 0);
  const noData = rv.checkThermalViaDensity({ components: [], vias: [], pads: [] }, {});
  assert.strictEqual(noData[0].evidence, 'UNMEASURED');
});

test('9 阻抗突变阳性：线宽突变+参考层变化+焊盘下未挖空', () => {
  const board = {
    segments: [
      { net: 'CLK_50M', layer: 1, x1: 0, y1: 0, x2: 300, y2: 0, width: 6 },
      { net: 'CLK_50M', layer: 1, x1: 300, y1: 0, x2: 600, y2: 0, width: 16 },
      { net: 'CLK_50M', layer: 3, x1: 600, y1: 0, x2: 900, y2: 0, width: 6 },
      { net: 'USB_DP', layer: 1, x1: 0, y1: 500, x2: 600, y2: 500, width: 6 },
    ],
    pads: [{ comp: 'U9', padNumber: 'EP', net: 'GND', layerIds: [2], box: { minX: 250, minY: 450, maxX: 350, maxY: 550 } }],
    referenceLayers: { 1: 2, 3: 4 },
    antipads: [{ x: 0, y: 0, radius: 10, layer: 1 }],
  };
  const f = rv.checkImpedanceDiscontinuity(board, { classify });
  assert.ok(f.some((x) => x.subType === 'widthStep'), JSON.stringify(f));
  assert.ok(f.some((x) => x.subType === 'referenceLayerChange'));
  assert.ok(f.some((x) => x.subType === 'padAntipadMissing'));
});

test('10 阻抗突变阴性：等宽同参考层+有挖空不误报', () => {
  const board = {
    segments: [
      { net: 'CLK_50M', layer: 1, x1: 0, y1: 0, x2: 300, y2: 0, width: 6 },
      { net: 'CLK_50M', layer: 1, x1: 300, y1: 0, x2: 600, y2: 0, width: 7 },
      { net: 'USB_DP', layer: 1, x1: 0, y1: 500, x2: 600, y2: 500, width: 6 },
    ],
    pads: [{ comp: 'U9', padNumber: 'EP', net: 'GND', layerIds: [2], box: { minX: 250, minY: 450, maxX: 350, maxY: 550 } }],
    referenceLayers: { 1: 2 },
    antipads: [{ x: 300, y: 500, radius: 80, layer: 1 }],
  };
  assert.strictEqual(rv.checkImpedanceDiscontinuity(board, { classify }).length, 0);
});

test('11 检查总数 43 全包文档同步（SKILL/tools/skill.yaml/tools-reference/pcb_review）', () => {
  assert.strictEqual(rv.CHECKS_V58.length, 5);
  assert.deepStrictEqual(rv.CHECKS_V58.map((c) => c.index), [39, 40, 41, 42, 43]);
  const reviewSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'js', 'pcb_review.js'), 'utf8');
  const m = reviewSrc.match(/checks: \[([^\]]+)\]/);
  assert.ok(m, 'pcb_review DEFAULTS checks 应存在');
  const names = m[1].split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  assert.strictEqual(names.length, 43, 'DEFAULTS checks 应为 43 项，实际 ' + names.length);
  for (const c of rv.CHECKS_V58) assert.ok(names.includes(c.name), '缺新检查 ' + c.name);
  for (const rel of ['SKILL.md', 'tools.json', 'skill.yaml', 'references/tools-reference.md']) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(/43\s*项/.test(text), rel + ' 应同步 43 项');
    assert.ok(!/38\s*项审板|38\s*项体检|pcb_review\(38/.test(text), rel + ' 仍残留 38 项总数宣称');
  }
});

test('12 delivery 软门禁：阶梯价+扩展库换料费核算', () => {
  const r = soft.priceBomLines({
    boardQty: 100,
    smtChangeFeePerPart: 20,
    bomLines: [
      { mpn: 'R10K', qty: 10, priceTiers: [{ minQty: 1, unitPrice: 0.02 }, { minQty: 1000, unitPrice: 0.01 }] },
      { mpn: 'MCU-X', qty: 1, unitPrice: 5, extendedLibrary: true },
    ],
  });
  assert.strictEqual(r.status, 'PRICED');
  assert.strictEqual(r.lines[0].unitPrice, 0.01, '100板x10=1000 应命中阶梯价');
  assert.strictEqual(r.totalPerBoard, 5.1);
  assert.strictEqual(r.smtChangeFees, 20);
  const missing = soft.priceBomLines({ bomLines: [{ mpn: 'X', qty: 1 }] });
  assert.strictEqual(missing.status, 'UNMEASURED');
  assert.strictEqual(missing.totalPerBoard, null, '缺价不编总价');
});

test('13 delivery 软门禁：空白板 USB 首烧预警', () => {
  const risk = soft.firstFlashWarning({ components: [{ designator: 'U1', library: 'ESP32-WROOM' }] });
  assert.strictEqual(risk.status, 'FIRST_FLASH_RISK');
  const bridged = soft.firstFlashWarning({ components: [
    { designator: 'U1', library: 'ESP32-WROOM' }, { designator: 'U2', library: 'CH340C' },
  ] });
  assert.strictEqual(bridged.status, 'BRIDGE_PRESENT');
  assert.strictEqual(bridged.warning, null);
});

test('14 delivery 软门禁：接口线序/防反插清单 + 软门禁不改变交付判定', () => {
  const list = soft.interfaceChecklist({ interfaces: [
    { type: 'USB', name: 'J1' }, { type: 'UART', name: 'J2', keyed: false },
  ] });
  assert.ok(list.items.some((i) => /D\+ 与 D-/.test(i.check)));
  assert.ok(list.items.some((i) => i.status === 'WARNING' && /防反插/.test(i.check)));
  const res = runDeliveryCheck({
    softGates: true,
    components: [{ designator: 'U1', library: 'ESP32-WROOM' }],
    interfaces: [{ type: 'USB', name: 'J1' }],
  });
  assert.ok(res.softGates && res.softGates.firstFlash.status === 'FIRST_FLASH_RISK');
  assert.ok(res.findings.some((f) => f.category === 'deliverySoftGate'));
  assert.ok(res.findings.filter((f) => f.category === 'deliverySoftGate').every((f) => f.severity !== 'error'), '软门禁永不报 error');
});

(async () => {
  for (const t of tests) {
    try { await t.fn(); passed += 1; console.log('ok - ' + t.name); }
    catch (e) { console.error('FAIL - ' + t.name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
  }
  console.log('REVIEW V58: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
