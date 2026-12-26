#!/usr/bin/env node
// lceda-pro skill / v592_river_live_fixes.mock.js
// v5.9.2 河道优先与实机零错闭环专项回归测试（全离线，零外部依赖，不启动 EDA、不调用官方自动布线）：
//   1) pcb_route：落盘后自动调用 pcb_PrimitiveVia.modify(id,{x,y}) 实时刷新过孔连通（消幽灵开路），并避让板级独立 M3 安装孔
//   2) pcb_stitch：落盘后在 rebuildAllCopperRegions 之前自动刷新过孔连通，且 grid/perimeter 严避板级独立 M3 焊盘与 NPTH 螺孔
//   3) pcb_pour：crystal/inductor 启用 innerBodyOnly+padGapMil=6 时只扣两焊盘间内本体、退让 6mil 且非焊盘两侧不外扩
//   4) pcb_route_solve：THT 多层焊盘 layerIds:[12] / layer:12 全铜层避障且绝不输出非法 layer:12 段
//   5) route_postprocess：多焊盘分数坐标 T 接切分后残留的盘内 2 点 <1mil 微短桩自动安全剔除且保连通
//   6) route_river_kit：参数化平行河道（3W、28mil 顶层铺铜隔离带、统一 45° 倒角、跨电源整排错位短跳线）、0.01mil 连续几何校验与孤立 SMD GND 搜孔
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const JS = path.join(ROOT, 'scripts/js');
const LIB = path.join(ROOT, 'scripts/lib');

const solver = require(path.join(JS, 'pcb_route_solve.js'));
const RP = require(path.join(LIB, 'route_postprocess.js'));
const kit = require(path.join(LIB, 'route_river_kit.js'));

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runTool(toolFile, eda, args) {
  const code = fs.readFileSync(path.join(JS, toolFile), 'utf8');
  return await new AsyncFunction('eda', '__CLI__', code)(eda, { args: args || {} });
}

function makeLiveMockEda(opts = {}) {
  const calls = { viaCreate: [], viaModify: [], lineCreate: [], regionCreate: [], rebuild: 0, save: 0, order: [] };
  const comps = opts.comps || [];
  const padsByComp = opts.padsByComp || {};
  const standalonePads = opts.standalonePads || [];
  const standaloneHoles = opts.standaloneHoles || [];
  const lines = opts.lines || [];
  const vias = opts.vias || [];
  const regions = opts.regions || [];
  const pours = opts.pours || [];
  const nets = opts.nets || ['GND', '3V3', 'SIG', 'CLK'];
  const boardBox = opts.boardBox || { minX: 0, minY: 0, maxX: 1000, maxY: 800 };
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
  });
  const wrapHole = (h) => ({
    getState_PrimitiveId: () => h.id,
    getState_X: () => h.x,
    getState_Y: () => h.y,
    getState_Diameter: () => h.diameter,
  });

  const allComponentPads = () => Object.values(padsByComp).flat();

  return {
    calls,
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p-592', friendlyName: 'V592Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 's1' }, pcb: { uuid: 'pcb1' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab1', activateDocument: async () => true },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }, { layerId: 2, kind: 'copper', thickness: 0.035 }] }),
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
      findPrimitives: async ({ layers }) => (layers && layers.includes(11) ? { items: [{ primitiveId: 'outline' }] } : { items: [] }),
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
    pcb_PrimitivePad: {
      getAll: async () => allComponentPads().concat(standalonePads).map(wrapPad),
    },
    pcb_PrimitiveHole: {
      getAll: async () => standaloneHoles.map(wrapHole),
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines.map(wrapLine),
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = { id: nextId('l'), net, layer, x1, y1, x2, y2, width };
        lines.push(l);
        calls.lineCreate.push(l);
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
        calls.viaCreate.push(v);
        calls.order.push('viaCreate:' + v.id);
        return wrapVia(v);
      },
      modify: async (id, patch) => {
        calls.viaModify.push({ id, patch });
        calls.order.push('viaModify:' + id);
        return true;
      },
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
      rebuildAllCopperRegions: async () => {
        calls.rebuild += 1;
        calls.order.push('rebuild');
        return pours;
      },
    },
    pcb_Document: {
      beginCommandGroup: async () => ({ groupId: 'g1' }),
      commitCommandGroup: async () => { calls.order.push('commit'); return true; },
      rollbackCommandGroup: async () => true,
      getRatlines: async () => ({ items: [], hasMore: false }),
      save: async () => { calls.save += 1; calls.order.push('save'); return true; },
      autoRouting: async () => { throw new Error('FORBIDDEN'); },
      startAutoRouting: async () => { throw new Error('FORBIDDEN'); },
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
  await test('T1 pcb_route: 落盘后自动 via.modify 实时刷新连通 + 拦截碰撞独立 M3 安装孔', async () => {
    const eda = makeLiveMockEda({
      standalonePads: [{ id: 'm3-pad', number: 'M3', net: 'GND', layer: 12, layerIds: [12], x: 200, y: 200, w: 160, h: 160, hole: 126 }],
    });
    // 1) 穿过独立 M3 孔的走线应被 dryRun 拦截
    const bad = await runTool('pcb_route.js', eda, {
      dryRun: true,
      routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[50, 200], [350, 200]] }],
      vias: [],
    });
    assert.strictEqual(bad.ok, false, '穿过独立 M3 孔应被拦截');
    assert.strictEqual(bad.code, 'CLEARANCE_VIOLATION');

    // 2) 安全落线含过孔，应自动执行 via.modify 刷新（且在 commit 之后、save 之前）
    const good = await runTool('pcb_route.js', eda, {
      dryRun: false,
      confirmed: true,
      confirmUnalignedDrc: true,
      routes: [
        { net: 'SIG', layer: 1, widthMil: 6, points: [[400, 400], [600, 400]] },
        { net: 'SIG', layer: 2, widthMil: 6, points: [[600, 400], [700, 400]] },
      ],
      vias: [{ net: 'SIG', x: 600, y: 400, holeMil: 12, diameterMil: 20 }],
    });
    assert.strictEqual(good.ok, true, good.message);
    assert.strictEqual(good.data.applied.viasRefreshed, 1, '应刷新 1 个新建过孔');
    assert.strictEqual(eda.calls.viaModify.length, 1);
    assert.deepStrictEqual(eda.calls.viaModify[0].patch, { x: 600, y: 400 });
    assert.ok(eda.calls.order.indexOf('commit') < eda.calls.order.indexOf('viaModify:' + eda.calls.viaCreate[0].id));
    assert.ok(eda.calls.order.indexOf('viaModify:' + eda.calls.viaCreate[0].id) < eda.calls.order.indexOf('save'));
  });

  await test('T2 pcb_stitch: 避让板级独立 M3 焊盘与 NPTH 螺孔，且在 rebuild 前自动刷新全板过孔', async () => {
    const eda = makeLiveMockEda({
      standalonePads: [{ id: 'm3-tl', number: 'M3', net: 'GND', layer: 12, layerIds: [12], x: 170, y: 170, w: 160, h: 160, hole: 126 }],
      standaloneHoles: [{ id: 'npth-tr', x: 830, y: 630, diameter: 126 }],
      vias: [{ id: 'sig-via-1', net: 'SIG', x: 500, y: 400, hole: 12, diameter: 20 }],
    });
    const res = await runTool('pcb_stitch.js', eda, { modes: ['grid'], gridSpacingMil: 130, maxVias: 40 });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.counts.standaloneHolesChecked, 2, '应识别 2 个独立大安装孔');
    assert.ok(res.data.counts.created > 0, '应在空旷区生成网格缝合孔');
    for (const v of eda.calls.viaCreate) {
      const dPad = Math.hypot(v.x - 170, v.y - 170) - 80 - 10;
      const dHole = Math.hypot(v.x - 830, v.y - 630) - 63 - 10;
      assert.ok(dPad >= 11.9, '缝合孔撞近独立 M3 焊盘: ' + dPad);
      assert.ok(dHole >= 11.9, '缝合孔撞近独立 NPTH 螺孔: ' + dHole);
    }
    // 校验 viaModify 覆盖新建孔 + 已有信号孔，且发生在 rebuild 之前
    assert.strictEqual(res.data.counts.viasRefreshed, res.data.counts.created + 1);
    assert.ok(eda.calls.viaModify.some((m) => m.id === 'sig-via-1'), '应同时刷新已有信号过孔');
    const lastModifyIdx = Math.max(...eda.calls.order.map((x, i) => (x.startsWith('viaModify:') ? i : -1)));
    const rebuildIdx = eda.calls.order.indexOf('rebuild');
    assert.ok(lastModifyIdx >= 0 && lastModifyIdx < rebuildIdx, 'viaModify 必须在 rebuildAllCopperRegions 之前执行');
  });

  await test('T3 pcb_pour: crystal/inductor innerBodyOnly+padGapMil=6 严格只扣两焊盘间内本体，不切自身焊盘出线', async () => {
    const eda = makeLiveMockEda({
      comps: [
        // 2 端电感 L1：焊盘中心 460 与 540（宽 24 -> 内缘 472..528），本体 448..552 × 380..420
        { id: 'l1', designator: 'L1', x: 500, y: 400, w: 104, h: 40, layer: 1 },
      ],
      padsByComp: {
        l1: [
          { id: 'l1p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 460, y: 400, w: 24, h: 40 },
          { id: 'l1p2', number: '2', net: 'SIG', layer: 1, layerIds: [1], x: 540, y: 400, w: 24, h: 40 },
        ],
      },
    });
    const profile = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules/design-profile.json'), 'utf8'));
    const res = await runTool('pcb_pour.js', eda, { action: 'keepout', profile, save: false });
    assert.strictEqual(res.ok, true, res.message);
    const l1Kos = eda.calls.regionCreate.filter((r) => r.name.startsWith('KEEPOUT_L1_'));
    assert.strictEqual(l1Kos.length, 2);
    const poly = l1Kos[0].poly; // ['R', left, top, w, h, 0, 0]
    assert.strictEqual(poly[0], 'R');
    // 左边缘应为 472 + 6 = 478，右边缘 528 - 6 = 522（宽 44），上下严格保持本体 380..420（高 40，不外扩 +15！）
    assert.ok(Math.abs(poly[1] - 478) < 0.01, 'padGapMil=6 后左边界应为 478，实际 ' + poly[1]);
    assert.ok(Math.abs(poly[3] - 44) < 0.01, '内本体宽应为 44，实际 ' + poly[3]);
    assert.ok(Math.abs(poly[2] - 420) < 0.01, 'innerBodyOnly 上边界不外扩应为 420，实际 ' + poly[2]);
    assert.ok(Math.abs(poly[4] - 40) < 0.01, 'innerBodyOnly 高不外扩应为 40，实际 ' + poly[4]);
  });

  await test('T4 pcb_route_solve: THT layerIds:[12] 规范化至合法铜层且全铜层避障', async () => {
    const res = solver.solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
        pads: [
          { designator: 'U1', padNumber: '1', net: 'SIG_A', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'J1', padNumber: '1', net: 'SIG_A', x: 450, y: 200, width: 60, height: 60, layer: 12, layerIds: [12] },
          // 中间放一个异网 THT 焊盘（仅标 layerIds:[12]），验证不会被滤成空数组漏掉避障！
          { designator: 'J2', padNumber: '1', net: 'OTHER', x: 275, y: 200, width: 60, height: 60, layer: 12, layerIds: [12] },
        ],
        lines: [], vias: [], keepouts: [], padExits: [],
      },
      nets: [{ net: 'SIG_A', widthMil: 6 }],
      options: { layers: [1, 2], gridMil: 5, clearanceMil: 6, viaClearanceStrict: true },
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.solved.length, 1);
    assert.ok(res.routes.every((r) => r.layer === 1 || r.layer === 2), '绝不能输出 layer:12 非法层');
    // 验证所有段都绕开了中间的异网 THT 焊盘 (275, 200)
    for (const r of res.routes) {
      for (let i = 1; i < r.points.length; i++) {
        const d = kit.segBoxDist(r.points[i - 1][0], r.points[i - 1][1], r.points[i][0], r.points[i][1], { minX: 245, maxX: 305, minY: 170, maxY: 230 }) - 3;
        assert.ok(d >= 5.5, '走线必须绕开 layerIds:[12] 的异网 THT 焊盘，实际间隙 ' + d);
      }
    }
  });

  await test('T5 route_postprocess: 自动剔除 T 接后两端同落焊盘内的 2 点 <1mil 微短桩且保连通', async () => {
    const netPads = [
      { net: 'KEY1', x: 100, y: 100, width: 30, height: 30, layerIds: [1] },
      { net: 'KEY1', x: 300, y: 100, width: 30, height: 30, layerIds: [1] },
    ];
    const rawRoutes = [
      { net: 'KEY1', layer: 1, widthMil: 6, points: [[100, 100], [300, 100]] },
      // 模拟 T 接切分残留的 0.4mil 盘内 2 点微短桩
      { net: 'KEY1', layer: 1, widthMil: 6, points: [[100, 100], [100, 100.4]] },
    ];
    const pp = RP.postprocessNet('KEY1', rawRoutes, [], netPads, { pads: netPads, lines: [], vias: [], keepouts: [] }, { layers: [1, 2], clearanceMil: 6 });
    assert.strictEqual(pp.ok, true, pp.reason);
    assert.strictEqual(pp.audit.microStubs.length, 0);
    assert.strictEqual(pp.connectivity.after.allPadsInOneComponent, true);
  });

  await test('T6 route_river_kit: 平行河道(3W/28mil铺铜带/统一倒角/错位跳线) + 0.01mil校验 + 孤立GND搜孔', async () => {
    // 6.1 构建含高速 JTAG + 普通信号 + 28mil 顶层铺铜隔离带 + 跨电源 80mil 错位底层短跳线的平行河道
    const river = kit.buildParallelRiver({
      orientation: 'vertical',
      laneStart: 400,
      laneStepDir: 1,
      pitchMil: 18.5,
      highSpeedPitchMil: 26,
      gndChannelMil: 28,
      chamferMil: 30,
      staggeredJump: { axisStart: 460, axisEnd: 540, staggerMil: 22, holeMil: 12, diameterMil: 22 },
      items: [
        // 严格单调无交叉拓扑：左侧自下而上（y=640..720）依次取自左向右河道（x=400..482），直入底部排针（x=250..550, y=100）
        { net: 'PB5', from: [200, 640], to: [250, 100], widthMil: 6, groupBreakAfter: true },
        { net: 'JTCK', from: [200, 668], to: [350, 100], widthMil: 8, highSpeed: true },
        { net: 'JTDI', from: [200, 694], to: [450, 100], widthMil: 8, highSpeed: true, groupBreakAfter: true },
        { net: 'PA8', from: [200, 722], to: [550, 100], widthMil: 6 },
      ],
    });
    assert.strictEqual(river.ok, true);
    assert.strictEqual(river.vias.length, 8, '4 条线 × 2 个跳线过孔 = 8 孔');
    // 校验 28mil 顶层铺铜隔离带与 26mil 高速 3W 间距
    const gap01 = river.lanes[1].laneCoord - river.lanes[0].laneCoord;
    const gap12 = river.lanes[2].laneCoord - river.lanes[1].laneCoord;
    const gap23 = river.lanes[3].laneCoord - river.lanes[2].laneCoord;
    assert.ok(gap01 >= 28, 'PB5 与 JTCK 间应留 >=28mil 铺铜带: ' + gap01);
    assert.ok(gap12 >= 26, '高速 JTCK/JTDI 间应满足 >=26mil (3W): ' + gap12);
    assert.ok(gap23 >= 28, 'JTDI 与 PA8 间应留 >=28mil 铺铜带: ' + gap23);

    // 校验 0.01mil 连续几何校验器通过（且跨过横穿 y=500 的 24mil 3V3 顶层电源条零冲突！）
    const board = {
      boardBox: { minX: 0, minY: 0, maxX: 900, maxY: 900 },
      pads: [],
      lines: [{ net: '3V3', layer: 1, width: 24, x1: 100, y1: 500, x2: 800, y2: 500 }],
      vias: [],
      keepouts: [],
    };
    const chk = kit.verifyBatchGeometry(board, river.routes, river.vias, { minGapMil: 6.0, holeToHoleMil: 12.0 });
    assert.strictEqual(chk.ok, true, '平行河道+错位跳线几何校验应 0 错误: ' + JSON.stringify(chk.errors.slice(0, 5)));
    assert.strictEqual(chk.warnings.length, 0, '底层跳线 <=124mil、每网 2 孔，不应超预算');

    // 6.2 孤立贴片 GND 焊盘搜索（上方和右侧被异网信号线封堵，应自动向左/下方空腔找出安全下地孔，且禁止盘中孔）
    const gndBoard = {
      boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 600 },
      pads: [
        { des: 'U2', pad: '18', net: 'GND', x: 300, y: 300, width: 12, height: 32, layerIds: [1] },
        { des: 'U2', pad: '17', net: 'SIG1', x: 280.3, y: 300, width: 12, height: 32, layerIds: [1] },
        { des: 'U2', pad: '19', net: '3V3', x: 319.7, y: 300, width: 12, height: 32, layerIds: [1] },
      ],
      lines: [
        { net: 'SIG2', layer: 1, width: 6, x1: 200, y1: 332, x2: 400, y2: 332 }, // 堵住上方
      ],
      vias: [],
      keepouts: [],
    };
    const gndRes = kit.solveIsolatedGndPads(gndBoard, [gndBoard.pads[0]], { stubWidthMil: 16, minStubWidthMil: 10 });
    assert.strictEqual(gndRes.ok, true, JSON.stringify(gndRes.failed));
    assert.strictEqual(gndRes.vias.length, 1);
    assert.ok(gndRes.vias[0].y < 290, '上方被堵应向下方空腔逃逸，实际 y=' + gndRes.vias[0].y);
    const gndChk = kit.verifyBatchGeometry(gndBoard, gndRes.routes, gndRes.vias, { minGapMil: 6.0, holeToHoleMil: 12.0 });
    assert.strictEqual(gndChk.ok, true, '搜出的孤立 GND 扇出应 0 几何错误: ' + JSON.stringify(gndChk.errors));
  });

  console.log('\nALL ' + passed + ' V5.9.2 TESTS PASSED');
})().catch((e) => {
  console.error('FAIL:', e && e.stack ? e.stack : e);
  process.exit(1);
});
