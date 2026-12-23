// v58_dense_benchmark.js — dense-qfp-v58 52 网合成板独立离线回归。
// 运行：node scripts/test/v58_dense_benchmark.js
// 不启动嘉立创画布、不写 PCB；如实记录 solved/failed 原文，不预设或伪报 52/52。
'use strict';

const assert = require('assert');
const { classifyNet } = require('../js/pcb_route_solve.js');
const {
  buildV58DenseQfp,
  buildV58DenseRealistic,
  runV58DenseBenchmark,
  runV58DenseRealisticBenchmark,
  validateResult,
} = require('./route_benchmark.js');

function countSameNetViaHoleEdgeViolations(vias, holeToHoleMil) {
  const required = holeToHoleMil == null ? 10 : holeToHoleMil;
  const violations = [];
  for (let i = 0; i < vias.length; i++) {
    for (let j = i + 1; j < vias.length; j++) {
      const a = vias[i], b = vias[j];
      if (a.net !== b.net) continue;
      const holeA = a.holeMil == null ? (a.hole == null ? 12 : a.hole) : a.holeMil;
      const holeB = b.holeMil == null ? (b.hole == null ? 12 : b.hole) : b.holeMil;
      const centerDistanceMil = Math.hypot(a.x - b.x, a.y - b.y);
      const holeEdgeMil = centerDistanceMil - (holeA + holeB) / 2;
      if (holeEdgeMil < required - 0.01) {
        violations.push({ net: a.net, a: i, b: j, centerDistanceMil, holeEdgeMil, requiredMil: required });
      }
    }
  }
  return violations;
}

function runV58DenseBenchmarkTests() {
  const bd = buildV58DenseQfp();
  const input = bd.input;
  const ctx = input.routeContext;
  const netNames = input.nets.map((n) => n.net);

  assert.strictEqual(bd.id, 'dense-qfp-v58');
  assert.strictEqual(bd.synthetic, true, '板级必须明确标注 synthetic');
  assert.strictEqual(ctx.synthetic, true, 'routeContext 必须明确标注 synthetic');
  assert.strictEqual(ctx.syntheticBoardId, 'dense-qfp-v58');
  assert.strictEqual(input.nets.length, 52, '待布普通信号网必须为 52');
  assert.strictEqual(new Set(netNames).size, 52, '52 个网名必须唯一');
  assert.deepStrictEqual(input.options.layers, [1, 2], '必须恰为 2 层');
  assert.strictEqual(input.options.multiStrategy, true);
  assert.ok(input.options.strategyRetries >= 2, 'strategyRetries 必须 >=2');
  assert.strictEqual(input.options.requireContextComplete, true);
  assert.strictEqual(ctx.contextComplete, true);
  assert.ok(netNames.every((net) => classifyNet(net) === 'signal'), '待布网不得包含电源/时钟等关键网');
  assert.ok(!netNames.some((net) => /GND|VCC|VDD|3V3|5V|CLK|XTAL|OSC/i.test(net)), '网名不得混入电源/时钟关键网');

  const qfpPads = ctx.pads.filter((p) => p.designator === 'U58');
  assert.strictEqual(qfpPads.length, 52, '密脚 QFP 应有 52 个信号脚');
  assert.strictEqual(ctx.padExits.length, 52, '每个 QFP 信号脚均须给 padExit');
  assert.ok(ctx.keepouts.length >= 2, '合成板须包含禁布');
  assert.ok(ctx.congestionRegions.length >= 1, '合成板须明确给出局部拥挤区域');
  assert.ok(bd.features.includes('dense-qfp') && bd.features.includes('local-congestion'));

  const contextNetNames = new Set(netNames);
  for (const p of ctx.pads) contextNetNames.add(p.net);
  for (const l of ctx.lines) contextNetNames.add(l.net);
  for (const v of ctx.vias) contextNetNames.add(v.net);
  assert.deepStrictEqual(
    ctx.expectedCopperNets.slice().sort(),
    Array.from(contextNetNames).sort(),
    'expectedCopperNets 必须完整覆盖上下文全部铜网',
  );
  for (const critical of ['GND', '3V3', 'CLK_MCU']) {
    assert.ok(ctx.expectedCopperNets.includes(critical), critical + ' 必须声明');
    assert.ok(
      ctx.lines.some((l) => l.net === critical) || ctx.vias.some((v) => v.net === critical),
      critical + ' 必须有实际固定铜，不得只写声明',
    );
  }

  const ran = runV58DenseBenchmark();
  const result = ran.result;
  assert.ok(result && typeof result === 'object', '求解器必须返回结果对象');
  assert.notStrictEqual(result.code, 'CONTEXT_INCOMPLETE', '完整合成上下文不得被判为不完整: ' + JSON.stringify(result));

  const solved = result.solved || [];
  const failed = result.failed || [];
  const manualRequired = result.manualRequired || [];
  assert.strictEqual(solved.length + failed.length + manualRequired.length, 52, '输出必须完整计账 52 网');
  const accounted = solved.concat(failed, manualRequired).map((row) => row.net);
  assert.strictEqual(new Set(accounted).size, 52, 'solved/failed/manualRequired 不得重复计账');
  assert.deepStrictEqual(accounted.slice().sort(), netNames.slice().sort(), '输出网集合必须与输入完全一致');

  const checks = validateResult(result, input);
  assert.strictEqual(checks.angle, 0, '45° 段方向违规必须为 0');
  assert.strictEqual(checks.turn, 0, '>45° 转角违规必须为 0');
  assert.strictEqual(checks.zeroLength, 0, '零长度段必须为 0');
  assert.strictEqual(checks.connectivity, 0, 'solved 网连通性违规必须为 0');
  assert.strictEqual(checks.padClearance, 0, 'pad clearance 违规必须为 0');
  assert.strictEqual(checks.viaClearance, 0, 'via clearance 违规必须为 0');
  const sameNetViaHoleEdgeViolations = countSameNetViaHoleEdgeViolations(result.vias || [], input.options.holeToHoleMil);
  assert.deepStrictEqual(sameNetViaHoleEdgeViolations, [], '同网 via 孔边距违规必须为 0');

  // 原文记录：不过滤、不重排、不把 failed 隐去，也不要求 52/52。
  console.log('dense-qfp-v58 solved 原文: ' + JSON.stringify(solved));
  console.log('dense-qfp-v58 failed 原文: ' + JSON.stringify(failed));
  console.log('dense-qfp-v58 manualRequired 原文: ' + JSON.stringify(manualRequired));
  console.log('dense-qfp-v58 实测: ' + JSON.stringify({
    synthetic: bd.synthetic,
    layers: input.options.layers,
    nets: input.nets.length,
    solved: solved.length,
    failed: failed.length,
    manualRequired: manualRequired.length,
    vias: (result.vias || []).length,
    sameNetViaHoleEdgeViolations: sameNetViaHoleEdgeViolations.length,
    checks,
    multiStrategy: result.stats && result.stats.multiStrategy,
    dedup: result.stats && result.stats.dedup,
  }));
  return { board: bd, result, checks, sameNetViaHoleEdgeViolations };
}

function runV58DenseRealisticBenchmarkTests() {
  const bd = buildV58DenseRealistic();
  const input = bd.input;
  const ctx = input.routeContext;
  assert.strictEqual(bd.id, 'dense-realistic-v58');
  assert.strictEqual(bd.synthetic, true, '新档必须标注 synthetic');
  assert.strictEqual(ctx.syntheticBoardId, 'dense-realistic-v58');
  assert.strictEqual(input.nets.length, 52, '待布普通信号网必须为 52');
  assert.ok(input.nets.every((n) => n.widthMil === 6), '新档线宽必须为 6mil');
  assert.strictEqual(ctx.pads.length, 276, '新档焊盘总数必须为 276（真实密度量级）');
  const ran = runV58DenseRealisticBenchmark();
  const result = ran.result;
  assert.notStrictEqual(result.code, 'CONTEXT_INCOMPLETE');
  const solved = result.solved || [], failed = result.failed || [], manualRequired = result.manualRequired || [];
  assert.strictEqual(solved.length + failed.length + manualRequired.length, 52, '新档必须完整计账 52 网');
  const checks = validateResult(result, input);
  assert.strictEqual(checks.angle, 0);
  assert.strictEqual(checks.turn, 0);
  assert.strictEqual(checks.zeroLength, 0);
  assert.strictEqual(checks.connectivity, 0);
  assert.strictEqual(checks.padClearance, 0);
  assert.strictEqual(checks.viaClearance, 0);
  const viaViolations = countSameNetViaHoleEdgeViolations(result.vias || [], input.options.holeToHoleMil);
  assert.deepStrictEqual(viaViolations, []);
  console.log('dense-realistic-v58 实测原文: ' + JSON.stringify({
    synthetic: bd.synthetic, widthMil: 6, pads: ctx.pads.length, nets: input.nets.length,
    solved: solved.length, failed: failed.length, manualRequired: manualRequired.length,
    failedNets: failed.map((f) => f.net), vias: (result.vias || []).length, checks,
  }));
  return { board: bd, result, checks };
}

if (require.main === module) {
  runV58DenseBenchmarkTests();
  console.log('ok - v5.8 dense-qfp-v58：52 网完整计账、2 层合成板、几何与同网孔边距门禁通过');
  runV58DenseRealisticBenchmarkTests();
  console.log('ok - v5.8 dense-realistic-v58：6mil/276 焊盘合成板完整计账、几何门禁通过（合成，非实机）');
}

module.exports = { runV58DenseBenchmarkTests, runV58DenseRealisticBenchmarkTests, countSameNetViaHoleEdgeViolations };
