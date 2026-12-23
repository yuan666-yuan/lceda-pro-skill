// v5.8 P1-1 proposedRegions 离线测试；不启动真实 EDA。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const body = fs.readFileSync(path.join(__dirname, '..', 'js', 'pcb_pour.js'), 'utf8');
const tool = new Function('eda', '__CLI__', 'return (async()=>{' + body + '})()');
let passed = 0;
async function test(name, fn) { await fn(); passed += 1; console.log('ok - ' + name); }
function sourceBBox(src) {
  if (src[0] === 'R') return { minX: src[1], minY: src[2] - src[4], maxX: src[1] + src[3], maxY: src[2] };
  const pts = [];
  for (let i = 0; i < src.length; i += 1) if ((src[i] === 'M' || src[i] === 'L') && typeof src[i + 1] === 'number') pts.push({ x: src[i + 1], y: src[i + 2] });
  return { minX: Math.min(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxX: Math.max(...pts.map((p) => p.x)), maxY: Math.max(...pts.map((p) => p.y)) };
}
function state() {
  return { nextId: 0, pours: [], regions: [], calls: { pourCreate: 0, regionCreate: 0, regionDelete: 0, rebuild: 0, save: 0 }, components: [] };
}
function poly(src) { return { src, getSource: () => src }; }
function pourObj(st, net, layer, src) {
  const p = { id: 'pour-' + (++st.nextId), net, layer, polygon: poly(src),
    getState_PrimitiveId() { return this.id; }, getState_Net() { return this.net; }, getState_Layer() { return this.layer; }, getState_Polygon() { return this.polygon; } };
  st.pours.push(p); return p;
}
function regionObj(st, layer, src, name) {
  const r = { id: 'region-' + (++st.nextId), layer, name: name || 'USER_REGION', polygon: poly(src),
    getState_PrimitiveId() { return this.id; }, getState_Layer() { return this.layer; }, getState_RegionName() { return this.name; }, getState_Polygon() { return this.polygon; } };
  st.regions.push(r); return r;
}
function makeEda(st) {
  const outline = poly(['R', 0, 1000, 1000, 1000, 0, 0]);
  return {
    sys_Timer: { setTimeoutTimer(n, ms, cb) { setImmediate(cb); } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B', pcb: { uuid: 'pcb' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab', activateDocument: async () => true },
    pcb_Document: { save: async () => { st.calls.save += 1; return true; } },
    pcb_Layer: { getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }] },
    pcb_Net: { getAllNetsName: async () => ['GND', 'HV'] },
    pcb_MathPolygon: { createPolygon: (src) => poly(src) },
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'outline' }], hasMore: false }),
      getPrimitivesBBox: async (ids) => {
        if (ids[0] === 'outline') return { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
        const obj = st.pours.concat(st.regions, st.components).find((x) => x.id === ids[0]);
        if (obj && obj.polygon) return sourceBBox(obj.polygon.getSource());
        if (obj && obj.box) return obj.box;
        return null;
      },
    },
    pcb_PrimitivePolyline: { getAll: async () => [{ getState_Layer: () => 11, getState_Polygon: () => outline }] },
    pcb_PrimitiveComponent: {
      getAll: async () => st.components,
      getAllPinsByPrimitiveId: async () => [],
    },
    pcb_PrimitivePour: {
      getAll: async () => st.pours,
      create: async (net, layer, polygon, fillMethod, preserve, name, priority, width) => {
        st.calls.pourCreate += 1;
        const p = pourObj(st, net, layer, polygon.getSource());
        p.name = name; p.priority = priority; p.width = width;
        return p;
      },
      rebuildAllCopperRegions: async () => { st.calls.rebuild += 1; return st.pours; },
    },
    pcb_PrimitiveRegion: {
      getAll: async () => st.regions,
      create: async (layer, polygon, rules, name) => {
        st.calls.regionCreate += 1;
        const r = regionObj(st, layer, polygon.getSource(), name);
        r.ruleTypes = rules;
        return r;
      },
      delete: async () => { st.calls.regionDelete += 1; return true; },
    },
  };
}
async function run(st, args) { return tool(makeEda(st), { args }); }
const square = ['M', 100, 100, 'L', 200, 100, 'L', 200, 200, 'L', 100, 200, 'Z'];
(async () => {
  await test('dryRun 多边形面积/层/重叠警告且零写入', async () => {
    const st = state(); regionObj(st, 2, square, 'OLD');
    const res = await run(st, { action: 'keepout', dryRun: true, proposedRegions: [{ regionName: 'HV_KEEP', layerId: 2, ruleTypes: [5], polygon: { source: square } }] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.regions.planned[0].areaMil2, 10000);
    assert.strictEqual(res.data.regions.planned[0].layerId, 2);
    assert.strictEqual(res.data.regions.overlapWarnings.length, 1);
    assert.strictEqual(st.calls.pourCreate + st.calls.regionCreate + st.calls.regionDelete + st.calls.save, 0);
  });
  await test('confirmed 多边形 keepout 创建与 getAll 回读成功', async () => {
    const st = state();
    const res = await run(st, { action: 'keepout', confirmed: true, save: true, proposedRegions: [{ regionName: 'HV_KEEP', layerId: 2, ruleTypes: [5], polygon: { source: square } }] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.outcome, 'success');
    assert.strictEqual(st.calls.regionCreate, 1);
    assert.strictEqual(st.regions[0].name, 'HV_KEEP');
    assert.strictEqual(res.data.regions.created[0].primitiveId, st.regions[0].id);
    assert.strictEqual(res.data.readback.keepouts.confirmed, 1);
  });
  await test('pour 类型按指定层和网络创建', async () => {
    const st = state();
    const res = await run(st, { action: 'pour', confirmed: true, proposedRegions: [{ id: 'HV_POUR', ruleType: 'pour', net: 'HV', layer: 1, rect: [10, 10, 110, 60] }] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(st.pours.length, 1);
    assert.strictEqual(st.pours[0].net, 'HV');
    assert.strictEqual(st.pours[0].layer, 1);
    assert.strictEqual(res.data.readback.pours.confirmed, 1);
  });
  await test('自交/非法顶点整批拒绝且零创建', async () => {
    const st = state();
    const res = await run(st, { action: 'keepout', confirmed: true, proposedRegions: [{ id: 'BAD', layerId: 1, ruleTypes: [5], points: [[0, 0], [100, 100], [0, 100], [100, 0]] }] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'INVALID_PROPOSED_REGION');
    assert.strictEqual(st.calls.regionCreate, 0);
  });
  await test('非 dryRun 未 confirmed 拒绝且零写入', async () => {
    const st = state();
    const res = await run(st, { action: 'keepout', proposedRegions: [{ id: 'K', layerId: 1, ruleTypes: [5], rect: [0, 0, 10, 10] }] });
    assert.strictEqual(res.code, 'CONFIRMATION_REQUIRED');
    assert.strictEqual(st.calls.regionCreate + st.calls.pourCreate + st.calls.save, 0);
  });
  await test('R source 与非法层处理', async () => {
    const st = state();
    const res = await run(st, { action: 'keepout', dryRun: true, proposedRegions: [{ id: 'R1', layerId: 1, ruleTypes: [5], polygon: { source: ['R', 20, 100, 50, 60, 0, 0] } }] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.regions.planned[0].areaMil2, 3000);
    const bad = await run(st, { action: 'keepout', dryRun: true, proposedRegions: [{ id: 'BAD_LAYER', layerId: 99, ruleTypes: [5], rect: [0, 0, 10, 10] }] });
    assert.strictEqual(bad.code, 'INVALID_PROPOSED_REGION');
  });
  await test('旧矩形 keepout 路径不回归', async () => {
    const st = state();
    st.components = [{ id: 'ANT1', box: { minX: 400, minY: 400, maxX: 600, maxY: 500 },
      getState_PrimitiveId() { return this.id; }, getState_Designator: () => 'ANT1', getState_Layer: () => 1 }];
    const res = await run(st, { action: 'keepout' });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(st.calls.regionCreate, 2);
    assert.strictEqual(st.regions[0].polygon.getSource()[0], 'R');
  });
  console.log('ALL ' + passed + ' V5.8 PROPOSED REGION TESTS PASSED (MOCK ONLY)');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
