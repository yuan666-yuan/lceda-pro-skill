#!/usr/bin/env node
// lceda-pro skill / v51_fixes.mock.js
// v5.1 实机修复专项回归测试（全离线，无需画布）：
//   1) pcb_stitch：默认 viaType=0、跳过 THT 多层地焊盘、矩形焊盘 bbox & hole-to-hole 避障、显式 viaType=2
//   2) pcb_pour：排除多脚排针 H1 误判安装孔、本体塌陷不盲目覆盖焊盘
//   3) pcb_route：clearExisting=true 真正删旧线旧孔并排除自碰撞、dryRun 预览 wouldDelete、显式 viaType
//   4) pcb_review：密脚短颈缩 warning、焊盘内分支免 acuteAngle 误报、晶振/电感自身焊盘 1 跳引线免 keepout 误报
//   5) inspect_to_inventory：pcb_route_plan / pcb_inspect → snapshot / place / inventory 转换
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const JS = path.join(ROOT, 'scripts/js');
const { convert } = require(path.join(JS, 'inspect_to_inventory.js'));

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runTool(toolFile, eda, args) {
  const code = fs.readFileSync(path.join(JS, toolFile), 'utf8');
  const fn = new AsyncFunction('eda', '__CLI__', code);
  return await fn(eda, { args: args || {} });
}

function makeMockEda(opts = {}) {
  const calls = { viaCreate: [], viaDelete: [], lineCreate: [], lineDelete: [], regionCreate: [], regionDelete: [], save: 0, rebuild: 0 };
  const comps = opts.comps || [];
  const padsByComp = opts.padsByComp || {};
  const lines = opts.lines || [];
  const vias = opts.vias || [];
  const regions = opts.regions || [];
  const pours = opts.pours || [];
  const nets = opts.nets || ['GND', '3V3', 'SIG', 'CLK', 'OSC_IN', 'OSC_OUT'];
  const boardBox = opts.boardBox || { minX: 0, minY: 0, maxX: 1000, maxY: 800 };
  const hole2HoleMm = opts.hole2HoleMm || 0.3; // ~11.811 mil
  const idSeq = { n: 1 };
  const nextId = (p) => p + (idSeq.n++);

  const wrapComp = (c) => ({
    getState_PrimitiveId: () => c.id,
    getState_Designator: () => c.designator,
    getState_Layer: () => c.layer || 1,
    getState_X: () => c.x,
    getState_Y: () => c.y,
    getState_Rotation: () => c.rotation || 0,
    getState_Value: () => c.value || '',
    getState_PrimitiveLock: () => false,
    getAllPins: async () => (padsByComp[c.id] || []).map(wrapPad),
  });
  const wrapPad = (p) => ({
    getState_PrimitiveId: () => p.id,
    getState_PadNumber: () => String(p.number),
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
  const wrapPour = (p) => ({
    getState_PrimitiveId: () => p.id,
    getState_Net: () => p.net || 'GND',
    getState_Layer: () => p.layer || 1,
    getState_PourName: () => p.name || '',
    getState_PourPriority: () => 0,
    getState_PourFillMethod: () => 'solid',
    getState_PreserveSilos: () => false,
  });

  const eda = {
    calls,
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => { setTimeout(cb, 0); } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'proj-1', friendlyName: 'V51Mock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 'sch-1' }, pcb: { uuid: 'pcb-1' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab-1', activateDocument: async () => true },
    pcb_Layer: {
      getAllLayers: async () => [{ id: 1, type: 'SIGNAL', layerStatus: 1 }, { id: 2, type: 'SIGNAL', layerStatus: 1 }],
      getTheNumberOfCopperLayers: async () => 2,
      getStackup: async () => ({ unit: 'mm', layers: [{ layerId: 1, kind: 'copper', thickness: 0.035 }, { layerId: 2, kind: 'copper', thickness: 0.035 }] }),
    },
    pcb_Net: { getAllNetsName: async () => nets },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => ({
        config: {
          Spacing: { 'Other Spacing': { otherClearance: { unit: 'mm', form: { hole2Hole: hole2HoleMm } } } },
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
        if (r) return r.box;
        return null;
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps.map(wrapComp),
      getAllPinsByPrimitiveId: async (cid) => (padsByComp[cid] || []).map(wrapPad),
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines.map(wrapLine),
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = { id: nextId('l'), net, layer, x1, y1, x2, y2, width };
        lines.push(l);
        calls.lineCreate.push(l);
        return wrapLine(l);
      },
      delete: async (ids) => {
        calls.lineDelete.push(...ids);
        for (const id of ids) {
          const i = lines.findIndex((x) => x.id === id);
          if (i >= 0) lines.splice(i, 1);
        }
        return true;
      },
    },
    pcb_PrimitivePolyline: {
      getAll: async () => [{ getState_PrimitiveId: () => 'outline-1', getState_Layer: () => 11, getState_Polygon: () => ['R', boardBox.minX, boardBox.maxY, boardBox.maxX - boardBox.minX, boardBox.maxY - boardBox.minY, 0, 0] }],
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias.map(wrapVia),
      create: async (net, x, y, hole, diameter, viaType) => {
        const v = { id: nextId('v'), net, x, y, hole, diameter, viaType };
        vias.push(v);
        calls.viaCreate.push(v);
        return wrapVia(v);
      },
      delete: async (ids) => {
        calls.viaDelete.push(...ids);
        for (const id of ids) {
          const i = vias.findIndex((x) => x.id === id);
          if (i >= 0) vias.splice(i, 1);
        }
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
    pcb_Document: {
      beginCommandGroup: async () => ({ groupId: 'grp-1' }),
      commitCommandGroup: async () => true,
      rollbackCommandGroup: async () => true,
      getRatlines: async () => ({ items: [], hasMore: false }),
      save: async () => { calls.save += 1; return true; },
    },
    pcb_PrimitiveText: { getAll: async () => [] },
    pcb_PrimitiveArc: { getAll: async () => [] },
  };
  return eda;
}

async function testStitchV51() {
  const eda = makeMockEda({
    comps: [
      // THT 排针 GND 焊盘（必须跳过 gndPadVia，且缝合孔要遵守 hole-to-hole 间距 + 矩形焊盘 bbox）
      { id: 'j1', designator: 'J1', x: 500, y: 400, w: 72, h: 72, layer: 12 },
      // 大矩形 SMD 异网焊盘（验证矩形 bbox 避障而不是 r=16 圆形）
      { id: 'u1', designator: 'U1', x: 200, y: 200, w: 92, h: 142, layer: 1 },
      // 普通 SMD GND 焊盘（应当生成 gndPadVia + stub）
      { id: 'c1', designator: 'C1', x: 750, y: 400, w: 60, h: 30, layer: 1 },
    ],
    padsByComp: {
      j1: [{ id: 'j1p1', number: '1', net: 'GND', layer: 12, layerIds: [12], x: 500, y: 400, w: 71, h: 71, hole: 39 }],
      u1: [{ id: 'u1p4', number: '4', net: 'SIG', layer: 1, layerIds: [1], x: 200, y: 200, w: 92, h: 142, hole: 0 }],
      c1: [
        { id: 'c1p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 725, y: 400, w: 28, h: 28, hole: 0 },
        { id: 'c1p2', number: '2', net: 'GND', layer: 1, layerIds: [1], x: 775, y: 400, w: 28, h: 28, hole: 0 },
      ],
    },
  });
  const res = await runTool('pcb_stitch.js', eda, { modes: ['gndPadVia', 'grid'], maxVias: 40, save: false });
  assert.strictEqual(res.ok, true, res.message);
  assert.strictEqual(res.data.via.viaType, 0, 'v5.1 默认 viaType 应为 0 (THROUGH)');
  assert.strictEqual(res.data.counts.thtGndPadsSkipped, 1, '应跳过 J1.1 THT 插件 GND 焊盘');
  assert.strictEqual(res.data.counts.byMode.gndPadVia, 1, '应仅为 C1.2 SMD GND 焊盘生成 1 个下地孔');
  assert.ok(eda.calls.viaCreate.every((v) => v.viaType === 0), '新建缝合孔应均为 viaType=0');
  // 验证全部缝合孔与 J1.1 孔到孔距离 >= 11.811mil，且不撞入 U1.4 矩形焊盘 bbox
  for (const v of eda.calls.viaCreate) {
    const h2h = Math.hypot(v.x - 500, v.y - 400) - 39 / 2 - 12 / 2;
    assert.ok(h2h >= 11.8, '孔到孔间距违规: ' + h2h);
    const dx = Math.max(200 - 46 - v.x, 0, v.x - (200 + 46));
    const dy = Math.max(200 - 71 - v.y, 0, v.y - (200 + 71));
    assert.ok(Math.hypot(dx, dy) >= 20 / 2 + 10, '撞近 U1.4 大矩形焊盘: ' + Math.hypot(dx, dy));
  }
  // 显式传 viaType: 2 仍可创建 SUTURE 孔
  const eda2 = makeMockEda({ comps: [], padsByComp: {} });
  const r2 = await runTool('pcb_stitch.js', eda2, { modes: ['perimeter'], viaType: 2, maxVias: 5, save: false });
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.data.via.viaType, 2);
  assert.ok(eda2.calls.viaCreate.every((v) => v.viaType === 2));
  console.log('ok - v5.1 pcb_stitch: viaType=0 default, THT skipped, rect pad & hole2hole safe');
}

async function testPourV51() {
  const eda = makeMockEda({
    comps: [
      // H1 是 7 脚排针，绝不能当成安装孔加禁布区！
      { id: 'h1', designator: 'H1', x: 300, y: 200, w: 680, h: 80, layer: 12 },
      // MH1 是真安装孔（0/1 脚），必须正常生成禁布区
      { id: 'mh1', designator: 'MH1', x: 100, y: 100, w: 120, h: 120, layer: 12 },
      // L_TINY 是焊盘紧贴导致本体塌陷的电感：应 skip 而不是盲目 excludePads:false 盖住焊盘！
      { id: 'l1', designator: 'L1', x: 600, y: 500, w: 80, h: 36, layer: 1 },
    ],
    padsByComp: {
      h1: Array.from({ length: 7 }, (_, i) => ({ id: 'h1p' + i, number: String(i + 1), net: 'SIG', layer: 12, layerIds: [12], x: i * 100, y: 200, w: 60, h: 60, hole: 38 })),
      mh1: [{ id: 'mh1p1', number: '1', net: 'GND', layer: 12, layerIds: [12], x: 100, y: 100, w: 20, h: 20, hole: 12 }],
      l1: [
        { id: 'l1p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 580, y: 500, w: 40, h: 36 },
        { id: 'l1p2', number: '2', net: 'SIG', layer: 1, layerIds: [1], x: 620, y: 500, w: 40, h: 36 },
      ],
    },
  });
  const res = await runTool('pcb_pour.js', eda, {
    action: 'keepout',
    profile: {
      pour: {
        keepout: {
          categories: {
            inductor: { patterns: ['^L\\d'], layers: ['top', 'bottom'], marginMil: 15, excludePads: true },
            mountingHole: { patterns: ['^MH\\d', '^H\\d'], layers: ['top', 'bottom'], marginMil: 20, excludePads: true },
          },
        },
      },
    },
    save: false,
  });
  assert.strictEqual(res.ok, true, res.message);
  const names = eda.calls.regionCreate.map((r) => r.name);
  assert.ok(!names.some((n) => n.startsWith('KEEPOUT_H1_')), '多脚排针 H1 不应生成 mountingHole 禁布区: ' + names.join(','));
  assert.ok(names.some((n) => n.startsWith('KEEPOUT_MH1_')), '安装孔 MH1 应正常生成禁布区');
  assert.ok(!names.some((n) => n.startsWith('KEEPOUT_L1_')), 'L1 焊盘塌陷后不应退回覆盖焊盘');
  assert.ok(res.data.keepouts.skipped.some((s) => s.designator === 'L1' && s.reason === 'pads-collapse'), 'L1 应记录为 pads-collapse skipped');
  console.log('ok - v5.1 pcb_pour: header H1 excluded, pads-collapse skipped cleanly');
}

async function testRouteClearExistingV51() {
  const eda = makeMockEda({
    lines: [
      { id: 'old1', net: 'SIG', layer: 1, x1: 100, y1: 100, x2: 300, y2: 100, width: 6 },
      { id: 'keep1', net: 'CLK', layer: 1, x1: 100, y1: 200, x2: 300, y2: 200, width: 8 },
    ],
    vias: [
      { id: 'oldv1', net: 'SIG', x: 300, y: 100, hole: 12, diameter: 20, viaType: 0 },
      { id: 'keepv1', net: 'CLK', x: 300, y: 200, hole: 12, diameter: 20, viaType: 0 },
    ],
  });
  const dry = await runTool('pcb_route.js', eda, {
    dryRun: true, clearExisting: true,
    routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[100, 100], [400, 100]] }],
  });
  assert.strictEqual(dry.ok, true, dry.message);
  assert.strictEqual(dry.data.cleared.wouldDeleteLines, 1);
  assert.strictEqual(dry.data.cleared.wouldDeleteVias, 1);
  assert.strictEqual(eda.calls.lineDelete.length, 0, 'dryRun 不应真正删除');

  const commit = await runTool('pcb_route.js', eda, {
    dryRun: false, confirmed: true, confirmUnalignedDrc: true, clearExisting: true, // 8.5 UNALIGNED 显式确认
    routes: [{ net: 'SIG', layer: 1, widthMil: 6, points: [[100, 100], [400, 100]] }],
    vias: [{ net: 'SIG', x: 400, y: 100, holeMil: 12, diameterMil: 20 }],
  });
  assert.strictEqual(commit.ok, true, commit.message);
  assert.strictEqual(commit.data.cleared.lines, 1);
  assert.strictEqual(commit.data.cleared.vias, 1);
  assert.deepStrictEqual(eda.calls.lineDelete, ['old1'], '只应删除目标网 SIG 的旧线，不动 CLK');
  assert.deepStrictEqual(eda.calls.viaDelete, ['oldv1'], '只应删除目标网 SIG 的旧孔，不动 CLK');
  assert.strictEqual(eda.calls.viaCreate[0].viaType, 0, '显式传入 viaType=0');
  console.log('ok - v5.1 pcb_route: clearExisting scoped + dryRun preview + explicit viaType=0');
}

async function testReviewV51() {
  // 1) 密脚短距离颈缩 → warning(subType: 'neckDown')；长窄电源线 → error
  const eda1 = makeMockEda({
    comps: [{ id: 'u2', designator: 'U2', x: 500, y: 400, w: 200, h: 200, layer: 1 }],
    padsByComp: {
      u2: [
        { id: 'u2p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 400, y: 400, w: 12, h: 40 },
        { id: 'u2p2', number: '2', net: 'SIG', layer: 1, layerIds: [1], x: 400, y: 420, w: 12, h: 40 },
      ],
    },
    lines: [
      { id: 'ln1', net: '3V3', layer: 1, x1: 400, y1: 400, x2: 364, y2: 400, width: 12 }, // 36mil 密脚颈缩
      { id: 'ln2', net: '3V3', layer: 1, x1: 364, y1: 400, x2: 100, y2: 400, width: 16 }, // 正常主干
    ],
  });
  const r1 = await runTool('pcb_review.js', eda1, { checks: ['traceWidth'] });
  assert.strictEqual(r1.ok, true, 'r1 failed: ' + JSON.stringify(r1));
  const tw1 = r1.data.findings.filter((f) => f.category === 'traceWidth');
  assert.strictEqual(tw1.length, 1);
  assert.strictEqual(tw1[0].severity, 'warning', '短距离密脚颈缩应降级为 warning');
  assert.strictEqual(tw1[0].subType, 'neckDown');

  const eda1b = makeMockEda({
    comps: [{ id: 'u9', designator: 'U9', x: 500, y: 400, w: 60, h: 60, layer: 1 }],
    lines: [{ id: 'ln3', net: '3V3', layer: 1, x1: 100, y1: 400, x2: 400, y2: 400, width: 12 }],
  });
  const r1b = await runTool('pcb_review.js', eda1b, { checks: ['traceWidth'] });
  assert.strictEqual(r1b.ok, true, 'r1b failed: ' + JSON.stringify(r1b));
  assert.strictEqual(r1b.data.findings.find((f) => f.category === 'traceWidth').severity, 'error', '长距离窄电源线必须仍是 error');

  // 2) acuteAngle：焊盘内部 45° 分叉豁免，开阔铜区仍报 error
  const eda2 = makeMockEda({
    comps: [{ id: 'r1', designator: 'R1', x: 300, y: 300, w: 40, h: 40, layer: 1 }],
    padsByComp: { r1: [{ id: 'r1p1', number: '1', net: '3V3', layer: 1, layerIds: [1], x: 300, y: 300, w: 40, h: 40 }] },
    lines: [
      { id: 'a1', net: '3V3', layer: 1, x1: 200, y1: 300, x2: 300, y2: 300, width: 10 },
      { id: 'a2', net: '3V3', layer: 1, x1: 300, y1: 300, x2: 400, y2: 300, width: 10 },
      { id: 'a3', net: '3V3', layer: 1, x1: 300, y1: 300, x2: 260, y2: 340, width: 10 }, // 焊盘中心内分叉
    ],
  });
  const r2 = await runTool('pcb_review.js', eda2, { checks: ['acuteAngle'] });
  assert.strictEqual((r2.data.summary.byCategory.acuteAngle || 0), 0, '焊盘中心内的分支不应误报 acuteAngle');

  // 3) keepout：豁免晶振自身网络 1 跳引出短线，但异网穿过本体仍报错
  const eda3 = makeMockEda({
    comps: [{ id: 'x1', designator: 'X1', x: 500, y: 400, w: 80, h: 120, layer: 1 }],
    padsByComp: {
      x1: [
        { id: 'x1p1', number: '1', net: 'OSC_IN', layer: 1, layerIds: [1], x: 470, y: 360, w: 20, h: 20 },
        { id: 'x1p2', number: '2', net: 'OSC_OUT', layer: 1, layerIds: [1], x: 530, y: 440, w: 20, h: 20 },
      ],
    },
    lines: [
      { id: 'o1', net: 'OSC_IN', layer: 1, x1: 470, y1: 360, x2: 440, y2: 360, width: 8 },
      { id: 'o2', net: 'OSC_IN', layer: 1, x1: 440, y1: 360, x2: 420, y2: 340, width: 8 }, // 1 跳短延续（28mil）
    ],
  });
  const r3 = await runTool('pcb_review.js', eda3, { checks: ['keepout'] });
  assert.strictEqual((r3.data.summary.byCategory.keepout || 0), 0, '晶振自身 1 跳短引线不应误报 keepout');

  const eda3b = makeMockEda({
    comps: [{ id: 'x1', designator: 'X1', x: 500, y: 400, w: 80, h: 120, layer: 1 }],
    padsByComp: { x1: [{ id: 'x1p1', number: '1', net: 'OSC_IN', layer: 1, layerIds: [1], x: 470, y: 360, w: 20, h: 20 }] },
    lines: [{ id: 'bad1', net: 'SIG', layer: 2, x1: 400, y1: 400, x2: 600, y2: 400, width: 6 }],
  });
  const r3b = await runTool('pcb_review.js', eda3b, { checks: ['keepout'] });
  assert.strictEqual(r3b.data.summary.byCategory.keepout, 1, '异网走线穿过晶振下方必须仍报 keepout ERROR');
  console.log('ok - v5.1 pcb_review: neckDown warning, in-pad branch exempt, crystal 1-hop own-net exempt');
}

function testInspectBridgeV51() {
  const samplePlan = {
    ok: true,
    tool: 'pcb_route_plan',
    project: { uuid: 'proj-abc', friendlyName: 'Demo', boards: [{ name: 'Board1', pcb: 'pcb-xyz' }] },
    data: {
      board: { boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } },
      components: [{ id: 'c1', designator: 'R1', x: 500, y: 400, w: 40, h: 20, layer: 1, value: '10k' }],
      regions: [{ id: 'rg1', name: 'KEEPOUT_X1_bottom', layer: 2, box: { minX: 100, minY: 100, maxX: 200, maxY: 200 } }],
      routeContext: {
        pads: [{ id: 'p1', comp: 'R1', pad: '1', net: 'SIG', layer: 1, x: 480, y: 400, width: 20, height: 20 }],
        lines: [{ id: 'l1', net: 'SIG', layer: 1, x1: 480, y1: 400, x2: 600, y2: 400, width: 6 }],
        vias: [{ id: 'v1', net: 'SIG', x: 600, y: 400, hole: 12, diameter: 20, type: 0 }],
      },
    },
  };
  const snap = convert(samplePlan, 'snapshot');
  assert.strictEqual(snap.schema, 'easyeda-pcb-snapshot/v1');
  assert.strictEqual(snap.lines.length, 1);
  assert.ok(Math.abs(snap.lines[0].end_mm[0] - 600 * 0.0254) < 1e-5);
  assert.strictEqual(snap.vias[0].diameter_mm, Math.round(20 * 0.0254 * 1e6) / 1e6);

  const pl = convert(samplePlan, 'place');
  assert.ok(Math.abs(pl.board.w - 25.4) < 1e-5);
  assert.strictEqual(pl.parts[0].ref, 'R1');
  assert.strictEqual(pl.keepouts.length, 1);

  const inv = convert(samplePlan, 'inventory');
  assert.strictEqual(inv.components[0].designator, 'R1');
  assert.strictEqual(inv.components[0].kind, 'R');
  assert.strictEqual(inv.components[0].value, '10k');
  console.log('ok - v5.1 inspect_to_inventory: snapshot / place / inventory conversions');
}

(async () => {
  await testStitchV51();
  await testPourV51();
  await testRouteClearExistingV51();
  await testReviewV51();
  testInspectBridgeV51();
  console.log('ALL 5 V5.1 FIX TESTS PASSED');
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
