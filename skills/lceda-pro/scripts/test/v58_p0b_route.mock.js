// v5.8 第2段 P0-B：pcb_route 工具级离线 mock；不代表真实 LCEDA 客户端验证。
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const routeBody = fs.readFileSync(path.join(__dirname, '..', 'js', 'pcb_route.js'), 'utf8');
const route = new Function('eda', '__CLI__', 'return (async()=>{' + routeBody + '})()');
let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('ok - ' + name);
}
function matrixConfig(value) {
  const values = {
    track2Track: value, track2Pad: value, track2Via: value, track2ThroughHole: value,
    pad2Pad: value, pad2Via: value, pad2ThroughHole: value,
    via2Via: value, via2ThroughHole: value, throughHole2ThroughHole: value,
  };
  return { config: { Spacing: { 'Safe Spacing': { safeSpacing: { unit: 'mil', form: { data: values } } } } } };
}
function line(state, opts) {
  const l = {
    id: opts.id || ('line-' + (++state.nextId)), net: opts.net, layer: opts.layer == null ? 1 : opts.layer,
    x1: opts.x1, y1: opts.y1, x2: opts.x2, y2: opts.y2, width: opts.width == null ? 6 : opts.width,
    getState_PrimitiveId() { return this.id; }, getState_Net() { return this.net; }, getState_Layer() { return this.layer; },
    getState_StartX() { return this.x1; }, getState_StartY() { return this.y1; },
    getState_EndX() { return this.x2; }, getState_EndY() { return this.y2; }, getState_LineWidth() { return this.width; },
  };
  state.lines.push(l);
  return l;
}
function stateWith(config) {
  const state = { nextId: 0, nets: ['SIG', 'OTHER'], rats: [], lines: [], created: [], drcCalls: 0, config };
  line(state, { id: 'existing-other', net: 'OTHER', x1: 100, y1: 120, x2: 200, y2: 120, width: 6 });
  return state;
}
function makeEda(state) {
  return {
    sys_Timer: { setTimeoutTimer(name, ms, cb) { setImmediate(cb); return name; } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p0b', friendlyName: 'P0B Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', pcb: { uuid: 'pcb-p0b' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab-p0b', activateDocument: async () => true },
    pcb_Document: {
      getRatlines: async () => ({ items: state.rats.slice(), hasMore: false }),
      beginCommandGroup: async () => ({ groupId: 'g-p0b' }), commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true, save: async () => true,
    },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }] }),
    },
    pcb_Net: { getAllNetsName: async () => state.nets.slice() },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => state.config,
      checkDetailed: async () => {
        state.drcCalls += 1;
        const created = state.created[0];
        return { state: 'failed', totalCount: 1, failedItems: 0, groups: [{ name: 'Safe Spacing', count: 1 }], violations: [{
          ruleName: 'Safe Spacing', errorType: 'clearance', layerIds: [1], position: { x: 150, y: 100 },
          obj1: created && created.id, obj1Type: 'Track', globalIndex: created && created.id,
          explanation: 'mock project spacing', minDistance: 0.4, clearance: 0.8,
        }] };
      },
    },
    pcb_PrimitiveComponent: { getAll: async () => [], getAllPinsByPrimitiveId: async () => [] },
    pcb_PrimitiveLine: {
      getAll: async () => state.lines.slice(),
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = line(state, { net, layer, x1, y1, x2, y2, width });
        state.created.push(l);
        return l;
      },
    },
    pcb_PrimitiveVia: { getAll: async () => [], create: async () => { throw new Error('unexpected via'); } },
    pcb_MathPolygon: { createPolygon: (x) => x },
  };
}
async function run(state, args) { return route(makeEda(state), { args }); }
function argsFor(extra) {
  return Object.assign({ dryRun: true, routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[100, 100], [200, 100]] }] }, extra || {});
}
(async () => {
  await test('P0-B 工具：fab 4mil 通过但工程 track-track 8mil 拦截并映射 routeIndex', async () => {
    const state = stateWith(matrixConfig(8));
    state.lines[0].y1 = state.lines[0].y2 = 110; // 铜边净距 4mil
    const res = await run(state, argsFor());
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'PROJECT_CLEARANCE_VIOLATION');
    assert.strictEqual(res.data.clearance.passed, true, '旧 clearance 仍是 fab floor');
    assert.strictEqual(res.data.engineeringClearance.passed, false);
    assert.strictEqual(res.data.dryRunGate.status, 'FAIL');
    const v = res.data.engineeringClearance.violations.find((x) => x.routeIndex === 0);
    assert.ok(v && v.minRequiredMil === 8 && v.suggestedFix, JSON.stringify(res.data.engineeringClearance));
  });
  await test('P0-B 工具：完整矩阵下两档均通过才 dryRunGate=PASS', async () => {
    const res = await run(stateWith(matrixConfig(8)), argsFor());
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.clearance.mode, 'fab-floor');
    assert.strictEqual(res.data.engineeringClearance.mode, 'project-safe-spacing-matrix');
    assert.strictEqual(res.data.engineeringClearance.safeSpacingMatrix['track-track'], 8);
    assert.strictEqual(res.data.dryRunGate.status, 'PASS');
    assert.strictEqual(res.data.dryRunGate.passed, true);
  });
  await test('P0-B 工具：读不到完整矩阵明确口径未对齐且不得报通过', async () => {
    const res = await run(stateWith({ defaultClearanceMil: 4 }), argsFor());
    assert.strictEqual(res.ok, true, '工具执行成功与门禁结论分开');
    assert.strictEqual(res.data.drcAlignment.aligned, false);
    assert.strictEqual(res.data.engineeringClearance.status, 'UNMEASURED');
    assert.strictEqual(res.data.dryRunGate.passed, false);
    assert.strictEqual(res.data.dryRunGate.status, 'UNMEASURED');
    assert.ok(/口径未对齐/.test(res.message));
    assert.ok(!/两档校验通过/.test(res.message));
  });
  await test('P0-B 工具：apply 返回原始数/真实非零数/幽灵数并标需重开', async () => {
    const state = stateWith(matrixConfig(8));
    state.rats = [
      { primitiveId: 'ghost', net: 'SIG', length: 0, start: { x: 1, y: 1 }, end: { x: 1, y: 1 } },
      { primitiveId: 'real', net: 'OTHER', length: 50, start: { x: 0, y: 0 }, end: { x: 50, y: 0 } },
    ];
    const res = await run(state, argsFor({ dryRun: false, confirmed: true, save: false }));
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.remaining.rats, 2, '旧 rats 保留原始回读口径');
    assert.strictEqual(res.data.remaining.realRats, 1);
    assert.strictEqual(res.data.remaining.zeroLengthGhosts, 1);
    assert.strictEqual(res.data.remaining.needsReopen, true);
    assert.ok(/需重开回读为准/.test(res.message));
  });
  await test('P0-B 工具：可选官方 DRC 按新图元 ID 映射 routeIndex 并给 suggestedFix', async () => {
    const state = stateWith(matrixConfig(8));
    const res = await run(state, argsFor({ dryRun: false, confirmed: true, save: false, runDrcAfterApply: true }));
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(state.drcCalls, 1);
    assert.strictEqual(res.data.officialDrc.status, 'FAIL');
    const v = res.data.officialDrc.violations[0];
    assert.strictEqual(v.routeIndex, 0);
    assert.strictEqual(v.requiredClearanceMil, 8, '官方 clearance 单位 10mil 转 mil');
    assert.strictEqual(v.minDistanceMil, 4);
    assert.ok(v.suggestedFix && /route\[0\]/.test(v.suggestedFix.hint));
    assert.strictEqual(res.data.releaseGate.status, 'FAIL');
  });
  console.log('ALL ' + passed + ' V5.8 P0-B ROUTE INTEGRATION TESTS PASSED (MOCK ONLY; LIVE UNMEASURED)');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
