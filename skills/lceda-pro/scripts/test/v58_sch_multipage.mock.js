// v58_sch_multipage.mock.js — v5.8 第10段原理图：多页拆分/A3自适应/多单元/文字估算/电路块库
// 运行：node scripts/test/v58_sch_multipage.mock.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const mp = require(path.join(ROOT, 'scripts', 'lib', 'sch_multipage.js'));
const blocks = require(path.join(ROOT, 'scripts', 'lib', 'circuit_block_lib.js'));

let passed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

function smallSpec() {
  return {
    components: [
      { designator: 'U1', library: 'MCU', block: 'CONTROL' },
      { designator: 'R1', library: 'R', value: '10k', block: 'CONTROL' },
      { designator: 'C1', library: 'C', value: '100nF', block: 'POWER' },
    ],
    nets: [
      { net: 'VCC_3V3', pins: ['U1.1', 'C1.1'] },
      { net: 'GND', pins: ['U1.2', 'C1.2', 'R1.2'] },
      { net: 'SIG', pins: ['U1.3', 'R1.1'] },
    ],
  };
}
function bigSpec(blockCount, perBlock) {
  const components = [];
  const nets = [{ net: 'GND', pins: [] }, { net: 'VCC_3V3', pins: [] }];
  for (let b = 0; b < blockCount; b += 1) {
    for (let i = 0; i < perBlock; i += 1) {
      const des = 'U' + (b * perBlock + i + 1);
      components.push({ designator: des, library: 'MCU', block: 'BLOCK' + b });
      nets[0].pins.push(des + '.2');
      nets[1].pins.push(des + '.1');
    }
  }
  // 跨块信号网
  nets.push({ net: 'CROSS_SIG', pins: ['U1.3', 'U' + (blockCount * perBlock) + '.3'] });
  return { components, nets };
}

test('1 小规格单页 A4 放得下不拆页', () => {
  const plan = mp.planPages(smallSpec());
  assert.strictEqual(plan.pageCount, 1);
  assert.strictEqual(plan.pageSize, 'A4');
  assert.strictEqual(plan.adaptedToA3, false);
  assert.strictEqual(plan.crossPageNets.length, 0);
});

test('2 A4 溢出自动适应 A3 单页', () => {
  const plan = mp.planPages(bigSpec(3, 6));
  assert.strictEqual(plan.pageSize, 'A3', JSON.stringify({ pages: plan.pageCount, size: plan.pageSize }));
  assert.strictEqual(plan.adaptedToA3, true);
  assert.strictEqual(plan.pageCount, 1);
});

test('3 A3 仍溢出自动拆多页且跨页网打同名标签', () => {
  const spec = bigSpec(8, 10);
  const plan = mp.planPages(spec);
  assert.ok(plan.pageCount > 1, '应拆多页，实际 ' + plan.pageCount);
  const assigned = plan.pages.flatMap((p) => p.assignments.map((a) => a.designator));
  assert.strictEqual(assigned.length, spec.components.length, '拆页不丢器件');
  assert.strictEqual(new Set(assigned).size, assigned.length, '器件不重复落页');
  const cross = plan.crossPageNets.find((n) => n.net === 'CROSS_SIG');
  assert.ok(cross, 'CROSS_SIG 应为跨页网');
  assert.ok(cross.pages.length > 1 && cross.labelRequired);
  assert.ok(cross.labels.every((l) => l.kind === 'cross-page-label' && l.net === 'CROSS_SIG'));
  const gnd = plan.crossPageNets.find((n) => n.net === 'GND');
  assert.ok(gnd && gnd.pages.length === plan.pageCount, 'GND 应每页都有跨页标签');
});

test('4 多页拆分后网表与单页等价（证明）', () => {
  const spec = bigSpec(8, 10);
  const split = mp.splitSpecIntoPages(spec);
  assert.strictEqual(split.equivalence.equivalent, true, JSON.stringify(split.equivalence.diffs));
  assert.ok(split.pageSpecs.length > 1);
  for (const ps of split.pageSpecs) {
    const local = new Set(ps.components.map((c) => c.designator));
    for (const n of ps.nets) for (const pin of n.pins) assert.ok(local.has(pin.split('.')[0]), '页内网只能含本页引脚');
  }
  assert.ok(split.pageSpecs.some((ps) => ps.crossPageLabels.length > 0));
});

test('5 网表等价判定能抓出不等价（阴性对照）', () => {
  const a = smallSpec();
  const b = clone(a);
  b.nets[2].pins = ['U1.3', 'C1.1'];
  const eq = mp.netlistEquivalence(a, b);
  assert.strictEqual(eq.equivalent, false);
  assert.ok(eq.diffs.some((d) => d.net === 'SIG'));
});

test('6 多单元展开 U1A/U1B/U1C 共用位号独立放置', () => {
  const spec = {
    components: [{
      designator: 'U1', library: 'LM324',
      units: [
        { suffix: 'A', pins: ['1', '2', '3'], x: 200, y: 600 },
        { suffix: 'B', pins: ['5', '6', '7'], x: 500, y: 600 },
        { suffix: 'C', pins: ['8', '9', '10'], x: 800, y: 600 },
      ],
    }, { designator: 'R1', library: 'R' }],
    nets: [{ net: 'OUT_A', pins: ['U1A.1', 'R1.1'] }, { net: 'GND', pins: ['U1B.5', 'R1.2'] }],
  };
  const expanded = mp.expandMultiUnitComponents(spec);
  assert.deepStrictEqual(expanded.components.map((c) => c.designator), ['U1A', 'U1B', 'U1C', 'R1']);
  assert.ok(expanded.components.slice(0, 3).every((c) => c.baseDesignator === 'U1' && c.sharedDesignator));
  assert.deepStrictEqual(expanded.components.slice(0, 3).map((c) => c.x), [200, 500, 800], '单元可独立放置');
  const groups = mp.groupMultiUnits(expanded.components);
  assert.strictEqual(groups.multiUnitGroups.length, 1);
  assert.deepStrictEqual(groups.multiUnitGroups[0].units, ['U1A', 'U1B', 'U1C']);
});

test('7 多单元引脚交叠/后缀重复被拒绝', () => {
  assert.throws(() => mp.expandMultiUnitComponents({
    components: [{ designator: 'U1', library: 'X', units: [{ suffix: 'A', pins: ['1'] }, { suffix: 'B', pins: ['1'] }] }],
    nets: [],
  }), /引脚集须不交叠/);
  assert.throws(() => mp.expandMultiUnitComponents({
    components: [{ designator: 'U1', library: 'X', units: [{ suffix: 'A', pins: ['1'] }, { suffix: 'A', pins: ['2'] }] }],
    nets: [],
  }), /位号重复/);
});

test('8 排阻/分段连接器同组识别，同组 library 不一致拒绝', () => {
  const groups = mp.groupMultiUnits([
    { designator: 'RN1A', library: 'RN10K' }, { designator: 'RN1B', library: 'RN10K' },
    { designator: 'J1A', library: 'HDR' }, { designator: 'J1B', library: 'HDR' },
    { designator: 'R1', library: 'R' },
  ]);
  assert.strictEqual(groups.multiUnitGroups.length, 2);
  assert.throws(() => mp.groupMultiUnits([
    { designator: 'U1A', library: 'LM324' }, { designator: 'U1B', library: 'NE555' },
  ]), /library 不一致/);
});

test('9 文字碰撞估算标 UNMEASURED 不冒充实测', () => {
  const ext = mp.estimateTextExtent('VCC_3V3');
  assert.strictEqual(ext.estimated, true);
  assert.strictEqual(ext.evidence, 'UNMEASURED');
  assert.strictEqual(ext.width, 7 * 7 + 4);
  const plan = mp.planPages(smallSpec());
  assert.strictEqual(plan.textEstimate.evidence, 'UNMEASURED');
  assert.strictEqual(plan.evidence, 'UNMEASURED');
});

for (const id of blocks.BLOCK_IDS) {
  test('10 电路块入库门禁+验证记录：' + id, () => {
    const block = blocks.loadCircuitBlock(id);
    const gate = blocks.validateCircuitBlock(block);
    assert.strictEqual(gate.ok, true, id + ' 门禁失败：' + gate.failures.join('；'));
    assert.strictEqual(gate.checks.netlist, true);
    assert.strictEqual(gate.checks.zeroCollision, true);
    assert.strictEqual(gate.stats.collisions, 0);
    assert.ok(block.source && block.evidence === 'UNMEASURED');
    const rec = path.join(ROOT, 'references', 'circuit-blocks', id + '.verification.md');
    assert.ok(fs.existsSync(rec), '缺验证记录文件 ' + rec);
    const text = fs.readFileSync(rec, 'utf8');
    assert.ok(text.includes('UNMEASURED') && text.includes('零碰撞'), '验证记录须含门禁结果与 UNMEASURED');
  });
}

test('11 电路块实例化只改端口/位号，内连不变', () => {
  const block = blocks.loadCircuitBlock('ldo-3v3');
  const inst = blocks.instantiateCircuitBlock(block, {
    portMap: { VIN_5V: 'VBUS_5V', VCC_3V3: 'VDD_3V3' },
    designatorMap: { U1: 'U5', C1: 'C11', C2: 'C12', C3: 'C13', C4: 'C14' },
  });
  assert.ok(inst.components.some((c) => c.designator === 'U5'));
  assert.ok(inst.nets.some((n) => n.net === 'VBUS_5V' && n.pins.includes('U5.VIN')));
  assert.ok(inst.nets.some((n) => n.net === 'VDD_3V3' && n.pins.includes('U5.VOUT')));
  assert.deepStrictEqual(inst.changedInternalConnections, []);
  assert.throws(() => blocks.instantiateCircuitBlock(block, { portMap: { NOPE: 'X' } }), /未知端口/);
});

test('12 改块内连接不报被拒绝，显式报出才放行并记录', () => {
  const block = blocks.loadCircuitBlock('rs485-interface');
  assert.throws(() => blocks.instantiateCircuitBlock(block, {
    internalOverrides: [{ pin: 'U1.DE', toNet: 'GPIO_DE' }],
  }), /禁止静默改块内连接/);
  const inst = blocks.instantiateCircuitBlock(block, {
    reportInternalChanges: true,
    internalOverrides: [{ pin: 'U1.DE', toNet: 'GPIO_DE' }],
  });
  assert.strictEqual(inst.changedInternalConnections.length, 1);
  assert.ok(inst.nets.some((n) => n.net === 'GPIO_DE' && n.pins.includes('U1.DE')));
});

test('13 坏块过不了门禁并指出卡点（未连引脚+碰撞）', () => {
  const bad = {
    id: 'bad', ports: [{ name: 'OUT', direction: 'out' }],
    components: [
      { designator: 'U1', library: 'X', x: 100, y: 100, pins: ['1', '2'] },
      { designator: 'U2', library: 'X', x: 110, y: 100, pins: ['1'] },
    ],
    nets: [{ net: 'OUT', pins: ['U1.1'] }],
  };
  const gate = blocks.validateCircuitBlock(bad);
  assert.strictEqual(gate.ok, false);
  assert.ok(gate.failures.some((f) => f.includes('U1.2')), '应指出未连引脚：' + gate.failures.join('；'));
  assert.ok(gate.failures.some((f) => f.includes('零碰撞')), '应指出碰撞');
  assert.throws(() => blocks.instantiateCircuitBlock(bad, {}), /未过入库门禁/);
});

test('14 sch_from_spec 集成：契约/几何/文字估算挂入 verification', async () => {
  const baseline = fs.readFileSync(path.join(__dirname, 'sch_from_spec.mock.js'), 'utf8');
  const prefix = baseline.slice(0, baseline.indexOf('const spec = {'));
  const harness = new Function('require', '__dirname', prefix + '\nreturn { run, makeEda };')(require, __dirname);
  const { eda } = harness.makeEda();
  const spec = {
    components: [
      { designator: 'U1', library: 'C2040', value: 'MCU8', x: 500, y: 400 },
      { designator: 'R1', library: 'C25744', value: '10k', x: 300, y: 400 },
      { designator: 'C1', library: 'C14663', value: '100nF', x: 700, y: 400 },
    ],
    nets: [
      { net: 'GND', pins: ['U1.4', 'C1.2', 'R1.2'] },
      { net: 'VCC_3V3', pins: ['U1.3', 'C1.1'] },
      { net: 'SIG_A', pins: ['U1.1', 'R1.1'] },
    ],
  };
  const res = await harness.run(eda, { args: { spec, layout: 'explicit', options: { pageBounds: { minX: 0, minY: 0, maxX: 1000, maxY: 800 } } } });
  assert.strictEqual(res.ok, true, res.message);
  assert.ok(res.data.verification.contract, '应有契约核对');
  assert.strictEqual(res.data.verification.contract.ok, true, JSON.stringify(res.data.verification.contract.failures));
  assert.ok(res.data.verification.geometryCheck, '应有独立几何校验');
  assert.strictEqual(res.data.verification.textEstimate.evidence, 'UNMEASURED');
});

test('15 sch_from_spec multiPage 溢出返回拆页计划+跨页标签（不假装落图）', async () => {
  const baseline = fs.readFileSync(path.join(__dirname, 'sch_from_spec.mock.js'), 'utf8');
  const prefix = baseline.slice(0, baseline.indexOf('const spec = {'));
  const harness = new Function('require', '__dirname', prefix + '\nreturn { run, makeEda };')(require, __dirname);
  const { eda } = harness.makeEda();
  const spec = bigSpec(8, 10);
  for (const c of spec.components) c.library = 'C2040';
  const res = await harness.run(eda, { args: { spec, options: { multiPage: true } } });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.code, 'MULTIPAGE_SPLIT_REQUIRED');
  assert.ok(res.data.multiPagePlan.pageCount > 1);
  assert.ok(res.data.pageSpecs.length > 1);
  assert.strictEqual(res.data.equivalence.equivalent, true);
  assert.strictEqual(res.data.evidence, 'UNMEASURED');
});

(async () => {
  for (const t of tests) {
    try { await t.fn(); passed += 1; console.log('ok - ' + t.name); }
    catch (e) { console.error('FAIL - ' + t.name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
  }
  console.log('SCH MULTIPAGE: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
