// v56_upgrades.mock.js — v5.6 回归：CommonJS 安装态修复 / 22 套叠层预设 / doctor 严格判据 / 新参考
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const JS_DIR = path.join(ROOT, 'scripts', 'js');
const calc = require(path.join(JS_DIR, 'pcb_calc.js'));
const doctor = require(path.join(JS_DIR, 'skill_doctor.js'));

function approx(actual, expected, eps, label) {
  assert.ok(Math.abs(actual - expected) <= eps, (label || '') + ' 期望约 ' + expected + '，实际 ' + actual);
}

function runCli(args) {
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, out: String(r.stdout || ''), err: String(r.stderr || '') };
}

function main() {
  // 0) 安装态修复：skill/package.json 必须是 CommonJS 作用域，且实测能由 node 启动工具
  {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.strictEqual(pkg.type, 'commonjs', 'skill/package.json 必须把随包 JS 固定为 CommonJS');
    const r = runCli(['scripts/js/skill_doctor.js', '--text']);
    assert.strictEqual(r.status, 0, 'skill_doctor.js 在安装态（ESM 插件包内）应可运行: ' + r.err.slice(0, 300));
    assert.ok(r.out.includes('清单一致'), 'skill_doctor 文本输出缺少清单一致: ' + r.out.slice(0, 200));
    console.log('ok - v5.6 #0 skill/package.json CommonJS 作用域修复，node 可直接运行随包工具');
  }

  // 1) 22 套叠层预设 + layers 统计
  {
    const all = calc.listStackups();
    assert.strictEqual(all.length, 22, '应有 22 套叠层预设');
    assert.strictEqual(all.filter((s) => s.layers === 2).length, 4);
    assert.strictEqual(all.filter((s) => s.layers === 4).length, 10);
    assert.strictEqual(all.filter((s) => s.layers === 6).length, 3);
    assert.strictEqual(all.filter((s) => s.layers === 8).length, 2);
    assert.strictEqual(all.filter((s) => s.layers === 10).length, 1);
    assert.strictEqual(all.filter((s) => s.layers === 12).length, 2);
    const out = calc.runCalc(['stackups', '--layers', '4']).out;
    assert.strictEqual(out.count, 10);
    assert.strictEqual(out.stackups[0].code, 'JLC04161H-7628');
    assert.ok(out.stackups.every((s) => s.layers === 4));
    console.log('ok - v5.6 #1 stackups: 22 套预设 / 按层筛选 / JSON 输出');
  }

  // 2) --stackup 套用 h/t/er；显式参数覆盖；未知/不唯一/带状线拒绝
  {
    const su = calc.getStackup('JLC04161H-7628');
    assert.strictEqual(su.layers, 4);
    assert.strictEqual(calc.getStackup('jlc04161h-3313').prepregHmil, 3.91, '叠层匹配应不分大小写');
    assert.throws(() => calc.getStackup('nope'), /未知叠层/);
    assert.throws(() => calc.getStackup('7628'), /不唯一/);
    assert.throws(() => calc.getStackup(''), /不能为空/);

    const z = calc.runCalc(['z0', '--stackup', 'JLC04161H-7628', '--w', '0.33', '--json']).out;
    assert.ok(z.ok === true);
    approx(z.input.h_mm, 8.28 * 0.0254, 1e-4, 'z0 h');
    approx(z.input.t_mm, 0.0348, 1e-9, 'z0 t');
    assert.strictEqual(z.input.er, 4.4);
    assert.strictEqual(z.stackup.code, 'JLC04161H-7628');
    assert.ok(z.z0_ohm > 30 && z.z0_ohm < 80, 'z0_ohm 疑似异常: ' + z.z0_ohm);

    const override = calc.runCalc(['z0', '--stackup', 'JLC04161H-7628', '--w', '0.33', '--h', '0.5', '--er', '4.0']).out;
    assert.strictEqual(override.input.h_mm, 0.5);
    assert.strictEqual(override.input.er, 4.0);

    const d = calc.runCalc(['zdiff', '--stackup', 'JLC06161H-3313', '--w', '0.2', '--s', '0.15']).out;
    approx(d.input.h_mm, 3.91 * 0.0254, 1e-4, 'zdiff h');
    assert.strictEqual(d.input.er, 4.1);
    assert.ok(d.zdiff_ohm > 20 && d.zdiff_ohm < 200, 'zdiff_ohm 疑似异常: ' + d.zdiff_ohm);

    assert.throws(() => calc.runCalc(['z0', '--type', 'stripline', '--stackup', 'JLC04161H-7628', '--w', '0.2']), /microstrip/);
    const st = calc.runCalc(['z0', '--type', 'stripline', '--w', '0.2', '--h', '0.5', '--b', '1.0']).out;
    assert.ok(st.z0_ohm > 0);
    console.log('ok - v5.6 #2 pcb_calc --stackup: 预填 / 覆盖 / 拒绝未知与带状线 / 旧用法不受影响');
  }

  // 3) doctor 严格判据（JLC_CLI_SKILL 口径）
  {
    const v = (o) => doctor.evaluateDoctor(0, { ok: true, value: o });
    assert.strictEqual(v({ connected: true, versionMatch: true, resultChannel: true }).pass, true);
    assert.strictEqual(v({ connected: true, versionMatch: true, resultChannel: null }).pass, true, 'resultChannel=null 是「未明确 false」，应通过');
    assert.strictEqual(v({ connected: true, versionMatch: false, resultChannel: true }).pass, false);
    assert.strictEqual(v({ connected: false, versionMatch: true, resultChannel: true }).pass, false);
    assert.strictEqual(v({ connected: true, resultChannel: true }).pass, false, '缺 versionMatch 不得算成功');
    assert.strictEqual(v({ connected: true, versionMatch: true, resultChannel: false }).pass, false);
    assert.strictEqual(doctor.evaluateDoctor(1, { ok: true, value: { connected: true, versionMatch: true, resultChannel: true } }).pass, false, '退出码非 0 不得通过');
    assert.strictEqual(doctor.evaluateDoctor(0, '').pass, false, '空输出不得通过');
    assert.strictEqual(doctor.evaluateDoctor(0, 'not json').pass, false, '非法 JSON 不得通过');
    assert.strictEqual(doctor.evaluateDoctor(0, { ok: false }).pass, false);
    assert.ok(doctor.evaluateDoctor(0, { ok: false }).reasons.length >= 1);

    const lceda = doctor.checkLceda(false);
    if (lceda.found) {
      assert.ok(typeof lceda.source === 'string' && lceda.source.length > 0, '应记录 selected 来源');
      assert.strictEqual(typeof lceda.running, 'boolean');
    }
    const runningPaths = doctor.runningEditorPaths();
    assert.ok(Array.isArray(runningPaths));
    if (runningPaths.length > 0) {
      assert.strictEqual(lceda.source, 'running-editor', '运行中编辑器存在时必须被优先选中');
    }
    console.log('ok - v5.6 #3 doctor 严格判据：exitCode/ok/connected/versionMatch/resultChannel 与空输出拦截');
  }

  // 4) detect-easyeda-cli.ps1：BOM、语法、v5.6 字段
  {
    const p = path.join(ROOT, 'scripts', 'detect-easyeda-cli.ps1');
    const raw = fs.readFileSync(p);
    assert.strictEqual(raw[0], 0xEF, 'detect-easyeda-cli.ps1 必须保留 UTF-8 BOM（Windows PowerShell 5.1 才能读中文）');
    assert.strictEqual(raw[1], 0xBB);
    assert.strictEqual(raw[2], 0xBF);
    const txt = raw.toString('utf8');
    for (const token of ['Get-RunningEditorPaths', 'versionMatch', 'resultChannel', 'passed', 'exitCode', 'System.Diagnostics.Process']) {
      assert.ok(txt.includes(token), 'detect-easyeda-cli.ps1 缺少 v5.6 字段/逻辑: ' + token);
    }
    const ps = " $errors = $null; $null = [System.Management.Automation.Language.Parser]::ParseFile('" +
      p.replace(/'/g, "''") + "', [ref]$null, [ref]$errors); if ($errors.Count -gt 0) { Write-Output ($errors[0].Message); exit 1 }; Write-Output 'PS1_PARSE_OK'";
    const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 60000 });
    assert.strictEqual(r.status, 0, 'detect-easyeda-cli.ps1 语法错误: ' + r.stdout + r.stderr);
    assert.ok(String(r.stdout).includes('PS1_PARSE_OK'));
    console.log('ok - v5.6 #4 detect-easyeda-cli.ps1: UTF-8 BOM / 语法 / 运行中优先与 doctor 判据字段');
  }

  // 5) 新参考齐全、SKILL.md 有路由；版本/清单一致
  {
    const refs = ['start-and-resume.md', 'pre-design-ledger.md', 'jlc-stackup-impedance.md',
      'verification-ladder.md', 'multilayer-design-rules.md', 'upstream-distillation.md'];
    const skillMd = fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8');
    for (const rel of refs) {
      const full = path.join(ROOT, 'references', rel);
      assert.ok(fs.existsSync(full), '缺新参考: ' + rel);
      const t = fs.readFileSync(full, 'utf8');
      assert.ok(t.length > 1500, rel + ' 内容过短: ' + t.length);
      assert.ok(t.includes('来源') || t.includes('上游'), rel + ' 应写明上游来源');
      assert.ok(skillMd.includes('references/' + rel), 'SKILL.md 路由表应指向 references/' + rel);
    }
    assert.ok(fs.existsSync(path.join(ROOT, 'rules', 'jlc-stackups.json')));
    const tj = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools.json'), 'utf8'));
    // v5.7 范围外必要测试维护：功能回归不应因正常的版本升级失效。
    const versionParts = tj.version.split('.').map(Number);
    assert.ok(versionParts[0] > 5 || (versionParts[0] === 5 && versionParts[1] >= 6), '版本不得低于引入这些能力的 5.6.0');
    const pcbCalc = tj.tools.find((t) => t.name === 'pcb_calc');
    assert.ok(pcbCalc.cli.includes('stackups') && pcbCalc.description.includes('22 套'));
    const doctorTool = tj.tools.find((t) => t.name === 'skill_doctor');
    assert.ok(doctorTool.cli.includes('--strict'));
    assert.ok(doctorTool.inputSchema.properties.strict, 'skill_doctor inputSchema 缺 strict');
    const sy = fs.readFileSync(path.join(ROOT, 'skill.yaml'), 'utf8');
    assert.ok(new RegExp('^version:\\s*' + tj.version.replace(/\./g, '\\.') + '\\s*$', 'm').test(sy), 'skill.yaml 与 tools.json 版本应一致');
    assert.ok(sy.includes('value.versionMatch=true'));
    console.log('ok - v5.6 #5 新参考 6 篇、rules/jlc-stackups.json、tools/skill.yaml 版本与路由');
  }

  console.log('ALL 6 V5.6 UPGRADE TESTS PASSED');
}

try { main(); } catch (e) { console.error(e && e.stack || e); process.exit(1); }
