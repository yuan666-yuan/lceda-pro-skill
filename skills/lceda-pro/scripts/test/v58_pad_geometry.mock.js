#!/usr/bin/env node
// lceda-pro skill / v58_pad_geometry.mock.js (v5.8 P0-A)
// 离线回归测试（零第三方依赖、不启动 EDA）：
// 覆盖共享 scripts/lib/pad_geometry.js 与 6 个几何消费方：
//   pcb_route, pcb_review, pcb_pour, pcb_stitch, pcb_route_plan, pcb_place
// 真实数组形状来源：LCEDA-PRO-STM32-EXPERIMENT-REPORT.md §4.1
//   ['RECT', 55.5, 53.1, 0], ['OVAL', 11.8, 59.1], ['ELLIPSE', 70.9, 70.9]
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const JS = path.join(ROOT, 'scripts/js');
const LIB = path.join(ROOT, 'scripts/lib/pad_geometry.js');
const { padGeometry } = require(LIB);

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function approx(actual, expected, tol, msg) {
  const eps = tol == null ? 1e-3 : tol;
  assert.ok(
    typeof actual === 'number' && Math.abs(actual - expected) <= eps,
    (msg || '数值不匹配') + ': actual=' + actual + ', expected=' + expected
  );
}

async function runTool(toolFile, eda, args) {
  const code = fs.readFileSync(path.join(JS, toolFile), 'utf8');
  const fn = new AsyncFunction('eda', '__CLI__', code);
  return await fn(eda, { args: args || {} });
}

function makePad(opts) {
  return {
    getState_PrimitiveId: () => opts.id || ('pad-' + (opts.number || '1')),
    getState_PadNumber: () => {
      if (opts.throwPadNumber) throw new Error('PAD_NUMBER_FAIL');
      return String(opts.number != null ? opts.number : '1');
    },
    getState_Net: () => (opts.net != null ? opts.net : ''),
    getState_X: () => (opts.x === undefined ? 100 : opts.x),
    getState_Y: () => (opts.y === undefined ? 200 : opts.y),
    getState_Layer: () => (opts.layer === undefined ? 1 : opts.layer),
    getState_Rotation: () => (opts.rotation === undefined ? 0 : opts.rotation),
    getState_Hole: () => (opts.hole === undefined ? 0 : opts.hole),
    getState_Pad: () => {
      if (opts.throwPad) throw new Error('PAD_STATE_FAIL');
      return opts.pad;
    },
  };
}

function makeMockEda(opts) {
  const o = opts || {};
  const calls = { lineCreate: [], viaCreate: [], regionCreate: [], regionDelete: [], save: 0, rebuild: 0, modify: [] };
  const boardBox = o.boardBox || { minX: 0, minY: 0, maxX: 1200, maxY: 900 };
  const comps = o.comps || [];
  const padsByComp = o.padsByComp || {};
  const lines = (o.lines || []).slice();
  const vias = (o.vias || []).slice();
  const regions = (o.regions || []).slice();
  const pours = (o.pours || []).slice();
  const rats = (o.rats || []).slice();
  const nets = o.nets || ['GND', 'SIG', '3V3'];
  let seq = 1;
  const nextId = (p) => p + (seq++);

  const wrapComp = (c) => ({
    getState_PrimitiveId: () => c.id,
    getState_Designator: () => c.designator,
    getState_Layer: () => (c.layer == null ? 1 : c.layer),
    getState_X: () => c.x,
    getState_Y: () => c.y,
    getState_Rotation: () => c.rotation || 0,
    getState_Value: () => c.value || '',
    getState_Footprint: () => c.footprint || '',
    getState_PrimitiveLock: () => !!c.lock,
    getAllPins: async () => padsByComp[c.id] || [],
  });
  const wrapLine = (l) => ({
    getState_PrimitiveId: () => l.id,
    getState_Net: () => l.net || '',
    getState_Layer: () => l.layer || 1,
    getState_StartX: () => l.x1,
    getState_StartY: () => l.y1,
    getState_EndX: () => l.x2,
    getState_EndY: () => l.y2,
    getState_LineWidth: () => l.width || 6,
  });
  const wrapVia = (v) => ({
    getState_PrimitiveId: () => v.id,
    getState_Net: () => v.net || '',
    getState_X: () => v.x,
    getState_Y: () => v.y,
    getState_HoleDiameter: () => v.hole || 12,
    getState_Diameter: () => v.diameter || 20,
    getState_ViaType: () => (v.viaType != null ? v.viaType : 0),
  });
  const wrapRegion = (r) => ({
    getState_PrimitiveId: () => r.id,
    getState_RegionName: () => r.name || '',
    getState_Layer: () => r.layer || 1,
    getState_RuleType: () => r.ruleType || [5],
  });
  const wrapPour = (p) => ({
    getState_PrimitiveId: () => p.id,
    getState_Net: () => p.net || 'GND',
    getState_Layer: () => p.layer || 1,
    getState_PourName: () => p.name || '',
    getState_PourPriority: () => 0,
    getState_PourFillMethod: () => 'solid',
    getState_PreserveSilos: () => false,
  });

  return {
    calls,
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => { setImmediate(cb); return n; } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p-v58', friendlyName: 'V58PadGeomMock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 'sch-1' }, pcb: { uuid: 'pcb-1' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab-1', activateDocument: async () => true },
    pcb_Layer: {
      getAllLayers: async () => [
        { id: 1, name: 'TopLayer', type: 'SIGNAL', layerStatus: 1 },
        { id: 2, name: 'BottomLayer', type: 'SIGNAL', layerStatus: 1 },
      ],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({
        unit: 'mm',
        layers: [
          { layerId: 1, kind: 'copper', thickness: 0.035 },
          { layerId: 2, kind: 'copper', thickness: 0.035 },
        ],
      }),
    },
    pcb_Net: { getAllNetsName: async () => nets },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => ({
        config: {
          Spacing: { 'Other Spacing': { otherClearance: { unit: 'mm', form: { hole2Hole: 0.3 } } } },
          Physics: { Track: { copperThickness1oz: { unit: 'mm', form: { data: { '1': { minValue: 0.127 } } } } } },
        },
      }),
      getAllDifferentialPairs: async () => [],
      getAllNetClasses: async () => [],
      getAllEqualLengthNetGroups: async () => [],
    },
    pcb_MathPolygon: { createPolygon: (src) => src },
    pcb_Primitive: {
      findPrimitives: async ({ layers }) => (layers && layers.includes(11) ? { items: [{ primitiveId: 'outline-1' }] } : { items: [] }),
      getPrimitivesBBox: async (ids) => {
        if (ids.includes('outline-1')) return boardBox;
        const c = comps.find((x) => ids.includes(x.id));
        if (c) return c.box || { minX: c.x - c.w / 2, maxX: c.x + c.w / 2, minY: c.y - c.h / 2, maxY: c.y + c.h / 2 };
        const r = regions.find((x) => ids.includes(x.id));
        if (r && r.box) return r.box;
        return null;
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps.map(wrapComp),
      getAllPinsByPrimitiveId: async (cid) => padsByComp[cid] || [],
      modify: async (id, patch) => { calls.modify.push({ id, patch }); return true; },
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines.map(wrapLine),
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = { id: nextId('l'), net, layer, x1, y1, x2, y2, width };
        lines.push(l);
        calls.lineCreate.push(l);
        return wrapLine(l);
      },
      delete: async () => true,
    },
    pcb_PrimitivePolyline: {
      getAll: async () => [{
        getState_PrimitiveId: () => 'outline-1',
        getState_Layer: () => 11,
        getState_Polygon: () => ['R', boardBox.minX, boardBox.maxY, boardBox.maxX - boardBox.minX, boardBox.maxY - boardBox.minY, 0, 0],
      }],
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias.map(wrapVia),
      create: async (net, x, y, hole, diameter, viaType) => {
        const v = { id: nextId('v'), net, x, y, hole, diameter, viaType };
        vias.push(v);
        calls.viaCreate.push(v);
        return wrapVia(v);
      },
      delete: async () => true,
    },
    pcb_PrimitiveRegion: {
      getAll: async () => regions.map(wrapRegion),
      create: async (layer, poly, ruleType, name) => {
        const r = { id: nextId('r'), layer, poly, ruleType, name };
        regions.push(r);
        calls.regionCreate.push(r);
        return wrapRegion(r);
      },
      delete: async (ids) => { calls.regionDelete.push(...ids); return true; },
    },
    pcb_PrimitivePour: {
      getAll: async () => pours.map(wrapPour),
      create: async (net, layer, poly, fillMethod, preserveSilos, name) => {
        const p = { id: nextId('p'), net, layer, name };
        pours.push(p);
        return wrapPour(p);
      },
      rebuildAllCopperRegions: async () => { calls.rebuild += 1; return pours; },
    },
    pcb_PrimitiveAttribute: { getAll: async () => [], modify: async () => true },
    pcb_PrimitiveText: { getAll: async () => [] },
    pcb_PrimitiveArc: { getAll: async () => [] },
    pcb_Document: {
      beginCommandGroup: async () => ({ groupId: 'g-v58' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      getRatlines: async () => ({ items: rats, hasMore: false, nextCursor: null }),
      save: async () => { calls.save += 1; return true; },
      autoLayout: async () => { throw new Error('FORBIDDEN_AUTO_LAYOUT'); },
      autoRouting: async () => { throw new Error('FORBIDDEN_AUTO_ROUTING'); },
      startAutoRouting: async () => { throw new Error('FORBIDDEN_AUTO_ROUTING'); },
    },
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('ok - ' + name);
}

(async () => {
  // 1) RECT 数组 × 旋转 0 / 90 / -90 / 270
  await test('padGeometry: RECT [55.5, 53.1, 0] 旋转 0/90/-90/270', async () => {
    const r0 = padGeometry(makePad({ x: 100, y: 200, layer: 1, rotation: 0, pad: ['RECT', 55.5, 53.1, 0] }));
    assert.strictEqual(r0.valid, true);
    assert.strictEqual(r0.shape, 'RECT');
    approx(r0.width, 55.5);
    approx(r0.height, 53.1);
    approx(r0.bbox.minX, 100 - 27.75);
    approx(r0.bbox.maxX, 100 + 27.75);
    approx(r0.bbox.minY, 200 - 26.55);
    approx(r0.bbox.maxY, 200 + 26.55);
    assert.deepStrictEqual(r0.layerIds, [1]);
    assert.strictEqual(r0.isThroughHole, false);

    for (const rot of [90, -90, 270]) {
      const rr = padGeometry(makePad({ x: 100, y: 200, layer: 1, rotation: rot, pad: ['RECT', 55.5, 53.1, 0] }));
      assert.strictEqual(rr.valid, true);
      approx(rr.width, 53.1, 1e-3, 'rot=' + rot + ' width');
      approx(rr.height, 55.5, 1e-3, 'rot=' + rot + ' height');
      approx(rr.bbox.minX, 100 - 26.55);
      approx(rr.bbox.maxX, 100 + 26.55);
      approx(rr.bbox.minY, 200 - 27.75);
      approx(rr.bbox.maxY, 200 + 27.75);
    }
  });

  // 2) OVAL 数组 × 旋转 0 / 90 / -90
  await test('padGeometry: OVAL [11.8, 59.1] 旋转 0/90/-90', async () => {
    const o0 = padGeometry(makePad({ x: 300, y: 400, layer: 1, rotation: 0, pad: ['OVAL', 11.8, 59.1] }));
    assert.strictEqual(o0.valid, true);
    assert.strictEqual(o0.shape, 'OVAL');
    approx(o0.width, 11.8);
    approx(o0.height, 59.1);
    approx(o0.bbox.minX, 300 - 5.9);
    approx(o0.bbox.maxY, 400 + 29.55);

    for (const rot of [90, -90]) {
      const or = padGeometry(makePad({ x: 300, y: 400, layer: 1, rotation: rot, pad: ['OVAL', 11.8, 59.1] }));
      assert.strictEqual(or.valid, true);
      approx(or.width, 59.1, 1e-3, 'rot=' + rot + ' width');
      approx(or.height, 11.8, 1e-3, 'rot=' + rot + ' height');
      approx(or.bbox.minX, 300 - 29.55);
      approx(or.bbox.maxX, 300 + 29.55);
      approx(or.bbox.minY, 400 - 5.9);
      approx(or.bbox.maxY, 400 + 5.9);
    }
  });

  // 3) ELLIPSE 数组 × 旋转 0 / 90 + 单值圆
  await test('padGeometry: ELLIPSE [70.9, 70.9] 旋转 0/90 与单值形式', async () => {
    const e0 = padGeometry(makePad({ x: 500, y: 300, layer: 1, rotation: 0, pad: ['ELLIPSE', 70.9, 70.9] }));
    const e90 = padGeometry(makePad({ x: 500, y: 300, layer: 1, rotation: 90, pad: ['ELLIPSE', 70.9, 70.9] }));
    const e1 = padGeometry(makePad({ x: 500, y: 300, layer: 1, rotation: 0, pad: ['ELLIPSE', 70.9] }));
    for (const g of [e0, e90, e1]) {
      assert.strictEqual(g.valid, true);
      assert.strictEqual(g.shape, 'ELLIPSE');
      approx(g.width, 70.9);
      approx(g.height, 70.9);
      approx(g.bbox.maxX - g.bbox.minX, 70.9);
      approx(g.bbox.maxY - g.bbox.minY, 70.9);
    }
  });

  // 4) 旧对象形状回归（width/height 与 bbox 局部校准）
  await test('padGeometry: 旧对象形状 width/height 与 bbox 回归', async () => {
    const objWh = padGeometry(makePad({ x: 50, y: 60, layer: 1, rotation: 90, pad: { width: 40, height: 20, layerIds: [1] } }));
    assert.strictEqual(objWh.valid, true);
    assert.strictEqual(objWh.shape, 'OBJECT');
    approx(objWh.width, 20);
    approx(objWh.height, 40);
    assert.deepStrictEqual(objWh.layerIds, [1]);

    const objBbox = padGeometry(makePad({
      x: 500, y: 600, layer: 1, rotation: 0,
      pad: { bbox: { minX: -20, minY: -10, maxX: 20, maxY: 10 }, layerIds: [2] },
    }));
    assert.strictEqual(objBbox.valid, true);
    assert.strictEqual(objBbox.shape, 'BBOX');
    approx(objBbox.width, 40);
    approx(objBbox.height, 20);
    approx(objBbox.bbox.minX, 480);
    approx(objBbox.bbox.maxX, 520);
    approx(objBbox.bbox.minY, 590);
    approx(objBbox.bbox.maxY, 610);
    assert.deepStrictEqual(objBbox.layerIds, [2]);
  });

  // 5) THT 层 12 -> [1, 2] 映射
  await test('padGeometry: THT 层 12 映射为 [1, 2]（数组与旧对象）', async () => {
    const thtArr = padGeometry(makePad({ x: 100, y: 100, layer: 12, pad: ['ELLIPSE', 70.9, 70.9] }));
    assert.strictEqual(thtArr.valid, true);
    assert.strictEqual(thtArr.isThroughHole, true);
    assert.deepStrictEqual(thtArr.layerIds, [1, 2]);

    const thtObj = padGeometry(makePad({ x: 100, y: 100, layer: 1, pad: { width: 70.9, height: 70.9, layerIds: [12] } }));
    assert.strictEqual(thtObj.valid, true);
    assert.strictEqual(thtObj.isThroughHole, true);
    assert.deepStrictEqual(thtObj.layerIds, [1, 2]);
  });

  // 6) 不可读/非法焊盘绝不伪造 20/18mil
  await test('padGeometry: 无效输入返回 valid:false 与 null 几何（禁默认 20/18mil）', async () => {
    const badCases = [
      { x: 10, y: 20, layer: 1, pad: null },
      { x: 10, y: 20, layer: 1, pad: [] },
      { x: 10, y: 20, layer: 1, pad: ['RECT', 55.5] },
      { x: 10, y: 20, layer: 1, pad: ['RECT', 0, 10] },
      { x: 10, y: 20, layer: 1, pad: ['UNKNOWN', 20, 20] },
      { x: null, y: 20, layer: 1, pad: ['RECT', 55.5, 53.1, 0] },
      { x: 10, y: 20, layer: 1, throwPad: true },
    ];
    for (const c of badCases) {
      const r = padGeometry(makePad(c));
      assert.strictEqual(r.valid, false, '应为无效: ' + JSON.stringify(c));
      assert.strictEqual(r.width, null);
      assert.strictEqual(r.height, null);
      assert.strictEqual(r.bbox, null);
      assert.ok(typeof r.reason === 'string' && r.reason.length > 0);
    }
  });

  // 7) lceda-run.ps1 单源 preamble 注入冒烟测试（无外部 require 环境）
  await test('padGeometry: lceda-run.ps1 注入 preamble 与共享模块同源可运行', async () => {
    const libSrc = fs.readFileSync(LIB, 'utf8');
    const preamble = 'const __LCEDA_PAD_GEOM_MOD__ = (() => { const module = { exports: {} }; const exports = module.exports;\n'
      + libSrc + '\nreturn module.exports; })();\n'
      + "const require = (id) => { if (String(id).indexOf('pad_geometry') >= 0) return __LCEDA_PAD_GEOM_MOD__; throw new Error('Unsupported require in invoke runtime: ' + id); };\n";
    const body = "const { padGeometry: pg } = require('../lib/pad_geometry.js'); return pg(eda.pad);";
    const fn = new AsyncFunction('eda', preamble + body);
    const out = await fn({ pad: makePad({ x: 10, y: 20, layer: 1, rotation: 90, pad: ['OVAL', 11.8, 59.1] }) });
    assert.strictEqual(out.valid, true);
    approx(out.width, 59.1);
    approx(out.height, 11.8);
  });

  // 8) 消费方 pcb_route_plan：真实数组形状 + 旋转 + THT 层 12
  await test('pcb_route_plan: 数组形状焊盘输出真实 width/height/bbox/layerIds 与 padExits', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 200, h: 200, layer: 1 }];
    const padsByComp = {
      u1: [
        makePad({ number: '1', net: 'SIG', x: 360, y: 300, layer: 1, rotation: 0, pad: ['RECT', 55.5, 53.1, 0] }),
        makePad({ number: '2', net: 'SIG', x: 240, y: 300, layer: 1, rotation: 90, pad: ['OVAL', 11.8, 59.1] }),
        makePad({ number: '3', net: 'GND', x: 300, y: 360, layer: 12, rotation: 0, pad: ['ELLIPSE', 70.9, 70.9] }),
      ],
    };
    const res = await runTool('pcb_route_plan.js', makeMockEda({ comps, padsByComp }), {});
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.routeContext.status, 'VALID');
    assert.strictEqual(res.data.routeContext.valid, true);
    assert.strictEqual(res.data.routeContext.invalidPadCount, 0);
    assert.strictEqual(res.data.summary.routeContextStatus, 'VALID');
    assert.strictEqual(res.data.summary.totalPads, 3);
    assert.strictEqual(res.data.summary.validPads, 3);
    assert.strictEqual(res.data.summary.invalidPads, 0);
    const byNum = Object.fromEntries(res.data.routeContext.pads.map((p) => [p.padNumber, p]));
    approx(byNum['1'].width, 55.5);
    approx(byNum['1'].height, 53.1);
    assert.ok(byNum['1'].bbox && Math.abs((byNum['1'].bbox.maxX - byNum['1'].bbox.minX) - 55.5) < 0.05);
    approx(byNum['2'].width, 59.1);
    approx(byNum['2'].height, 11.8);
    assert.deepStrictEqual(byNum['2'].layerIds, [1]);
    approx(byNum['3'].width, 70.9);
    approx(byNum['3'].height, 70.9);
    assert.deepStrictEqual(byNum['3'].layerIds, [1, 2]);
    assert.ok(res.data.routeContext.padExits.length >= 1, 'OVAL 旋转后长宽差>=3 应产出 padExits');
  });

  // 9) 消费方 pcb_route_plan：全 null 显式标记 INVALID 并在 summary 报数
  await test('pcb_route_plan: 全部焊盘为 null 时 routeContext 标 INVALID 且不伪造尺寸', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 200, h: 200, layer: 1 }];
    const padsByComp = {
      u1: [
        makePad({ number: '1', net: 'SIG', x: 360, y: 300, layer: 1, pad: null }),
        makePad({ number: '2', net: 'GND', x: 240, y: 300, layer: 1, pad: null }),
      ],
    };
    const res = await runTool('pcb_route_plan.js', makeMockEda({ comps, padsByComp }), {});
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.routeContext.status, 'INVALID');
    assert.strictEqual(res.data.routeContext.valid, false);
    assert.strictEqual(res.data.routeContext.invalidPadCount, 2);
    assert.strictEqual(res.data.routeContext.invalidReason, 'PAD_GEOMETRY_INCOMPLETE');
    assert.strictEqual(res.data.summary.routeContextStatus, 'INVALID');
    assert.strictEqual(res.data.summary.totalPads, 2);
    assert.strictEqual(res.data.summary.validPads, 0);
    assert.strictEqual(res.data.summary.invalidPads, 2);
    for (const p of res.data.routeContext.pads) {
      assert.strictEqual(p.width, null);
      assert.strictEqual(p.height, null);
      assert.strictEqual(p.bbox, null);
    }
    assert.ok(res.warnings.some((w) => w.includes('INVALID') && w.includes('2/2')));
  });

  // 10) 消费方 pcb_route_plan：部分焊盘无效也必须标 INVALID
  await test('pcb_route_plan: 局部焊盘缺失时标 INVALID 并精确报数', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 200, h: 200, layer: 1 }];
    const padsByComp = {
      u1: [
        makePad({ number: '1', net: 'SIG', x: 360, y: 300, layer: 1, pad: ['RECT', 55.5, 53.1, 0] }),
        makePad({ number: '2', net: 'GND', x: 240, y: 300, layer: 1, pad: null }),
      ],
    };
    const res = await runTool('pcb_route_plan.js', makeMockEda({ comps, padsByComp }), {});
    assert.strictEqual(res.data.routeContext.status, 'INVALID');
    assert.strictEqual(res.data.routeContext.invalidPadCount, 1);
    assert.strictEqual(res.data.summary.validPads, 1);
    assert.strictEqual(res.data.summary.invalidPads, 1);
  });

  // 11) 消费方 pcb_route_plan：层号缺失标 MISSING_LAYER_IDS / INVALID
  await test('pcb_route_plan: 数组焊盘缺少层号时标 INVALID (MISSING_LAYER_IDS)', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 200, h: 200, layer: 1 }];
    const padsByComp = {
      u1: [makePad({ number: '1', net: 'SIG', x: 360, y: 300, layer: null, pad: ['RECT', 55.5, 53.1, 0] })],
    };
    const res = await runTool('pcb_route_plan.js', makeMockEda({ comps, padsByComp }), {});
    assert.strictEqual(res.data.routeContext.status, 'INVALID');
    assert.strictEqual(res.data.routeContext.invalidPadsSample[0].reason, 'MISSING_LAYER_IDS');
  });

  // 12) 消费方 pcb_route_plan：读取焊盘抛异常标 PAD_READ_EXCEPTION / INVALID
  await test('pcb_route_plan: 单焊盘抛异常时计入 invalidPadCount 并标 INVALID', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 200, h: 200, layer: 1 }];
    const padsByComp = {
      u1: [makePad({ number: '1', net: 'SIG', x: 360, y: 300, layer: 1, throwPadNumber: true, pad: ['RECT', 55.5, 53.1, 0] })],
    };
    const res = await runTool('pcb_route_plan.js', makeMockEda({ comps, padsByComp }), {});
    assert.strictEqual(res.data.routeContext.status, 'INVALID');
    assert.strictEqual(res.data.routeContext.invalidPadCount, 1);
    assert.strictEqual(res.data.routeContext.invalidPadsSample[0].reason, 'PAD_READ_EXCEPTION');
  });

  // 13) 消费方 pcb_route：旋转 90° OVAL 数组焊盘真实避障（20×20 兜底会漏报）
  await test('pcb_route: 旋转 90° OVAL 数组焊盘在 dryRun 中检出真实间距违规并警示不可读焊盘', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 120, h: 120, layer: 1 }];
    const padsByComp = {
      u1: [
        // 旋转 90° 后宽 59.1 (x: 270.45..329.55), 高 11.8 (y: 294.1..305.9)
        makePad({ number: '1', net: 'GND', x: 300, y: 300, layer: 1, rotation: 90, pad: ['OVAL', 11.8, 59.1] }),
        makePad({ number: '2', net: 'SIG', x: 500, y: 300, layer: 1, pad: null }),
      ],
    };
    const res = await runTool('pcb_route.js', makeMockEda({ comps, padsByComp }), {
      dryRun: true,
      confirmed: true,
      routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[325, 250], [325, 350]] }],
      vias: [],
    });
    assert.strictEqual(res.ok, false, '经过旋转后 OVAL 真实宽边 (x=325 ∈ 270.45..329.55) 必须被拦截');
    assert.strictEqual(res.code, 'CLEARANCE_VIOLATION');
    assert.ok(res.warnings.some((w) => w.includes('UNMEASURED') && w.includes('20mil')), '不可读焊盘应提示 UNMEASURED 且禁 20mil 假尺寸');
  });

  // 14) 消费方 pcb_review：RECT 数组 + THT ELLIPSE 层 12 准确触发 viaOnPad
  await test('pcb_review: RECT 与 THT 层 12 ELLIPSE 数组焊盘正确检出 viaOnPad 并警示不可读焊盘', async () => {
    const comps = [{ id: 'u1', designator: 'U1', x: 300, y: 300, w: 200, h: 200, layer: 1 }];
    const padsByComp = {
      u1: [
        makePad({ number: '1', net: 'SIG', x: 300, y: 300, layer: 1, rotation: 0, pad: ['RECT', 55.5, 53.1, 0] }),
        makePad({ number: '2', net: 'GND', x: 450, y: 300, layer: 12, rotation: 0, pad: ['ELLIPSE', 70.9, 70.9] }),
        makePad({ number: '3', net: '3V3', x: 560, y: 300, layer: 1, pad: null }),
      ],
    };
    const vias = [
      // 位于 RECT 焊盘边缘 (dx=24 < 55.5/2=27.75)，旧 20×20 兜底检测不到
      { id: 'v1', net: '3V3', x: 324, y: 300, hole: 12, diameter: 20, viaType: 0 },
      // 位于 THT ELLIPSE 焊盘边缘 (dx=30 < 70.9/2=35.45)
      { id: 'v2', net: 'SIG', x: 480, y: 300, hole: 12, diameter: 20, viaType: 0 },
    ];
    const res = await runTool('pcb_review.js', makeMockEda({ comps, padsByComp, vias }), {
      checks: ['viaOnPad'],
    });
    assert.strictEqual(res.ok, true, res.message);
    const hits = (res.data.findings || []).filter((f) => f.category === 'viaOnPad');
    assert.strictEqual(hits.length, 2, 'RECT 与 ELLIPSE 真实外扩区域应各命中 1 次 viaOnPad');
    assert.ok(res.warnings.some((w) => w.includes('未使用默认尺寸替代')), '不可读焊盘应给出告警');
  });

  // 15) 消费方 pcb_pour：keepout 使用旋转后真实数组焊盘 box 排除焊盘
  await test('pcb_pour: keepout 排除旋转 90° OVAL/RECT 数组焊盘并警示不可读焊盘', async () => {
    const comps = [{
      id: 'l1', designator: 'L1', x: 400, y: 400, w: 200, h: 120, layer: 1,
      box: { minX: 300, maxX: 500, minY: 340, maxY: 460 },
    }];
    const padsByComp = {
      l1: [
        // 旋转 90° 后宽 59.1 (x: 290.45..349.55), 高 11.8
        makePad({ number: '1', net: '3V3', x: 320, y: 400, layer: 1, rotation: 90, pad: ['OVAL', 11.8, 59.1] }),
        makePad({ number: '2', net: 'SIG', x: 480, y: 400, layer: 1, rotation: 0, pad: ['RECT', 55.5, 53.1, 0] }),
        makePad({ number: '3', net: 'GND', x: 400, y: 440, layer: 1, pad: null }),
      ],
    };
    const eda = makeMockEda({ comps, padsByComp });
    const res = await runTool('pcb_pour.js', eda, { action: 'keepout', dryRun: false, save: false });
    assert.strictEqual(res.ok, true, res.message);
    const reg = eda.calls.regionCreate.find((r) => String(r.name).startsWith('KEEPOUT_L1_'));
    assert.ok(reg && Array.isArray(reg.poly) && reg.poly[0] === 'R', '应产出 L1 禁布区矩形多边形');
    const left = reg.poly[1];
    const width = reg.poly[3];
    const right = left + width;
    // 排除左焊盘 (maxX=349.55) 与右焊盘 (minX=452.25) 后，禁布区应被收窄进两焊盘之间
    assert.ok(left >= 349.5, '禁布区左侧应避让旋转后 OVAL 焊盘右缘 349.55，实际=' + left);
    assert.ok(right <= 452.3, '禁布区右侧应避让 RECT 焊盘左缘 452.25，实际=' + right);
    assert.strictEqual(res.data.keepouts.created[0].padCount, 2, '应仅计入 2 个可读真实焊盘');
    assert.ok(res.warnings.some((w) => w.includes('未使用默认尺寸替代')), '不可读焊盘应给出告警');
  });

  // 16) 消费方 pcb_stitch：数组 SMD GND 焊盘按真实尺寸计算，跳过 THT 层 12 与不可读焊盘
  await test('pcb_stitch: gndPadVia 适配数组 SMD 焊盘、跳过 THT 层 12 并警示不可读焊盘', async () => {
    const comps = [{
      id: 'u1', designator: 'U1', x: 400, y: 400, w: 120, h: 120, layer: 1,
      box: { minX: 340, maxX: 460, minY: 340, maxY: 460 },
    }];
    const padsByComp = {
      u1: [
        // 旋转 90° 后宽 59.1, 高 11.8 (x: 450.45..509.55)
        makePad({ number: '1', net: 'GND', x: 480, y: 400, layer: 1, rotation: 90, pad: ['OVAL', 11.8, 59.1] }),
        // THT 层 12，必须跳过
        makePad({ number: '2', net: 'GND', x: 600, y: 400, layer: 12, rotation: 0, pad: ['ELLIPSE', 70.9, 70.9] }),
        // 不可读焊盘，必须跳过且不伪造 18mil
        makePad({ number: '3', net: 'GND', x: 400, y: 550, layer: 1, pad: null }),
      ],
    };
    const res = await runTool('pcb_stitch.js', makeMockEda({ comps, padsByComp }), {
      modes: ['gndPadVia'],
      dryRun: true,
      save: false,
      gndPadViaOffsetMil: 28,
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.counts.byMode.gndPadVia, 1, '应仅给 1 个 SMD GND 焊盘生成过孔（跳过 THT 与不可读焊盘）');
    assert.strictEqual(res.data.counts.thtGndPadsSkipped, 1, '应跳过 1 个 THT 层 12 GND 焊盘');
    assert.strictEqual(res.data.counts.smdGndPadsChecked, 1, '应仅检查 1 个可读 SMD GND 焊盘');
    const via = res.data.vias[0];
    assert.ok(via, '应返回计划过孔');
    // 真实半宽 29.55（而非 18），外移距离应大于 480 + 29.55
    assert.ok(via.x > 480 + 29.55, '过孔位置应避让旋转后 OVAL 真实半宽 29.55，实际 via.x=' + via.x);
    assert.ok(res.warnings.some((w) => w.includes('18mil')), '不可读焊盘应提示未使用默认 18mil');
  });

  // 17) 消费方 pcb_place：数组形状焊盘正常运行并在不可读时告警（不伪造 12mil）
  await test('pcb_place: 适配 RECT/OVAL/ELLIPSE 数组焊盘并在不可读时告警且不崩溃', async () => {
    const comps = [
      { id: 'u1', designator: 'U1', x: 300, y: 300, w: 120, h: 80, layer: 1 },
      { id: 'r1', designator: 'R1', x: 600, y: 300, w: 60, h: 40, layer: 1 },
    ];
    const padsByComp = {
      u1: [
        makePad({ number: '1', net: 'SIG', x: 340, y: 300, layer: 1, rotation: 0, pad: ['RECT', 55.5, 53.1, 0] }),
        makePad({ number: '2', net: 'GND', x: 260, y: 300, layer: 1, rotation: 90, pad: ['OVAL', 11.8, 59.1] }),
        makePad({ number: '3', net: '3V3', x: 300, y: 330, layer: 12, rotation: 0, pad: ['ELLIPSE', 70.9, 70.9] }),
      ],
      r1: [
        makePad({ number: '1', net: 'SIG', x: 580, y: 300, layer: 1, pad: null }),
        makePad({ number: '2', net: 'GND', x: 620, y: 300, layer: 1, pad: ['RECT', 55.5, 53.1, 0] }),
      ],
    };
    const res = await runTool('pcb_place.js', makeMockEda({ comps, padsByComp }), {
      dryRun: true,
      save: false,
      tidySilkscreen: false,
      profile: { placement: { iterations: 20, restarts: 2, topK: 2, seed: 42, refinement: { enabled: true, iterations: 40, maxTimeMs: 5000 } } },
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(res.warnings.some((w) => w.includes('R1') && w.includes('1/2')), 'R1 不可读焊盘应显式告警');
  });

  console.log('ALL ' + passed + ' V5.8 P0-A PAD GEOMETRY TESTS PASSED');
})().catch((e) => {
  console.error('FAIL:', e && e.stack ? e.stack : e);
  process.exit(1);
});
