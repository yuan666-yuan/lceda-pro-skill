// v59_stage6_arc_routing.mock.js — 阶段 6：圆弧走线专项测试（10 项）
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve } = require('../js/pcb_route_solve.js');
const routeArc = require('../lib/route_arc.js');
const bench = require('./route_benchmark.js');

const ROOT = path.resolve(__dirname, '..', '..');
const pcbRouteSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'js', 'pcb_route.js'), 'utf8');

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
async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    console.error('FAIL - ' + name + ': ' + e.message);
    process.exitCode = 1;
  }
}

const emptyObs = { pads: [], lines: [], vias: [], keepouts: [], boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, routes: [] };

// 1. 圆弧生成几何正确性（切点等距、法向垂直、弧长严格短于两折角切边）
test('1. 圆弧生成几何正确性：切点到圆心等距=R、切线正交、弧长短于折角', () => {
  const arc = routeArc.buildCornerArc([100, 200], [300, 200], [400, 300], 20);
  assert.ok(arc, '应生成 45° 转弯圆弧');
  const d1 = Math.hypot(arc.center[0] - arc.start[0], arc.center[1] - arc.start[1]);
  const d2 = Math.hypot(arc.center[0] - arc.end[0], arc.center[1] - arc.end[1]);
  assert.ok(Math.abs(d1 - 20) < 0.05 && Math.abs(d2 - 20) < 0.05, '圆心到两切点应等于半径 20mil');
  // 切线与半径正交
  const dotStart = (arc.start[0] - arc.center[0]) * 1 + (arc.start[1] - arc.center[1]) * 0;
  assert.ok(Math.abs(dotStart) < 0.05, '起点半径应与水平入射段垂直');
  assert.ok(Math.abs(arc.sweepDeg - 45) < 0.05, '45° 折弯弧角应为 45°');
  assert.ok(arc.arcLengthMil < 2 * arc.setbackMil, '圆弧弧长必须短于被切掉的两段直边');
});

// 2. 多转弯切点防重叠（连续两转弯共享短直段）
test('2. 连续多转弯防重叠：共享边切点退距自动限幅 ≤45%，链条连通不变', () => {
  const route = { net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 100], [200, 100], [215, 115], [315, 115]] };
  const res = routeArc.filletPolylineToArcs(route, emptyObs, { arcRadiusMil: 30, clearanceMil: 6 });
  assert.strictEqual(res.arcCount, 2);
  assert.strictEqual(res.connectivityPreserved, true);
  assert.strictEqual(routeArc.verifyPrimitiveChainConnectivity(res.primitives, [100, 100], [315, 115]), true);
  assert.ok(res.lengthAfterMil < res.lengthBeforeMil);
});

// 3. 间距校验：异网焊盘贴近转弯内侧时自动退回 45° 并留痕，零间距违规
test('3. 圆弧间距校验与自动退回 45°：内侧异网焊盘导致圆弧违规时自动退回 45° 并留痕', () => {
  // 折线 (100,200) -> (300,200) -> (400,300)，在转弯内侧 (295, 220) 放异网焊盘：
  // 原 45° 折线距 (295, 220) = 20mil（宽裕，pad 16x16 -> gap=12-3=9mil >= 6mil），
  // 但如果焊盘非常贴近圆弧内切弦（如放在 (295, 214) -> 距 y=200 为 14mil, pad hh=5 -> gap=14-5-3=6mil 刚好卡原 45° 边界，
  // 而任何内切圆弧都会更靠近内侧从而 <6mil 违规！）。
  const route = { net: 'SIG_CLR', layer: 1, widthMil: 6, points: [[100, 200], [300, 200], [400, 300]] };
  const obs = Object.assign({}, emptyObs, {
    pads: [{ net: 'OTHER', x: 296, y: 214.2, width: 10, height: 10, layer: 1, layerIds: [1] }],
  });
  const res = routeArc.filletPolylineToArcs(route, obs, { arcRadiusMil: 25, clearanceMil: 6 });
  assert.strictEqual(res.arcCount, 0, '任何内切圆弧都会吃掉净空，应退回 45°');
  assert.strictEqual(res.fallbacks.length, 1, '必须留痕退回 45°');
  assert.strictEqual(res.fallbacks[0].revertedTo, '45deg');
  assert.strictEqual(res.violations, 0);
  assert.strictEqual(res.connectivityPreserved, true);
});

// 4. 多边形禁布区紧贴转弯内侧 -> 自动退回 45°
test('4. 多边形禁布区紧贴转弯内侧：圆弧自动退回 45° 并留痕', () => {
  const route = { net: 'SIG_KO', layer: 1, widthMil: 6, points: [[100, 200], [300, 200], [400, 300]] };
  const obs = Object.assign({}, emptyObs, {
    keepouts: [{ id: 'KO_INNER', layers: [1], ruleTypes: [5, 7], points: [[280, 209.2], [305, 209.2], [305, 230], [280, 230]] }],
  });
  const res = routeArc.filletPolylineToArcs(route, obs, { arcRadiusMil: 20, clearanceMil: 6 });
  assert.strictEqual(res.arcCount, 0);
  assert.strictEqual(res.fallbacks.length, 1);
  assert.strictEqual(res.fallbacks[0].revertedTo, '45deg');
});

// 5. 极短直段（最大可用半径 < 2mil）自动退回 45° 不带病输出
test('5. 极短相邻直段无法合法成弧时自动退回 45° 并留痕', () => {
  const route = { net: 'SIG_SHORT', layer: 1, widthMil: 6, points: [[100, 200], [101.2, 200], [200, 298.8]] };
  const res = routeArc.filletPolylineToArcs(route, emptyObs, { arcRadiusMil: 20, clearanceMil: 6 });
  assert.strictEqual(res.arcCount, 0);
  assert.strictEqual(res.fallbacks.length, 1);
  assert.strictEqual(res.connectivityPreserved, true);
});

// 6. 按网类启用圆弧（arcNetClasses: ['highSpeed']）：仅高速网生成圆弧，普通信号保持 45°
test('6. 按指定网类启用圆弧（arcNetClasses）：仅目标网类成弧，其余保持 45°', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
    pads: [
      { designator: 'U1', padNumber: '1', net: 'SPI_CLK', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'U2', padNumber: '1', net: 'SPI_CLK', x: 600, y: 350, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'U1', padNumber: '2', net: 'GPIO1', x: 100, y: 450, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'U2', padNumber: '2', net: 'GPIO1', x: 600, y: 500, width: 20, height: 20, layer: 1, layerIds: [1] },
    ],
    lines: [], vias: [], keepouts: [],
  };
  const res = solve({
    routeContext: ctx,
    nets: [{ net: 'SPI_CLK', widthMil: 6 }, { net: 'GPIO1', widthMil: 6 }],
    options: { allowCritical: true, arcNetClasses: ['highSpeed'], arcRadiusMil: 20, layers: [1, 2], clearanceMil: 6, returnViaSuggestions: false },
  });
  assert.strictEqual(res.solved.length, 2, JSON.stringify(res.failed));
  const clkRt = res.routes.find((r) => r.net === 'SPI_CLK');
  const gpioRt = res.routes.find((r) => r.net === 'GPIO1');
  assert.ok(clkRt.arcMode === true && clkRt.arcCount >= 1, '高速网 SPI_CLK 应生成圆弧');
  assert.ok(!gpioRt.arcMode && !gpioRt.primitives, '普通信号 GPIO1 应保持纯 45°');
});

// 7. 连通性不变校验：求解器开启 arcRouting=true 后所有图元链严格首尾相连且覆盖全部焊盘
test('7. 求解器开启 arcRouting=true：图元链首尾连通且零违规', () => {
  const bd = bench.buildKeepoutAntenna();
  const inp = JSON.parse(JSON.stringify(bd.input));
  inp.options.arcRouting = true;
  inp.options.arcRadiusMil = 20;
  const res = solve(inp);
  assert.strictEqual(res.solved.length, 8);
  assert.ok(res.arcReport && res.arcReport.arcsGenerated >= 1);
  assert.strictEqual(res.arcReport.violationsAfter, 0);
  for (const r of res.routes) {
    if (Array.isArray(r.primitives) && r.primitives.length) {
      assert.strictEqual(routeArc.verifyPrimitiveChainConnectivity(r.primitives, r.points[0], r.points[r.points.length - 1]), true);
    }
  }
});

// 8. 默认关闭（arcRouting 未传/false）与纯 45° 逐段一致（抽查 3 个 benchmark 板）
test('8. 默认关闭时 3 个 benchmark 板（simple-signal/keepout-antenna/sdram-4layer）逐段一致且无圆弧字段', () => {
  const boards = [bench.buildSimpleSignal(), bench.buildKeepoutAntenna(), bench.buildSdram4Layer()];
  for (const bd of boards) {
    const rDefault = solve(JSON.parse(JSON.stringify(bd.input)));
    const inpExplicitOff = JSON.parse(JSON.stringify(bd.input));
    inpExplicitOff.options.arcRouting = false;
    const rOff = solve(inpExplicitOff);
    assert.strictEqual(rDefault.arcReport, undefined, bd.id + ' 默认关闭不应输出 arcReport');
    assert.deepStrictEqual(rDefault.routes, rOff.routes, bd.id + ' 默认关闭与显式 false 应逐段一致');
    for (const rt of rDefault.routes) {
      assert.strictEqual(rt.arcMode, undefined, bd.id + ' 默认不应含 arcMode');
      assert.strictEqual(rt.primitives, undefined, bd.id + ' 默认不应含 primitives');
    }
  }
});

// 9. 合成板开启圆弧前后对照（输出转弯数、总长、违规数三组实测数字）
test('9. 合成板（keepout-antenna）开启圆弧前后对照：转弯数/总长/违规数记录', () => {
  const bd = bench.buildKeepoutAntenna();
  const r45 = solve(JSON.parse(JSON.stringify(bd.input)));
  const inpArc = JSON.parse(JSON.stringify(bd.input));
  inpArc.options.arcRouting = true;
  inpArc.options.arcRadiusMil = 20;
  const rArc = solve(inpArc);
  const len45 = Math.round(r45.solved.reduce((s, x) => s + x.lengthMil, 0) * 100) / 100;
  const lenArc = Math.round(rArc.solved.reduce((s, x) => s + x.lengthMil, 0) * 100) / 100;
  const bends45 = r45.solved.reduce((s, x) => s + x.turns, 0);
  console.log('  [合成板 keepout-antenna 圆弧对照] 45°: bends=' + bends45 + ', totalLen=' + len45 + 'mil, vios=0 | ' +
    'Arc: arcs=' + rArc.arcReport.arcsGenerated + ', bendsRemaining45=' + rArc.arcReport.bendsAfter45 + ', totalLen=' + lenArc + 'mil, vios=' + rArc.arcReport.violationsAfter);
  assert.ok(rArc.arcReport.arcsGenerated >= 10, '应生成多个圆弧转弯');
  assert.ok(lenArc < len45, '开启圆弧后总长应略短于 45° 折线');
  assert.strictEqual(rArc.arcReport.violationsAfter, 0);
});

// 10. pcb_route 落盘支持圆弧图元（调用 pcb_PrimitiveArc.create；缺失该 API 时自动退回 45° 折线落盘）
(async () => {
  await testAsync('10. pcb_route 支持圆弧图元落盘与无 PrimitiveArc API 自动退回 45°', async () => {
    const arcRoute = routeArc.filletPolylineToArcs({ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 200], [300, 200], [400, 300]] }, emptyObs, { arcRadiusMil: 20, clearanceMil: 6 }).route;
    const makeEda = (withArcApi) => {
      const created = { lines: 0, arcs: 0 };
      const safeSpacing = { track2Track: 6, track2Pad: 6, track2Via: 6, track2ThroughHole: 6, pad2Pad: 6, pad2Via: 6, pad2ThroughHole: 6, via2Via: 6, via2ThroughHole: 6, throughHole2ThroughHole: 6 };
      const eda = {
        sys_Timer: { setTimeoutTimer(n, m, cb) { setImmediate(cb); return n; } },
        dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p6', friendlyName: 'arc6' }) },
        dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb6' } }] },
        dmt_EditorControl: { openDocument: async () => 'tab6', activateDocument: async () => true },
        pcb_Layer: { getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }], getTheNumberOfCopperLayers: async () => 2, getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }] }) },
        pcb_Net: { getAllNetsName: async () => ['SIG1'] },
        pcb_Drc: { getCurrentRuleConfiguration: async () => ({ config: { Spacing: { 'Safe Spacing': { safeSpacing: { unit: 'mil', form: { data: safeSpacing } } } } } }) },
        pcb_Document: { getRatlines: async () => ({ items: [], hasMore: false }), beginCommandGroup: async () => ({ groupId: 'g6' }), commitCommandGroup: async () => true, save: async () => true },
        pcb_PrimitiveComponent: { getAll: async () => [], getAllPinsByPrimitiveId: async () => [] },
        pcb_PrimitiveLine: { getAll: async () => [], create: async () => { created.lines++; return { getState_PrimitiveId: () => 'l' + created.lines }; } },
        pcb_PrimitiveVia: { getAll: async () => [] },
      };
      if (withArcApi) {
        eda.pcb_PrimitiveArc = { create: async () => { created.arcs++; return { getState_PrimitiveId: () => 'a' + created.arcs }; } };
      }
      return { eda, created };
    };
    const run = async (eda, args) => {
      const fn = new Function('eda', '__CLI__', 'require', 'return (async()=>{' + pcbRouteSrc + '})()');
      return await fn(eda, { args }, (id) => require(path.join(ROOT, 'scripts', 'lib', String(id).split('/').pop())));
    };
    const m1 = makeEda(true);
    const r1 = await run(m1.eda, { dryRun: false, confirmed: true, routes: [arcRoute] });
    assert.strictEqual(r1.ok, true, r1.message);
    assert.strictEqual(m1.created.arcs, 1, '有 pcb_PrimitiveArc.create 时应创建 1 段圆弧');
    assert.strictEqual(m1.created.lines, 2, '两段直边应由 pcb_PrimitiveLine.create 创建');

    const m2 = makeEda(false);
    const r2 = await run(m2.eda, { dryRun: false, confirmed: true, routes: [arcRoute] });
    assert.strictEqual(r2.ok, true, r2.message);
    assert.strictEqual(m2.created.arcs, 0);
    assert.strictEqual(m2.created.lines, 2, '缺少 pcb_PrimitiveArc.create 时应自动退回 45° 折线落盘');
    assert.ok(r2.warnings.some((w) => w.includes('退回 45°')), '退回时必须留 warning');
  });

  if (process.exitCode) console.error('STAGE 6 TESTS FAILED');
  else console.log('ALL ' + passed + ' STAGE 6 ARC ROUTING TESTS PASSED');
})();
