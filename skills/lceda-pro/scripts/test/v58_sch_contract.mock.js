// v58_sch_contract.mock.js — v5.8 第10段追加任务1：连接契约（干净重写）
// 运行：node scripts/test/v58_sch_contract.mock.js
'use strict';
const assert = require('assert');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const contract = require(path.join(ROOT, 'scripts', 'lib', 'sch_contract.js'));
const mp = require(path.join(ROOT, 'scripts', 'lib', 'sch_multipage.js'));

let passed = 0;
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }

function spec() {
  return {
    components: [
      { designator: 'U1', library: 'MCU', pins: ['1', '2', '3', '4', '9'], ncPins: ['9'] },
      { designator: 'R1', library: 'R', value: '10k', pins: ['1', '2'] },
      { designator: 'C1', library: 'C', value: '100nF', pins: ['1', '2'] },
    ],
    nets: [
      { net: 'VCC_3V3', pins: ['U1.1', 'C1.1'] },
      { net: 'GND', pins: ['U1.2', 'C1.2', 'R1.2'] },
      { net: 'SIG', pins: ['U1.3', 'R1.1'] },
    ],
    nc: ['U1.4'],
  };
}
function measuredOk() {
  return { nets: [
    { net: 'VCC_3V3', pins: ['U1.1', 'C1.1'] },
    { net: 'GND', pins: ['U1.2', 'C1.2', 'R1.2'] },
    { net: 'SIG', pins: ['U1.3', 'R1.1'] },
  ] };
}

test('1 契约生成：引脚级期望+NC+spec哈希', () => {
  const c = contract.buildContract(spec());
  assert.strictEqual(c.schema, 'lceda-connection-contract/v1');
  assert.strictEqual(c.expected['U1.3'], 'SIG');
  assert.strictEqual(c.nc['U1.9'], 'components.ncPins');
  assert.strictEqual(c.nc['U1.4'], 'spec.nc');
  assert.ok(c.specHash && c.specHashAlgo);
  assert.strictEqual(c.pinCount, 7);
  const v = contract.verifyContract(c, measuredOk(), { spec: spec() });
  assert.strictEqual(v.ok, true, JSON.stringify(v.failures));
  assert.strictEqual(v.stale, false);
});

test('2 同名异网抓出（同名不等于同网）', () => {
  const c = contract.buildContract(spec());
  const m = measuredOk();
  // GND 被拆成两个互不连通的同名网络身份
  m.nets[1] = { net: 'GND', pins: ['U1.2', 'C1.2'], netId: 'gnd-a' };
  m.nets.push({ net: 'GND', pins: ['R1.2'], netId: 'gnd-b' });
  const v = contract.verifyContract(c, m, { spec: spec() });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.type === 'same-name-different-net' && f.net === 'GND'), JSON.stringify(v.failures));
});

test('3 缺连抓出', () => {
  const c = contract.buildContract(spec());
  const m = measuredOk();
  m.nets[2].pins = ['U1.3'];
  const v = contract.verifyContract(c, m, { spec: spec() });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.type === 'missing-connection' && f.pin === 'R1.1'));
});

test('4 多连（契约外连接）抓出', () => {
  const c = contract.buildContract(spec());
  const m = measuredOk();
  m.nets.push({ net: 'EXTRA', pins: ['R1.1'] });
  // R1.1 同时在 SIG 与 EXTRA：多连/双网都应报
  const v = contract.verifyContract(c, m, { spec: spec() });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.pin === 'R1.1'), JSON.stringify(v.failures));
  const m2 = measuredOk();
  m2.nets.push({ net: 'EXTRA', pins: ['U2.1', 'U2.2'] });
  const v2 = contract.verifyContract(c, m2, { spec: spec() });
  assert.ok(v2.failures.some((f) => f.type === 'extra-connection' && f.pin === 'U2.1'));
});

test('5 NC 引脚误连抓出', () => {
  const c = contract.buildContract(spec());
  const m = measuredOk();
  m.nets[1].pins.push('U1.9');
  const v = contract.verifyContract(c, m, { spec: spec() });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.type === 'nc-connected' && f.pin === 'U1.9'));
});

test('6 stale 判定：spec 改了旧契约不许验新图', () => {
  const s = spec();
  const c = contract.buildContract(s);
  assert.strictEqual(contract.isStale(c, clone(s)), false, '同内容不同对象不 stale');
  const changed = clone(s);
  changed.nets[2].pins = ['U1.3', 'C1.1'];
  assert.strictEqual(contract.isStale(c, changed), true);
  const v = contract.verifyContract(c, measuredOk(), { spec: changed });
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.stale, true);
  assert.ok(v.failures.some((f) => f.type === 'stale-contract'));
});

test('7 多页跨页契约等价：拆页并集验契约通过', () => {
  const components = [];
  const nets = [{ net: 'GND', pins: [] }, { net: 'VCC_3V3', pins: [] }];
  for (let b = 0; b < 8; b += 1) {
    for (let i = 0; i < 10; i += 1) {
      const des = 'U' + (b * 10 + i + 1);
      components.push({ designator: des, library: 'MCU', block: 'BLOCK' + b, pins: ['1', '2'] });
      nets[0].pins.push(des + '.2');
      nets[1].pins.push(des + '.1');
    }
  }
  const big = { components, nets };
  const c = contract.buildContract(big);
  const split = mp.splitSpecIntoPages(big);
  assert.ok(split.pageSpecs.length > 1);
  // 跨页实测：每页同名标签归并为同一网络身份（带同一 netId）
  const measured = { nets: [] };
  for (const ps of split.pageSpecs) {
    for (const n of ps.nets) measured.nets.push({ net: n.net, pins: n.pins, netId: 'net-' + n.net });
  }
  const v = contract.verifyContract(c, measured, { spec: big });
  assert.strictEqual(v.ok, true, JSON.stringify(v.failures.slice(0, 3)));
});

test('8 sync 后核对：PCB 侧网表同判定', () => {
  const c = contract.buildContract(spec());
  const okV = contract.verifyContractAfterSync(c, measuredOk(), { spec: spec() });
  assert.strictEqual(okV.ok, true);
  assert.strictEqual(okV.source, 'sync_to_pcb');
  const bad = measuredOk();
  bad.nets = bad.nets.filter((n) => n.net !== 'SIG');
  const badV = contract.verifyContractAfterSync(c, bad, { spec: spec() });
  assert.strictEqual(badV.ok, false);
  assert.ok(badV.failures.some((f) => f.type === 'missing-connection'));
});

test('9 连错网抓出（引脚连到别的网络）', () => {
  const c = contract.buildContract(spec());
  const m = measuredOk();
  m.nets[2].pins = ['U1.3'];
  m.nets[0].pins.push('R1.1');
  const v = contract.verifyContract(c, m, { spec: spec() });
  assert.strictEqual(v.ok, false);
  assert.ok(v.failures.some((f) => f.type === 'wrong-net' && f.pin === 'R1.1' && f.expectedNet === 'SIG' && f.actualNet === 'VCC_3V3'));
});

test('10 契约生成拒绝引脚双网/既连又 NC 的自相矛盾 spec', () => {
  const s1 = spec();
  s1.nets.push({ net: 'OTHER', pins: ['R1.1', 'C1.1'] });
  assert.throws(() => contract.buildContract(s1), /同时声明/);
  const s2 = spec();
  s2.nc = ['U1.1'];
  assert.throws(() => contract.buildContract(s2), /既连到/);
});

(async () => {
  for (const t of tests) {
    try { await t.fn(); passed += 1; console.log('ok - ' + t.name); }
    catch (e) { console.error('FAIL - ' + t.name + ': ' + (e && e.stack || e)); process.exitCode = 1; }
  }
  console.log('SCH CONTRACT: ' + passed + '/' + tests.length + ' passed');
  if (passed !== tests.length) process.exitCode = 1;
})();
