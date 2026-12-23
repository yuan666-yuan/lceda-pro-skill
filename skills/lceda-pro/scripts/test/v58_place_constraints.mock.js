// v5.8 P1-4 安装孔与热约束离线测试。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const body = fs.readFileSync(path.join(__dirname, '..', 'js', 'pcb_place.js'), 'utf8');
const tool = new Function('eda', '__CLI__', 'return (async()=>{' + body + '})()');
let passed = 0;
async function test(name, fn) { await fn(); passed += 1; console.log('ok - ' + name); }
function comp(id, designator, x, y, name) {
  const c = { id, designator, name: name || designator, x, y, w: 40, h: 30, rotation: 0,
    getState_PrimitiveId() { return this.id; }, getState_Designator() { return this.designator; }, getState_Name() { return this.name; },
    getState_Footprint: () => 'TEST_FP', getState_PrimitiveLock: () => false, getState_Layer: () => 1,
    getState_X() { return this.x; }, getState_Y() { return this.y; }, getState_Rotation() { return this.rotation; } };
  c.pads = [{ net: 'SIG', x: x + 10, y,
    getState_Net: () => 'SIG', getState_PadNumber: () => '1', getState_X() { return this.x; }, getState_Y() { return this.y; },
    getState_Layer: () => 1, getState_PadType: () => 'SMD', getState_Pad: () => ({ width: 10, height: 10, layerIds: [1] }) }];
  return c;
}
function state(comps) {
  return { comps, calls: { modify: 0, save: 0 } };
}
function makeEda(st) {
  return {
    sys_Timer: { setTimeoutTimer(n, ms, cb) { setImmediate(cb); } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B', pcb: { uuid: 'pcb' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab', activateDocument: async () => true },
    pcb_Document: { getRatlines: async () => ({ items: [], hasMore: false }), save: async () => { st.calls.save += 1; return true; } },
    pcb_Layer: { getTheNumberOfCopperLayers: async () => 2 },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'outline' }], hasMore: false }),
      getPrimitivesBBox: async (ids) => {
        if (ids[0] === 'outline') return { minX: 0, minY: 0, maxX: 1000, maxY: 800 };
        const c = st.comps.find((x) => x.id === ids[0]);
        return c ? { minX: c.x - c.w / 2, minY: c.y - c.h / 2, maxX: c.x + c.w / 2, maxY: c.y + c.h / 2 } : null;
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => st.comps,
      getAllPinsByPrimitiveId: async (id) => st.comps.find((c) => c.id === id).pads,
      modify: async () => { st.calls.modify += 1; return true; },
    },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitiveAttribute: { getAll: async () => [] },
    pcb_PrimitivePolyline: { getAll: async () => [] },
  };
}
async function run(st, args) { return tool(makeEda(st), { args: Object.assign({ dryRun: true, profile: { placement: { iterations: 20, restarts: 2 } } }, args || {}) }); }
(async () => {
  await test('安装孔圆形硬禁区进入合法化且 dryRun 零写', async () => {
    const st = state([comp('R1', 'R1', 100, 100), comp('R2', 'R2', 700, 600)]);
    const res = await run(st, { mountingHoles: [{ id: 'MH1', x: 100, y: 100, diameter: 40 }] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.mountingHolePlan.items[0].keepoutRadiusMil, 40);
    assert.strictEqual(res.data.optimization.keepoutViolations, 0);
    assert.strictEqual(res.data.overlap.pairs, 0);
    assert.strictEqual(st.calls.modify + st.calls.save, 0);
  });
  await test('铜柱头半径与 standoffClearance 取更大值', async () => {
    const st = state([comp('R1', 'R1', 500, 400)]);
    const res = await run(st, { mountingHoles: [{ id: 'MH2', x: 300, y: 300, diameter: 20, screwHeadDiameter: 60 }], profile: { placement: { mountingHoleClearanceMil: 20, standoffClearanceMil: 5, iterations: 10, restarts: 1 } } });
    const item = res.data.mountingHolePlan.items[0];
    assert.strictEqual(item.holeKeepoutRadiusMil, 30);
    assert.strictEqual(item.standoffKeepoutRadiusMil, 35);
    assert.strictEqual(item.keepoutRadiusMil, 35);
    assert.strictEqual(item.keepout.shape, 'circle');
  });
  await test('非法安装孔明确 UNMEASURED 且不伪造禁布', async () => {
    const st = state([comp('R1', 'R1', 500, 400)]);
    const res = await run(st, { mountingHoles: [{ id: 'BAD', x: null, y: 100, diameter: 20 }] });
    assert.strictEqual(res.data.mountingHolePlan.status, 'UNMEASURED');
    assert.strictEqual(res.data.mountingHolePlan.items[0].keepout, null);
    assert.ok(res.warnings.some((w) => /UNMEASURED/.test(w)));
  });
  await test('热邻近线性惩罚进入 cost 与逐项报告', async () => {
    const st = state([comp('U_LDO', 'U_LDO', 100, 100), comp('R1', 'R1', 120, 100), comp('R2', 'R2', 700, 600)]);
    const res = await run(st, { fixed: ['U_LDO', 'R1'], profile: { placement: { iterations: 10, restarts: 1, thermal: { enabled: true, weightMil: 2, minDistanceMil: 80, patterns: ['LDO'] } } } });
    assert.strictEqual(res.data.thermal.enabled, true);
    assert.strictEqual(res.data.thermal.hotComponents[0].designator, 'U_LDO');
    assert.strictEqual(res.data.thermal.penaltyMil, 120);
    assert.strictEqual(res.data.thermal.neighbors[0].neighbor, 'R1');
  });
  await test('热约束默认关闭且 penalty=0', async () => {
    const st = state([comp('U_LDO', 'U_LDO', 100, 100), comp('R1', 'R1', 120, 100)]);
    const res = await run(st, {});
    assert.strictEqual(res.data.thermal.enabled, false);
    assert.strictEqual(res.data.thermal.penaltyMil, 0);
  });
  await test('boardSetup.mountingHoles.items 输入形状兼容', async () => {
    const st = state([comp('R1', 'R1', 500, 400)]);
    const res = await run(st, { boardSetup: { mountingHoles: { items: [{ id: 'MH3', xMil: 200, yMil: 200, diameterMil: 30 }] } } });
    assert.strictEqual(res.data.mountingHolePlan.items[0].id, 'MH3');
    assert.strictEqual(res.data.mountingHolePlan.items[0].keepoutRadiusMil, 35);
  });
  console.log('ALL ' + passed + ' V5.8 PLACE CONSTRAINT TESTS PASSED (MOCK ONLY)');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
