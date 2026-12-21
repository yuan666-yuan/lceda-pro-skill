// pcb_calc.mock.js — v4.0 离线 PCB 工程计算器测试（node 直接跑，不依赖画布）
// 8 项：IPC-2221 线宽/载流互逆、过孔载流、阻抗、间距、延迟、热/EMI、PDN、电源路径评级、CLI 校验。
'use strict';
const assert = require('assert');
const { spawnSync } = require('child_process');
const path = require('path');
const calc = require('../js/pcb_calc.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { console.error('FAIL - ' + name + ': ' + e.message); process.exitCode = 1; }
}
function near(a, b, eps) { assert.ok(Math.abs(a - b) <= (eps == null ? 0.02 : eps), a + ' ≈ ' + b); }
const out = (argv) => calc.runCalc(argv).out;
const cli = (argv) => spawnSync(process.execPath, [path.join(__dirname, '..', 'js', 'pcb_calc.js'), ...argv], { encoding: 'utf8' });

test('v4.0 IPC-2221：3A/10°C/1oz/外层 → 最小线宽 1.375mm（54.1mil），width/current 互逆', () => {
  const w = out(['width', '--current', '3', '--rise', '10', '--oz', '1', '--layer', 'outer']);
  near(w.min_width_mm, 1.375, 0.001); near(w.min_width_mil, 54.1, 0.1); near(w.area_mil2, 74.2, 0.1);
  const c = out(['current', '--width', '0.5', '--oz', '0.5', '--rise', '10', '--layer', 'inner']);
  near(c.max_current_A, 0.44, 0.01);
  // 内层 k 小 → 同条件允许载流更低
  const co = out(['current', '--width', '0.5', '--oz', '0.5', '--rise', '10', '--layer', 'outer']);
  assert.ok(co.max_current_A > c.max_current_A, '外层载流应高于内层');
  // 默认铜厚：外层 1oz / 内层 0.5oz
  assert.strictEqual(out(['width', '--current', '1', '--layer', 'outer']).input.copper_oz, 1);
  assert.strictEqual(out(['width', '--current', '1', '--layer', 'inner']).input.copper_oz, 0.5);
  // margin 是乘在电流上的
  near(out(['width', '--current', '1', '--margin', '2']).area_mil2, out(['width', '--current', '2']).area_mil2, 0.1);
});

test('v4.0 过孔载流：Ø0.3mm/25µm 单孔约 1.8A，2A 需 2 个并联', () => {
  const v = out(['via', '--current', '2', '--drill', '0.3', '--plating', '25', '--rise', '10']);
  near(v.max_current_per_via_A, 1.8, 0.02); near(v.barrel_area_mil2, 36.5, 0.1);
  assert.strictEqual(v.vias_needed, 2);
  const v2 = out(['via', '--current', '2', '--drill', '0.5', '--plating', '25', '--rise', '10']);
  assert.ok(v2.vias_needed <= v.vias_needed);
});

test('v4.0 阻抗：微带 0.2/0.2/0.035/er4.4 → Z0 65.46Ω；差分 0.15/s0.15 → 113.04Ω', () => {
  const z = out(['z0', '--type', 'microstrip', '--w', '0.2', '--h', '0.2', '--t', '0.035', '--er', '4.4']);
  near(z.z0_ohm, 65.46, 0.05); near(z.eeff, 3.171, 0.005); near(z.tpd_ps_per_mm, 5.94, 0.01);
  const d = out(['zdiff', '--type', 'microstrip', '--w', '0.15', '--s', '0.15', '--h', '0.2', '--t', '0.035', '--er', '4.4']);
  near(d.z0_single_ohm, 73.75, 0.05); near(d.zdiff_ohm, 113.04, 0.05);
  // 带状线默认铜厚按 0.0175mm；显式给 0.035 会改变结果
  const s1 = out(['z0', '--type', 'stripline', '--w', '0.12', '--h', '0.2']);
  const s2 = out(['z0', '--type', 'stripline', '--w', '0.12', '--h', '0.2', '--t', '0.035']);
  assert.notStrictEqual(s1.z0_ohm, s2.z0_ohm);
});

test('v4.0 IPC-2221B 电气间距：48V outer_bare → B2/0.64mm；海拔>3050m → B3；压差>500V 线性外推', () => {
  const s = out(['spacing', '--voltage', '48', '--where', 'outer_bare']);
  assert.strictEqual(s.category, 'B2'); near(s.min_spacing_mm, 0.64, 1e-9); near(s.min_spacing_mil, 25.2, 0.05);
  const alt = out(['spacing', '--voltage', '150', '--where', 'outer_bare', '--altitude', '4000']);
  assert.strictEqual(alt.category, 'B3'); near(alt.min_spacing_mm, 3.2, 1e-9);
  const sea = out(['spacing', '--voltage', '150', '--where', 'outer_bare']);
  assert.strictEqual(sea.category, 'B2'); near(sea.min_spacing_mm, 0.64, 1e-9);
  const hi = out(['spacing', '--voltage', '600', '--where', 'inner']);
  near(hi.min_spacing_mm, 0.5, 1e-9); // row500[inner=0.25] + 0.0025*(600-500)，与 yyy 参考实现一致
  const coated = out(['spacing', '--voltage', '48', '--where', 'outer_coated']);
  assert.strictEqual(coated.category, 'B4');
});

test('v4.0 传播延迟：er4.4 微带 0.2/0.2 → 5.94 ps/mm，100ps≈16.83mm', () => {
  const d = out(['delay', '--er', '4.4', '--microstrip', '--w', '0.2', '--h', '0.2']);
  near(d.eeff, 3.171, 0.005); near(d.ps_per_mm, 5.94, 0.01); near(d.mm_per_100ps, 16.83, 0.01);
  const plain = out(['delay', '--er', '4.4']);
  near(plain.ps_per_mm, 3.3356 * Math.sqrt(4.4), 0.01);
});

test('v4.0 热/EMI：9×Ø0.3 热过孔 ≈21.6K/W；100MHz λ/20 ≈71.5mm；20H≈4mm；过孔电感≈0.659nH', () => {
  const t = out(['thermal', '--count', '9', '--drill', '0.3', '--plating', '25', '--thickness', '1.6']);
  near(t.r_single_K_per_W, 176.38, 0.1); near(t.r_array_K_per_W, 21.598, 0.01);
  const f = out(['viafence', '--freq', '100', '--er', '4.4']);
  near(f.wavelength_mm, 1430.2, 0.1); near(f.max_spacing_mm, 71.51, 0.01);
  near(out(['inset', '--h', '0.2', '--ratio', '20']).inset_mm, 4, 1e-9);
  near(out(['viaind', '--length', '1.6', '--drill', '0.3']).inductance_nH, 0.659, 0.001);
});

test('v4.0 PDN 目标阻抗：3.3V±5% / ΔI=1A → 0.165Ω', () => {
  const p = out(['pdn', '--voltage', '3.3', '--tol', '5', '--di', '1']);
  near(p.input.allowed_ripple_V, 0.165, 1e-9); near(p.target_impedance_ohm, 0.165, 1e-9);
  const p2 = out(['pdn', '--dv', '0.2', '--di', '2']);
  near(p2.target_impedance_ohm, 0.1, 1e-9);
});

test('v4.0 电源路径评级：指出最弱环节；不足/资料不全/估算通过；CLI 参数错误退出 2', () => {
  const a = out(['path', '--current', '3', '--width', '0.8', '--oz', '1', '--layer', 'outer', '--vias', '2', '--connector', '3', '--complete']);
  assert.strictEqual(a.verdict, '不足');
  assert.ok(/走线/.test(a.weakest_element), '瓶颈应为走线: ' + a.weakest_element);
  assert.ok(a.elements.find((e) => e.kind === 'part' && e.element === '连接器'));
  const b = out(['path', '--current', '1', '--width', '2', '--oz', '1', '--layer', 'outer', '--complete']);
  assert.strictEqual(b.verdict, '估算通过');
  const c = out(['path', '--current', '1', '--width', '2', '--oz', '1', '--layer', 'outer']);
  assert.strictEqual(c.verdict, '资料不全');
  const bad = cli(['width', '--current', '0']);
  assert.strictEqual(bad.status, 2, '非法电流应 exit 2: ' + bad.stderr.slice(0, 200));
  const bad2 = cli(['bogus']);
  assert.strictEqual(bad2.status, 2);
  const good = cli(['--json', 'width', '--current', '3', '--rise', '10', '--oz', '1', '--layer', 'outer']);
  assert.strictEqual(good.status, 0);
  assert.strictEqual(JSON.parse(good.stdout).min_width_mm, 1.375);
});

if (process.exitCode) console.error('SOME PCB CALC TESTS FAILED');
else console.log('ALL ' + passed + ' PCB CALC TESTS PASSED');
