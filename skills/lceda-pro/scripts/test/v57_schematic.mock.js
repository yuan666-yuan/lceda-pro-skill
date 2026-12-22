// v57_schematic.mock.js — v5.7 原理图零碰撞门禁 / Bento-lite / PinMux / 电源启发式离线回归
// 零依赖；复用 sch_from_spec.mock.js 的 Source API mock 定义，但不执行其旧测试。
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..', '..');
const { validateDraft } = require(path.join(ROOT, 'scripts', 'js', 'spec_draft_validate.js'));
const baselineFile = path.join(__dirname, 'sch_from_spec.mock.js');
const baseline = fs.readFileSync(baselineFile, 'utf8');
const prefix = baseline.slice(0, baseline.indexOf('const spec = {'));
const harness = new Function('require', '__dirname', prefix + '\nreturn { run, makeEda, isOrthogonalLine };')(require, __dirname);
const run = harness.run;
const makeEda = harness.makeEda;

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok - ' + name);
  } catch (e) {
    console.error('FAIL - ' + name + ': ' + (e && e.stack || e));
    process.exitCode = 1;
  }
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function fourPartSpec() {
  return {
    components: [
      { designator: 'U1', library: 'C2040', value: 'MCU8' },
      { designator: 'R1', library: 'C25744', value: '10k' },
      { designator: 'C1', library: 'C14663', value: '100nF' },
      { designator: 'C2', library: 'C14663', value: '100nF' },
    ],
    nets: [
      { net: 'GND', pins: ['U1.4', 'U1.8', 'C1.2', 'C2.2'] },
      { net: 'VCC_3V3', pins: ['U1.3', 'C1.1', 'C2.1'] },
      { net: 'SIG_A', pins: ['U1.1', 'R1.1'] },
      { net: 'SIG_B', pins: ['U1.2', 'R1.2'] },
    ],
  };
}
function overlapSpec(strict) {
  return {
    spec: {
      components: [
        { designator: 'R1', library: 'C25744', value: '10k', x: 300, y: 400 },
        { designator: 'R2', library: 'C25744', value: '10k', x: 300, y: 400 },
      ],
      nets: [{ net: 'SIG', pins: ['R1.1', 'R2.1'] }],
    },
    layout: 'explicit',
    collisionGate: strict ? 'error' : undefined,
    options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } },
  };
}
function addBlockApis(eda, state) {
  state.blockRects = [];
  state.blockTexts = [];
  eda.sch_SourcePrimitiveRectangle = {
    add: async (o) => {
      const primitiveId = 'rect-' + (state.blockRects.length + 1);
      state.blockRects.push(Object.assign({ primitiveId }, o));
      return { ok: true, value: { primitiveId } };
    },
    remove: async (o) => {
      state.blockRects = state.blockRects.filter((r) => r.primitiveId !== o.primitiveId);
      return { ok: true, value: {} };
    },
  };
  eda.sch_SourcePrimitiveText = {
    add: async (o) => {
      const primitiveId = 'text-' + (state.blockTexts.length + 1);
      state.blockTexts.push(Object.assign({ primitiveId }, o));
      return { ok: true, value: { primitiveId } };
    },
    remove: async (o) => {
      state.blockTexts = state.blockTexts.filter((t) => t.primitiveId !== o.primitiveId);
      return { ok: true, value: {} };
    },
  };
}

(async () => {
  await test('3.1 #01 explicit 严格 error：器件重叠列出对象对和 bbox 坐标且零写入', async () => {
    const { eda, state } = makeEda();
    const r = await run(eda, { args: overlapSpec(true) });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'COLLISION_GATE');
    assert.strictEqual(state.comps.size, 0, '预写门禁失败不得放器件');
    const hit = r.data.collisionReport.errors.find((e) => e.type === 'component-overlap');
    assert.ok(hit, JSON.stringify(r.data.collisionReport));
    assert.deepStrictEqual(hit.objects, ['R1', 'R2']);
    assert.strictEqual(hit.coordinates.a.minX, 260);
    assert.strictEqual(hit.coordinates.b.maxY, 410);
    assert.ok(r.data.collisionReport.counts.errors >= 1);
  });

  await test('3.1 #02 explicit 默认只 warn：保留用户坐标并返回降级清单', async () => {
    const { eda, state } = makeEda();
    const r = await run(eda, { args: overlapSpec(false) });
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(state.comps.size, 2);
    assert.strictEqual(r.data.collisionReport.errors.length, 0);
    const hit = r.data.collisionReport.warnings.find((e) => e.type === 'component-overlap');
    assert.ok(hit && hit.demotedFromError);
    assert.strictEqual(r.data.collisionReport.effectiveGate, 'warn');
  });

  await test('3.1 #03 导线穿异网/未连接引脚默认 error，报告引脚坐标', async () => {
    const { eda, state } = makeEda();
    const spec = {
      components: [
        { designator: 'R1', library: 'C25744', x: 300, y: 400 },
        { designator: 'R2', library: 'C25744', x: 300, y: 400 },
        { designator: 'R3', library: 'C25744', x: 650, y: 400 },
      ],
      nets: [{ net: 'SIG', pins: ['R1.2', 'R3.1'] }],
    };
    const r = await run(eda, { args: { spec, layout: 'explicit', collisionGate: 'error', options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } } } });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'COLLISION_GATE');
    const hit = r.data.collisionReport.errors.find((e) => e.type === 'wire-foreign-pin');
    assert.ok(hit, JSON.stringify(r.data.collisionReport.errors));
    assert.ok(hit.objects.some((o) => /^R2\./.test(o)));
    assert.ok(hit.coordinates.pin && Number.isFinite(hit.coordinates.pin.x));
    assert.strictEqual(state.wires.length, 0);
  });

  await test('3.1 #04 auto 正常布局零 error，文字估算明确非实测且网表 PASS', async () => {
    const { eda } = makeEda();
    const r = await run(eda, { args: { spec: fourPartSpec(), layout: 'auto' } });
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.collisionReport.errors.length, 0);
    assert.ok(r.data.collisionReport.estimation.includes('估算≠Source 实测'));
    assert.ok(r.data.layout.attempts.length >= 1 && r.data.layout.attempts.length <= 2);
    assert.strictEqual(r.data.verification.netlist.ok, true, JSON.stringify(r.data.verification.netlist));
  });

  await test('3.1 #05 auto 首轮失败只重试一轮；仍失败返回完整清单且零写入', async () => {
    const { eda, state } = makeEda();
    const r = await run(eda, {
      args: {
        spec: fourPartSpec(), layout: 'auto', collisionGate: 'error',
        options: { pageBounds: { minX: 0, minY: 0, maxX: 300, maxY: 300 }, margin: 40 },
      },
    });
    assert.strictEqual(r.ok, false, JSON.stringify(r.data));
    assert.strictEqual(r.code, 'COLLISION_GATE');
    assert.strictEqual(r.data.layout.attempts.length, 2);
    assert.strictEqual(r.data.layout.attempts[1].gapScale, 1.5);
    assert.ok(r.data.collisionReport.errors.length > 0);
    assert.ok(r.data.collisionReport.errors.every((e) => e.objects && e.coordinates));
    assert.strictEqual(state.comps.size, 0);
  });

  await test('3.1 #06 collisionGate=off 明确跳过，不把未测当 PASS', async () => {
    const { eda } = makeEda();
    const args = overlapSpec(false);
    args.collisionGate = 'off';
    const r = await run(eda, { args });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.data.collisionReport.skipped, true);
    assert.strictEqual(r.data.collisionReport.gate, 'off');
    assert.strictEqual(r.data.collisionReport.counts.errors, 0);
  });

  await test('3.2 #07 Bento-lite 功能框不重叠不出界，components[].block 显式优先', async () => {
    const { eda } = makeEda();
    const spec = fourPartSpec();
    spec.components[0].block = 'MAIN_EXPLICIT';
    spec.components[1].block = 'MAIN_EXPLICIT';
    const r = await run(eda, { args: { spec, layout: 'auto' } });
    assert.strictEqual(r.ok, true, r.message);
    assert.ok(r.data.blocks.length >= 2);
    const explicit = r.data.blocks.find((b) => b.name === 'MAIN_EXPLICIT');
    assert.ok(explicit, JSON.stringify(r.data.blocks));
    assert.deepStrictEqual(explicit.members.slice().sort(), ['R1', 'U1']);
    const pb = r.data.layout.pageBounds;
    for (let i = 0; i < r.data.blocks.length; i++) {
      const a = r.data.blocks[i].bbox;
      assert.ok(a.minX >= pb.minX && a.maxX <= pb.maxX && a.minY >= pb.minY && a.maxY <= pb.maxY, '框出界: ' + JSON.stringify(a));
      for (let j = i + 1; j < r.data.blocks.length; j++) {
        const b = r.data.blocks[j].bbox;
        assert.ok(!(a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY), '框重叠');
      }
    }
  });

  await test('3.2 #08 缺 Source Text/Rectangle API 时仅报坐标与 UNMEASURED，不假装成功', async () => {
    const { eda, state } = makeEda();
    const r = await run(eda, { args: { spec: fourPartSpec(), layout: 'auto' } });
    assert.strictEqual(r.ok, true);
    assert.ok(r.data.blocks.length > 0);
    assert.ok(r.data.blocks.every((b) => !b.titlePersisted && !b.rectanglePersisted));
    assert.ok(r.data.blocks.every((b) => b.titleStatus === 'UNMEASURED' && b.rectangleStatus === 'UNMEASURED'));
    assert.ok(r.warnings.some((w) => w.includes('未声称已写标题')));
    assert.strictEqual(state.blockTexts, undefined);
  });

  await test('3.2 #09 官方 Source Rectangle/Text.add 成功才标记持久化并记录 primitiveId', async () => {
    const { eda, state } = makeEda();
    addBlockApis(eda, state);
    const r = await run(eda, { args: { spec: fourPartSpec(), layout: 'auto' } });
    assert.strictEqual(r.ok, true, r.message);
    assert.ok(r.data.blocks.every((b) => b.titlePersisted && b.rectanglePersisted));
    assert.strictEqual(state.blockTexts.length, r.data.blocks.length);
    assert.strictEqual(state.blockRects.length, r.data.blocks.length);
    assert.ok(state.blockTexts.every((t) => t.text && Number.isFinite(t.x) && Number.isFinite(t.y)));
  });

  await test('3.3 #10 PinMux 网名外设模式与可选功能不匹配，error 指向物理脚', async () => {
    const r = validateDraft({
      components: [{ designator: 'U1', library: 'C2040' }, { designator: 'R1', library: 'C25744' }],
      pinFunctions: { 'U1.1': ['SPI_MOSI', 'GPIO'], 'R1.1': ['UART_TX'] },
      nets: [{ net: 'UART_TX', pins: ['U1.1', 'R1.1'] }],
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.pinMux.status, 'FAIL');
    assert.ok(r.errors.some((e) => e.includes('U1.1') && e.includes('UART_TX')));
  });

  await test('3.3 #11 同物理脚显式选择两个功能冲突；可配置为 warning', async () => {
    const spec = {
      components: [{ designator: 'U1', library: 'C2040' }, { designator: 'R1', library: 'C25744' }],
      pinFunctions: {
        'U1.1': { functions: ['UART_TX', 'SPI_MOSI'], selectedFunctions: ['UART_TX', 'SPI_MOSI'] },
        'R1.1': ['UART_TX'],
      },
      nets: [{ net: 'UART_TX', pins: ['U1.1', 'R1.1'] }],
    };
    const bad = validateDraft(spec);
    assert.strictEqual(bad.ok, false);
    assert.ok(bad.errors.some((e) => e.includes('同时指定多个功能')));
    const warningSpec = clone(spec);
    warningSpec.options = { pinMuxSeverity: 'warning' };
    const warned = validateDraft(warningSpec);
    assert.strictEqual(warned.ok, true);
    assert.ok(warned.warnings.some((w) => w.includes('同时指定多个功能')));
  });

  await test('3.3 #12 无 pinFunctions 显式 UNMEASURED，不猜 MCU 也不阻断旧 spec', async () => {
    const r = validateDraft(fourPartSpec());
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.pinMux.status, 'UNMEASURED');
    assert.strictEqual(r.summary.pinMuxStatus, 'UNMEASURED');
    assert.ok(r.pinMux.message.includes('不猜测'));
  });

  await test('3.3 #13 IC 电源/地脚未接网产生启发式 warning', async () => {
    const r = validateDraft({
      components: [
        { designator: 'U1', library: 'C2040', pins: [{ number: '1', name: 'VDD' }, { number: '2', name: 'VSS' }, { number: '3', name: 'PA0' }] },
        { designator: 'R1', library: 'C25744' },
      ],
      nets: [{ net: 'SIG', pins: ['U1.3', 'R1.1'] }],
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
    assert.strictEqual(r.powerIntegrity.status, 'FAIL');
    assert.ok(r.warnings.some((w) => w.includes('U1.1(VDD)') && w.includes('未接入网络')));
    assert.ok(r.warnings.some((w) => w.includes('U1.2(VSS)') && w.includes('未接入网络')));
    assert.ok(r.powerIntegrity.heuristic);
  });

  await test('3.3 #14 去耦电容挂错对应轨与 IC 同轨缺失均警告', async () => {
    const r = validateDraft({
      components: [
        { designator: 'U1', library: 'C2040', pins: [{ number: '1', name: 'VDD' }, { number: '2', name: 'VSS' }] },
        { designator: 'C1', library: 'C14663', value: '100nF', decoupling: true },
      ],
      nets: [
        { net: '3V3', pins: ['U1.1'] },
        { net: '5V', pins: ['C1.1'] },
        { net: 'GND', pins: ['U1.2', 'C1.2'] },
      ],
    });
    assert.strictEqual(r.ok, true);
    assert.ok(r.warnings.some((w) => w.includes('C1') && w.includes('5V') && w.includes('挂错轨')));
    assert.ok(r.warnings.some((w) => w.includes('U1') && w.includes('3V3') && w.includes('未发现同轨去耦')));
  });

  await test('兼容 #15 旧 sch-spec-example 校验与 Source 建图通过，网表验证不变', async () => {
    const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', 'sch-spec-example.json'), 'utf8'));
    const valid = validateDraft(example);
    assert.strictEqual(valid.ok, true, JSON.stringify(valid.errors));
    assert.strictEqual(valid.cleanSpec.components.length, 4);
    const { eda } = makeEda();
    const r = await run(eda, { args: { spec: example, layout: 'explicit', options: { pageBounds: { minX: 0, minY: 0, maxX: 1170, maxY: 825 } } } });
    assert.strictEqual(r.ok, true, r.message);
    assert.strictEqual(r.data.verification.netlist.attempted, true);
    assert.strictEqual(r.data.verification.netlist.ok, true, JSON.stringify(r.data.verification.netlist));
  });

  await test('3.3 #17 只有引脚名不等于 pinFunctions：外设能力仍 UNMEASURED', async () => {
    const r = validateDraft({
      components: [
        { designator: 'U1', library: 'C2040', pins: [{ number: '1', name: 'PA0' }] },
        { designator: 'R1', library: 'C25744' },
      ],
      nets: [{ net: 'UART_TX', pins: ['U1.1', 'R1.1'] }],
    });
    assert.strictEqual(r.ok, true, JSON.stringify(r.errors));
    assert.strictEqual(r.pinMux.status, 'UNMEASURED');
    assert.strictEqual(r.pinMux.checkedPins, 0);
    assert.ok(r.pinMux.message.includes('未提供 pinFunctions'));
  });

  await test('兼容 #16 重复位号仍 error、未连接器件与空网仍只 warning', async () => {
    const r = validateDraft({
      components: [{ designator: 'R1', library: 'C25744' }, { designator: 'R1', library: 'C25744' }, { designator: 'C9', library: 'C14663' }],
      nets: [],
    });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'INVALID_SPEC');
    assert.ok(r.errors.some((e) => e.includes('位号重复')));
    assert.ok(r.warnings.some((w) => w.includes('nets 为空')));
    assert.ok(r.warnings.some((w) => w.includes('没有任何引脚连入网络')));
  });

  if (process.exitCode) console.error('SOME V5.7 SCHEMATIC TESTS FAILED');
  else console.log('ALL ' + passed + ' V5.7 SCHEMATIC TESTS PASSED');
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
