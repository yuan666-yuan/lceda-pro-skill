// v53_upgrades.mock.js — v5.3 核心升级项回归测试（node 直接跑，不启动 EDA）
// 覆盖：
//   1) P0-1: pcb_route dryRun & apply 异网间距/短路拦截（线-线、线-焊盘、过孔-焊盘、孔-孔）
//   2) P0-1 + P2: pcb_route_solve 默认 viaClearanceStrict:true、密脚不压盘打孔、dense-mcu 16/16 & 0 违规
//   3) P0-2: skill_doctor / pcb_route_gate / pcb_delivery_check 零依赖 Node 能力
//   4) P2: pcb_review 圆弧/复杂 ARC 折线/trace-pad/pad-pour 覆盖
//   5) P2: spec_draft_validate 看图生成 spec 草稿门禁
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const JS_DIR = path.join(__dirname, '..', 'js');
const { solve } = require(path.join(JS_DIR, 'pcb_route_solve.js'));
const { runDoctor } = require(path.join(JS_DIR, 'skill_doctor.js'));
const { runRouteGate } = require(path.join(JS_DIR, 'pcb_route_gate.js'));
const { runDeliveryCheck } = require(path.join(JS_DIR, 'pcb_delivery_check.js'));
const { validateDraft } = require(path.join(JS_DIR, 'spec_draft_validate.js'));
const bench = require('./route_benchmark.js');

function loadTool(file) {
  const src = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}
const pcbRoute = loadTool('pcb_route.js');
const pcbReview = loadTool('pcb_review.js');

function makeEda(opts) {
  const o = opts || {};
  const comps = (o.comps || []).map((c) => ({
    getState_PrimitiveId: () => c.id,
    getState_Designator: () => c.designator,
    getState_Layer: () => c.layer || 1,
    getState_X: () => c.x,
    getState_Y: () => c.y,
    getState_Rotation: () => c.rot || 0,
  }));
  const padsByComp = o.padsByComp || {};
  const lines = (o.lines || []).map((l, idx) => ({
    getState_PrimitiveId: () => l.id || ('l' + idx),
    getState_Net: () => l.net,
    getState_Layer: () => l.layer || 1,
    getState_StartX: () => l.x1,
    getState_StartY: () => l.y1,
    getState_EndX: () => l.x2,
    getState_EndY: () => l.y2,
    getState_LineWidth: () => l.width || 6,
  }));
  const vias = (o.vias || []).map((v, idx) => ({
    getState_PrimitiveId: () => v.id || ('v' + idx),
    getState_Net: () => v.net,
    getState_X: () => v.x,
    getState_Y: () => v.y,
    getState_HoleDiameter: () => v.hole || 12,
    getState_Diameter: () => v.diameter || 20,
    getState_ViaType: () => (v.type == null ? 0 : v.type),
  }));
  const arcs = (o.arcs || []).map((a, idx) => ({
    getState_PrimitiveId: () => a.id || ('a' + idx),
    getState_Net: () => a.net,
    getState_Layer: () => a.layer || 1,
    getState_LineWidth: () => a.width || 6,
    getState_StartX: () => a.x1,
    getState_StartY: () => a.y1,
    getState_EndX: () => a.x2,
    getState_EndY: () => a.y2,
    getState_ArcAngle: () => a.angle,
  }));
  const polylines = (o.polylines || []).map((p, idx) => ({
    getState_PrimitiveId: () => p.id || ('pl' + idx),
    getState_Net: () => p.net,
    getState_Layer: () => p.layer || 1,
    getState_LineWidth: () => p.width || 6,
    getState_Polygon: () => ({ getSource: () => p.source }),
  }));
  const pours = (o.pours || []).map((pr, idx) => ({
    getState_PrimitiveId: () => pr.id || ('pr' + idx),
    getState_Net: () => pr.net,
    getState_Layer: () => pr.layer || 1,
    getState_Clearance: () => pr.clearance,
    getState_Polygon: () => ({ getSource: () => pr.source || [] }),
  }));
  const poured = (o.poured || []).map((pr, idx) => ({
    getState_PrimitiveId: () => pr.id || ('pd' + idx),
    getState_Net: () => pr.net,
    getState_Layer: () => pr.layer || 1,
    getState_Polygon: () => ({ getSource: () => pr.source }),
  }));

  const createdLines = [];
  const createdVias = [];

  return {
    _createdLines: createdLines,
    _createdVias: createdVias,
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'V53Test' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb1' } }] },
    dmt_EditorControl: {
      getCurrentDocumentInfo: async () => ({ uuid: 'pcb1' }),
      openDocument: async () => 'tab1',
      activateDocument: async () => true,
    },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, name: 'TopLayer', type: 'SIGNAL', layerStatus: 1 }, { id: 2, name: 'BottomLayer', type: 'SIGNAL', layerStatus: 1 }],
      getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }, { layerId: 2, kind: 'copper', thickness: 0.035 }] }),
      getTheNumberOfCopperLayers: async () => 2,
    },
    pcb_Net: { getAllNetsName: async () => o.nets || ['SIG1', 'SIG2', 'GND', '3V3'] },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => ({}),
      getAllDifferentialPairs: async () => [],
    },
    pcb_Document: {
      getRatlines: async () => ({ items: [], hasMore: false }),
      beginCommandGroup: async () => ({ groupId: 'g1' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      save: async () => true,
    },
    pcb_Primitive: {
      getPrimitivesBBox: async (ids) => {
        const id = ids[0];
        if (o.bboxById && o.bboxById[id]) return o.bboxById[id];
        return { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps,
      getAllPinsByPrimitiveId: async (cid) => (padsByComp[cid] || []).map((p) => ({
        getState_PrimitiveId: () => p.id,
        getState_PadNumber: () => p.number,
        getState_Net: () => p.net,
        getState_Layer: () => p.layer || 1,
        getState_X: () => p.x,
        getState_Y: () => p.y,
        getState_Pad: () => ({
          layerIds: p.layerIds || [p.layer || 1],
          width: p.w || 20, height: p.h || 20,
          bbox: { minX: p.x - (p.w || 20) / 2, maxX: p.x + (p.w || 20) / 2, minY: p.y - (p.h || 20) / 2, maxY: p.y + (p.h || 20) / 2 },
        }),
      })),
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines,
      create: async (net, layer, x1, y1, x2, y2, w) => { createdLines.push({ net, layer, x1, y1, x2, y2, w }); return { getState_PrimitiveId: () => 'nl' + createdLines.length }; },
      delete: async () => true,
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias,
      create: async (net, x, y, hole, dia, viaType) => { createdVias.push({ net, x, y, hole, dia, viaType }); return { getState_PrimitiveId: () => 'nv' + createdVias.length }; },
      delete: async () => true,
    },
    pcb_PrimitiveArc: { getAll: async () => arcs },
    pcb_PrimitivePolyline: { getAll: async () => polylines },
    pcb_PrimitivePour: { getAll: async () => pours },
    pcb_PrimitivePoured: { getAll: async () => poured },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitiveAttribute: { getAll: async () => [] },
  };
}

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}

(async () => {
  await test('v5.3 P0-1 pcb_route dryRun 拦截异网线-线短路与间距违规', async () => {
    const eda = makeEda({
      lines: [{ net: 'SIG2', layer: 1, x1: 100, y1: 100, x2: 300, y2: 100, width: 6 }],
    });
    // 1) 相交短路
    const rShort = await pcbRoute(eda, { args: { dryRun: true, routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[200, 50], [200, 150]] }] } });
    assert.strictEqual(rShort.ok, false);
    assert.strictEqual(rShort.code, 'CLEARANCE_VIOLATION');
    assert.ok(rShort.data.clearance.shortCount >= 1);
    assert.ok(rShort.data.clearance.byType['short:trace-trace'] >= 1);

    // 2) 平行但边距仅 2mil < 4mil
    const rClr = await pcbRoute(eda, { args: { dryRun: true, routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 108], [300, 108]] }] } });
    assert.strictEqual(rClr.ok, false);
    assert.strictEqual(rClr.code, 'CLEARANCE_VIOLATION');
    assert.ok(rClr.data.clearance.clearanceCount >= 1);

    // 3) 合法间距（中心距 16mil -> 边距 10mil >= 4mil）放行
    const rOk = await pcbRoute(eda, { args: { dryRun: true, routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 116], [300, 116]] }] } });
    assert.strictEqual(rOk.ok, true, rOk.message);
    assert.strictEqual(rOk.data.clearance.passed, true);
  });

  await test('v5.3 P0-1 pcb_route 拦截线-焊盘与过孔-焊盘/孔-孔间距违规且不落盘', async () => {
    const eda = makeEda({
      comps: [{ id: 'u1', designator: 'U1', x: 200, y: 200, layer: 1 }],
      padsByComp: { u1: [{ id: 'p1', number: '1', net: 'GND', layer: 1, layerIds: [1], x: 200, y: 200, w: 20, h: 20 }] },
      vias: [{ net: 'GND', x: 500, y: 500, hole: 12, diameter: 20, type: 0 }],
    });
    // 线太近异网焊盘（焊盘 y=190..210，线在 y=214 宽 6 -> 边距 1mil < 4mil）
    const rPad = await pcbRoute(eda, { args: { dryRun: false, confirmed: true, routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 214], [300, 214]] }] } });
    assert.strictEqual(rPad.ok, false);
    assert.strictEqual(rPad.code, 'CLEARANCE_VIOLATION');
    assert.strictEqual(eda._createdLines.length, 0, '违规时严禁写回任何走线');
    assert.ok(rPad.data.clearance.byType['clearance:trace-pad'] >= 1);

    // 过孔压异网焊盘附近（via r=10, 距焊盘边缘仅 2mil < 4mil）
    const rViaPad = await pcbRoute(eda, { args: { dryRun: true, vias: [{ net: 'SIG1', x: 222, y: 200, holeMil: 12, diameterMil: 20 }] } });
    assert.strictEqual(rViaPad.ok, false);
    assert.strictEqual(rViaPad.code, 'CLEARANCE_VIOLATION');
    assert.ok(rViaPad.data.clearance.byType['clearance:via-pad'] >= 1);

    // 异网过孔孔-孔距不足（中心距 20mil -> 铜边距 0 短路；中心距 25mil -> 铜边距 5>=4 但孔边距 13>=10 OK；中心距 21mil -> 孔边距 9<10 且铜边距 1<4）
    const rH2H = await pcbRoute(eda, { args: { dryRun: true, minClearanceMil: 2, vias: [{ net: 'SIG1', x: 521, y: 500, holeMil: 12, diameterMil: 18 }] } });
    assert.strictEqual(rH2H.ok, false);
    assert.strictEqual(rH2H.code, 'CLEARANCE_VIOLATION');
    assert.ok(rH2H.data.clearance.byType['clearance:hole-to-hole'] >= 1);
  });

  await test('v5.3 P0-1 + P2 求解器默认严格过孔间距：dense-mcu 16/16 且 viaClr=0 / padClr=0', async () => {
    const bd = bench.buildDenseMcu();
    const r = solve(bd.input);
    const v = bench.validateResult(r, bd.input);
    assert.strictEqual(r.solved.length, 16, 'dense-mcu 应 16/16 全通，实际 ' + r.solved.length);
    assert.strictEqual(v.viaClearance, 0, 'viaClearance 必须为 0');
    assert.strictEqual(v.padClearance, 0, 'padClearance 必须为 0');
    assert.strictEqual(v.structuralPassed, true);
  });

  await test('v5.3 P0-2 skill_doctor + pcb_route_gate + pcb_delivery_check 零依赖 Node 工具', async () => {
    const doc = runDoctor({ live: false });
    assert.strictEqual(doc.ok, true);
    assert.strictEqual(doc.node.available, true);
    assert.strictEqual(doc.manifest.ok, true);
    assert.strictEqual(typeof doc.python.available, 'boolean');

    // pcb_route_gate: 检出 3W 平行 + 非 45° 斜段
    const gateBad = runRouteGate({
      routes: [
        { net: 'A', layer: 1, widthMil: 6, points: [[0, 0], [200, 0]] },
        { net: 'B', layer: 1, widthMil: 6, points: [[0, 12], [200, 12]] },
        { net: 'C', layer: 1, widthMil: 6, points: [[0, 50], [100, 70]] }, // 非 45°
      ],
    });
    assert.strictEqual(gateBad.ok, false);
    assert.strictEqual(gateBad.summary.nonGridAngles, 1);
    assert.strictEqual(gateBad.spacing3W.candidates.length, 1);

    // pcb_delivery_check: 功率线太细 + 开尔文异层 + 0 泪滴 + 缺失生产文件
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda_deliv_'));
    fs.writeFileSync(path.join(tmpDir, 'Gerber_PCB.zip'), 'mock');
    try {
      const deliv = runDeliveryCheck({
        lines: [
          { net: 'VBUS', layer: 1, x1: 0, y1: 0, x2: 500, y2: 0, width: 10 }, // 3A 需 ~54mil
          { net: 'CS_P', layer: 1, x1: 0, y1: 100, x2: 200, y2: 100, width: 6 },
          { net: 'CS_N', layer: 2, x1: 0, y1: 100, x2: 200, y2: 100, width: 6 },
        ],
        pads: [{ x: 0, y: 0 }],
        vias: [],
        teardrops: [],
        rats: { total: 0 },
        powerSpecs: [{ net: 'VBUS', currentA: 3, oz: 1, dT: 10 }],
        kelvinPairs: [{ name: 'CS', pNet: 'CS_P', nNet: 'CS_N' }],
      }, { exportDir: tmpDir });
      assert.strictEqual(deliv.ok, false);
      assert.ok(deliv.findings.some((f) => f.category === 'powerRouting'));
      assert.ok(deliv.findings.some((f) => f.category === 'kelvinSensing'));
      assert.ok(deliv.findings.some((f) => f.category === 'teardrop'));
      assert.ok(deliv.findings.some((f) => f.category === 'deliverables'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await test('v5.3 P2 pcb_review 覆盖圆弧、含 ARC 复杂折线、线-焊盘短路与焊盘-铺铜短路', async () => {
    const eda = makeEda({
      comps: [{ id: 'u1', designator: 'U1', x: 500, y: 500, layer: 1 }],
      padsByComp: {
        u1: [
          { id: 'p1', number: '1', net: 'SIG2', layer: 1, layerIds: [1], x: 500, y: 500, w: 30, h: 30 },
          { id: 'p2', number: '2', net: '3V3', layer: 1, layerIds: [1], x: 800, y: 800, w: 30, h: 30 },
        ],
      },
      lines: [
        { id: 'l1', net: 'SIG1', layer: 1, x1: 100, y1: 100, x2: 200, y2: 100, width: 6 },
        { id: 'l2', net: 'SIG1', layer: 1, x1: 450, y1: 500, x2: 550, y2: 500, width: 6 }, // 穿过 SIG2 焊盘
      ],
      arcs: [
        { id: 'a1', net: 'SIG2', layer: 1, x1: 150, y1: 50, x2: 150, y2: 150, angle: 90, width: 6 }, // 穿过 l1
      ],
      polylines: [
        { id: 'pl1', net: 'SIG2', layer: 1, width: 6, source: [120, 60, 'ARC', 90, 120, 140] },
      ],
      pours: [{ id: 'pr1', net: 'GND', layer: 1, clearance: 2.5 }],
      poured: [{ id: 'pd1', net: 'GND', layer: 1, source: ['R', 750, 750, 100, 100] }], // 盖住 3V3 焊盘 (800,800)
      bboxById: { pl1: { minX: 120, minY: 60, maxX: 160, maxY: 140 } },
    });
    const rev = await pcbReview(eda, { args: { checks: ['short', 'traceClearance'] } });
    assert.strictEqual(rev.ok, true);
    const fsList = rev.data.findings;
    assert.ok(fsList.some((f) => f.category === 'short' && f.type === 'trace-trace' && f.primitives && f.primitives.includes('a1')), '应检出圆弧 a1 与直线短路');
    assert.ok(fsList.some((f) => f.category === 'short' && f.type === 'trace-pad' && f.pad === 'U1.1'), '应检出走线穿过异网焊盘短路');
    assert.ok(fsList.some((f) => f.category === 'short' && f.type === 'pad-pour' && f.pad === 'U1.2'), '应检出异网焊盘落入已铺铜区短路');
    assert.ok(fsList.some((f) => f.category === 'traceClearance' && f.subType === 'pour-clearance-rule'), '应检出铺铜安全间距低于工艺下限');
  });

  await test('v5.3 P2 spec_draft_validate 拦截读图不确定项并校验 C1523/引脚冲突', async () => {
    const draft = {
      components: [
        { designator: 'R1', library: 'C1523', value: '10k' },
        { designator: 'C1', library: '', value: '100nF?', uncertain: true },
      ],
      nets: [{ net: 'SIG', pins: ['R1.1', 'C1.1'] }],
      uncertain: [{ item: 'C1', question: '封装是 0402 还是 0603？' }],
    };
    const r1 = validateDraft(draft);
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.code, 'UNCERTAIN_ITEMS_REMAINING');
    assert.ok(r1.uncertain.length >= 2);
    assert.ok(r1.warnings.some((w) => w.includes('C1523')));

    // 确认消除后通过并输出 cleanSpec
    const clean = {
      components: [
        { designator: 'R1', library: 'C25744', value: '10k' },
        { designator: 'C1', library: 'C14663', value: '100nF' },
      ],
      nets: [{ net: 'SIG', pins: ['R1.1', 'C1.1'] }],
    };
    const r2 = validateDraft(clean);
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(r2.code, 'OK');
    assert.ok(r2.cleanSpec && r2.cleanSpec.components.length === 2);
  });

  if (process.exitCode) console.error('SOME V5.3 UPGRADE TESTS FAILED');
  else console.log('ALL ' + passed + ' V5.3 UPGRADE TESTS PASSED');
})();
