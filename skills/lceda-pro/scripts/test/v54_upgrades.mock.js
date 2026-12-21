// v54_upgrades.mock.js — v5.4 升级项回归测试（node 直接跑，不启动 EDA）
// 覆盖：
//   1) pcb_junction_audit.js：同网弱接头（线-线/线-焊盘/线-过孔）、局部连通排除附带重叠、旋转焊盘、残尾/重复线/孤立过孔
//   2) pcb_review.js 第 37/38 项：weakJunction 与 danglingStub 集成检测
//   3) pcb_stitch.js & pcb_pour.js：多地网（GND + PGND）严格按精确单地网名隔离，不跨网打孔/拉线旁路保护
//   4) pcb_delivery_check.js：BOM/CPL/原生/DNP 四方对账 + SHA-256 delivery-manifest.json
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const JS_DIR = path.join(__dirname, '..', 'js');
const { auditJunctionsAndStubs } = require(path.join(JS_DIR, 'pcb_junction_audit.js'));
const { runDeliveryCheck } = require(path.join(JS_DIR, 'pcb_delivery_check.js'));

function loadTool(file) {
  const src = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}
const pcbReview = loadTool('pcb_review.js');
const pcbStitch = loadTool('pcb_stitch.js');
const pcbPour = loadTool('pcb_pour.js');

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}

(async () => {
  await test('v5.4 pcb_junction_audit：检出同网擦边弱接头并排除已强连通附带重叠', async () => {
    // 1) 两条 0.2mm 宽同网线中心距 0.16mm（铜缘重叠 0.04mm，DRC 会判通，但无中心线相接 -> 细颈弱接头）
    const rWeak = auditJunctionsAndStubs({
      units: 'mm',
      objects: [
        { id: 'L1', type: 'line', net: 'VCC', layers: ['L1'], a: [0, 0], b: [2, 0], width: 0.2 },
        { id: 'L2', type: 'line', net: 'VCC', layers: ['L1'], a: [2, 0.16], b: [4, 0.16], width: 0.2 },
      ],
    }, { checkStubs: false });
    assert.strictEqual(rWeak.ok, false);
    assert.strictEqual(rWeak.summary.weakJunctions, 1);
    assert.strictEqual(rWeak.weakJunctions[0].interpretation, 'edge_overlap');

    // 2) 加上垂直短桥段把 (2,0)-(2,0.16) 中心线真正连起来 -> 附带重叠应被局部强路径排除（0 弱接头）
    const rFixed = auditJunctionsAndStubs({
      units: 'mm',
      objects: [
        { id: 'L1', type: 'line', net: 'VCC', layers: ['L1'], a: [0, 0], b: [2, 0], width: 0.2 },
        { id: 'BR', type: 'line', net: 'VCC', layers: ['L1'], a: [2, 0], b: [2, 0.16], width: 0.2 },
        { id: 'L2', type: 'line', net: 'VCC', layers: ['L1'], a: [2, 0.16], b: [4, 0.16], width: 0.2 },
      ],
    }, { checkStubs: false });
    assert.strictEqual(rFixed.summary.weakJunctions, 0);
    assert.ok(rFixed.summary.incidentalContactsExcluded >= 1);

    // 3) 残尾 + 重复回头线 + 非地网孤立信号过孔（mil 输入）
    const rStub = auditJunctionsAndStubs({
      units: 'mil',
      pads: [{ id: 'U1.1', net: 'SIG1', layer: 1, x: 100, y: 100, width: 20, height: 20 }],
      vias: [{ id: 'V1', net: 'SIG1', x: 500, y: 500, diameter: 20, layers: [1, 2] }],
      lines: [
        { id: 'S1', net: 'SIG1', layer: 1, x1: 100, y1: 100, x2: 200, y2: 100, width: 6 }, // end 端悬空残尾
        { id: 'S2', net: 'SIG1', layer: 1, x1: 200, y1: 100, x2: 100, y2: 100, width: 6 }, // 与 S1 完全重合重复线
      ],
    });
    assert.ok(rStub.summary.redundantLines >= 1, '应检出完全重合重复线');
    assert.ok(rStub.summary.isolatedVias >= 1, '应提示孤立信号过孔');
  });

  await test('v5.4 pcb_review 第 37/38 项：检出 weakJunction 与 danglingStub', async () => {
    const eda = {
      sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
      dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'Rev54' }) },
      dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb1' } }] },
      dmt_EditorControl: { openDocument: async () => 't1', activateDocument: async () => true },
      pcb_Layer: {
        getAllLayers: async () => [{ id: 1, name: 'Top', type: 'SIGNAL', layerStatus: 1 }, { id: 2, name: 'Bot', type: 'SIGNAL', layerStatus: 1 }],
        getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }] }),
        getTheNumberOfCopperLayers: async () => 2,
      },
      pcb_Net: { getAllNetsName: async () => ['SIG1'] },
      pcb_Drc: { getCurrentRuleConfiguration: async () => ({}), getAllDifferentialPairs: async () => [] },
      pcb_Document: { getRatlines: async () => ({ items: [], hasMore: false }) },
      pcb_Primitive: { getPrimitivesBBox: async () => ({ minX: 0, minY: 0, maxX: 1000, maxY: 1000 }) },
      pcb_PrimitiveComponent: {
        getAll: async () => [{
          getState_PrimitiveId: () => 'u1', getState_Designator: () => 'U1', getState_Layer: () => 1,
          getState_X: () => 100, getState_Y: () => 100, getState_Rotation: () => 0,
        }],
        getAllPinsByPrimitiveId: async () => [{
          getState_PrimitiveId: () => 'p1', getState_PadNumber: () => '1', getState_Net: () => 'SIG1',
          getState_Layer: () => 1, getState_X: () => 100, getState_Y: () => 100,
          getState_Pad: () => ({ layerIds: [1], width: 20, height: 20, bbox: { minX: 90, maxX: 110, minY: 90, maxY: 110 } }),
        }],
      },
      pcb_PrimitiveLine: {
        getAll: async () => [
          { getState_PrimitiveId: () => 'l1', getState_Net: () => 'SIG1', getState_Layer: () => 1, getState_StartX: () => 100, getState_StartY: () => 100, getState_EndX: () => 200, getState_EndY: () => 100, getState_LineWidth: () => 10 },
          // l2 起点在 y=108（距 l1 中心 8mil < (10+10)/2=10mil -> 擦边弱接头），且终点 (300,108) 为悬空残尾
          { getState_PrimitiveId: () => 'l2', getState_Net: () => 'SIG1', getState_Layer: () => 1, getState_StartX: () => 200, getState_StartY: () => 108, getState_EndX: () => 300, getState_EndY: () => 108, getState_LineWidth: () => 10 },
        ],
      },
      pcb_PrimitiveVia: { getAll: async () => [] },
      pcb_PrimitiveArc: { getAll: async () => [] },
      pcb_PrimitivePolyline: { getAll: async () => [] },
      pcb_PrimitivePour: { getAll: async () => [] },
      pcb_PrimitivePoured: { getAll: async () => [] },
      pcb_PrimitiveRegion: { getAll: async () => [] },
      pcb_PrimitiveAttribute: { getAll: async () => [] },
    };
    const r = await pcbReview(eda, { args: { checks: ['weakJunction', 'danglingStub'] } });
    assert.strictEqual(r.ok, true);
    assert.ok(r.data.summary.byCategory.weakJunction >= 1, '应检出 weakJunction');
    assert.ok(r.data.summary.byCategory.danglingStub >= 1, '应检出 danglingStub');
    assert.ok(r.data.junctionMetrics && r.data.junctionMetrics.weakJunctions >= 1);
  });

  await test('v5.4 pcb_stitch & pcb_pour：多地网（GND + PGND）严格单地网隔离不混缝', async () => {
    const createdVias = [], createdLines = [];
    const eda = {
      sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
      dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'MultiGnd' }) },
      dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb1' } }] },
      dmt_EditorControl: { openDocument: async () => 't1', activateDocument: async () => true },
      pcb_Layer: {
        getAllLayers: async () => [{ id: 1, name: 'Top', type: 'SIGNAL', layerStatus: 1 }, { id: 2, name: 'Bot', type: 'SIGNAL', layerStatus: 1 }],
        getTheNumberOfCopperLayers: async () => 2,
      },
      pcb_Net: { getAllNetsName: async () => ['GND', 'PGND', 'SIG'] },
      pcb_Drc: { getCurrentRuleConfiguration: async () => ({}), getAllDifferentialPairs: async () => [] },
      pcb_Document: { beginCommandGroup: async () => ({ groupId: 'g1' }), commitCommandGroup: async () => true, rollbackCommandGroup: async () => true, save: async () => true },
      pcb_MathPolygon: { createPolygon: (src) => ({ getSource: () => src }) },
      pcb_Primitive: {
        findPrimitives: async () => ({ items: [{ primitiveId: 'ol1' }] }),
        getPrimitivesBBox: async (ids) => (ids[0] === 'ol1' ? { minX: 0, minY: 0, maxX: 1000, maxY: 1000 } : { minX: 280, minY: 280, maxX: 320, maxY: 320 }),
      },
      pcb_PrimitiveComponent: {
        getAll: async () => [{ getState_PrimitiveId: () => 'q1', getState_Designator: () => 'Q1', getState_Layer: () => 1, getState_X: () => 300, getState_Y: () => 300 }],
        getAllPinsByPrimitiveId: async () => [
          // 只有 PGND 焊盘，没有 GND 焊盘！v5.4 绝不能给 PGND 焊盘打 GND 缝合孔/引线！
          {
            getState_PrimitiveId: () => 'qp1', getState_PadNumber: () => '1', getState_Net: () => 'PGND',
            getState_Layer: () => 1, getState_X: () => 300, getState_Y: () => 300,
            getState_Pad: () => ({ layerIds: [1], width: 24, height: 24, bbox: { minX: 288, maxX: 312, minY: 288, maxY: 312 } }),
          },
        ],
      },
      pcb_PrimitiveLine: { getAll: async () => [], create: async (...a) => { createdLines.push(a); return { getState_PrimitiveId: () => 'nl1' }; } },
      pcb_PrimitivePolyline: { getAll: async () => [] },
      pcb_PrimitiveRegion: { getAll: async () => [] },
      pcb_PrimitiveVia: { getAll: async () => [], create: async (...a) => { createdVias.push(a); return { getState_PrimitiveId: () => 'nv1' }; } },
      pcb_PrimitivePour: { getAll: async () => [], create: async () => ({ getState_PrimitiveId: () => 'pr1' }) },
    };
    const st = await pcbStitch(eda, { args: { modes: ['gndPadVia'], dryRun: false } });
    assert.strictEqual(st.ok, true);
    assert.strictEqual(st.data.counts.byMode.gndPadVia, 0, '绝不能把 PGND 焊盘误当 GND 焊盘打孔连线');
    assert.strictEqual(createdVias.length, 0);
    assert.strictEqual(createdLines.length, 0);
    assert.ok(st.warnings.some((w) => w.includes('PGND') && w.includes('禁止跨地混缝')), '应发出多地隔离警告');

    const pr = await pcbPour(eda, { args: { action: 'pour', dryRun: true } });
    assert.strictEqual(pr.ok, true);
    assert.ok(pr.warnings.some((w) => w.includes('PGND') && w.includes('防反接')), 'pcb_pour 应发出多地防旁路提醒');
  });

  await test('v5.4 pcb_delivery_check：BOM/CPL/原生/DNP 四方对账 + SHA-256 manifest', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda_v54_deliv_'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'Gerber_V1.zip'), 'mock-gerber-data');
      // BOM 包含 R1, R2(应装), C1(DNP)
      fs.writeFileSync(path.join(tmpDir, 'BOM_V1.csv'),
        'Designator,Value,Mount\n"R1,R2",10k,Yes\nC1,100nF,DNP\n', 'utf8');
      // CPL 故意漏 R2 且误把 DNP 的 C1 放进 CPL！
      fs.writeFileSync(path.join(tmpDir, 'CPL_V1.csv'),
        'Designator,Mid X,Mid Y,Layer,Rotation\nR1,10,10,Top,0\nC1,20,20,Top,0\n', 'utf8');

      const bad = runDeliveryCheck({
        components: [{ designator: 'R1' }, { designator: 'R2' }, { designator: 'C1' }],
        rats: { total: 0 },
      }, { exportDir: tmpDir });
      assert.strictEqual(bad.ok, false);
      assert.strictEqual(bad.reconciliation.passed, false);
      assert.deepStrictEqual(bad.reconciliation.missingInCpl, ['R2']);
      assert.deepStrictEqual(bad.reconciliation.dnpLeakedToCpl, ['C1']);
      assert.ok(bad.manifest && bad.manifest.files.length === 3);
      assert.ok(bad.manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256)), '每个交付文件均应带 64 位 SHA-256');

      // 修正 CPL（含 R1、R2，移除 DNP C1）后应全通过
      fs.writeFileSync(path.join(tmpDir, 'CPL_V1.csv'),
        'Designator,Mid X,Mid Y,Layer,Rotation\nR1,10,10,Top,0\nR2,15,10,Top,0\n', 'utf8');
      const good = runDeliveryCheck({
        components: [{ designator: 'R1' }, { designator: 'R2' }, { designator: 'C1' }],
        rats: { total: 0 },
      }, { exportDir: tmpDir });
      assert.strictEqual(good.ok, true, JSON.stringify(good.findings));
      assert.strictEqual(good.reconciliation.passed, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  if (process.exitCode) console.error('SOME V5.4 UPGRADE TESTS FAILED');
  else console.log('ALL ' + passed + ' V5.4 UPGRADE TESTS PASSED');
})();
