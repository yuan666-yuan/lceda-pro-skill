// v58_dense_solver.mock.js — v5.8 密集求解：多策略 / 上下文完整性 / 同网孔去重 / 结构化失败
// 运行：node scripts/test/v58_dense_solver.mock.js
// 零依赖、确定性纯函数测试；不启动 EDA、不调用官方自动布线、不写 PCB。
'use strict';
const assert = require('assert');
const path = require('path');
const { solve } = require('../js/pcb_route_solve.js');
const bench = require('./route_benchmark.js');

const tests = [];
let passed = 0, failed = 0;
function test(name, fn) { tests.push({ name, fn }); }
function must(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function simpleInput() {
  return {
    nets: ['SIG'],
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
      pads: [
        { net: 'SIG', x: 100, y: 150, layer: 1, width: 20, height: 20 },
        { net: 'SIG', x: 300, y: 150, layer: 1, width: 20, height: 20 },
      ],
      lines: [], vias: [], keepouts: [],
    },
    options: { returnViaSuggestions: false },
  };
}
function difficultyInput() {
  return {
    nets: ['A', 'B', 'VCC'],
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 500, maxY: 400 },
      pads: [
        { net: 'A', x: 100, y: 100, layer: 1, width: 20, height: 20 },
        { net: 'A', x: 300, y: 100, layer: 1, width: 20, height: 20 },
        { net: 'B', x: 100, y: 200, layer: 1, width: 20, height: 20 },
        { net: 'B', x: 300, y: 200, layer: 1, width: 20, height: 20 },
        { net: 'X', x: 110, y: 200, layer: 1, width: 6, height: 6 },
        { net: 'VCC', x: 50, y: 50, layer: 1, width: 20, height: 20 },
        { net: 'VCC', x: 450, y: 350, layer: 1, width: 20, height: 20 },
      ],
    },
    options: { multiStrategy: true, gridMil: 5, returnViaSuggestions: false },
  };
}
function assertGeometry(routes) {
  for (const rt of routes) {
    must(rt.points.length >= 2, 'route 至少两点');
    let prevDir = null;
    for (let i = 1; i < rt.points.length; i++) {
      const a = rt.points[i - 1], b = rt.points[i];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      must(Math.hypot(dx, dy) > 1e-7, '禁止零长段');
      const angle = Math.atan2(dy, dx) * 180 / Math.PI;
      must(Math.abs(angle - Math.round(angle / 45) * 45) < 0.01, '线段必须为 45° 网格方向');
      const dir = ((Math.round(angle / 45) % 8) + 8) % 8;
      if (prevDir != null) {
        const d = Math.abs(dir - prevDir) % 8;
        must(Math.min(d, 8 - d) <= 1, '转角必须 <=45°');
      }
      prevDir = dir;
    }
  }
}
function key(layer, x, y) { return layer + ':' + Number(x).toFixed(3) + ',' + Number(y).toFixed(3); }
function assertConnected(input, out) {
  const graph = new Map();
  const add = (a, b) => {
    if (!graph.has(a)) graph.set(a, new Set());
    if (!graph.has(b)) graph.set(b, new Set());
    graph.get(a).add(b); graph.get(b).add(a);
  };
  for (const rt of out.routes) {
    for (let i = 0; i < rt.points.length; i++) {
      const p = rt.points[i], k = key(rt.layer, p[0], p[1]);
      if (!graph.has(k)) graph.set(k, new Set());
      if (i) add(key(rt.layer, rt.points[i - 1][0], rt.points[i - 1][1]), k);
    }
  }
  for (const via of out.vias) {
    const nodes = (input.options.layers || [1, 2]).map((layer) => key(layer, via.x, via.y));
    for (const node of nodes) if (!graph.has(node)) graph.set(node, new Set());
    for (const rt of out.routes) {
      for (const p of [rt.points[0], rt.points[rt.points.length - 1]]) {
        if (Math.hypot(p[0] - via.x, p[1] - via.y) < 1e-6) nodes.push(key(rt.layer, p[0], p[1]));
      }
    }
    for (let i = 1; i < nodes.length; i++) add(nodes[0], nodes[i]);
  }
  const pads = input.routeContext.pads.filter((p) => p.net === 'SIG');
  const start = key(pads[0].layer, pads[0].x, pads[0].y);
  const seen = new Set([start]), queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    for (const next of graph.get(cur) || []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
  }
  for (const p of pads) must(seen.has(key(p.layer, p.x, p.y)), 'SIG 焊盘必须经 routes/vias 连通：' + p.x + ',' + p.y);
}
function viaMergeInput() {
  const foreign = [
    ['X0', 340, 340], ['X1', 80, 120], ['X2', 160, 100], ['X3', 180, 220],
    ['X4', 240, 120], ['X5', 140, 80], ['X6', 120, 300], ['X7', 180, 80],
  ];
  return {
    nets: ['SIG'],
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 400, maxY: 400 },
      pads: [
        { net: 'SIG', x: 100, y: 100, layer: 1, width: 20, height: 20 },
        { net: 'SIG', x: 300, y: 100, layer: 1, width: 20, height: 20 },
        { net: 'SIG', x: 100, y: 300, layer: 1, width: 20, height: 20 },
      ].concat(foreign.map(([net, x, y]) => ({ net, x, y, layer: 1, width: 20, height: 20 }))),
    },
    options: {
      gridMil: 20, ripUp: false, returnViaSuggestions: false,
      viaPenaltyMil: 0, bottomCostFactor: 1, turnPenaltyMil: 0, boardMarginMil: 10,
    },
  };
}

test('1 multiStrategy：pin拥挤/逃逸难度排序、顺序/stats完整，关键网仍manualRequired', () => {
  const input = difficultyInput();
  const out = solve(input);
  const ms = out.stats.multiStrategy;
  must(ms && ms.enabled && ms.strategyRetries === 3, '默认 strategyRetries=3');
  must(ms.difficultyOrder[0] === 'B', '拥挤网 B 应先于 A');
  must(ms.difficulty.find((d) => d.net === 'B').escapeDifficulty > ms.difficulty.find((d) => d.net === 'A').escapeDifficulty, 'B 逃逸难度更高');
  must(ms.attempts.length === 3 && ms.attempts.every((a) => a.order.length === 2), '每次策略必须记录非空实际顺序');
  must(ms.attempts[1].order.join(',') === 'B,A', 'difficulty-first 必须实际重排');
  must(ms.order.length === 2 && !ms.order.includes('VCC'), '选中顺序不得含关键网');
  must(out.manualRequired.length === 1 && out.manualRequired[0].net === 'VCC', 'VCC 必须人工');
  must(!ms.difficulty.some((d) => d.net === 'VCC'), '关键网不参与难度重排');
  must(out.failed.length === 0 && out.solved.length === 2, '普通网应全部出候选');
});

test('2 多策略重试可配且确定性：默认>=2、失败数优先再代价、同输入逐字段一致', () => {
  const input = bench.buildNegotiationBottleneck().input;
  input.options.multiStrategy = true;
  input.options.returnViaSuggestions = false;
  const a = solve(clone(input)), b = solve(clone(input));
  assert.deepStrictEqual(b, a, 'multiStrategy 同输入必须同输出（含 stats）');
  const ms = a.stats.multiStrategy;
  const minFailed = Math.min(...ms.attempts.map((x) => x.failed));
  const minCost = Math.min(...ms.attempts.filter((x) => x.failed === minFailed).map((x) => x.cost));
  must(ms.selectedFailed === minFailed && ms.selectedCost === minCost, '必须先最少失败再最小代价');
  must(ms.attempts.map((x) => x.strategy).join(',') === 'original-priority,difficulty-first,reverse-layer-heuristic', '三类命名策略齐全');
  const two = clone(input); two.options.strategyRetries = 2;
  const out2 = solve(two);
  must(out2.stats.multiStrategy.attempts.length === 2, 'strategyRetries=2 可配');
  must(out2.stats.multiStrategy.attempts[0].strategy === 'original-priority' && out2.stats.multiStrategy.attempts[1].strategy === 'difficulty-first', '两次重试仍含原始和困难度策略');
});

test('3 negotiation:false：即使传multiStrategy也与v5.6逐字段一致且不新增字段/重排', () => {
  const input = bench.buildNegotiationBottleneck().input;
  input.options.negotiation = false;
  input.options.multiStrategy = true;
  const legacySolve = require(path.join(__dirname, 'fixtures', 'v56_pcb_route_solve.js')).solve;
  const perf = require('perf_hooks').performance, originalNow = perf.now;
  let tick = 0;
  try {
    perf.now = () => 1000 + (tick++ % 2) * 0.25;
    tick = 0; const expected = legacySolve(clone(input));
    tick = 0; const actual = solve(clone(input));
    assert.deepStrictEqual(actual, expected);
    must(!actual.stats.multiStrategy && !actual.stats.dedup, 'legacy 不得出现新版 stats');
    for (const f of actual.failed) must(!f.where && !f.suggestedFix, 'legacy failed 不新增字段');
  } finally { perf.now = originalNow; }
});

test('4 同网via合并：默认holeToHoleMil=10、viaCount/dedup同步、连通角度零长及孔边距全通过', () => {
  const input = viaMergeInput();
  const out = solve(input);
  must(out.ok && out.failed.length === 0, '去重样例应布通：' + JSON.stringify(out.failed));
  must(out.stats.dedup.holeToHoleMil === 10 && out.stats.dedup.removed >= 1, '必须实际合并近距孔');
  must(out.solved[0].viaCount === out.vias.length, 'solved.viaCount 必须等于输出 via 数');
  for (let i = 0; i < out.vias.length; i++) for (let j = i + 1; j < out.vias.length; j++) {
    const a = out.vias[i], b = out.vias[j];
    if (a.net !== b.net) continue;
    const edge = Math.hypot(a.x - b.x, a.y - b.y) - (a.holeMil + b.holeMil) / 2;
    must(edge >= 10 - 1e-6, '同网 Hole-to-Hole 违规：' + edge);
  }
  assertGeometry(out.routes);
  assertConnected(input, out);
});

test('5 上下文声明即校验：expectedCopperNets缺失关键铜在出候选前拒绝', () => {
  const input = simpleInput();
  input.routeContext.expectedCopperNets = ['VCC', 'MCLK'];
  input.routeContext.lines = [{ net: 'VCC', layer: 1, x1: 20, y1: 20, x2: 60, y2: 20, width: 10 }];
  const out = solve(input); // 故意不写 contextComplete:false：有声明仍必须核对。
  must(out.ok === false && out.code === 'CONTEXT_INCOMPLETE', '缺 MCLK 铜必须拒绝');
  assert.deepStrictEqual(out.missingNets, ['MCLK']);
  must(out.routes.length === 0 && out.vias.length === 0 && out.solved.length === 0, '不得先出候选');
});

test('6 contextComplete:false缺声明、existingCopperNets别名及requireContextComplete门禁', () => {
  const noDecl = simpleInput(); noDecl.routeContext.contextComplete = false;
  const a = solve(noDecl);
  must(a.ok === false && a.code === 'CONTEXT_INCOMPLETE' && a.missingNets.length === 0, 'false+无声明必须拒绝');
  const required = simpleInput(); required.options.requireContextComplete = true;
  const b = solve(required);
  must(b.ok === false && b.code === 'CONTEXT_INCOMPLETE', 'require=true 缺声明必须拒绝');
  const alias = simpleInput();
  alias.routeContext.contextComplete = false;
  alias.routeContext.existingCopperNets = [{ net: 'CLK' }];
  alias.routeContext.vias = [{ net: 'CLK', x: 30, y: 30, hole: 12, diameter: 20 }];
  const c = solve(alias);
  must(c.code !== 'CONTEXT_INCOMPLETE' && c.solved.length === 1, 'existingCopperNets 声明及实际铜完整时应正常求解');
  const ordinary = solve(simpleInput());
  must(ordinary.code !== 'CONTEXT_INCOMPLETE' && ordinary.solved.length === 1, '普通旧输入不受新门禁影响');
});

test('7 结构化NO_PATH：net/code/reason/where(from,to,layer)/人工建议齐全且不伪造blocker', () => {
  const input = simpleInput();
  input.routeContext.keepouts = [{ minX: 190, maxX: 210, minY: 0, maxY: 300, layers: [1, 2] }];
  input.options.boardMarginMil = 0;
  const out = solve(input);
  must(out.failed.length === 1 && out.failed[0].code === 'NO_PATH', '应返回 NO_PATH');
  const f = out.failed[0];
  must(f.net === 'SIG' && typeof f.reason === 'string' && f.reason.length > 0, 'net/code/reason 齐全');
  must(f.where && f.where.from && f.where.to && f.where.layer === 1, 'where 必须定位真实 from/to/layer');
  must(f.suggestedFix.action === 'manualReview' && f.suggestedFix.ripUpNets.length === 0, '全层墙无挡路网时不得伪造 blocker');
  must(/人工/.test(f.suggestedFix.manualAction), '必须给人工动作');
});

test('8 结构化ripUp建议只来自真实history，能指出应撕哪几个普通网', () => {
  const input = bench.buildNegotiationBottleneck().input;
  Object.assign(input.options, { ripUpRounds: 2, ripUpMaxBlockers: 2, historyWeight: 0, returnViaSuggestions: false });
  const out = solve(input);
  const f = out.failed.find((x) => x.net === 'BOT1');
  must(f && f.suggestedFix.action === 'ripUpAndReroute', '应留下 BOT1 的 rip-up 建议');
  const evidence = out.stats.ripUp.history.filter((h) => h.trigger === 'BOT1' && h.blockers.length).pop();
  must(evidence, '必须有对应真实 ripUp history');
  assert.deepStrictEqual(f.suggestedFix.ripUpNets, evidence.blockers);
  must(f.where.from && f.where.to && !f.suggestedFix.ripUpNets.includes('GND'), '不得伪造/包含关键地网 blocker');
});

test('9 不降低clearance、不放宽关键网：multi/retries不改输入规则且关键网不进ripUp', () => {
  const input = difficultyInput();
  input.options.clearanceMil = 9;
  input.options.strategyRetries = 4;
  const before = JSON.stringify(input.options);
  const out = solve(input);
  must(JSON.stringify(input.options) === before, '求解器不得修改 clearance/规则输入');
  must(out.manualRequired.some((m) => m.net === 'VCC' && m.class === 'power'), '关键网规则未放宽');
  const history = out.stats.ripUp.history || [];
  must(!history.some((h) => (h.blockers || []).includes('VCC') || h.trigger === 'VCC'), '关键网不得参与 rip-up');
  must(out.stats.multiStrategy.attempts.length === 4 && out.stats.multiStrategy.strategyRetries === 4, '扩展重试次数可配且确定');
});

for (const t of tests) {
  try { t.fn(); passed++; console.log('ok - ' + t.name); }
  catch (e) { failed++; console.error('not ok - ' + t.name + '\n  ' + (e && e.stack || e)); }
}
console.log('V58 SUMMARY: passed=' + passed + ' failed=' + failed + ' total=' + tests.length);
if (failed) process.exitCode = 1;
else console.log('ALL ' + tests.length + ' V58 DENSE SOLVER TESTS PASSED');
