#!/usr/bin/env node
// lceda-pro skill / v581_routing_audit.mock.js (v5.8.1 审查改良专项测试)
// 覆盖方向 1–4：差分耦合难板、BGA 端到端/0.8mm 密 pitch/电源孔占位、river 可选等长、
// push-and-shove/gloss 过孔/T 支点/焊盘断连对抗用例与电气连通图证明。
// 运行：node scripts/test/v581_routing_audit.mock.js
'use strict';

const assert = require('assert');
const path = require('path');
const { solve } = require(path.join(__dirname, '..', 'js', 'pcb_route_solve.js'));
const CE = require(path.join(__dirname, '..', 'lib', 'route_coupled_escape.js'));
const RG = require(path.join(__dirname, '..', 'lib', 'route_river_gloss.js'));
const G = require(path.join(__dirname, '..', 'lib', 'route_geom.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}

// --- 方向 1：差分耦合难板 ---

test('方向1：220mil 宽禁布 + 异网焊盘障碍 + 2800mil 长距离差分耦合绕障成功', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 3200, maxY: 1600 },
    pads: [
      { net: 'OBS1', x: 1000, y: 780, width: 40, height: 40, layer: 1, layerIds: [1] },
      { net: 'OBS2', x: 1800, y: 820, width: 40, height: 40, layer: 1, layerIds: [1] },
    ],
    lines: [], vias: [],
    keepouts: [{ minX: 1200, minY: 690, maxX: 1600, maxY: 910, layers: [1] }],
  };
  const r = CE.coupledDiffPair({
    id: 'DIFF_OBS', pNet: 'DP', nNet: 'DN', widthMil: 6, pitchMil: 20, layer: 1,
    pFrom: { x: 100, y: 790 }, nFrom: { x: 100, y: 810 },
    pTo: { x: 2900, y: 790 }, nTo: { x: 2900, y: 810 },
  }, ctx, { clearanceMil: 6 });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(r.report.spacing.maxDeviationPct <= 10);
  assert.ok(r.report.skewMil <= 20);
  assert.ok(r.report.spacing.coupledCoveragePct > 90);
  assert.ok(r.report.spacing.fullPairMinSpacingMil >= 12 - 0.01);
  // 独立校验每条走线与障碍零违规
  for (const rt of r.routes) {
    assert.strictEqual(G.polylineViolations(rt.points, rt, ctx, { clearanceMil: 6 }).length, 0);
  }
});

test('方向1：非对称错位引脚出口自动裁剪耦合起点，零回折违规且 skew<=20', () => {
  const ctx = { boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 1200 }, pads: [], lines: [], vias: [], keepouts: [] };
  const r = CE.coupledDiffPair({
    id: 'DIFF_ASYM', pNet: 'DP', nNet: 'DN', widthMil: 6, pitchMil: 20, layer: 1,
    pFrom: { x: 100, y: 490 }, nFrom: { x: 160, y: 530 },
    pTo: { x: 1500, y: 790 }, nTo: { x: 1460, y: 820 },
  }, ctx, { clearanceMil: 6 });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  assert.ok(r.report.spacing.maxDeviationPct <= 10);
  assert.ok(r.report.skewMil <= 20);
  assert.ok(r.report.spacing.coupledCoveragePct > 70);
});

// --- 方向 2：BGA 逃逸真实性 ---

test('方向2：0.8mm (31.5mil) 密 pitch 4×4 BGA 单通道居中逃逸 16/16（改前 10/16）', () => {
  const pads = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    pads.push({ net: 'D_' + r + '_' + c, x: 400 + c * 31.5, y: 300 + r * 31.5, width: 14, height: 14, layer: 1, layerIds: [1] });
  }
  const ctx = { boardBox: { minX: 0, minY: 0, maxX: 1200, maxY: 900 }, pads, lines: [], vias: [], keepouts: [] };
  const res = CE.bgaEscape({
    id: 'U2', pads, pitchMil: 31.5, padDiameterMil: 14, viaDiameterMil: 14, viaHoleMil: 6,
    escapeDirection: 'south', escapeLayers: [2, 3, 4], widthMil: 4, clearanceMil: 4,
  }, ctx, {});
  assert.strictEqual(res.ok, true, JSON.stringify(res.failed));
  assert.strictEqual(res.report.escaped, 16);
  assert.strictEqual(res.report.viaInPad.used, 0);
  assert.ok(res.report.channelUtilization && res.report.channelUtilization.viasPerInnerPad === 1);
});

test('方向2：BGA 3×4 逃逸后接普通求解器端到端布通至外部连接器 12/12', () => {
  const bgaPads = [], dstPads = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
    const net = 'SIG_' + r + '_' + c;
    bgaPads.push({ net, x: 400 + c * 40, y: 200 + r * 40, width: 18, height: 18, layer: 1, layerIds: [1], designator: 'U1', padNumber: r + '_' + c });
    const idx = r * 4 + c;
    dstPads.push({ net, x: 250 + idx * 50, y: 700, width: 20, height: 20, layer: 1, layerIds: [1, 2], designator: 'J1', padNumber: String(idx + 1) });
  }
  const allPads = bgaPads.concat(dstPads);
  const ctx = { boardBox: { minX: 0, minY: 0, maxX: 1200, maxY: 900 }, pads: allPads, lines: [], vias: [], keepouts: [] };
  const esc = CE.bgaEscape({ id: 'U1', pads: bgaPads, pitchMil: 40, escapeDirection: 'south', escapeLayers: [2, 3], widthMil: 5, clearanceMil: 4 }, ctx, {});
  assert.strictEqual(esc.report.escaped, 12);
  const existingLines = [];
  for (const rt of esc.routes) {
    for (let i = 1; i < rt.points.length; i++) {
      existingLines.push({ net: rt.net, layer: rt.layer, width: rt.widthMil, x1: rt.points[i - 1][0], y1: rt.points[i - 1][1], x2: rt.points[i][0], y2: rt.points[i][1] });
    }
  }
  const remNets = esc.report.perPad.map((p) => {
    const rt = esc.routes.filter((x) => x.net === p.net).slice(-1)[0];
    const tip = rt.points[rt.points.length - 1];
    const dst = dstPads.find((d) => d.net === p.net);
    return { net: p.net, widthMil: 5, from: { x: tip[0], y: tip[1], layer: rt.layer }, to: { x: dst.x, y: dst.y, layer: 1 } };
  });
  const r2 = solve({
    routeContext: { boardBox: ctx.boardBox, pads: allPads, lines: existingLines, vias: esc.vias, keepouts: [] },
    nets: remNets,
    options: { layers: [1, 2, 3], clearanceMil: 4, gridMil: 10 },
  });
  assert.strictEqual(r2.solved.length, 12, JSON.stringify(r2.failed));
  assert.strictEqual(r2.failed.length, 0);
});

test('方向2：逃逸通道被 4 个既有 GND 过孔占位时如实报告剩余失败脚，不放宽间距', () => {
  const bgaPads = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) {
    bgaPads.push({ net: 'B_' + r + '_' + c, x: 400 + c * 40, y: 300 + r * 40, width: 18, height: 18, layer: 1, layerIds: [1] });
  }
  const blockVias = [420, 460, 500, 540].map((x) => ({ net: 'GND', x, y: 480, diameterMil: 20, holeMil: 10 }));
  const ctx = { boardBox: { minX: 0, minY: 0, maxX: 1200, maxY: 900 }, pads: bgaPads, lines: [], vias: blockVias, keepouts: [] };
  const res = CE.bgaEscape({ id: 'U1', pads: bgaPads, pitchMil: 40, escapeDirection: 'south', escapeLayers: [2, 3], widthMil: 5, clearanceMil: 4 }, ctx, {});
  assert.strictEqual(res.report.escaped, 23);
  assert.strictEqual(res.failed.length, 7);
  // 已逃逸的 23 条全部与 GND 过孔保持合法间距
  for (const rt of res.routes) {
    assert.strictEqual(G.polylineViolations(rt.points, rt, ctx, { clearanceMil: 4 }).length, 0);
  }
});

// --- 方向 3：river 等长能力 ---

test('方向3：river 可选 equalizeLength:true 将 16 DQ 散布从 92.784mil 压至 ≤10mil 且零违规', () => {
  const nets = [];
  for (let i = 0; i < 16; i++) {
    nets.push({ net: 'SD_DQ' + i, from: { x: 150, y: 150 + i * 40 }, to: { x: 1700, y: 150 + i * 40 }, widthMil: 6 });
  }
  const ctx = { boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 900 }, pads: [], lines: [], vias: [], keepouts: [] };
  const defRes = RG.riverRoute({ id: 'SD_DQ', nets, pitchMil: 24, widthMil: 6, layer: 1 }, ctx, { clearanceMil: 6 });
  assert.ok(defRes.report.lengthSpread.deltaMil > 90);
  const eqRes = RG.riverRoute({ id: 'SD_DQ', nets, pitchMil: 24, widthMil: 6, layer: 1, equalizeLength: true, targetDeltaMil: 20 }, ctx, { clearanceMil: 6 });
  assert.strictEqual(eqRes.ok, true, JSON.stringify(eqRes));
  assert.ok(eqRes.report.lengthSpread.deltaMil <= 10, 'eq delta ' + eqRes.report.lengthSpread.deltaMil);
  assert.strictEqual(eqRes.report.lengthSpread.withinTarget, true);
  assert.ok(eqRes.report.equalization.bumpsInserted > 0);
  // 独立全组 clearance 复检
  for (let i = 0; i < eqRes.routes.length; i++) {
    const others = eqRes.routes.filter((_, j) => j !== i);
    const v = G.polylineViolations(eqRes.routes[i].points, eqRes.routes[i], Object.assign({}, ctx, { routes: others }), { clearanceMil: 6 });
    assert.strictEqual(v.length, 0, 'net ' + eqRes.routes[i].net + ' violations ' + JSON.stringify(v));
  }
});

// --- 方向 4：push-and-shove / gloss 连通性对抗用例 ---

test('方向4对抗1：中间顶点有同网过孔时 gloss 严禁切角跳过（改前脱孔且假报 unchanged=true）', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
    pads: [], lines: [],
    vias: [{ net: 'A', x: 300, y: 100, diameterMil: 20, holeMil: 10 }],
    keepouts: [],
  };
  const input = [{ net: 'A', layer: 1, widthMil: 6, points: [[100, 100], [300, 100], [320, 120], [320, 320]] }];
  const res = RG.glossRoutes(input, ctx, { clearanceMil: 6 });
  // (300,100) 必须仍在线上
  const onTrace = res.routes[0].points.some((p) => p[0] === 300 && p[1] === 100);
  assert.strictEqual(onTrace, true, 'via vertex was removed: ' + JSON.stringify(res.routes[0].points));
  assert.ok(res.report.pinnedVerticesProtected > 0);
  assert.strictEqual(res.report.connectivity.graphUnchanged, true);
  assert.strictEqual(res.report.connectivity.unchanged, true);
});

test('方向4对抗2：中间顶点有同网 T 形支线时 gloss 严禁切角断开 T 支点', () => {
  const ctx = { boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, pads: [], lines: [], vias: [], keepouts: [] };
  const input = [
    { net: 'A', layer: 1, widthMil: 6, points: [[100, 100], [300, 100], [320, 120], [320, 320]] },
    { net: 'A', layer: 1, widthMil: 6, points: [[300, 100], [500, 100]] },
  ];
  const res = RG.glossRoutes(input, ctx, { clearanceMil: 6 });
  assert.ok(res.routes[0].points.some((p) => p[0] === 300 && p[1] === 100));
  assert.strictEqual(res.report.connectivity.graphUnchanged, true);
  assert.strictEqual(res.report.connectivity.unchanged, true);
});

test('方向4对抗3：被推线段端点钉在同网过孔上时 push-and-shove 严禁平移脱离过孔', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
    pads: [], lines: [],
    vias: [{ net: 'B', x: 210, y: 200, diameterMil: 20, holeMil: 10 }],
    keepouts: [],
  };
  const input = [
    { net: 'A', layer: 1, widthMil: 6, points: [[100, 100], [300, 100], [320, 120], [320, 320]] },
    { net: 'B', layer: 1, widthMil: 6, points: [[210, 120], [210, 200], [300, 200], [300, 280]] },
  ];
  const res = RG.glossRoutes(input, ctx, { clearanceMil: 6, pushAndShove: true });
  // B 的内段端点 (210,200) 钉在同网过孔上，不得被推离
  assert.strictEqual(res.report.shoves.length, 0);
  assert.ok(res.routes[1].points.some((p) => p[0] === 210 && p[1] === 200));
  assert.strictEqual(res.report.connectivity.graphUnchanged, true);
});

test('方向4对抗4：直接验证 electricalConnectivityOf 能抓出人为脱孔断连（即使端点哈希不变）', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 },
    pads: [], lines: [],
    vias: [{ net: 'A', x: 300, y: 100, diameterMil: 20, holeMil: 10 }],
    keepouts: [],
  };
  const before = [{ net: 'A', layer: 1, widthMil: 6, points: [[100, 100], [300, 100], [320, 120], [320, 320]] }];
  const broken = [{ net: 'A', layer: 1, widthMil: 6, points: [[100, 100], [320, 320]] }];
  // 旧端点哈希无法区分 before 与 broken
  assert.deepStrictEqual(RG.terminalsOf(before), RG.terminalsOf(broken));
  // 新电气连通图立即抓出签名变化与孤立过孔
  const gBefore = RG.electricalConnectivityOf(before, ctx);
  const gBroken = RG.electricalConnectivityOf(broken, ctx);
  assert.notStrictEqual(gBefore.hash, gBroken.hash);
  assert.strictEqual(gBefore.disconnectedAnchors.length, 0);
  assert.strictEqual(gBroken.disconnectedAnchors.length, 1);
});

console.log(passed + ' tests passed');
if (process.exitCode) console.error('SOME TESTS FAILED');
