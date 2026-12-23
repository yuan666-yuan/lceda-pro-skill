#!/usr/bin/env node
// lceda-pro skill / v58_gnd_island.mock.js (stage 6)
// 全离线：官方 API mock；不启动 EDA、不调用自动布线。
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const JS = path.join(ROOT, 'scripts/js');
const { buildGroundGraph, normalizeRatline } = require(path.join(ROOT, 'scripts/lib/gnd_island.js'));
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function runStitch(eda, args) {
  const code = fs.readFileSync(path.join(JS, 'pcb_stitch.js'), 'utf8');
  return await new AsyncFunction('eda', '__CLI__', code)(eda, { args: args || {} });
}

function pad(id, designator, number, net, x, y, w, h, layer) {
  return { id, designator, number: String(number), net, x, y, w: w || 20, h: h || 20, layer: layer || 1 };
}
function rat(id, net, startId, endId, x1, y1, x2, y2, length) {
  return { id, net, startId, endId, start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, length };
}

function makeMock(options) {
  const o = options || {};
  const pads = (o.pads || []).slice();
  const vias = (o.vias || []).slice();
  const lines = (o.lines || []).slice();
  const nets = o.nets || ['GND', 'SIG'];
  const calls = { viaCreate: [], lineCreate: [], viaDelete: [], lineDelete: [], save: 0, rebuild: 0, ratReads: 0 };
  let seq = 1;
  const designators = Array.from(new Set(pads.map((p) => p.designator)));
  const comps = designators.map((designator) => {
    const own = pads.filter((p) => p.designator === designator);
    return { id: 'comp-' + designator, designator,
      x: own.reduce((s, p) => s + p.x, 0) / own.length,
      y: own.reduce((s, p) => s + p.y, 0) / own.length };
  });
  const wrapPad = (p) => ({
    getState_PrimitiveId: () => p.id,
    getState_PadNumber: () => p.number,
    getState_Net: () => p.net,
    getState_X: () => p.x,
    getState_Y: () => p.y,
    getState_Layer: () => p.layer,
    getState_Hole: () => 0,
    getState_Pad: () => ({ width: p.w, height: p.h, layerIds: [p.layer], bbox: { minX: p.x - p.w / 2, maxX: p.x + p.w / 2, minY: p.y - p.h / 2, maxY: p.y + p.h / 2 } }),
  });
  const wrapVia = (v) => ({
    getState_PrimitiveId: () => v.id,
    getState_Net: () => v.net,
    getState_X: () => v.x,
    getState_Y: () => v.y,
    getState_HoleDiameter: () => v.hole || 12,
    getState_Diameter: () => v.diameter || 20,
    getState_ViaType: () => 0,
  });
  const wrapLine = (l) => ({
    getState_PrimitiveId: () => l.id,
    getState_Net: () => l.net,
    getState_Layer: () => l.layer,
    getState_StartX: () => l.x1,
    getState_StartY: () => l.y1,
    getState_EndX: () => l.x2,
    getState_EndY: () => l.y2,
    getState_LineWidth: () => l.width,
  });
  const pcbDocument = {
    beginCommandGroup: async () => ({ groupId: 'gnd-group' }),
    commitCommandGroup: async () => true,
    rollbackCommandGroup: async () => true,
    getRatlines: async () => {
      calls.ratReads += 1;
      const items = calls.ratReads === 1 || o.afterRats === undefined ? (o.rats || []) : o.afterRats;
      return { items: items.slice(), hasMore: false, nextCursor: null };
    },
    save: async () => { calls.save += 1; return true; },
    autoRouting: async () => { throw new Error('FORBIDDEN_AUTO_ROUTING'); },
    startAutoRouting: async () => { throw new Error('FORBIDDEN_AUTO_ROUTING'); },
  };
  if (o.noRatApi) delete pcbDocument.getRatlines;
  const eda = {
    calls, state: { pads, vias, lines },
    sys_Timer: { setTimeoutTimer: (n, ms, cb) => setImmediate(cb) },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p-gnd', friendlyName: 'GndIslandMock' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B1', pcb: { uuid: 'pcb-gnd' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab-gnd', activateDocument: async () => true },
    pcb_Net: { getAllNetsName: async () => nets },
    pcb_Drc: { getCurrentRuleConfiguration: async () => ({}), getAllDifferentialPairs: async () => [] },
    pcb_Document: pcbDocument,
    pcb_Primitive: {
      findPrimitives: async () => ({ items: [{ primitiveId: 'outline' }] }),
      getPrimitivesBBox: async (ids) => {
        if (ids.includes('outline')) return { minX: 0, minY: 0, maxX: 1200, maxY: 1000 };
        const c = comps.find((x) => ids.includes(x.id));
        if (!c) return null;
        const own = pads.filter((p) => p.designator === c.designator);
        return { minX: Math.min(...own.map((p) => p.x)) - 30, maxX: Math.max(...own.map((p) => p.x)) + 30,
          minY: Math.min(...own.map((p) => p.y)) - 30, maxY: Math.max(...own.map((p) => p.y)) + 30 };
      },
    },
    pcb_PrimitiveComponent: {
      getAll: async () => comps.map((c) => ({
        getState_PrimitiveId: () => c.id, getState_Designator: () => c.designator,
        getState_X: () => c.x, getState_Y: () => c.y, getState_Layer: () => 1,
      })),
      getAllPinsByPrimitiveId: async (cid) => {
        const c = comps.find((x) => x.id === cid);
        return c ? pads.filter((p) => p.designator === c.designator).map(wrapPad) : [];
      },
    },
    pcb_PrimitiveLine: {
      getAll: async () => lines.map(wrapLine),
      create: async (net, layer, x1, y1, x2, y2, width) => {
        const l = { id: 'line-new-' + seq++, net, layer, x1, y1, x2, y2, width };
        lines.push(l); calls.lineCreate.push(l); return wrapLine(l);
      },
      delete: async (ids) => {
        calls.lineDelete.push(...ids);
        for (const id of ids) { const i = lines.findIndex((l) => l.id === id); if (i >= 0) lines.splice(i, 1); }
        return true;
      },
    },
    pcb_PrimitiveVia: {
      getAll: async () => vias.map(wrapVia),
      create: async (net, x, y, hole, diameter) => {
        const v = { id: 'via-new-' + seq++, net, x, y, hole, diameter };
        vias.push(v); calls.viaCreate.push(v); return wrapVia(v);
      },
      delete: async (ids) => {
        calls.viaDelete.push(...ids);
        for (const id of ids) { const i = vias.findIndex((v) => v.id === id); if (i >= 0) vias.splice(i, 1); }
        return true;
      },
    },
    pcb_PrimitivePolyline: { getAll: async () => [] },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitivePour: { rebuildAllCopperRegions: async () => { calls.rebuild += 1; return []; } },
  };
  return eda;
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log('ok - ' + name);
}

(async () => {
  await test('GND闭环: 有飞线且projectedAfter不改善则不创建不保存', async () => {
    const eda = makeMock({
      pads: [pad('p7', 'U1', 7, 'GND', 300, 300)],
      vias: [{ id: 'clk-via', net: 'CLK', x: 600, y: 500 }],
      nets: ['GND', 'CLK'],
      rats: [rat('r1', 'GND', 'p7', 'pour-a', 300, 300, 700, 300)],
    });
    const res = await runStitch(eda, { modes: ['returnVia'] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'GROUND_LOOP_NO_PROJECTED_IMPROVEMENT');
    assert.strictEqual(res.data.groundLoop.projectedAfter.total, res.data.groundLoop.before.total);
    assert.strictEqual(eda.calls.viaCreate.length, 0);
    assert.strictEqual(eda.calls.lineCreate.length, 0);
    assert.strictEqual(eda.calls.save, 0);
  });

  await test('GND闭环: islandRecovery孤岛焊盘局部via与45度短桩改善后保存', async () => {
    const r = rat('r1', 'GND', 'p7', 'pour-a', 300, 300, 700, 300);
    const eda = makeMock({ pads: [pad('p7', 'U1', 7, 'GND', 300, 300)], rats: [r], afterRats: [] });
    const res = await runStitch(eda, { modes: ['islandRecovery'] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.counts.byMode.islandRecovery, 1);
    assert.strictEqual(eda.calls.lineCreate.length, 1);
    assert.strictEqual(res.data.groundLoop.before.total, 1);
    assert.strictEqual(res.data.groundLoop.projectedAfter.total, 0);
    assert.strictEqual(res.data.groundLoop.after.total, 0);
    assert.strictEqual(res.data.groundLoop.improved, true);
    assert.strictEqual(res.data.groundLoop.unresolved.length, 0);
    assert.strictEqual(eda.calls.save, 1);
    const st = eda.calls.lineCreate[0];
    const angle = Math.abs(Math.atan2(st.y2 - st.y1, st.x2 - st.x1) * 180 / Math.PI) % 90;
    assert.ok(Math.abs(angle) < 1e-6 || Math.abs(angle - 45) < 1e-6, '短桩必须为0/45/90/135度');
  });

  await test('GND闭环: QFP同器件三个GND脚逐个独立逃逸', async () => {
    const pads = [pad('q7', 'U2', 7, 'GND', 300, 300), pad('q8', 'U2', 8, 'GND', 300, 350), pad('q9', 'U2', 9, 'GND', 300, 400)];
    const rats = pads.map((p, i) => rat('qr' + i, 'GND', p.id, 'anchor' + i, p.x, p.y, 800, p.y));
    const eda = makeMock({ pads, rats, afterRats: [rats[2]] });
    const res = await runStitch(eda, { modes: ['islandRecovery'] });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(eda.calls.viaCreate.length, 3);
    assert.strictEqual(new Set(res.data.vias.map((v) => v.targetPadId)).size, 3);
    assert.deepStrictEqual(res.data.vias.map((v) => v.targetNode).sort(), ['U2.7', 'U2.8', 'U2.9']);
    assert.strictEqual(res.data.groundLoop.after.total, 1);
    assert.strictEqual(res.data.groundLoop.improved, true);
  });

  await test('GND闭环: 未闭环逐节点报告designator.pad/net/startId/endId/原因', async () => {
    const pads = [pad('p1', 'U3', 1, 'GND', 250, 300), pad('p2', 'U3', 2, 'GND', 350, 300)];
    const rats = pads.map((p, i) => rat('open' + i, 'GND', p.id, 'anchor' + i, p.x, p.y, 800, p.y));
    const eda = makeMock({ pads, rats });
    const res = await runStitch(eda, { modes: ['returnVia'], dryRun: true });
    assert.strictEqual(res.data.groundLoop.unresolved.length, 2);
    for (const [i, u] of res.data.groundLoop.unresolved.entries()) {
      assert.strictEqual(u.node, 'U3.' + (i + 1));
      assert.strictEqual(u.designator, 'U3');
      assert.strictEqual(u.pad, String(i + 1));
      assert.strictEqual(u.net, 'GND');
      assert.strictEqual(u.startId, pads[i].id);
      assert.strictEqual(u.endId, 'anchor' + i);
      assert.ok(u.reason);
    }
    assert.ok(res.data.groundLoop.islands.length >= 2);
  });

  await test('GND闭环: via-in-pad默认关闭且显式允许仅最后手段并标DFM', async () => {
    const r = rat('r1', 'GND', 'p7', 'anchor', 300, 300, 800, 300);
    const normal = makeMock({ pads: [pad('p7', 'U1', 7, 'GND', 300, 300)], rats: [r], afterRats: [] });
    const normalRes = await runStitch(normal, { modes: ['islandRecovery'], dryRun: true });
    assert.strictEqual(normalRes.data.vias[0].viaInPad, false);
    assert.ok(Math.hypot(normalRes.data.vias[0].x - 300, normalRes.data.vias[0].y - 300) > 0);

    const blocked = [pad('p7', 'U1', 7, 'GND', 300, 300)];
    let n = 0;
    for (const radius of [24, 34, 42]) {
      for (let deg = 0; deg < 360; deg += 45) {
        const a = deg * Math.PI / 180;
        blocked.push(pad('block' + n, 'B' + n, 1, 'SIG', 300 + Math.cos(a) * radius, 300 + Math.sin(a) * radius, 1, 1));
        n += 1;
      }
    }
    const explicit = makeMock({ pads: blocked, rats: [r], afterRats: [] });
    const res = await runStitch(explicit, { modes: ['islandRecovery'], allowViaInPad: true });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.vias.length, 1);
    assert.strictEqual(res.data.vias[0].viaInPad, true);
    assert.ok(res.data.vias[0].dfmCost.includes('板厂确认'));
    assert.ok(res.data.vias[0].warning.includes('树脂'));
    assert.strictEqual(explicit.calls.lineCreate.length, 0, '盘中孔不创建零长度短桩');
  });

  await test('GND闭环: 零长度幽灵过滤且requiresReopen不冒充真实飞线', async () => {
    const real = rat('real', 'GND', 'p7', 'anchor', 300, 300, 800, 300);
    const ghost = rat('ghost', 'GND', 'p7', 'p7', 300, 300, 300, 300, 0);
    const eda = makeMock({ pads: [pad('p7', 'U1', 7, 'GND', 300, 300)], rats: [real, ghost], afterRats: [] });
    const res = await runStitch(eda, { modes: ['islandRecovery'] });
    assert.strictEqual(res.data.groundLoop.before.total, 1);
    assert.strictEqual(res.data.groundLoop.before.rawTotal, 2);
    assert.strictEqual(res.data.groundLoop.before.ghostCount, 1);
    assert.strictEqual(res.data.groundLoop.requiresReopen, true);
    assert.strictEqual(res.data.groundLoop.improved, true);
  });

  await test('GND闭环: GND/PGND/AGND严格隔离禁止跨地逃逸', async () => {
    const pads = [pad('g1', 'U1', 1, 'GND', 300, 300), pad('p1', 'U1', 2, 'PGND', 350, 300), pad('a1', 'U1', 3, 'AGND', 400, 300)];
    const rats = [rat('gnd-r', 'GND', 'g1', 'anchor', 300, 300, 800, 300), rat('pgnd-r', 'PGND', 'p1', 'p-anchor', 350, 300, 850, 300)];
    const eda = makeMock({ pads, nets: ['GND', 'PGND', 'AGND'], rats, afterRats: [rats[1]] });
    const res = await runStitch(eda, { modes: ['islandRecovery'] });
    assert.strictEqual(res.ok, true, res.message);
    assert.ok(eda.calls.viaCreate.every((v) => v.net === 'GND'));
    assert.ok(eda.calls.lineCreate.every((l) => l.net === 'GND'));
    assert.ok(res.data.vias.every((v) => v.targetNode === 'U1.1'));
    assert.strictEqual(res.data.groundLoop.before.netTotal, 1);
    assert.strictEqual(res.data.groundLoop.after.netTotal, 0);
  });

  await test('GND闭环: 实际无改善用官方delete回滚本批via和stub并回读不保存', async () => {
    const r = rat('r1', 'GND', 'p7', 'anchor', 300, 300, 800, 300);
    const eda = makeMock({ pads: [pad('p7', 'U1', 7, 'GND', 300, 300)], rats: [r] });
    const res = await runStitch(eda, { modes: ['islandRecovery'] });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'GROUND_LOOP_NOT_IMPROVED');
    assert.strictEqual(res.outcome, 'failure');
    assert.strictEqual(res.data.groundLoop.improved, false);
    assert.strictEqual(eda.calls.viaCreate.length, 1);
    assert.strictEqual(eda.calls.lineCreate.length, 1);
    assert.deepStrictEqual(eda.calls.viaDelete, [eda.calls.viaCreate[0].id]);
    assert.deepStrictEqual(eda.calls.lineDelete, [eda.calls.lineCreate[0].id]);
    assert.strictEqual(res.data.rollback.readback.passed, true);
    assert.strictEqual(eda.state.vias.length, 0);
    assert.strictEqual(eda.state.lines.length, 0);
    assert.strictEqual(eda.calls.save, 0);
  });

  await test('GND闭环: 旧mock无飞线数据标UNMEASURED且不声称改善', async () => {
    const eda = makeMock({ pads: [pad('p7', 'U1', 7, 'GND', 300, 300)], noRatApi: true });
    const res = await runStitch(eda, { modes: ['gndPadVia'], save: false });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(res.data.groundLoop.before.status, 'UNMEASURED');
    assert.strictEqual(res.data.groundLoop.after.status, 'UNMEASURED');
    assert.strictEqual(res.data.groundLoop.projectedAfter.status, 'UNMEASURED');
    assert.strictEqual(res.data.groundLoop.improved, null);
    assert.strictEqual(eda.calls.viaCreate.length, 1);
  });

  await test('GND闭环: JTAG/SWD默认低速排除且netClass可显式覆盖', async () => {
    const vias = [{ id: 'sw', net: 'SWCLK', x: 400, y: 400 }, { id: 'jt', net: 'JTCK', x: 600, y: 400 }, { id: 'clk', net: 'CLK', x: 800, y: 400 }];
    const normal = makeMock({ vias, nets: ['GND', 'SWCLK', 'JTCK', 'CLK'] });
    const res = await runStitch(normal, { modes: ['returnVia'], maxVias: 10, save: false });
    assert.strictEqual(res.data.counts.highSpeedViasChecked, 1);
    assert.strictEqual(res.data.counts.byMode.returnVia, 1);
    const manual = makeMock({ vias, nets: ['GND', 'SWCLK', 'JTCK', 'CLK'] });
    const overridden = await runStitch(manual, { modes: ['returnVia'], maxVias: 10, save: false,
      netClass: { highSpeed: ['^SWCLK$', '^JTCK$'], lowSpeed: ['^CLK$'] } });
    assert.strictEqual(overridden.data.counts.highSpeedViasChecked, 2);
    assert.strictEqual(overridden.data.counts.byMode.returnVia, 2);
  });

  await test('GND闭环: helper不伪造null坐标且不吸收空网过孔', async () => {
    assert.strictEqual(normalizeRatline({ start: { x: null, y: 2 }, end: { x: 3, y: 4 } }).start, null);
    const graph = buildGroundGraph({ net: 'GND', pads: [], lines: [], ratlines: [], vias: [{ id: 'nonet', net: '', x: 1, y: 2 }] });
    assert.strictEqual(graph.nodes.length, 0);
    assert.strictEqual(graph.islands.length, 0);
  });

  console.log('ALL ' + passed + ' V5.8 GND ISLAND TESTS PASSED');
})().catch((e) => {
  console.error('FAIL:', e && e.stack ? e.stack : e);
  process.exit(1);
});
