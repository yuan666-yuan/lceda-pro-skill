// v55_wave2.mock.js — v5.5 第二批（#7 实心铜皮+散热孔+细脚渐缩 / #8 zones 分区布局+偏移建议 / #6 自动分批裁剪+增量补线）
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const JS_DIR = path.join(ROOT, 'scripts', 'js');
const { solve, solveBatched } = require(path.join(JS_DIR, 'pcb_route_solve.js'));

function loadEdaTool(file) {
  const src = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
  return new Function('eda', '__CLI__', 'return (async()=>{' + src + '})()');
}

const pcbRoute = loadEdaTool('pcb_route.js');
const pcbPlace = loadEdaTool('pcb_place.js');

function makeRouteEda(opts) {
  const o = opts || {};
  const createdLines = [];
  const createdVias = [];
  const createdFills = [];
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
  const rats = o.rats || [];

  return {
    _createdLines: createdLines,
    _createdVias: createdVias,
    _createdFills: createdFills,
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'V55Test' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb1' } }] },
    dmt_EditorControl: { getCurrentDocumentInfo: async () => ({ uuid: 'pcb1' }), openDocument: async () => 'tab1', activateDocument: async () => true },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({ outerCopperOz: 1 }),
    },
    pcb_Net: { getAllNetsName: async () => o.nets || ['SW', 'VIN', 'GND', 'SIG1', 'SIG2'] },
    pcb_MathPolygon: { createPolygon: (src) => ({ src }) },
    pcb_Drc: { getRuleConfiguration: async () => null },
    pcb_Document: {
      getRatlines: async () => ({ items: rats, hasMore: false }),
      beginCommandGroup: async () => ({ groupId: 'g1' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      save: async () => true,
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps,
      getAllPinsByPrimitiveId: async (cid) => (padsByComp[cid] || []).map((p) => ({
        getState_Net: () => p.net,
        getState_PadNumber: () => p.pad || '1',
        getState_X: () => p.x,
        getState_Y: () => p.y,
        getState_Layer: () => p.layer || 1,
        getState_Pad: () => ({ layerIds: p.layerIds || [1], width: p.w || 20, height: p.h || 20 }),
      })),
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines,
      create: async (net, layer, x1, y1, x2, y2, w) => {
        createdLines.push({ net, layer, x1, y1, x2, y2, w });
        return { getState_PrimitiveId: () => 'cl' + createdLines.length };
      },
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias,
      create: async (net, x, y, hole, dia, viaType) => {
        createdVias.push({ net, x, y, hole, dia, viaType });
        return { getState_PrimitiveId: () => 'cv' + createdVias.length };
      },
    },
    pcb_PrimitiveFill: {
      getAll: async () => [],
      create: async (layer, poly, net, fillMode, lineWidth, lock) => {
        createdFills.push({ layer, poly, net, fillMode, lineWidth, lock });
        return { getState_PrimitiveId: () => 'cf' + createdFills.length };
      },
    },
  };
}

async function run() {
  // 1) #7a: fills[] 实心铜皮异网拦截 + 合法矩形/多边形创建 + thermalVias 自动避障打孔
  {
    // 1a) 异网焊盘压入 SW 铜皮 → 必须拦截（fill-pad short）
    const edaBad = makeRouteEda({
      comps: [{ id: 'c1', designator: 'U1', x: 200, y: 200 }],
      padsByComp: { c1: [{ net: 'GND', pad: '1', x: 200, y: 200, w: 24, h: 24 }] },
    });
    const rBad = await pcbRoute(edaBad, {
      args: {
        dryRun: true,
        fills: [{ net: 'SW', layer: 1, rect: [100, 100, 300, 300] }],
      },
    });
    assert.strictEqual(rBad.ok, false);
    assert.strictEqual(rBad.code, 'CLEARANCE_VIOLATION');
    assert.ok(rBad.data.clearance.byType['short:fill-pad'] >= 1, '应检出 fill-pad 短路: ' + JSON.stringify(rBad.data.clearance.byType));

    // 1b) 合法铜皮 + thermalVias（中间偏右有 GND 焊盘时应跳过靠近它的孔，其余正常创建）
    const edaOk = makeRouteEda({
      comps: [{ id: 'c1', designator: 'U2', x: 250, y: 150 }],
      padsByComp: { c1: [{ net: 'GND', pad: '2', x: 250, y: 150, w: 20, h: 20, layerIds: [1] }] },
    });
    const rOk = await pcbRoute(edaOk, {
      args: {
        confirmed: true, confirmUnalignedDrc: true, // 8.5 UNALIGNED 显式确认
        minClearanceMil: 6,
        fills: [
          {
            net: 'SW',
            layer: 1,
            points: [[100, 100], [210, 100], [210, 220], [100, 220]],
            thermalVias: { spacingMil: 40, marginMil: 20, holeMil: 12, diameterMil: 20 },
          },
        ],
      },
    });
    assert.strictEqual(rOk.ok, true, '合法实心铜皮应通过: ' + JSON.stringify(rOk));
    assert.strictEqual(edaOk._createdFills.length, 1, '应创建 1 块实心铜皮');
    assert.strictEqual(edaOk._createdFills[0].net, 'SW');
    assert.strictEqual(edaOk._createdFills[0].fillMode, 0, '默认 fillMode 应为 SOLID(0)');
    assert.ok(edaOk._createdFills[0].poly.src.includes('L'), '多边形应使用 L 指令格式');
    assert.ok(edaOk._createdVias.length >= 2, '应在铜皮内自动生成散热/过流孔: got ' + edaOk._createdVias.length);
    assert.ok(rOk.data.autoThermalVias === edaOk._createdFills.length * edaOk._createdVias.length);
    console.log('ok - v5.5 #7a pcb_route fills[]: 异网铜皮拦截、实心多边形创建与 thermalVias 自动避障阵列通过');
  }

  // 2) #7b: pcb_route_solve autoNeckDown 粗线进细焊盘自动渐缩
  {
    const res = solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
        pads: [
          { net: 'SIG_W', designator: 'U1', padNumber: '1', x: 100, y: 200, width: 10, height: 24, layerIds: [1] },
          { net: 'SIG_W', designator: 'J1', padNumber: '1', x: 420, y: 200, width: 40, height: 40, layerIds: [1] },
        ],
      },
      nets: [{ net: 'SIG_W', widthMil: 24 }],
      options: { autoNeckDown: true, minNeckWidthMil: 6, neckDownMaxLenMil: 20 },
    });
    assert.strictEqual(res.ok, true);
    const necks = res.routes.filter((r) => r.neckDown);
    const mains = res.routes.filter((r) => !r.neckDown);
    assert.strictEqual(necks.length, 1, '仅窄焊盘(U1.1, 宽10mil)端应触发渐缩');
    assert.strictEqual(necks[0].widthMil, 10, '渐缩线宽应匹配窄焊盘宽度 10mil');
    assert.strictEqual(mains[0].widthMil, 24, '主干线宽应保持 24mil');
    assert.strictEqual(res.solved[0].neckDowns, 1);
    console.log('ok - v5.5 #7b pcb_route_solve autoNeckDown: 粗线进窄焊盘自动渐缩通过');
  }

  // 3) #8a: pcb_place zones 功能分区约束（把器件严格约束进指定矩形区）
  {
    const comps = [
      { id: 'c1', des: 'U1', x: 200, y: 200, w: 60, h: 60, pins: [{ net: 'S1', dx: 30, dy: 0 }] },
      { id: 'c2', des: 'R1', x: 900, y: 700, w: 40, h: 20, pins: [{ net: 'S1', dx: -20, dy: 0 }] },
      { id: 'c3', des: 'J1', x: 500, y: 500, w: 80, h: 40, pins: [{ net: 'S2', dx: 0, dy: -20 }] },
    ];
    const mockPlaceEda = {
      sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
      dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p1', friendlyName: 'ZoneTest' }) },
      dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb1' } }] },
      dmt_EditorControl: { getCurrentDocumentInfo: async () => ({ uuid: 'pcb1' }), openDocument: async () => 't1', activateDocument: async () => true },
      pcb_Layer: { getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }] },
      pcb_Primitive: {
        findPrimitives: async () => ({ items: [{ primitiveId: 'outline1' }] }),
        getPrimitivesBBox: async (ids) => {
          if (ids[0] === 'outline1') return { minX: 0, minY: 0, maxX: 1200, maxY: 900 };
          const c = comps.find((x) => x.id === ids[0]);
          return { minX: c.x - c.w / 2, maxX: c.x + c.w / 2, minY: c.y - c.h / 2, maxY: c.y + c.h / 2 };
        },
      },
      pcb_Document: {
        getRatlines: async () => ({ items: [], hasMore: false }),
        beginCommandGroup: async () => ({ groupId: 'g1' }),
        commitCommandGroup: async () => true,
        rollbackCommandGroup: async () => true,
        save: async () => true,
      },
      pcb_PrimitiveComponent: {
        getAll: async () => comps.map((c) => ({
          getState_PrimitiveId: () => c.id,
          getState_Designator: () => c.des,
          getState_Layer: () => 1,
          getState_X: () => c.x,
          getState_Y: () => c.y,
          getState_Rotation: () => 0,
          getState_PrimitiveLock: () => false,
          getState_OtherProperty: () => ({}),
        })),
        getAllPinsByPrimitiveId: async (cid) => {
          const c = comps.find((x) => x.id === cid);
          return c.pins.map((p, idx) => ({
            getState_Net: () => p.net,
            getState_PadNumber: () => String(idx + 1),
            getState_X: () => c.x + p.dx,
            getState_Y: () => c.y + p.dy,
            getState_Pad: () => ({ layerIds: [1], width: 16, height: 16 }),
          }));
        },
        modify: async () => true,
      },
      pcb_PrimitiveAttribute: { getAll: async () => [] },
    };
    const rPlace = await pcbPlace(mockPlaceEda, {
      args: {
        dryRun: true,
        zones: [
          { id: 'pwr', rect: [800, 500, 1150, 850], designators: ['R1'] },
          { id: 'io', rect: [50, 0, 1150, 200], designators: ['J1'], edge: 'bottom' },
        ],
      },
    });
    assert.strictEqual(rPlace.ok, true, JSON.stringify(rPlace));
    assert.strictEqual(rPlace.data.zones.configured, 2);
    assert.strictEqual(rPlace.data.zones.assigned, 2);
    const r1 = rPlace.data.components.find((c) => c.designator === 'R1');
    if (r1) {
      assert.ok(r1.to.x >= 800 && r1.to.x <= 1150 && r1.to.y >= 500 && r1.to.y <= 850, 'R1 应留在 pwr 分区内: ' + JSON.stringify(r1.to));
    }
    const j1 = rPlace.data.components.find((c) => c.designator === 'J1');
    assert.ok(j1 && j1.to.y <= 60, 'J1 应贴到底边: ' + JSON.stringify(j1));
    console.log('ok - v5.5 #8a pcb_place zones: 功能分区矩形与靠边约束通过');
  }

  // 4) #8b: pcb_route suggestedFix 违规修复偏移向量
  {
    const edaClr = makeRouteEda({
      lines: [{ net: 'SIG2', layer: 1, x1: 100, y1: 100, x2: 300, y2: 100, width: 6 }],
    });
    const rClr = await pcbRoute(edaClr, {
      args: {
        dryRun: true,
        minClearanceMil: 6,
        routes: [{ net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 109], [300, 109]] }], // 净距仅 3mil < 6mil
      },
    });
    assert.strictEqual(rClr.ok, false);
    assert.strictEqual(rClr.code, 'CLEARANCE_VIOLATION');
    const v0 = rClr.data.clearance.violations[0];
    assert.ok(v0.suggestedFix && typeof v0.suggestedFix.dy === 'number' && v0.suggestedFix.shiftMil >= 3.5, '应给出精确偏移向量 suggestedFix: ' + JSON.stringify(v0));
    assert.ok(v0.suggestedFix.dy > 0, 'SIG1 在 SIG2 上方时应建议向 +Y 偏移: ' + JSON.stringify(v0.suggestedFix));
    console.log('ok - v5.5 #8b pcb_route suggestedFix: 异网间距违规精确偏移向量建议通过');
  }

  // 5) #6a: pcb_route_solve autoBatch 自动空间聚类分批 + 走廊裁剪 + 骨架引导优先
  {
    const pads = [];
    const nets = [];
    for (let i = 0; i < 6; i++) {
      const y = 100 + i * 60;
      const n = 'LEFT_' + i;
      pads.push({ net: n, x: 100, y, width: 16, height: 16, layerIds: [1] });
      pads.push({ net: n, x: 350, y, width: 16, height: 16, layerIds: [1] });
      nets.push({ net: n, widthMil: 6 });
    }
    for (let i = 0; i < 6; i++) {
      const y = 100 + i * 60;
      const n = 'RIGHT_' + i;
      pads.push({ net: n, x: 1400, y, width: 16, height: 16, layerIds: [1] });
      pads.push({ net: n, x: 1650, y, width: 16, height: 16, layerIds: [1] });
      nets.push({ net: n, widthMil: 6 });
    }
    const rBatch = solve({
      routeContext: { boardBox: { minX: 0, minY: 0, maxX: 1800, maxY: 600 }, pads },
      nets,
      options: { autoBatch: true, batchSize: 6, cropMarginMil: 200 },
    });
    assert.strictEqual(rBatch.ok, true, 'autoBatch 应全部布通: ' + JSON.stringify(rBatch.failed));
    assert.strictEqual(rBatch.stats.autoBatch, true);
    assert.strictEqual(rBatch.stats.batches.length, 2);
    assert.ok(rBatch.stats.batches[0].croppedPads < rBatch.stats.batches[0].totalPads, '应自动裁剪无关焊盘: ' + JSON.stringify(rBatch.stats.batches));
    console.log('ok - v5.5 #6a pcb_route_solve autoBatch: 空间聚类分批与走廊障碍裁剪通过');
  }

  // 6) #6b: pcb_route onlyMissing 增量补线（跳过已清零飞线网络 + 跳过重复段）
  {
    const edaInc = makeRouteEda({
      rats: [{ net: 'SIG2', length: 100, start: { x: 100, y: 200 }, end: { x: 200, y: 200 } }],
      lines: [{ net: 'SIG2', layer: 1, x1: 100, y1: 200, x2: 150, y2: 200, width: 6 }],
    });
    const rInc = await pcbRoute(edaInc, {
      args: {
        confirmed: true, confirmUnalignedDrc: true, // 8.5 UNALIGNED 显式确认
        onlyMissing: true,
        routes: [
          { net: 'SIG1', layer: 1, widthMil: 6, points: [[100, 100], [200, 100]] }, // 已无飞线 → 整网跳过
          { net: 'SIG2', layer: 1, widthMil: 6, points: [[100, 200], [150, 200], [200, 200]] }, // 第一段重复跳过，第二段补画
        ],
      },
    });
    assert.strictEqual(rInc.ok, true, JSON.stringify(rInc));
    assert.strictEqual(rInc.data.skippedAlreadyRouted.routes, 1, '应跳过已清零飞线的 SIG1');
    assert.strictEqual(rInc.data.skippedAlreadyRouted.duplicateSegments, 1, '应跳过 SIG2 已有重复段');
    assert.strictEqual(edaInc._createdLines.length, 1, '应只补画缺失的第 2 段');
    assert.strictEqual(edaInc._createdLines[0].x1, 150);
    console.log('ok - v5.5 #6b pcb_route onlyMissing: 增量跳过已布网络与重复段通过');
  }

  console.log('ALL 6 V5.5 WAVE-2 TESTS PASSED');
}

run().catch((e) => { console.error(e); process.exit(1); });
