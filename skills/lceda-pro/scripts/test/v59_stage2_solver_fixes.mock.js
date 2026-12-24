// v59_stage2_solver_fixes.mock.js — 阶段 2：求解器三修专项测试（≥12 项）
// 覆盖：同网重叠合并、135° 汇接改顺/失败拦截、弱接头改实接/失败拦截、
// 非法角拦截（含 132.61° 复现）、微短桩吸附（含 0.28/0.30mil 复现）与连通性复查、
// 多端网端到端求解、以及 STM32 等价合成口径（batch1/batch3/fanA）复跑。
'use strict';

const assert = require('assert');
const { solve } = require('../js/pcb_route_solve.js');
const RP = require('../lib/route_postprocess.js');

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

const emptyObs = { pads: [], lines: [], vias: [], keepouts: [], boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 1000 }, routes: [] };

// 1. 同网重叠合并（部分共线重叠 + 完全重合）
test('1. 同网重叠合并：消除部分与完全共线重叠（duplicateOverlap=0）', () => {
  const routes = [
    { net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 100], [300, 100]] },
    { net: 'SIG1', layer: 1, widthMil: 6, points: [[180, 100], [420, 100]] },
    { net: 'SIG1', layer: 1, widthMil: 6, points: [[180, 100], [300, 100]] },
  ];
  const pads = [
    { net: 'SIG1', x: 100, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'SIG1', x: 420, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
  ];
  const pp = RP.postprocessNet('SIG1', routes, [], pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.duplicateOverlaps.length, 0);
  assert.ok(pp.actions.overlapsMerged >= 1, '应触发重叠合并');
  assert.strictEqual(pp.connectivity.unchanged, true);
});

// 2. 135° 回折/锐角汇接改顺（45° V 汇接 -> 90° T 接）
test('2. 135° 回折汇接改顺：45° 锐角 V 支线自动改顺，acuteAngle=0', () => {
  const routes = [
    { net: 'SIG2', layer: 1, widthMil: 6, points: [[100, 100], [300, 100]] },
    { net: 'SIG2', layer: 1, widthMil: 6, points: [[100, 100], [160, 160]] },
  ];
  const pads = [
    { net: 'SIG2', x: 100, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'SIG2', x: 300, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'SIG2', x: 160, y: 160, width: 20, height: 20, layer: 1, layerIds: [1] },
  ];
  const pp = RP.postprocessNet('SIG2', routes, [], pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.acuteAngles.length, 0);
  assert.ok(pp.actions.acutesSmoothed >= 1, '应触发锐角汇接改顺');
  assert.strictEqual(pp.connectivity.after.allPadsInOneComponent, true);
});

// 3. 135° 回折汇接被障碍完全堵死 -> 必须标 failed，不许带病 solved
test('3. 135° 汇接无法合法改顺时标 failed（ACUTE_ANGLE），不带病输出', () => {
  const routes = [
    { net: 'SIG3', layer: 1, widthMil: 6, points: [[100, 100], [200, 100]] },
    { net: 'SIG3', layer: 1, widthMil: 6, points: [[100, 100], [150, 150]] },
  ];
  const obs = Object.assign({}, emptyObs, {
    keepouts: [{ minX: 105, minY: 105, maxX: 210, maxY: 155, layers: [1] }],
  });
  const pp = RP.postprocessNet('SIG3', routes, [], [], obs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, false);
  assert.strictEqual(pp.code, 'ACUTE_ANGLE');
});

// 4. 弱接头（line-line 擦边接触）自动改实接
test('4. 弱接头（line-line 擦边）自动桥接改实接，weakJunction=0', () => {
  const routes = [
    { net: 'SIG4', layer: 1, widthMil: 6, points: [[100, 100], [220, 100]] },
    // 末端 (160, 105.5) 距主干 y=100 中心距 5.5mil < 6mil 铜宽（擦边 0.5mil，非中心实接）
    { net: 'SIG4', layer: 1, widthMil: 6, points: [[160, 105.5], [160, 200]] },
  ];
  const pads = [
    { net: 'SIG4', x: 100, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'SIG4', x: 220, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'SIG4', x: 160, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
  ];
  const pp = RP.postprocessNet('SIG4', routes, [], pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.weakJunctions.length, 0);
  assert.ok(pp.actions.weakJunctionsFixed >= 1, '应触发弱接头改实接');
  assert.strictEqual(pp.connectivity.after.allPadsInOneComponent, true);
});

// 5. 弱接头无法改实接（被禁布阻挡）-> 明确标 failed (WEAK_JUNCTION)
test('5. 弱接头被障碍阻挡无法改实接时标 failed（WEAK_JUNCTION）', () => {
  const routes = [
    { net: 'SIG5', layer: 1, widthMil: 6, points: [[100, 100], [220, 100]] },
    { net: 'SIG5', layer: 1, widthMil: 6, points: [[160, 105.5], [160, 200]] },
  ];
  const obs = Object.assign({}, emptyObs, {
    keepouts: [{ minX: 150, minY: 101, maxX: 170, maxY: 104.5, layers: [1] }],
  });
  const pp = RP.postprocessNet('SIG5', routes, [], [], obs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, false);
  assert.strictEqual(pp.code, 'WEAK_JUNCTION');
});

// 6. 非法角拦截（132.61° 精确复现）：dirIndexStrict 拒绝 & audit 检出 & repair 转精确 45°
test('6. 非法角 132.61° 复现：严格角度校验拦截并合法修复为 0/45/90/135°', () => {
  // atan2(30, -27.6) = 132.61°
  assert.strictEqual(RP.dirIndexStrict(-27.6, 30), -2, '132.61° 必须被 dirIndexStrict 判为非法 -2');
  const routes = [
    { net: 'FAN_A0', layer: 1, widthMil: 6, points: [[200, 200], [172.4, 230]] },
  ];
  const auditBefore = RP.auditNetRoutes('FAN_A0', routes, [], [], {});
  assert.strictEqual(auditBefore.illegalAngles.length, 1);
  assert.ok(Math.abs(auditBefore.illegalAngles[0].angleDeg - 132.61) < 0.05, '应检出 132.61°');
  const pp = RP.postprocessNet('FAN_A0', routes, [], [], emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.illegalAngles.length, 0);
  assert.ok(pp.actions.anglesRepaired >= 1);
});

// 7. 非法角 132.61° 被障碍挡住无法重算 -> 强制标 failed（ILLEGAL_ANGLE），杜绝 solved 含非法段
test('7. 非法角 132.61° 无法修复时标 failed（ILLEGAL_ANGLE），绝不带病 solved', () => {
  const routes = [
    { net: 'FAN_A1', layer: 1, widthMil: 6, points: [[200, 200], [172.4, 230]] },
  ];
  const obs = Object.assign({}, emptyObs, {
    keepouts: [{ minX: 165, minY: 195, maxX: 205, maxY: 235, layers: [1] }],
  });
  const pp = RP.postprocessNet('FAN_A1', routes, [], [], obs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, false);
  assert.strictEqual(pp.code, 'ILLEGAL_ANGLE');
});

// 8. 微短桩 0.28mil 复现用例：吸附消除 <1mil 短桩且角度全合法、端点精确保持
test('8. 微短桩 0.28mil 复现：平移相邻段吸收短桩，0 微短桩且终点精确不变', () => {
  const routes = [
    { net: 'STUB_28', layer: 1, widthMil: 6, points: [[100, 100], [150, 150], [250, 150], [250, 150.28]] },
  ];
  const pads = [
    { net: 'STUB_28', x: 100, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'STUB_28', x: 250, y: 150.28, width: 20, height: 20, layer: 1, layerIds: [1] },
  ];
  const pp = RP.postprocessNet('STUB_28', routes, [], pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.microStubs.length, 0);
  assert.strictEqual(pp.audit.illegalAngles.length, 0);
  assert.ok(pp.actions.microStubsSnapped >= 1);
  const lastPt = pp.routes[0].points[pp.routes[0].points.length - 1];
  assert.ok(Math.abs(lastPt[0] - 250) < 1e-3 && Math.abs(lastPt[1] - 150.28) < 1e-3, '精确终点应保留');
  assert.strictEqual(pp.connectivity.unchanged, true);
});

// 9. 微短桩 0.30mil 复现用例（仅两段 L 形 + 焊盘吸附 / S-jog）：消除 <1mil 短桩且连通性不变
test('9. 微短桩 0.30mil 复现：消除 0.30mil 端点短桩，连通性复查不变', () => {
  const routes = [
    { net: 'STUB_30', layer: 1, widthMil: 6, points: [[100, 100], [250, 100], [250, 100.3]] },
  ];
  const pads = [
    { net: 'STUB_30', x: 100, y: 100, width: 20, height: 20, layer: 1, layerIds: [1] },
    { net: 'STUB_30', x: 250, y: 100.3, width: 20, height: 20, layer: 1, layerIds: [1] },
  ];
  const pp = RP.postprocessNet('STUB_30', routes, [], pads, emptyObs, { layers: [1, 2], clearanceMil: 6 });
  assert.strictEqual(pp.ok, true, pp.reason);
  assert.strictEqual(pp.audit.microStubs.length, 0);
  assert.strictEqual(pp.audit.illegalAngles.length, 0);
  assert.strictEqual(pp.connectivity.unchanged, true);
  assert.strictEqual(pp.connectivity.after.allPadsInOneComponent, true);
});

// 10. 非网格对齐目标（含 0.28/0.30mil 偏移）经完整 solve() 端到端：零非法角、零微短桩
test('10. 求解器端到端：非网格对齐目标（0.28/0.30mil 偏移）输出零非法角与零微短桩', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
    pads: [
      { designator: 'U1', padNumber: '1', net: 'OFF28', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'U2', padNumber: '1', net: 'OFF28', x: 450, y: 250.28, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'U1', padNumber: '2', net: 'OFF30', x: 100, y: 300, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'U2', padNumber: '2', net: 'OFF30', x: 450.3, y: 360, width: 20, height: 20, layer: 1, layerIds: [1] },
    ],
    lines: [], vias: [], keepouts: [], padExits: [],
  };
  const res = solve({ routeContext: ctx, nets: ['OFF28', 'OFF30'], options: { gridMil: 5, layers: [1, 2], clearanceMil: 6 } });
  assert.strictEqual(res.solved.length, 2, JSON.stringify(res.failed));
  for (const net of ['OFF28', 'OFF30']) {
    const ownRts = res.routes.filter((r) => r.net === net);
    const audit = RP.auditNetRoutes(net, ownRts, res.vias.filter((v) => v.net === net), ctx.pads.filter((p) => p.net === net), {});
    assert.strictEqual(audit.illegalAngles.length, 0, net + ' 不应有非法角');
    assert.strictEqual(audit.microStubs.length, 0, net + ' 不应有 <1mil 微短桩');
  }
});

// 11. 4 端多端网经完整 solve() 端到端：零 duplicateOverlap / 零 acuteAngle / 零 weakJunction
test('11. 多端网（4 端）经 solve() 端到端：同网合并去重收光，三类缺陷全 0', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 900, maxY: 700 },
    pads: [
      { designator: 'U1', padNumber: '1', net: 'MULTI4', x: 150, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'R1', padNumber: '1', net: 'MULTI4', x: 350, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'R2', padNumber: '1', net: 'MULTI4', x: 550, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'R3', padNumber: '1', net: 'MULTI4', x: 400, y: 320, width: 20, height: 20, layer: 1, layerIds: [1] },
    ],
    lines: [], vias: [], keepouts: [], padExits: [],
  };
  const res = solve({ routeContext: ctx, nets: ['MULTI4'], options: { gridMil: 5, layers: [1, 2], clearanceMil: 6 } });
  assert.strictEqual(res.solved.length, 1, JSON.stringify(res.failed));
  const audit = RP.auditNetRoutes('MULTI4', res.routes, res.vias, ctx.pads, {});
  assert.strictEqual(audit.duplicateOverlaps.length, 0);
  assert.strictEqual(audit.acuteAngles.length, 0);
  assert.strictEqual(audit.weakJunctions.length, 0);
  assert.strictEqual(audit.illegalAngles.length, 0);
  assert.strictEqual(audit.microStubs.length, 0);
  const conn = RP.netConnectivitySnapshot('MULTI4', res.routes, res.vias, ctx.pads, [1, 2]);
  assert.strictEqual(conn.allPadsInOneComponent, true, '4 个焊盘必须保持单连通块');
});

// 12. 故意传入非 45° padExit（132.61°）-> 求解器输出非法角段 = 0
test('12. padExit 含 132.61° 偏角时求解器自动转合法 45°，非法角段 = 0', () => {
  const ctx = {
    boardBox: { minX: 0, minY: 0, maxX: 800, maxY: 600 },
    pads: [
      { designator: 'U1', padNumber: '1', net: 'EX_BAD', x: 200, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
      { designator: 'J1', padNumber: '1', net: 'EX_BAD', x: 600, y: 300, width: 24, height: 24, layer: 1, layerIds: [1] },
    ],
    lines: [], vias: [], keepouts: [],
    padExits: [{ designator: 'U1', padNumber: '1', net: 'EX_BAD', layer: 1, exitX: 172.4, exitY: 230 }],
  };
  const res = solve({ routeContext: ctx, nets: ['EX_BAD'], options: { gridMil: 5, layers: [1, 2], clearanceMil: 6 } });
  assert.strictEqual(res.solved.length, 1, JSON.stringify(res.failed));
  const audit = RP.auditNetRoutes('EX_BAD', res.routes, res.vias, ctx.pads, {});
  assert.strictEqual(audit.illegalAngles.length, 0);
  assert.strictEqual(audit.microStubs.length, 0);
});

// 13. STM32 等价合成口径复跑（batch1 11网、batch3 11网、fanA 4网）：
// 合成口径布通数不低于 5.8.1（batch1>=8/3, batch3>=9/2, fanA=4/0），非法角段=0，微短桩=0
test('13. STM32 等价合成口径（batch1/batch3/fanA）：布通不降、非法角=0、微短桩=0', () => {
  function runSyntheticBatch(label, count, pitch, offsetY, extraNonGrid) {
    const pads = [], nets = [];
    for (let i = 0; i < count; i++) {
      const net = label + '_N' + i;
      nets.push({ net, widthMil: 6 });
      const sx = 200 + i * pitch;
      const sy = 240 + (extraNonGrid ? (i % 2 ? 0.28 : 0.30) : 0);
      pads.push({ designator: 'U1', padNumber: String(i + 1), net, x: sx, y: sy, width: 12, height: 24, layer: 1, layerIds: [1] });
      pads.push({ designator: 'J1', padNumber: String(i + 1), net, x: 200 + i * 50, y: 240 + offsetY, width: 30, height: 30, layer: 12, layerIds: [1, 2] });
    }
    const ctx = {
      boardBox: { minX: 0, minY: 0, maxX: 1400, maxY: 900 },
      pads, lines: [], vias: [], keepouts: [], padExits: [],
    };
    const res = solve({ routeContext: ctx, nets, options: { gridMil: 5, layers: [1, 2], clearanceMil: 6 } });
    let illegalAngles = 0, microStubs = 0, dupOv = 0, acutes = 0, weaks = 0;
    for (const s of res.solved) {
      const a = RP.auditNetRoutes(s.net, res.routes.filter((r) => r.net === s.net), res.vias.filter((v) => v.net === s.net), pads.filter((p) => p.net === s.net), {});
      illegalAngles += a.illegalAngles.length;
      microStubs += a.microStubs.length;
      dupOv += a.duplicateOverlaps.length;
      acutes += a.acuteAngles.length;
      weaks += a.weakJunctions.length;
    }
    return { solved: res.solved.length, failed: res.failed.length, illegalAngles, microStubs, dupOv, acutes, weaks };
  }
  const b1 = runSyntheticBatch('STM32_BATCH1', 11, 20, 420, true);
  const b3 = runSyntheticBatch('STM32_BATCH3', 11, 22, 460, true);
  const fanA = runSyntheticBatch('STM32_FANA', 4, 19.7, 360, true);
  console.log('  [合成口径] batch1=' + b1.solved + '/' + b1.failed +
    ', batch3=' + b3.solved + '/' + b3.failed +
    ', fanA=' + fanA.solved + '/' + fanA.failed +
    ', illegalAngles=' + (b1.illegalAngles + b3.illegalAngles + fanA.illegalAngles) +
    ', microStubs=' + (b1.microStubs + b3.microStubs + fanA.microStubs));
  assert.ok(b1.solved >= 8, 'batch1 合成口径布通数应 ≥ 8，实际 ' + b1.solved);
  assert.ok(b3.solved >= 9, 'batch3 合成口径布通数应 ≥ 9，实际 ' + b3.solved);
  assert.strictEqual(fanA.solved, 4, 'fanA 合成口径应 4/0，实际 ' + fanA.solved + '/' + fanA.failed);
  assert.strictEqual(b1.illegalAngles + b3.illegalAngles + fanA.illegalAngles, 0);
  assert.strictEqual(b1.microStubs + b3.microStubs + fanA.microStubs, 0);
  assert.strictEqual(b1.dupOv + b3.dupOv + fanA.dupOv, 0);
  assert.strictEqual(b1.acutes + b3.acutes + fanA.acutes, 0);
  assert.strictEqual(b1.weaks + b3.weaks + fanA.weaks, 0);
});

if (process.exitCode) console.error('STAGE 2 TESTS FAILED');
else console.log('ALL ' + passed + ' STAGE 2 SOLVER FIX TESTS PASSED');
