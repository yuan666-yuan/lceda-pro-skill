#!/usr/bin/env node
// lceda-pro skill / v58_river_gloss.mock.js (v5.8 stage 9 lower)
// River routing + push-and-shove/gloss 离线测试（合成几何，不是实机验证）。
// 运行：node scripts/test/v58_river_gloss.mock.js
'use strict';

const assert = require('assert');
const path = require('path');
const { solve } = require(path.join(__dirname, '..', 'js', 'pcb_route_solve.js'));
const RG = require(path.join(__dirname, '..', 'lib', 'route_river_gloss.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}
function ctx(extra) {
  return Object.assign({
    boardBox: { minX: 0, minY: 0, maxX: 2200, maxY: 1200 },
    pads: [], lines: [], vias: [], keepouts: [],
  }, extra || {});
}
function riverGroup(n, pitchMil) {
  const nets = [];
  for (let i = 0; i < n; i++) {
    nets.push({ net: 'SD_DQ' + i, from: { x: 150, y: 150 + i * 40 },
      to: { x: 1700, y: 150 + i * 40 }, widthMil: 6 });
  }
  return { id: 'SD_DQ', nets, pitchMil: pitchMil || 24, widthMil: 6, layer: 1 };
}
// 独立端点多重集（不调用被测模块）
function terminals(routes) {
  return routes.map((rt) => {
    const a = rt.points[0], b = rt.points[rt.points.length - 1];
    const ka = a[0] + ',' + a[1], kb = b[0] + ',' + b[1];
    return rt.net + '@' + rt.layer + ':' + (ka < kb ? ka + '|' + kb : kb + '|' + ka);
  }).sort();
}
function segSegDist(a, b, c, d) {
  const pt = (px, py, p, q) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - p[0]) * dx + (py - p[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (p[0] + t * dx), py - (p[1] + t * dy));
  };
  return Math.min(pt(a[0], a[1], c, d), pt(b[0], b[1], c, d), pt(c[0], c[1], a, b), pt(d[0], d[1], a, b));
}

test('allowRiverRouting 默认关：整组 manualRequired，零候选', () => {
  const group = riverGroup(4);
  const r = solve({ routeContext: ctx(), nets: group.nets.map((n) => ({ net: n.net })),
    riverGroups: [group], options: {} });
  assert.strictEqual(r.routes.length, 0);
  assert.strictEqual(r.manualRequired.length, 4);
  assert.strictEqual(r.riverReport.allowRiverRouting, false);
});

test('河道等距：主干段组内中心距恒为 pitchMil', () => {
  const res = RG.riverRoute(riverGroup(16, 24), ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, true, JSON.stringify(res));
  assert.strictEqual(res.routes.length, 16);
  // 主干段 = 每条线最长的水平段；其 y 坐标排序后相邻差应恒为 24
  const trunkYs = res.routes.map((rt) => {
    let best = null, bestLen = 0;
    for (let i = 1; i < rt.points.length; i++) {
      const a = rt.points[i - 1], b = rt.points[i];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (a[1] === b[1] && len > bestLen) { bestLen = len; best = a[1]; }
    }
    return best;
  }).sort((a, b) => a - b);
  for (let i = 1; i < trunkYs.length; i++) {
    assert.ok(Math.abs(trunkYs[i] - trunkYs[i - 1] - 24) < 0.01,
      'trunk spacing ' + (trunkYs[i] - trunkYs[i - 1]));
  }
});

test('组内长度散布报告：delta=max-min、stddev、顺序齐全', () => {
  const res = RG.riverRoute(riverGroup(16, 24), ctx(), { clearanceMil: 6 });
  const spread = res.report.lengthSpread;
  assert.strictEqual(spread.lengths.length, 16);
  assert.ok(Math.abs(spread.deltaMil - (spread.maxMil - spread.minMil)) < 0.01);
  assert.ok(spread.stddevMil > 0);
  assert.strictEqual(res.report.order.length, 16);
  assert.strictEqual(res.report.evidence, 'UNMEASURED');
});

test('目标散布不达标时如实报 withinTarget=false，不冒充等长', () => {
  const group = Object.assign(riverGroup(16, 24), { targetDeltaMil: 20 });
  const res = RG.riverRoute(group, ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, true);
  assert.ok(res.report.lengthSpread.deltaMil > 20);
  assert.strictEqual(res.report.lengthSpread.withinTarget, false);
});

test('源/目标顺序冲突整组拒绝，零候选', () => {
  const nets = [];
  for (let i = 0; i < 4; i++) {
    nets.push({ net: 'R' + i, from: { x: 150, y: 150 + i * 40 },
      to: { x: 1700, y: 150 + (3 - i) * 40 }, widthMil: 6 });
  }
  const res = RG.riverRoute({ id: 'R', nets, pitchMil: 24, widthMil: 6, layer: 1 }, ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'RIVER_ORDER_CONFLICT');
  assert.strictEqual(res.routes.length, 0);
});

test('河道 pitch 小于线宽+净距整组拒绝', () => {
  const res = RG.riverRoute(riverGroup(4, 10), ctx(), { clearanceMil: 6 });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'RIVER_PITCH_TOO_SMALL');
});

const foldRoute = () => [{ net: 'A', layer: 1, widthMil: 6,
  points: [[100, 100], [300, 100], [320, 120], [320, 320]] }];

test('gloss 消除可压缩小折线：顶点减少、总长缩短', () => {
  const res = RG.glossRoutes(foldRoute(), ctx(), { clearanceMil: 6 });
  assert.deepStrictEqual(res.routes[0].points, [[100, 100], [320, 320]]);
  assert.ok(res.report.lengthAfterMil < res.report.lengthBeforeMil);
  assert.ok(res.report.verticesAfter < res.report.verticesBefore);
  assert.strictEqual(res.report.clearanceViolationsAfter, 0);
});

test('收光连通性不变：端点多重集独立复算逐项相同', () => {
  const input = foldRoute().concat([{ net: 'B', layer: 2, widthMil: 6,
    points: [[100, 500], [300, 500], [320, 520], [320, 720]] }]);
  const before = terminals(input);
  const res = RG.glossRoutes(input, ctx(), { clearanceMil: 6, pushAndShove: true });
  assert.deepStrictEqual(terminals(res.routes), before);
  assert.strictEqual(res.report.connectivity.unchanged, true);
  assert.strictEqual(res.report.connectivity.hashBefore, res.report.connectivity.hashAfter);
  assert.strictEqual(res.routes.length, input.length);
  // 入参不被改动
  assert.deepStrictEqual(input[0].points, [[100, 100], [300, 100], [320, 120], [320, 320]]);
});

test('push-and-shove：挡路段整段平移让位后收光，间距不违规', () => {
  const input = foldRoute().concat([{ net: 'B', layer: 1, widthMil: 6,
    points: [[210, 120], [210, 200], [300, 200], [300, 280]] }]);
  const res = RG.glossRoutes(input, ctx(), { clearanceMil: 6, pushAndShove: true });
  assert.deepStrictEqual(res.routes[0].points, [[100, 100], [320, 320]]);
  assert.strictEqual(res.report.shoves.length, 1);
  assert.strictEqual(res.report.shoves[0].net, 'B');
  assert.ok(res.report.shoves[0].shoveMil > 0 && res.report.shoves[0].shoveMil <= 25);
  // 独立复查：收光线与被推线段间距 >= 线宽+净距口径 (6+6)/2+6=12
  const b = res.routes[1];
  for (let i = 1; i < b.points.length; i++) {
    const d = segSegDist([100, 100], [320, 320], b.points[i - 1], b.points[i]);
    assert.ok(d >= 12 - 0.01, 'spacing after shove ' + d);
  }
  assert.strictEqual(res.report.clearanceViolationsAfter, 0);
  assert.deepStrictEqual(terminals(res.routes), terminals(input));
});

test('push 关闭时不推挤：挡路则放弃收光，原候选保持', () => {
  const input = foldRoute().concat([{ net: 'B', layer: 1, widthMil: 6,
    points: [[210, 120], [210, 200], [300, 200], [300, 280]] }]);
  const res = RG.glossRoutes(input, ctx(), { clearanceMil: 6, pushAndShove: false });
  assert.strictEqual(res.report.shortcuts, 0);
  assert.deepStrictEqual(res.routes[0].points, input[0].points);
  assert.deepStrictEqual(res.routes[1].points, input[1].points);
});

test('禁布挡住直连段时 gloss 不硬收光、不违反禁布', () => {
  const blocked = ctx({ keepouts: [{ minX: 180, minY: 180, maxX: 240, maxY: 240, layers: [1] }] });
  const res = RG.glossRoutes(foldRoute(), blocked, { clearanceMil: 6, pushAndShove: true });
  assert.strictEqual(res.report.shortcuts, 0);
  assert.deepStrictEqual(res.routes[0].points, foldRoute()[0].points);
  assert.strictEqual(res.report.clearanceViolationsAfter, 0);
});

test('solve 钩子 gloss：普通网候选收光并附连通性报告', () => {
  const r = solve({ routeContext: ctx(),
    nets: [{ net: 'SIG1', from: { x: 100, y: 100 }, to: { x: 900, y: 100 }, widthMil: 6 }],
    options: { gloss: true, pushAndShove: true } });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  assert.ok(r.glossReport);
  assert.strictEqual(r.glossReport.connectivity.unchanged, true);
  assert.strictEqual(r.glossReport.clearanceViolationsAfter, 0);
});

test('无第 9 段字段时 solve 输出形状不变（无新增报告字段）', () => {
  const r = solve({ routeContext: ctx(),
    nets: [{ net: 'SIG1', from: { x: 100, y: 100 }, to: { x: 900, y: 100 }, widthMil: 6 }],
    options: {} });
  assert.strictEqual(r.ok, true);
  assert.ok(!('glossReport' in r) && !('coupledDiffReport' in r) &&
    !('bgaEscapeReport' in r) && !('riverReport' in r));
});

console.log(passed + ' tests passed');
if (process.exitCode) console.error('SOME TESTS FAILED');
