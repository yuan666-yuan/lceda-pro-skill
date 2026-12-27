#!/usr/bin/env node
// lceda-pro skill / v593_live_fixes.mock.js
// v5.9.3 实机精修与河道工具化专项回归测试（全离线，零外部依赖，不启动 EDA、不调用官方自动布线）：
//   1) pcb_pour：横放 2 脚电感 L1（含偏置丝印外框）与竖放 2 脚晶振 X1（窄焊盘宽壳体）均严格扣在内本体；
//      顶层排除焊盘，SMD 背面无本器件焊盘层覆盖对称器件本体正下方（绝不画出器件上下细长条/侧边条）
//   2) export_bom：首次返回 null 时自动激活目标文档重试；source:'pcb' 去掉 Convert to PCB 过滤并传完整分组列；
//      0 字节或仅有表头的 0 行 CSV BOM 明确失败（EMPTY_BOM / EXPORT_FAILED）
//   3) route_river_kit + pcb_route：同网平行四边形闭合环路（JTDO 复现）与共线重叠段被硬拦截（SAME_NET_LOOP_VIOLATION）；
//      GND 豁免、电源网默认仅警告；邻层同向长距离平行重叠（2 层 & 6 层内层）触发 cross-layer-parallel 告警
//   4) pcb_river_route：声明式焊盘引用（"U2.41" -> "J1.5"）自动解析真实坐标、校验网名错配、拦截断头端点（PB2 复现）、
//      生成可直接喂给 pcb_route 的 45° 零碰撞载荷
//   5) pcb_review：多段密脚短颈缩链（2 段 <=60mil）正确降级为 warning(neckDown) 而非 error；
//      innerBodyOnly 器件（L1/X1）按真实 KEEPOUT/对称内本体核对，器件外侧 12mil 合法走线零误报，穿过本体仍报 error；
//      邻层长距离平行重叠触发 routeNeatness(crossLayerParallel) 警告
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const JS = path.join(ROOT, 'scripts/js');
const LIB = path.join(ROOT, 'scripts/lib');

const kit = require(path.join(LIB, 'route_river_kit.js'));
const riverCli = require(path.join(JS, 'pcb_river_route.js'));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runTool(toolFile, eda, args) {
  const code = fs.readFileSync(path.join(JS, toolFile), 'utf8');
  return await new AsyncFunction('eda', '__CLI__', code)(eda, { args: args || {} });
}

function makeMockEda(opts = {}) {
  const calls = { regionCreate: [], bom: [], openDoc: [], activateDoc: [], saves: [] };
  const comps = opts.comps || [];
  const padsByComp = opts.padsByComp || {};
  const lines = opts.lines || [];
  const vias = opts.vias || [];
  const regions = opts.regions || [];
  const pours = opts.pours || [];
  const nets = opts.nets || ['GND', '3V3', 'VDDA', 'JTDO', 'OLED_CS', 'PC13', 'SIG_A', 'SIG_B'];
  const layers = opts.layers || [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }];
  const boardBox = opts.boardBox || { minX: 0, minY: 0, maxX: 4000, maxY: 2600 };
  let seq = 1;
  const nextId = (p) => p + (seq++);

  const wrapPad = (p) => ({
    getState_PrimitiveId: () => p.id,
    getState_PadNumber: () => String(p.number || '1'),
    getState_Net: () => p.net || '',
    getState_Layer: () => p.layer || 1,
    getState_X: () => p.x,
    getState_Y: () => p.y,
    getState_Hole: () => p.hole || 0,
    getState_Pad: () => ({
      width: p.w, height: p.h,
      layerIds: p.layerIds || [p.layer || 1],
      holeDiameter: p.hole || 0,
      bbox: { minX: p.x - p.w / 2, maxX: p.x + p.w / 2, minY: p.y - p.h / 2, maxY: p.y + p.h / 2 },
    }),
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
    getState_ComplexPolygon: () => (r.poly ? { getSource: () => r.poly } : null),
  });

  const savedPaths = new Set(['C:/work/mfg']);

  return {
    calls,
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
    sys_FileSystem: {
      existsPathInFileSystem: async (p) => savedPaths.has(p),
      createDirectoryInFileSystem: async (p) => { savedPaths.add(p); return true; },
      saveFileToFileSystem: async (p, f) => { calls.saves.push({ p, f }); savedPaths.add(p); return true; },
    },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p-593', friendlyName: 'V593Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 'sch-1' }, pcb: { uuid: 'pcb-1' } }] },
    dmt_EditorControl: {
      openDocument: async (uuid) => { calls.openDoc.push(uuid); return 'tab-' + uuid; },
      activateDocument: async (tab) => { calls.activateDoc.push(tab); return true; },
    },
    pcb_Layer: {
      getAllLayers: async () => layers,
      getTheNumberOfCopperLayers: async () => layers.length,
      getStackup: async () => ({ unit: 'mm', layers: layers.map((l) => ({ layerId: l.id, kind: 'copper', thickness: 0.035 })) }),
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
    },
    pcb_MathPolygon: { createPolygon: (src) => src },
    pcb_Primitive: {
      findPrimitives: async ({ layers: q }) => (q && q.includes(11) ? { items: [{ primitiveId: 'outline' }] } : { items: [] }),
      getPrimitivesBBox: async (ids) => {
        if (ids.includes('outline')) return boardBox;
        const c = comps.find((x) => ids.includes(x.id));
        if (c) return c.box || { minX: c.x - c.w / 2, maxX: c.x + c.w / 2, minY: c.y - c.h / 2, maxY: c.y + c.h / 2 };
        return null;
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps.map((c) => ({
        getState_PrimitiveId: () => c.id,
        getState_Designator: () => c.designator,
        getState_Layer: () => c.layer || 1,
        getState_X: () => c.x,
        getState_Y: () => c.y,
      })),
      getAllPinsByPrimitiveId: async (cid) => (padsByComp[cid] || []).map(wrapPad),
    },
    pcb_PrimitivePad: { getAll: async () => Object.values(padsByComp).flat().map(wrapPad) },
    pcb_PrimitiveLine: {
      getAll: async () => lines.map(wrapLine),
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = { id: nextId('l'), net, layer, x1, y1, x2, y2, width };
        lines.push(l);
        return wrapLine(l);
      },
    },
    pcb_PrimitivePolyline: {
      getAll: async () => [{ getState_PrimitiveId: () => 'outline', getState_Layer: () => 11, getState_Polygon: () => ['R', boardBox.minX, boardBox.maxY, boardBox.maxX - boardBox.minX, boardBox.maxY - boardBox.minY, 0, 0] }],
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias.map(wrapVia),
      create: async (net, x, y, hole, diameter, viaType) => {
        const v = { id: nextId('v'), net, x, y, hole, diameter, viaType };
        vias.push(v);
        return wrapVia(v);
      },
      modify: async () => true,
    },
    pcb_PrimitiveRegion: {
      getAll: async () => regions.map(wrapRegion),
      create: async (layer, poly, ruleType, name) => {
        const r = { id: nextId('r'), layer, poly, ruleType, name };
        regions.push(r);
        calls.regionCreate.push(r);
        return wrapRegion(r);
      },
      delete: async () => true,
    },
    pcb_PrimitivePour: {
      getAll: async () => pours,
      rebuildAllCopperRegions: async () => pours,
    },
    pcb_Document: {
      beginCommandGroup: async () => ({ groupId: 'g1' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      getRatlines: async () => ({ items: [], hasMore: false }),
      save: async () => true,
      autoRouting: async () => { throw new Error('FORBIDDEN'); },
      startAutoRouting: async () => { throw new Error('FORBIDDEN'); },
    },
    sch_PrimitiveComponent: { getAll: async () => [] },
    sch_ManufactureData: {
      getBomFile: opts.schGetBomFile || (async (...a) => { calls.bom.push({ source: 'schematic', args: a }); return { name: 'BOM.xlsx', size: 1024 }; }),
    },
    pcb_ManufactureData: {
      getBomFile: opts.pcbGetBomFile || (async (...a) => { calls.bom.push({ source: 'pcb', args: a }); return { name: 'BOM.xlsx', size: 2048 }; }),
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
  const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules/design-profile.json'), 'utf8'));

  await test('T1 pcb_pour: 横放 L1（含偏置丝印）与竖放 X1（宽壳体）严格生成真内本体禁布，背面覆盖本体正下方', async () => {
    const eda = makeMockEda({
      comps: [
        // 复现 STM32CoreBoard 实机 L1：两焊盘横向，但 getPrimitivesBBox 因丝印/外框导致上下边比左右边更近！
        { id: 'l1', designator: 'L1', x: 1320, y: 1815, layer: 1, box: { minX: 1260, maxX: 1380, minY: 1790, maxY: 1885 } },
        // 复现 STM32CoreBoard 实机 X1：两通孔焊盘纵向，宽金属壳体 [2575.5..2774.5, 621.5..1188.5]
        { id: 'x1', designator: 'X1', x: 2675, y: 905, layer: 1, box: { minX: 2575.5, maxX: 2774.5, minY: 621.5, maxY: 1188.5 } },
      ],
      padsByComp: {
        l1: [
          { id: 'l1p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 1292.4, y: 1815, w: 31.5, h: 50 },
          { id: 'l1p2', number: '2', net: 'VDDA', layer: 1, layerIds: [1], x: 1347.6, y: 1815, w: 31.5, h: 50 },
        ],
        x1: [
          { id: 'x1p1', number: '1', net: 'OSC_IN', layer: 12, layerIds: [12], x: 2675, y: 800, w: 76.2, h: 76.2, hole: 35 },
          { id: 'x1p2', number: '2', net: 'OSC_OUT', layer: 12, layerIds: [12], x: 2675, y: 1010, w: 76.2, h: 76.2, hole: 35 },
        ],
      },
    });
    const res = await runTool('pcb_pour.js', eda, { action: 'keepout', profile, save: false });
    assert.strictEqual(res.ok, true, res.message);

    // L1 顶层：严格夹在两焊盘内缘 [1308.15+6, 1331.85-6] = [1314.15, 1325.85]，Y 自动剥离上方丝印保持 [1790, 1840]
    const l1Top = eda.calls.regionCreate.find((r) => r.name === 'KEEPOUT_L1_top');
    assert.ok(l1Top, '应创建 KEEPOUT_L1_top');
    assert.ok(Math.abs(l1Top.poly[1] - 1314.15) < 0.05, 'L1 top left 应为 1314.15，实际 ' + l1Top.poly[1]);
    assert.ok(Math.abs(l1Top.poly[3] - 11.7) < 0.05, 'L1 top width 应为 11.7，实际 ' + l1Top.poly[3]);
    assert.ok(Math.abs(l1Top.poly[2] - 1840) < 0.05, 'L1 top maxY 应自动剥离丝印为 1840，实际 ' + l1Top.poly[2]);
    assert.ok(Math.abs(l1Top.poly[4] - 50) < 0.05, 'L1 top height 应为 50，实际 ' + l1Top.poly[4]);

    // L1 底层：无 L1 贴片焊盘，覆盖整个电感对称本体正下方（宽 >= 86.7mil，高 = 50mil，绝不是上下细条！）
    const l1Bot = eda.calls.regionCreate.find((r) => r.name === 'KEEPOUT_L1_bottom');
    assert.ok(l1Bot, '应创建 KEEPOUT_L1_bottom');
    assert.ok(l1Bot.poly[3] >= 86 && l1Bot.poly[3] <= 121, 'L1 bottom 应覆盖整个本体宽度，实际 ' + l1Bot.poly[3]);
    assert.ok(Math.abs(l1Bot.poly[4] - 50) < 0.05, 'L1 bottom 高度应严格贴合本体 50mil，实际 ' + l1Bot.poly[4]);

    // X1 顶底两层：严格夹在两通孔焊盘之间 Y=[838.1+6 .. 971.9-6] = [844.1 .. 965.9]，宽为金属壳体 199mil，绝非侧边细条！
    const x1Top = eda.calls.regionCreate.find((r) => r.name === 'KEEPOUT_X1_top');
    const x1Bot = eda.calls.regionCreate.find((r) => r.name === 'KEEPOUT_X1_bottom');
    assert.ok(x1Top && x1Bot, '应创建 X1 顶底禁布区');
    assert.ok(Math.abs(x1Top.poly[1] - 2575.5) < 0.1, 'X1 left 应为 2575.5，实际 ' + x1Top.poly[1]);
    assert.ok(Math.abs(x1Top.poly[3] - 199) < 0.1, 'X1 宽度应为 199，实际 ' + x1Top.poly[3]);
    assert.ok(Math.abs(x1Top.poly[2] - 965.9) < 0.1, 'X1 maxY 应为 965.9，实际 ' + x1Top.poly[2]);
    assert.ok(Math.abs(x1Top.poly[4] - 121.8) < 0.1, 'X1 内本体高度应为 121.8，实际 ' + x1Top.poly[4]);
    assert.deepStrictEqual(x1Top.poly, x1Bot.poly, '通孔晶振顶底两层禁布应一致避开通孔焊盘');
  });

  await test('T2 export_bom: null 返回自动激活重试 + PCB 源去 Convert to PCB 传分组列 + 空 CSV 拦截', async () => {
    // 2a) schematic 首次返回 null（模拟焦点在 PCB 页）-> 应自动 openDocument + activateDocument 重试成功
    let schAttempts = 0;
    const eda1 = makeMockEda({
      schGetBomFile: async (...a) => {
        schAttempts += 1;
        eda1.calls.bom.push({ source: 'schematic', args: a });
        return schAttempts === 1 ? null : { name: 'BOM.xlsx', size: 4096 };
      },
    });
    const r1 = await runTool('export_bom.js', eda1, { outputDir: 'C:/work/mfg', source: 'schematic' });
    assert.strictEqual(r1.ok, true, r1.message);
    assert.strictEqual(schAttempts, 2, '返回 null 必须触发激活文档重试');
    assert.strictEqual(r1.data.retriedAfterActivate, true);
    assert.deepStrictEqual(eda1.calls.openDoc, ['sch-1']);

    // 2b) source:'pcb' 默认不传 Convert to PCB 过滤，且传入 11 列分组定义
    const eda2 = makeMockEda();
    const r2 = await runTool('export_bom.js', eda2, { outputDir: 'C:/work/mfg', source: 'pcb', fileName: 'BOM_PCB' });
    assert.strictEqual(r2.ok, true, r2.message);
    assert.strictEqual(eda2.calls.bom.length, 1);
    assert.strictEqual(eda2.calls.bom[0].args[3], undefined, 'PCB 源默认不传 schematic 专有 filterOptions');
    assert.ok(Array.isArray(eda2.calls.bom[0].args[6]) && eda2.calls.bom[0].args[6].length >= 10, 'PCB 源应默认传入完整分组 columns');

    // 2c) CSV 仅有表头、0 行器件数据（而板上存在器件）-> 必须报 EMPTY_BOM 拒绝假成功
    const headerOnlyUtf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('No.\tQuantity\tDesignator\n', 'utf16le')]);
    const eda3 = makeMockEda({
      comps: [{ id: 'c1', designator: 'R1', x: 100, y: 100, w: 40, h: 20 }],
      pcbGetBomFile: async () => ({
        name: 'Empty.csv',
        size: headerOnlyUtf16.length,
        arrayBuffer: async () => headerOnlyUtf16.buffer.slice(headerOnlyUtf16.byteOffset, headerOnlyUtf16.byteOffset + headerOnlyUtf16.byteLength),
      }),
    });
    const r3 = await runTool('export_bom.js', eda3, { outputDir: 'C:/work/mfg', source: 'pcb', fileType: 'csv' });
    assert.strictEqual(r3.ok, false, '0 行数据 CSV BOM 必须判失败');
    assert.strictEqual(r3.code, 'EMPTY_BOM');
  });

  await test('T3 同网平行四边形环路硬拦截（JTDO 复现）+ 跨层正交告警（2 层与 6 层）', async () => {
    // 复现用户截图抓出的 JTDO L1 平行四边形双路径
    const jtdoRoutes = [
      { net: 'JTDO', layer: 1, widthMil: 6, points: [[2280, 1000], [2340, 1000], [2410, 1070], [2500, 1070]] },
      { net: 'JTDO', layer: 1, widthMil: 6, points: [[2280, 1000], [2390, 1000], [2460, 1070], [2500, 1070]] },
    ];
    const loopCheck = kit.detectSameNetLoops(jtdoRoutes, []);
    assert.strictEqual(loopCheck.ok, false, 'JTDO 平行四边形应被 detectSameNetLoops 拦截');
    assert.ok(loopCheck.errors.some((e) => e.type === 'same-net-redundant-loop' && e.net === 'JTDO'));

    // pcb_route dryRun 也必须拦截该同网环路（SAME_NET_LOOP_VIOLATION）
    const eda = makeMockEda();
    const dryBad = await runTool('pcb_route.js', eda, { dryRun: true, routes: jtdoRoutes, vias: [] });
    assert.strictEqual(dryBad.ok, false, 'pcb_route dryRun 必须拒绝同网闭合环路');
    assert.strictEqual(dryBad.code, 'SAME_NET_LOOP_VIOLATION');

    // GND 闭合环路豁免，不被拦截
    const gndLoop = [
      { net: 'GND', layer: 1, widthMil: 16, points: [[100, 100], [300, 100], [300, 300], [100, 300], [100, 100]] },
    ];
    assert.strictEqual(kit.detectSameNetLoops(gndLoop, []).ok, true, 'GND 环路应豁免');

    // 6 层板邻近内层（如 Layer 15 与 Layer 16）同向平行重叠 200mil -> cross-layer-parallel 告警；正交则 0 告警
    const par6 = kit.checkCrossLayerOrthogonality([
      { net: 'SIG_A', layer: 15, widthMil: 6, points: [[100, 200], [400, 200]] },
      { net: 'SIG_B', layer: 16, widthMil: 6, points: [[120, 204], [420, 204]] },
    ], [], { signalLayers: [1, 15, 16, 2] });
    assert.strictEqual(par6.length, 1, '邻近内层同向平行重叠应触发 cross-layer-parallel 警告');
    assert.strictEqual(par6[0].type, 'cross-layer-parallel');

    const ortho6 = kit.checkCrossLayerOrthogonality([
      { net: 'SIG_A', layer: 15, widthMil: 6, points: [[100, 200], [400, 200]] },
      { net: 'SIG_B', layer: 16, widthMil: 6, points: [[250, 50], [250, 350]] },
    ], [], { signalLayers: [1, 15, 16, 2] });
    assert.strictEqual(ortho6.length, 0, '邻层正交走线应零告警');
  });

  await test('T4 pcb_river_route: 声明式焊盘引用自动解析 + 网名校验 + 断头端点拦截（PB2 复现）', async () => {
    const mockInspect = {
      data: {
        board: { boardBox: { minX: 0, minY: 0, maxX: 1200, maxY: 900 } },
        routeContext: {
          pads: [
            { comp: 'U2', pad: '1', net: 'PA0', layer: 1, x: 400, y: 500, width: 14, height: 35 },
            { comp: 'U2', pad: '2', net: 'PA1', layer: 1, x: 420, y: 500, width: 14, height: 35 },
            { comp: 'J1', pad: '1', net: 'PA0', layer: 12, layerIds: [12], x: 350, y: 150, width: 60, height: 60, hole: 35 },
            { comp: 'J1', pad: '2', net: 'PA1', layer: 12, layerIds: [12], x: 450, y: 150, width: 60, height: 60, hole: 35 },
          ],
          lines: [], vias: [], keepouts: [],
        },
      },
    };
    const good = riverCli.generate({
      rivers: [{
        name: 'bottom_bus',
        orientation: 'vertical',
        layer: 1,
        laneStart: 390,
        pitchMil: 22,
        items: [
          { net: 'PA0', from: 'U2.1', to: 'J1.1' },
          { net: 'PA1', from: 'U2.2', to: 'J1.2' },
        ],
      }],
    }, mockInspect);
    assert.strictEqual(good.ok, true, JSON.stringify(good.verification));
    assert.strictEqual(good.pcbRoutePayload.routes.length, 2);
    assert.strictEqual(good.pcbRoutePayload.vias.length, 0);

    // 端点手敲偏 20mil（PB2 复现）-> detached-endpoint 拦截！
    const badDetached = riverCli.generate({
      manualRoutes: [
        { net: 'PA0', layer: 1, widthMil: 6, points: [[380, 500], [380, 150]] }, // 偏离 U2.1(400,500) 20mil
      ],
    }, mockInspect);
    assert.strictEqual(badDetached.ok, false, '悬空断头路径应被 detached-endpoint 拦截');
    assert.ok(badDetached.verification.errors.some((e) => e.type === 'detached-endpoint'));

    // 焊盘引用与网名不匹配 -> pad-net-mismatch 立即报错
    const badNet = riverCli.generate({
      rivers: [{
        orientation: 'vertical', laneStart: 390,
        items: [{ net: 'PA1', from: 'U2.1', to: 'J1.2' }], // U2.1 实际是 PA0
      }],
    }, mockInspect);
    assert.strictEqual(badNet.ok, false);
    assert.strictEqual(badNet.code, 'ENDPOINT_RESOLUTION_ERROR');
    assert.ok(badNet.verification.errors.some((e) => e.type === 'pad-net-mismatch'));
  });

  await test('T5 pcb_review: 多段密脚颈缩降 warning + innerBodyOnly 精准禁布无误报 + 跨层平行告警', async () => {
    const eda = makeMockEda({
      comps: [
        { id: 'u2', designator: 'U2', x: 500, y: 500, w: 200, h: 200, layer: 1 },
        { id: 'l1', designator: 'L1', x: 1320, y: 1815, layer: 1, box: { minX: 1276, maxX: 1364, minY: 1790, maxY: 1840 } },
      ],
      padsByComp: {
        u2: [
          { id: 'u2p13', number: '13', net: 'VDDA', layer: 1, layerIds: [1], x: 400, y: 500, w: 12, h: 40 },
          { id: 'u2p14', number: '14', net: 'SIG_A', layer: 1, layerIds: [1], x: 400, y: 520, w: 12, h: 40 },
        ],
        l1: [
          { id: 'l1p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 1292, y: 1815, w: 32, h: 50 },
          { id: 'l1p2', number: '2', net: 'VDDA', layer: 1, layerIds: [1], x: 1348, y: 1815, w: 32, h: 50 },
        ],
      },
      regions: [
        { id: 'ko1', name: 'KEEPOUT_L1_bottom', layer: 2, poly: ['R', 1278, 1838, 84, 46, 0, 0] },
      ],
      lines: [
        // 2 段连通密脚短颈缩（20 + 20 = 40mil <= 60mil）接粗主干 16mil -> 应降级为 warning(neckDown) 而非 error！
        { id: 'n1', net: 'VDDA', layer: 1, x1: 400, y1: 500, x2: 380, y2: 500, width: 10 },
        { id: 'n2', net: 'VDDA', layer: 1, x1: 380, y1: 500, x2: 360, y2: 480, width: 10 },
        { id: 'n3', net: 'VDDA', layer: 1, x1: 360, y1: 480, x2: 200, y2: 480, width: 16 },
        // OLED_CS 在 L1 外部 11mil 经过（x=1375），未侵入 KEEPOUT_L1_bottom [1278..1362] -> 应 0 keepout 误报！
        { id: 'o1', net: 'OLED_CS', layer: 2, x1: 1375, y1: 1600, x2: 1375, y2: 2000, width: 6 },
        // SIG_A(L1) 与 SIG_B(L2) 同向平行重叠 200mil -> routeNeatness crossLayerParallel warning
        { id: 'p1', net: 'SIG_A', layer: 1, x1: 800, y1: 1000, x2: 1100, y2: 1000, width: 6 },
        { id: 'p2', net: 'SIG_B', layer: 2, x1: 820, y1: 1004, x2: 1120, y2: 1004, width: 6 },
      ],
    });
    const res = await runTool('pcb_review.js', eda, { checks: ['traceWidth', 'keepout', 'routeNeatness'], profile });
    assert.strictEqual(res.ok, true, res.message);
    const tw = res.data.findings.filter((f) => f.category === 'traceWidth');
    assert.strictEqual(tw.length, 1);
    assert.strictEqual(tw[0].severity, 'warning', '2 段密脚短颈缩应降级为 warning');
    assert.strictEqual(tw[0].subType, 'neckDown');
    const ko = res.data.findings.filter((f) => f.category === 'keepout');
    assert.strictEqual(ko.length, 0, 'L1 外侧 11mil 合法走线不应误报 keepout，实际: ' + JSON.stringify(ko));
    const clp = res.data.findings.filter((f) => f.category === 'routeNeatness' && f.subType === 'crossLayerParallel');
    assert.strictEqual(clp.length, 1, '顶底层同向平行重叠 200mil 应报 crossLayerParallel warning');
  });

  console.log('ALL ' + passed + ' V5.9.3 LIVE-FIX TESTS PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
