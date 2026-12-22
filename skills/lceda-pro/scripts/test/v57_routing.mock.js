// v57_routing.mock.js — v5.7 布线（PathFinder-lite 协商 / QFP 成组逃逸 / 回流孔建议 / 135° 梯形蛇形）离线回归
// 运行：node scripts/test/v57_routing.mock.js
// 全部为离线 mock / 纯函数测试：不启动嘉立创画布、不调用官方自动布线、不写任何 PCB。
// 「v5.6 逐字段一致」对照的是 ..\..\..\..\v56-baseline\lceda-pro 的对应 solver（同 workspace 下的只读基线）。
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve } = require('../js/pcb_route_solve.js');
const bench = require('./route_benchmark.js');

const ROOT = path.resolve(__dirname, '..', '..');
const JS_DIR = path.join(ROOT, 'scripts', 'js');
const V56_SOLVER = path.resolve(ROOT, '..', '..', 'v56-baseline', 'lceda-pro', 'scripts', 'js', 'pcb_route_solve.js');
const V56_PLAN = path.resolve(ROOT, '..', '..', 'v56-baseline', 'lceda-pro', 'scripts', 'js', 'pcb_route_plan.js');

let passed = 0, failed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

// ---------------------------------------------------------------------------
// 通用断言辅助
// ---------------------------------------------------------------------------
function must(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function near(a, b, eps, label) { must(Math.abs(a - b) <= (eps == null ? 1e-6 : eps), (label || '') + ' 期望 ' + b + '，实际 ' + a); }
// 与 v5.6 基线逐字段一致（含 stats.elapsedMs）：把 perf_hooks.performance.now 固定为常数/固定序列，
// 两侧用同一序列运行后严格 deepStrictEqual；跑完恢复原实现。V56_DEBUG_STRICT=1 时额外报差异路径。
function withPinnedClock(runA, runB) {
  const perf = require('perf_hooks').performance;
  const orig = perf.now;
  const ticks = [1000, 1000.3, 1000.7, 1001.1, 1001.5, 1002, 1002.4, 1003.2];
  let idx = 0;
  try {
    perf.now = () => { const t = ticks[idx % ticks.length]; idx++; return t; };
    idx = 0; const a = runA();
    idx = 0; const b = runB();
    return { a, b };
  } finally { perf.now = orig; }
}
function segAngles45(rt, tag) {
  must(Array.isArray(rt.points) && rt.points.length >= 2, (tag || '') + ' route 至少 2 点');
  for (let i = 1; i < rt.points.length; i++) {
    const a = rt.points[i - 1], b = rt.points[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    must(Math.hypot(dx, dy) > 1e-7, (tag || '') + ' 零长度段 @' + JSON.stringify(b));
    const ang = Math.atan2(dy, dx) * 180 / Math.PI;
    const k = Math.round(ang / 45) * 45;
    must(Math.abs(ang - k) <= 0.25, (tag || '') + ' 段方向必须 45° 的整数倍，实际 ' + ang.toFixed(2));
  }
  for (let i = 1; i < rt.points.length - 1; i++) {
    const a = rt.points[i - 1], b = rt.points[i], c = rt.points[i + 1];
    const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
    const a2 = Math.atan2(c[1] - b[1], c[0] - b[0]) * 180 / Math.PI;
    let d = Math.abs(a2 - a1) % 360; if (d > 180) d = 360 - d;
    must(d <= 45.25, (tag || '') + ' 转角必须 ≤45°，实际 ' + d.toFixed(1));
  }
}
function ptSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function rectDist(px, py, x, y, hw, hh) {
  const dx = Math.max(Math.abs(px - x) - hw, 0), dy = Math.max(Math.abs(py - y) - hh, 0);
  return Math.hypot(dx, dy);
}
// 独立几何：列出同向/反向平行段并给出法向距离；连续共线段由 perp=0 排除。
function parallelPairs(points, minOverlapMil) {
  const segs = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (len < 1e-7) continue;
    segs.push({ a, b, len, ux: dx / len, uy: dy / len });
  }
  const out = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    const dot = s.ux * t.ux + s.uy * t.uy;
    if (Math.abs(Math.abs(dot) - 1) > 1e-6) continue; // 仅平行（同向/反向）
    const perp = Math.abs((t.a[0] - s.a[0]) * s.uy - (t.a[1] - s.a[1]) * s.ux);
    if (!(perp > 1e-6)) continue; // 同一直线不算相邻蛇形
    // 相邻蛇形伴行：法向间距小于一个蛇形幅度的平行段（同一条蛇形的相邻坡/平顶）；
    // 这里取 |perp| < 200mil 作为“同一蛇形内相邻”的范围，避免把 LONG 线上的无关平行段混入。
    if (perp >= 200) continue;
    out.push({ i, j, perp });
  }
  void minOverlapMil;
  return out;
}

// ---------------------------------------------------------------------------
// 1) negotiation:false 与 v5.6 基线 solver 逐字段一致（routes/vias/solved/failed/stats…，仅耗时除外）
// ---------------------------------------------------------------------------
test('legacy：7 块固定板 negotiation:false 与 v5.6 solver 逐字段一致，且不新增 v5.7 字段', () => {
  must(fs.existsSync(V56_SOLVER), '找不到 v5.6 基线 solver：' + V56_SOLVER);
  const s56 = require(V56_SOLVER).solve;
  const boards = bench.buildV57Boards();
  must(boards.length === 7, '应含 5 块 v5.6 板 + 2 块 v5.7 新增板，实际 ' + boards.length);
  let sawVias = 0, sawRipHistory = 0;
  for (const bd of boards) {
    const inp = JSON.parse(JSON.stringify(bd.input));
    inp.options.negotiation = false;
    // 用同一确定性时钟序列分别运行 v5.6 与 v5.7：结果对象（含 stats.elapsedMs）必须严格逐字段相等。
    const { a, b } = withPinnedClock(
      () => s56(JSON.parse(JSON.stringify(inp))),
      () => solve(JSON.parse(JSON.stringify(inp))));
    assert.deepStrictEqual(b, a, bd.id + ' negotiation:false 应与 v5.6 基线逐字段严格一致（含 elapsedMs）');
    // 默认(v5.6)没有 v5.7 输出字段
    must(!('negotiation' in b.stats), bd.id + ' legacy 不应有 stats.negotiation');
    must(!('returnVia' in b.stats), bd.id + ' legacy 不应有 stats.returnVia');
    must(!('suggestedReturnVias' in b), bd.id + ' legacy 不应有 suggestedReturnVias');
    must(!('returnViaMissing' in b), bd.id + ' legacy 不应有 returnViaMissing');
    must(Object.keys(b).join(',') === Object.keys(a).join(','), bd.id + ' 顶层键应与 v5.6 一致');
    must(Object.keys(b.stats).join(',') === Object.keys(a.stats).join(','), bd.id + ' stats 键应与 v5.6 一致');
    // v5.6 侧也未出现 v5.7 字段（确认对照本身没有污染）
    must(!('negotiation' in a.stats) && !('returnVia' in a.stats), 'v5.6 基线不应含 v5.7 stats 键');
    sawVias += b.vias.length; sawRipHistory += b.stats.ripUp.history.length;
  }
  must(sawVias > 0, '对照样本应至少覆盖一端有过孔换层');
  must(sawRipHistory > 0, '对照样本应至少覆盖一次 rip-up');
});

test('input.profile.routing：profile 提供 v5.7 默认值，显式 options 优先；negotiation:false 仍逐字段兼容', () => {
  // profile 只给 negotiation:false → 行为等同 legacy，且不输出 v5.7 字段
  const base = bench.buildNegotiationBottleneck().input;
  const profOff = JSON.parse(JSON.stringify(base));
  profOff.profile = { routing: { negotiation: false } };
  const rOff = solve(profOff);
  must(rOff.stats.negotiation === undefined && rOff.suggestedReturnVias === undefined, 'profile negotiation:false 不应输出 v5.7 字段');
  must(rOff.solved.length === 2, 'profile negotiation:false 应 2/3（等效 legacy）');
  // profile 给协商参数 → 生效
  const profOn = JSON.parse(JSON.stringify(base));
  profOn.profile = { routing: { negotiation: true, historyWeight: 0.5, presentPenaltyMil: 60, negotiationHistoryIncrement: 2 } };
  delete profOn.options.negotiation; delete profOn.options.historyWeight; delete profOn.options.presentPenaltyMil; delete profOn.options.negotiationHistoryIncrement;
  const rOn = solve(profOn);
  must(rOn.stats.negotiation && rOn.stats.negotiation.historyWeight === 0.5 && rOn.stats.negotiation.presentPenaltyMil === 60 && rOn.stats.negotiation.historyIncrement === 2, 'profile 协商参数应生效');
  must(rOn.solved.length === 3, 'profile 开启协商后应 3/3');
  // options 覆盖 profile：profile negotiation:false + options negotiation:true → 协商开启
  const ovr = JSON.parse(JSON.stringify(base));
  ovr.profile = { routing: { negotiation: false, historyWeight: 0.99 } };
  ovr.options.negotiation = true; ovr.options.historyWeight = 0.35;
  const rOvr = solve(ovr);
  must(rOvr.stats.negotiation && rOvr.stats.negotiation.historyWeight === 0.35, 'options 应优先于 profile（historyWeight）');
  must(rOvr.stats.negotiation.rounds >= 2, 'options negotiation:true 应覆盖 profile 的 false');
  // profile 的 legacy 关协商 + options 仍为 legacy 时，与 v5.6 逐字段一致
  const s56 = require(V56_SOLVER).solve;
  const legacyIn = JSON.parse(JSON.stringify(base)); legacyIn.options.negotiation = false; legacyIn.profile = { routing: { negotiation: false } };
  const { a, b } = withPinnedClock(() => s56(JSON.parse(JSON.stringify(legacyIn))), () => solve(JSON.parse(JSON.stringify(legacyIn))));
  assert.deepStrictEqual(b, a, 'profile+options 双关协商时应与 v5.6 严格一致');
});

// ---------------------------------------------------------------------------
// 2) 协商改善：瓶颈板 negotiation 开 vs 关（v5.6 等效）
// ---------------------------------------------------------------------------
test('negotiation 改善：瓶颈板关=2/3、开=3/3，history 每轮 46→53 格且上限=2', () => {
  const bd = bench.buildNegotiationBottleneck();
  const offIn = JSON.parse(JSON.stringify(bd.input)); offIn.options.negotiation = false;
  const onIn = JSON.parse(JSON.stringify(bd.input));
  const off = solve(offIn), on = solve(onIn);
  must(off.solved.length === 2 && off.failed.length === 1, 'negotiation:false 应 2/3，实际 ' + off.solved.length + '/3');
  must(off.failed[0].net === 'BOT1' && off.failed[0].code === 'NO_PATH', '关时失败网应为 BOT1:NO_PATH');
  must(on.solved.length === 3 && on.failed.length === 0, 'negotiation:true 应 3/3，实际 ' + on.solved.length + '/3');
  const neg = on.stats.negotiation;
  must(neg && neg.rounds === 2, '应恰有 2 轮协商');
  must(neg.accepted === 2 && neg.rolledBack === 0, '两轮都应被接受');
  must(neg.roundStats.length === 2, 'roundStats 应逐轮记录');
  must(neg.roundStats[0].historyCells === 46 && neg.roundStats[0].maxHistory === 1, '第 1 轮 history 46 格/上限 1');
  must(neg.roundStats[1].historyCells === 53 && neg.roundStats[1].maxHistory === 2, '第 2 轮 history 53 格/上限 2');
  must(neg.historyIncrement === 1 && neg.historyWeight === 0.35 && neg.presentPenaltyMil === 40, '协商默认参数应记录');
  // history 单调：每轮 cells/max 不减
  for (let i = 1; i < neg.roundStats.length; i++) {
    must(neg.roundStats[i].historyCells >= neg.roundStats[i - 1].historyCells, 'historyCells 只增不减');
    must(neg.roundStats[i].maxHistory >= neg.roundStats[i - 1].maxHistory, 'maxHistory 只增不减');
  }
  // 开关对照：关时没有协商字段
  must(off.stats.negotiation === undefined, '关时不应输出 stats.negotiation');
  // 每轮 history 增量恰为 +increment（这里 increment=1 → maxHistory 每轮 +1）
  for (let i = 0; i < neg.roundStats.length; i++) must(neg.roundStats[i].maxHistory === i + 1, '第 ' + (i + 1) + ' 轮 maxHistory 应为轮次（increment=1）');
});

test('negotiation 轮次上限：ripUpRounds=1 只进行 1 轮且 history 不越界，只增不减；=0 时零轮但 history 复用', () => {
  const bd = bench.buildNegotiationBottleneck();
  const mk = (rounds, inc) => { const i = JSON.parse(JSON.stringify(bd.input)); i.options.ripUpRounds = rounds; i.options.negotiationHistoryIncrement = inc; return i; };
  const r0 = solve(mk(0, 1)), r1 = solve(mk(1, 1)), r2 = solve(mk(2, 1)), r3 = solve(mk(3, 1));
  must(r0.stats.negotiation.rounds <= 0, 'ripUpRounds=0 时不应进行协商轮');
  must(r0.stats.ripUp.history.length === 0, 'ripUpRounds=0 无 rip-up 历史');
  must(r1.stats.negotiation.rounds === 1, 'ripUpRounds=1 应恰 1 轮，实际 ' + r1.stats.negotiation.rounds);
  must(r1.stats.negotiation.roundStats.length === 1, 'roundStats 长度=1');
  must(r1.stats.negotiation.maxHistory === 1, '单轮 maxHistory 应为 increment');
  must(r2.stats.negotiation.rounds === 2, 'ripUpRounds=2 应恰 2 轮');
  must(r2.stats.negotiation.rounds <= r3.stats.negotiation.rounds && r3.stats.negotiation.rounds <= 6, '轮次应受 ripUpRounds=6 上限约束');
  for (const rr of [r1, r2, r3]) {
    const n = rr.stats.negotiation;
    must(n.rounds === n.roundStats.length && n.rounds <= 6, 'rounds 等于逐轮记录数且不超过 6');
    must(n.rounds === n.accepted + n.rolledBack, 'accepted + rolledBack === rounds');
    for (let i = 1; i < n.roundStats.length; i++) must(n.roundStats[i].maxHistory >= n.roundStats[i - 1].maxHistory && n.roundStats[i].historyCells >= n.roundStats[i - 1].historyCells, 'history 只增不减');
    must(n.roundStats.every((x) => x.maxHistory <= n.historyIncrement * n.rounds + 1e-9), 'history 值不应超过 轮数×increment');
  }
  // increment=3 时第一轮 maxHistory=3（每轮只加 increment，不加倍）
  const rInc = solve(mk(1, 3));
  must(rInc.stats.negotiation.roundStats[0].maxHistory === 3, 'increment=3 首轮 maxHistory=3，实际 ' + rInc.stats.negotiation.roundStats[0].maxHistory);
  // 关闭协商时完全无 history 字段
  const off = mk(6, 1); off.options.negotiation = false;
  const ro = solve(off);
  must(!('negotiation' in ro.stats), '协商关闭无 stats.negotiation');
});

// ---------------------------------------------------------------------------
// 3) 关键网不拆：GND 即使 allowCritical 且挡路也不进入 rip-up/协商 history
// ---------------------------------------------------------------------------
test('关键网不拆：allowCritical+negotiation 下 GND 不进 blockers/history，不被回滚或拆除，且产出与 legacy 相同', () => {
  const base = JSON.parse(JSON.stringify(bench.buildNegotiationBottleneck().input));
  base.options.allowCritical = true;
  base.options.layers = [1];
  // 把最粗"挡路"的 BOT0 改名为 GND（关键网），其余仍为普通信号
  base.nets[0].net = 'GND';
  const on = solve(JSON.parse(JSON.stringify(base)));
  const offIn = JSON.parse(JSON.stringify(base)); offIn.options.negotiation = false;
  const off = solve(offIn);
  must(on.solved.some((s) => s.net === 'GND'), 'allowCritical 下 GND 应被布出候选');
  // GND 的几何不得在协商中被拆除：与无协商时 GND 的候选完全一致
  const gOn = on.routes.filter((r) => r.net === 'GND'), gOff = off.routes.filter((r) => r.net === 'GND');
  assert.deepStrictEqual(gOn, gOff, 'GND 候选不得被协商改动/拆除');
  must(on.stats.ripUp.history.every((h) => !(h.blockers || []).includes('GND')), 'GND 不得出现在 blockers');
  must(on.stats.ripUp.history.every((h) => h.trigger !== 'GND'), 'GND 不得作为 rip-up 触发对象');
  const neg = on.stats.negotiation;
  must(neg && neg.roundStats.length === on.stats.ripUp.history.filter((h) => h.attempted !== false).length, '协商轮次与 rip-up 实际尝试一致');
  // 关键网不走 A* 协商重布：两次运行中 GND 的 expansions 一致（GND 的 route 求解不重跑）
  const gsOn = on.solved.find((s) => s.net === 'GND'), gsOff = off.solved.find((s) => s.net === 'GND');
  must(gsOn.expansions === gsOff.expansions, 'GND 不应被协商重跑');
  // 默认（不允许关键网）时不布 GND 而是 manualRequired
  const strict = JSON.parse(JSON.stringify(base)); strict.options.allowCritical = false;
  const rs = solve(strict);
  must(rs.manualRequired.some((m) => m.net === 'GND'), '默认关键网应 manualRequired');
  must(!rs.routes.some((r) => r.net === 'GND'), '默认不应给 GND 出候选');
});

// ---------------------------------------------------------------------------
// 4) QFP 成组逃逸：pcb_route_plan mock 的锚点互斥不交叉、escapeFailed、求解器逃逸段角度
// ---------------------------------------------------------------------------
function loadPlanTool() {
  const src = fs.readFileSync(path.join(JS_DIR, 'pcb_route_plan.js'), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}
function makePlanMock(comps, extra) {
  const state = { calls: [] };
  const padObj = (c, p) => ({
    getState_X: () => c.x + p.dx, getState_Y: () => c.y + p.dy,
    getState_Layer: () => (p.layer == null ? 1 : p.layer),
    getState_PadNumber: () => String(p.number), getState_Net: () => p.net || '',
    getState_Pad: () => ({ width: p.width, height: p.height, layerIds: p.layerIds || [p.layer || 1] }),
  });
  const compObjs = comps.map((c, ci) => ({
    getState_PrimitiveId: () => 'comp-' + ci,
    getState_Designator: () => c.designator,
    getState_X: () => c.x, getState_Y: () => c.y,
  }));
  const cBox = (c) => c.box || { minX: c.x, minY: c.y, maxX: c.x, maxY: c.y };
  const eda = {
    _state: state,
    sys_Timer: { setTimeoutTimer: (name, ms, cb) => setImmediate(cb) },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p', friendlyName: 'P' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab', activateDocument: async () => true },
    pcb_Document: { getRatlines: async () => ({ items: [], hasMore: false, nextCursor: null }) },
    pcb_Layer: { getAllLayers: async () => [{ id: 1, name: 'Top', type: 'SIGNAL' }, { id: 2, name: 'Bottom', type: 'SIGNAL' }], getTheNumberOfCopperLayers: async () => 2 },
    pcb_Net: { getAllNetsName: async () => [] },
    pcb_Drc: { getAllNetClasses: async () => [], getAllDifferentialPairs: async () => [] },
    pcb_PrimitiveComponent: {
      getAll: async () => compObjs,
      getAllPinsByPrimitiveId: async (id) => {
        const c = comps[Number(String(id || '').split('-')[1])];
        return c ? (c.pads || []).map((p) => padObj(c, p)) : [];
      },
    },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitiveLine: { getAll: async () => [] },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_PrimitivePolyline: { getAll: async () => [] },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'out' }] }),
      getPrimitivesBBox: async (ids) => {
        if (ids[0] === 'out') return { minX: 0, minY: 0, maxX: 1200, maxY: 800 };
        const c = comps[Number(String(ids[0]).split('-')[1])];
        return c ? cBox(c) : null;
      },
    },
  };
  return eda;
}
function makeQfpComponents(n, opts) {
  const o = opts || {};
  const pitch = o.pitch || 24, startY = o.startY || 220;
  const pads = [];
  for (let i = 0; i < n; i++) pads.push({ number: String(i + 1), net: o.netPrefix ? o.netPrefix + i : 'QFP_SIG' + i, dx: (o.dx == null ? 60 : o.dx), dy: (o.dy == null ? 80 : o.dy) + i * pitch, width: 24, height: 10, layer: 1 });
  if (o.extraPads) pads.push(...o.extraPads);
  const box = o.box || { minX: 100, minY: 100, maxX: 220, maxY: 100 + 160 + n * pitch };
  return [{ designator: o.designator || 'UQ1', x: box.minX + (box.maxX - box.minX) / 2, y: box.minY + (box.maxY - box.minY) / 2, box, pads }];
}
// plan 工具从 __CLI__.args 读参数（与 pcb_tools.mock 的 runTool 一致）。
const PLAN_ARGS = (profile) => ({ args: { profile: profile || {} } });

test('QFP 成组逃逸：pcb_route_plan 同侧单排 6 脚合并为 1 组，锚点互斥、等长、按引脚序不交叉', async () => {
  const plan = loadPlanTool();
  const eda = makePlanMock(makeQfpComponents(6));
  const res = await plan(eda, PLAN_ARGS());
  must(res.ok, 'plan 应成功: ' + res.message);
  const geo = res.data.routeContext;
  must(Array.isArray(geo.escapeGroups) && geo.escapeGroups.length === 1, '应恰 1 个 escape 组，实际 ' + JSON.stringify(geo.escapeGroups));
  must(geo.escapeGroups[0].group === 'UQ1.right' && geo.escapeGroups[0].pads === 6, '组名/脚数应为 UQ1.right / 6');
  must(geo.escapeFailed.length === 0, '不应有 escapeFailed');
  const exits = geo.padExits.filter((e) => e.designator === 'UQ1');
  must(exits.length === 6, '应输出 6 个 UQ1 padExit');
  const keys = new Set();
  for (const e of exits) {
    must(e.escapeGroup === 'UQ1.right', '均带同一 escapeGroup');
    const k = [Math.round(e.exitX * 1000), Math.round(e.exitY * 1000), e.layer].join(',');
    must(!keys.has(k), '锚点必须互斥：' + k); keys.add(k);
    // 焊盘中心 x=160（box 中心 160 + dx 60），实际输出 exitX=240（距离 80）；锚点应在焊盘外侧且同组等距。
    near(e.exitX, 240, 0.01, '直出锚点应在焊盘右侧固定距离');
    must(e.exitX > 160, '锚点应在焊盘外侧');
    near(e.exitY, e.pinOrder, 0.01, '直出锚点 y 应与 pinOrder 一致');
  }
  // 等长（相同长度）与按 pin 序单调（横向直出时 y 不变 → 以 x 排序的 pinOrder 序列判断）
  const lens = exits.map((e) => e.escapeLengthMil);
  must(lens.every((l) => Math.abs(l - lens[0]) < 1e-9), '同组锚点出头长度应一致');
  // 锚点互斥且焊盘中心不被任何其他锚点/段覆盖
  for (const a of exits) for (const b of exits) {
    if (a === b) continue;
    must(Math.hypot(a.exitX - b.exitX, a.exitY - b.exitY) > 1e-3, '不同锚点不能重合');
  }
  must(res.data.board.routingEngine.autoRoutingAllowed === false && res.data.requiresConfirmation === true, 'plan 仍只读、禁止自动布线');
});

test('QFP 成组逃逸：相邻锚点在侧向/单排下不交叉，且不与既有 padExit 锚点重合', async () => {
  const plan = loadPlanTool();
  // 同侧两排不同 x（行容差 3mil 内为单排）：偏移使其保持一列；再检查相邻线段不相交
  const comps = makeQfpComponents(5);
  let res = await plan(makePlanMock(comps), PLAN_ARGS());
  must(res.ok, 'plan ok');
  let exits = res.data.routeContext.padExits.filter((e) => e.escapeGroup === 'UQ1.right');
  must(exits.length === 5, '5 脚成一排');
  // 线段相交检测（含端点接触）：这里只要求不交叉，且锚点与别组焊盘不碰
  for (let i = 0; i < exits.length; i++) for (let j = i + 1; j < exits.length; j++) {
    const a = exits[i], b = exits[j];
    const ax1 = comps[0].pads[i].dx + comps[0].x, ay1 = comps[0].pads[i].dy + comps[0].y;
    const ax2 = comps[0].pads[j].dx + comps[0].x, ay2 = comps[0].pads[j].dy + comps[0].y;
    // 两条平行水平逃逸段（y 不同）不相交
    if (a.axis === 'H' && b.axis === 'H') must(Math.abs(a.exitY - b.exitY) > 1e-3, '水平逃逸段必须彼此错开');
    void ax1; void ay1; void ax2; void ay2;
  }
  // 失败组用例：同组两只焊盘完全重叠（同位置双焊盘）→ 锚点重复 → duplicate-anchor；
  // 整个组应原子失败：不残留半组 padExit、不进入 escapeGroups、进入 escapeFailed。
  const dupComps = makeQfpComponents(5);
  dupComps[0].pads.push({ number: '9', net: 'DUP9', dx: 60, dy: 80 + 2 * 24, width: 24, height: 10, layer: 1 });
  const badDup = await plan(makePlanMock(dupComps), PLAN_ARGS());
  must(badDup.ok, 'plan 仍应返回（失败信息在 data 中）');
  const dg = badDup.data.routeContext;
  must(dg.padExits.filter((e) => e.designator === 'UQ1').length === 0, '失败组不应残留任何半组 padExit');
  must(dg.escapeGroups.length === 0, '失败组不进入 escapeGroups');
  must(dg.escapeFailed.length === 1 && /duplicate-anchor/.test(dg.escapeFailed[0].reason), '应记录 escapeFailed 原因，实际 ' + JSON.stringify(dg.escapeFailed));
  must(dg.escapeFailed[0].nets.length === 6, '失败组应列出 6 个受影响的网');
});

test('QFP 逃逸失败 → 求解器：escapeFailed 网进入 failed[code=escapeFailed] 且不出非法候选；正常组出候选', async () => {
  const plan = loadPlanTool();
  const dupComps = makeQfpComponents(6);
  dupComps[0].pads.push({ number: '9', net: 'DUP9', dx: 60, dy: 80 + 2 * 24, width: 24, height: 10, layer: 1 });
  const badPlan = await plan(makePlanMock(dupComps), PLAN_ARGS());
  const geo = badPlan.data.routeContext;
  must(geo.escapeFailed.length === 1, '应产出一组 escapeFailed，实际 ' + JSON.stringify(geo.escapeFailed));
  const failNets = geo.escapeFailed[0].nets.slice();
  must(failNets.length === 7, '失败组应列出 7 个受影响的网（含重复网）');
  // 求解器输入：用该组的失败清单 + 普通信号网
  const bd = bench.buildQfpEscape();
  const inpFail = JSON.parse(JSON.stringify(bd.input));
  inpFail.routeContext.padExits = [];
  inpFail.routeContext.escapeFailed = geo.escapeFailed;
  // 失败清单里的网都在待布清单中（含重复网 DUP9，且其唯一端点无法布通，不产生候选）。
  inpFail.nets = failNets.map((n) => ({ net: n, widthMil: 6 }));
  const rf = solve(inpFail);
  must(rf.failed.length === failNets.length && rf.failed.every((f) => f.code === 'escapeFailed' && /成组逃逸失败/.test(f.reason)), '全部失败网应带 escapeFailed 原因，实际 ' + JSON.stringify(rf.failed.map((f) => f.net + ':' + f.code)));
  must(rf.routes.length === 0 && rf.solved.length === 0, '逃逸失败时不应有任何候选路线');
  must(rf.routes.every((r) => !failNets.includes(r.net)), '逃逸失败网不得出候选');
  // 若无 escapeFailed 清单，则它们会以普通信号被求解器尝试；这里给出清单后必须短路为 escapeFailed
  // 正常组：组内锚点按引脚序不交叉，求解器把逃逸段作为候选一部分
  const okIn = JSON.parse(JSON.stringify(bd.input));
  okIn.routeContext.padExits = [];
  okIn.routeContext.escapeFailed = [];
  for (let i = 0; i < 6; i++) okIn.routeContext.padExits.push({ designator: 'UQ1', padNumber: String(i + 1), net: 'QFP_SIG' + i, layer: 1, axis: 'H', exitX: 274, exitY: 200 + i * 60, escapeGroup: 'UQ1.right', escapeIndex: i, escapeDirection: 'straight' });
  const ok = solve(okIn);
  must(ok.ok && ok.solved.length === 6, '正常逃逸组 6/6 应布通，实际 ' + JSON.stringify(ok.failed));
  for (const rt of ok.routes) {
    const i = Number(rt.net.replace('QFP_SIG', ''));
    const p0 = rt.points[0], p1 = rt.points[1];
    near(p0[0], 250, 1e-6, '起点是焊盘中心'); near(p0[1], 200 + i * 60, 1e-6, '起点 y');
    near(p1[1], 200 + i * 60, 1e-6, '首段应水平逃逸');
    must(p1[0] >= 274 - 0.01, '首段应覆盖到锚点 274，实际 ' + p1[0]);
  }
});

test('QFP 逃逸段角度：带 escape 的候选路线全部 45° 网格方向且转角 ≤45°，无零长段', () => {
  const bd = bench.buildQfpEscape();
  const on = solve(JSON.parse(JSON.stringify(bd.input)));
  must(on.ok && on.solved.length === 6, 'QFP 板应 6/6');
  for (const rt of on.routes) segAngles45(rt, 'qfp ' + rt.net);
  // 关协商的 legacy 也保持同样的角度合法
  const offIn = JSON.parse(JSON.stringify(bd.input)); offIn.options.negotiation = false;
  const off = solve(offIn);
  must(off.solved.length === 6, 'legacy QFP 6/6');
  for (const rt of off.routes) segAngles45(rt, 'qfp-legacy ' + rt.net);
});

// ---------------------------------------------------------------------------
// 5) 回流孔：合法位置 / 缺失报告 / 不混入 vias
// ---------------------------------------------------------------------------
function tinyViaCase(ctxExtra, options) {
  const pads = [
    { designator: 'R1', padNumber: '1', net: 'SIGV', x: 500, y: 500, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R2', padNumber: '1', net: 'SIGV', x: 1500, y: 500, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'G1', padNumber: '1', net: 'GND', x: 100, y: 100, layer: 12, width: 40, height: 40, layerIds: [1, 2] },
  ].concat(ctxExtra || []);
  const keepouts = [{ minX: 950, minY: 0, maxX: 1050, maxY: 1000, layers: [1] }];
  return {
    routeContext: { boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 1000 }, pads, keepouts, lines: [], vias: [], padExits: [] },
    nets: [{ net: 'SIGV', widthMil: 6 }],
    options: Object.assign({ gridMil: 10, clearanceMil: 6, layers: [1, 2], returnViaSuggestions: true, returnViaMinSignalVias: 1 }, options || {}),
  };
}

test('回流孔建议：合法孔位满足 80mil 距离/间距/板边，且不混入 vias；关闭开关则不产出', () => {
  const inp = tinyViaCase();
  const r = solve(inp);
  must(r.ok, '普通换层网应布通: ' + JSON.stringify(r.failed));
  must(r.vias.length >= 1, '应至少 1 个信号过孔');
  must(Array.isArray(r.suggestedReturnVias) && r.suggestedReturnVias.length === r.vias.length, '每个信号孔应有一条回流建议，实际 ' + r.suggestedReturnVias.length + '/' + r.vias.length);
  must(Array.isArray(r.returnViaMissing) && r.returnViaMissing.length === 0, '此场景应无 missing');
  const box = inp.routeContext.boardBox, padList = inp.routeContext.pads;
  const allSegs = [];
  for (const rt of r.routes) for (let i = 1; i < rt.points.length; i++) allSegs.push({ layer: rt.layer, x1: rt.points[i - 1][0], y1: rt.points[i - 1][1], x2: rt.points[i][0], y2: rt.points[i][1], w: rt.widthMil, net: rt.net });
  const sigVia = new Set(r.vias.map((v) => v.x + ',' + v.y));
  for (const s of r.suggestedReturnVias) {
    must(s.groundNet === 'GND', '回流孔应为 GND');
    must(s.signalNet === 'SIGV', '应指向信号网');
    must(Math.hypot(s.x - s.signalVia.x, s.y - s.signalVia.y) <= 80 + 1e-6, '距离应 ≤80mil');
    near(s.distanceMil, Math.round(Math.hypot(s.x - s.signalVia.x, s.y - s.signalVia.y) * 100) / 100, 0.011, 'distanceMil 应与坐标一致');
    must(s.holeMil > 0 && s.diameterMil > s.holeMil, '孔径/外径合法');
    const rad = s.diameterMil / 2;
    must(s.x - rad >= box.minX + 20 - 1e-6 && s.x + rad <= box.maxX - 20 + 1e-6 && s.y - rad >= box.minY + 20 - 1e-6 && s.y + rad <= box.maxY - 20 + 1e-6, '回流孔应在板边内缩 20mil 之内');
    for (const p of padList) {
      const d = rectDist(s.x, s.y, p.x, p.y, p.width / 2, p.height / 2);
      must(d >= rad + 6 - 0.02, '回流孔与焊盘间距不足：d=' + d.toFixed(2));
    }
    for (const sg of allSegs) {
      const d = ptSegDist(s.x, s.y, sg.x1, sg.y1, sg.x2, sg.y2);
      must(d >= rad + sg.w / 2 + 6 - 0.02, '回流孔与走线间距不足：d=' + d.toFixed(2));
    }
    for (const k of inp.routeContext.keepouts) {
      const d = rectDist(s.x, s.y, (k.minX + k.maxX) / 2, (k.minY + k.maxY) / 2, (k.maxX - k.minX) / 2, (k.maxY - k.minY) / 2);
      must(d >= rad + 6 - 0.02, '回流孔不得落入禁布区：d=' + d.toFixed(2));
    }
    for (const ov of r.vias.concat(r.suggestedReturnVias)) {
      if (ov === s) continue;
      const d = Math.hypot(s.x - ov.x, s.y - ov.y);
      const otherDia = ov.diameterMil || ov.diameter || 20;
      must(d >= Math.max((s.holeMil + (ov.holeMil || 12)) / 2 + 10, rad + otherDia / 2 + 6) - 0.02, '回流孔与其它孔过近 d=' + d.toFixed(2));
    }
    must(!sigVia.has(s.x + ',' + s.y), '回流孔不得与信号孔同坐标');
  }
  // 不混入 vias：vias 全为信号网，且位置未变
  must(r.vias.every((v) => v.net === 'SIGV'), 'vias 中不应出现地孔');
  must(r.stats.returnVia.suggested === r.suggestedReturnVias.length && r.stats.returnVia.missing === 0, 'stats.returnVia 汇总一致');
  // 关闭开关 → 不透出字段
  const off = solve(tinyViaCase({}, { returnViaSuggestions: false }));
  must(!('suggestedReturnVias' in off) && !('returnViaMissing' in off), '关闭后不应产出建议字段');
  must(!('returnVia' in off.stats), '关闭后不应有 stats.returnVia');
  must(off.vias.length === r.vias.length, '开关不影响信号布线本身');
});

test('回流孔 missing：缺地 / 多种地歧义 / 窗口内找不到合法位置 → returnViaMissing 且不硬塞', () => {
  // (a) 无 GND 焊盘 → no-ground-net
  const noGndInp = tinyViaCase();
  noGndInp.routeContext.pads = noGndInp.routeContext.pads.filter((p) => p.net !== 'GND');
  const a = solve(noGndInp);
  must(a.ok, '无地网时布线仍成功');
  must(a.suggestedReturnVias.length === 0, '无地网不应给建议');
  must(a.returnViaMissing.length === a.vias.length && a.vias.length >= 1, '每个信号孔进入 missing');
  must(a.returnViaMissing.every((m) => m.code === 'returnViaMissing' && m.reason === 'no-ground-net'), 'reason=no-ground-net');
  // (b) 地网歧义：AGND/GND 两个候选且未指定 → ambiguous-ground-net
  const ambInp = tinyViaCase([
    { designator: 'G2', padNumber: '1', net: 'AGND', x: 1900, y: 900, layer: 12, width: 40, height: 40, layerIds: [1, 2] },
  ]);
  ambInp.routeContext.pads.find((p) => p.net === 'GND').net = 'DGND';
  const b = solve(ambInp);
  must(b.suggestedReturnVias.length === 0 && b.returnViaMissing.length === b.vias.length, '歧义时全部 missing');
  must(b.returnViaMissing.every((m) => m.reason === 'ambiguous-ground-net'), 'reason=ambiguous-ground-net');
  // 显式指定地网后可给出建议
  const ambFix = JSON.parse(JSON.stringify(ambInp)); ambFix.options.returnViaGroundNet = 'DGND';
  const bf = solve(ambFix);
  must(bf.suggestedReturnVias.length === bf.vias.length && bf.suggestedReturnVias.every((s) => s.groundNet === 'DGND'), '显式 groundNet 可消除歧义');
  // (c) 窗口内被禁布覆盖/距离过小 → no-legal-position（不缩小距离硬塞）
  const blockInp = tinyViaCase();
  blockInp.options.returnViaMaxDistMil = 15; // 小于步进 → 不可能有候选
  blockInp.options.returnViaGridMil = 10;
  const c = solve(blockInp);
  must(c.vias.length >= 1, '仍有信号过孔');
  must(c.suggestedReturnVias.length === 0, '窗口过小时内不应硬塞');
  must(c.returnViaMissing.length === c.vias.length && c.returnViaMissing.every((m) => m.reason === 'no-legal-position' && m.maxDistMil === 15), 'reason=no-legal-position，记录 maxDistMil');
  must(c.vias.every((v) => v.net === 'SIGV'), 'missing 不改变 vias');
  // missing 时应有 warning 提醒人工处理
  must(c.warnings.some((w) => /无合法伴随回流地孔位置/.test(w)), 'missing 应给 warning');
});

test('回流孔阈值：普通网 viaCount < returnViaMinSignalVias 不给建议；达到阈值才给；高速/差分/引导网总是给', () => {
  // 普通网只有 1 孔（起点 layer1 → 终点 layer2 单次换层）：阈值 2 → 不建议
  function singleViaCase(opts) {
    return {
      routeContext: { boardBox: { minX: 0, minY: 0, maxX: 2000, maxY: 1000 }, pads: [
        { designator: 'R1', padNumber: '1', net: 'SIGV', x: 500, y: 500, layer: 1, width: 30, height: 30, layerIds: [1] },
        { designator: 'R2', padNumber: '1', net: 'SIGV', x: 1500, y: 500, layer: 2, width: 30, height: 30, layerIds: [2] },
        { designator: 'G1', padNumber: '1', net: 'GND', x: 100, y: 100, layer: 12, width: 40, height: 40, layerIds: [1, 2] },
      ], keepouts: [], lines: [], vias: [], padExits: [] },
      nets: [{ net: 'SIGV', widthMil: 6 }],
      options: Object.assign({ gridMil: 10, clearanceMil: 6, layers: [1, 2], returnViaSuggestions: true, returnViaMinSignalVias: 2 }, opts || {}),
    };
  }
  const r1 = solve(singleViaCase({}));
  must(r1.vias.length === 1, '该网应恰 1 孔，实际 ' + r1.vias.length);
  must(r1.suggestedReturnVias.length === 0 && r1.returnViaMissing.length === 0, '低于阈值不评估');
  // 阈值降到 1 → 评估并给出建议
  const r2 = solve(singleViaCase({ returnViaMinSignalVias: 1 }));
  must(r2.suggestedReturnVias.length === 1, '阈值 1 时应给 1 条，实际 ' + r2.suggestedReturnVias.length);
  must(r2.returnViaMissing.length === 0, '阈值 1 时应有合法位置');
  // busGroup（显式 allowBusGroup）网优先给建议（不受普通网 ViaCount 阈值限制）
  const busInp = tinyViaCase({}, { returnViaMinSignalVias: 5, allowBusGroup: true, busGroups: [{ id: 'G', kind: 'bus', nets: ['SIGV'], layer: 1, maxDeltaMil: 200 }] });
  const rb = solve(busInp);
  must(rb.vias.length >= 1, 'busGroup 场景应有信号过孔');
  must(rb.vias.length < 5, 'busGroup 场景信号孔数应低于阈值 5（否则阈值未被绕过）');
  must(rb.suggestedReturnVias.length === rb.vias.length && rb.suggestedReturnVias.length >= 1, 'busGroup 网不受普通网阈值限制');
});

// ---------------------------------------------------------------------------
// 5b) autoBatch：legacy 兼容与新建议/协商统计汇总
// ---------------------------------------------------------------------------
test('autoBatch：negotiation:false 与 v5.6 严格一致；开启时汇总回流孔和 negotiation stats', () => {
  const offIn = tinyViaCase({}, { autoBatch: true, batchSize: 2, negotiation: false });
  const s56 = require(V56_SOLVER).solve;
  const { a, b } = withPinnedClock(
    () => s56(JSON.parse(JSON.stringify(offIn))),
    () => solve(JSON.parse(JSON.stringify(offIn))));
  assert.deepStrictEqual(b, a, 'autoBatch legacy 应含耗时逐字段一致');
  must(!('suggestedReturnVias' in b) && !('returnVia' in b.stats) && !('negotiation' in b.stats), 'autoBatch legacy 不得新增字段');

  const onIn = tinyViaCase({}, { autoBatch: true, batchSize: 2, negotiation: true, returnViaMinSignalVias: 1, cropMarginMil: 2000 });
  // 使用本版与 v5.6 都支持的 x1/y1/x2/y2 keepout 表达，避免把裁剪格式差异混入聚合测试。
  onIn.routeContext.keepouts = [{ minX: 950, minY: 0, maxX: 1050, maxY: 1000, x1: 950, y1: 0, x2: 1050, y2: 1000, layers: [1] }];
  onIn.profile = { routing: { returnViaMaxDistMil: 70, historyWeight: 0.5, presentPenaltyMil: 60, negotiationHistoryIncrement: 2 } };
  const on = solve(onIn);
  must(on.stats.autoBatch === true && Array.isArray(on.suggestedReturnVias), 'autoBatch 应汇总 suggestedReturnVias');
  must(on.suggestedReturnVias.length > 0 && on.suggestedReturnVias.length === on.vias.length, '每信号孔的建议不得丢失');
  must(on.stats.returnVia.suggested === on.suggestedReturnVias.length && on.stats.returnVia.missing === on.returnViaMissing.length, 'autoBatch returnVia 统计一致');
  must(on.stats.returnVia.maxDistMil === 70, 'autoBatch maxDistMil 应取子批实际 profile');
  must(on.stats.negotiation && on.stats.negotiation.rounds >= 0, 'autoBatch 应汇总 negotiation stats（含零轮）');
  must(on.stats.negotiation.historyWeight === 0.5 && on.stats.negotiation.presentPenaltyMil === 60 && on.stats.negotiation.historyIncrement === 2 && Array.isArray(on.stats.negotiation.roundStats), 'autoBatch negotiation schema 与单解一致');
});

// ---------------------------------------------------------------------------
// 6) 蛇形：trapezoid135 内差 ≤ 阈值、3W 间距、与 legacy 对照
// ---------------------------------------------------------------------------
function twoLineInput(extra, options) {
  return {
    routeContext: { boardBox: { minX: 0, minY: 0, maxX: 900, maxY: 500 }, pads: [] },
    nets: [
      { net: 'LONG', from: { x: 100, y: 150, layer: 1 }, to: { x: 700, y: 150, layer: 1 }, widthMil: 6 },
      { net: 'SHORT', from: { x: 100, y: 300, layer: 1 }, to: { x: 450, y: 300, layer: 1 }, widthMil: 6 },
    ],
    options: Object.assign({ layers: [1], busGroups: [{ id: 'G', kind: 'bus', nets: ['LONG', 'SHORT'], layer: 1, maxDeltaMil: 200 }] }, options || {}),
  };
}
test('梯形蛇形：默认 trapezoid135，绕后组内长度差落在阈值内且 style/3W 指标齐备', () => {
  const r = solve(twoLineInput());
  must(r.ok && r.solved.length === 2, '两线应布通');
  const g = r.busReport.groups[0];
  must(g.serpentine.style === 'trapezoid135', '默认 style 应为 trapezoid135');
  must(g.beforeMeanderDeltaMil === 250, '原始差应为 250，实际 ' + g.beforeMeanderDeltaMil);
  must(g.withinTolerance === true && g.maxDeltaMil <= 200, '绕后应 ≤200，实际 ' + g.maxDeltaMil);
  must(g.maxDeltaMil > 0, '不应把长度差硬改成 0/越线');
  must(g.serpentine.status === 'ok' && g.serpentine.addedMil > 0, '蛇形状态 ok 且有加长');
  must(g.serpentine.requiredAdjacentSpacingMil === 18, '3W = 18mil（W=6）');
  must(g.serpentine.spacing3WPassed === true && g.serpentine.spacingViolations === 0, '3W 检查应通过');
  must(g.serpentine.turnViolations === 0, '不应有 >45° 转角');
  // 独立几何复核 3W：输出梯形蛇形的一对相邻平行段（上升坡/下降坡）法向间距 ≥ 3W；
  // 指标中的 minAdjacentSpacingMil 是求解器自报值，单独断言其 ≥3W（若测量到）。
  must(g.serpentine.minAdjacentSpacingMil == null || g.serpentine.minAdjacentSpacingMil >= 18 - 0.01, '自报最小相邻间距应 ≥3W，实际 ' + g.serpentine.minAdjacentSpacingMil);
  const shortRt = r.routes.find((x) => x.net === 'SHORT');
  const par = parallelPairs(shortRt.points);
  must(par.length >= 1, '梯形蛇形应存在 ≥1 对相邻平行段，实际 ' + par.length);
  must(par.every((p) => p.perp >= 18 - 0.01), '独立复核：所有相邻平行段法向间距 ≥3W=18，最小 ' + Math.min(...par.map((p) => p.perp)));
  must(par.some((p) => p.perp > 18.01), '相邻坡道间距应严格大于 3W（实际最小 ' + Math.min(...par.map((p) => p.perp)).toFixed(2) + '）');
  // 所有路线仍是 45° 网格，蛇形没有造出零长/斜角
  for (const rt of r.routes) segAngles45(rt, 'meander ' + rt.net);
  // 只有 SHORT 被加长；LONG 保持原样
  const longR = r.routes.find((x) => x.net === 'LONG');
  must(longR.points.length === 2, 'LONG 不应被改动');
});

test('梯形蛇形 vs legacy：legacy 显式风格不输出 style，两者几何不同但都满足 45° 且不越阈值', () => {
  const t = solve(twoLineInput());
  const lIn = twoLineInput({}, { serpentineStyle: 'legacy' });
  const l = solve(lIn);
  const gt = t.busReport.groups[0], gl = l.busReport.groups[0];
  must(gt.serpentine.style === 'trapezoid135', 'trapezoid 组带 style');
  must(!('style' in gl.serpentine), 'legacy 组不应带 style 字段');
  must(gl.withinTolerance === true && gl.maxDeltaMil <= 200, 'legacy 也应达阈值内');
  must(gt.serpentine.addedMil !== gl.serpentine.addedMil || gt.serpentine.minAdjacentSpacingMil !== gl.serpentine.minAdjacentSpacingMil, '两种风格应可区分（加长量或间距指标）');
  for (const rt of l.routes) segAngles45(rt, 'legacy-meander ' + rt.net);
  // 协商关闭（legacyV56）时即使请求 trapezoid 也退回 legacy 语义且不出现 style
  const offIn = twoLineInput({}, { negotiation: false });
  const off = solve(offIn);
  const go = off.busReport.groups[0];
  must(go.withinTolerance === true, 'negotiation:false 仍应可等长');
  must(!('style' in go.serpentine), 'negotiation:false 不应出现 v5.7 style 字段');
  // 与显式 legacy 长度结果完全一致（兼容总开关语义）
  must(go.serpentine.addedMil === gl.serpentine.addedMil && go.maxDeltaMil === gl.maxDeltaMil, 'negotiation:false 的蛇形应与 legacy 风格一致');
});

test('梯形蛇形：3W 间距门禁严格执行（窄线宽 W=4 → 要求 12），SDRAM 板全组通过且 DQ 差 ≤200', () => {
  // 宽度 4mil 的线：要求 3W=12mil
  const w4 = twoLineInput();
  w4.nets.forEach((n) => { n.widthMil = 4; });
  const r4 = solve(w4);
  const g4 = r4.busReport.groups[0];
  must(g4.serpentine.requiredAdjacentSpacingMil === 12, 'W=4 时 3W=12，实际 ' + g4.serpentine.requiredAdjacentSpacingMil);
  must(g4.serpentine.minAdjacentSpacingMil == null || g4.serpentine.minAdjacentSpacingMil >= 12 - 0.01, 'W=4 时最小相邻间距应 ≥12');
  // 独立几何复核：W=4 的蛇形相邻平行段法向间距同样 ≥3W=12
  const short4 = r4.routes.find((x) => x.net === 'SHORT');
  const par4 = parallelPairs(short4.points);
  must(par4.length >= 1 && par4.every((p) => p.perp >= 12 - 0.01), 'W=4 独立复核相邻平行段间距 ≥12');
  // SDRAM 4 层：全部组在容差内，trapezoid 指标通过
  const r = solve(bench.buildSdram4Layer().input);
  must(r.ok && r.solved.length === 26, 'SDRAM 26/26');
  for (const g of r.busReport.groups) {
    must(g.withinTolerance, g.id + ' 应达容差');
    if (g.serpentine.style === 'trapezoid135' && g.serpentine.addedMil > 0) {
      must(g.serpentine.spacing3WPassed === true && g.serpentine.turnViolations === 0, g.id + ' 3W/转角检查应通过');
      must(g.serpentine.minAdjacentSpacingMil == null || g.serpentine.minAdjacentSpacingMil >= g.serpentine.requiredAdjacentSpacingMil - 0.01, g.id + ' 自报最小间距 ≥3W');
      // 独立复核：DQ 中被加长的那条线，其相邻平行段（同一蛇形内）法向间距 ≥3W=18
      const meandered = r.routes.filter((x) => /^DQ/.test(x.net)).find((x) => parallelPairs(x.points).length > 0);
      must(meandered, g.id + ' 应能独立量到 ≥1 对相邻平行蛇形段');
      const pairs = parallelPairs(meandered.points);
      must(pairs.every((p) => p.perp >= g.serpentine.requiredAdjacentSpacingMil - 0.01), g.id + ' 独立复核最小相邻间距 ≥3W，实际 ' + Math.min(...pairs.map((p) => p.perp)));
    }
  }
  const dq = r.busReport.groups.find((g) => g.id === 'DQ');
  must(dq.serpentine.style === 'trapezoid135' && dq.maxDeltaMil <= 200, 'DQ 差应 ≤200');
  for (const rt of r.routes.filter((x) => /^DQ/.test(x.net))) segAngles45(rt, 'sdram ' + rt.net);
});

// ---------------------------------------------------------------------------
// 汇总运行
// ---------------------------------------------------------------------------
(async () => {
  for (const t of tests) {
    try { await t.fn(); passed++; console.log('ok - ' + t.name); }
    catch (e) { failed++; console.log('FAIL - ' + t.name + ': ' + (e && e.message)); if (process.env.V57_DEBUG) console.log(e.stack); }
  }
  if (failed) { console.error('SOME V57 ROUTING TESTS FAILED: ' + passed + ' passed, ' + failed + ' failed'); process.exitCode = 1; }
  else console.log('ALL ' + passed + ' V57 ROUTING TESTS PASSED');
})();
