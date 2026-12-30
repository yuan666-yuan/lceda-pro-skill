// v60_final_release.mock.js — lceda-pro v6.0 终版定型全量专项测试（覆盖全部 P0/P1/P2/P3 17 项改造与 3 个新工具）
// 运行：node scripts/test/v60_final_release.mock.js
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const padGeomLib = require(path.join(ROOT, 'scripts/lib/pad_geometry.js'));
const routeDrcLib = require(path.join(ROOT, 'scripts/lib/route_drc.js'));
const cmdGuardLib = require(path.join(ROOT, 'scripts/lib/command_group_guard.js'));
const mutOutcomeLib = require(path.join(ROOT, 'scripts/lib/mutation_outcome.js'));
const evidenceLib = require(path.join(ROOT, 'scripts/lib/evidence_status.js'));
const groundIslandLib = require(path.join(ROOT, 'scripts/lib/gnd_island.js'));
const reviewV58Lib = require(path.join(ROOT, 'scripts/lib/review_checks_v58.js'));
const routeArcLib = require(path.join(ROOT, 'scripts/lib/route_arc.js'));
const routeGeomLib = require(path.join(ROOT, 'scripts/lib/route_geom.js'));
const routePostLib = require(path.join(ROOT, 'scripts/lib/route_postprocess.js'));
const deliveryCheck = require(path.join(ROOT, 'scripts/js/pcb_delivery_check.js'));
const solver = require(path.join(ROOT, 'scripts/js/pcb_route_solve.js'));
const doctor = require(path.join(ROOT, 'scripts/js/skill_doctor.js'));

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function runTool(fileName, eda, args) {
  const code = fs.readFileSync(path.join(ROOT, 'scripts/js', fileName), 'utf8');
  const ctx = {
    eda,
    __CLI__: { args: args || {} },
    console,
    process,
    Buffer,
    setTimeout,
    clearTimeout,
    require: (id) => {
      if (id.includes('pad_geometry')) return padGeomLib;
      if (id.includes('route_drc')) return routeDrcLib;
      if (id.includes('command_group_guard')) return cmdGuardLib;
      if (id.includes('mutation_outcome')) return mutOutcomeLib;
      if (id.includes('evidence_status')) return evidenceLib;
      if (id.includes('gnd_island')) return groundIslandLib;
      if (id.includes('review_checks_v58')) return reviewV58Lib;
      if (id.includes('route_arc')) return routeArcLib;
      if (id.includes('route_geom')) return routeGeomLib;
      if (id.includes('route_postprocess')) return routePostLib;
      if (id.startsWith('.')) return require(path.resolve(ROOT, 'scripts/js', id));
      return require(id);
    },
    __LCEDA_PAD_GEOMETRY__: padGeomLib,
    __LCEDA_ROUTE_DRC__: routeDrcLib,
    __LCEDA_COMMAND_GROUP_GUARD__: cmdGuardLib,
    __LCEDA_MUTATION_OUTCOME__: mutOutcomeLib,
    __LCEDA_EVIDENCE_STATUS__: evidenceLib,
    __LCEDA_GND_ISLAND__: groundIslandLib,
    __LCEDA_REVIEW_CHECKS_V58__: reviewV58Lib,
    __LCEDA_ROUTE_ARC__: routeArcLib,
    __LCEDA_ROUTE_GEOM__: routeGeomLib,
    __LCEDA_ROUTE_POSTPROCESS__: routePostLib,
  };
  ctx.globalThis = ctx;
  const wrapped = '(async () => {\n' + code + '\n})()';
  return vm.runInNewContext(wrapped, ctx, { filename: fileName });
}

function makeSafeSpacingConfig(ttMil, baseMil) {
  const cols = ['Track', 'SMD Pad', 'TH Pad', 'SMD Test Point', 'TH Test Point', 'Via', 'Fill Region/Teardrop', 'Copper/Plane Zone', 'Slot Region', 'Line', 'Text/Image', 'Board Outline'];
  const rows = cols.concat(['Hole']);
  const ttMm = (ttMil || 6) * 0.0254;
  const baseMm = (baseMil || 6) * 0.0254;
  const content = [
    [ttMm],
    [baseMm, baseMm],
    [baseMm, baseMm, baseMm],
    [baseMm, baseMm, baseMm, baseMm],
    [baseMm, baseMm, baseMm, baseMm, baseMm],
    [baseMm, baseMm, baseMm, baseMm, baseMm, baseMm],
    [baseMm, baseMm, baseMm, baseMm, baseMm, baseMm, baseMm],
    [0.254, 0.254, 0.254, 0.254, 0.254, 0.254, 0.254, 0.254],
    [0.3, baseMm, baseMm, baseMm, baseMm, baseMm, baseMm, 0.254, baseMm],
    [baseMm, baseMm, baseMm, baseMm, baseMm, baseMm, baseMm, 0.254, 0.3, baseMm],
    [baseMm, baseMm, baseMm, baseMm, baseMm, baseMm, baseMm, 0.254, baseMm, baseMm, baseMm],
    [0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.3, 0.254, 0.3, 0.3, 0.3],
    [0.176, 0.176, 0.176, 0.176, 0.176, 0.176, 0.176, 0.254, 0.176, 0.176, 0.176, 0.176],
  ];
  return {
    name: 'default',
    config: {
      Spacing: {
        'Safe Spacing': {
          copperThickness1oz: { editName: 'copperThickness1oz', unit: 'mm', isSetDefault: true, column: cols, row: rows, status: 0, tables: { '1': { status: 1, content } } },
        },
      },
    },
    differentialPairs: [],
  };
}

function wrapPad(p) {
  return {
    getState_PrimitiveId: () => p.id,
    getState_PadNumber: () => String(p.number || '1'),
    getState_Net: () => p.net || '',
    getState_Layer: () => p.layer != null ? p.layer : 1,
    getState_X: () => p.x,
    getState_Y: () => p.y,
    getState_Pad: () => p.padShape || ['RECT', p.w || 24, p.h || 24, 0],
    getState_Hole: () => p.hole ? ['ROUND', p.hole] : undefined,
    getState_Rotation: () => p.rotation || 0,
  };
}

function wrapComp(c) {
  return {
    getState_PrimitiveId: () => c.id,
    getState_Designator: () => c.designator,
    getState_Layer: () => c.layer != null ? c.layer : 1,
    getState_X: () => c.x,
    getState_Y: () => c.y,
    getState_Rotation: () => c.rotation || 0,
    getState_PrimitiveLock: () => !!c.locked,
    getState_FootprintName: () => c.footprint || '',
    getState_Footprint: () => c.footprint || '',
    getState_Name: () => c.footprint || c.designator,
  };
}

function wrapLine(l) {
  return {
    getState_PrimitiveId: () => l.id,
    getState_Net: () => l.net || '',
    getState_Layer: () => l.layer != null ? l.layer : 1,
    getState_StartX: () => l.x1,
    getState_StartY: () => l.y1,
    getState_EndX: () => l.x2,
    getState_EndY: () => l.y2,
    getState_LineWidth: () => l.width || 6,
  };
}

function wrapVia(v) {
  return {
    getState_PrimitiveId: () => v.id,
    getState_Net: () => v.net || '',
    getState_X: () => v.x,
    getState_Y: () => v.y,
    getState_HoleDiameter: () => v.hole || 12,
    getState_Diameter: () => v.dia || 20,
    getState_ViaType: () => 0,
  };
}

function makeBasePcbEda(opts) {
  const o = opts || {};
  const calls = {
    beginGroup: [], commitGroup: [], rollbackGroup: [],
    save: 0, closeDoc: 0, openDoc: [], activateDoc: [],
    lineCreate: [], viaCreate: [], viaModify: [], fillCreate: [],
    pourCreate: [], regionCreate: [], polyCreate: [], stringCreate: [],
    attrModify: [], rebuild: 0, saveRuleConfig: [], overwriteRuleConfig: [],
    exportCalled: 0,
  };
  const boardBox = o.boardBox || { minX: 0, minY: 0, maxX: 2000, maxY: 1600 };
  const comps = (o.comps || []).map(wrapComp);
  const compBoxes = new Map();
  for (const c of (o.comps || [])) {
    compBoxes.set(c.id, c.box || { minX: c.x - (c.w || 40) / 2, maxX: c.x + (c.w || 40) / 2, minY: c.y - (c.h || 40) / 2, maxY: c.y + (c.h || 40) / 2 });
  }
  const padBoxes = new Map();
  const padsByComp = {};
  for (const [cid, list] of Object.entries(o.padsByComp || {})) {
    padsByComp[cid] = list.map((p) => {
      padBoxes.set(p.id, p.box || { minX: p.x - (p.w || 24) / 2, maxX: p.x + (p.w || 24) / 2, minY: p.y - (p.h || 24) / 2, maxY: p.y + (p.h || 24) / 2 });
      return wrapPad(p);
    });
  }
  const lines = (o.lines || []).map(wrapLine);
  const vias = (o.vias || []).map(wrapVia);
  const fills = (o.fills || []).slice();
  const pours = (o.pours || []).slice();
  const regions = (o.regions || []).slice();
  const prohibited = (o.prohibited || []).slice();
  const attrs = (o.attrs || []).slice();
  const arcs = (o.arcs || []).slice();
  const holes = (o.holes || []).slice();
  const nets = o.nets || ['GND', '3V3', '5V', 'SIG1', 'USB_DP', 'USB_DM'];
  const layers = o.layers || [
    { id: 1, name: 'TopLayer', type: 'SIGNAL', layerStatus: 1 },
    { id: 2, name: 'BottomLayer', type: 'SIGNAL', layerStatus: 1 },
    { id: 15, name: 'Inner1', type: 'PLANE', layerStatus: 1 },
    { id: 16, name: 'Inner2', type: 'PLANE', layerStatus: 1 },
  ];
  let idSeq = 1;
  const nextId = (p) => p + '_' + (idSeq++);
  let currentGroup = o.leakedGroupId || null;

  const eda = {
    calls,
    sys_Timer: { setTimeoutTimer: (id, ms, fn) => { fn(); } },
    sys_FileSystem: {
      existsPathInFileSystem: async (p) => fs.existsSync(p),
      createDirectoryInFileSystem: async (p) => { fs.mkdirSync(p, { recursive: true }); return true; },
      saveFileToFileSystem: async (filePath, blob) => {
        const dir = path.dirname(filePath);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(filePath, Buffer.from(blob && blob._bytes ? blob._bytes : 'PNG_DATA_OK'));
        return true;
      },
      readFileFromFileSystem: async (filePath) => {
        if (!fs.existsSync(filePath)) return null;
        const buf = fs.readFileSync(filePath);
        return { size: buf.length, name: path.basename(filePath) };
      },
      saveFile: async (blob, filePath) => {
        const dir = path.dirname(filePath);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(filePath, Buffer.from(blob && blob._bytes ? blob._bytes : 'PNG_DATA_OK'));
        return true;
      },
    },
    dmt_Project: {
      getCurrentProjectInfo: async () => ({ uuid: 'prj-v60', friendlyName: 'V60TestBoard' }),
    },
    dmt_Board: {
      getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 'sch-1' }, pcb: { uuid: 'pcb-1' } }],
    },
    dmt_Schematic: {
      getAllSchematicsInfo: async () => [{ uuid: 'sch-1', name: 'Schematic1' }],
      getAllSchematicPagesInfo: async () => [{ uuid: 'page-1', name: 'P1_MCU' }],
    },
    dmt_EditorControl: {
      getCurrentDocumentInfo: async () => ({ uuid: 'pcb-1', tabId: 'tab-pcb-1' }),
      openDocument: async (uuid) => { calls.openDoc.push(uuid); return 'tab-' + uuid; },
      activateDocument: async (tab) => { calls.activateDoc.push(tab); return true; },
      closeDocument: async () => { calls.closeDoc += 1; return true; },
      zoomToAllPrimitives: async () => true,
      getCurrentRenderedAreaImage: async () => ({ name: 'img.png', size: 128, _bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]) }),
    },
    pcb_Layer: {
      getAllLayers: async () => layers,
      getStackup: async () => ({ unit: 'mm', layers: layers.map((l) => ({ layerId: l.id, thickness: 0.035 })) }),
    },
    pcb_Net: {
      getAllNetsName: async () => nets,
    },
    pcb_Document: {
      getRatlines: async () => ({ items: o.rats || [] }),
      save: async () => { calls.save += 1; return true; },
      beginCommandGroup: async (name) => {
        calls.beginGroup.push(name);
        if (currentGroup) {
          throw new Error('CONFLICT: 已有打开的命令组 ' + currentGroup);
        }
        currentGroup = 'apigroup-v60-' + (idSeq++);
        return { groupId: currentGroup };
      },
      commitCommandGroup: async (gid) => {
        calls.commitGroup.push(gid);
        if (o.failCommit) return false;
        if (gid === currentGroup) currentGroup = null;
        return true;
      },
      rollbackCommandGroup: async (gid) => {
        calls.rollbackGroup.push(gid);
        if (gid === currentGroup) currentGroup = null;
        return true;
      },
    },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => o.ruleConfig || makeSafeSpacingConfig(6, 6, 6, 6),
      getAllDifferentialPairs: async () => o.diffPairs || [],
      createDifferentialPair: async (name, p, n) => { calls.diffCreate = (calls.diffCreate || []).concat([{ name, p, n }]); return true; },
      saveRuleConfiguration: async (cfg, name, overwrite) => {
        calls.saveRuleConfig.push({ cfg, name, overwrite });
        if (name === 'default' && o.defaultConfigReadOnly !== false) return false;
        return true;
      },
      overwriteCurrentRuleConfiguration: async (name) => {
        calls.overwriteRuleConfig.push(name);
        return true;
      },
      checkDetailed: async () => ({ pass: true, items: [] }),
    },
    pcb_MathPolygon: {
      createPolygon: (src) => ({ getSource: () => src }),
    },
    pcb_Primitive: {
      findPrimitives: async (q) => {
        if (q && Array.isArray(q.layers) && q.layers.includes(11)) {
          return { items: [{ primitiveId: 'outline-1', layer: 11 }] };
        }
        return { items: [] };
      },
      getPrimitivesBBox: async (ids) => {
        if (ids.includes('outline-1')) return boardBox;
        if (ids.length === 1 && compBoxes.has(ids[0])) return compBoxes.get(ids[0]);
        if (ids.length === 1 && padBoxes.has(ids[0])) return padBoxes.get(ids[0]);
        if (o.extraBBoxes && ids.length === 1 && o.extraBBoxes[ids[0]]) return o.extraBBoxes[ids[0]];
        return boardBox;
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps,
      getAllPinsByPrimitiveId: async (cid) => padsByComp[cid] || [],
      modify: async (id, patch) => { calls.compModify = (calls.compModify || []).concat([{ id, patch }]); return true; },
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines,
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = { id: nextId('ln'), net, layer, x1, y1, x2, y2, width };
        calls.lineCreate.push(l);
        const w = wrapLine(l);
        lines.push(w);
        return w;
      },
      delete: async () => true,
    },
    pcb_PrimitivePolyline: {
      getAll: async () => [],
      create: async (net, layer, poly, width, locked) => {
        const rec = { id: nextId('pl'), net, layer, poly: poly && poly.getSource ? poly.getSource() : poly, width, locked };
        calls.polyCreate.push(rec);
        return { getState_PrimitiveId: () => rec.id };
      },
      delete: async () => true,
    },
    pcb_PrimitiveArc: {
      getAll: async () => arcs,
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias,
      create: async (net, x, y, hole, dia, viaType) => {
        const v = { id: nextId('via'), net, x, y, hole, dia, viaType };
        calls.viaCreate.push(v);
        const w = wrapVia(v);
        vias.push(w);
        return w;
      },
      modify: async (id, patch) => { calls.viaModify.push({ id, patch }); return true; },
      delete: async () => true,
    },
    pcb_PrimitiveFill: {
      getAll: async () => fills,
      create: async (layer, poly, net, mode, lineWidth, lock) => {
        const rec = { id: nextId('fill'), layer, poly: poly && poly.getSource ? poly.getSource() : poly, net, mode, lineWidth, lock };
        calls.fillCreate.push(rec);
        return { getState_PrimitiveId: () => rec.id };
      },
    },
    pcb_PrimitivePour: {
      getAll: async () => pours,
      create: async (net, layer, poly, fillMethod, preserveSilos, name, priority, lw) => {
        const rec = { id: nextId('pour'), net, layer, poly: poly && poly.getSource ? poly.getSource() : poly, fillMethod, preserveSilos, name, priority, lw };
        calls.pourCreate.push(rec);
        return { getState_PrimitiveId: () => rec.id };
      },
      rebuildAllCopperRegions: async () => { calls.rebuild += 1; return pours; },
    },
    pcb_PrimitiveRegion: {
      getAll: async () => regions,
      create: async (layer, poly, ruleTypes, name) => {
        const rec = { id: nextId('reg'), layer, poly: poly && poly.getSource ? poly.getSource() : poly, ruleTypes, name };
        calls.regionCreate.push(rec);
        return { getState_PrimitiveId: () => rec.id };
      },
      delete: async () => true,
    },
    pcb_PrimitiveProhibitedRegion: {
      getAll: async () => prohibited,
    },
    pcb_PrimitivePad: {
      getAll: async () => o.standalonePads || [],
    },
    pcb_PrimitiveHole: {
      getAll: async () => holes,
    },
    pcb_PrimitiveAttribute: {
      getAll: async () => attrs,
      modify: async (id, patch) => { calls.attrModify.push({ id, patch }); return true; },
    },
    pcb_PrimitiveString: {
      create: async (...args) => {
        calls.stringCreate.push(args);
        if (typeof args[4] !== 'string' || !args[4].trim()) return undefined;
        return { getState_PrimitiveId: () => nextId('str') };
      },
    },
    pcb_ManufactureData: {
      getGerberFile: async () => { calls.exportCalled += 1; return { name: 'g.zip', size: 100 }; },
      getBomFile: async () => { calls.exportCalled += 1; return { name: 'bom.csv', size: 100 }; },
      getPickAndPlaceFile: async () => { calls.exportCalled += 1; return { name: 'cpl.csv', size: 100 }; },
    },
    sys_FileManager: {
      getProjectFile: async () => { calls.exportCalled += 1; return { name: 'p.epro2', size: 100 }; },
    },
  };
  return eda;
}

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('ok - ' + name);
  } catch (e) {
    console.error('FAIL - ' + name + ': ' + (e && e.stack ? e.stack : e));
    process.exitCode = 1;
  }
}

(async () => {
  // T1: command_group_guard 僵尸事务硬拦截 + commit失败硬拦截 + recoverCommandGroup
  await test('T1 P0 command_group_guard: CONFLICT 硬拦截零写入 + commit失败报错 + recoverCommandGroup 恢复', async () => {
    const edaConflict = makeBasePcbEda({
      leakedGroupId: 'apigroup-leaked-123',
      comps: [{ id: 'c1', designator: 'R1', x: 500, y: 500 }],
      padsByComp: { c1: [{ id: 'p1', number: '1', net: 'SIG1', layer: 1, x: 400, y: 500, w: 20, h: 20 }, { id: 'p2', number: '2', net: 'SIG1', layer: 1, x: 600, y: 500, w: 20, h: 20 }] },
    });
    const r1 = await runTool('pcb_route.js', edaConflict, {
      routes: [{ net: 'SIG1', layer: 1, widthMil: 8, points: [[400, 500], [600, 500]] }],
      confirmed: true, dryRun: false,
    });
    assert.strictEqual(r1.ok, false);
    assert.strictEqual(r1.code, 'COMMAND_GROUP_CONFLICT');
    assert.strictEqual(edaConflict.calls.lineCreate.length, 0, 'CONFLICT 时严禁继续画线');
    assert.strictEqual(edaConflict.calls.save, 0, 'CONFLICT 时严禁谎报保存');

    // commitCommandGroup 返回 false 时严禁返回 ok:true
    const edaFailCommit = makeBasePcbEda({
      failCommit: true,
      comps: [{ id: 'c1', designator: 'R1', x: 500, y: 500 }],
      padsByComp: { c1: [{ id: 'p1', number: '1', net: 'SIG1', layer: 1, x: 400, y: 500, w: 20, h: 20 }, { id: 'p2', number: '2', net: 'SIG1', layer: 1, x: 600, y: 500, w: 20, h: 20 }] },
    });
    const r2 = await runTool('pcb_route.js', edaFailCommit, {
      routes: [{ net: 'SIG1', layer: 1, widthMil: 8, points: [[400, 500], [600, 500]] }],
      confirmed: true, dryRun: false,
    });
    assert.strictEqual(r2.ok, false);
    assert.strictEqual(r2.code, 'COMMAND_GROUP_COMMIT_FAILED');

    // 显式 recoverCommandGroup:'commit' 清理僵尸事务后正常落线提交
    const edaRec = makeBasePcbEda({
      leakedGroupId: 'apigroup-leaked-456',
      comps: [{ id: 'c1', designator: 'R1', x: 500, y: 500 }],
      padsByComp: { c1: [{ id: 'p1', number: '1', net: 'SIG1', layer: 1, x: 400, y: 500, w: 20, h: 20 }, { id: 'p2', number: '2', net: 'SIG1', layer: 1, x: 600, y: 500, w: 20, h: 20 }] },
    });
    const r3 = await runTool('pcb_route.js', edaRec, {
      routes: [{ net: 'SIG1', layer: 1, widthMil: 8, points: [[400, 500], [600, 500]] }],
      confirmed: true, dryRun: false, recoverCommandGroup: 'commit',
    });
    assert.strictEqual(r3.ok, true, r3.message);
    assert.ok(edaRec.calls.commitGroup.includes('apigroup-leaked-456'), '应先提交僵尸 groupId');
    assert.strictEqual(edaRec.calls.lineCreate.length, 1);
  });

  // T2: pcb_reload_check 关闭标签前探查僵尸事务，防止整板清空
  await test('T2 P0 pcb_reload_check: closeDocument 前检出僵尸事务立即中止且不关标签', async () => {
    const eda = makeBasePcbEda({ leakedGroupId: 'apigroup-zombie-99' });
    const res = await runTool('pcb_reload_check.js', eda, {});
    assert.strictEqual(res.ok, false);
    assert.ok(res.code === 'COMMAND_GROUP_CONFLICT' || res.code === 'OPEN_COMMAND_GROUP_DETECTED', 'unexpected code: ' + res.code);
    assert.strictEqual(eda.calls.closeDoc, 0, '检出僵尸事务绝不能调用 closeDocument');
  });

  // T3: pcb_board_setup 6mil 线宽板框 +3mil 边缘回读补偿
  await test('T3 P0 pcb_board_setup: 6mil 线宽板框 getPrimitivesBBox 外扩 +3mil 准确补偿不留双重板框', async () => {
    const calls = { deleted: [], created: [] };
    let createdOutlineId = null;
    const eda = makeBasePcbEda({
      boardBox: { minX: 0, minY: 0, maxX: 1000, maxY: 800 },
    });
    eda.pcb_Primitive.findPrimitives = async () => ({
      items: createdOutlineId
        ? [{ primitiveId: createdOutlineId, layer: 11 }]
        : [{ primitiveId: 'old-out', layer: 11 }],
    });
    // 模拟 LCEDA Pro v4.1.x：100x80mm (3937.01 x 3149.61 mil) 中心线 + 6mil 线宽 => bbox 每侧外扩 3mil
    const wMil = 100 / 0.0254, hMil = 80 / 0.0254;
    eda.pcb_Primitive.getPrimitivesBBox = async (ids) => {
      if (createdOutlineId && ids.includes(createdOutlineId)) {
        return { minX: -3, minY: -3, maxX: wMil + 3, maxY: hMil + 3 };
      }
      return { minX: 0, minY: 0, maxX: 1000, maxY: 800 };
    };
    let createdOutlineObj = null;
    eda.pcb_PrimitivePolyline.create = async (net, layer, poly, width) => {
      createdOutlineId = 'new-out-1';
      calls.created.push({ layer, width });
      createdOutlineObj = {
        getState_PrimitiveId: () => createdOutlineId,
        getState_Layer: () => layer,
        getState_Polygon: () => poly,
      };
      return createdOutlineObj;
    };
    eda.pcb_PrimitivePolyline.getAll = async () => (createdOutlineObj ? [createdOutlineObj] : []);
    eda.pcb_PrimitivePolyline.delete = async (ids) => { calls.deleted.push(...ids); return true; };
    eda.pcb_PrimitiveLine.delete = async (ids) => { calls.deleted.push(...ids); return true; };
    const res = await runTool('pcb_board_setup.js', eda, {
      board: 'Board1',
      outline: { width: 100, height: 80, unit: 'mm', originX: 0, originY: 0 },
      lineWidthMil: 6, replace: true, dryRun: false, confirmed: true, autoConfirm: true,
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.readback.strokeAdjusted, true);
    assert.strictEqual(res.data.readback.strokeWidthMil, 6);
    assert.ok(calls.deleted.includes('old-out'), '新板框回读通过后应安全清理旧板框');
  });

  // T4: pcb_delivery_check UTF-16LE BOM + Tab 分隔 BOM/CPL 四方对账
  await test('T4 P0 pcb_delivery_check: UTF-16LE BOM + Tab 分隔 BOM/CPL 自动解码并四方对账 PASS', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-v60-deliv-'));
    try {
      const bomTxt = 'Designator\tQuantity\tManufacturer Part\tValue\r\n"R1,R2"\t2\tRC0603FR-0710KL\t10k\r\nU1\t1\tHPM5E00\tMCU\r\n';
      const cplTxt = 'Designator\tMid X\tMid Y\tLayer\tRotation\r\nR1\t10mm\t20mm\tT\t0\r\nR2\t15mm\t20mm\tT\t90\r\nU1\t30mm\t30mm\tT\t0\r\n';
      const bomBuf = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(bomTxt, 'utf16le')]);
      const cplBuf = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(cplTxt, 'utf16le')]);
      fs.writeFileSync(path.join(tmp, 'BOM_Test.csv'), bomBuf);
      fs.writeFileSync(path.join(tmp, 'PickAndPlace_Test.csv'), cplBuf);
      fs.writeFileSync(path.join(tmp, 'Gerber_Test.zip'), Buffer.from('PK\x03\x04dummy'));

      const decoded = deliveryCheck.readTextAutoEncoding(path.join(tmp, 'BOM_Test.csv'));
      assert.ok(typeof decoded === 'string' && decoded.includes('RC0603FR-0710KL'), 'UTF-16LE BOM 应正确解码为可读文本');
      assert.strictEqual(deliveryCheck.detectDelimiter(decoded.split(/\r?\n/)[0]), '\t');

      const res = deliveryCheck.runDeliveryCheck({
        rats: { total: 0, items: [] },
        components: [
          { designator: 'R1', footprint: 'R0603' },
          { designator: 'R2', footprint: 'R0603' },
          { designator: 'U1', footprint: 'LQFP-100' },
        ],
        lines: [], vias: [],
      }, { exportDir: tmp });
      assert.strictEqual(res.reconciliation.passed, true, JSON.stringify(res.reconciliation));
      assert.strictEqual(res.reconciliation.bomCount, 3);
      assert.strictEqual(res.reconciliation.cplCount, 3);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // T5: pad_geometry POLYGON 解析 + pcb_route_plan 完整 routeContext + L8 RJ45 豁免
  await test('T5 P0 pad_geometry POLYGON + pcb_route_plan 补全 arcs/fills/keepouts/holes/safeSpacing + L8 RJ45 豁免', async () => {
    const polyPad = wrapPad({
      id: 'pp1', number: '1', net: 'SIG1', layer: 1, x: 100, y: 100,
      padShape: ['POLYGON', 0, 0, 'L', 40, 0, 'L', 40, 20, 'L', 0, 20],
    });
    const pg = padGeomLib.padGeometry(polyPad, { fallbackLayer: 1 });
    assert.strictEqual(pg.valid, true);
    assert.strictEqual(pg.shape, 'POLYGON');
    assert.ok(Math.abs(pg.width - 40) < 0.01 && Math.abs(pg.height - 20) < 0.01);

    const unknownPad = wrapPad({ id: 'up1', number: '2', net: 'SIG1', layer: 1, x: 200, y: 200, padShape: ['UNKNOWN_SHAPE'] });
    const pgFb = padGeomLib.padGeometry(unknownPad, { fallbackLayer: 1, fallbackBBox: { minX: 185, minY: 190, maxX: 215, maxY: 210 } });
    assert.strictEqual(pgFb.valid, true);
    assert.strictEqual(pgFb.width, 30);

    const l8Pads = Array.from({ length: 14 }, (_, i) => ({ id: 'l8p' + i, number: String(i + 1), net: 'ETH_' + i, layer: 12, x: 1000 + i * 20, y: 300, w: 30, h: 30, hole: 18 }));
    const eda = makeBasePcbEda({
      comps: [
        { id: 'l8', designator: 'L8', footprint: 'RJ45-HR911105A', x: 1130, y: 300, w: 320, h: 120 },
        { id: 'l1', designator: 'L1', footprint: 'IND-SMD_L6.0-W6.0', x: 400, y: 400, w: 120, h: 60 },
      ],
      padsByComp: {
        l8: l8Pads,
        l1: [
          { id: 'l1p1', number: '1', net: '5V', layer: 1, x: 360, y: 400, w: 30, h: 50 },
          { id: 'l1p2', number: '2', net: '3V3', layer: 1, x: 440, y: 400, w: 30, h: 50 },
        ],
      },
      arcs: [{ getState_PrimitiveId: () => 'a1', getState_Net: () => 'SIG1', getState_Layer: () => 1, getState_StartX: () => 100, getState_StartY: () => 100, getState_EndX: () => 150, getState_EndY: () => 150, getState_ArcAngle: () => 90, getState_LineWidth: () => 6 }],
      fills: [{ getState_PrimitiveId: () => 'f1', getState_Net: () => '3V3', getState_Layer: () => 1, getState_Polygon: () => ({ getSource: () => ['R', 50, 200, 60, 40, 0, 0] }) }],
      prohibited: [{ getState_PrimitiveId: () => 'pr1', getState_Layer: () => 1, getState_RuleType: () => [5, 7], getState_Polygon: () => ({ getSource: () => ['R', 600, 700, 80, 60, 0, 0] }) }],
      holes: [{ getState_PrimitiveId: () => 'h1', getState_X: () => 100, getState_Y: () => 100, getState_Diameter: () => 126 }],
    });
    const plan = await runTool('pcb_route_plan.js', eda, {});
    assert.strictEqual(plan.ok, true, plan.message);
    assert.strictEqual(plan.data.routeContext.arcs.length, 1);
    assert.strictEqual(plan.data.routeContext.fills.length, 1);
    assert.ok(plan.data.routeContext.keepouts.length >= 1);
    assert.ok(plan.data.routeContext.holes.length >= 1);
    assert.ok(plan.data.routeContext.safeSpacing && plan.data.routeContext.safeSpacing.aligned);
    const koDes = (plan.data.keepoutComponents || []).map((k) => k.designator);
    assert.ok(!koDes.includes('L8'), '14-pin RJ45 L8 不应误入电感禁布清单');
    assert.ok(koDes.includes('L1'), '2-pin 电感 L1 应保留在禁布清单');
  });

  // T6: export_* 隐藏点目录前置拦截 + export_board_image schematic 导出
  await test('T6 P0/P2 export_* 拦截 . 隐藏目录 + export_board_image 支持 target=schematic 导图', async () => {
    for (const tool of ['export_gerber.js', 'export_bom.js', 'export_pnp.js', 'export_project.js', 'export_board_image.js']) {
      const eda = makeBasePcbEda();
      const res = await runTool(tool, eda, { outputDir: 'C:/Users/demo/.gemini/exports' });
      assert.strictEqual(res.ok, false, tool + ' 应拒绝 .gemini 目录');
      assert.strictEqual(res.code, 'EXPORT_DOT_DIR_FORBIDDEN', tool + ' 错误码应为 EXPORT_DOT_DIR_FORBIDDEN，实际 ' + res.code);
      assert.strictEqual(eda.calls.exportCalled, 0);
    }

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'lceda-v60-img-'));
    try {
      const eda = makeBasePcbEda();
      const res = await runTool('export_board_image.js', eda, {
        outputDir: tmpOut, target: 'schematic', page: 1, fileName: 'sch_p1.png',
      });
      assert.strictEqual(res.ok, true, res.message);
      assert.strictEqual(res.data.target, 'schematic');
      assert.ok(eda.calls.openDoc.includes('page-1'), '应打开原理图页 page-1');
      assert.ok(fs.existsSync(res.data.savedPath) && fs.statSync(res.data.savedPath).size > 0);
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });

  // T7: 新工具 pcb_fanout — 正交扇出 + EPAD 热孔阵 + excludeZones + 零 viaOnPad
  await test('T7 P1 pcb_fanout: 正交长轴外扇出(零viaOnPad) + EPAD热孔阵 + excludeZones避让 + 落盘刷新', async () => {
    const eda = makeBasePcbEda({
      comps: [
        { id: 'u1', designator: 'U1', x: 1000, y: 800, w: 200, h: 200 },
        { id: 'c1', designator: 'C1', x: 400, y: 400, w: 80, h: 40 },
      ],
      padsByComp: {
        u1: [
          { id: 'epad', number: 'EP', net: 'GND', layer: 1, x: 1000, y: 800, w: 140, h: 140 },
        ],
        c1: [
          { id: 'c1p1', number: '1', net: '3V3', layer: 1, x: 375, y: 400, w: 30, h: 36 },
          { id: 'c1p2', number: '2', net: 'GND', layer: 1, x: 425, y: 400, w: 30, h: 36 },
        ],
      },
    });
    const exZone = [[435, 300], [520, 300], [520, 500], [435, 500]];
    const dry = await runTool('pcb_fanout.js', eda, {
      nets: ['GND', '3V3'], epadThermalVias: true, excludeZones: [exZone], dryRun: true,
    });
    assert.strictEqual(dry.ok, true, dry.message);
    assert.strictEqual(dry.data.summary.fannedOut, 2, 'C1 两 SMD 焊盘应全部扇出');
    assert.ok(dry.data.summary.epadVias >= 4, '140x140 EPAD 应生成 >=4 颗热过孔，实际 ' + dry.data.summary.epadVias);
    // 校验非 EPAD 扇出过孔绝不落在焊盘上且绝不落入 excludeZone
    for (const v of dry.data.vias) {
      if (v.targetPad === 'U1.EP') continue;
      assert.ok(!(v.x >= 435 && v.x <= 520 && v.y >= 300 && v.y <= 500), '扇出过孔闯入 excludeZone: ' + JSON.stringify(v));
      const d1 = Math.hypot(v.x - 375, v.y - 400);
      const d2 = Math.hypot(v.x - 425, v.y - 400);
      assert.ok(d1 >= 25 && d2 >= 25, '扇出过孔不得压在 SMD 焊盘上');
    }
    const app = await runTool('pcb_fanout.js', eda, {
      nets: ['GND', '3V3'], epadThermalVias: true, excludeZones: [exZone], dryRun: false, confirmed: true,
    });
    assert.strictEqual(app.ok, true, app.message);
    assert.ok(eda.calls.viaCreate.length >= 6);
    assert.strictEqual(eda.calls.viaModify.length, eda.calls.viaCreate.length, '所有新建过孔应通过 via.modify 刷新');
    assert.strictEqual(eda.calls.save, 1);
  });

  // T8: 新工具 pcb_tidy_silk — 独立位号避让 + 焊盘裁剪模块框 + 13 参非空 fontFamily 丝印标注
  await test('T8 P1 pcb_tidy_silk: 位号避盘 + Layer3 焊盘裁剪模块框 + 13参非空fontFamily文字创建', async () => {
    const attrDes = {
      getState_PrimitiveId: () => 'attr-r1-des',
      getState_ParentPrimitiveId: () => 'r1',
      getState_Key: () => 'Designator',
      getState_Value: () => 'R1',
      getState_Layer: () => 3,
      getState_X: () => 500, getState_Y: () => 500, // 故意压在焊盘上
      getState_FontSize: () => 24, getState_LineWidth: () => 4,
      getState_ValueVisible: () => true,
    };
    const attrVal = {
      getState_PrimitiveId: () => 'attr-r1-val',
      getState_ParentPrimitiveId: () => 'r1',
      getState_Key: () => 'Value',
      getState_Value: () => '10k 1%',
      getState_Layer: () => 3,
      getState_X: () => 500, getState_Y: () => 460,
      getState_ValueVisible: () => true,
    };
    const eda = makeBasePcbEda({
      comps: [{ id: 'r1', designator: 'R1', x: 500, y: 500, w: 60, h: 30 }],
      padsByComp: {
        r1: [
          { id: 'r1p1', number: '1', net: '3V3', layer: 1, x: 480, y: 500, w: 24, h: 30 },
          { id: 'r1p2', number: '2', net: 'SIG1', layer: 1, x: 520, y: 500, w: 24, h: 30 },
        ],
      },
      attrs: [attrDes, attrVal],
    });
    const res = await runTool('pcb_tidy_silk.js', eda, {
      tidyDesignators: true, hideValues: true,
      boxes: [{ name: 'PWR', x1: 400, y1: 500, x2: 600, y2: 700, layer: 3 }], // 底边 y=500 穿过 R1 焊盘，应被裁剪成多段
      labels: [{ text: '24V_IN', x: 480, y: 500, layer: 3 }], // 初始压盘应自动避让
      dryRun: false, confirmed: true,
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(eda.calls.attrModify.length >= 2, '应修改位号坐标并隐藏 Value');
    assert.ok(eda.calls.polyCreate.length >= 5, '穿过焊盘的边框底边应被裁剪分拆为 >=2 段（总计 >=5 段）');
    assert.strictEqual(eda.calls.stringCreate.length, 1);
    assert.strictEqual(eda.calls.stringCreate[0].length, 13, 'PCB_PrimitiveString.create 必须严格传 13 参数');
    assert.strictEqual(eda.calls.stringCreate[0][4], 'default', 'fontFamily 必须非空字符串');
  });

  // T9: 新工具 pcb_teardrop — 飞线拦截 + 跳过密脚/禁布区 + 安全生成与覆铜重建
  await test('T9 P1 pcb_teardrop: 有飞线拦截 + 跳过<14mil密脚与禁布区 + 安全落盘并重建铺铜', async () => {
    const baseOpts = {
      comps: [{ id: 'u1', designator: 'U1', x: 500, y: 500 }],
      padsByComp: {
        u1: [
          { id: 'big', number: '1', net: '3V3', layer: 1, x: 300, y: 500, w: 40, h: 40 },
          { id: 'fine', number: '2', net: 'SIG1', layer: 1, x: 700, y: 500, w: 10, h: 30 }, // <14mil 密脚应跳过
        ],
      },
      vias: [{ id: 'v1', net: '3V3', x: 500, y: 500, hole: 12, dia: 24 }],
      lines: [
        { id: 'l1', net: '3V3', layer: 1, x1: 300, y1: 500, x2: 500, y2: 500, width: 10 },
        { id: 'l2', net: 'SIG1', layer: 1, x1: 700, y1: 500, x2: 900, y2: 500, width: 6 },
      ],
    };
    const edaWithRats = makeBasePcbEda(Object.assign({}, baseOpts, { rats: [{ net: 'SIG1', length: 120 }] }));
    const blocked = await runTool('pcb_teardrop.js', edaWithRats, { dryRun: false, confirmed: true });
    assert.strictEqual(blocked.ok, false);
    assert.strictEqual(blocked.code, 'OPEN_RATLINES_EXIST');

    const edaClean = makeBasePcbEda(baseOpts);
    const res = await runTool('pcb_teardrop.js', edaClean, { dryRun: false, confirmed: true });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.summary.skipped.finePitch, 1, '应跳过 10mil 密脚');
    assert.strictEqual(res.data.summary.created, 2, '大焊盘 + 过孔各生成 1 颗安全梯形泪滴');
    assert.strictEqual(edaClean.calls.fillCreate.length, 2);
    assert.strictEqual(edaClean.calls.rebuild, 1, '泪滴完成后应自动重建覆铜');
  });

  // T10: pcb_pour customPours[] + 4层 padGapMil:12 + L8 RJ45 豁免
  await test('T10 P1 pcb_pour: customPours[] 多隔离域自定义铺铜 + 4层 padGapMil:12 + L8 RJ45 豁免', async () => {
    const profile4 = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules/design-profile-4layer.json'), 'utf8'));
    const l8Pads = Array.from({ length: 14 }, (_, i) => ({ id: 'l8p' + i, number: String(i + 1), net: 'ETH_' + i, layer: 12, x: 1000 + i * 20, y: 300, w: 30, h: 30, hole: 18 }));
    const eda = makeBasePcbEda({
      nets: ['GND', 'GND_ISO1', 'GND_ISO2', '3V3'],
      comps: [
        { id: 'l8', designator: 'L8', footprint: 'RJ45-JACK', x: 1130, y: 300, w: 320, h: 120 },
        { id: 'l1', designator: 'L1', footprint: 'IND-6x6', x: 500, y: 500, w: 200, h: 120 },
      ],
      padsByComp: {
        l8: l8Pads,
        l1: [
          { id: 'l1p1', number: '1', net: '3V3', layer: 1, x: 430, y: 500, w: 40, h: 100 },
          { id: 'l1p2', number: '2', net: 'GND', layer: 1, x: 570, y: 500, w: 40, h: 100 },
        ],
      },
    });
    const res = await runTool('pcb_pour.js', eda, {
      action: 'all', profile: profile4,
      layers: {},
      customPours: [
        { net: 'GND_ISO1', layer: 'inner1', rect: [100, 100, 900, 1500], priority: 1 },
        { net: 'GND_ISO2', layer: 'inner1', points: [[1100, 100], [1900, 100], [1900, 1500], [1100, 1500]], priority: 1 },
      ],
      save: false,
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(eda.calls.pourCreate.length, 2, '应创建 2 个隔离域 customPours');
    assert.ok(eda.calls.pourCreate.some((p) => p.net === 'GND_ISO1' && p.layer === 15));
    assert.ok(eda.calls.pourCreate.some((p) => p.net === 'GND_ISO2' && p.layer === 15));
    assert.ok(!eda.calls.regionCreate.some((r) => r.name.includes('L8')), '14-pin RJ45 L8 绝不建电感禁布区');
    const l1Top = eda.calls.regionCreate.find((r) => r.name === 'KEEPOUT_L1_top');
    assert.ok(l1Top && Math.abs(l1Top.poly[1] - (450 + 12)) < 0.1, '4 层大电感应应用 padGapMil=12');
  });

  // T11: pcb_stitch clipPolygons[] + excludeZones[] + ProhibitedRegion/Fill 避让 + 异域飞线放行
  await test('T11 P1 pcb_stitch: clipPolygons/excludeZones 隔离域裁剪 + ProhibitedRegion/Fill 避让', async () => {
    const eda = makeBasePcbEda({
      nets: ['GND', '3V3'],
      rats: [{ net: 'GND', length: 200, startPrimitiveId: 'x', endPrimitiveId: 'y', startX: 1600, startY: 500, endX: 1700, endY: 500 }],
      prohibited: [{ getState_PrimitiveId: () => 'pr1', getState_Layer: () => 1, getState_RuleType: () => [6, 7], getState_Polygon: () => ({ getSource: () => ['R', 300, 700, 200, 200, 0, 0] }) }],
      fills: [{ getState_PrimitiveId: () => 'f1', getState_Net: () => '3V3', getState_Layer: () => 1, getState_Polygon: () => ({ getSource: () => ['R', 600, 700, 150, 150, 0, 0] }) }],
    });
    const res = await runTool('pcb_stitch.js', eda, {
      net: 'GND', modes: ['grid'], gridSpacingMil: 150, maxVias: 60,
      clipPolygons: [[100, 100, 900, 900]],
      excludeZones: [[150, 150, 300, 300]],
      save: false,
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(eda.calls.viaCreate.length > 0, '裁剪隔离域内应成功打缝合孔');
    for (const v of eda.calls.viaCreate) {
      assert.ok(v.x > 100 && v.x < 900 && v.y > 100 && v.y < 900, '孔越出 clipPolygon: ' + JSON.stringify(v));
      assert.ok(!(v.x >= 145 && v.x <= 305 && v.y >= 145 && v.y <= 305), '孔闯入 excludeZone');
      assert.ok(!(v.x >= 295 && v.x <= 505 && v.y >= 495 && v.y <= 705), '孔闯入 ProhibitedRegion');
      assert.ok(!(v.x >= 595 && v.x <= 755 && v.y >= 545 && v.y <= 705), '孔撞击异网 Fill');
    }
  });

  // T12: pcb_route powerStrips[] 声明式粗电源铜皮条
  await test('T12 P1 pcb_route: powerStrips[] 自动展开为八角倒角 pcb_PrimitiveFill 并过 Safe Spacing', async () => {
    const eda = makeBasePcbEda({
      nets: ['5V', 'GND'],
      comps: [{ id: 'c1', designator: 'C1', x: 300, y: 500 }],
      padsByComp: { c1: [{ id: 'p1', number: '1', net: '5V', layer: 1, x: 300, y: 500, w: 40, h: 40 }] },
    });
    const res = await runTool('pcb_route.js', eda, {
      powerStrips: [{ net: '5V', layer: 1, widthMil: 40, points: [[300, 500], [700, 500], [700, 800]] }],
      confirmed: true, dryRun: false,
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(eda.calls.fillCreate.length >= 2, '两段电源条应展开为 2 块八角倒角 Fill');
    assert.strictEqual(eda.calls.fillCreate[0].net, '5V');
  });

  // T13: pcb_route_solve gloss+netPlan / cropBox / 双间距矩阵
  await test('T13 P2 pcb_route_solve: gloss+netPlan 生效 + cropBox 门禁不误报域外网 + 双间距矩阵密脚可解', async () => {
    // 1) gloss: true + netPlan 不丢 netPlan
    const rGloss = solver.solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
        pads: [
          { designator: 'U1', padNumber: '1', net: 'SIG_A', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'U2', padNumber: '1', net: 'SIG_A', x: 450, y: 250, width: 20, height: 20, layer: 1, layerIds: [1] },
        ],
        lines: [], vias: [], keepouts: [], padExits: [],
      },
      netPlan: [{ net: 'SIG_A', widthMil: 6 }],
      options: { layers: [1, 2], gridMil: 5, clearanceMil: 6, gloss: true },
    });
    assert.strictEqual(rGloss.ok, true, rGloss.message);
    assert.strictEqual(rGloss.solved.length, 1, 'gloss:true 下 netPlan 不得被忽略');

    // 2) cropBox 过滤域外 expectedCopperNets
    const rCrop = solver.solve({
      routeContext: {
        boardBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
        cropBox: { minX: 0, minY: 0, maxX: 600, maxY: 400 },
        expectedCopperNets: ['SIG_A', 'FAR_NET'],
        pads: [
          { designator: 'U1', padNumber: '1', net: 'SIG_A', x: 100, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'U2', padNumber: '1', net: 'SIG_A', x: 450, y: 200, width: 20, height: 20, layer: 1, layerIds: [1] },
          { designator: 'U9', padNumber: '1', net: 'FAR_NET', x: 2500, y: 2500, width: 20, height: 20, layer: 1, layerIds: [1] },
        ],
        lines: [], vias: [], keepouts: [], padExits: [],
      },
      nets: [{ net: 'SIG_A', widthMil: 6 }],
      options: { layers: [1, 2], gridMil: 5, clearanceMil: 6 },
    });
    assert.strictEqual(rCrop.ok, true, '域外 FAR_NET 在 cropBox 外不应触发 CONTEXT_INCOMPLETE: ' + rCrop.message);

    // 3) 双间距矩阵：两相邻异网焊盘间隙恰好 14.5mil（中心距 24.5，宽 10），6mil 线穿过：trackToPad=4 允许穿过，单一 clearance=6 被堵
    const tightCtx = {
      boardBox: { minX: 0, minY: 0, maxX: 300, maxY: 200 },
      pads: [
        { designator: 'A', padNumber: '1', net: 'N1', x: 40, y: 100, width: 12, height: 12, layer: 1, layerIds: [1] },
        { designator: 'B', padNumber: '1', net: 'N1', x: 240, y: 100, width: 12, height: 12, layer: 1, layerIds: [1] },
        // 纵向围墙，仅在 y=100 留 15mil 焊盘间隙（y=80..92.5 与 y=107.5..120）
        { designator: 'W1', padNumber: '1', net: 'BLK', x: 140, y: 40, width: 14, height: 105, layer: 1, layerIds: [1] },
        { designator: 'W2', padNumber: '1', net: 'BLK', x: 140, y: 160, width: 14, height: 105, layer: 1, layerIds: [1] },
      ],
      lines: [], vias: [], keepouts: [], padExits: [],
    };
    const rDual = solver.solve({
      routeContext: tightCtx,
      nets: [{ net: 'N1', widthMil: 6 }],
      options: { layers: [1], gridMil: 5, clearanceMil: 6, trackToPadMil: 4, trackToTrackMil: 5.5, useSafeSpacingMatrix: true },
    });
    assert.strictEqual(rDual.ok, true);
    assert.strictEqual(rDual.solved.length, 1, '双间距矩阵 trackToPadMil=4 应顺利穿过密脚通道');
  });

  // T14: sch_from_spec 网格对齐 + annotations[] + 空 dev.name 回退 + sch_probe_parts pin1Side
  await test('T14 P2 sch_from_spec 网格吸附/annotations[]/空dev.name容错 + sch_probe_parts pin1Side', async () => {
    const schCalls = { compAdd: [], wireAdd: [], flagAdd: [], labelAdd: [], rectAdd: [], textAdd: [] };
    const schEda = {
      sys_Timer: { setTimeoutTimer: (id, ms, fn) => fn() },
      dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'prj-s', friendlyName: 'SchTest' }) },
      dmt_Board: { getAllBoardsInfo: async () => [{ name: 'Board1', schematic: { uuid: 'sch-1' }, pcb: { uuid: 'pcb-1' } }] },
      dmt_Schematic: {
        getAllSchematicsInfo: async () => [{ uuid: 'sch-1', name: 'Schematic1' }],
        getAllSchematicPagesInfo: async () => [{ uuid: 'pg-1', name: 'P1', parentSchematicUuid: 'sch-1' }],
        getSchematicInfo: async () => ({ uuid: 'sch-1', name: 'Schematic1' }),
        getSchematicPageInfo: async () => ({ titleBlockData: { Width: { value: '1200' }, Height: { value: '800' } } }),
      },
      lib_Device: {
        getByLcscIds: async (id) => [{ uuid: 'dev-' + id, libraryUuid: 'lib-1', name: '', displayName: String(id), supplierId: String(id), symbol: { uuid: 'sym-1', libraryUuid: 'lib-1' } }],
        search: async (kw) => [{ uuid: 'dev-' + kw, libraryUuid: 'lib-1', name: '', displayName: kw, symbol: { uuid: 'sym-1', libraryUuid: 'lib-1' } }],
        searchByProperties: async () => [],
        get: async () => undefined,
      },
      lib_Symbol: {
        getGeometry: async () => ({
          uuid: 'sym-1',
          bodyBBox: { minX: -15, minY: -10, maxX: 15, maxY: 10 },
          fullBBox: { minX: -20, minY: -10, maxX: 20, maxY: 10 },
          pins: [
            { pinId: 'p1', pinNumber: '1', pinName: '1', x: -20, y: 0, side: 'left', rotation: 180, length: 5 },
            { pinId: 'p2', pinNumber: '2', pinName: '2', x: 20, y: 0, side: 'right', rotation: 0, length: 5 },
          ],
        }),
      },
      sch_SourcePrimitiveComponent: {
        add: async (p) => { schCalls.compAdd.push(p); return { ok: true, value: { primitiveId: 'c-' + p.designator, designator: p.designator } }; },
        get: async (p) => {
          const isR1 = p.primitiveId === 'c-R1' || p.designator === 'R1';
          return {
            ok: true,
            value: {
              primitiveId: isR1 ? 'c-R1' : 'c-R2',
              designator: isR1 ? 'R1' : 'R2',
              x: isR1 ? 300 : 500, y: 300, rotation: 0, mirror: false,
              pins: isR1
                ? [{ pinId: 'p1', pinNumber: '1', pinName: '1', x: 283, y: 304 }, { pinId: 'p2', pinNumber: '2', pinName: '2', x: 320, y: 300 }]
                : [{ pinId: 'p1', pinNumber: '1', pinName: '1', x: 480, y: 300 }, { pinId: 'p2', pinNumber: '2', pinName: '2', x: 520, y: 300 }],
            },
          };
        },
        addNetFlag: async (p) => { schCalls.flagAdd.push(p); return { ok: true, value: { primitiveId: 'fl-' + schCalls.flagAdd.length } }; },
        remove: async () => ({ ok: true }),
        removeNetFlag: async () => ({ ok: true }),
      },
      sch_SourcePin: {
        getGeometry: async (p) => ({
          ok: true,
          value: p.primitiveId === 'c-R1'
            ? [{ pinId: 'p1', pinNumber: '1', pinName: '1', x: 283, y: 304 }, { pinId: 'p2', pinNumber: '2', pinName: '2', x: 320, y: 300 }] // pin1 故意离格 (283,304)
            : [{ pinId: 'p1', pinNumber: '1', pinName: '1', x: 480, y: 300 }, { pinId: 'p2', pinNumber: '2', pinName: '2', x: 520, y: 300 }],
        }),
      },
      sch_SourcePrimitiveWire: {
        add: async (p) => { schCalls.wireAdd.push(p); return { ok: true, value: { primitiveId: 'w-' + schCalls.wireAdd.length } }; },
        remove: async () => ({ ok: true }),
      },
      sch_SourcePrimitiveAttribute: {
        addNetLabel: async (p) => { schCalls.labelAdd.push(p); return { ok: true, value: { primitiveId: 'lb-' + schCalls.labelAdd.length } }; },
        removeNetLabel: async () => ({ ok: true }),
      },
      sch_SourcePrimitiveRectangle: {
        add: async (p) => { schCalls.rectAdd.push(p); return { ok: true, value: { primitiveId: 'rc-' + schCalls.rectAdd.length } }; },
        remove: async () => ({ ok: true }),
      },
      sch_SourcePrimitiveText: {
        add: async (p) => { schCalls.textAdd.push(p); return { ok: true, value: { primitiveId: 'tx-' + schCalls.textAdd.length } }; },
        remove: async () => ({ ok: true }),
      },
    };
    const res = await runTool('sch_from_spec.js', schEda, {
      spec: {
        components: [
          { designator: 'R1', library: 'C25804', x: 300, y: 300 },
          { designator: 'R2', library: 'C25804', x: 500, y: 300 },
        ],
        nets: [{ name: '3V3', pins: ['R1.1', 'R2.1'] }],
        annotations: [
          { type: 'rect', x: 103, y: 107, width: 400, height: 250 },
          { type: 'text', x: 112, y: 344, text: '主控电源隔离区 24V→3.3V' },
        ],
      },
      options: { layout: 'explicit', verifyNetlist: false, geometryCheck: false, contractCheck: false, waitPersistMs: 1 },
    });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(schCalls.compAdd.every((c) => c.name && c.name.length > 0), '空 dev.name 必须回退非空值');
    assert.strictEqual(schCalls.flagAdd.length, 2);
    for (const fl of schCalls.flagAdd) {
      assert.strictEqual(fl.x % 10, 0, 'NetFlag X 必须吸附 10 网格，实际 ' + fl.x);
      assert.strictEqual(fl.y % 10, 0, 'NetFlag Y 必须吸附 10 网格，实际 ' + fl.y);
    }
    assert.strictEqual(schCalls.rectAdd.length, 1);
    assert.strictEqual(schCalls.textAdd.length, 1);
    assert.strictEqual(schCalls.textAdd[0].text, '主控电源隔离区 24V→3.3V');
    assert.strictEqual(schCalls.textAdd[0].x % 10, 0, 'Annotation 坐标自动网格对齐');
  });

  // T15: pcb_place allowEdgeOverhang + pcb_diffpair protocol 自定义规则配置另存
  await test('T15 P2 pcb_place allowEdgeOverhang + pcb_diffpair 协议公差克隆自定义规则', async () => {
    const edaPlace = makeBasePcbEda({
      boardBox: { minX: 0, minY: 0, maxX: 1200, maxY: 1000 },
      comps: [
        { id: 'j1', designator: 'J1', footprint: 'USB-C-16P', x: 20, y: 500, w: 120, h: 160 }, // 左缘 -40 合法外探 40mil
        { id: 'u1', designator: 'U1', footprint: 'QFP-48', x: 600, y: 500, w: 180, h: 180 },
      ],
      padsByComp: {
        j1: [{ id: 'j1p1', number: '1', net: 'SIG1', layer: 1, x: 50, y: 500, w: 20, h: 20 }],
        u1: [{ id: 'u1p1', number: '1', net: 'SIG1', layer: 1, x: 530, y: 500, w: 20, h: 20 }],
      },
    });
    const rPlace = await runTool('pcb_place.js', edaPlace, {
      fixed: ['J1'],
      allowEdgeOverhang: true,
      edgeOverhangMaxMil: 80,
      dryRun: true,
    });
    assert.strictEqual(rPlace.ok, true, rPlace.message);
    assert.strictEqual((rPlace.data.outOfBounds || []).length, 0, 'allowEdgeOverhang=true 下板边 USB-C 合法外探不应判越界');

    const edaDp = makeBasePcbEda({
      nets: ['USB_DP', 'USB_DM', 'GND'],
      defaultConfigReadOnly: true,
    });
    const rDp = await runTool('pcb_diffpair.js', edaDp, {
      pairs: [{ name: 'USB_FS', p: 'USB_DP', n: 'USB_DM' }],
      protocol: 'usb-fs',
      save: false,
    });
    assert.strictEqual(rDp.ok, true, rDp.message);
    assert.ok(edaDp.calls.saveRuleConfig.some((s) => s.name !== 'default'), '系统默认配置只读时应另存自定义配置');
    assert.ok(edaDp.calls.overwriteRuleConfig.length >= 1, '另存后应切换激活自定义规则配置');
  });

  // T16: pcb_review 4层内层扇出/小电流支路降级 + L8 豁免 + skill_doctor Windows Python 回退
  await test('T16 P3 pcb_review 4层planeFanout与lowCurrentBranch降级+L8豁免 + skill_doctor Python回退', async () => {
    const profile4 = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules/design-profile-4layer.json'), 'utf8'));
    const l8Pads = Array.from({ length: 14 }, (_, i) => ({ id: 'l8p' + i, number: String(i + 1), net: 'ETH_' + i, layer: 12, x: 1100 + i * 20, y: 300, w: 24, h: 24, hole: 14 }));
    const edaRev = makeBasePcbEda({
      nets: ['3V3', '5V', '24V_VIN', 'GND'],
      comps: [
        { id: 'c1', designator: 'C1', x: 300, y: 400, w: 60, h: 30 },
        { id: 'r1', designator: 'R1', x: 500, y: 600, w: 60, h: 30 },
        { id: 'u1', designator: 'U1', x: 700, y: 700, w: 120, h: 120 },
        { id: 'l8', designator: 'L8', footprint: 'RJ45-JACK', x: 1230, y: 300, w: 320, h: 120 },
      ],
      padsByComp: {
        c1: [{ id: 'c1p1', number: '1', net: '3V3', layer: 1, x: 300, y: 400, w: 24, h: 30 }, { id: 'c1p2', number: '2', net: 'GND', layer: 1, x: 340, y: 400, w: 24, h: 30 }],
        r1: [{ id: 'r1p1', number: '1', net: '24V_VIN', layer: 1, x: 500, y: 600, w: 24, h: 30 }, { id: 'r1p2', number: '2', net: 'GND', layer: 1, x: 540, y: 600, w: 24, h: 30 }],
        u1: [{ id: 'u1p1', number: '1', net: '5V', layer: 1, x: 700, y: 700, w: 24, h: 30 }, { id: 'u1p2', number: '2', net: 'GND', layer: 1, x: 740, y: 700, w: 24, h: 30 }],
        l8: l8Pads,
      },
      pours: [
        { getState_Layer: () => 15, getState_Net: () => 'GND' },
        { getState_Layer: () => 16, getState_Net: () => '3V3' },
      ],
      vias: [
        { id: 'v3v3', net: '3V3', x: 300, y: 450, hole: 12, dia: 20 },
      ],
      lines: [
        // 3V3: 4层内层铺铜短扇出 (50mil, 10mil宽 -> 降级 planeFanout warning)
        { id: 'l_3v3', net: '3V3', layer: 1, x1: 300, y1: 400, x2: 300, y2: 450, width: 10 },
        // 24V_VIN: 2脚电阻小电流支路 (80mil, 10mil宽 -> 降级 lowCurrentBranch warning)
        { id: 'l_24v', net: '24V_VIN', layer: 1, x1: 500, y1: 600, x2: 500, y2: 680, width: 10 },
        // 5V: 无内层铺铜且连接 IC 的 200mil 细干线 (8mil宽 -> 仍保持 error!)
        { id: 'l_5v', net: '5V', layer: 1, x1: 700, y1: 700, x2: 900, y2: 700, width: 8 },
        // 穿过 L8 RJ45 下方的线不应误报 keepout error
        { id: 'l_eth', net: 'SIG1', layer: 1, x1: 1150, y1: 300, x2: 1280, y2: 300, width: 6 },
      ],
    });
    const rev = await runTool('pcb_review.js', edaRev, {
      checks: ['traceWidth', 'keepout'], profile: profile4,
    });
    assert.strictEqual(rev.ok, true, rev.message);
    const f3v3 = rev.data.findings.find((f) => f.category === 'traceWidth' && f.net === '3V3');
    const f24v = rev.data.findings.find((f) => f.category === 'traceWidth' && f.net === '24V_VIN');
    const f5v = rev.data.findings.find((f) => f.category === 'traceWidth' && f.net === '5V');
    const fl8 = rev.data.findings.find((f) => f.category === 'keepout' && f.component === 'L8');
    assert.ok(f3v3 && f3v3.severity === 'warning' && f3v3.subType === 'planeFanout', '4层内层铺铜短扇出应降级为 planeFanout warning: ' + JSON.stringify(f3v3));
    assert.ok(f24v && f24v.severity === 'warning' && f24v.subType === 'lowCurrentBranch', '2脚电阻支路应降级为 lowCurrentBranch warning: ' + JSON.stringify(f24v));
    assert.ok(f5v && f5v.severity === 'error', '真正过细的 5V 长干线仍须报 error: ' + JSON.stringify(f5v));
    assert.ok(!fl8, '14-pin RJ45 L8 不应误报 keepout error');

    // skill_doctor WindowsApps Store 占位回退探测真实 Python
    const pyRes = doctor.checkPython({
      candidates: [
        { name: 'python', path: 'C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe', source: 'PATH' },
        { name: 'python', path: 'D:\\Python312\\python.exe', source: 'common-dir' },
      ],
      runSafe: (exe, args) => {
        if (args.includes('--version')) return { ok: true, stdout: 'Python 3.12.10', stderr: '' };
        return { ok: true, stdout: '0 0', stderr: '' };
      },
    });
    assert.strictEqual(pyRes.available, true);
    assert.strictEqual(pyRes.version, '3.12.10');
    assert.strictEqual(pyRes.storeStubInPath, true);
    assert.strictEqual(pyRes.source, 'common-dir');
  });

  if (process.exitCode) {
    console.error('SOME V6.0 TESTS FAILED');
  } else {
    console.log('\nALL ' + passed + ' V6.0 FINAL RELEASE TESTS PASSED');
  }
})();
