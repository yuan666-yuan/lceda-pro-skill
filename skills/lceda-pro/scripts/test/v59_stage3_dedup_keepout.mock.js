// v59_stage3_dedup_keepout.mock.js — 阶段 3：VIA_DEDUP_CONFLICT 三招降级 + keepout 三处统一专项测试（10 项）
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve } = require('../js/pcb_route_solve.js');
const routeDrc = require('../lib/route_drc.js');
const routeGeom = require('../lib/route_geom.js');

const ROOT = path.resolve(__dirname, '..', '..');
const pcbRouteSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'js', 'pcb_route.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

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

// 构造一个必然在 (200, 200) 附近换层的跨层单网场景（Layer 1 -> Layer 2），并在 (keepX, keepY) 放同网已有过孔，
// 在两者之间放置异网焊盘/禁布墙阻断直接 mergeEndpoint，从而精确触发三招降级。
function makeViaConflictCase(net, keepX, keepY, extraKeepouts, extraOpts) {
  const keepouts = [
    // 层 1 竖墙迫使在 x=200 之前换到层 2
    { minX: 220, minY: 0, maxX: 260, maxY: 400, layers: [1] },
  ].concat(extraKeepouts || []);
  return {
    nets: [{ net, widthMil: 6 }],
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 500, maxY: 400 },
      pads: [
        { designator: 'U1', padNumber: '1', net, x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
        { designator: 'U2', padNumber: '1', net, x: 400, y: 200, width: 20, height: 20, layer: 2, layerIds: [2] },
      ],
      lines: [],
      vias: [{ net, x: keepX, y: keepY, hole: 12, diameter: 20 }],
      keepouts,
    },
    options: Object.assign({
      gridMil: 5, layers: [1, 2], clearanceMil: 6,
      viaHoleMil: 12, viaDiameterMil: 20, holeToHoleMil: 10,
      ripUp: false, returnViaSuggestions: false,
    }, extraOpts || {}),
  };
}

// 辅助：先探出无冲突时该网换层过孔的实际位置
function probeViaPos() {
  const probe = solve({
    nets: [{ net: 'PROBE', widthMil: 6 }],
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 500, maxY: 400 },
      pads: [
        { designator: 'U1', padNumber: '1', net: 'PROBE', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
        { designator: 'U2', padNumber: '1', net: 'PROBE', x: 400, y: 200, width: 20, height: 20, layer: 2, layerIds: [2] },
      ],
      lines: [], vias: [],
      keepouts: [{ minX: 220, minY: 0, maxX: 260, maxY: 400, layers: [1] }],
    },
    options: { gridMil: 5, layers: [1, 2], clearanceMil: 6, viaHoleMil: 12, viaDiameterMil: 20, ripUp: false, returnViaSuggestions: false },
  });
  assert.strictEqual(probe.solved.length, 1);
  assert.ok(probe.vias.length >= 1, '探测场景应生成换层过孔');
  return probe.vias[0];
}

const baseVia = probeViaPos();

// 1. 招 1：skip_merge（直接合并被层 1 局部禁布挡住，但孔边净距 = 20 - 12 = 8mil >= 4mil -> 跳过合并并留痕）
test('1. VIA_DEDUP 招 1（skip_merge）：合并受阻且孔距≥4mil 时跳过合并、布通并留痕', () => {
  // baseVia 在 (vx, vy)；把同网已有孔放 (vx, vy + 20)，中心距 20mil -> holeGap = 8mil < 10mil 触发冲突，且 >= 4mil；
  // 在 (vx, vy + 10) 放一块只影响层 1 改接的小禁布，使 mergeEndpoint 失败，但两孔本身不违规。
  const keepY = baseVia.y + 20;
  const blocker = { minX: baseVia.x - 4, minY: baseVia.y + 8, maxX: baseVia.x + 4, maxY: baseVia.y + 12, layers: [1], clearanceMil: 0 };
  // 让 via 本身与 blocker 距离 8mil > 6mil? 稍调整：blocker 放层 2 阻断层 2 改接，或用 viaDedupMinSkipHoleGapMil=4 且放一块只在两者中点阻断改接的小障碍
  // 更直接：放 keep 在 (vx + 20, vy) 位于层 1 墙(x=220..260)右侧/内部，使层 1 无法改接到 keep，但 holeGap=8mil >= 4mil！
  const keepX = baseVia.x + 20;
  const inp = makeViaConflictCase('KEY3', keepX, baseVia.y, [], {});
  const res = solve(inp);
  assert.strictEqual(res.solved.length, 1, 'KEY3 不应被静默撤回：' + JSON.stringify(res.failed));
  const deg = res.stats.dedup.degradations.find((d) => d.net === 'KEY3');
  assert.ok(deg, 'stats.dedup.degradations 应留痕');
  assert.strictEqual(deg.strategy, 'skip_merge', '应命中招 1 skip_merge，实际: ' + deg.strategy);
  assert.ok(res.solved[0].viaDedupDegradations && res.solved[0].viaDedupDegradations[0].strategy === 'skip_merge');
});

// 2. 招 2：nudge_via（禁用 skip_merge 或孔距 < 4mil 时，微调偏移 4..15mil 满足 10mil 孔距并合法改接）
test('2. VIA_DEDUP 招 2（nudge_via）：无法 skip_merge 时微调孔位偏移并留痕', () => {
  // 把 keep 放 (vx + 15, vy) -> holeGap = 3mil < 4mil，招 1 拒绝，且位于层 1 墙方向导致 mergeEndpoint 失败 -> 触发招 2 nudge_via！
  const inp = makeViaConflictCase('PC6', baseVia.x + 15, baseVia.y, [], { viaDedupAllowSkipMerge: false });
  const res = solve(inp);
  assert.strictEqual(res.solved.length, 1, 'PC6 应通过 nudge_via 布通：' + JSON.stringify(res.failed));
  const deg = res.stats.dedup.degradations.find((d) => d.net === 'PC6');
  assert.ok(deg, '应有降级留痕');
  assert.strictEqual(deg.strategy, 'nudge_via', '应命中招 2 nudge_via，实际: ' + deg.strategy);
  assert.ok(deg.offsetMil >= 4 && deg.offsetMil <= 15.01, '微调距离应在 4..15mil');
  // 校验微调后与 keep 的孔距 >= 10mil
  const fv = deg.finalVia;
  const newGap = Math.hypot(fv.x - (baseVia.x + 15), fv.y - baseVia.y) - 12;
  assert.ok(newGap >= 10 - 1e-4, '微调后孔距应满足 ≥10mil，实际 ' + newGap);
});

// 3. 招 3：relocate_adjacent（skip_merge 关闭 + 周围 15mil 放同网冲突孔迫使 4..15mil 全被拒 -> 换 18..40mil 相邻合法孔位）
test('3. VIA_DEDUP 招 3（relocate_adjacent）：微调全部受阻时换相邻合法孔位并留痕', () => {
  const inp = makeViaConflictCase('PA5', baseVia.x + 15, baseVia.y, [], { viaDedupAllowSkipMerge: false });
  // 在 baseVia 左侧/上下 12mil 范围内再放几个同网已有孔（或把 holeToHoleMil 提高到 25mil），使 4..15mil 微调全不满足孔距，必须跳到 18..40mil！
  inp.options.holeToHoleMil = 25;
  const res = solve(inp);
  assert.strictEqual(res.solved.length, 1, 'PA5 应通过 relocate_adjacent 布通：' + JSON.stringify(res.failed));
  const deg = res.stats.dedup.degradations.find((d) => d.net === 'PA5');
  assert.ok(deg, '应有降级留痕');
  assert.strictEqual(deg.strategy, 'relocate_adjacent', '应命中招 3 relocate_adjacent，实际: ' + deg.strategy);
  assert.ok(deg.offsetMil >= 18 - 1e-4 && deg.offsetMil <= 40.01);
});

// 4. 三招全失败 -> 明确标 failed (VIA_DEDUP_CONFLICT) 且含完整策略失败留痕，不静默撤回
test('4. VIA_DEDUP 三招全失败：标 failed（VIA_DEDUP_CONFLICT）且留痕 attemptedStrategies', () => {
  const inp = makeViaConflictCase('STUCK_NET', baseVia.x + 15, baseVia.y, [], {
    viaDedupAllowSkipMerge: false,
    holeToHoleMil: 120, // 超大孔距使 4..40mil 全无法满足
  });
  const res = solve(inp);
  assert.strictEqual(res.solved.length, 0);
  assert.strictEqual(res.failed.length, 1);
  const f = res.failed[0];
  assert.strictEqual(f.net, 'STUCK_NET');
  assert.strictEqual(f.code, 'VIA_DEDUP_CONFLICT');
  assert.deepStrictEqual(f.attemptedStrategies, ['skip_merge', 'nudge_via', 'relocate_adjacent']);
  assert.ok(f.strategyErrors && f.strategyErrors.skip_merge && f.strategyErrors.nudge_via && f.strategyErrors.relocate_adjacent);
});

// 5. 合成复现 KEY3 / PC6 / PA5 三网同批冲突：全部布通或明确 failed+原因，静默撤回 = 0
test('5. KEY3/PC6/PA5 三网同批合成冲突：零静默撤回且三网均计账', () => {
  const nets = ['KEY3', 'PC6', 'PA5'];
  const pads = [], vias = [];
  for (let i = 0; i < nets.length; i++) {
    const y = 100 + i * 100;
    pads.push({ designator: 'U1', padNumber: String(i + 1), net: nets[i], x: 100, y, width: 20, height: 20, layer: 1, layerIds: [1] });
    pads.push({ designator: 'U2', padNumber: String(i + 1), net: nets[i], x: 420, y, width: 20, height: 20, layer: 2, layerIds: [2] });
    vias.push({ net: nets[i], x: baseVia.x + 20, y, hole: 12, diameter: 20 });
  }
  const res = solve({
    nets: nets.map((net) => ({ net, widthMil: 6 })),
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 520, maxY: 420 },
      pads, lines: [], vias,
      keepouts: [{ minX: 220, minY: 0, maxX: 260, maxY: 420, layers: [1] }],
    },
    options: { gridMil: 5, layers: [1, 2], clearanceMil: 6, ripUp: false, returnViaSuggestions: false },
  });
  assert.strictEqual(res.solved.length + res.failed.length, 3, '三网必须全部明确计账（静默撤回=0）');
  assert.strictEqual(res.solved.length, 3, '降级后三网应全部布通：' + JSON.stringify(res.failed));
});

// 6. 非矩形多边形禁布区：求解器自动绕开斜边五边形禁布区
test('6. Keepout 多边形避让：求解器绕开非矩形五边形禁布区且零侵入', () => {
  const pentagon = {
    id: 'KEEPOUT_ANT_POLY',
    layers: [1, 2],
    ruleTypes: [5, 7],
    points: [[250, 140], [340, 140], [370, 210], [295, 270], [230, 210]],
  };
  const res = solve({
    nets: [{ net: 'POLY_SIG', widthMil: 6 }],
    routeContext: {
      boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
      pads: [
        { designator: 'R1', padNumber: '1', net: 'POLY_SIG', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
        { designator: 'R2', padNumber: '1', net: 'POLY_SIG', x: 500, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      ],
      lines: [], vias: [], keepouts: [pentagon],
    },
    options: { gridMil: 5, layers: [1, 2], clearanceMil: 6, returnViaSuggestions: false },
  });
  assert.strictEqual(res.solved.length, 1, JSON.stringify(res.failed));
  for (const r of res.routes) {
    for (let i = 1; i < r.points.length; i++) {
      const hits = routeDrc.checkSegmentKeepouts({ net: r.net, layer: r.layer, widthMil: r.widthMil, a: r.points[i - 1], b: r.points[i] }, [pentagon], 6);
      assert.strictEqual(hits.length, 0, '求解器路径不应触碰五边形禁布区：' + JSON.stringify(hits));
    }
  }
});

// 7. Keepout ruleTypes 过滤：[7](仅禁铺铜) 不拦截走线，[5,7] 拦截走线与过孔
test('7. Keepout ruleTypes 口径一致：[7]仅禁铺铜不禁布线，[5,7]同时拦截走线与过孔', () => {
  const polyPourOnly = { id: 'KO_POUR', layers: [1], ruleTypes: [7], points: [[200, 150], [300, 150], [300, 250], [200, 250]] };
  const polyRoutePour = { id: 'KO_BOTH', layers: [1], ruleTypes: [5, 7], points: [[200, 150], [300, 150], [300, 250], [200, 250]] };
  const seg = { net: 'SIG1', layer: 1, widthMil: 6, a: [150, 200], b: [350, 200] };
  const via = { net: 'SIG1', x: 250, y: 200, diameterMil: 20 };
  assert.strictEqual(routeDrc.checkSegmentKeepouts(seg, [polyPourOnly], 6).length, 0);
  assert.strictEqual(routeDrc.checkViaKeepouts(via, [polyPourOnly], 6).length, 0);
  assert.strictEqual(routeDrc.checkSegmentKeepouts(seg, [polyRoutePour], 6).length, 1);
  assert.strictEqual(routeDrc.checkViaKeepouts(via, [polyRoutePour], 6).length, 1);
});

// 8-10. Keepout 三处一致性（route_drc / route_geom / pcb_route dryRun 均拦多边形禁布走线与过孔，且安全走线全放行）
function makeRouteMockEda(prohibitedRegions) {
  const safeSpacing = {
    track2Track: 6, track2Pad: 6, track2Via: 6, track2ThroughHole: 6,
    pad2Pad: 6, pad2Via: 6, pad2ThroughHole: 6,
    via2Via: 6, via2ThroughHole: 6, throughHole2ThroughHole: 6,
  };
  return {
    sys_Timer: { setTimeoutTimer(name, ms, cb) { setImmediate(cb); return name; } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'keepout-test' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', pcb: { uuid: 'pcb1' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab1', activateDocument: async () => true },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }] }),
    },
    pcb_Net: { getAllNetsName: async () => ['SIG1'] },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => ({
        config: { Spacing: { 'Safe Spacing': { safeSpacing: { unit: 'mil', form: { data: safeSpacing } } } } },
      }),
    },
    pcb_Document: {
      getRatlines: async () => ({ items: [{ net: 'SIG1', from: { x: 100, y: 200 }, to: { x: 400, y: 200 } }], hasMore: false }),
      save: async () => true,
    },
    pcb_PrimitiveComponent: { getAll: async () => [], getAllPinsByPrimitiveId: async () => [] },
    pcb_PrimitivePad: { getAll: async () => [] },
    pcb_PrimitiveLine: { getAll: async () => [] },
    pcb_PrimitiveVia: { getAll: async () => [] },
    pcb_PrimitiveProhibitedRegion: { getAll: async () => prohibitedRegions },
    pcb_MathPolygon: { createPolygon: (x) => x },
  };
}

async function runPcbRoute(eda, args) {
  const fn = new Function('eda', '__CLI__', 'require', 'return (async()=>{' + pcbRouteSrc + '})()');
  const localRequire = (id) => {
    if (String(id).includes('pad_geometry')) return require('../lib/pad_geometry.js');
    if (String(id).includes('route_drc')) return require('../lib/route_drc.js');
    if (String(id).includes('mutation_outcome')) return require('../lib/mutation_outcome.js');
    return require(id);
  };
  return await fn(eda, { args }, localRequire);
}

(async () => {
  const polyKeepout = { id: 'KEEPOUT_POLY_1', layers: [1], ruleTypes: [5, 7], points: [[200, 160], [300, 160], [320, 240], [180, 240]] };
  const liveRegionObj = {
    getState_Name: () => 'KEEPOUT_POLY_1',
    getState_Layer: () => 1,
    getState_RuleTypes: () => [5, 7],
    getState_Polygon: () => ({ points: polyKeepout.points.map(([x, y]) => ({ x, y })) }),
  };

  await testAsync('8. Keepout 三处一致性（穿越多边形禁布走线）：route_geom + pcb_route dryRun 同步拦截', async () => {
    const badSeg = { net: 'SIG1', layer: 1, widthMil: 6, a: [100, 200], b: [400, 200] };
    const geomHits = routeGeom.segmentViolations(badSeg, { keepouts: [polyKeepout] }, { clearanceMil: 6 });
    assert.ok(geomHits.some((v) => v.kind === 'keepout'), 'route_geom 应拦穿越禁布多边形的走线');

    const res = await runPcbRoute(makeRouteMockEda([liveRegionObj]), {
      dryRun: true,
      routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 200], [400, 200]] }],
    });
    assert.strictEqual(res.data.clearance.passed, false, 'pcb_route dryRun 应拦截穿越 ProhibitedRegion 的走线');
    assert.ok(res.data.clearance.violations.some((v) => v.subType === 'trace-keepout'), '违规类型应为 trace-keepout');
  });

  await testAsync('9. Keepout 三处一致性（过孔落入禁布多边形）：route_geom + pcb_route dryRun 同步拦截', async () => {
    const badVia = { net: 'SIG1', x: 250, y: 200, holeMil: 12, diameterMil: 20 };
    const geomHits = routeGeom.viaViolations(badVia, { keepouts: [polyKeepout] }, { clearanceMil: 6 });
    assert.ok(geomHits.some((v) => v.kind === 'keepout'), 'route_geom 应拦落入禁布多边形的过孔');

    const res = await runPcbRoute(makeRouteMockEda([liveRegionObj]), {
      dryRun: true,
      routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 200], [100, 100], [400, 100], [400, 200]] }],
      vias: [badVia],
      allowRightAngle: true,
    });
    assert.strictEqual(res.data.clearance.passed, false, 'pcb_route dryRun 应拦截落入禁布多边形的过孔');
    assert.ok(res.data.clearance.violations.some((v) => v.subType === 'via-keepout'), '违规类型应为 via-keepout');
  });

  await testAsync('10. Keepout 三处一致性（合法绕行路径）：求解器产出被 route_geom 与 pcb_route dryRun 同步放行', async () => {
    const solved = solve({
      nets: [{ net: 'SIG1', widthMil: 6 }],
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 500, maxY: 400 },
        pads: [
          { designator: 'R1', padNumber: '1', net: 'SIG1', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'R2', padNumber: '1', net: 'SIG1', x: 400, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
        ],
        lines: [], vias: [], keepouts: [polyKeepout],
      },
      options: { gridMil: 5, layers: [1, 2], clearanceMil: 6, returnViaSuggestions: false },
    });
    assert.strictEqual(solved.solved.length, 1);
    for (const r of solved.routes) {
      const gv = routeGeom.polylineViolations(r.points, { net: r.net, layer: r.layer, widthMil: r.widthMil }, { keepouts: [polyKeepout] }, { clearanceMil: 6 });
      assert.strictEqual(gv.length, 0, 'route_geom 应放行求解器合法绕行：' + JSON.stringify(gv));
    }
    const dry = await runPcbRoute(makeRouteMockEda([liveRegionObj]), {
      dryRun: true,
      routes: solved.routes,
      vias: solved.vias,
    });
    assert.strictEqual(dry.data.clearance.passed, true, 'pcb_route dryRun 应放行求解器合法绕行：' + JSON.stringify(dry.data.clearance.violations));
  });

  if (process.exitCode) console.error('STAGE 3 TESTS FAILED');
  else console.log('ALL ' + passed + ' STAGE 3 DEDUP & KEEPOUT TESTS PASSED');
})();
