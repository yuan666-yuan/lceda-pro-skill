// pcb_route_solve 离线测试（node 直接跑，不依赖嘉立创画布）
// 运行：node scripts/test/pcb_route_solve.mock.js
// v3.6：16 项（v3.5 的 12 项 + rip-up 改善/布通/回滚/关键网保护 4 项）
'use strict';
const assert = require('assert');
const { solve, classifyNet } = require('../js/pcb_route_solve.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}
const box = { minX: 0, minY: 0, maxX: 2000, maxY: 2000 };
function segAnglesOk(routes) {
  for (const r of routes) for (let i = 1; i < r.points.length; i++) {
    const dx = r.points[i][0] - r.points[i - 1][0], dy = r.points[i][1] - r.points[i - 1][1];
    assert.ok(dx === 0 || dy === 0 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.01,
      '线段必须是水平/垂直/45°，实际 dx=' + dx + ' dy=' + dy);
  }
}

test('简单直连：同层直线，0 过孔，形状兼容 pcb_route', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'R1', padNumber: '1', net: 'SIG1', x: 200, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R2', padNumber: '1', net: 'SIG1', x: 1800, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
  ] }, nets: [{ net: 'SIG1' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  assert.strictEqual(r.vias.length, 0);
  assert.ok(r.routes.length >= 1);
  assert.strictEqual(r.routes[0].net, 'SIG1');
  assert.ok(typeof r.routes[0].layer === 'number' && typeof r.routes[0].widthMil === 'number');
  assert.deepStrictEqual(r.routes[0].points[0], [200, 1000]);
  segAnglesOk(r.routes);
});

test('绕障：中间有禁布区时绕开且不穿过', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'R1', padNumber: '1', net: 'SIG2', x: 200, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R2', padNumber: '1', net: 'SIG2', x: 1800, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
  ], keepouts: [{ minX: 900, minY: 800, maxX: 1100, maxY: 1200, layers: [1, 2] }] }, nets: [{ net: 'SIG2' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  for (const route of r.routes) for (const [x, y] of route.points) {
    assert.ok(!(x > 900 && x < 1100 && y > 800 && y < 1200), '路径点落入禁布区 ' + x + ',' + y);
  }
  segAnglesOk(r.routes);
});

test('45°：斜向目标产生 45° 段且转角不锐', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [] },
    nets: [{ net: 'SIG3', from: { x: 200, y: 200, layer: 1 }, to: { x: 1200, y: 1200, layer: 1 } }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  segAnglesOk(r.routes);
});

test('过孔罚分选层：顶层被墙挡住时换层且过孔数克制', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'R1', padNumber: '1', net: 'SIG4', x: 200, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R2', padNumber: '1', net: 'SIG4', x: 1800, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
  ], keepouts: [{ minX: 950, minY: 0, maxX: 1050, maxY: 2000, layers: [1] }] }, nets: [{ net: 'SIG4' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  assert.ok(r.vias.length >= 1 && r.vias.length <= 2, '过孔数应为 1-2，实际 ' + r.vias.length);
  for (const v of r.vias) assert.ok(v.holeMil > 0 && v.diameterMil > v.holeMil);
  segAnglesOk(r.routes);
});

test('关键网拒绝：电源/地/晶振/差分/高速标记 manualRequired', () => {
  for (const net of ['VCC_3V3', 'GND', 'XTAL_IN', 'USB_DP', 'CLK_48M', 'MOTOR_A', 'ADC_IN']) {
    const r = solve({ routeContext: { boardBox: box, pads: [] },
      nets: [{ net, from: { x: 200, y: 200, layer: 1 }, to: { x: 800, y: 200, layer: 1 } }] });
    assert.strictEqual(r.routes.length, 0, net + ' 不应被求解');
    assert.strictEqual(r.manualRequired.length, 1, net + ' 应标记 manualRequired');
    assert.notStrictEqual(classifyNet(net), 'signal');
  }
  assert.strictEqual(classifyNet('SIG1'), 'signal');
});

test('布不通失败：全层墙封死时返回 NO_PATH 而不是硬挤', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [] },
    nets: [{ net: 'SIG5', from: { x: 200, y: 1000, layer: 1 }, to: { x: 1800, y: 1000, layer: 1 } }],
    routeContextExtra: null,
  });
  // 上面无障碍应成功；下面才是封死场景
  assert.strictEqual(r.ok, true);
  const r2 = solve({ routeContext: { boardBox: box, pads: [],
      keepouts: [{ minX: 950, minY: 0, maxX: 1050, maxY: 2000, layers: [1, 2] }] },
    nets: [{ net: 'SIG5', from: { x: 200, y: 1000, layer: 1 }, to: { x: 1800, y: 1000, layer: 1 } }] });
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(r2.failed.length, 1);
  assert.strictEqual(r2.failed[0].code, 'NO_PATH');
  assert.strictEqual(r2.routes.length, 0);
});

test('多端点与后续网络避让已布铜', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'R1', padNumber: '1', net: 'SIG6', x: 200, y: 500, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R2', padNumber: '1', net: 'SIG6', x: 1000, y: 500, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R3', padNumber: '1', net: 'SIG6', x: 1800, y: 500, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R4', padNumber: '1', net: 'SIG7', x: 1000, y: 200, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R5', padNumber: '1', net: 'SIG7', x: 1000, y: 1800, layer: 1, width: 30, height: 30, layerIds: [1] },
  ] }, nets: [{ net: 'SIG6' }, { net: 'SIG7' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  assert.strictEqual(r.solved.length, 2);
  segAnglesOk(r.routes);
});

test('焊盘正交扇出优先：padExits 给出时首段沿扇出方向', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'U1', padNumber: '1', net: 'SIG8', x: 500, y: 1000, layer: 1, width: 60, height: 20, layerIds: [1] },
    { designator: 'R9', padNumber: '1', net: 'SIG8', x: 1500, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
  ], padExits: [{ designator: 'U1', padNumber: '1', net: 'SIG8', layer: 1, axis: 'H', exitX: 560, exitY: 1000 }] },
    nets: [{ net: 'SIG8' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  const pts = r.routes[0].points;
  assert.deepStrictEqual(pts[0], [500, 1000]);
  assert.strictEqual(pts[1][1], 1000, '首段应水平扇出');
  assert.ok(pts[1][0] >= 560 - 0.01);
});

// ---------- v3.5 新增：转弯/零长度/非对齐端点 的合法性与统计 ----------
function routeLegalityOk(routes) {
  for (const rt of routes) {
    assert.ok(rt.points.length >= 2, 'route 至少 2 个点');
    const dirs = [];
    for (let i = 1; i < rt.points.length; i++) {
      const dx = rt.points[i][0] - rt.points[i - 1][0], dy = rt.points[i][1] - rt.points[i - 1][1];
      assert.ok(Math.hypot(dx, dy) > 1e-6, '不允许零长度段 @' + rt.points[i]);
      const a = Math.atan2(dy, dx) * 180 / Math.PI;
      const k = Math.round(a / 45) * 45;
      assert.ok(Math.abs(a - k) <= 0.25, '段方向必须是 45° 网格方向，实际 ' + a.toFixed(2));
      dirs.push(k);
    }
    for (let i = 1; i < dirs.length; i++) {
      let d = Math.abs(dirs[i] - dirs[i - 1]) % 360; if (d > 180) d = 360 - d;
      assert.ok(d <= 45.25, '相邻段转角必须 ≤45°（pcb_route 默认规则），实际 ' + d.toFixed(1));
    }
  }
}

test('转角约束：绕障后所有转折都 ≤45°，不再出现 v3.4 的 90°/135° 斜接', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [],
      keepouts: [{ minX: 600, minY: 500, maxX: 800, maxY: 700, layers: [1, 2] }] },
    nets: [{ net: 'SIG3', from: { x: 200, y: 200, layer: 1 }, to: { x: 1200, y: 1000, layer: 1 } }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  assert.ok(r.routes.length >= 1);
  routeLegalityOk(r.routes);
  assert.ok(r.routes[0].points.length >= 3, '绕障后应至少有拐点');
});

test('非对齐小数坐标：端点仍精确落在焊盘中心，段方向 45°/正交，无 0 长度段', () => {
  const r = solve({ routeContext: { boardBox: { minX: 50, minY: -950, maxX: 1350, maxY: 50 }, pads: [
    { designator: 'A1', padNumber: '1', net: 'SIGX', x: 567.53, y: -123.87, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'B2', padNumber: '2', net: 'SIGX', x: 1223.41, y: -877.19, layer: 1, width: 30, height: 30, layerIds: [1] },
  ] }, nets: [{ net: 'SIGX' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  routeLegalityOk(r.routes);
  const pts = r.routes.flatMap((x) => x.points);
  assert.ok(pts.some((p) => p[0] === 567.53 && p[1] === -123.87), '起点必须是真实焊盘中心');
  assert.ok(pts.some((p) => p[0] === 1223.41 && p[1] === -877.19), '终点必须是真实焊盘中心');
});

test('padExit 扇出：整条输出仍满足 45° 方向与 ≤45° 转角', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'U1', padNumber: '1', net: 'SIG8', x: 500, y: 1000, layer: 1, width: 60, height: 20, layerIds: [1] },
    { designator: 'R9', padNumber: '1', net: 'SIG8', x: 1500, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
  ], padExits: [{ designator: 'U1', padNumber: '1', net: 'SIG8', layer: 1, axis: 'H', exitX: 560, exitY: 1000 }] },
    nets: [{ net: 'SIG8' }] });
  assert.strictEqual(r.ok, true, JSON.stringify(r.failed));
  routeLegalityOk(r.routes);
});

test('stats 统计：返回 expansions / astarCalls / 耗时等调试字段（不改变 routes 形状）', () => {
  const r = solve({ routeContext: { boardBox: box, pads: [
    { designator: 'R1', padNumber: '1', net: 'SIG1', x: 200, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
    { designator: 'R2', padNumber: '1', net: 'SIG1', x: 1800, y: 1000, layer: 1, width: 30, height: 30, layerIds: [1] },
  ] }, nets: [{ net: 'SIG1' }] });
  assert.strictEqual(r.ok, true);
  assert.ok(r.stats && typeof r.stats.expansions === 'number' && r.stats.expansions > 0);
  assert.ok(r.stats.astarCalls >= 1 && r.stats.elapsedMs >= 0);
  assert.ok(r.routes[0].points && r.routes[0].widthMil === 6);
});

// ---------- v3.6 新增：rip-up & reroute ----------
function ripPad(des, num, net, x, y, w, h) {
  return { designator: des, padNumber: String(num), net, x, y, width: w == null ? 30 : w, height: h == null ? 30 : h, layer: 1, layerIds: [1] };
}
// 交叉场景：A 先布的横线把 B 逼到绕远（或堵死）——单层板，无过孔选项
function ripCrossInput(boardBox, padA, padB, extraOpts) {
  return {
    routeContext: {
      boardBox, pads: [ripPad('A1', 1, 'SIGA', padA[0], padA[1]), ripPad('A2', 1, 'SIGA', padA[2], padA[3]),
        ripPad('B1', 1, 'SIGB', padB[0], padB[1]), ripPad('B2', 1, 'SIGB', padB[2], padB[3])],
      lines: [], vias: [], keepouts: [], padExits: [],
    },
    nets: [{ net: 'SIGA', widthMil: 6 }, { net: 'SIGB', widthMil: 6 }],
    options: Object.assign({ layers: [1], gridMil: 5, clearanceMil: 6, heuristicWeight: 1.05 }, extraOpts || {}),
  };
}

test('rip-up 1/3：绕远网被拆挡路网后重布改善', () => {
  const input = ripCrossInput({ minX: 0, minY: 0, maxX: 1000, maxY: 600 }, [100, 300, 900, 300], [500, 100, 500, 500]);
  const baseIn = JSON.parse(JSON.stringify(input)); baseIn.options.ripUp = false;
  const base = solve(baseIn);
  assert.strictEqual(base.solved.length, 2, 'v3.5 基线应两网都能布通（但 B 绕远）');
  const baseB = base.solved.find((s) => s.net === 'SIGB');
  assert.ok(baseB.lengthMil > 1.8 * 400, '基线 SIGB 应绕远（length=' + baseB.lengthMil + ' > 1.8×曼哈顿 400）');
  const sumBase = base.solved.reduce((s, x) => s + x.lengthMil, 0);

  const r = solve(input);
  assert.strictEqual(r.solved.length, 2);
  const sumNew = r.solved.reduce((s, x) => s + x.lengthMil, 0);
  assert.ok(sumNew < sumBase, '重布后总走线长应更短：' + sumNew + ' < ' + sumBase);
  assert.ok(r.stats.ripUp.accepted >= 1, '应有接受重布的记录');
  assert.strictEqual(r.stats.ripUp.attempts, 1);
  assert.ok(r.stats.ripUp.history[0].blockers.indexOf('SIGA') >= 0, '应识别 SIGA 为挡路网');
  assert.strictEqual(r.stats.ripUp.history[0].kind, 'detour');
  routeLegalityOk(r.routes);
});

test('rip-up 2/3：布不通网 rip-up 后布通', () => {
  // A 的焊盘几乎贴到左右板边：B 绕不过 A 的两端 → v3.5 里 B 直接 NO_PATH。
  // rip-up 后 B 直走，A 改从 B 的一端绕过去 → 两网都布通。
  const input = ripCrossInput({ minX: 0, minY: 0, maxX: 1000, maxY: 600 }, [30, 300, 970, 300], [500, 100, 500, 500]);
  const baseIn = JSON.parse(JSON.stringify(input)); baseIn.options.ripUp = false;
  const base = solve(baseIn);
  assert.strictEqual(base.solved.length, 1);
  assert.strictEqual(base.failed.length, 1);
  assert.strictEqual(base.failed[0].net, 'SIGB');
  assert.strictEqual(base.failed[0].code, 'NO_PATH');

  const r = solve(input);
  assert.strictEqual(r.solved.length, 2, 'rip-up 后两网都应布通，实际 ' + JSON.stringify(r.failed));
  assert.strictEqual(r.failed.length, 0);
  assert.strictEqual(r.stats.ripUp.accepted, 1);
  assert.strictEqual(r.stats.ripUp.history[0].kind, 'failed');
  assert.ok(r.stats.ripUp.history[0].blockers.indexOf('SIGA') >= 0);
  routeLegalityOk(r.routes);
});

test('rip-up 3/3：重布变差时回滚（结果与 no-ripUp 完全一致）', () => {
  // 单层、板矮：B 绕远已布通；rip-up 后 B 直走但 A 被 B 顶到无路可走 → 代价变差 → 必须回滚
  const input = ripCrossInput({ minX: 0, minY: 0, maxX: 1000, maxY: 480 }, [100, 240, 900, 240], [500, 30, 500, 450]);
  const baseIn = JSON.parse(JSON.stringify(input)); baseIn.options.ripUp = false;
  const base = solve(baseIn);
  assert.strictEqual(base.solved.length, 2);
  const r = solve(input);
  assert.strictEqual(r.solved.length, 2);
  assert.strictEqual(r.stats.ripUp.attempts, 1, '应尝试过一轮 rip-up');
  assert.strictEqual(r.stats.ripUp.accepted, 0);
  assert.strictEqual(r.stats.ripUp.rolledBack, 1);
  assert.ok(r.stats.ripUp.history[0].afterCost > r.stats.ripUp.history[0].beforeCost);
  // 回滚 = 完全回到重布前
  assert.deepStrictEqual(r.routes, base.routes);
  assert.deepStrictEqual(r.vias, base.vias);
  assert.deepStrictEqual(r.solved.map((s) => s.net), base.solved.map((s) => s.net));
  routeLegalityOk(r.routes);
});

test('rip-up：关键网不参与、不会被拆（allowCritical 时也一样）', () => {
  const input = ripCrossInput({ minX: 0, minY: 0, maxX: 1000, maxY: 600 }, [100, 300, 900, 300], [500, 100, 500, 500], { allowCritical: true });
  input.routeContext.pads = input.routeContext.pads.map((p) => (p.net === 'SIGA' ? Object.assign({}, p, { net: 'GND' }) : p));
  input.nets = [{ net: 'GND', widthMil: 6 }, { net: 'SIGB', widthMil: 6 }];
  const baseIn = JSON.parse(JSON.stringify(input)); baseIn.options.ripUp = false;
  const base = solve(baseIn);
  assert.ok(base.solved.some((s) => s.net === 'GND'), 'allowCritical 下 GND 被布通');
  const r = solve(input);
  assert.ok(r.solved.some((s) => s.net === 'GND'), '关键网 GND 不应被拆掉');
  assert.strictEqual(r.stats.ripUp.attempts, 0, '唯一候选是 GND → 不参与 rip-up，无尝试');
  assert.ok(r.stats.ripUp.history.every((h) => !(h.blockers || []).includes('GND')));
  assert.deepStrictEqual(r.routes, base.routes);
});

if (process.exitCode) { console.error('SOME ROUTE SOLVE TESTS FAILED'); }
else console.log('ALL ' + passed + ' ROUTE SOLVE TESTS PASSED');
