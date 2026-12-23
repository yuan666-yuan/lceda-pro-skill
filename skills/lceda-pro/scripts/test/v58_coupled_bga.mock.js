#!/usr/bin/env node
// lceda-pro skill / v58_coupled_bga.mock.js (v5.8 stage 9 upper)
// 差分耦合布线 + BGA 多排逃逸离线测试（合成几何，不是实机验证）。
// 运行：node scripts/test/v58_coupled_bga.mock.js
'use strict';

const assert = require('assert');
const path = require('path');
const { solve } = require(path.join(__dirname, '..', 'js', 'pcb_route_solve.js'));
const CE = require(path.join(__dirname, '..', 'lib', 'route_coupled_escape.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}
function ctx(extra) {
  return Object.assign({
    boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 1800 },
    pads: [], lines: [], vias: [], keepouts: [],
  }, extra || {});
}
const usbPair = {
  id: 'USB', pNet: 'USB_DP', nNet: 'USB_DM', widthMil: 6, pitchMil: 20, layer: 1,
  pFrom: { x: 100, y: 490 }, nFrom: { x: 100, y: 510 },
  pTo: { x: 1500, y: 790 }, nTo: { x: 1500, y: 810 },
  centerWaypoints: [[800, 500], [1100, 800]],
};
// 独立间距复测：沿 P 线采样量到 N 线距离（不调用被测模块的测量函数）
function independentSpacing(pPts, nPts) {
  const distPtSeg = (px, py, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
  };
  const vals = [];
  for (let i = 1; i < pPts.length; i++) {
    const a = pPts[i - 1], b = pPts[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 0.25; s <= 0.75; s += 0.25) {
      const x = a[0] + (b[0] - a[0]) * s, y = a[1] + (b[1] - a[1]) * s;
      let d = Infinity;
      for (let j = 1; j < nPts.length; j++) d = Math.min(d, distPtSeg(x, y, nPts[j - 1], nPts[j]));
      vals.push(d);
    }
    void len;
  }
  return vals;
}

test('allowCoupledDiff 默认关：差分对进 manualRequired，零候选', () => {
  const r = solve({ routeContext: ctx(), nets: [{ net: 'USB_DP' }, { net: 'USB_DM' }],
    diffPairs: [usbPair], options: {} });
  assert.strictEqual(r.routes.length, 0);
  assert.deepStrictEqual(r.manualRequired.map((m) => m.net).sort(), ['USB_DM', 'USB_DP']);
  assert.strictEqual(r.coupledDiffReport.allowCoupledDiff, false);
  assert.strictEqual(r.ok, false);
});

test('差分恒定间距：偏差 ≤10%、对内长度差 ≤20mil（合成口径）', () => {
  const r = solve({ routeContext: ctx(), nets: [{ net: 'USB_DP' }, { net: 'USB_DM' }],
    diffPairs: [usbPair], options: { allowCoupledDiff: true } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  const pair = r.coupledDiffReport.pairs[0];
  assert.ok(pair.spacing.maxDeviationPct <= 10, 'spacing deviation ' + pair.spacing.maxDeviationPct);
  assert.ok(pair.skewMil <= 20, 'skew ' + pair.skewMil);
  assert.strictEqual(pair.spacing.measuredOn, 'coupledSegmentsExcludingFanoutAndPhaseBump');
  const p = r.routes.find((x) => x.net === 'USB_DP'), n = r.routes.find((x) => x.net === 'USB_DM');
  for (const d of independentSpacing(p.points, n.points)) {
    assert.ok(Math.abs(d - 20) / 20 <= 0.10, 'independent spacing ' + d);
  }
});

test('相位匹配：同向双弯 skew>20 时短线凸包补长到 ≤20mil', () => {
  const res = CE.coupledDiffPair({
    id: 'PH', pNet: 'CLK_P', nNet: 'CLK_N', widthMil: 6, pitchMil: 30, layer: 1,
    pFrom: { x: 200, y: 285 }, nFrom: { x: 200, y: 315 },
    pTo: { x: 1215, y: 1300 }, nTo: { x: 1185, y: 1300 },
    centerWaypoints: [[900, 300], [1200, 600]],
  }, ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, true, JSON.stringify(res));
  assert.ok(res.report.phaseMatch.beforeSkewMil > 20, 'before ' + res.report.phaseMatch.beforeSkewMil);
  assert.strictEqual(res.report.phaseMatch.applied, true);
  assert.ok(res.report.skewMil <= 20, 'after skew ' + res.report.skewMil);
  assert.ok(res.report.spacing.maxDeviationPct <= 10);
});

test('同层对称：两线同层、零过孔、端点精确落在给定端点', () => {
  const res = CE.coupledDiffPair(usbPair, ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.routes[0].layer, res.routes[1].layer);
  assert.strictEqual(res.vias.length, 0);
  assert.deepStrictEqual(res.routes[0].points[0], [100, 490]);
  assert.deepStrictEqual(res.routes[0].points[res.routes[0].points.length - 1], [1500, 790]);
  assert.deepStrictEqual(res.routes[1].points[0], [100, 510]);
});

test('中心距小于线宽+净距时整对拒绝，不硬挤', () => {
  const res = CE.coupledDiffPair(Object.assign({}, usbPair, { pitchMil: 10 }), ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'COUPLED_PITCH_TOO_SMALL');
});

test('禁布挡死中心线时整对失败且零候选（不放宽间距绕行）', () => {
  const blocked = ctx({ keepouts: [{ minX: 0, minY: 400, maxX: 2000, maxY: 900, layers: [1, 2] }] });
  const res = CE.coupledDiffPair(Object.assign({}, usbPair, { centerWaypoints: undefined }), blocked, { clearanceMil: 6 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'COUPLED_NO_LEGAL_PATH');
  assert.ok(!res.routes || res.routes.length === 0);
});

test('跨层端点拒绝并标同层限制（不冒充跨层耦合）', () => {
  const res = CE.coupledDiffPair(Object.assign({}, usbPair,
    { pTo: { x: 1500, y: 790, layer: 2 } }), ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'COUPLED_LAYER_MISMATCH');
});

function bgaPads(rows, cols, pitch, ox, oy) {
  const pads = [];
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    pads.push({ net: 'B_' + row + '_' + col, x: ox + col * pitch, y: oy + row * pitch,
      width: 18, height: 18, designator: 'U1', padNumber: row + '_' + col });
  }
  return pads;
}
function bgaCtx(pads) {
  return { boardBox: { minX: 0, minY: 0, maxX: 1400, maxY: 1100 },
    pads: pads.map((p) => Object.assign({}, p, { layer: 1, layerIds: [1] })),
    lines: [], vias: [], keepouts: [] };
}

test('BGA ≥3 排逃逸：7×7 最近边全逃逸，排深达 3', () => {
  const pads = bgaPads(7, 7, 40, 400, 300);
  const res = CE.bgaEscape({ id: 'U1', pads, pitchMil: 40, escapeLayers: [2, 3, 4],
    widthMil: 5, clearanceMil: 4 }, bgaCtx(pads), {});
  assert.strictEqual(res.ok, true, JSON.stringify(res.failed.slice(0, 3)));
  assert.strictEqual(res.report.escaped, 49);
  assert.ok(res.report.maxRing >= 3, 'maxRing ' + res.report.maxRing);
  assert.strictEqual(res.report.byRing['3'].escaped, res.report.byRing['3'].total);
});

test('BGA 向南 5 排逃逸：dog-bone 孔不在焊盘中心，盘中孔零使用', () => {
  const pads = bgaPads(5, 8, 40, 400, 300);
  const res = CE.bgaEscape({ id: 'U1', pads, pitchMil: 40, escapeDirection: 'south',
    escapeLayers: [2, 3, 4], widthMil: 5, clearanceMil: 4 }, bgaCtx(pads), {});
  assert.strictEqual(res.ok, true, JSON.stringify(res.failed.slice(0, 3)));
  assert.strictEqual(res.report.escaped, 40);
  assert.strictEqual(res.report.viaInPad.allowed, false);
  assert.strictEqual(res.report.viaInPad.used, 0);
  const padCenters = new Set(pads.map((p) => p.x + ',' + p.y));
  for (const v of res.vias) assert.ok(!padCenters.has(v.x + ',' + v.y), 'via in pad center ' + v.net);
  assert.strictEqual(res.warnings.length, 0);
});

test('盘中孔默认关：密 pitch dog-bone 不下时失败报因，不擅自盘中孔', () => {
  const pads = bgaPads(3, 3, 24, 400, 300);
  const res = CE.bgaEscape({ id: 'T', pads, pitchMil: 24, escapeDirection: 'south',
    escapeLayers: [2, 3], widthMil: 5, clearanceMil: 4 }, bgaCtx(pads), {});
  assert.strictEqual(res.ok, false);
  assert.ok(res.failed.length > 0);
  assert.ok(/盘中孔默认关/.test(res.failed[0].reason), res.failed[0].reason);
  assert.strictEqual(res.report.viaInPad.used, 0);
});

test('盘中孔显式开启：工艺成本警告必报，且只作兜底救回失败脚', () => {
  const pads = bgaPads(3, 3, 24, 400, 300);
  const res = CE.bgaEscape({ id: 'T', pads, pitchMil: 24, escapeDirection: 'south',
    escapeLayers: [2, 3], widthMil: 5, clearanceMil: 4, allowViaInPad: true }, bgaCtx(pads), {});
  assert.strictEqual(res.ok, true, JSON.stringify(res.failed));
  assert.ok(res.warnings.some((w) => /树脂塞孔/.test(w) && /成本/.test(w)), JSON.stringify(res.warnings));
  assert.ok(res.report.viaInPad.used > 0);
  assert.ok(res.report.viaInPad.warning && /UNMEASURED/.test(res.report.viaInPad.warning));
});

test('盘中孔开启但 dog-bone 可行时优先 dog-bone，警告仍报', () => {
  const pads = bgaPads(5, 8, 40, 400, 300);
  const res = CE.bgaEscape({ id: 'U1', pads, pitchMil: 40, escapeDirection: 'south',
    escapeLayers: [2, 3, 4], widthMil: 5, clearanceMil: 4, allowViaInPad: true }, bgaCtx(pads), {});
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.report.viaInPad.used, 0);
  assert.ok(res.warnings.some((w) => /盘中孔/.test(w)));
});

test('BGA 通道口径报告：通道宽与同层穿行需求如实给出', () => {
  const pads = bgaPads(5, 8, 40, 400, 300);
  const res = CE.bgaEscape({ id: 'U1', pads, pitchMil: 40, escapeDirection: 'south',
    escapeLayers: [2, 3, 4], widthMil: 5, clearanceMil: 4 }, bgaCtx(pads), {});
  assert.strictEqual(res.report.channel.channelWidthMil, 22);
  assert.strictEqual(res.report.channel.requiredForSameLayerPassMil, 13);
  assert.strictEqual(res.report.channel.fitsSameLayerChannel, true);
  assert.strictEqual(res.report.evidence, 'UNMEASURED');
});

console.log(passed + ' tests passed');
if (process.exitCode) console.error('SOME TESTS FAILED');
