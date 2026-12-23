// v5.8 P1-2 DRC 已核实映射与 unmapped 证据边界；离线 mock。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const body = fs.readFileSync(path.join(__dirname, '..', 'js', 'pcb_board_setup.js'), 'utf8');
const tool = new Function('eda', '__CLI__', 'return (async()=>{' + body + '})()');
let passed = 0;
async function test(name, fn) { await fn(); passed += 1; console.log('ok - ' + name); }
function config() {
  return { config: { Physics: {
    Track: { copperThickness1oz: { unit: 'mm', form: { data: { 1: { minValue: 0.127 } } } } },
    'Via Size': { viaSize: { unit: 'mm', form: { viaInnerdiameterMin: 0.3, viaOuterdiameterMin: 0.5 } } },
  }, CustomUnverified: { differentialWidth: 99, netClassClearance: 99 } } };
}
function makeEda(mutate) {
  const st = { config: config(), overwrite: 0, save: 0 };
  const eda = {
    _state: st,
    sys_Timer: { setTimeoutTimer(n, ms, cb) { setImmediate(cb); } },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: 'p' }) },
    dmt_Board: { getAllBoardsInfo: async () => [{ name: 'B', pcb: { uuid: 'pcb' } }] },
    dmt_EditorControl: { openDocument: async () => 'tab', activateDocument: async () => true },
    pcb_Document: { save: async () => { st.save += 1; return true; } },
    pcb_Layer: { getStackup: async () => null },
    pcb_Drc: {
      getCurrentRuleConfiguration: async () => JSON.parse(JSON.stringify(st.config)),
      overwriteCurrentRuleConfiguration: async (next) => {
        st.overwrite += 1;
        if (mutate) st.config = JSON.parse(JSON.stringify(next));
        return true;
      },
    },
    pcb_Primitive: { findPrimitives: async () => ({ items: [], hasMore: false }), getPrimitivesBBox: async () => null },
    pcb_PrimitiveComponent: { getAll: async () => [], getAllPinsByPrimitiveId: async () => [] },
    pcb_PrimitivePolyline: { getAll: async () => [] },
    pcb_PrimitiveRegion: { getAll: async () => [] },
    pcb_PrimitivePour: { getAll: async () => [] },
  };
  return eda;
}
const stackup = { code: 'JLC-2L-1.6MM', layers: 2, outerCuOz: 1, innerCuOz: 0, totalThickness: 1.6, prepregHmil: 59, er: 4.5 };
(async () => {
  await test('dryRun 零写且差分/净距/网络类 unmappedDetails 全部 UNMEASURED', async () => {
    const eda = makeEda(true);
    const res = await tool(eda, { args: { stackup, includeKeepout: false } });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(eda._state.overwrite, 0);
    assert.strictEqual(eda._state.config.config.CustomUnverified.differentialWidth, 99);
    const details = res.data.drcWrite.unmappedDetails;
    assert.strictEqual(details.length, 5);
    assert.ok(details.every((x) => x.status === 'UNMEASURED' && /getCurrentRuleConfiguration/.test(x.missingEvidence)));
    assert.deepStrictEqual(res.data.drcWrite.stages, { plan: 'PASS', write: 'NOT_REQUESTED', readback: 'NOT_REQUESTED' });
  });
  await test('Track/Via 已核实字段写入并回读一致', async () => {
    const eda = makeEda(true);
    const res = await tool(eda, { args: { stackup, includeKeepout: false, dryRun: false, confirmed: true } });
    assert.strictEqual(res.ok, true, res.message);
    assert.strictEqual(eda._state.overwrite, 1);
    assert.strictEqual(res.data.drcWrite.readbackStatus, 'MOCK_READBACK_MEASURED');
    assert.deepStrictEqual(res.data.drcWrite.stages, { plan: 'PASS', write: 'PASS', readback: 'PASS' });
    assert.strictEqual(eda._state.config.config.CustomUnverified.differentialWidth, 99, '未核实字段不得猜写');
    assert.ok(res.data.drcWrite.concreteChanges.every((c) => /Track|Via Size/.test(c.path)));
  });
  await test('回读不一致明确失败，不伪报写入成功', async () => {
    const eda = makeEda(false);
    const res = await tool(eda, { args: { stackup, includeKeepout: false, dryRun: false, confirmed: true } });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'DRC_WRITE_UNCONFIRMED');
    assert.ok(res.data.drcWrite.readbackErrors.length > 0);
    assert.strictEqual(res.data.drcWrite.stages.readback, 'FAIL');
  });
  await test('缺少已核实配置路径时不调用 overwrite', async () => {
    const eda = makeEda(true); eda._state.config = { config: {} };
    const res = await tool(eda, { args: { stackup, includeKeepout: false, dryRun: false, confirmed: true } });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'DRC_WRITE_UNCONFIRMED');
    assert.strictEqual(eda._state.overwrite, 0);
  });
  await test('旧 unmapped 字符串数组保留且 plannedWrites 不改语义', async () => {
    const eda = makeEda(true);
    const res = await tool(eda, { args: { stackup, includeKeepout: false } });
    assert.ok(Array.isArray(res.data.drcWrite.unmapped));
    assert.ok(res.data.drcWrite.unmapped[0].includes('netClassWidth'));
    const fields = res.data.drcWrite.plannedWrites.map((x) => x.field);
    assert.ok(fields.includes('singleEndedWidthMil') && fields.includes('via.holeMil'));
  });
  await test('v57 旧板框与 DRC 回归套件保持 21/21', async () => {
    const { spawnSync } = require('child_process');
    const r = spawnSync(process.execPath, ['scripts/test/v57_board_setup.mock.js'], { cwd: path.resolve(__dirname, '..', '..'), encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(/ALL 21 V5\.7 BOARD SETUP TESTS PASSED/.test(r.stdout));
  });
  console.log('ALL ' + passed + ' V5.8 DRC WRITE MAP TESTS PASSED (MOCK ONLY)');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
