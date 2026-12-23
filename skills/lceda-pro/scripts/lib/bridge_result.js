// lceda-pro skill / bridge_result.js (v5.8 stage 11, external-bridge interfaces)
// Offline format + verdict validation for results produced by EXTERNAL tools
// (ngspice, a Gerber geometry/LVS engine, KiPI/OpenEMS-class solvers).
//
// Boundaries:
// - Zero third-party dependencies; only the Node built-in crypto module.
// - This module never runs a simulator, never parses Gerber copper, and
//   never touches the EDA canvas. It only checks whether a result record
//   is complete enough to support the verdict it claims.
// - A record that is merely well-formed is not evidence. Synthetic example
//   records are capped at UNMEASURED no matter how good their numbers look.
//
// Verdict discipline (see references/external-bridges.md):
// - Simulator exit code 0 alone is never a PASS.
// - Numeric assertions with expected value + tolerance are mandatory.
// - The simulator log must have been scanned for convergence-failure
//   signatures; any hit is a FAIL even when the exit code is 0.
// - The simulated deck is pinned by SHA-256; every device model source is
//   declared per designator, and a missing model is "not_in_source",
//   never silently replaced by an ideal model.
'use strict';

const crypto = require('crypto');

const MODEL_SOURCES = ['manufacturer', 'estimated', 'not_in_source'];
const POWER_SOURCES = ['datasheet', 'measured', 'estimated', 'not_in_source'];
const HASH_RE = /^sha256:[0-9a-f]{64}$/;

// Convergence-failure signatures scanned in simulator logs. Matching is
// case-insensitive and line based so a hit can be quoted back verbatim.
// This list is deliberately explicit: extend it here (with a test) when a
// real log shows a new failure wording; never delete an entry to make a
// failing run pass.
const CONVERGENCE_FAILURE_SIGNATURES = [
  { id: 'no-convergence', pattern: /no convergence/i },
  { id: 'failed-to-converge', pattern: /fail(?:ed|ure)? to converge/i },
  { id: 'convergence-failed', pattern: /convergence (?:failed|failure|not achieved)/i },
  { id: 'gmin-stepping-failed', pattern: /gmin stepping failed/i },
  { id: 'source-stepping-failed', pattern: /source stepping failed/i },
  { id: 'timestep-too-small', pattern: /time ?step too small/i },
  { id: 'singular-matrix', pattern: /singular matrix/i },
  { id: 'operating-point-failed', pattern: /(?:dc )?operating point (?:failed|not found|could not)/i },
  { id: 'iteration-limit', pattern: /(?:maximum|iteration) (?:number of )?iterations? (?:exceeded|reached|limit)/i },
];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}
function nonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function sha256Hex(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
  return 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex');
}
function isSha256(value) {
  return typeof value === 'string' && HASH_RE.test(value);
}

// Scan simulator log text for convergence-failure signatures.
// Returns [{ signature, line, excerpt }] with 1-based line numbers.
function scanConvergenceFailures(logText) {
  const hits = [];
  if (typeof logText !== 'string') return hits;
  const lines = logText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    for (const sig of CONVERGENCE_FAILURE_SIGNATURES) {
      if (sig.pattern.test(lines[i])) {
        hits.push({ signature: sig.id, line: i + 1, excerpt: lines[i].trim().slice(0, 200) });
        break;
      }
    }
  }
  return hits;
}

// One numeric assertion: { id, quantity?, expected, actual,
// toleranceAbs?, toleranceRel?, unit? }. At least one tolerance is
// mandatory; a missing actual is UNMEASURED, never a pass.
function evaluateAssertion(assertion) {
  const a = isPlainObject(assertion) ? assertion : {};
  const out = {
    id: nonEmptyString(a.id) ? a.id : null,
    quantity: nonEmptyString(a.quantity) ? a.quantity : null,
    unit: nonEmptyString(a.unit) ? a.unit : null,
    expected: isFiniteNumber(a.expected) ? a.expected : null,
    actual: isFiniteNumber(a.actual) ? a.actual : null,
    allowedDeviation: null,
    deviation: null,
    status: 'UNMEASURED',
    problems: [],
  };
  if (!out.id) out.problems.push('assertion 缺少 id');
  if (!isFiniteNumber(a.expected)) out.problems.push('assertion 缺少有限数值 expected');
  const hasAbs = isFiniteNumber(a.toleranceAbs) && a.toleranceAbs >= 0;
  const hasRel = isFiniteNumber(a.toleranceRel) && a.toleranceRel >= 0;
  if ((a.toleranceAbs != null && !hasAbs) || (a.toleranceRel != null && !hasRel)) {
    out.problems.push('toleranceAbs/toleranceRel 必须是非负有限数值');
  }
  if (!hasAbs && !hasRel) out.problems.push('assertion 必须给出 toleranceAbs 或 toleranceRel（容差必填）');
  if (out.problems.length) return out;
  out.allowedDeviation = (hasAbs ? a.toleranceAbs : 0) + (hasRel ? a.toleranceRel * Math.abs(a.expected) : 0);
  if (!isFiniteNumber(a.actual)) {
    out.problems.push('assertion 缺少实测 actual，未测不得算通过');
    return out;
  }
  out.deviation = Math.abs(a.actual - a.expected);
  out.status = out.deviation <= out.allowedDeviation ? 'PASS' : 'FAIL';
  return out;
}

function baseResult(kind) {
  return {
    kind,
    valid: true,          // record format is internally consistent
    verdict: 'UNMEASURED', // PASS / FAIL / UNMEASURED the evidence supports
    pass: false,
    detail: null,          // partial / unknown / not_in_source / stale / synthetic
    errors: [],            // format or claim inconsistencies
    warnings: [],
    missing: [],           // evidence still needed before PASS is possible
  };
}

function finishVerdict(r, record) {
  r.pass = r.verdict === 'PASS';
  const claimed = isPlainObject(record) && typeof record.status === 'string'
    ? record.status.toUpperCase() : null;
  if (claimed && claimed !== r.verdict) {
    r.valid = false;
    r.errors.push('记录自称 status=' + claimed + '，但证据只支持 ' + r.verdict + '，不得按自称结论引用');
  }
  if (r.errors.length) r.valid = false;
  return r;
}

// Shared caps that apply to every bridge kind: synthetic examples and
// records without an identified external tool can never be PASS evidence.
function applyEvidenceCaps(r, record, toolField) {
  if (record.evidenceClass === 'synthetic-example') {
    r.detail = r.detail || 'synthetic';
    r.missing.push('真实运行证据（本记录是合成格式示例，不是运行结果）');
    return true;
  }
  if (record.evidenceClass !== 'real-run') {
    r.detail = r.detail || 'unknown';
    r.missing.push('evidenceClass 必须声明为 real-run（合成示例请用 synthetic-example）');
    return true;
  }
  const tool = record[toolField];
  if (!isPlainObject(tool) || !nonEmptyString(tool.name) || !nonEmptyString(tool.version)) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push(toolField + '.name 与 ' + toolField + '.version（外部工具身份与版本必填）');
    return true;
  }
  return false;
}

// SPICE result record. Required shape (references/external-bridges.md §2):
// { kind:'spice', status, evidenceClass, simulator:{name,version},
//   command?, exitCode, deckHash, deckFile?, logFile?,
//   assertions:[...], modelSources:[{designator, source, modelRef?, note?}],
//   convergenceScan:{ scanned:true, hits:[...] } and/or logText }
// opts: { deckText?, expectedDesignators?[] }
function validateSpiceResult(record, opts) {
  const r = baseResult('spice');
  const x = isPlainObject(record) ? record : {};
  const o = isPlainObject(opts) ? opts : {};
  r.assertionResults = [];
  r.convergenceHits = [];

  if (x.kind !== 'spice') r.errors.push('kind 必须是 "spice"');

  // Deck identity: the exact deck that ran is pinned by SHA-256.
  if (!isSha256(x.deckHash)) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push('deckHash（sha256:<64 位小写十六进制>，对实际运行的 deck 文件计算）');
  } else if (typeof o.deckText === 'string' && sha256Hex(o.deckText) !== x.deckHash) {
    r.detail = 'stale';
    r.missing.push('deckHash 与所给 deck 内容不一致，旧结果不得套用到新 deck');
  }

  // Exit code is recorded, but 0 alone proves nothing.
  let exitFailed = false;
  if (!Number.isInteger(x.exitCode)) {
    r.detail = r.detail || 'unknown';
    r.missing.push('exitCode（仿真进程退出码必填；退出码 0 本身不算通过）');
  } else if (x.exitCode !== 0) {
    exitFailed = true;
  }

  // Numeric assertions are mandatory.
  if (!Array.isArray(x.assertions) || x.assertions.length === 0) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push('assertions[]（至少一条带期望值与容差的数值断言；无断言不得 PASS）');
  } else {
    r.assertionResults = x.assertions.map(evaluateAssertion);
    const seenIds = new Set();
    for (const a of r.assertionResults) {
      if (a.id) {
        if (seenIds.has(a.id)) r.errors.push('assertions 存在重复 id: ' + a.id);
        seenIds.add(a.id);
      }
      for (const p of a.problems) r.errors.push((a.id || '(无 id)') + ': ' + p);
    }
  }

  // Convergence-failure signature scan is mandatory. Empty/whitespace logText
  // does not satisfy the scan requirement (prevents forged empty-log PASS).
  const scan = isPlainObject(x.convergenceScan) ? x.convergenceScan : null;
  const logHits = nonEmptyString(x.logText) ? scanConvergenceFailures(x.logText) : null;
  if (logHits) r.convergenceHits = logHits;
  else if (scan && Array.isArray(scan.hits)) r.convergenceHits = scan.hits;
  if (!logHits && !(scan && scan.scanned === true && Array.isArray(scan.hits))) {
    r.detail = r.detail || 'unknown';
    r.missing.push('convergenceScan（必须扫描非空仿真日志的收敛失败签名，或附非空 logText 由校验器扫描）');
  }
  if (logHits && scan && Array.isArray(scan.hits) && scan.hits.length !== logHits.length) {
    r.errors.push('convergenceScan.hits 与 logText 实扫结果不一致，以实扫为准且记录不可信');
  }

  // Per-designator model sources; missing models stay visible.
  const declared = new Map();
  if (!Array.isArray(x.modelSources) || x.modelSources.length === 0) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push('modelSources[]（每个器件逐个声明 manufacturer/estimated/not_in_source）');
  } else {
    for (const m of x.modelSources) {
      if (!isPlainObject(m) || !nonEmptyString(m.designator)) {
        r.errors.push('modelSources 每项必须有 designator');
        continue;
      }
      if (declared.has(m.designator)) r.errors.push('modelSources 位号重复: ' + m.designator);
      declared.set(m.designator, m);
      if (!MODEL_SOURCES.includes(m.source)) {
        r.errors.push(m.designator + ' 的 source 必须是 ' + MODEL_SOURCES.join('/'));
      } else if (m.source === 'not_in_source') {
        r.detail = r.detail || 'not_in_source';
        r.missing.push(m.designator + ' 无模型（not_in_source）：补厂家模型或缩小仿真范围，不许用理想模型默默顶替');
      } else {
        if (!nonEmptyString(m.modelRef)) {
          r.errors.push(m.designator + ' 声明为 ' + m.source + ' 时必须给 modelRef（模型名/文件/出处）');
        }
        if (m.source === 'estimated') {
          r.warnings.push(m.designator + ' 使用估算模型' + (nonEmptyString(m.note) ? '（' + m.note + '）' : '（未写估算依据）') + '，结论引用时必须披露');
        }
      }
    }
  }
  if (Array.isArray(o.expectedDesignators)) {
    for (const d of o.expectedDesignators) {
      if (!declared.has(d)) {
        r.detail = r.detail || 'not_in_source';
        r.missing.push('modelSources 缺少位号 ' + d + ' 的模型来源声明');
      }
    }
  }

  const capped = applyEvidenceCaps(r, x, 'simulator');
  if (!nonEmptyString(x.command)) r.warnings.push('未记录实际运行命令 command，复现性弱');

  const assertionFailed = r.assertionResults.some((a) => a.status === 'FAIL');
  const assertionUnmeasured = r.assertionResults.some((a) => a.status === 'UNMEASURED');
  if (exitFailed || assertionFailed || r.convergenceHits.length > 0) {
    // A demonstrated failure stays FAIL even if other evidence is missing.
    r.verdict = 'FAIL';
    r.detail = null;
    if (exitFailed) r.warnings.push('仿真进程退出码非 0: ' + x.exitCode);
    if (r.convergenceHits.length) {
      r.warnings.push('日志命中收敛失败签名 ' + r.convergenceHits.length + ' 处，退出码为 0 也不算通过');
    }
  } else if (!capped && !r.missing.length && !r.errors.length && !assertionUnmeasured
      && r.assertionResults.length > 0) {
    r.verdict = 'PASS';
    r.detail = null;
  } else {
    r.verdict = 'UNMEASURED';
    r.detail = r.detail || 'unknown';
  }
  return finishVerdict(r, x);
}

function checkHashField(r, record, field, label) {
  if (!isSha256(record[field])) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push(field + '（' + label + '，sha256:<64 位小写十六进制>）');
    return false;
  }
  return true;
}

// Gerber real-copper LVS result record (§3 of the bridge reference):
// { kind:'gerber-lvs', status, evidenceClass, engine:{name,version},
//   gerberHash, drillHash, referenceNetlistHash, layersChecked:[...],
//   coverage:{ netsExpected, netsChecked, padsExpected, padsChecked },
//   opens:[{net, endpoints:[...], layer?}],
//   shorts:[{nets:[a,b,...], layer?, location?{x,y,unit}}],
//   unmatchedEndpoints?:[...] }
function validateGerberLvsResult(record) {
  const r = baseResult('gerber-lvs');
  const x = isPlainObject(record) ? record : {};
  if (x.kind !== 'gerber-lvs') r.errors.push('kind 必须是 "gerber-lvs"');
  checkHashField(r, x, 'gerberHash', '实际送检的 Gerber 包哈希');
  checkHashField(r, x, 'drillHash', '钻孔文件哈希，孔壁连通靠它');
  checkHashField(r, x, 'referenceNetlistHash', '对照网表哈希');

  if (!Array.isArray(x.layersChecked) || x.layersChecked.length === 0) {
    r.detail = r.detail || 'partial';
    r.missing.push('layersChecked[]（实际重建并比对的铜层清单）');
  }
  const cov = isPlainObject(x.coverage) ? x.coverage : {};
  for (const pair of [['netsExpected', 'netsChecked'], ['padsExpected', 'padsChecked']]) {
    const expected = cov[pair[0]];
    const checked = cov[pair[1]];
    if (!Number.isInteger(expected) || expected < 0 || !Number.isInteger(checked) || checked < 0) {
      r.detail = r.detail || 'partial';
      r.missing.push('coverage.' + pair[0] + '/' + pair[1] + '（覆盖计数必填，缺了无法证明查全）');
    } else if (expected === 0) {
      r.detail = 'partial';
      r.missing.push('coverage.' + pair[0] + '=0，零网/零焊盘空检不得判 PASS');
    } else if (checked < expected) {
      r.detail = 'partial';
      r.missing.push('coverage ' + pair[1] + '=' + checked + ' < ' + pair[0] + '=' + expected + '，只查了部分');
    } else if (checked > expected) {
      r.errors.push('coverage.' + pair[1] + ' 大于 ' + pair[0] + '，计数自相矛盾');
    }
  }

  const opens = Array.isArray(x.opens) ? x.opens : null;
  const shorts = Array.isArray(x.shorts) ? x.shorts : null;
  if (!opens) { r.detail = r.detail || 'unknown'; r.missing.push('opens[]（开路清单，无开路也要显式给空数组）'); }
  if (!shorts) { r.detail = r.detail || 'unknown'; r.missing.push('shorts[]（短路清单，无短路也要显式给空数组）'); }
  for (const o of opens || []) {
    if (!isPlainObject(o) || !nonEmptyString(o.net) || !Array.isArray(o.endpoints) || o.endpoints.length < 2) {
      r.errors.push('opens 每项必须有 net 与至少两个 endpoints（哪两个端点断开）');
    }
  }
  for (const s of shorts || []) {
    if (!isPlainObject(s) || !Array.isArray(s.nets) || s.nets.length < 2) {
      r.errors.push('shorts 每项必须有至少两个 nets（哪几个网被铜连到一起）');
    }
  }
  const unmatched = Array.isArray(x.unmatchedEndpoints) ? x.unmatchedEndpoints : [];
  if (unmatched.length) {
    r.detail = r.detail || 'partial';
    r.missing.push('unmatchedEndpoints 非空（' + unmatched.length + ' 个端点没对上网表），覆盖不完整');
  }

  const capped = applyEvidenceCaps(r, x, 'engine');
  if ((opens && opens.length) || (shorts && shorts.length)) {
    r.verdict = 'FAIL';
    r.detail = null;
  } else if (!capped && !r.missing.length && !r.errors.length) {
    r.verdict = 'PASS';
    r.detail = null;
  } else {
    r.verdict = 'UNMEASURED';
    r.detail = r.detail || 'unknown';
  }
  return finishVerdict(r, x);
}

// SI/PI/thermal handoff package manifest (§4): what is fed to the external
// solver. "ready" means the package is complete enough to hand over; it is
// not a simulation result and never a PASS by itself.
function validateSipiThermalPackage(manifest) {
  const r = baseResult('sipi-thermal-package');
  const x = isPlainObject(manifest) ? manifest : {};
  r.ready = false;
  if (x.kind !== 'sipi-thermal-package') r.errors.push('kind 必须是 "sipi-thermal-package"');

  const stackup = isPlainObject(x.stackup) ? x.stackup : {};
  if (!Array.isArray(stackup.layers) || stackup.layers.length === 0) {
    r.missing.push('stackup.layers[]（逐层：name/type/thicknessMm，介质层还要 dk）');
  } else {
    stackup.layers.forEach((layer, i) => {
      const at = 'stackup.layers[' + i + ']';
      if (!isPlainObject(layer) || !nonEmptyString(layer.name) || !nonEmptyString(layer.type)) {
        r.errors.push(at + ' 必须有 name 与 type（copper/dielectric）');
        return;
      }
      if (!isFiniteNumber(layer.thicknessMm) || layer.thicknessMm <= 0) {
        r.errors.push(at + ' (' + layer.name + ') thicknessMm 必须是正数');
      }
      if (layer.type === 'dielectric' && (!isFiniteNumber(layer.dk) || layer.dk <= 0)) {
        r.detail = r.detail || 'not_in_source';
        r.missing.push(at + ' (' + layer.name + ') 缺 dk，SI/PI 求解无从下手，不许猜');
      }
      if (layer.type === 'copper' && layer.copperThicknessUm != null
          && (!isFiniteNumber(layer.copperThicknessUm) || layer.copperThicknessUm <= 0)) {
        r.errors.push(at + ' (' + layer.name + ') copperThicknessUm 必须是正数');
      }
    });
  }
  if (!nonEmptyString(stackup.source)) {
    r.warnings.push('stackup.source 未声明（板厂叠层报告/预设估算要分清，预设只是初筛）');
  }

  if (!Array.isArray(x.gerberFiles) || x.gerberFiles.length === 0) {
    r.missing.push('gerberFiles[]（逐文件 name/layer/sha256）');
  } else {
    for (const f of x.gerberFiles) {
      if (!isPlainObject(f) || !nonEmptyString(f.name)) {
        r.errors.push('gerberFiles 每项必须有 name');
      } else if (!isSha256(f.sha256)) {
        r.detail = r.detail || 'not_in_source';
        r.missing.push('gerberFiles 中 ' + f.name + ' 缺 sha256，无法证明喂给求解器的是哪一版铜皮');
      }
    }
  }
  checkHashField(r, x, 'drillHash', '钻孔文件哈希');

  if (!Array.isArray(x.powerTable) || x.powerTable.length === 0) {
    r.missing.push('powerTable[]（逐器件 designator/powerW/source，热与 PI 都靠它）');
  } else {
    for (const p of x.powerTable) {
      if (!isPlainObject(p) || !nonEmptyString(p.designator)) {
        r.errors.push('powerTable 每项必须有 designator');
        continue;
      }
      if (!isFiniteNumber(p.powerW) || p.powerW < 0) {
        r.errors.push(p.designator + ' 的 powerW 必须是非负有限数值（瓦）');
      }
      if (!POWER_SOURCES.includes(p.source)) {
        r.errors.push(p.designator + ' 的 source 必须是 ' + POWER_SOURCES.join('/'));
      } else if (p.source === 'not_in_source') {
        r.detail = r.detail || 'not_in_source';
        r.missing.push(p.designator + ' 功耗无来源（not_in_source），不许填 0 蒙混');
      } else if (p.source === 'estimated') {
        r.warnings.push(p.designator + ' 功耗为估算值，结论引用时必须披露');
      }
    }
  }

  if (!isPlainObject(x.boundaryConditions) || Object.keys(x.boundaryConditions).length === 0) {
    r.missing.push('boundaryConditions（环境温度/风速/散热条件或端口激励，缺了结果不可比）');
  }
  if (!Array.isArray(x.targets) || x.targets.length === 0) {
    r.missing.push('targets[]（先定判据再跑：每项 id/quantity 与 min 或 max 限值）');
  } else {
    for (const t of x.targets) {
      if (!isPlainObject(t) || !nonEmptyString(t.id) || (!isFiniteNumber(t.min) && !isFiniteNumber(t.max))) {
        r.errors.push('targets 每项必须有 id 且至少给 min/max 之一');
      } else if (isFiniteNumber(t.min) && isFiniteNumber(t.max) && t.min > t.max) {
        r.errors.push('targets ' + t.id + ' 限值矛盾：min (' + t.min + ') > max (' + t.max + ')');
      }
    }
  }

  r.ready = !r.errors.length && !r.missing.length;
  r.verdict = 'UNMEASURED'; // a package manifest is an input, not a result
  r.detail = r.detail || (r.ready ? 'unknown' : 'partial');
  r.valid = !r.errors.length;
  return r;
}

// SI/PI/thermal result record: metrics judged against pre-declared limits.
// { kind:'sipi-thermal', status, evidenceClass, solver:{name,version},
//   packageHash, assumptions:[...],
//   metrics:[{id, quantity?, actual, min?, max?, unit?}] }
function validateSipiThermalResult(record) {
  const r = baseResult('sipi-thermal');
  const x = isPlainObject(record) ? record : {};
  r.metricResults = [];
  if (x.kind !== 'sipi-thermal') r.errors.push('kind 必须是 "sipi-thermal"');
  checkHashField(r, x, 'packageHash', '输入包清单哈希，结果必须能追溯到哪一版输入');
  if (!Array.isArray(x.assumptions) || x.assumptions.length === 0) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push('assumptions[]（模型简化/端口/网格/边界假设逐条声明）');
  }
  if (!Array.isArray(x.metrics) || x.metrics.length === 0) {
    r.detail = r.detail || 'not_in_source';
    r.missing.push('metrics[]（至少一条带限值的数值指标；无指标不得 PASS）');
  } else {
    for (const m of x.metrics) {
      const item = isPlainObject(m) ? m : {};
      const res = {
        id: nonEmptyString(item.id) ? item.id : null,
        actual: isFiniteNumber(item.actual) ? item.actual : null,
        min: isFiniteNumber(item.min) ? item.min : null,
        max: isFiniteNumber(item.max) ? item.max : null,
        unit: nonEmptyString(item.unit) ? item.unit : null,
        status: 'UNMEASURED',
      };
      if (!res.id) r.errors.push('metrics 每项必须有 id');
      if (res.min != null && res.max != null && res.min > res.max) {
        r.errors.push((res.id || '(无 id)') + ' 限值矛盾：min (' + res.min + ') > max (' + res.max + ')');
      }
      if (res.min == null && res.max == null) {
        r.errors.push((res.id || '(无 id)') + ' 必须预先给 min/max 限值，跑完再定限值不算判定');
      } else if (res.actual == null) {
        r.detail = r.detail || 'unknown';
        r.missing.push((res.id || '(无 id)') + ' 缺实测 actual');
      } else {
        res.status = ((res.min == null || res.actual >= res.min)
          && (res.max == null || res.actual <= res.max)) ? 'PASS' : 'FAIL';
      }
      r.metricResults.push(res);
    }
  }
  const capped = applyEvidenceCaps(r, x, 'solver');
  if (r.metricResults.some((m) => m.status === 'FAIL')) {
    r.verdict = 'FAIL';
    r.detail = null;
  } else if (!capped && !r.missing.length && !r.errors.length && r.metricResults.length > 0
      && r.metricResults.every((m) => m.status === 'PASS')) {
    r.verdict = 'PASS';
    r.detail = null;
  } else {
    r.verdict = 'UNMEASURED';
    r.detail = r.detail || 'unknown';
  }
  return finishVerdict(r, x);
}

function validateBridgeRecord(record, opts) {
  const kind = isPlainObject(record) ? record.kind : null;
  if (kind === 'spice') return validateSpiceResult(record, opts);
  if (kind === 'gerber-lvs') return validateGerberLvsResult(record);
  if (kind === 'sipi-thermal-package') return validateSipiThermalPackage(record);
  if (kind === 'sipi-thermal') return validateSipiThermalResult(record);
  const r = baseResult(kind || null);
  r.valid = false;
  r.errors.push('未知 kind: ' + String(kind) + '（应为 spice/gerber-lvs/sipi-thermal-package/sipi-thermal）');
  return r;
}

// Static syntax sanity check for SPICE deck templates without ngspice.
// Never replaces a real ngspice run: evidence is always UNMEASURED.
function checkSpiceDeckStatic(deckText) {
  const errors = [];
  const warnings = [];
  if (!nonEmptyString(deckText)) {
    return { ok: false, evidence: 'UNMEASURED', errors: ['deck 内容为空'], warnings, stats: { lines: 0 } };
  }
  const lines = deckText.split(/\r?\n/);
  const trimmed = lines.map((l) => l.trim());
  const hasEnd = trimmed.some((l) => /^\.end\b/i.test(l) && !/^\.endc\b/i.test(l));
  if (!hasEnd) errors.push('deck 缺少 .end 结束语句');
  const analyses = trimmed.filter((l) => /^\.(op|dc|ac|tran)\b/i.test(l));
  const controlOpens = trimmed.filter((l) => /^\.control\b/i.test(l)).length;
  const controlCloses = trimmed.filter((l) => /^\.endc\b/i.test(l)).length;
  if (controlOpens !== controlCloses) errors.push('.control / .endc 块未配对（open=' + controlOpens + ', close=' + controlCloses + '）');
  const inControlAnalysis = controlOpens > 0 && trimmed.some((l) => /^(op|dc|ac|tran)\b/i.test(l));
  if (!analyses.length && !inControlAnalysis) errors.push('deck 缺少仿真分析语句（.op/.dc/.ac/.tran）');
  const bodyLines = trimmed.slice(1).filter((l) => l && !l.startsWith('*') && !l.startsWith('.'));
  const hasGround = bodyLines.some((l) => /(?:^|\s)0(?:\s|$)/.test(l));
  if (!hasGround) warnings.push('未检测到参考地节点 0，请核对参考地连接');
  const placeholders = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/\{\{[^}]+\}\}|<TODO>|<REPLACE/i.test(lines[i])) placeholders.push(i + 1);
  }
  if (placeholders.length) warnings.push('deck 含未替换占位符（行 ' + placeholders.join(', ') + '），送 ngspice 前须填实');
  return {
    ok: errors.length === 0,
    evidence: 'UNMEASURED',
    errors,
    warnings,
    stats: { lines: lines.length, bodyLines: bodyLines.length, analyses: analyses.length, controlBlocks: controlOpens },
  };
}

module.exports = {
  MODEL_SOURCES,
  POWER_SOURCES,
  CONVERGENCE_FAILURE_SIGNATURES,
  sha256Hex,
  isSha256,
  scanConvergenceFailures,
  evaluateAssertion,
  checkSpiceDeckStatic,
  validateSpiceResult,
  validateGerberLvsResult,
  validateSipiThermalPackage,
  validateSipiThermalResult,
  validateBridgeRecord,
};
