// highspeed_bus.mock.js — v3.7 高速总线：离线检查 + 求解器 busGroup 测试（node 直接跑）
// 运行：node scripts/test/highspeed_bus.mock.js
// 8 项：等长超限 / 差分对内差超限 / busGroup 整组布通且等长达标 / 蛇形减小长度差 /
//        绕不下明说失败 / 时钟默认不被算法布 / 差分对成对+间距 / 时钟网三类检查。
'use strict';
const assert = require('assert');
const { solve } = require('../js/pcb_route_solve.js');
const hs = require('../js/highspeed_check.js');
const bench = require('./route_benchmark.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}
function is45(rt) {
  for (let i = 1; i < rt.points.length; i++) {
    const dx = rt.points[i][0] - rt.points[i - 1][0], dy = rt.points[i][1] - rt.points[i - 1][1];
    assert.ok(dx === 0 || dy === 0 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.01, '应为水平/垂直/45°段，实际 ' + dx + ',' + dy);
  }
  return true;
}

test('v3.7 等长超限：busLength ERROR 并列出最长/最短网（含过孔折算，阈值可配）', () => {
  const data = {
    segments: [
      { net: 'DQ0', layer: 1, x1: 100, y1: 100, x2: 1100, y2: 100, width: 6 },
      { net: 'DQ1', layer: 1, x1: 100, y1: 140, x2: 1400, y2: 140, width: 6 },
    ],
    vias: [],
    busGroups: [{ id: 'DQ', nets: ['DQ0', 'DQ1'] }],
  };
  const out = hs.runHighSpeedChecks(data);
  assert.strictEqual(out.findings.length, 1, JSON.stringify(out.findings));
  const f = out.findings[0];
  assert.strictEqual(f.category, 'busLength');
  assert.strictEqual(f.severity, 'error');
  assert.strictEqual(f.maxNet, 'DQ1');
  assert.strictEqual(f.minNet, 'DQ0');
  assert.strictEqual(f.maxDeltaMil, 300);
  assert.strictEqual(f.thresholdMil, 200);
  assert.ok(/最长.*DQ1.*最短.*DQ0/.test(f.message), 'message 应列最长/最短网：' + f.message);
  assert.strictEqual(out.metrics.busGroups[0].maxDeltaMil, 300);

  // 阈值可配：400 → 300 不超限，不再报 ERROR
  const out2 = hs.runHighSpeedChecks(Object.assign({}, data, { options: { busMaxLengthDeltaMil: 400 } }));
  assert.strictEqual(out2.findings.length, 0);

  // 过孔折算可配（默认 20mil/孔）：给 DQ0 加 1 孔 → 差 300 → 280
  const out3 = hs.runHighSpeedChecks(Object.assign({}, data, { vias: [{ net: 'DQ0', x: 500, y: 100, diameter: 20 }] }));
  assert.strictEqual(out3.metrics.busGroups[0].maxDeltaMil, 280);
  // 把每孔折算调成 0 → 回到 300（证明 viaLengthMil 可配置）
  const out4 = hs.runHighSpeedChecks(Object.assign({}, data, {
    vias: [{ net: 'DQ0', x: 500, y: 100, diameter: 20 }], options: { viaLengthMil: 0 },
  }));
  assert.strictEqual(out4.metrics.busGroups[0].maxDeltaMil, 300);
});

test('v3.7 差分对内差超限：默认阈值 20mil → diffPairHighSpeed ERROR', () => {
  const data = {
    segments: [
      { net: 'CLK_P', layer: 1, x1: 0, y1: 0, x2: 1000, y2: 0, width: 6 },
      { net: 'CLK_N', layer: 1, x1: 0, y1: 10, x2: 1030, y2: 10, width: 6 },
    ],
    diffPairs: [{ name: 'CLK', pNet: 'CLK_P', nNet: 'CLK_N', pitchMil: 10 }],
  };
  const out = hs.runHighSpeedChecks(data);
  const f = out.findings.find((x) => x.category === 'diffPairHighSpeed' && x.subType === 'lengthSkew');
  assert.ok(f, '应报 lengthSkew: ' + JSON.stringify(out.findings));
  assert.strictEqual(f.severity, 'error');
  assert.strictEqual(f.skewMil, 30);
  assert.strictEqual(f.thresholdMil, 20);
  assert.strictEqual(out.metrics.diffPairs[0].withinSkew, false);
  assert.strictEqual(out.metrics.diffPairs[0].avgSpacingMil, 10);
  assert.strictEqual(out.metrics.diffPairs[0].spacingJumps, 0);

  // 阈值调大 → 不报长度差
  const out2 = hs.runHighSpeedChecks(Object.assign({}, data, { options: { diffPairMaxSkewMil: 40 } }));
  assert.strictEqual(out2.findings.filter((x) => x.subType === 'lengthSkew').length, 0);

  // 间距突变 / 平均间距也能报 ERROR（在此前数据上把 N 中段抬高 20mil）
  const jumpData = {
    segments: [
      { net: 'P', layer: 1, x1: 0, y1: 0, x2: 500, y2: 0, width: 6 },
      { net: 'N', layer: 1, x1: 0, y1: 10, x2: 250, y2: 10, width: 6 },
      { net: 'N', layer: 1, x1: 250, y1: 10, x2: 250, y2: 40, width: 6 },
      { net: 'N', layer: 1, x1: 250, y1: 40, x2: 500, y2: 40, width: 6 },
    ],
    diffPairs: [{ name: 'P/N', pNet: 'P', nNet: 'N', pitchMil: 10, spacingJumpMil: 5, maxSpacingJumps: 0 }],
  };
  const jout = hs.runHighSpeedChecks(jumpData);
  assert.ok(jout.metrics.diffPairs[0].spacingJumps >= 1, '应量到间距突变');
  assert.ok(jout.findings.some((x) => x.subType === 'spacingJump'), '突变超限应报 ERROR');
  assert.ok(jout.findings.some((x) => x.subType === 'averageSpacing'), '平均间距超限应报 ERROR');
});

test('v3.7 busGroup：SDRAM 4 层板整组布通（26/26），组内长度差达标', () => {
  const bd = bench.buildSdram4Layer();
  const r = solve(bd.input);
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  assert.strictEqual(r.solved.length, 26, '应布通 26/26');
  assert.strictEqual(r.manualRequired.length, 0);
  assert.ok(r.busReport && r.busReport.groups.length === 3, '应有 3 个 busGroup 报告');
  for (const gid of ['DQ', 'ADDR', 'CLK']) {
    const g = r.busReport.groups.find((x) => x.id === gid);
    assert.ok(g, '缺组报告 ' + gid);
    assert.ok(g.withinTolerance, gid + ' 应达标: ' + JSON.stringify({ d: g.maxDeltaMil, t: g.thresholdMil }));
  }
  const dq = r.busReport.groups.find((x) => x.id === 'DQ');
  assert.strictEqual(dq.lengths.length, 16);
  assert.ok(dq.maxDeltaMil <= 200, 'DQ 长度差应 ≤200，实际 ' + dq.maxDeltaMil);
  // 同层优先：DQ 顶层 / ADDR 层4 / CLK 层3
  assert.ok(r.routes.filter((rt) => /^DQ/.test(rt.net)).every((rt) => rt.layer === 1), 'DQ 应同层(1)');
  assert.ok(r.routes.filter((rt) => /^A\d+$/.test(rt.net)).every((rt) => rt.layer === 4), 'ADDR 应同层(4)');
  assert.ok(r.routes.filter((rt) => /^CLK_/.test(rt.net)).every((rt) => rt.layer === 3), 'CLK 应同层(3)');
  assert.ok(r.routes.filter((rt) => /^DQ/.test(rt.net)).every(is45), 'DQ 全部 45° 合法');
});

test('v3.7 蛇形绕线：DQ 长度差 300 → 193.96mil（≤200 阈值），加长 848.32mil', () => {
  const bd = bench.buildSdram4Layer();
  const r = solve(bd.input);
  const dq = r.busReport.groups.find((x) => x.id === 'DQ');
  assert.strictEqual(dq.beforeMeanderDeltaMil, 300);
  assert.strictEqual(dq.serpentine.status, 'ok');
  assert.ok(dq.serpentine.addedMil > 0, '应加了蛇形长度');
  assert.ok(dq.maxDeltaMil < dq.beforeMeanderDeltaMil, '绕线后长度差应更小');
  assert.ok(dq.maxDeltaMil <= 200, '应落回阈值内: ' + dq.maxDeltaMil);
  assert.ok(dq.withinTolerance);
  assert.ok(dq.serpentine.addedMil >= 300, '至少补足原 100mil 差（实际多补到阈值内）');
  // 绕线仍然是 45°/水平/垂直折线
  for (const rt of r.routes.filter((x) => /^DQ/.test(x.net))) is45(rt);
});

test('v3.7 绕不下时明说失败：短直段放不下蛇形 → 不改线、warnings 说明', () => {
  const box = { minX: 0, minY: 0, maxX: 800, maxY: 400 };
  const r = solve({
    routeContext: { boardBox: box, pads: [] },
    nets: [
      { net: 'LONG', from: { x: 100, y: 100, layer: 1 }, to: { x: 700, y: 100, layer: 1 }, widthMil: 6 },
      { net: 'SHORT', from: { x: 100, y: 200, layer: 1 }, to: { x: 400, y: 200, layer: 1 }, widthMil: 6 },
    ],
    options: { layers: [1], busGroups: [{ id: 'G', kind: 'bus', nets: ['LONG', 'SHORT'], layer: 1, maxDeltaMil: 200 }] },
  });
  assert.strictEqual(r.ok, true, '布线本身应布通');
  assert.strictEqual(r.solved.length, 2);
  const g = r.busReport.groups[0];
  assert.strictEqual(g.beforeMeanderDeltaMil, 300);
  assert.strictEqual(g.maxDeltaMil, 300, '绕不下不应偷偷改长度');
  assert.strictEqual(g.serpentine.status, 'failed');
  assert.strictEqual(g.serpentine.addedMil, 0);
  assert.strictEqual(g.withinTolerance, false);
  assert.ok(/绕不下/.test(g.serpentine.message || ''), 'message 要明说绕不下');
  assert.ok(r.warnings.some((w) => /绕不下/.test(w) && /不硬绕/.test(w)), 'warnings 要有说明');
  assert.strictEqual(r.routes.find((x) => x.net === 'SHORT').points.length, 2, '短线保持原样（未硬绕）');
});

test('v3.7 时钟网默认不被算法布（manualRequired）；allowBusGroup 显式开启才布候选', () => {
  const box = { minX: 0, minY: 0, maxX: 800, maxY: 400 };
  const base = {
    routeContext: { boardBox: box, pads: [] },
    nets: [{ net: 'CLK_100M', from: { x: 100, y: 100, layer: 1 }, to: { x: 700, y: 100, layer: 1 }, widthMil: 8 }],
  };
  const r = solve(base);
  assert.strictEqual(r.solved.length, 0, '默认不应布时钟');
  assert.strictEqual(r.manualRequired.length, 1);
  assert.strictEqual(r.manualRequired[0].class, 'highSpeed');
  assert.strictEqual(r.busReport, null);

  const withBus = JSON.parse(JSON.stringify(base));
  withBus.options = { layers: [1], allowBusGroup: true, busGroups: [{ id: 'CLK', kind: 'bus', nets: ['CLK_100M'], layer: 1, maxDeltaMil: 200 }] };
  const r2 = solve(withBus);
  assert.strictEqual(r2.solved.length, 1, 'allowBusGroup 后应布通');
  assert.strictEqual(r2.manualRequired.length, 0);
  assert.strictEqual(r2.busReport.groups[0].withinTolerance, true);
  const r3 = solve(Object.assign({}, withBus, { options: Object.assign({}, withBus.options, { allowBusGroup: false }) }));
  assert.strictEqual(r3.solved.length, 0, '不显式 allowBusGroup 时仍 manualRequired');
});

test('v3.7 差分对成对布：CLK_P/CLK_N 同层同形平移，平均间距 30mil，内差 0', () => {
  const r = solve(bench.buildSdram4Layer().input);
  const g = r.busReport.groups.find((x) => x.id === 'CLK');
  assert.strictEqual(g.kind, 'diffPair');
  assert.strictEqual(g.companionCopy, true, '应走差分对平移副本');
  assert.strictEqual(g.pitchMil, 30);
  assert.strictEqual(g.avgSpacingMil, 30);
  assert.strictEqual(g.spacingJumps, 0);
  assert.strictEqual(g.skewMil, 0);
  assert.ok(g.withinTolerance);
  const p = r.routes.find((x) => x.net === 'CLK_P'), n = r.routes.find((x) => x.net === 'CLK_N');
  assert.strictEqual(p.points.length, n.points.length, '两条线的折点数应一致（弯折同步）');
  for (let i = 0; i < p.points.length; i++) {
    assert.ok(Math.abs((p.points[i][0] - n.points[i][0]) + 0) <= 30.01 && Math.abs(p.points[i][1] - n.points[i][1]) <= 30.01,
      '两条线应为平移关系 @' + i);
  }
});

test('v3.7 时钟网检查：长度上限 / 过孔数上限 / 相邻信号间距 超限均 ERROR', () => {
  const data = {
    segments: [
      { net: 'CLK', layer: 1, x1: 0, y1: 0, x2: 1000, y2: 0, width: 8 },
      { net: 'CLK', layer: 1, x1: 1000, y1: 0, x2: 1000, y2: 200, width: 8 },
      { net: 'SIG', layer: 1, x1: 0, y1: 10, x2: 1000, y2: 10, width: 6 },
    ],
    vias: [{ net: 'CLK', x: 100, y: 0 }, { net: 'CLK', x: 200, y: 0 }, { net: 'CLK', x: 300, y: 0 }],
    clockNets: [{ net: 'CLK', maxLengthMil: 1000, maxVias: 2, spacingFactor: 3 }],
  };
  const out = hs.runHighSpeedChecks(data);
  const fs = out.findings.filter((f) => f.category === 'clockNet');
  const subs = fs.map((f) => f.subType).sort();
  assert.deepStrictEqual(subs, ['length', 'spacing', 'viaCount'], JSON.stringify(fs));
  for (const f of fs) assert.strictEqual(f.severity, 'error');
  assert.ok(fs.some((f) => f.lengthMil === 1260 && f.maxLengthMil === 1000), '长度应含 3 孔折算 = 1200+60');
  assert.ok(fs.some((f) => f.viaCount === 3 && f.maxVias === 2));
  assert.ok(fs.some((f) => f.subType === 'spacing' && f.requiredCenterSpacingMil === 24 && f.minCenterSpacingMil <= 10));
  const m = out.metrics.clockNets[0];
  assert.strictEqual(m.lengthMil, 1260);
  assert.strictEqual(m.viaCount, 3);

  // 放开阈值 → 不再报 clockNet
  const ok = hs.runHighSpeedChecks(Object.assign({}, data, { clockNets: [{ net: 'CLK', maxLengthMil: 2000, maxVias: 5, spacingFactor: 0 }] }));
  assert.strictEqual(ok.findings.filter((f) => f.category === 'clockNet').length, 0);
});

if (process.exitCode) console.error('SOME HIGH-SPEED BUS TESTS FAILED');
else console.log('ALL ' + passed + ' HIGH-SPEED BUS TESTS PASSED');
