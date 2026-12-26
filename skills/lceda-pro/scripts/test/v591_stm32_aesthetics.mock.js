// v591_stm32_aesthetics.mock.js — v5.9.1 STM32 0.5mm 密脚与布线工整度改良专项测试
// 运行：node scripts/test/v591_stm32_aesthetics.mock.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve } = require('../js/pcb_route_solve.js');
const RP = require('../lib/route_postprocess.js');
const rb = require('./route_benchmark.js');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    console.error('FAIL - ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
}

function bottomRatioOf(routes) {
  let top = 0, bot = 0;
  for (const r of routes || []) {
    const pts = r.points || [];
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (Number(r.layer) === 1) top += len;
    else if (Number(r.layer) === 2) bot += len;
  }
  return (top + bot) > 0 ? bot / (top + bot) : 0;
}

const emptyObs = { pads: [], lines: [], vias: [], keepouts: [], boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, routes: [] };

// 1. 平行微错位（0.707mil 45° 台阶）策略 M3b：焊盘内安全直线入盘，消去多余拐角与微短桩
test('1. 平行微错位 M3b：0.707mil 台阶落入 60mil 焊盘内时自动直线入盘，0 微短桩且减少 2 拐角', () => {
  const routes = [
    { net: 'PB0', layer: 1, widthMil: 6, points: [[276.73, 499.5], [256.73, 499.5], [256.23, 500], [250, 500]] },
  ];
  const pads = [
    { net: 'PB0', x: 250, y: 500, width: 60, height: 60, layer: 1, layerIds: [1, 2] },
  ];
  const vias = [{ net: 'PB0', x: 276.73, y: 499.5, holeMil: 12, diameterMil: 20 }];
  const pp = RP.postprocessNet('PB0', routes, vias, pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.microStubs.length, 0);
  assert.strictEqual(pp.audit.illegalAngles.length, 0);
  assert.strictEqual(pp.routes[0].points.length, 2, '应合并为单段直线入盘：' + JSON.stringify(pp.routes[0].points));
  assert.strictEqual(pp.connectivity.after.allPadsInOneComponent, true);
});

// 2. 平行微错位 M3c：两端点均被过孔锁定时，展宽为标准 ≥1.5mil 45° S-jog 且精确端点不变
test('2. 平行微错位 M3c：两端点被过孔锁定时展宽为标准 45° S-jog，精确端点与连通性不变', () => {
  const routes = [
    { net: 'PB1', layer: 1, widthMil: 6, points: [[300, 499.5], [270, 499.5], [269.5, 500], [250, 500]] },
  ];
  const vias = [
    { net: 'PB1', x: 300, y: 499.5, holeMil: 12, diameterMil: 20 },
    { net: 'PB1', x: 250, y: 500, holeMil: 12, diameterMil: 20 },
  ];
  const pp = RP.postprocessNet('PB1', routes, vias, [], emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.microStubs.length, 0);
  assert.strictEqual(pp.audit.illegalAngles.length, 0);
  const pts = pp.routes[0].points;
  assert.deepStrictEqual(pts[0], [300, 499.5]);
  assert.deepStrictEqual(pts[pts.length - 1], [250, 500]);
  assert.strictEqual(pp.connectivity.unchanged, true);
});

// 3. 平行微错位 M3a：前段带非平行转折时直接平移对齐拉直
test('3. 平行微错位 M3a：前段带 45° 转折时直接平移拉直，0 微短桩且减少拐弯', () => {
  const routes = [
    { net: 'PB2', layer: 1, widthMil: 6, points: [[350, 449.5], [300, 499.5], [270, 499.5], [269.5, 500], [220, 500]] },
  ];
  const pads = [
    { net: 'PB2', x: 350, y: 449.5, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'PB2', x: 220, y: 500, width: 20, height: 20, layer: 1, layerIds: [1] },
  ];
  const pp = RP.postprocessNet('PB2', routes, [], pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.microStubs.length, 0);
  assert.strictEqual(pp.routes[0].points.length, 3, '应直接拉直为 3 点折线：' + JSON.stringify(pp.routes[0].points));
  assert.strictEqual(pp.connectivity.after.allPadsInOneComponent, true);
});

// 4. 2 层板 layers=[2,1] 时主层仍锁 Layer 1（顶层），不再反转顶/底层护地惩罚
test('4. 2 层板 layers=[2,1] 不反转顶/底层主从关系（顶层仍主导）', () => {
  const pads = [], nets = [];
  for (let i = 0; i < 6; i++) {
    const net = 'L2P' + i;
    nets.push({ net, widthMil: 6 });
    pads.push({ designator: 'U1', padNumber: String(i + 1), net, x: 100, y: 120 + i * 40, width: 20, height: 20, layer: 1, layerIds: [1] });
    pads.push({ designator: 'J1', padNumber: String(i + 1), net, x: 500, y: 120 + i * 40, width: 24, height: 24, layer: 1, layerIds: [1, 2] });
  }
  const res = solve({
    routeContext: { boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 450 }, pads, lines: [], vias: [], keepouts: [] },
    nets,
    options: { layers: [2, 1], clearanceMil: 6, returnViaSuggestions: false },
  });
  assert.strictEqual(res.solved.length, 6, JSON.stringify(res.failed));
  assert.strictEqual(res.vias.length, 0, '顶层畅通时不得因 layers=[2,1] 往底层打孔');
  assert.strictEqual(bottomRatioOf(res.routes), 0);
});

// 5. dense-qfp-v58 & dense-realistic-v58：保持 >=50/52 布通、0 违规，且底层占比从 ~75-79% 压回 <=30%
test('5. dense-qfp-v58 与 dense-realistic-v58：>=50/52 布通、0 违规、底层占比 <=30%', () => {
  for (const brd of [rb.buildV58DenseQfp(), rb.buildV58DenseRealistic()]) {
    const inp = JSON.parse(JSON.stringify(brd.input));
    const res = solve(inp);
    const val = rb.validateResult(res, inp);
    const bot = bottomRatioOf(res.routes);
    assert.ok(res.solved.length >= 50, brd.id + ' 应至少布通 50/52，实际 ' + res.solved.length);
    assert.strictEqual(val.angle, 0);
    assert.strictEqual(val.turn, 0);
    assert.strictEqual(val.connectivity, 0);
    assert.strictEqual(val.padClearance, 0);
    assert.strictEqual(val.viaClearance, 0);
    assert.ok(bot <= 0.30, brd.id + ' 底层占比应 <=30%（v5.9.0 为 75~79%），实际 ' + (bot * 100).toFixed(1) + '%');
  }
});

// 6. STM32 LQFP48 0.5mm (19.685mil) 密脚 2 层模拟：0 MICRO_STUB、0 escapeFailed、0 viaClearance 违规、底层 <=25%
test('6. STM32 LQFP48 0.5mm 脚距 2 层模拟：0 MICRO_STUB、0 escapeFailed、0 违规、布通 >=18/24', () => {
  const cx = 1000, cy = 1000, pitch = 19.685;
  const pads = [], padExits = [], nets = [];
  for (let i = 0; i < 12; i++) {
    const net = 'PA' + i, px = +(cx + 160).toFixed(2), py = +(cy - 5.5 * pitch + i * pitch).toFixed(2);
    pads.push({ designator: 'U1', padNumber: String(i + 1), net, x: px, y: py, width: 55, height: 11.8, layer: 1, layerIds: [1] });
    padExits.push({ designator: 'U1', padNumber: String(i + 1), net, layer: 1, axis: 'H', exitX: +(px + 35.5).toFixed(2), exitY: py });
    pads.push({ designator: 'H1', padNumber: String(i + 1), net, x: 1750, y: 500 + (11 - i) * 100, width: 60, height: 60, layer: 1, layerIds: [1, 2] });
    nets.push(net);
  }
  for (let i = 0; i < 12; i++) {
    const net = 'PB' + i, px = +(cx - 5.5 * pitch + i * pitch).toFixed(2), py = +(cy - 160).toFixed(2);
    pads.push({ designator: 'U1', padNumber: String(13 + i), net, x: px, y: py, width: 11.8, height: 55, layer: 1, layerIds: [1] });
    padExits.push({ designator: 'U1', padNumber: String(13 + i), net, layer: 1, axis: 'V', exitX: px, exitY: +(py - 35.5).toFixed(2) });
    pads.push({ designator: 'H2', padNumber: String(i + 1), net, x: 250, y: 500 + i * 100, width: 60, height: 60, layer: 1, layerIds: [1, 2] });
    nets.push(net);
  }
  const inp = {
    routeContext: { boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 2000 }, pads, padExits, lines: [], vias: [], keepouts: [] },
    nets,
    options: { layers: [1, 2], clearanceMil: 6, defaultWidthMil: 6, returnViaSuggestions: false },
  };
  const res = solve(inp);
  const val = rb.validateResult(res, inp);
  const bot = bottomRatioOf(res.routes);
  assert.ok(res.solved.length >= 18, 'STM32 LQFP48 应至少布通 18/24（v5.9.0 为 13/24），实际 ' + res.solved.length);
  assert.strictEqual(res.failed.filter((f) => f.code === 'MICRO_STUB').length, 0, '不应再出现 MICRO_STUB 误杀');
  assert.strictEqual(res.failed.filter((f) => f.code === 'escapeFailed').length, 0, '不应再出现相邻过孔堵死 escapeFailed');
  assert.strictEqual(val.viaClearance, 0);
  assert.strictEqual(val.padClearance, 0);
  assert.strictEqual(val.angle, 0);
  assert.strictEqual(val.connectivity, 0);
  assert.ok(bot <= 0.25, 'STM32 2 层板底层占比应 <=25%，实际 ' + (bot * 100).toFixed(1) + '%');
});

// 7. 精确连续几何 escapeSegmentClear：真碰撞异网禁布时仍严格报 escapeFailed
test('7. escapeSegmentClear 严格拦截真穿禁布区的逃逸段（不放宽规则）', () => {
  const res = solve({
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
      pads: [
        { designator: 'U1', padNumber: '1', net: 'SIG1', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
        { designator: 'J1', padNumber: '1', net: 'SIG1', x: 450, y: 200, width: 24, height: 24, layer: 1, layerIds: [1] },
      ],
      padExits: [{ designator: 'U1', padNumber: '1', net: 'SIG1', layer: 1, exitX: 160, exitY: 200 }],
      lines: [], vias: [],
      keepouts: [{ minX: 125, minY: 185, maxX: 145, maxY: 215, layers: [1] }],
    },
    nets: ['SIG1'],
    options: { layers: [1, 2], clearanceMil: 6, returnViaSuggestions: false },
  });
  assert.strictEqual(res.solved.length, 0);
  assert.strictEqual(res.failed.length, 1);
  assert.strictEqual(res.failed[0].code, 'escapeFailed');
});

// 8. 默认 design-profile*.json 锁定 allowIcRotation=false 与 compactnessMil=0.06
test('8. 默认 design-profile*.json 锁定 allowIcRotation=false 与 compactnessMil=0.06', () => {
  for (const rel of ['rules/design-profile.json', 'rules/design-profile-4layer.json']) {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    assert.strictEqual(p.placement.allowIcRotation, false, rel + ' 应默认锁定 allowIcRotation=false');
    assert.strictEqual(p.placement.costWeights.compactnessMil, 0.06, rel + ' 应设 compactnessMil=0.06');
  }
});

if (process.exitCode) console.error('V5.9.1 TESTS FAILED');
else console.log('ALL ' + passed + ' V5.9.1 STM32 & AESTHETICS TESTS PASSED');
