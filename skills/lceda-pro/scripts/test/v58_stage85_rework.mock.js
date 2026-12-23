// v58_stage85_rework.mock.js — v5.8 第 8.5 段返工回归（离线 mock，非实机证据）。
// 运行：node scripts/test/v58_stage85_rework.mock.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const { solve } = require('../js/pcb_route_solve.js');
const { resolveMutationOutcome } = require('../lib/mutation_outcome.js');
const docConsistency = require('../lib/doc_consistency.js');

// 复用 pcb_tools.mock.js 纯 mock 夹具（不执行其测试入口）。
function loadHarness() {
  const filename = path.join(__dirname, 'pcb_tools.mock.js');
  const src = fs.readFileSync(filename, 'utf8');
  const cut = src.indexOf('// ---------- 测试 ----------');
  assert.ok(cut > 0);
  const body = src.slice(0, cut) + '\nreturn { TOOLS, makeState, addComponent, addLine, addVia, runTool, basePlaceState, baseRouteState };\n';
  return new Function('require', '__dirname', '__filename', body)(require, __dirname, filename);
}
const H = loadHarness();
let passed = 0;
async function test(name, fn) { await fn(); passed += 1; console.log('ok - ' + name); }

(async () => {
  // 1. 真实 profile 文件分类回归：加载 rules/design-profile*.json 原文件注入 route_plan，
  //    不内联复制规则。BOOT0 不判 switching、SWD/JTAG 不判 highSpeed。
  await test('1 真实 design-profile 两档：BOOT0 非 switching、SWD/JTAG 为 lowSpeed 非 highSpeed', async () => {
    for (const rel of ['rules/design-profile.json', 'rules/design-profile-4layer.json']) {
      const profile = JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
      assert.ok(!profile.netPatterns.switching.includes('^BOOT\\d*$'), rel + ' switching 残留 BOOT');
      assert.ok(profile.netPatterns.switching.includes('^BOOT_?CAP'), rel + ' switching 应含 BOOT_?CAP');
      assert.ok(Array.isArray(profile.netPatterns.lowSpeed) && profile.netPatterns.lowSpeed.length, rel + ' 缺 lowSpeed');
      assert.ok(!profile.netPatterns.highSpeed.some((p) => /SWD|SWCLK|JTAG|JTCK|JTMS|JTDI|JTDO|JTRST/.test(p)), rel + ' highSpeed 残留 SWD/JTAG 类');
      const state = H.makeState();
      state.nets = ['BOOT0', 'BOOT_CAP', 'SWDIO', 'SWCLK', 'JTAG_TCK', 'CLK_48M'];
      state.rats = state.nets.map((net) => ({ net, length: 50 }));
      const out = await H.runTool(H.TOOLS.plan, state, { profile });
      assert.strictEqual(out.ok, true, out.message);
      const by = Object.fromEntries(out.data.netPlan.map((n) => [n.net, n]));
      assert.strictEqual(by.BOOT0.class, 'signal', rel + ' BOOT0=' + by.BOOT0.class);
      assert.notStrictEqual(by.BOOT0.widthMil, 24, rel + ' BOOT0 不得套 switching 24mil');
      assert.strictEqual(by.BOOT_CAP.class, 'switching', rel);
      for (const net of ['SWDIO', 'SWCLK', 'JTAG_TCK']) {
        assert.strictEqual(by[net].class, 'lowSpeed', rel + ' ' + net + '=' + by[net].class);
      }
      assert.strictEqual(by.CLK_48M.class, 'highSpeed', rel);
    }
  });

  // 3a. place 写回门禁：压安装孔候选被拒绝且零写入。
  await test('3a place 压安装孔候选写回被拒绝且零写入', async () => {
    const state = H.basePlaceState();
    const res = await H.runTool(H.TOOLS.place, state, {
      dryRun: false, save: true,
      mountingHoles: [{ id: 'MH_BIG', x: 500, y: 400, diameter: 1600 }],
      profile: { placement: { iterations: 20, restarts: 2 } },
    });
    assert.strictEqual(res.ok, false, res.message);
    assert.strictEqual(res.code, 'PLACEMENT_NOT_LEGAL');
    assert.ok(res.data.keepoutViolations > 0, '应报告 keepoutViolations: ' + JSON.stringify(res.data.keepoutViolations));
    assert.strictEqual(res.data.writePerformed, false);
    assert.strictEqual(state.calls.componentModify.length, 0, '零器件写入');
    assert.strictEqual(state.calls.save, 0, '零保存');
  });

  // 3b. 无合法候选（显式禁布覆盖全板）拒绝写回且零写入；dryRun 只报告不拦截。
  await test('3b place 无合法候选拒绝写回且零写入，dryRun 只报告', async () => {
    const args = {
      keepouts: [{ name: 'ALL', minX: 0, minY: 0, maxX: 1000, maxY: 800, layers: [1, 2] }],
      profile: { placement: { iterations: 20, restarts: 2 } },
    };
    const state = H.basePlaceState();
    const res = await H.runTool(H.TOOLS.place, state, Object.assign({ dryRun: false, save: true }, args));
    assert.strictEqual(res.ok, false, res.message);
    assert.strictEqual(res.code, 'PLACEMENT_NOT_LEGAL');
    assert.ok(res.data.keepoutViolations > 0);
    assert.strictEqual(state.calls.componentModify.length + state.calls.save, 0, '零写入');
    const dryState = H.basePlaceState();
    const dry = await H.runTool(H.TOOLS.place, dryState, Object.assign({ dryRun: true }, args));
    assert.strictEqual(dry.ok, true, dry.message);
    assert.ok(dry.data.optimization.keepoutViolations > 0, 'dryRun 应如实报告违规数');
    assert.strictEqual(dryState.calls.componentModify.length + dryState.calls.save, 0);
  });

  // 4a. route_plan 产出 expectedCopperNets 并被求解器门禁实际消费。
  await test('4a route_plan 产出 expectedCopperNets，裁剪删关键铜被求解器门禁拒绝', async () => {
    const state = H.makeState();
    state.nets = ['VCC_3V3', 'GND', 'SIG'];
    state.rats = [{ net: 'SIG', length: 50 }];
    H.addLine(state, { net: 'VCC_3V3', x1: 100, y1: 100, x2: 300, y2: 100, width: 16 });
    H.addLine(state, { net: 'GND', x1: 100, y1: 700, x2: 300, y2: 700, width: 16 });
    const out = await H.runTool(H.TOOLS.plan, state, {});
    assert.strictEqual(out.ok, true, out.message);
    const ctx = out.data.routeContext;
    assert.deepStrictEqual(ctx.expectedCopperNets, ['GND', 'VCC_3V3']);
    assert.strictEqual(ctx.contextComplete, true);
    // 保留声明但裁掉 VCC 铜 -> 门禁拒绝（证明声明被实际消费，不是摆设）。
    const trimmed = JSON.parse(JSON.stringify(ctx));
    trimmed.lines = trimmed.lines.filter((l) => l.net !== 'VCC_3V3');
    const rejected = solve({
      routeContext: Object.assign(trimmed, { boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 800 }, pads: [] }),
      nets: [{ net: 'SIG', from: { x: 100, y: 400, layer: 1 }, to: { x: 800, y: 400, layer: 1 } }],
      options: { requireContextComplete: true },
    });
    assert.strictEqual(rejected.ok, false);
    assert.strictEqual(rejected.code, 'CONTEXT_INCOMPLETE');
    assert.deepStrictEqual(rejected.missingNets, ['VCC_3V3']);
  });

  // 4c. UNALIGNED apply 被拦/需显式确认。
  await test('4c DRC 矩阵 UNALIGNED 时 apply 被拦，显式确认后才落线', async () => {
    const args = {
      confirmed: true, save: false,
      routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[600, 600], [700, 600]] }],
    };
    const state = H.baseRouteState();
    const blocked = await H.runTool(H.TOOLS.route, state, args);
    assert.strictEqual(blocked.ok, false, 'UNALIGNED 未确认不得报 ok:true');
    assert.strictEqual(blocked.code, 'DRC_UNALIGNED_CONFIRMATION_REQUIRED');
    assert.strictEqual(blocked.data.drcAlignment.status, 'UNALIGNED');
    assert.strictEqual(blocked.data.writePerformed, false);
    assert.strictEqual(state.calls.lineCreate.length, 0, '零写入');
    const state2 = H.baseRouteState();
    const allowed = await H.runTool(H.TOOLS.route, state2, Object.assign({ confirmUnalignedDrc: true }, args));
    assert.strictEqual(allowed.ok, true, allowed.message);
    assert.strictEqual(allowed.data.drcAlignment.status, 'UNALIGNED', '确认落线仍须如实标 UNALIGNED');
    assert.strictEqual(state2.calls.lineCreate.length, 1);
  });

  // 5c. 阶段阈值预设开箱可用（无 profile 也能传 stage）。
  await test('5c review stage 预设无 profile 开箱可用且 failOn 不放宽', async () => {
    const state = H.makeState();
    state.nets = ['SIG'];
    H.addComponent(state, { designator: 'R1', x: 200, y: 200, pads: [{ number: '1', net: 'SIG' }] });
    const out = await H.runTool(H.TOOLS.review, state, { stage: 'signoff' });
    assert.strictEqual(out.ok, true, out.message);
    assert.strictEqual(out.data.thresholds.stage, 'signoff');
    assert.strictEqual(out.data.thresholds.status, 'APPLIED');
    assert.strictEqual(out.data.thresholds.effectiveOverrides.minAnnularRingMil, 5);
    assert.deepStrictEqual(out.data.summary.failOn, ['acuteAngle', 'ratline', 'short', 'traceWidth', 'keepout', 'annularRing']);
    const badState = H.makeState(); H.addComponent(badState, { designator: 'R1', x: 200, y: 200, pads: [{ number: '1', net: 'SIG' }] });
    const bad = await H.runTool(H.TOOLS.review, badState, { stage: 'production' });
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.code, 'UNKNOWN_REVIEW_STAGE');
  });

  // 6b. doc_consistency 扫描范围含 examples/CHANGES/DELIVERY 且结果为 0。
  await test('6b doc_consistency 扫描含 examples/CHANGES/DELIVERY 且死链/坏引用为 0', async () => {
    const rels = docConsistency.sourceFiles(ROOT).map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
    assert.ok(rels.some((r) => r.startsWith('examples/')), '扫描应含 examples/');
    assert.ok(rels.includes('CHANGES-v5.8.md'), '扫描应含 CHANGES');
    assert.ok(rels.some((r) => /^DELIVERY/.test(r)), '扫描应含 DELIVERY');
    assert.deepStrictEqual(docConsistency.scanMarkdownLinks(ROOT), []);
    assert.deepStrictEqual(docConsistency.scanScriptReferences(ROOT), []);
    console.log('doc_consistency scan: sourceFiles=' + rels.length + ' deadLinks=0 badScriptRefs=0');
  });

  // 7. mutation_outcome 接入四工具：源码走共享裁决 + 超时语义一致。
  await test('7 mutation_outcome 接入四工具且超时语义一致', async () => {
    for (const rel of ['scripts/js/pcb_board_setup.js', 'scripts/js/pcb_route.js', 'scripts/js/pcb_pour.js', 'scripts/js/pcb_stitch.js']) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(src.includes('mutation_outcome.js'), rel + ' 应引用共享模块');
      assert.ok(src.includes('resolveMutationOutcome('), rel + ' 应调用共享裁决');
      assert.ok(!src.includes('UNKNOWN_OUTCOME ='), rel + ' 不应保留手写 UNKNOWN_OUTCOME 重复实现');
    }
    const ps1 = fs.readFileSync(path.join(ROOT, 'scripts/lceda-run.ps1'), 'utf8');
    assert.ok(ps1.includes('mutation_outcome.js') && ps1.includes('__LCEDA_MUTATION_OUTCOME_MOD__'), 'lceda-run.ps1 应注入 mutation_outcome');
    const timeout = resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' });
    assert.strictEqual(timeout.outcome, 'unknown');
    assert.strictEqual(timeout.retryAllowed, false);
    assert.strictEqual(timeout.automaticRetry, false);
    assert.strictEqual(timeout.nextAction, 'READBACK_BEFORE_ANY_RETRY');
    // 行为级：pour/stitch 未发起写入的失败走共享裁决 failure/FIX_INPUT_OR_CAPABILITY。
    const pourFail = await H.runTool(H.TOOLS.pour, H.makeState(), { action: 'no-such-action' });
    assert.strictEqual(pourFail.ok, false);
    assert.strictEqual(pourFail.outcome, 'failure');
    assert.strictEqual(pourFail.nextAction, 'FIX_INPUT_OR_CAPABILITY');
  });

  console.log('ALL ' + passed + ' V5.8 STAGE-8.5 REWORK TESTS PASSED (MOCK ONLY)');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
