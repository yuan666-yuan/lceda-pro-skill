// v59_stage7_impedance_lvs_spice.mock.js — v5.9 阶段 7：嘉立创阻抗桥接 + Gerber 轻量 LVS + SPICE 真跑探针
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const jlcBridge = require(path.join(ROOT, 'scripts', 'lib', 'jlc_impedance_bridge.js'));
const calc = require(path.join(ROOT, 'scripts', 'js', 'pcb_calc.js'));
const coupled = require(path.join(ROOT, 'scripts', 'lib', 'route_coupled_escape.js'));
const reviewV58 = require(path.join(ROOT, 'scripts', 'lib', 'review_checks_v58.js'));
const gerberLvs = require(path.join(ROOT, 'scripts', 'lib', 'gerber_lvs.js'));
const bridgeResult = require(path.join(ROOT, 'scripts', 'lib', 'bridge_result.js'));

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    failed++;
    console.error('FAIL - ' + name + ': ' + (e && e.stack || e));
  }
}

// 模拟一份按嘉立创官方阻抗计算神器/层压结构库手工查卡回填的 JSON（仅用于离线单元测试）
const SAMPLE_BACKFILL = {
  stackupCode: 'JLC04161H-3313',
  plan: '叠构方案一',
  material: '南亚 NP-155F',
  sourceTool: '嘉立创官方阻抗计算神器 & 层压结构库',
  sourceUrl: 'https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew',
  fetchedDate: '2026-12-24',
  outerCuOz: 1.0,
  outerFinishedCuMil: 1.6,
  innerFinishedCuMil: 0.6,
  solderMaskDk: 3.8,
  targets: [
    { kind: 'singleEnded', targetOhm: 50, layer: 1, traceWidthMil: 6.8, referenceLayers: [2], tolerancePct: 10 },
    { kind: 'differential', targetOhm: 90, layer: 1, traceWidthMil: 5.5, gapMil: 6.5, referenceLayers: [2], tolerancePct: 10 },
    { kind: 'differential', targetOhm: 100, layer: 1, traceWidthMil: 4.8, gapMil: 7.2, referenceLayers: [2], tolerancePct: 10 },
  ],
};

// =========================================================================
// Part A: 嘉立创官方阻抗桥接（5 项）
// =========================================================================

test('S7-1 rules/jlc-stackups.json：22/22 全部标注官方来源与口径，未验证蒸馏残留 = 0', () => {
  const cat = jlcBridge.loadStackupCatalog();
  assert.strictEqual(cat.schema, 'lceda-pro/jlc-stackups/v2-official-bridge');
  assert.strictEqual(cat.officialTool.publicApiAvailable, false);
  assert.strictEqual(cat.officialTool.calculatorUrl, 'https://tools.jlc.com/jlcTools/index.html#/impedanceCalculatenew');
  assert.strictEqual(cat.officialTool.stackupLibraryUrl, 'https://tools.jlc.com/jlcTools/#/impedanceDefaultTemplate');
  assert.strictEqual(cat.officialTool.usageGuideUrl, 'https://www.jlc.com/portal/q7i37381.html');
  assert.strictEqual(cat.officialTool.designGuideUrl, 'https://wiki.lceda.cn/zh-hans/design-production/pcb-design/knowledge-point/impedance-calculation.html');
  assert.strictEqual(cat.officialTool.officialRules.outerFinishedCuMil, 1.6);
  assert.strictEqual(cat.officialTool.officialRules.solderMaskDk, 3.8);
  assert.strictEqual(cat.officialTool.officialRules.defaultMaterial4to8Layer, '南亚 NP-155F');
  assert.strictEqual(cat.officialTool.officialRules.preferredPlan, '叠构方案一');

  assert.strictEqual(cat.stackups.length, 22);
  const unverifiedDistilled = cat.stackups.filter((s) => !s.bridgeSource || !s.bridgeSource.tool || !s.bridgeSource.url || !s.bridgeSource.params || !s.bridgeSource.fetchedDate || !s.bridgeSource.status);
  assert.strictEqual(unverifiedDistilled.length, 0, '未标注来源状态的叠层必须为 0');
  for (const s of cat.stackups) {
    assert.ok(/^https:\/\/(tools\.jlc\.com|www\.jlc\.com|wiki\.lceda\.cn)/.test(s.bridgeSource.url), s.code + ' 须挂官方链接');
    assert.strictEqual(s.solderMaskDk, 3.8, s.code + ' 防焊 DK 应为 3.8');
    if (s.outerCuOz === 1.0) assert.strictEqual(s.outerFinishedCuMil, 1.6, s.code + ' 1oz 外层成品铜厚固定 1.6mil');
  }
});

test('S7-2 jlc_impedance_bridge：有效回填校验通过，非法链接/越界阻值/缺线距全部拦截', () => {
  const okVal = jlcBridge.validateBackfillRecord(SAMPLE_BACKFILL);
  assert.strictEqual(okVal.ok, true, okVal.errors.join(';'));
  assert.strictEqual(okVal.status, 'VERIFIED_BACKFILL');
  assert.strictEqual(okVal.warnings.length, 0);
  assert.strictEqual(okVal.resolvedTargets.length, 3);

  const res90 = jlcBridge.resolveImpedanceTarget(SAMPLE_BACKFILL, { kind: 'differential', targetOhm: 90, layer: 1 });
  assert.strictEqual(res90.ok, true);
  assert.strictEqual(res90.target.traceWidthMil, 5.5);
  assert.strictEqual(res90.target.gapMil, 6.5);
  assert.strictEqual(res90.target.pitchMil, 12);

  // 非法回填拦截
  const badUrl = jlcBridge.validateBackfillRecord(Object.assign({}, SAMPLE_BACKFILL, { sourceUrl: 'https://example.com/fake' }));
  assert.strictEqual(badUrl.ok, false);
  const badRange = jlcBridge.validateBackfillRecord(Object.assign({}, SAMPLE_BACKFILL, {
    targets: [{ kind: 'singleEnded', targetOhm: 120, layer: 1, traceWidthMil: 5 }],
  }));
  assert.strictEqual(badRange.ok, false, '单线 120Ω 超出官方 20-90Ω 范围须拒绝');
  const badDiffNoGap = jlcBridge.validateBackfillRecord(Object.assign({}, SAMPLE_BACKFILL, {
    targets: [{ kind: 'differential', targetOhm: 90, layer: 1, traceWidthMil: 5 }],
  }));
  assert.strictEqual(badDiffNoGap.ok, false, '差分缺 gapMil 须拒绝');

  // 口径偏差提醒（1oz 外层成品铜厚非 1.6mil、防焊 DK 非 3.8）
  const warnVal = jlcBridge.validateBackfillRecord(Object.assign({}, SAMPLE_BACKFILL, {
    outerFinishedCuMil: 1.4, solderMaskDk: 4.2,
  }));
  assert.strictEqual(warnVal.ok, true);
  assert.strictEqual(warnVal.warnings.length, 2);
});

test('S7-3 下游① pcb_calc.js：stackups/zdiff 携带官方口径且 bridge 命令解析回填线宽线距', () => {
  const st = calc.runCalc(['stackups', '--layers', '4']).out;
  assert.strictEqual(st.count, 10);
  assert.strictEqual(st.stackups[0].outerFinishedCuMil, 1.6);
  assert.strictEqual(st.stackups[0].solderMaskDk, 3.8);
  assert.ok(st.stackups[0].bridgeSource && st.stackups[0].bridgeSource.status === 'BRIDGE_SEED_PENDING_WEB_BACKFILL');
  assert.strictEqual(st.officialTool.publicApiAvailable, false);

  const br = calc.cmdBridge({ bridgeRecord: SAMPLE_BACKFILL, kind: 'differential', target: 90, layer: 1 });
  assert.strictEqual(br.validation.ok, true);
  assert.strictEqual(br.resolved.ok, true);
  assert.strictEqual(br.resolved.target.traceWidthMil, 5.5);
  assert.strictEqual(br.resolved.target.gapMil, 6.5);
  assert.strictEqual(br.resolved.target.pitchMil, 12);

  const zd = calc.cmdZdiff({ stackup: 'JLC04161H-3313', w: 0.14, s: 0.165, bridgeRecord: SAMPLE_BACKFILL, target: 90 });
  assert.strictEqual(zd.stackup.outerFinishedCuMil, 1.6);
  assert.strictEqual(zd.bridgeTarget.ok, true);
  assert.strictEqual(zd.bridgeTarget.target.pitchMil, 12);
});

test('S7-4 下游② route_coupled_escape.js：coupledDiffPair 消费官方桥接目标并拒绝非法回填', () => {
  const ctx = {
    pads: [
      { net: 'USB_DP', x: 100, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
      { net: 'USB_DP', x: 500, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
      { net: 'USB_DM', x: 100, y: 130, width: 20, height: 20, layer: 1, layerIds: [1] },
      { net: 'USB_DM', x: 500, y: 130, width: 20, height: 20, layer: 1, layerIds: [1] },
    ],
    lines: [], vias: [], keepouts: [],
    boardBox: { minX: 0, maxX: 600, minY: 0, maxY: 300 },
  };
  const okPair = coupled.coupledDiffPair({
    id: 'USB_DIFF', pNet: 'USB_DP', nNet: 'USB_DM', layer: 1,
    targetDiffOhm: 90, impedanceBridge: SAMPLE_BACKFILL,
  }, ctx, { clearanceMil: 5 });
  assert.strictEqual(okPair.ok, true, okPair.reason || 'coupledDiffPair 应采用桥接线宽/中心距成功');
  assert.strictEqual(okPair.report.widthMil, 5.5);
  assert.strictEqual(okPair.report.pitchMil, 12);
  assert.ok(okPair.report.impedanceBridge && okPair.report.impedanceBridge.stackupCode === 'JLC04161H-3313');
  assert.strictEqual(okPair.report.impedanceBridge.gapMil, 6.5);

  const badPair = coupled.coupledDiffPair({
    id: 'USB_BAD', pNet: 'USB_DP', nNet: 'USB_DM', layer: 1,
    targetDiffOhm: 90, impedanceBridge: { stackupCode: 'BAD', sourceUrl: 'http://fake', fetchedDate: 'bad', targets: [] },
  }, ctx, { clearanceMil: 5 });
  assert.strictEqual(badPair.ok, false);
  assert.strictEqual(badPair.code, 'COUPLED_IMPEDANCE_BRIDGE_INVALID');
});

test('S7-5 下游③ review_checks_v58.js：审板阻抗判定按桥接目标线宽核对（合标通过 / 偏离报警 / 无效回填报警）', () => {
  const boardGood = {
    netClasses: { USB_DP: 'diffPair', CLK_50: 'highSpeed' },
    netTargetOhms: { USB_DP: 90, CLK_50: 50 },
    impedanceBridge: SAMPLE_BACKFILL,
    segments: [
      { net: 'USB_DP', layer: 1, x1: 0, y1: 0, x2: 200, y2: 0, width: 5.5 },
      { net: 'CLK_50', layer: 1, x1: 0, y1: 50, x2: 200, y2: 50, width: 6.8 },
    ],
  };
  const fGood = reviewV58.checkImpedanceDiscontinuity(boardGood);
  assert.strictEqual(fGood.filter((f) => f.subType === 'bridgeTargetMismatch' || f.subType === 'bridgeInvalid').length, 0);

  const boardBad = {
    netClasses: { USB_DP: 'diffPair', CLK_50: 'highSpeed' },
    netTargetOhms: { USB_DP: 90, CLK_50: 50 },
    impedanceBridge: SAMPLE_BACKFILL,
    segments: [
      { net: 'USB_DP', layer: 1, x1: 0, y1: 0, x2: 200, y2: 0, width: 10.0 }, // 偏差 +81.8%
      { net: 'CLK_50', layer: 1, x1: 0, y1: 50, x2: 200, y2: 50, width: 6.8 },
    ],
  };
  const fBad = reviewV58.checkImpedanceDiscontinuity(boardBad);
  const mismatches = fBad.filter((f) => f.subType === 'bridgeTargetMismatch');
  assert.strictEqual(mismatches.length, 1);
  assert.strictEqual(mismatches[0].net, 'USB_DP');
  assert.strictEqual(mismatches[0].expectedWidthMil, 5.5);
  assert.strictEqual(mismatches[0].actualWidthMil, 10);

  const fInv = reviewV58.checkImpedanceDiscontinuity({
    netClasses: { USB_DP: 'diffPair' },
    impedanceBridge: { stackupCode: '', sourceUrl: 'http://nope', fetchedDate: 'invalid', targets: [] },
    segments: [{ net: 'USB_DP', layer: 1, x1: 0, y1: 0, x2: 200, y2: 0, width: 5.5 }],
  });
  assert.strictEqual(fInv.filter((f) => f.subType === 'bridgeInvalid').length, 1);
});

// =========================================================================
// Part B: Gerber 轻量 LVS（6 项，满足 >=6 项且含故意断铜/短铜）
// =========================================================================

// 辅助：坐标 mil -> 2.4 英寸 Gerber 整数字符串（100mil = 0.1000in -> 1000）
function gXY(xMil, yMil) {
  return 'X' + Math.round(xMil * 10) + 'Y' + Math.round(yMil * 10);
}
function makeGerber(bodyLines) {
  return [
    '%FSLAX24Y24*%',
    '%MOIN*%',
    '%ADD10C,0.0100*%', // 10mil 走线
    '%ADD11C,0.0400*%', // 40mil 圆焊盘/过孔盘
    '%ADD12R,0.0400X0.0400*%', // 40x40mil 方焊盘
    ...bodyLines,
    'M02*',
  ].join('\n');
}
function makeDrill(holes) {
  return [
    'M48',
    'INCH',
    'T1C0.0120', // 12mil 钻孔
    '%',
    'T1',
    ...holes.map(([x, y]) => gXY(x, y)),
    'M30',
  ].join('\n');
}

const BASE_NETLIST = {
  pads: [
    { ref: 'U1.1', net: 'NET_A', xMil: 100, yMil: 100, layer: 1 },
    { ref: 'U2.1', net: 'NET_A', xMil: 400, yMil: 100, layer: 2 }, // 经 (250,100) 过孔换到 Bottom
    { ref: 'U1.2', net: 'NET_B', xMil: 100, yMil: 250, layer: 1 },
    { ref: 'U2.2', net: 'NET_B', xMil: 400, yMil: 250, layer: 1 },
  ],
};

test('S7-6 Gerber LVS #1：完整双面板（Top+Bottom+Excellon 过孔桥接）连通性通过', () => {
  const top = makeGerber([
    'D11*', gXY(100, 100) + 'D03*', gXY(250, 100) + 'D03*',
    'D12*', gXY(100, 250) + 'D03*', gXY(400, 250) + 'D03*',
    'D10*',
    gXY(100, 100) + 'D02*', gXY(250, 100) + 'D01*',
    gXY(100, 250) + 'D02*', gXY(400, 250) + 'D01*',
  ]);
  const bot = makeGerber([
    'D11*', gXY(250, 100) + 'D03*', gXY(400, 100) + 'D03*',
    'D10*',
    gXY(250, 100) + 'D02*', gXY(400, 100) + 'D01*',
  ]);
  const drill = makeDrill([[250, 100]]);
  const res = gerberLvs.runGerberLvs({
    gerberLayers: [{ layer: 1, text: top }, { layer: 2, text: bot }],
    drillText: drill,
    netlist: BASE_NETLIST,
  });
  assert.strictEqual(res.ok, true, JSON.stringify(res.opens.concat(res.shorts, res.unmappedPads)));
  assert.strictEqual(res.summary.opens, 0);
  assert.strictEqual(res.summary.shorts, 0);
  assert.strictEqual(res.summary.unmappedPads, 0);
  assert.strictEqual(res.summary.drillHoles, 1);
});

test('S7-7 Gerber LVS #2：故意断铜（NET_A 缺过孔钻孔 + NET_B 中段断开）全部检出 opens', () => {
  const top = makeGerber([
    'D11*', gXY(100, 100) + 'D03*', gXY(250, 100) + 'D03*',
    'D12*', gXY(100, 250) + 'D03*', gXY(400, 250) + 'D03*',
    'D10*',
    gXY(100, 100) + 'D02*', gXY(250, 100) + 'D01*',
    // NET_B 在 x=200 到 x=300 之间故意断开 100mil
    gXY(100, 250) + 'D02*', gXY(200, 250) + 'D01*',
    gXY(300, 250) + 'D02*', gXY(400, 250) + 'D01*',
  ]);
  const bot = makeGerber([
    'D11*', gXY(250, 100) + 'D03*', gXY(400, 100) + 'D03*',
    'D10*', gXY(250, 100) + 'D02*', gXY(400, 100) + 'D01*',
  ]);
  // 故意不给过孔钻孔 → NET_A 上下层断铜
  const res = gerberLvs.runGerberLvs({
    gerberLayers: [{ layer: 1, text: top }, { layer: 2, text: bot }],
    drillText: '',
    netlist: BASE_NETLIST,
  });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.opens.length, 2, '应同时检出 NET_A 与 NET_B 两处断铜');
  const openNets = res.opens.map((o) => o.net).sort();
  assert.deepStrictEqual(openNets, ['NET_A', 'NET_B']);
});

test('S7-8 Gerber LVS #3：故意短铜（Top 走线将 NET_A 与 NET_B 搭桥）检出 shorts', () => {
  const top = makeGerber([
    'D11*', gXY(100, 100) + 'D03*', gXY(250, 100) + 'D03*',
    'D12*', gXY(100, 250) + 'D03*', gXY(400, 250) + 'D03*',
    'D10*',
    gXY(100, 100) + 'D02*', gXY(250, 100) + 'D01*',
    gXY(100, 250) + 'D02*', gXY(400, 250) + 'D01*',
    // 故意搭桥短路
    gXY(180, 100) + 'D02*', gXY(180, 250) + 'D01*',
  ]);
  const bot = makeGerber([
    'D11*', gXY(250, 100) + 'D03*', gXY(400, 100) + 'D03*',
    'D10*', gXY(250, 100) + 'D02*', gXY(400, 100) + 'D01*',
  ]);
  const res = gerberLvs.runGerberLvs({
    gerberLayers: [{ layer: 1, text: top }, { layer: 2, text: bot }],
    drillText: makeDrill([[250, 100]]),
    netlist: BASE_NETLIST,
  });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.shorts.length, 1);
  assert.deepStrictEqual(res.shorts[0].nets, ['NET_A', 'NET_B']);
});

test('S7-9 Gerber LVS #4：G36/G37 铺铜多边形误连异网，检出多边形短路', () => {
  const top = makeGerber([
    'D11*', gXY(100, 100) + 'D03*', gXY(250, 100) + 'D03*',
    'D12*', gXY(100, 250) + 'D03*', gXY(400, 250) + 'D03*',
    'D10*',
    gXY(100, 100) + 'D02*', gXY(250, 100) + 'D01*',
    gXY(100, 250) + 'D02*', gXY(400, 250) + 'D01*',
    // 一块跨过 NET_A 与 NET_B 的铺铜多边形
    'G36*',
    gXY(150, 90) + 'D02*', gXY(200, 90) + 'D01*', gXY(200, 260) + 'D01*', gXY(150, 260) + 'D01*', gXY(150, 90) + 'D01*',
    'G37*',
  ]);
  const bot = makeGerber([
    'D11*', gXY(250, 100) + 'D03*', gXY(400, 100) + 'D03*',
    'D10*', gXY(250, 100) + 'D02*', gXY(400, 100) + 'D01*',
  ]);
  const res = gerberLvs.runGerberLvs({
    gerberLayers: [{ layer: 1, text: top }, { layer: 2, text: bot }],
    drillText: makeDrill([[250, 100]]),
    netlist: BASE_NETLIST,
  });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.shorts.length, 1);
  assert.deepStrictEqual(res.shorts[0].nets, ['NET_A', 'NET_B']);
});

test('S7-10 Gerber LVS #5：漏焊盘铜皮（unmappedPads）检出并归入断铜清单', () => {
  const top = makeGerber([
    'D11*', gXY(100, 100) + 'D03*', gXY(250, 100) + 'D03*',
    'D12*', gXY(100, 250) + 'D03*', // 故意漏掉 (400, 250) 焊盘且走线只到 300
    'D10*',
    gXY(100, 100) + 'D02*', gXY(250, 100) + 'D01*',
    gXY(100, 250) + 'D02*', gXY(300, 250) + 'D01*',
  ]);
  const bot = makeGerber([
    'D11*', gXY(250, 100) + 'D03*', gXY(400, 100) + 'D03*',
    'D10*', gXY(250, 100) + 'D02*', gXY(400, 100) + 'D01*',
  ]);
  const res = gerberLvs.runGerberLvs({
    gerberLayers: [{ layer: 1, text: top }, { layer: 2, text: bot }],
    drillText: makeDrill([[250, 100]]),
    netlist: BASE_NETLIST,
  });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.unmappedPads.length, 1);
  assert.strictEqual(res.unmappedPads[0].ref, 'U2.2');
  assert.strictEqual(res.opens.length, 1);
  assert.strictEqual(res.opens[0].net, 'NET_B');
});

test('S7-11 Gerber LVS #6：孤立铜皮识别 + 轻量 LVS 边界免责声明不冒充完整商业 LVS', () => {
  const top = makeGerber([
    'D11*', gXY(100, 100) + 'D03*', gXY(250, 100) + 'D03*',
    'D12*', gXY(100, 250) + 'D03*', gXY(400, 250) + 'D03*',
    'D10*',
    gXY(100, 100) + 'D02*', gXY(250, 100) + 'D01*',
    gXY(100, 250) + 'D02*', gXY(400, 250) + 'D01*',
    // 一块完全未接网的孤立焊盘
    'D11*', gXY(600, 600) + 'D03*',
  ]);
  const bot = makeGerber([
    'D11*', gXY(250, 100) + 'D03*', gXY(400, 100) + 'D03*',
    'D10*', gXY(250, 100) + 'D02*', gXY(400, 100) + 'D01*',
  ]);
  const res = gerberLvs.runGerberLvs({
    gerberLayers: [{ layer: 1, text: top }, { layer: 2, text: bot }],
    drillText: makeDrill([[250, 100]]),
    netlist: BASE_NETLIST,
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.floatingDomains.length, 1);
  assert.strictEqual(res.scope, 'lightweight-copper-connectivity-only');
  assert.ok(res.disclaimer.includes('不冒充完整商业 LVS'));
});

// =========================================================================
// Part C: SPICE 桥接真跑探测与门禁校验（2 项，绝不用 mock 冒充真跑）
// =========================================================================

test('S7-12 SPICE 合成电路 deck 静态语法与 SHA-256 锚定通过（证据口径仍为 UNMEASURED）', () => {
  const deckPath = path.join(ROOT, 'examples', 'spice-rc-lowpass-v59.cir');
  assert.ok(fs.existsSync(deckPath), '缺少 examples/spice-rc-lowpass-v59.cir');
  const deckText = fs.readFileSync(deckPath, 'utf8');
  const chk = bridgeResult.checkSpiceDeckStatic(deckText);
  assert.strictEqual(chk.ok, true, chk.errors.join(';'));
  assert.strictEqual(chk.evidence, 'UNMEASURED');
  const hash = bridgeResult.sha256Hex(deckText);
  assert.ok(/^sha256:[0-9a-f]{64}$/.test(hash));
});

test('S7-13 SPICE 真跑环境探测：无仿真器时诚实标 UNMEASURED 且拒绝伪造 PASS', () => {
  const deckPath = path.join(ROOT, 'examples', 'spice-rc-lowpass-v59.cir');
  const deckText = fs.readFileSync(deckPath, 'utf8');
  const deckHash = bridgeResult.sha256Hex(deckText);

  const probe = spawnSync('ngspice', ['-v'], { encoding: 'utf8', timeout: 5000 });
  const hasNgspice = !probe.error && probe.status === 0;
  if (hasNgspice) {
    // 宿主机有真 ngspice：真跑并校验输出
    const run = spawnSync('ngspice', ['-b', deckPath], { encoding: 'utf8', timeout: 15000 });
    const log = String(run.stdout || '') + '\n' + String(run.stderr || '');
    const hits = bridgeResult.scanConvergenceFailures(log);
    assert.strictEqual(run.status, 0, 'ngspice 真跑退出码非 0: ' + log.slice(0, 300));
    assert.strictEqual(hits.length, 0, 'ngspice 日志命中收敛失败');
    console.log('  [SPICE-REAL-RUN] ngspice detected & executed, exit=0, convergenceHits=0');
  } else {
    // 宿主机无 ngspice：严禁 mock 冒充真跑；校验门必须把合成/缺失仿真器记录压回 UNMEASURED 并拒绝伪造 PASS
    const forged = bridgeResult.validateSpiceResult({
      kind: 'spice',
      status: 'PASS',
      evidenceClass: 'synthetic-example',
      simulator: { name: 'ngspice', version: 'not-installed' },
      exitCode: 0,
      deckHash,
      logText: 'No real simulator executed',
      assertions: [{ id: 'dc_out', expected: 3.3, actual: 3.3, toleranceAbs: 0.05 }],
      modelSources: [{ designator: 'R1', source: 'estimated', modelRef: 'ideal-R', note: 'ideal' }],
    }, { deckText });
    assert.strictEqual(forged.verdict, 'UNMEASURED', '无真跑证据不得放行 PASS');
    assert.strictEqual(forged.valid, false, '伪造 status=PASS 必须判 valid=false');
    console.log('  [SPICE-PROBE] ngspice not installed on host -> honestly UNMEASURED (forged PASS blocked)');
  }
});

if (failed > 0) {
  console.error('STAGE 7 TESTS FAILED: ' + passed + '/' + (passed + failed));
  process.exit(1);
}
console.log('ALL ' + passed + ' V5.9 STAGE 7 TESTS PASSED');
