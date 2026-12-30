// lceda-pro skill / skill_doctor.js (v6.0) — 环境与工具链自检（零依赖 Node）
// 一次性检测：Node.js / lceda-pro CLI / Python（识别 Windows Store 占位程序 + 常见安装目录探测）/ 可选依赖 / 清单版本。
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

// v5.6（蒸馏 JLC_CLI_SKILL）：优先使用「当前正在运行的编辑器」同一安装目录里的 CLI，
// 避免多版本共存时 PATH/最高版本指向另一份客户端而 versionMatch=false。
function runningEditorPaths() {
  if (process.platform !== 'win32') return [];
  const ps = "Get-Process -Name lceda-pro,easyeda-pro -ErrorAction SilentlyContinue | ForEach-Object { $_.Path } | Where-Object { $_ }";
  const r = runSafe('powershell', ['-NoProfile', '-Command', ps], 5000);
  // 其中一个进程名不存在时 PowerShell 仍会输出另一个的路径，但退出码可能是 1；
  // 所以这里只看 stdout，不要求 status===0（实际是否同源由 doctor 的 versionMatch 验证）。
  if (!r.stdout) return [];
  const out = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    const p = line.trim();
    if (p && fs.existsSync(p) && !out.includes(p)) out.push(p);
  }
  return out;
}

// doctor 的严格接入判据（来自 JLC_CLI_SKILL 环境检查脚本的验收口径）：
// 退出码 0、信封 ok===true、value.connected===true、value.versionMatch===true，且 resultChannel 未明确为 false。
function evaluateDoctor(exitCode, rawOrObj) {
  const reasons = [];
  let j = rawOrObj;
  if (typeof rawOrObj === 'string') {
    const txt = rawOrObj.trim();
    if (!txt) return { pass: false, reasons: ['doctor 无输出（不能凭空输出确认连接）'] };
    try { j = JSON.parse(txt); } catch (e) { return { pass: false, reasons: ['doctor 输出不是合法 JSON'] }; }
  }
  if (exitCode !== 0) reasons.push('doctor 退出码非 0：' + exitCode);
  if (!j || j.ok !== true) reasons.push('doctor 信封 ok !== true');
  const v = (j && j.value) || {};
  if (v.connected !== true) reasons.push('value.connected !== true');
  if (v.versionMatch !== true) reasons.push('value.versionMatch !== true');
  if (v.resultChannel === false) reasons.push('value.resultChannel === false（结果通道不可用）');
  return {
    pass: reasons.length === 0, reasons,
    connected: v.connected === true,
    versionMatch: v.versionMatch === true,
    resultChannel: v.resultChannel === undefined || v.resultChannel === null ? null : v.resultChannel === true,
  };
}

function scanCommonWindowsPythons(rootsOverride) {
  if (process.platform !== 'win32' && !Array.isArray(rootsOverride)) return [];
  const roots = Array.isArray(rootsOverride) ? rootsOverride : [
    'D:\\',
    'C:\\',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Python') : null,
    process.env.ProgramFiles || 'C:\\Program Files',
  ].filter(Boolean);
  const found = [];
  for (const root of roots) {
    try {
      if (!fs.existsSync(root)) continue;
      const entries = fs.readdirSync(root, { withFileTypes: true });
      const pyDirs = entries
        .filter((d) => d.isDirectory() && /^Python3\d+$/i.test(d.name))
        .map((d) => ({ name: d.name, ver: parseInt(d.name.replace(/^Python/i, ''), 10) || 0 }))
        .sort((a, b) => b.ver - a.ver);
      for (const d of pyDirs) {
        const exe = path.join(root, d.name, 'python.exe');
        if (fs.existsSync(exe)) found.push({ name: 'python', path: exe, source: 'common-dir' });
      }
    } catch (e) { /* ignore unreadable root */ }
  }
  return found;
}

function checkPython(opts) {
  const o = opts || {};
  const out = {
    available: false,
    executable: null,
    version: null,
    isStoreStub: false,
    storeStubInPath: false,
    source: null,
    shapely: false,
    pypdf: false,
    note: '',
    nodeAlternatives: ['pcb_calc.js', 'pcb_route_gate.js', 'pcb_delivery_check.js', 'highspeed_check.js', 'inspect_to_inventory.js', 'spec_draft_validate.js'],
  };
  const cands = [];
  const seen = new Set();
  const pushCand = (c) => {
    const key = String(c.path || '').replace(/\\/g, '/').toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    cands.push(c);
  };
  if (Array.isArray(o.candidates)) {
    for (const c of o.candidates) pushCand(c);
  } else {
    for (const name of ['python', 'python3', 'py']) {
      for (const p of whichAll(name)) pushCand({ name, path: p, source: 'PATH' });
    }
    for (const c of scanCommonWindowsPythons(o.commonRoots)) pushCand(c);
  }
  if (!cands.length) {
    out.note = '未检测到 Python（本 Skill 已全量切换零依赖 Node 工具，无需 Python）。';
    return out;
  }
  const execFn = typeof o.runSafe === 'function' ? o.runSafe : runSafe;
  for (const c of cands) {
    const norm = c.path.replace(/\\/g, '/');
    if (/WindowsApps\/python3?\.exe$/i.test(norm)) {
      if (!out.executable) out.executable = norm;
      out.isStoreStub = true;
      out.storeStubInPath = true;
      continue;
    }
    const verArgs = c.name === 'py' ? ['-3', '--version'] : ['--version'];
    const r = execFn(c.path, verArgs, 4000);
    const txt = (r.stdout + ' ' + r.stderr).trim();
    const m = txt.match(/Python\s+(\d+\.\d+\.\d+)/i);
    if (r.ok && m) {
      out.available = true;
      out.isStoreStub = false;
      out.executable = norm;
      out.source = c.source || 'PATH';
      out.version = m[1];
      const modArgs = (c.name === 'py' ? ['-3'] : []).concat(['-c', 'import importlib.util as u; print(int(bool(u.find_spec("shapely"))), int(bool(u.find_spec("pypdf"))))']);
      const mr = execFn(c.path, modArgs, 4000);
      const mm = mr.stdout.match(/(\d)\s+(\d)/);
      if (mr.ok && mm) {
        out.shapely = mm[1] === '1';
        out.pypdf = mm[2] === '1';
      }
      out.note = 'Python ' + out.version + ' 可用（' + out.source + '）'
        + (out.storeStubInPath ? ' [PATH 中存在 WindowsApps 占位程序，已自动回退真实路径]' : '')
        + (!out.shapely ? '（缺少可选依赖 shapely，部分几何脚本将 skip）' : '');
      return out;
    }
  }
  out.note = out.isStoreStub
    ? '当前 python 为 Windows 应用商店占位程序（WindowsApps/python.exe）；本 Skill 全量工具均为零依赖 Node，不受影响。'
    : 'Python 不可用；本 Skill 全量工具均为零依赖 Node，不受影响。';
  return out;
}

function checkLceda(live) {
  const out = { found: false, executable: null, source: null, running: false, version: null,
    liveDoctor: null, liveMode: null, doctorVerdict: null, note: '' };
  const cands = [];
  const add = (p, source) => {
    if (!p || !fs.existsSync(p)) return;
    if (!cands.some((c) => c.path.toLowerCase() === p.toLowerCase())) cands.push({ path: p, source });
  };
  for (const p of runningEditorPaths()) add(p, 'running-editor');
  if (process.env.LCEDA_PRO_EXE) add(process.env.LCEDA_PRO_EXE, 'env:LCEDA_PRO_EXE');
  for (const name of ['lceda-pro', 'easyeda-pro']) {
    for (const p of whichAll(name)) add(p, 'PATH');
  }
  for (const p of ['D:\\lceda-pro\\lceda-pro.exe', 'C:\\Program Files\\lceda-pro\\lceda-pro.exe']) {
    add(p, 'common-dir');
  }
  if (!cands.length) {
    out.note = '未找到 lceda-pro / easyeda-pro 客户端；仅离线 Node 工具可用。';
    return out;
  }
  const picked = cands[0];
  const exe = picked.path;
  out.source = picked.source;
  out.running = picked.source === 'running-editor';
  out.candidateCount = cands.length;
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
    out.doctorVerdict = evaluateDoctor(dr.status, dr.stdout || '');
    const mr = runSafe(exe, ['mode', 'query'], 10000);
    try { out.liveMode = JSON.parse(mr.stdout); } catch (e) { out.liveMode = { ok: false, raw: mr.stdout || mr.stderr }; }
  }
  out.note = '已检测到客户端 CLI：' + out.executable + (out.version ? ' (v' + out.version + ')' : '')
    + (out.running ? ' [运行中的编辑器]' : ' [' + out.source + ']');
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
  const live = !!o.live || !!o.strict;
  const nodeInfo = { available: true, version: process.version, major: Number(process.version.replace(/^v/, '').split('.')[0]) || 0 };
  const pythonInfo = checkPython();
  const lcedaInfo = checkLceda(live);
  const manifest = checkManifest();
  const warnings = [];
  if (!lcedaInfo.found) warnings.push(lcedaInfo.note);
  if (!manifest.ok) warnings.push('tools.json 与 skill.yaml 版本不一致');
  const doctorPass = lcedaInfo.doctorVerdict ? lcedaInfo.doctorVerdict.pass : null;
  if (live && lcedaInfo.found && doctorPass === false) {
    warnings.push('doctor 接入判据未通过：' + lcedaInfo.doctorVerdict.reasons.join('；'));
  }
  const strictPass = !o.strict || doctorPass === true;

  return {
    ok: nodeInfo.available && manifest.ok,
    tool: 'skill_doctor',
    code: 'OK',
    node: nodeInfo,
    lceda: lcedaInfo,
    python: pythonInfo,
    manifest,
    gate: { liveRequested: live, doctorPass, strictRequested: !!o.strict, strictPass },
    warnings,
    recommendations: [
      '全部 ' + (manifest.toolCount || '?') + ' 个工具均为零依赖 Node / 官方 lceda-pro CLI，无需安装 Python。',
      '多步 PCB 操作请用 lceda-run.ps1 -Session <sid> -KeepSession 复用单会话，避免重复 open 预热延迟。',
    ],
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runDoctor, checkPython, scanCommonWindowsPythons, checkLceda, checkManifest, evaluateDoctor, runningEditorPaths };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const live = args.includes('--live') || args.includes('--strict');
  const strict = args.includes('--strict');
  const text = args.includes('--text');
  const res = runDoctor({ live, strict });
  if (text) {
    console.log('=== lceda-pro Skill 环境体检 (v' + (res.manifest.toolsVersion || '?') + ') ===');
    console.log('Node.js   :', res.node.version, '(OK)');
    console.log('lceda-pro :', res.lceda.found ? res.lceda.executable + (res.lceda.version ? ' v' + res.lceda.version : '') : '未找到');
    console.log('Python    :', res.python.available ? res.python.version + ' (' + res.python.executable + ')' : '不可用' + (res.python.isStoreStub ? ' [Windows Store 占位程序]' : ''));
    console.log('清单一致  :', res.manifest.ok ? 'OK (' + res.manifest.toolCount + ' tools)' : '不一致');
    if (res.gate.liveRequested) {
      console.log('接入判据  :', res.gate.doctorPass === true ? 'PASS' : res.gate.doctorPass === false ? 'FAIL' : '未执行');
      if (res.lceda.doctorVerdict && !res.lceda.doctorVerdict.pass) console.log('            ', res.lceda.doctorVerdict.reasons.join('；'));
    }
    for (const w of res.warnings) console.log('警告      :', w);
  } else {
    process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  }
  if (strict && !res.gate.strictPass) process.exitCode = 2;
}
