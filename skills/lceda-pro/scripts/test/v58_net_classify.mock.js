// v58_net_classify.mock.js — BOOT strap / JTAG / SWD lowSpeed / netClass 覆盖回归
// 运行：node scripts/test/v58_net_classify.mock.js
// 零依赖离线测试；不启动 EDA、不调用官方自动布局/布线、不写 PCB。
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { solve, classifyNet, classifyNetDetailed } = require('../js/pcb_route_solve.js');
const bench = require('./route_benchmark.js');

// 复用 pcb_tools.mock.js 的纯 mock 夹具，但不执行其测试入口，也不修改该文件。
function loadPcbToolHarness() {
  const filename = path.join(__dirname, 'pcb_tools.mock.js');
  const src = fs.readFileSync(filename, 'utf8');
  const cut = src.indexOf('// ---------- 测试 ----------');
  assert.ok(cut > 0, 'pcb_tools mock 夹具边界应存在');
  const body = src.slice(0, cut) + '\nreturn { TOOLS, makeState, addComponent, addLine, addVia, runTool, basePlaceState };\n';
  return new Function('require', '__dirname', '__filename', body)(require, __dirname, filename);
}
const H = loadPcbToolHarness();
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function endpoints(net) {
  return { routeContext: { boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 600 }, pads: [] },
    nets: [{ net, from: { x: 100, y: 100, layer: 1 }, to: { x: 800, y: 100, layer: 1 } }],
    options: { returnViaSuggestions: false } };
}

test('1 BOOT0/BOOT1是普通启动配置网，BOOT_CAP/BST仍属电源开关节点', () => {
  assert.strictEqual(classifyNet('BOOT0'), 'signal');
  assert.strictEqual(classifyNet('BOOT1'), 'signal');
  assert.strictEqual(classifyNet('BOOT_CAP'), 'switching');
  assert.strictEqual(classifyNet('BST'), 'switching');
  const out = solve(endpoints('BOOT0'));
  assert.strictEqual(out.solved.length, 1, JSON.stringify(out.failed));
  assert.strictEqual(out.solved[0].class, 'signal');
  assert.strictEqual(out.manualRequired.length, 0);
});

test('2 JTAG五线、SWDIO/SWCLK/SWD*统一lowSpeed而非highSpeed', () => {
  for (const net of ['JTAG_TCK', 'JTAG_TMS', 'JTAG_TDI', 'JTAG_TDO', 'JTAG_TRST', 'TCK', 'TMS', 'TDI', 'TDO', 'TRST', 'SWDIO', 'SWCLK', 'SWD_RESET']) {
    assert.strictEqual(classifyNet(net), 'lowSpeed', net);
  }
  assert.strictEqual(classifyNet('CLK_48M'), 'highSpeed');
});

test('3 pcb_route_plan给lowSpeed普通信号6mil及12/20mil过孔，BOOT0不再加粗', async () => {
  const state = H.makeState();
  state.nets = ['BOOT0', 'BOOT1', 'SWDIO', 'SWCLK', 'JTAG_TCK', 'CLK_48M'];
  state.rats = state.nets.map((net) => ({ net, length: 50 }));
  const out = await H.runTool(H.TOOLS.plan, state, {});
  assert.strictEqual(out.ok, true, out.message);
  const by = Object.fromEntries(out.data.netPlan.map((n) => [n.net, n]));
  for (const net of ['BOOT0', 'BOOT1']) assert.strictEqual(by[net].class, 'signal', net);
  for (const net of ['SWDIO', 'SWCLK', 'JTAG_TCK']) {
    assert.strictEqual(by[net].class, 'lowSpeed', net);
    assert.strictEqual(by[net].widthMil, 6, net);
    assert.deepStrictEqual(by[net].via, { hole: 12, diameter: 20 }, net);
  }
  assert.strictEqual(by.CLK_48M.class, 'highSpeed');
  assert.strictEqual(out.data.summary.lowSpeed, 3);
});

test('4 profile.netClass生效且精确网名覆盖正则，返回override来源', () => {
  const input = endpoints('BOOT0');
  input.profile = { netClass: { '^BOOT': 'signal', BOOT0: 'highSpeed' } };
  const out = solve(input);
  assert.strictEqual(out.manualRequired.length, 1);
  assert.strictEqual(out.manualRequired[0].class, 'highSpeed');
  assert.strictEqual(out.manualRequired[0].classSource, 'profile.netClass');
  assert.strictEqual(out.manualRequired[0].classOverride.matchType, 'exact');
  assert.strictEqual(out.netClassOverrides[0].classOverride.match, 'BOOT0');
  const info = classifyNetDetailed('DBG_A', null, { lowSpeed: ['^DBG_'] });
  assert.strictEqual(info.class, 'lowSpeed');
  assert.strictEqual(info.classOverride.matchType, 'regex');
});

test('5 显式args.netClass优先profile，并可将原关键网降为普通候选', () => {
  const input = endpoints('VCC_BOOT');
  input.profile = { netClass: { VCC_BOOT: 'highSpeed' } };
  input.netClass = { signal: ['VCC_BOOT'] };
  const out = solve(input);
  assert.strictEqual(out.solved.length, 1, JSON.stringify(out.failed));
  assert.strictEqual(out.solved[0].class, 'signal');
  assert.strictEqual(out.solved[0].classSource, 'args.netClass');
  assert.strictEqual(out.solved[0].classOverride.matchType, 'exact');
  assert.strictEqual(out.manualRequired.length, 0);
});

test('6 lowSpeed实际参与求解与协商rip-up，原关键网仍manualRequired', () => {
  const input = JSON.parse(JSON.stringify(bench.buildNegotiationBottleneck().input));
  const names = ['SWDIO', 'SWCLK', 'JTAG_TCK'];
  input.nets.forEach((n, i) => { n.net = names[i]; });
  input.options.returnViaSuggestions = false;
  const out = solve(input);
  assert.strictEqual(out.solved.length, 3, JSON.stringify(out.failed));
  assert.ok(out.solved.every((s) => s.class === 'lowSpeed'));
  assert.ok(out.stats.ripUp.attempts > 0, 'lowSpeed应实际进入rip-up');
  assert.ok(out.stats.negotiation.rounds > 0, 'lowSpeed应参与协商重布');
  for (const net of ['VCC_3V3', 'GND', 'CLK_48M', 'USB_DP', 'SW1', 'BOOT_CAP']) {
    const critical = solve(endpoints(net));
    assert.strictEqual(critical.manualRequired.length, 1, net);
    assert.strictEqual(critical.routes.length, 0, net);
  }
});

test('7 pcb_route/pcb_rules沿用lowSpeed普通默认并同步专门网络类', async () => {
  const state = H.makeState();
  state.nets = ['SWDIO', 'SWCLK', 'JTAG_TCK'];
  state.rats = [{ net: 'SWDIO', length: 100 }];
  const routed = await H.runTool(H.TOOLS.route, state, {
    dryRun: true,
    routes: [{ net: 'SWDIO', layer: 1, points: [[200, 200], [400, 200]] }],
    vias: [{ net: 'SWDIO', x: 500, y: 200 }],
  });
  assert.strictEqual(routed.ok, true, routed.message);
  assert.strictEqual(routed.data.geometry.routes[0].widthMil, 6);
  assert.strictEqual(routed.data.geometry.vias[0].holeMil, 12);
  assert.strictEqual(routed.data.geometry.vias[0].diameterMil, 20);
  const rules = await H.runTool(H.TOOLS.rules, state, { dryRun: true });
  assert.strictEqual(rules.ok, true, rules.message);
  const low = rules.data.netClasses.created.find((c) => c.name === 'SKILL_LOW_SPEED');
  assert.ok(low && low.nets.join(',') === 'SWDIO,SWCLK,JTAG_TCK');
  assert.ok(!rules.data.netClasses.created.some((c) => c.name === 'SKILL_HIGH_SPEED'));
});

test('8 review的failOn不放宽：lowSpeed线宽问题仍使passed=false并报告覆盖来源', async () => {
  const state = H.makeState();
  state.nets = ['SWDIO', 'CLK_48M'];
  H.addComponent(state, { designator: 'U1', x: 500, y: 400 });
  H.addLine(state, { net: 'SWDIO', x1: 100, y1: 100, x2: 300, y2: 100, width: 5 });
  H.addLine(state, { net: 'CLK_48M', x1: 100, y1: 300, x2: 300, y2: 300, width: 7 });
  const out = await H.runTool(H.TOOLS.review, state, {
    checks: ['traceWidth'],
    profile: { netClass: { '^SWD': 'signal' } },
    netClass: { SWDIO: 'lowSpeed' },
  });
  assert.strictEqual(out.ok, true, out.message);
  assert.strictEqual(out.data.passed, false);
  assert.ok(out.data.summary.failedCategories.includes('traceWidth'));
  const swd = out.data.findings.find((f) => f.net === 'SWDIO');
  const clk = out.data.findings.find((f) => f.net === 'CLK_48M');
  assert.strictEqual(swd.netClass, 'lowSpeed');
  assert.strictEqual(swd.targetWidthMil, 6);
  assert.strictEqual(clk.netClass, 'highSpeed');
  assert.strictEqual(clk.targetWidthMil, 8);
  assert.strictEqual(out.data.netClassOverrides[0].classSource, 'args.netClass');
  assert.deepStrictEqual(out.data.summary.failOn, ['acuteAngle', 'ratline', 'short', 'traceWidth', 'keepout', 'annularRing']);
});

(async () => {
  let passed = 0;
  for (const t of tests) {
    try { await t.fn(); passed++; console.log('ok - ' + t.name); }
    catch (e) { console.error('FAIL - ' + t.name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
  }
  console.log('NET CLASSIFY: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
