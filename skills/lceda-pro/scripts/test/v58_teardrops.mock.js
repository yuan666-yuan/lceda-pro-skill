// v5.8 P1-3 可选泪滴离线测试；不启动真实 EDA。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { runDeliveryCheck } = require('../js/pcb_delivery_check.js');
const body = fs.readFileSync(path.join(__dirname, '..', 'js', 'pcb_route.js'), 'utf8');
const tool = new Function('eda', '__CLI__', 'return (async()=>{' + body + '})()');
let passed = 0;
async function test(name, fn) { await fn(); passed += 1; console.log('ok - ' + name); }
function matrixConfig() {
  const data = { track2Track: 4, track2Pad: 4, track2Via: 4, track2ThroughHole: 4, pad2Pad: 4, pad2Via: 4, pad2ThroughHole: 4, via2Via: 4, via2ThroughHole: 4, throughHole2ThroughHole: 4 };
  return { config: { Spacing: { 'Safe Spacing': { safeSpacing: { unit: 'mil', form: { data } } } } } };
}
function pad(id, net, x, y, w, h) {
  return { id, net, x, y, w, h,
    getState_PrimitiveId() { return this.id; }, getState_PadNumber: () => '1', getState_Net() { return this.net; },
    getState_X() { return this.x; }, getState_Y() { return this.y; }, getState_Layer: () => 1, getState_PadType: () => 'SMD',
    getState_Pad() { return { width: this.w, height: this.h, layerIds: [1] }; } };
}
function state(dense) {
  const st = { nextId: 0, rats: [], lines: [], vias: [], fills: [], calls: { line: 0, via: 0, fill: 0, fillRead: 0, save: 0 }, components: [] };
  const pads = [pad('pad-sig', 'SIG', 100, 100, 20, 20), pad('pad-gnd', 'GND', 600, 600, 20, 20)];
  if (dense) pads.push(pad('pad-other', 'OTHER', 105, 100, 16, 16));
  st.components = [{ id: 'U1', pads,
    getState_PrimitiveId() { return this.id; }, getState_Designator: () => 'U1', getState_Layer: () => 1, getState_X: () => 100, getState_Y: () => 100 }];
  return st;
}
function wrapLine(st, l) {
  return Object.assign(l, {
    getState_PrimitiveId() { return this.id; }, getState_Net() { return this.net; }, getState_Layer() { return this.layer; },
    getState_StartX() { return this.x1; }, getState_StartY() { return this.y1; }, getState_EndX() { return this.x2; }, getState_EndY() { return this.y2; }, getState_LineWidth() { return this.width; },
  });
}
function makeEda(st) {
  return {
    sys_Timer: { setTimeoutTimer(n, ms, cb) { setImmediate(cb); } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B', pcb: { uuid: 'pcb' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab', activateDocument: async () => true },
    pcb_Document: {
      getRatlines: async () => ({ items: st.rats, hasMore: false }), save: async () => { st.calls.save += 1; return true; },
      beginCommandGroup: async () => ({ groupId: 'g' }), commitCommandGroup: async () => true, rollbackCommandGroup: async () => true,
    },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }] }),
    },
    pcb_Net: { getAllNetsName: async () => ['SIG', 'GND', 'OTHER'] },
    pcb_Drc: { getCurrentRuleConfiguration: async () => matrixConfig() },
    pcb_PrimitiveComponent: { getAll: async () => st.components, getAllPinsByPrimitiveId: async (id) => st.components.find((c) => c.id === id).pads },
    pcb_PrimitiveLine: {
      getAll: async () => st.lines,
      create: async (net, layer, x1, y1, x2, y2, width) => {
        st.calls.line += 1;
        const l = wrapLine(st, { id: 'line-' + (++st.nextId), net, layer, x1, y1, x2, y2, width });
        st.lines.push(l); return l;
      },
    },
    pcb_PrimitiveVia: {
      getAll: async () => st.vias,
      create: async (net, x, y, holeMil, diameterMil) => {
        st.calls.via += 1;
        const v = { id: 'via-' + (++st.nextId), net, x, y, holeMil, diameterMil,
          getState_PrimitiveId() { return this.id; }, getState_Net() { return this.net; }, getState_X() { return this.x; }, getState_Y() { return this.y; },
          getState_HoleDiameter() { return this.holeMil; }, getState_Diameter() { return this.diameterMil; }, getState_ViaType: () => 0 };
        st.vias.push(v); return v;
      },
    },
    pcb_MathPolygon: { createPolygon: (src) => ({ src, getSource: () => src }) },
    pcb_PrimitiveFill: {
      getAll: async () => { st.calls.fillRead += 1; return st.fills; },
      create: async (layer, polygon, net) => {
        st.calls.fill += 1;
        const f = { id: 'fill-' + (++st.nextId), layer, net, polygon,
          getState_PrimitiveId() { return this.id; }, getState_Layer() { return this.layer; }, getState_Net() { return this.net; }, getState_Polygon() { return this.polygon; } };
        st.fills.push(f); return f;
      },
    },
    pcb_PrimitivePour: { getAll: async () => [] },
  };
}
async function run(st, extra) {
  const args = Object.assign({ dryRun: true, confirmed: true, save: false,
    routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[100, 100], [200, 100]] }, { net: 'SIG', layer: 2, widthMil: 6, points: [[200, 100], [200, 200]] }],
    vias: [{ net: 'SIG', x: 200, y: 100, holeMil: 12, diameterMil: 20 }],
  }, extra || {});
  return tool(makeEda(st), { args });
}
(async () => {
  await test('默认关闭零影响且无内部 _source 字段', async () => {
    const st = state(); const res = await run(st);
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.data, 'teardrops'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(res.data, 'routeContext'), false);
    assert.strictEqual(st.calls.fillRead, 0);
  });
  await test('dryRun pad/via 泪滴方向、长度、45°锥角且零创建', async () => {
    const st = state(); const res = await run(st, { teardrops: true });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.applied.teardrops, 0);
    assert.strictEqual(st.calls.fill, 0);
    assert.strictEqual(res.data.teardrops.length, 3);
    for (const td of res.data.teardrops) {
      assert.strictEqual(td.points.length, 4);
      assert.ok(td.lengthMil >= 12 && td.angleDeg <= 45);
      assert.strictEqual(td.dryRun, true);
      assert.strictEqual(td.primitiveId, null);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(td, '_source'), false);
    }
    assert.ok(res.data.teardrops.some((td) => td.type === 'pad-track'));
    assert.strictEqual(res.data.teardrops.filter((td) => td.type === 'via-track').length, 2);
  });
  await test('apply 创建回读并联动交付检查 coverage=100', async () => {
    const st = state(); const res = await run(st, { dryRun: false, teardrops: true });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.applied.teardrops, 3);
    assert.strictEqual(st.calls.fill, 3);
    assert.ok(res.data.teardrops.every((td) => td.primitiveId && td.dryRun === false));
    const check = runDeliveryCheck(res.data, {});
    assert.strictEqual(check.teardropReport.checked, true);
    assert.strictEqual(check.teardropReport.coveragePct, 100);
    assert.ok(!check.findings.some((f) => f.category === 'teardrop'));
  });
  await test('密脚/其它焊盘溢出跳过，不强行覆盖', async () => {
    const st = state(true); const res = await run(st, { teardrops: true, allowClearanceViolation: true });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(res.data.teardropSkipped.some((x) => /密脚/.test(x.reason)));
    assert.strictEqual(res.data.teardrops.some((td) => td.type === 'pad-track'), false);
    assert.ok(res.warnings.some((w) => /\[teardrop\]/.test(w)));
  });
  await test('首末段过短明确跳过而不伪造泪滴', async () => {
    const st = state(); const res = await run(st, { teardrops: true, routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[100, 100], [105, 100]] }] });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(res.data.teardropSkipped.some((x) => /小于泪滴长度/.test(x.reason)));
    assert.strictEqual(res.data.teardrops.length, 0);
  });
  console.log('ALL ' + passed + ' V5.8 TEARDROP TESTS PASSED (MOCK ONLY)');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
