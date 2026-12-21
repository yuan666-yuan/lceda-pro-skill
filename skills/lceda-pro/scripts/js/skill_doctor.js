// lceda-pro skill / skill_doctor.js (v5.3) — 环境与工具链自检（零依赖 Node）
// 一次性检测：Node.js / lceda-pro CLI / Python（识别 Windows Store 占位程序）/ 可选依赖 / 清单版本。
// 用法：
//   node scripts/js/skill_doctor.js
//   node scripts/js/skill_doctor.js --text
//   node scripts/js/skill_doctor.js --live   # 额外探测运行中的 lceda-pro doctor / mode query
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SKILL_ROOT = path.resolve(__dirname, '..', '..');

function runSafe(cmd, args, timeoutMs) {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs || 5000, windowsHide: true });
    return {
      ok: !r.error && r.status === 0,
      status: r.status,
      stdout: String(r.stdout || '').trim(),
      stderr: String(r.stderr || '').trim(),
      error: r.error ? r.error.message : null,
    };
  } catch (e) {
    return { ok: false, status: null, stdout: '', stderr: '', error: e.message };
  }
}

function whichAll(name) {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const r = runSafe(cmd, [name], 3000);
  if (!r.ok || !r.stdout) return [];
  return r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function checkPython() {
  const out = {
    available: false,
    executable: null,
    version: null,
    isStoreStub: false,
    shapely: false,
    pypdf: false,
    note: '',
    nodeAlternatives: ['pcb_calc.js', 'pcb_route_gate.js', 'pcb_delivery_check.js', 'highspeed_check.js', 'inspect_to_inventory.js', 'spec_draft_validate.js'],
  };
  const cands = [];
  for (const name of ['python', 'python3', 'py']) {
    for (const p of whichAll(name)) cands.push({ name, path: p });
  }
  if (!cands.length) {
    out.note = '未检测到 Python（本 Skill 已全量切换零依赖 Node 工具，无需 Python）。';
    return out;
  }
  for (const c of cands) {
    const norm = c.path.replace(/\\/g, '/');
    if (/WindowsApps\/python3?\.exe$/i.test(norm)) {
      out.executable = norm;
      out.isStoreStub = true;
      continue;
    }
    const verArgs = c.name === 'py' ? ['-3', '--version'] : ['--version'];
    const r = runSafe(c.path, verArgs, 4000);
    const txt = (r.stdout + ' ' + r.stderr).trim();
    const m = txt.match(/Python\s+(\d+\.\d+\.\d+)/i);
    if (r.ok && m) {
      out.available = true;
      out.isStoreStub = false;
      out.executable = norm;
      out.version = m[1];
      const modArgs = (c.name === 'py' ? ['-3'] : []).concat(['-c', 'import importlib.util as u; print(int(bool(u.find_spec("shapely"))), int(bool(u.find_spec("pypdf"))))']);
      const mr = runSafe(c.path, modArgs, 4000);
      const mm = mr.stdout.match(/(\d)\s+(\d)/);
      if (mr.ok && mm) {
        out.shapely = mm[1] === '1';
        out.pypdf = mm[2] === '1';
      }
      out.note = 'Python ' + out.version + ' 可用' + (!out.shapely ? '（缺少可选依赖 shapely，部分几何脚本将 skip）' : '');
      return out;
    }
  }
  out.note = out.isStoreStub
    ? '当前 python 为 Windows 应用商店占位程序（WindowsApps/python.exe）；本 Skill 全量工具均为零依赖 Node，不受影响。'
    : 'Python 不可用；本 Skill 全量工具均为零依赖 Node，不受影响。';
  return out;
}

function checkLceda(live) {
  const out = { found: false, executable: null, version: null, liveDoctor: null, liveMode: null, note: '' };
  const cands = [];
  if (process.env.LCEDA_PRO_EXE && fs.existsSync(process.env.LCEDA_PRO_EXE)) cands.push(process.env.LCEDA_PRO_EXE);
  for (const name of ['lceda-pro', 'easyeda-pro']) {
    for (const p of whichAll(name)) cands.push(p);
  }
  for (const p of ['D:\\lceda-pro\\lceda-pro.exe', 'C:\\Program Files\\lceda-pro\\lceda-pro.exe']) {
    if (fs.existsSync(p)) cands.push(p);
  }
  const exe = cands[0] || null;
  if (!exe) {
    out.note = '未找到 lceda-pro / easyeda-pro 客户端；仅离线 Node 工具可用。';
    return out;
  }
  out.found = true;
  out.executable = exe.replace(/\\/g, '/');
  if (process.platform === 'win32') {
    const pv = runSafe('powershell', ['-NoProfile', '-Command', `(Get-Item '${exe.replace(/'/g, "''")}').VersionInfo.ProductVersion`], 4000);
    const pm = pv.stdout.match(/(\d+\.\d+\.\d+)/);
    if (pv.ok && pm) out.version = pm[1];
  }
  if (!out.version) {
    const vf = path.join(path.dirname(exe), 'version');
    if (fs.existsSync(vf)) {
      const m = fs.readFileSync(vf, 'utf8').trim().match(/([4-9]\.\d+\.\d+)/);
      if (m) out.version = m[1];
    }
  }
  if (live) {
    const dr = runSafe(exe, ['doctor'], 10000);
    try { out.liveDoctor = JSON.parse(dr.stdout); } catch (e) { out.liveDoctor = { ok: false, raw: dr.stdout || dr.stderr }; }
    const mr = runSafe(exe, ['mode', 'query'], 10000);
    try { out.liveMode = JSON.parse(mr.stdout); } catch (e) { out.liveMode = { ok: false, raw: mr.stdout || mr.stderr }; }
  }
  out.note = '已检测到客户端 CLI：' + out.executable + (out.version ? ' (v' + out.version + ')' : '');
  return out;
}

function checkManifest() {
  try {
    const tj = JSON.parse(fs.readFileSync(path.join(SKILL_ROOT, 'tools.json'), 'utf8'));
    const sy = fs.readFileSync(path.join(SKILL_ROOT, 'skill.yaml'), 'utf8');
    const ym = sy.match(/^version:\s*(\S+)/m);
    const yamlVer = ym ? ym[1].replace(/['"]/g, '') : null;
    return { ok: tj.version === yamlVer, toolsVersion: tj.version, yamlVersion: yamlVer, toolCount: (tj.tools || []).length };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function runDoctor(opts) {
  const o = opts || {};
  const nodeInfo = { available: true, version: process.version, major: Number(process.version.replace(/^v/, '').split('.')[0]) || 0 };
  const pythonInfo = checkPython();
  const lcedaInfo = checkLceda(!!o.live);
  const manifest = checkManifest();
  const warnings = [];
  if (!lcedaInfo.found) warnings.push(lcedaInfo.note);
  if (!manifest.ok) warnings.push('tools.json 与 skill.yaml 版本不一致');

  return {
    ok: nodeInfo.available && manifest.ok,
    tool: 'skill_doctor',
    code: 'OK',
    node: nodeInfo,
    lceda: lcedaInfo,
    python: pythonInfo,
    manifest,
    warnings,
    recommendations: [
      '全部 27 个工具均为零依赖 Node / 官方 lceda-pro CLI，无需安装 Python。',
      '多步 PCB 操作请用 lceda-run.ps1 -Session <sid> -KeepSession 复用单会话，避免重复 open 预热延迟。',
    ],
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runDoctor, checkPython, checkLceda, checkManifest };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const live = args.includes('--live');
  const text = args.includes('--text');
  const res = runDoctor({ live });
  if (text) {
    console.log('=== lceda-pro Skill 环境体检 (v' + (res.manifest.toolsVersion || '?') + ') ===');
    console.log('Node.js   :', res.node.version, '(OK)');
    console.log('lceda-pro :', res.lceda.found ? res.lceda.executable + (res.lceda.version ? ' v' + res.lceda.version : '') : '未找到');
    console.log('Python    :', res.python.available ? res.python.version + ' (' + res.python.executable + ')' : '不可用' + (res.python.isStoreStub ? ' [Windows Store 占位程序]' : ''));
    console.log('清单一致  :', res.manifest.ok ? 'OK (' + res.manifest.toolCount + ' tools)' : '不一致');
    for (const w of res.warnings) console.log('警告      :', w);
  } else {
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  }
}
