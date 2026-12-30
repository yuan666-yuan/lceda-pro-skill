// lceda-pro skill / pcb_delivery_check.js (v5.4) — 离线交付验收 + 功率/开尔文/泪滴 + BOM/CPL/DNP 四方对账 + SHA-256 清单（零依赖 Node）
// 输入 JSON 可包含：
//   - routeContext / lines / pads / vias / teardrops / components（mil 或 mm，支持 inspect_to_inventory 与 pcb_route_plan）
//   - powerSpecs: [{ net, currentA, oz?:1, dT?:10, internal?:false }]（IPC-2221 最窄段校核）
//   - kelvinPairs: [{ name, pNet, nNet, maxSkewMil?:120 }]（开尔文采样成对独立/同层/长度核查）
//   - nativeDesignators / components / dnpDesignators / thtOrManualDesignators（用于四方集合对账）
//   - bomFile / cplFile / exportDir（自动解析 CSV 或数组，核查 BOM/CPL/原生应装/DNP 四方一致，并计算逐文件 SHA-256）
// 用法：
//   node scripts/js/pcb_delivery_check.js board-snapshot.json [--export-dir C:/work/mfg] [--write-manifest C:/work/mfg/delivery-manifest.json]
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const calc = require('./pcb_calc.js');
const { runDeliverySoftGates } = require('../lib/delivery_soft_gates.js');

const MIL_PER_MM = 1 / 0.0254;
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

// v6.0：自动识别 UTF-16LE (FF FE) / UTF-16BE (FE FF) / UTF-8 BOM (EF BB BF) 编码
// 兼容嘉立创 EDA export_bom / export_pnp 实际导出的「UTF-16LE + Tab 分隔 .csv」文件。
function readTextAutoEncoding(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.slice(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.slice(3).toString('utf8');
  }
  // 无 BOM 但含大量 0x00 字节的 UTF-16LE 启发式兜底
  const sampleLen = Math.min(buf.length, 256);
  let zeroOdd = 0;
  for (let i = 1; i < sampleLen; i += 2) if (buf[i] === 0) zeroOdd += 1;
  if (sampleLen >= 16 && zeroOdd >= sampleLen / 4) return buf.toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

function detectDelimiter(headerLine) {
  let tabs = 0, commas = 0, semis = 0, inQ = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') inQ = !inQ;
    else if (!inQ) {
      if (ch === '\t') tabs++;
      else if (ch === ',') commas++;
      else if (ch === ';') semis++;
    }
  }
  if (tabs >= 1 && tabs >= commas) return '\t';
  if (semis > commas && commas === 0) return ';';
  return ',';
}

function parseCsvLine(line, delimiter) {
  const sep = delimiter || ',';
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (ch === sep && !inQ) {
      out.push(cur.trim()); cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

// 从 BOM / CPL CSV 提取位号集合（支持 UTF-16LE/UTF-8、Tab/逗号分隔、单行多逗号位号 "R1,R2,R3" 与 DNP 标记列）
function extractDesignatorsFromCsv(filePath, isBom) {
  const raw = readTextAutoEncoding(filePath);
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { designators: [], dnp: [], rows: 0 };
  const delimiter = detectDelimiter(lines[0]);
  const headers = parseCsvLine(lines[0], delimiter).map((h) => h.toLowerCase());
  const desIdx = headers.findIndex((h) => /designator|ref|位号|comment_ref/.test(h));
  const dnpIdx = headers.findIndex((h) => /dnp|mount|populate|贴片|不贴|status/.test(h));
  const idx = desIdx >= 0 ? desIdx : 0;
  const designators = new Set();
  const dnp = new Set();
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i], delimiter);
    const cell = cols[idx] || '';
    const tokens = cell.split(/[\s,;，；]+/).map((s) => s.trim()).filter((s) => /^[A-Za-z]+[0-9A-Za-z_]*$/.test(s));
    const dnpVal = dnpIdx >= 0 ? String(cols[dnpIdx] || '') : '';
    const isDnpRow = isBom && /^(dnp|no|false|0|不贴|空贴|nc)$/i.test(dnpVal.trim());
    for (const t of tokens) {
      if (isDnpRow) dnp.add(t);
      else designators.add(t);
    }
  }
  return { designators: Array.from(designators).sort(), dnp: Array.from(dnp).sort(), rows: lines.length - 1, delimiter };
}

function extractGeometry(raw) {
  const data = (raw && raw.value) ? raw.value : (raw && raw.data ? raw.data : raw);
  const rc = (data && data.routeContext) ? data.routeContext : (data || {});
  const lines = [];
  const rawLines = Array.isArray(rc.lines) ? rc.lines : (Array.isArray(data && data.lines) ? data.lines : []);
  for (const l of rawLines) {
    if (!l) continue;
    if (Array.isArray(l.start_mm) && Array.isArray(l.end_mm)) {
      lines.push({ net: String(l.net || ''), layer: Number(l.layer || 1), x1: l.start_mm[0] * MIL_PER_MM, y1: l.start_mm[1] * MIL_PER_MM, x2: l.end_mm[0] * MIL_PER_MM, y2: l.end_mm[1] * MIL_PER_MM, widthMil: Number(l.width_mm || 0.1524) * MIL_PER_MM });
    } else if (typeof l.x1 === 'number') {
      lines.push({ net: String(l.net || ''), layer: Number(l.layer || 1), x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, widthMil: Number(l.width || l.widthMil || 6) });
    }
  }
  if (Array.isArray(data && data.routes)) {
    for (const r of data.routes) {
      if (!r || !Array.isArray(r.points)) continue;
      for (let i = 1; i < r.points.length; i++) {
        const a = r.points[i - 1], b = r.points[i];
        lines.push({ net: String(r.net || ''), layer: Number(r.layer || 1), x1: a[0], y1: a[1], x2: b[0], y2: b[1], widthMil: Number(r.widthMil || r.width || 6) });
      }
    }
  }
  const pads = Array.isArray(rc.pads) ? rc.pads : (Array.isArray(data && data.pads) ? data.pads : []);
  const vias = Array.isArray(rc.vias) ? rc.vias : (Array.isArray(data && data.vias) ? data.vias : []);
  const teardrops = Array.isArray(data && data.teardrops) ? data.teardrops : null;
  const ratlines = (data && data.rats && typeof data.rats.total === 'number')
    ? data.rats.total
    : (Array.isArray(rc.ratlines) ? rc.ratlines.length : null);
  const nativeComps = Array.isArray(data && data.components)
    ? data.components.map((c) => (typeof c === 'string' ? c : String(c.designator || ''))).filter(Boolean)
    : (Array.isArray(raw && raw.nativeDesignators) ? raw.nativeDesignators.map(String) : []);
  return { lines, pads, vias, teardrops, ratlines, nativeComps, data };
}

function runDeliveryCheck(input, opts) {
  const o = opts || {};
  const g = extractGeometry(input);
  const findings = [];
  const verified = [];
  const unexecuted = [];

  // 1) 飞线完整性
  if (g.ratlines != null) {
    verified.push('ratlines');
    if (g.ratlines > 0) {
      findings.push({ category: 'ratline', severity: 'error', count: g.ratlines, message: '仍有 ' + g.ratlines + ' 条未连飞线，未达交付标准' });
    }
  } else {
    unexecuted.push('ratlines（输入未提供飞线计数，请结合 pcb_inspect / run_drc 复核）');
  }

  // 2) 功率走线载流/最窄段核查（复用 pcb_calc IPC-2221）
  const powerSpecs = Array.isArray(o.powerSpecs) ? o.powerSpecs : (Array.isArray(input && input.powerSpecs) ? input.powerSpecs : []);
  const powerReport = [];
  if (powerSpecs.length) {
    verified.push('powerRouting');
    for (const ps of powerSpecs) {
      const net = String(ps.net || '');
      const currentA = Number(ps.currentA || ps.current || 0);
      if (!net || !(currentA > 0)) continue;
      const oz = Number(ps.oz || 1);
      const dT = Number(ps.dT || 10);
      const internal = !!ps.internal;
      const req = calc.cmdWidth({ current: currentA, copper: oz, rise: dT, layer: internal ? 'inner' : 'outer' });
      const reqMil = req.min_width_mil;
      const netSegs = g.lines.filter((s) => s.net === net);
      if (!netSegs.length) {
        findings.push({ category: 'powerRouting', severity: 'error', net, currentA, requiredWidthMil: round(reqMil, 1), message: '功率网 ' + net + '（' + currentA + 'A）未找到任何走线几何' });
        powerReport.push({ net, currentA, requiredWidthMil: round(reqMil, 1), minWidthMil: null, passed: false });
        continue;
      }
      const minW = Math.min(...netSegs.map((s) => s.widthMil));
      const ok = minW >= reqMil - 0.1;
      powerReport.push({ net, currentA, oz, dT, requiredWidthMil: round(reqMil, 1), minWidthMil: round(minW, 1), segments: netSegs.length, passed: ok });
      if (!ok) {
        findings.push({ category: 'powerRouting', severity: 'error', net, currentA, minWidthMil: round(minW, 1), requiredWidthMil: round(reqMil, 1), message: '功率网 ' + net + '（' + currentA + 'A/' + oz + 'oz）最窄走线仅 ' + round(minW, 1) + 'mil < IPC-2221 要求 ' + round(reqMil, 1) + 'mil' });
      }
    }
  } else {
    unexecuted.push('powerRouting（未提供 powerSpecs，跳过 IPC-2221 载流核查）');
  }

  // 3) 开尔文采样核查
  const kelvinPairs = Array.isArray(o.kelvinPairs) ? o.kelvinPairs : (Array.isArray(input && input.kelvinPairs) ? input.kelvinPairs : []);
  const kelvinReport = [];
  if (kelvinPairs.length) {
    verified.push('kelvinSensing');
    for (const kp of kelvinPairs) {
      const pSegs = g.lines.filter((s) => s.net === kp.pNet);
      const nSegs = g.lines.filter((s) => s.net === kp.nNet);
      const lenOf = (arr) => arr.reduce((sum, s) => sum + Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0);
      const lp = lenOf(pSegs), ln = lenOf(nSegs);
      const pLayers = Array.from(new Set(pSegs.map((s) => s.layer)));
      const nLayers = Array.from(new Set(nSegs.map((s) => s.layer)));
      const issues = [];
      if (!pSegs.length || !nSegs.length) issues.push('缺失正/负采样走线');
      if (kp.pNet === kp.nNet) issues.push('正负采样网络同名（未独立开尔文走线）');
      if (pSegs.length && nSegs.length && Math.abs(lp - ln) > Number(kp.maxSkewMil || 120)) {
        issues.push('采样对长度差过大（' + round(Math.abs(lp - ln), 1) + 'mil）');
      }
      if (pLayers.length && nLayers.length && pLayers.join(',') !== nLayers.join(',')) {
        issues.push('正负采样未保持同层（P:' + pLayers.join(',') + ' vs N:' + nLayers.join(',') + '）');
      }
      kelvinReport.push({ name: kp.name || (kp.pNet + '/' + kp.nNet), pNet: kp.pNet, nNet: kp.nNet, pLengthMil: round(lp, 1), nLengthMil: round(ln, 1), issues, passed: issues.length === 0 });
      if (issues.length) {
        findings.push({ category: 'kelvinSensing', severity: 'warning', pair: kp.name || (kp.pNet + '/' + kp.nNet), issues, message: '开尔文采样对 ' + (kp.name || kp.pNet + '/' + kp.nNet) + ' 异常：' + issues.join('；') });
      }
    }
  } else {
    unexecuted.push('kelvinSensing（未提供 kelvinPairs，跳过开尔文采样核查）');
  }

  // 4) 泪滴覆盖核查
  const teardropReport = { checked: false, count: 0, targetJunctions: 0, coveragePct: null };
  if (g.teardrops != null) {
    verified.push('teardrops');
    teardropReport.checked = true;
    teardropReport.count = g.teardrops.length;
    const targetCount = g.pads.length + g.vias.length;
    teardropReport.targetJunctions = targetCount;
    if (targetCount > 0) teardropReport.coveragePct = round(Math.min(100, (g.teardrops.length / targetCount) * 100), 1);
    if (g.lines.length > 0 && g.teardrops.length === 0) {
      findings.push({ category: 'teardrop', severity: 'warning', message: '板面有 ' + g.lines.length + ' 段走线但泪滴记录为 0；投板收尾请核实是否已在主工程添加原生泪滴' });
    }
  } else {
    unexecuted.push('teardrops（输入未含 teardrops 记录；请在客户端添加原生泪滴后导出核查）');
  }

  // 5) 生产三件套落盘 + SHA-256 同源交付清单（v5.4）
  const exportDir = o.exportDir || (input && input.exportDir) || null;
  const deliverables = { checked: false, exportDir, gerber: false, bom: false, pnp: false, files: [] };
  let manifest = null;
  let bomCsvPath = o.bomFile || (input && input.bomFile) || null;
  let cplCsvPath = o.cplFile || (input && input.cplFile) || null;

  if (exportDir) {
    verified.push('deliverables');
    deliverables.checked = true;
    if (!fs.existsSync(exportDir)) {
      findings.push({ category: 'deliverables', severity: 'error', message: '导出目录不存在：' + exportDir });
    } else {
      const entries = fs.readdirSync(exportDir)
        .filter((f) => f !== 'delivery-manifest.json')
        .map((f) => ({ name: f, full: path.join(exportDir, f), stat: fs.statSync(path.join(exportDir, f)) }))
        .filter((e) => e.stat.isFile() && e.stat.size > 0);
      deliverables.files = entries.map((e) => e.name);
      deliverables.gerber = entries.some((e) => /gerber.*\.zip$|\.gtl$|\.gbl$/i.test(e.name));
      deliverables.bom = entries.some((e) => /bom.*\.(xlsx|csv)$/i.test(e.name));
      deliverables.pnp = entries.some((e) => /(pnp|cpl|pick|pos).*\.(xlsx|csv)$/i.test(e.name));
      if (!bomCsvPath) {
        const hit = entries.find((e) => /bom.*\.csv$/i.test(e.name));
        if (hit) bomCsvPath = hit.full;
      }
      if (!cplCsvPath) {
        const hit = entries.find((e) => /(pnp|cpl|pick|pos).*\.csv$/i.test(e.name));
        if (hit) cplCsvPath = hit.full;
      }
      const missing = [];
      if (!deliverables.gerber) missing.push('Gerber');
      if (!deliverables.bom) missing.push('BOM');
      if (!deliverables.pnp) missing.push('CPL/PnP');
      if (missing.length) {
        findings.push({ category: 'deliverables', severity: 'error', missing, message: '导出目录缺少生产文件：' + missing.join(', ') });
      }
      manifest = {
        schema: 'lceda-delivery-manifest/v1',
        generatedAt: new Date().toISOString(),
        project: (input && input.project) || null,
        exportDir: exportDir.replace(/\\/g, '/'),
        files: entries.map((e) => ({
          name: e.name,
          sizeBytes: e.stat.size,
          sha256: sha256File(e.full),
          mtime: e.stat.mtime.toISOString(),
        })),
      };
    }
  } else {
    unexecuted.push('deliverables（未指定 --export-dir，未核查 Gerber/BOM/CPL 落盘与 SHA-256 清单）');
  }

  // 6) v5.4：BOM / CPL / 原生应装 / DNP 四方集合对账
  const dnpSet = new Set((Array.isArray(input && input.dnpDesignators) ? input.dnpDesignators : []).map(String));
  const manualSet = new Set((Array.isArray(input && input.thtOrManualDesignators) ? input.thtOrManualDesignators : []).map(String));
  const bomList = Array.isArray(input && input.bomDesignators)
    ? input.bomDesignators.map(String)
    : (bomCsvPath && fs.existsSync(bomCsvPath) ? (() => { const r = extractDesignatorsFromCsv(bomCsvPath, true); for (const d of r.dnp) dnpSet.add(d); return r.designators; })() : null);
  const cplList = Array.isArray(input && input.cplDesignators)
    ? input.cplDesignators.map(String)
    : (cplCsvPath && fs.existsSync(cplCsvPath) ? extractDesignatorsFromCsv(cplCsvPath, false).designators : null);

  let reconciliation = null;
  if (g.nativeComps.length || bomList || cplList) {
    verified.push('bomCplReconciliation');
    const nativeSet = new Set(g.nativeComps);
    const expectedMounted = new Set(g.nativeComps.filter((d) => !dnpSet.has(d)));
    const bomSet = bomList ? new Set(bomList) : null;
    const cplSet = cplList ? new Set(cplList) : null;

    const missingInBom = bomSet && expectedMounted.size ? Array.from(expectedMounted).filter((d) => !bomSet.has(d)) : [];
    const missingInCpl = cplSet && expectedMounted.size ? Array.from(expectedMounted).filter((d) => !cplSet.has(d) && !manualSet.has(d)) : [];
    const dnpLeakedToCpl = cplSet ? Array.from(dnpSet).filter((d) => cplSet.has(d)) : [];
    const cplNotInBom = (bomSet && cplSet) ? Array.from(cplSet).filter((d) => !bomSet.has(d)) : [];
    const bomExtraNotInNative = (bomSet && nativeSet.size) ? Array.from(bomSet).filter((d) => !nativeSet.has(d)) : [];

    reconciliation = {
      nativeCount: nativeSet.size,
      dnpCount: dnpSet.size,
      expectedMountedCount: expectedMounted.size,
      bomCount: bomSet ? bomSet.size : null,
      cplCount: cplSet ? cplSet.size : null,
      missingInBom, missingInCpl, dnpLeakedToCpl, cplNotInBom, bomExtraNotInNative,
      passed: missingInBom.length === 0 && missingInCpl.length === 0 && dnpLeakedToCpl.length === 0 && cplNotInBom.length === 0 && bomExtraNotInNative.length === 0,
    };
    if (missingInBom.length) findings.push({ category: 'bomCplReconciliation', severity: 'error', subType: 'missingInBom', designators: missingInBom, message: '原生应装器件在 BOM 中缺失：' + missingInBom.join(', ') });
    if (missingInCpl.length) findings.push({ category: 'bomCplReconciliation', severity: 'error', subType: 'missingInCpl', designators: missingInCpl, message: '原生贴片器件在 CPL 中缺失（非 DNP/手焊）：' + missingInCpl.join(', ') });
    if (dnpLeakedToCpl.length) findings.push({ category: 'bomCplReconciliation', severity: 'error', subType: 'dnpLeakedToCpl', designators: dnpLeakedToCpl, message: 'DNP 不贴器件误出现在 CPL 坐标文件中：' + dnpLeakedToCpl.join(', ') });
    if (cplNotInBom.length) findings.push({ category: 'bomCplReconciliation', severity: 'error', subType: 'cplNotInBom', designators: cplNotInBom, message: 'CPL 坐标中存在 BOM 未列出的位号：' + cplNotInBom.join(', ') });
    if (bomExtraNotInNative.length) findings.push({ category: 'bomCplReconciliation', severity: 'error', subType: 'bomExtraNotInNative', designators: bomExtraNotInNative, message: 'BOM 中存在原生工程未定义的幽灵位号：' + bomExtraNotInNative.join(', ') });
  } else {
    unexecuted.push('bomCplReconciliation（未提供原生器件清单或 BOM/CPL CSV，跳过四方对账）');
  }


  // 7) v5.8 第10段可选软门禁：BOM 阶梯价/SMT 换料费、USB 首烧预警、接口线序清单。
  // 软门禁只提示（warning/info），不改变 ok 判定；价格/清单数据缺失标 UNMEASURED。
  // 显式 softGates:false 可关闭；默认开启但 findings 仅在有相关输入或显式开启时并入，
  // 避免无数据时给旧工作流刷 UNMEASURED 警告（softGates 字段始终给出状态）。
  const softInput = Object.assign({}, input, o);
  const softGates = (o.softGates === false || (input && input.softGates === false))
    ? { status: 'DISABLED', findings: [] }
    : runDeliverySoftGates({
        bomLines: softInput.bomLines, boardQty: softInput.boardQty,
        smtChangeFeePerPart: softInput.smtChangeFeePerPart,
        components: Array.isArray(softInput.components) ? softInput.components : g.nativeComps.map((d) => ({ designator: d })),
        nets: softInput.nets || softInput.netNames,
        interfaces: softInput.interfaces,
      });
  const softRelevant = o.softGates === true || (input && input.softGates === true)
    || softInput.bomLines || softInput.interfaces
    || (Array.isArray(softInput.components) && softInput.components.some((c) => c && (c.library || c.value || c.mpn)));
  if (softRelevant && softGates.findings) for (const f of softGates.findings) findings.push(f);

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  return {
    ok: errorCount === 0,
    tool: 'pcb_delivery_check',
    code: errorCount === 0 ? 'OK' : 'DELIVERY_ISSUES',
    message: errorCount === 0
      ? '离线交付审查通过（已验证 ' + verified.length + ' 项，未执行 ' + unexecuted.length + ' 项，警告 ' + findings.length + ' 项）'
      : '离线交付审查检出 ' + errorCount + ' 项错误，禁止投板',
    evidence: { verified, unexecuted },
    powerReport,
    kelvinReport,
    teardropReport,
    deliverables,
    reconciliation,
    softGates,
    manifest,
    findings,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { runDeliveryCheck, extractGeometry, extractDesignatorsFromCsv, readTextAutoEncoding, detectDelimiter, sha256File, runDeliverySoftGates };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let file = null, exportDir = null, bomFile = null, cplFile = null, writeManifest = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--export-dir') exportDir = args[++i];
    else if (args[i] === '--bom') bomFile = args[++i];
    else if (args[i] === '--cpl') cplFile = args[++i];
    else if (args[i] === '--write-manifest') writeManifest = args[++i];
    else if (!file) file = args[i];
  }
  const raw = file ? fs.readFileSync(file, 'utf8') : fs.readFileSync(0, 'utf8');
  const res = runDeliveryCheck(JSON.parse(raw), { exportDir, bomFile, cplFile });
  if (writeManifest && res.manifest) {
    fs.writeFileSync(writeManifest, JSON.stringify(res.manifest, null, 2) + '\n', 'utf8');
  }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  if (!res.ok) process.exit(1);
}
