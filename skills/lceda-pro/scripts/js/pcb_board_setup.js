// lceda-pro skill / pcb_board_setup.js (v5.7)
// 板框、叠层核对、pcb_calc 兼容规则建议与禁布计划。
// 唯一可写图元：confirmed:true + dryRun:false 时通过官方 Polyline API 创建 11 层闭合板框。
// DRC 仅探测/按需调用官方 overwriteCurrentRuleConfiguration；禁布始终只输出计划，不创建 Region。
// 叠层数值复制自本 skill v5.6 的 rules/jlc-stackups.json（避免 invoke 环境依赖 require/fs）；
// 原表上游：agent-eda-flow，MIT License，Copyright 2026 Jeason Liu，见 references/upstream-distillation.md。
const TOOL = 'pcb_board_setup';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const MM_PER_MIL = 0.0254;
const MIL_PER_MM = 1 / MM_PER_MIL;
const MM2_PER_OZ = 0.0348;
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** p) / 10 ** p;
const isObj = (v) => !!(v && typeof v === 'object' && !Array.isArray(v));
const msgOf = (e) => String(e == null ? (e === null ? 'null' : 'undefined') : (e.message || (e.error && e.error.message)) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const UNKNOWN_NEXT_ACTION = '先只用 pcb_inspect 或官方只读 API 回读 11 层板框、primitiveId、bbox、闭合与持久化状态；禁止自动重试或重复 create。仅在只读回读确认未创建且未落盘后，才允许人工重新发送。';
const { resolveMutationOutcome } = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_MUTATION_OUTCOME__) return globalThis.__LCEDA_MUTATION_OUTCOME__;
  if (typeof require === 'function') {
    try { return require('../lib/mutation_outcome.js'); } catch (e) { /* Node 沙箱回退；invoke 由运行器注入 */ }
  }
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/mutation_outcome.js', 'lib/mutation_outcome.js', '../lib/mutation_outcome.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
    if (process.mainModule && typeof process.mainModule.require === 'function') return process.mainModule.require(process.cwd() + '/scripts/lib/mutation_outcome.js');
  }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/mutation_outcome.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'MUTATION_OUTCOME_MODULE_UNAVAILABLE' });
})();
// v5.8 8.5 返工：四工具统一走 mutation_outcome 共享裁决（超时=unknown、不自动重试、回读再判定）。
function adjudicateOutcome(outcome) {
  if (outcome === 'unknown') return resolveMutationOutcome({ writeAttempted: true, readbackStatus: 'UNMEASURED' });
  if (outcome === 'success') return resolveMutationOutcome({ writeAttempted: true, writeConfirmed: true, readbackStatus: 'PASS' });
  return resolveMutationOutcome({ writeAttempted: false, readbackStatus: 'UNMEASURED' });
}
function withOutcome(result, data, outcome) {
  const adjudicated = adjudicateOutcome(outcome);
  result.outcome = adjudicated.outcome;
  if (data) {
    if (!data.outlineStages) {
      const notRequested = A.dryRun !== false || !A.outline;
      data.outlineStages = { plan: 'UNMEASURED', write: notRequested ? 'NOT_REQUESTED' : 'UNMEASURED', readback: notRequested ? 'NOT_REQUESTED' : 'UNMEASURED' };
    }
    data.outcome = adjudicated.outcome;
    if (adjudicated.outcome === 'unknown') {
      result.retryAllowed = adjudicated.retryAllowed;
      result.nextAction = UNKNOWN_NEXT_ACTION;
      data.retryAllowed = adjudicated.retryAllowed;
      data.nextAction = UNKNOWN_NEXT_ACTION;
    }
  }
  return result;
}
const fail = (code, message, project, data) => withOutcome({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 }, data, 'failure');
const unknown = (code, message, project, data) => withOutcome({ ok: false, tool: TOOL, code, message, project: project || null, data: data || null, warnings: W, elapsedMs: now() - T0 }, data, 'unknown');
const ok = (project, data, message) => withOutcome({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: data || null, warnings: W, elapsedMs: now() - T0 }, data, 'success');

// 与 rules/jlc-stackups.json / pcb_calc.js 相同的 22 套起算值；脚本运行时不直接读写工程文件。
const STACKUPS = [
  { code: 'JLC04161H-7628', layers: 4, thicknessMm: 1.6, prepregHmil: 8.28, er: 4.4, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04161H-3313', layers: 4, thicknessMm: 1.6, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04161H-1080', layers: 4, thicknessMm: 1.6, prepregHmil: 3.01, er: 3.91, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04161H-2116', layers: 4, thicknessMm: 1.6, prepregHmil: 4.60, er: 4.16, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04121H-7628', layers: 4, thicknessMm: 1.2, prepregHmil: 8.28, er: 4.4, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04121H-3313', layers: 4, thicknessMm: 1.2, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04101H-3313', layers: 4, thicknessMm: 1.0, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04101H-1080', layers: 4, thicknessMm: 1.0, prepregHmil: 3.01, er: 3.91, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04081H-3313', layers: 4, thicknessMm: 0.8, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC04162H-7628-2OZ', layers: 4, thicknessMm: 1.6, prepregHmil: 8.28, er: 4.4, outerCuOz: 2, innerCuOz: 1 },
  { code: 'JLC-2L-1.6MM', layers: 2, thicknessMm: 1.6, prepregHmil: 59, er: 4.5, outerCuOz: 1, innerCuOz: 0 },
  { code: 'JLC-2L-1.2MM', layers: 2, thicknessMm: 1.2, prepregHmil: 44, er: 4.5, outerCuOz: 1, innerCuOz: 0 },
  { code: 'JLC-2L-1.0MM', layers: 2, thicknessMm: 1.0, prepregHmil: 36.5, er: 4.5, outerCuOz: 1, innerCuOz: 0 },
  { code: 'JLC-2L-0.8MM', layers: 2, thicknessMm: 0.8, prepregHmil: 28.7, er: 4.5, outerCuOz: 1, innerCuOz: 0 },
  { code: 'JLC06161H-3313', layers: 6, thicknessMm: 1.6, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC06161H-2116', layers: 6, thicknessMm: 1.6, prepregHmil: 4.55, er: 4.16, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC06161H-1080', layers: 6, thicknessMm: 1.6, prepregHmil: 3.01, er: 3.91, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC08161H-3313', layers: 8, thicknessMm: 1.6, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC08161H-2116', layers: 8, thicknessMm: 1.6, prepregHmil: 4.55, er: 4.16, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC10161H-3313', layers: 10, thicknessMm: 1.6, prepregHmil: 3.91, er: 4.1, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC12161H-3313', layers: 12, thicknessMm: 1.6, prepregHmil: 4.55, er: 4.16, outerCuOz: 1, innerCuOz: 0.5 },
  { code: 'JLC12161H-1080', layers: 12, thicknessMm: 1.6, prepregHmil: 3.01, er: 3.91, outerCuOz: 1, innerCuOz: 0.5 },
];

const profileFallbacks = [];
const stackupFallbacks = [];
function profileAt(path) {
  let cur = A.profile;
  for (const key of path.split('.')) {
    if (!isObj(cur) || cur[key] === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}
function prof(path, fallback) {
  const value = profileAt(path);
  if (value !== undefined) return value;
  profileFallbacks.push({ path, value: fallback, source: 'code-fallback' });
  return fallback;
}
function invalid(message) { throw Object.assign(new Error(message), { code: 'INVALID_PARAM' }); }
function positive(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) invalid(label + ' 必须是有限正数');
  return value;
}
function unitFactor(unit) {
  const u = String(unit || 'mil').toLowerCase();
  if (u === 'mil') return 1;
  if (u === 'mm') return MIL_PER_MM;
  invalid('units 只能是 mil 或 mm，收到 ' + unit);
}
function bboxOf(points) {
  return {
    minX: Math.min(...points.map((p) => p.x)), minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)), maxY: Math.max(...points.map((p) => p.y)),
  };
}
function cleanBBox(box) {
  if (!box) return null;
  const b = { minX: round(box.minX, 3), minY: round(box.minY, 3), maxX: round(box.maxX, 3), maxY: round(box.maxY, 3) };
  b.width = round(b.maxX - b.minX, 3); b.height = round(b.maxY - b.minY, 3);
  return b;
}
function polygonMetrics(points) {
  let twiceArea = 0, perimeter = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i], q = points[(i + 1) % points.length];
    twiceArea += p.x * q.y - q.x * p.y;
    perimeter += Math.hypot(q.x - p.x, q.y - p.y);
  }
  return { areaMil2: Math.abs(twiceArea) / 2, perimeterMil: perimeter, signedAreaMil2: twiceArea / 2 };
}
function orient2(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
function segmentsCross(a, b, c, d) {
  const o1 = orient2(a, b, c), o2 = orient2(a, b, d), o3 = orient2(c, d, a), o4 = orient2(c, d, b);
  return ((o1 > 1e-7 && o2 < -1e-7) || (o1 < -1e-7 && o2 > 1e-7))
    && ((o3 > 1e-7 && o4 < -1e-7) || (o3 < -1e-7 && o4 > 1e-7));
}
function validateSimplePolygon(points) {
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      if (segmentsCross(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length])) return false;
    }
  }
  return true;
}
function roundedRectPoints(x, y, w, h, r) {
  if (r === 0) return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const pts = [{ x: x + r, y }, { x: x + w - r, y }];
  const corners = [
    { cx: x + w - r, cy: y + r, start: -90 },
    { cx: x + w - r, cy: y + h - r, start: 0 },
    { cx: x + r, cy: y + h - r, start: 90 },
    { cx: x + r, cy: y + r, start: 180 },
  ];
  for (const c of corners) {
    for (let i = 1; i <= 8; i += 1) {
      const a = (c.start + i * 90 / 8) * Math.PI / 180;
      pts.push({ x: c.cx + r * Math.cos(a), y: c.cy + r * Math.sin(a) });
    }
  }
  if (Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 1e-7) pts.pop();
  return pts;
}
function normalizeOutline(raw) {
  if (!isObj(raw)) return null;
  const factor = unitFactor(raw.units || raw.unit || A.units || A.unit || 'mil');
  const type = String(raw.type || raw.shape || (raw.points ? 'polygon' : 'rectangle')).toLowerCase();
  let points = [], cornerRadiusMil = 0, analytical = null;
  if (type === 'polygon' || type === 'polyline') {
    if (!Array.isArray(raw.points) || raw.points.length < 3) invalid('outline.points 至少需要 3 个顶点');
    points = raw.points.map((p, i) => {
      const x = Array.isArray(p) ? p[0] : p && p.x;
      const y = Array.isArray(p) ? p[1] : p && p.y;
      if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) invalid('outline.points[' + i + '] 坐标必须是有限数');
      return { x: x * factor, y: y * factor };
    });
    if (points.length > 1 && Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y) < 1e-7) points.pop();
    if (points.length < 3) invalid('闭合重复点去除后至少需要 3 个顶点');
    for (let i = 0; i < points.length; i += 1) {
      const q = points[(i + 1) % points.length];
      if (Math.hypot(points[i].x - q.x, points[i].y - q.y) < 1e-7) invalid('outline 含连续重复顶点');
    }
    const metrics = polygonMetrics(points);
    if (metrics.areaMil2 < 1e-6) invalid('outline 多边形面积必须大于 0');
    if (!validateSimplePolygon(points)) invalid('outline 多边形不能自交');
  } else if (type === 'rectangle' || type === 'rect' || type === 'rounded-rectangle' || type === 'roundedrect') {
    const rect = isObj(raw.rect) ? raw.rect : raw;
    const x = num(rect.x, 0) * factor, y = num(rect.y, 0) * factor;
    const w = positive(rect.width != null ? rect.width : rect.w, 'outline.width') * factor;
    const h = positive(rect.height != null ? rect.height : rect.h, 'outline.height') * factor;
    const radiusInput = rect.cornerRadius != null ? rect.cornerRadius : (rect.radius != null ? rect.radius : 0);
    if (typeof radiusInput !== 'number' || !Number.isFinite(radiusInput) || radiusInput < 0) invalid('outline.cornerRadius 必须是非负有限数');
    cornerRadiusMil = radiusInput * factor;
    if (cornerRadiusMil > Math.min(w, h) / 2 + 1e-7) invalid('outline.cornerRadius 不能超过短边的一半');
    points = roundedRectPoints(x, y, w, h, cornerRadiusMil);
    analytical = {
      areaMil2: w * h - (4 - Math.PI) * cornerRadiusMil * cornerRadiusMil,
      perimeterMil: 2 * (w + h) - 8 * cornerRadiusMil + 2 * Math.PI * cornerRadiusMil,
    };
  } else invalid('outline.type 只能是 rectangle 或 polygon');
  const measured = polygonMetrics(points);
  const metrics = analytical || measured;
  const box = bboxOf(points);
  return {
    shape: type === 'polygon' || type === 'polyline' ? 'polygon' : (cornerRadiusMil > 0 ? 'rounded-rectangle' : 'rectangle'),
    layer: 11, units: 'mil', points: points.map((p) => ({ x: round(p.x, 6), y: round(p.y, 6) })),
    bbox: cleanBBox(box), areaMil2: round(metrics.areaMil2, 3), perimeterMil: round(metrics.perimeterMil, 3),
    cornerRadiusMil: round(cornerRadiusMil, 3),
    areaMm2: round(metrics.areaMil2 * MM_PER_MIL * MM_PER_MIL, 4), perimeterMm: round(metrics.perimeterMil * MM_PER_MIL, 4),
    cornerRadiusMm: round(cornerRadiusMil * MM_PER_MIL, 4),
    validation: { valid: true, closed: true, simple: true, pointCount: points.length, errors: [], warnings: analytical ? ['圆角以每角 8 段折线离散；面积/周长字段采用解析值'] : [] },
    _rawPoints: points,
  };
}
function polygonSource(outline) {
  const src = ['M', round(outline._rawPoints[0].x, 6), round(outline._rawPoints[0].y, 6)];
  for (let i = 1; i < outline._rawPoints.length; i += 1) src.push('L', round(outline._rawPoints[i].x, 6), round(outline._rawPoints[i].y, 6));
  src.push('Z');
  return src;
}
function rectangleSource(outline) {
  const box = bboxOf(outline._rawPoints);
  return ['R', round(box.minX, 6), round(box.maxY, 6), round(box.maxX - box.minX, 6), round(box.maxY - box.minY, 6), 0, outline.cornerRadiusMil];
}
function publicOutline(outline) {
  if (!outline) return null;
  const copy = Object.assign({}, outline);
  delete copy._rawPoints;
  return copy;
}
function manualPlan(outline, mountingHoles) {
  if (!outline) return null;
  return {
    status: 'UNMEASURED', layer: 11, closed: true, units: 'mil',
    instructions: [
      '在嘉立创 EDA 专业版 PCB 编辑器选择板框层（11 / BoardOutline）。',
      '按 coordinates 顺序绘制闭合折线，最后一点回到第一点；不要用铜层走线代替板框。',
      '完成后用 pcb_inspect 回读 11 层图元和 bbox；实机闭合与尺寸尚未验证（UNMEASURED）。',
    ],
    coordinates: outline._rawPoints.map((p, i) => ({ index: i + 1, xMil: round(p.x, 3), yMil: round(p.y, 3), xMm: round(p.x * MM_PER_MIL, 4), yMm: round(p.y * MM_PER_MIL, 4) })),
    closeTo: { xMil: round(outline._rawPoints[0].x, 3), yMil: round(outline._rawPoints[0].y, 3) },
    bbox: outline.bbox, cornerRadiusMil: outline.cornerRadiusMil,
    mountingHoles: mountingHoles ? mountingHoles.items : [],
  };
}

function selectStackup() {
  let raw = A.stackup;
  if (raw == null && A.stackupCode != null) raw = A.stackupCode;
  if (raw == null && (A.copperLayers != null || A.outerCuOz != null || A.outerCopperOz != null)) {
    raw = { layers: A.copperLayers, outerCuOz: A.outerCuOz != null ? A.outerCuOz : A.outerCopperOz, innerCuOz: A.innerCuOz != null ? A.innerCuOz : A.innerCopperOz };
  }
  if (raw == null) return null;
  let selected = null;
  if (typeof raw === 'string') {
    const key = raw.trim().toUpperCase();
    if (!key) invalid('stackup code 不能为空');
    const exact = STACKUPS.find((s) => s.code.toUpperCase() === key);
    const matches = exact ? [exact] : STACKUPS.filter((s) => s.code.toUpperCase().includes(key));
    if (matches.length !== 1) invalid(matches.length ? '叠层 code 不唯一: ' + raw : '未知叠层 code: ' + raw);
    selected = Object.assign({}, matches[0], { source: '22-preset-code' });
  } else if (isObj(raw)) {
    if (raw.code) {
      const key = String(raw.code).trim().toUpperCase();
      const preset = STACKUPS.find((s) => s.code.toUpperCase() === key);
      if (!preset) invalid('未知叠层 code: ' + raw.code);
      selected = Object.assign({}, preset, raw, { source: '22-preset-code+overrides' });
    } else {
      selected = Object.assign({}, raw, { source: 'explicit' });
      selected.layers = raw.layers != null ? raw.layers : raw.copperLayers;
      selected.outerCuOz = raw.outerCuOz != null ? raw.outerCuOz : (raw.outerCopperOz != null ? raw.outerCopperOz : raw.copperOz);
      selected.innerCuOz = raw.innerCuOz != null ? raw.innerCuOz : raw.innerCopperOz;
    }
  } else invalid('stackup 必须是 22 套预设 code 或显式对象');
  selected.layers = num(selected.layers, null);
  if (!Number.isInteger(selected.layers) || selected.layers < 2 || selected.layers % 2 !== 0) invalid('stackup.layers 必须是 >=2 的偶数');
  selected.outerCuOz = num(selected.outerCuOz, num(A.profile && A.profile.board && A.profile.board.baseCopperOz, NaN));
  if (!(selected.outerCuOz > 0)) invalid('显式 stackup 必须提供正数 outerCuOz（或 profile.board.baseCopperOz）');
  if (selected.innerCuOz == null) {
    selected.innerCuOz = selected.layers === 2 ? 0 : 0.5;
    stackupFallbacks.push({ path: 'stackup.innerCuOz', value: selected.innerCuOz, source: 'code-fallback' });
  }
  if (!(selected.innerCuOz >= 0)) invalid('stackup.innerCuOz 必须是非负数');
  if (!(selected.prepregHmil > 0)) {
    selected.prepregHmil = selected.prepregHmm > 0 ? selected.prepregHmm * MIL_PER_MM : 8.28;
    stackupFallbacks.push({ path: 'stackup.prepregHmil', value: selected.prepregHmil, source: 'code-fallback', note: '仅用于阻抗初筛' });
  }
  if (!(selected.er > 0)) {
    selected.er = 4.4;
    stackupFallbacks.push({ path: 'stackup.er', value: 4.4, source: 'code-fallback', note: '仅用于阻抗初筛' });
  }
  return selected;
}
function stackupCopperOz(raw) {
  const layers = raw && Array.isArray(raw.layers) ? raw.layers.filter((l) => l && (l.kind === 'copper' || l.layerId === 1 || l.layerId === 2)) : [];
  const unit = String(raw && raw.unit || 'mm').toLowerCase();
  const mmFactor = { mm: 1, mil: MM_PER_MIL, um: 0.001, 'µm': 0.001, inch: 25.4, in: 25.4 }[unit];
  const toMm = (v) => mmFactor === undefined ? NaN : v * mmFactor;
  const ozOf = layers.map((l) => ({ id: l.layerId, value: toMm(num(l.thickness, NaN)) / 0.035 }));
  const oz = ozOf.filter((l) => Number.isFinite(l.value));
  if (!mmFactor || oz.length !== layers.length) return { count: layers.length, outer: null, inner: null };
  const outer = oz.filter((l) => l.id === 1 || l.id === 2).map((l) => l.value);
  const inner = oz.filter((l) => l.id !== 1 && l.id !== 2).map((l) => l.value);
  return { count: layers.length, outer: outer.length ? Math.max(...outer) : null, inner: inner.length ? Math.max(...inner) : (layers.length === 2 ? 0 : null) };
}
function compareField(checks, field, expected, actual, unit, tolerance) {
  if (expected == null) return;
  const item = { field, expected, actual: actual == null ? 'UNMEASURED' : actual, unit };
  if (actual == null || !Number.isFinite(actual)) checks.push(Object.assign(item, { match: null, status: 'UNMEASURED' }));
  else {
    const match = tolerance === 0 ? actual === expected : Math.abs(actual - expected) <= tolerance;
    checks.push(Object.assign(item, { match, status: match ? 'PASS' : 'FAIL', delta: round(actual - expected, 5) }));
  }
}
async function checkStackup(selected, capabilities) {
  if (!selected) return null;
  if (!capabilities.stackupRead) return { status: 'UNMEASURED', match: null, diffs: [], checks: [], unmeasured: ['eda.pcb_Layer.getStackup unavailable'], actual: null };
  let raw;
  try { raw = await eda.pcb_Layer.getStackup(); } catch (e) {
    return { status: 'UNMEASURED', match: null, diffs: [], checks: [], unmeasured: [msgOf(e)], actual: null };
  }
  // 当前仅存在 API 返回样例，未在真实工程证明单位/图元形状和叠层次序。
  if (!raw || !Array.isArray(raw.layers)) return { status: 'UNMEASURED', match: null, diffs: [], checks: [], unmeasured: ['getStackup 返回缺少 layers'], actual: raw || null };
  const copper = stackupCopperOz(raw), checks = [];
  const unit = String(raw.unit || 'mm').toLowerCase();
  const mmFactor = { mm: 1, mil: MM_PER_MIL, um: 0.001, 'µm': 0.001, inch: 25.4, in: 25.4 }[unit];
  const toMm = (v) => mmFactor === undefined ? NaN : num(v, NaN) * mmFactor;
  const copperKeys = raw.layers.filter((l) => l && l.kind === 'copper').map((l) => l.layerId);
  const dielectricCount = raw.layers.filter((l) => l && l.kind === 'dielectric').length;
  const copperLayoutValid = copper.count === selected.layers && new Set(copperKeys).size === copper.count && copperKeys.includes(1) && copperKeys.includes(2)
    && dielectricCount > 0;
  if (!mmFactor || !copperLayoutValid) {
    return {
      status: 'UNMEASURED', match: null, diffs: [], checks: [], unmeasured: [mmFactor ? 'layers/copper 图元不足或 ID 缺失/重复，无法核对铜厚' : 'getStackup.unit 未知，无法换算'],
      actual: { totalThickness: raw.totalThickness, unit: raw.unit, copper },
      note: '只核对已识别的铜/介质图元，不把缺失、未识别单位猜测为 PASS；不替代板厂叠层/阻抗报告。',
    };
  }
  if (selected.layers > 2 || selected.innerCuOz === 0) compareField(checks, 'layers', selected.layers, copper.count, 'layers', 0);
  compareField(checks, 'outerCuOz', selected.outerCuOz, copper.outer, 'oz', 0.05);
  if (selected.layers > 2 || selected.innerCuOz === 0) compareField(checks, 'innerCuOz', selected.innerCuOz, copper.inner, 'oz', 0.05);
  compareField(checks, 'totalThicknessMm', num(selected.thicknessMm, null), toMm(raw.totalThickness), 'mm', 0.02);
  const dielectric = raw.layers.find((l) => l && l.kind === 'dielectric' && l.thickness != null && l.permittivity != null);
  if (dielectric) {
    compareField(checks, 'prepregMm', selected.prepregHmil * MM_PER_MIL, toMm(dielectric.thickness), 'mm', 0.03);
    compareField(checks, 'er', selected.er, num(dielectric.permittivity, null), '', 0.08);
  } else { checks.push({ field: 'prepregMm', status: 'UNMEASURED' }); checks.push({ field: 'er', status: 'UNMEASURED' }); }
  const diffs = checks.filter((c) => c.match === false), unmeasured = checks.filter((c) => c.match == null).map((c) => c.field);
  // 在 [thickness, totalThickness, thickness] 的已知 mock schema 下未检出差异，不等于实机叠层通过。
  const mockMatch = diffs.length ? false : (unmeasured.length ? null : checks.length ? true : null);
  return {
    status: diffs.length ? 'FAIL' : 'UNMEASURED',
    match: null, mockMatch, diffs, checks, unmeasured: unmeasured.concat(diffs.length ? [] : ['liveStackupSchemaUnverified']),
    actual: { totalThickness: raw.totalThickness, unit: raw.unit, copper },
    note: '只核对当前工程读回与选定起算值；叠层匹配需同构叠层实测，mockMatch 不是通过认证，差分厚度/介质顺序未经官方回执确认；不替代板厂叠层/阻抗报告。',
  };
}

// 以下公式与 pcb_calc.js 保持同常量、同舍入；mock 对同输入逐字段比较。
function calcWidth(current, rise, oz, layer, margin) {
  const k = layer === 'outer' ? 0.048 : 0.024;
  const area = (current * margin / (k * rise ** 0.44)) ** (1 / 0.725);
  const wMil = area / ((oz * MM2_PER_OZ) * MIL_PER_MM);
  return { command: 'width', input: { current_A: current, margin, temp_rise_C: rise, copper_oz: oz, layer }, min_width_mm: round(wMil * MM_PER_MIL, 3), min_width_mil: round(wMil, 1), area_mil2: round(area, 1) };
}
function calcZ0(w, h, t, er) {
  const z0 = 87 / Math.sqrt(er + 1.41) * Math.log(5.98 * h / (0.8 * w + t));
  const eeff = (er + 1) / 2 + (er - 1) / 2 / Math.sqrt(1 + 12 * h / w);
  return { command: 'z0', type: 'microstrip', input: { w_mm: round(w, 4), h_mm: round(h, 4), t_mm: round(t, 4), er }, z0_ohm: round(z0, 2), eeff: round(eeff, 3), tpd_ps_per_mm: round(3.3356 * Math.sqrt(eeff), 3) };
}
function calcZdiff(w, s, h, t, er) {
  const z0 = 87 / Math.sqrt(er + 1.41) * Math.log(5.98 * h / (0.8 * w + t));
  const eeff = (er + 1) / 2 + (er - 1) / 2 / Math.sqrt(1 + 12 * h / w);
  const zdiff = 2 * z0 * (1 - 0.48 * Math.exp(-0.96 * s / h));
  return { command: 'zdiff', type: 'microstrip', input: { w_mm: round(w, 4), s_mm: round(s, 4), h_mm: round(h, 4), t_mm: round(t, 4), er }, z0_single_ohm: round(z0, 2), zdiff_ohm: round(zdiff, 2), eeff: round(eeff, 3) };
}
function calcVia(current, drill, plating, rise) {
  const area = Math.PI * drill * MIL_PER_MM * (plating / 1000) * MIL_PER_MM;
  const currentPerVia = 0.048 * rise ** 0.44 * area ** 0.725;
  return { command: 'via', input: { drill_mm: round(drill, 3), plating_um: plating, temp_rise_C: rise, target_current_A: current }, barrel_area_mil2: round(area, 1), max_current_per_via_A: round(currentPerVia, 2), vias_needed: Math.max(1, Math.ceil(current / Math.max(currentPerVia * 0.6, 0.01))) };
}
function makeRulePlan(selected) {
  if (!selected) return null;
  const fourPlus = selected.layers >= 4;
  const current = positive(num(A.currentA, num(A.ruleCurrentA, 1)), 'currentA');
  const rise = positive(num(A.tempRiseC, 10), 'tempRiseC');
  const configuredWidth = positive(num(prof('widthMil.signal', fourPlus ? 5 : 6), 6), 'profile.widthMil.signal');
  const diffWidth = positive(num(prof('widthMil.diffPair', fourPlus ? 5 : 6), 6), 'profile.widthMil.diffPair');
  const diffGap = positive(num(prof('clearanceMil.diffGap', fourPlus ? 5 : 6), 6), 'profile.clearanceMil.diffGap');
  const profileClearance = positive(num(prof('clearanceMil.signal', fourPlus ? 5 : 6), 6), 'profile.clearanceMil.signal');
  const fabClearance = positive(num(prof(selected.outerCuOz >= 1.8 ? 'clearanceMil.min2oz' : 'clearanceMil.min1oz', selected.outerCuOz >= 1.8 ? 6.3 : 4), 4), 'profile clearance floor');
  const viaCfg = prof('via.signal', { hole: 12, diameter: 20 });
  const hole = positive(num(viaCfg && viaCfg.hole, 12), 'profile.via.signal.hole');
  const annular = positive(num(prof('review.minAnnularRingMil', 4), 4), 'profile.review.minAnnularRingMil');
  const diameter = Math.max(positive(num(viaCfg && viaCfg.diameter, 20), 'profile.via.signal.diameter'), hole + 2 * annular);
  const widthCalc = calcWidth(current, rise, selected.outerCuOz, 'outer', 1);
  const singleWidth = Math.max(configuredWidth, widthCalc.min_width_mil, fabClearance);
  const hMm = selected.prepregHmil * MM_PER_MIL, tMm = selected.outerCuOz * MM2_PER_OZ;
  const z0Calc = calcZ0(singleWidth * MM_PER_MIL, hMm, tMm, selected.er);
  const diffCalc = calcZdiff(diffWidth * MM_PER_MIL, diffGap * MM_PER_MIL, hMm, tMm, selected.er);
  const viaCalc = calcVia(current, hole * MM_PER_MIL, 25, rise);
  const minClearance = Math.max(profileClearance, fabClearance);
  return {
    source: 'selected-stackup + pcb_calc-compatible IPC-2221/IPC-2141', verification: 'UNMEASURED',
    note: '以下仅为 pcb_calc 同公式计算建议，不是板厂工艺/阻抗承诺，也不是 DRC 或实测通过；正式投板以板厂叠层与阻抗报告为准。',
    stackup: { code: selected.code || null, layers: selected.layers, outerCuOz: selected.outerCuOz, innerCuOz: selected.innerCuOz, prepregHmil: selected.prepregHmil, er: selected.er, source: selected.source },
    singleEndedWidthMil: round(singleWidth, 2), differentialWidthMil: diffWidth, differentialGapMil: diffGap,
    minimumClearanceMil: minClearance, via: { holeMil: hole, diameterMil: round(diameter, 2), platingUm: 25, targetCurrentA: current, viasNeeded: viaCalc.vias_needed },
    returnViaMaxDistMil: num(prof('review.returnViaMaxDistMil', fourPlus ? 70 : 80), fourPlus ? 70 : 80),
    singleEnded: { configuredWidthMil: configuredWidth, widthMil: round(singleWidth, 2), widthCalculation: widthCalc, impedanceCalculation: z0Calc },
    differential: { widthMil: diffWidth, gapMil: diffGap, impedanceCalculation: diffCalc },
    minimumClearance: { mil: minClearance, mm: round(minClearance * MM_PER_MIL, 4), source: 'max(profile.clearanceMil.signal, fabrication floor)' },
    pcbCalc: {
      widthArgv: ['width', '--current', String(current), '--rise', String(rise), '--oz', String(selected.outerCuOz), '--layer', 'outer'],
      z0Argv: ['z0', '--type', 'microstrip', '--w', String(singleWidth * MM_PER_MIL), '--h', String(hMm), '--t', String(tMm), '--er', String(selected.er)],
      zdiffArgv: ['zdiff', '--type', 'microstrip', '--w', String(diffWidth * MM_PER_MIL), '--s', String(diffGap * MM_PER_MIL), '--h', String(hMm), '--t', String(tMm), '--er', String(selected.er)],
      viaArgv: ['via', '--current', String(current), '--drill', String(hole * MM_PER_MIL), '--plating', '25', '--rise', String(rise)],
    },
  };
}

function detectCapabilities() {
  const fn = (obj, name) => !!(obj && typeof obj[name] === 'function');
  if (!eda || typeof eda !== 'object') return { objectAvailable: false, note: 'eda 对象不可用；不声称任何 API 能力。' };
  return {
    polylineCreate: fn(eda.pcb_PrimitivePolyline, 'create'),
    polylineGet: fn(eda.pcb_PrimitivePolyline, 'get') || fn(eda.pcb_PrimitivePolyline, 'getAll'),
    polylineDelete: fn(eda.pcb_PrimitivePolyline, 'delete'),
    lineDelete: fn(eda.pcb_PrimitiveLine, 'delete'),
    arcDelete: fn(eda.pcb_PrimitiveArc, 'delete'),
    polygonCreate: fn(eda.pcb_MathPolygon, 'createPolygon'),
    primitiveFind: fn(eda.pcb_Primitive, 'findPrimitives'),
    primitiveBBox: fn(eda.pcb_Primitive, 'getPrimitivesBBox'),
    documentSave: fn(eda.pcb_Document, 'save'),
    stackupRead: fn(eda.pcb_Layer, 'getStackup'),
    drcRead: fn(eda.pcb_Drc, 'getCurrentRuleConfiguration'),
    drcWrite: fn(eda.pcb_Drc, 'overwriteCurrentRuleConfiguration'),
    componentRead: fn(eda.pcb_PrimitiveComponent, 'getAll'),
    componentBBox: fn(eda.pcb_Primitive, 'getPrimitivesBBox'),
    padRead: fn(eda.pcb_PrimitiveComponent, 'getAllPinsByPrimitiveId'),
    regionCreateDetectedOnly: fn(eda.pcb_PrimitiveRegion, 'create'),
    note: '仅为官方 API 存在性探测；不代表实机调用成功，regionCreate 在本工具中绝不调用。',
  };
}
async function snapshot() {
  try {
    if (!eda || typeof eda !== 'object' || !eda.dmt_Project) return { open: false };
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function waitProject(timeoutMs) {
  if (!eda || typeof eda !== 'object') return null;
  try {
    if (typeof eda.dmt_Project.getCurrentProjectInfo !== 'function') return null;
  } catch (e) { return null; }
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const p = await eda.dmt_Project.getCurrentProjectInfo();
      if (p) {
        const boards = await eda.dmt_Board.getAllBoardsInfo();
        if (Array.isArray(boards) && boards.length) return p;
      }
    } catch (e) { /* 工程加载中 */ }
    await sleep(100);
  }
  try { return await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) { return null; }
}
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab || (await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('打开/激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(100);
}
async function readOldOutline(capabilities) {
  if (!capabilities.primitiveFind || !capabilities.primitiveBBox) return { status: 'UNMEASURED', primitiveIds: [], bbox: null, areaMil2: null, perimeterMil: null, cornerRadiusMil: null, measurementStatus: 'UNMEASURED' };
  const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
  const items = page && Array.isArray(page.items) ? page.items : [];
  const ids = items.map((it) => it.primitiveId).filter(Boolean);
  if (!ids.length) return { status: 'NOT_FOUND', primitiveIds: [], primitiveItems: items, bbox: null, areaMil2: null, perimeterMil: null, cornerRadiusMil: null, measurementStatus: 'NOT_FOUND' };
  const box = await eda.pcb_Primitive.getPrimitivesBBox(ids);
  return {
    status: box ? 'MEASURED_BBOX' : 'UNMEASURED', primitiveIds: ids, primitiveItems: items, bbox: cleanBBox(box),
    areaMil2: null, perimeterMil: null, cornerRadiusMil: null,
    areaStatus: 'UNMEASURED', perimeterStatus: 'UNMEASURED', cornerRadiusStatus: 'UNMEASURED',
    note: '旧板框仅由官方 findPrimitives/getPrimitivesBBox 回读；非矩形面积、周长和圆角不按 bbox 猜测。',
  };
}
function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (dx === 0 && dy === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function pointInside(p, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i], b = points[j];
    if (((a.y > p.y) !== (b.y > p.y)) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function planMountingHoles(outline, oldOutline) {
  const input = Array.isArray(A.mountingHoles) ? A.mountingHoles : [];
  const points = outline ? outline._rawPoints : null;
  const items = input.map((h, index) => {
    const factor = unitFactor(h.units || h.unit || (outline && A.outline && (A.outline.units || A.outline.unit)) || A.units || 'mil');
    const x = positiveOrZero(h.x, 'mountingHoles[' + index + '].x') * factor;
    const y = positiveOrZero(h.y, 'mountingHoles[' + index + '].y') * factor;
    const diameter = positive(h.diameter != null ? h.diameter : h.diameterMil, 'mountingHoles[' + index + '].diameter') * (h.diameterMil != null && h.diameter == null ? 1 : factor);
    let edge = null, inside = null, status = 'UNMEASURED';
    if (points) {
      edge = Math.min(...points.map((p, i) => pointSegmentDistance({ x, y }, p, points[(i + 1) % points.length])));
      inside = pointInside({ x, y }, points);
      status = inside && edge >= diameter / 2 ? 'PLANNED' : 'FAIL';
    } else if (oldOutline && oldOutline.bbox) {
      const b = oldOutline.bbox;
      edge = Math.min(x - b.minX, b.maxX - x, y - b.minY, b.maxY - y);
      inside = x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
      status = inside && edge >= diameter / 2 ? 'PLANNED_BBOX_ONLY' : 'FAIL';
    }
    return {
      id: h.id || h.designator || ('MH' + (index + 1)), xMil: round(x, 3), yMil: round(y, 3),
      xMm: round(x * MM_PER_MIL, 4), yMm: round(y * MM_PER_MIL, 4), diameterMil: round(diameter, 3), diameterMm: round(diameter * MM_PER_MIL, 4),
      centerToBoardEdgeMil: edge == null ? null : round(edge, 3), holeEdgeToBoardEdgeMil: edge == null ? null : round(edge - diameter / 2, 3),
      inside, status, writePerformed: false, apiCall: 'none', note: oldOutline && !points ? '仅按旧板框 bbox 估算，非矩形板边 UNMEASURED' : '只计划孔位/孔径/板边距离，不调用钻孔、Pad 或 Via API',
    };
  });
  return { status: items.some((h) => h.status === 'FAIL') ? 'FAIL' : (items.some((h) => h.status === 'UNMEASURED') ? 'UNMEASURED' : 'PLANNED'), writePerformed: false, items };
}
function positiveOrZero(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(label + ' 必须是有限数');
  return value;
}

async function readComponents(capabilities) {
  if (!capabilities.componentRead) return { status: 'UNMEASURED', items: [], warnings: ['eda.pcb_PrimitiveComponent.getAll 不可用'] };
  try {
    const raw = await eda.pcb_PrimitiveComponent.getAll(), unmeasured = [];
    if (!Array.isArray(raw)) return { status: 'UNMEASURED', items: [], warnings: ['器件回读不是数组'] };
    const items = [];
    for (const c of raw) {
      const id = c.getState_PrimitiveId();
      let box = null;
      if (capabilities.componentBBox) {
        try { box = cleanBBox(await eda.pcb_Primitive.getPrimitivesBBox([id])); } catch (e) { /* 单器件 UNMEASURED */ }
      }
      if (!box) unmeasured.push('bbox:' + id);
      const pads = [];
      try {
        if (!capabilities.padRead) throw new Error('getAllPinsByPrimitiveId unavailable');
        const rawPads = await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(id);
        if (!Array.isArray(rawPads)) throw new Error('pins readback is not an array');
        for (const p of rawPads) {
          const x = p.getState_X(), y = p.getState_Y(), layer = p.getState_Layer();
          if (![x, y, layer].every((v) => typeof v === 'number' && Number.isFinite(v))) throw new Error('焊盘坐标/层字段缺失');
          pads.push({ net: String(p.getState_Net() || ''), x, y, layer, padNumber: String(p.getState_PadNumber()) });
        }
      } catch (e) { unmeasured.push('pads:' + id + ':' + msgOf(e)); pads.length = 0; }
      items.push({
        id, designator: String(c.getState_Designator() || ''), x: num(c.getState_X(), 0), y: num(c.getState_Y(), 0),
        rotation: num(c.getState_Rotation(), 0), layer: num(c.getState_Layer(), 1), box, pads,
      });
    }
    return { status: unmeasured.length ? 'UNMEASURED' : 'MEASURED', items, warnings: unmeasured };
  } catch (e) { W.push('keepoutPlan 读取器件失败：' + msgOf(e)); return { status: 'UNMEASURED', items: [], warnings: [msgOf(e)] }; }
}
function sameNamedDeclaration(a, b) {
  return !!a && !!b && a.net === b.net && a.source === b.source && a.clearanceMil === b.clearanceMil && a.clearanceMm === b.clearanceMm;
}
function matchAny(patterns, value) {
  return (Array.isArray(patterns) ? patterns : []).some((p) => { try { return new RegExp(String(p)).test(String(value || '')); } catch (e) { return false; } });
}
function layerNameOf(id) { return id === 1 ? 'top' : id === 2 ? 'bottom' : id >= 15 && id <= 44 ? 'inner' + (id - 14) : String(id); }
function regionRecord(category, name, layer, rules, polygon, extra) {
  return Object.assign({
    category, regionName: name, layer, layerId: layer, ruleTypes: rules,
    polygon: polygon || null, lineWidth: 0, primitiveLock: false,
    writePerformed: false, applicationStatus: 'NOT_SUPPORTED_BY_CURRENT_PCB_POUR',
    applicationStatusV58: 'PLANNED_POLYGON_SUPPORTED',
    limitation: '当前 pcb_pour 只按器件 bbox/categories 创建矩形，不消费任意 polygon；本条仅为计划，未创建 Region。',
  }, extra || {});
}
function rectPolygon(left, bottom, right, top) {
  return { units: 'mil', closed: true, source: ['M', left, bottom, 'L', right, bottom, 'L', right, top, 'L', left, top, 'Z'] };
}
function highVoltageDeclarations() {
  const out = [];
  function consume(raw, source, sharedMil, sharedMm) {
    if (!raw) return;
    const listSource = Array.isArray(raw) ? raw : (raw.nets !== undefined ? raw.nets : raw.highVoltageNets);
    const list = Array.isArray(listSource) ? listSource : [];
    if (!list.length && !Array.isArray(raw)) return;
    const commonMil = sharedMil != null ? sharedMil : raw.clearanceMil;
    const commonMm = sharedMm != null ? sharedMm : raw.clearanceMm;
    const explicitGap = (entry, shared) => shared !== undefined || (isObj(entry) && (entry.clearanceMil !== undefined || entry.clearanceMm !== undefined));
    for (const entry of list) {
      if (typeof entry === 'string') out.push({ net: entry, clearanceMil: commonMil, clearanceMm: commonMm, source, explicit: sharedMil !== undefined || sharedMm !== undefined });
      else if (isObj(entry)) out.push({ net: entry.net || entry.name, clearanceMil: entry.clearanceMil != null ? entry.clearanceMil : commonMil, clearanceMm: entry.clearanceMm != null ? entry.clearanceMm : commonMm, source, explicit: explicitGap(entry, sharedMil !== undefined ? sharedMil : sharedMm) });
    }
  }
  const hv = (scope) => [
    { raw: scope && scope.highVoltageNets, sharedMil: scope && (scope.clearanceMil || scope.highVoltage && scope.highVoltage.clearanceMil), sharedMm: scope && scope.highVoltage && scope.highVoltage.clearanceMm },
    { raw: scope && scope.highVoltage, sharedMil: scope && scope.clearanceMil, sharedMm: scope && scope.clearanceMm },
  ];
  for (const [source, scope] of [['spec', A.spec], ['profile', A.profile]]) {
    for (const item of hv(scope)) consume(item.raw, source, item.sharedMil, item.sharedMm);
  }
  return out;
}
function makeKeepoutPlan(outline, oldOutline, components, selected) {
  const layers = prof('pour.keepout.layers', ['top', 'bottom']);
  const rules = prof('pour.keepout.ruleTypes', [5, 7]);
  const componentPatterns = prof('pour.keepout.componentPatterns', ['^ANT', '^Y\\d', '^X\\d', '^RF_?ANT', '^U_ANT', '^AE\\d', '^L\\d', '^T\\d']);
  const categories = prof('pour.keepout.categories', {});
  const edgeWidth = positive(num(prof('board.edgeClearanceMil', 40), 40), 'profile.board.edgeClearanceMil');
  const connectorPatterns = prof('placement.connectorPatterns', ['^J\\d', '^USB', '^CON', '^CN', '^HDR', '^P\\d', '^DC\\d']);
  const connectorMargin = positive(num(A.connectorClearanceMil, num(prof('pour.keepout.connectorClearanceMil', 200), 200)), 'connectorClearanceMil');
  const pcbPourProfile = { pour: { keepout: {
    refreshSkillKeepouts: prof('pour.keepout.refreshSkillKeepouts', true), excludePads: prof('pour.keepout.excludePads', true),
    componentPatterns, ruleTypes: rules, layers, categories: Object.assign({}, categories),
  } } };
  pcbPourProfile.pour.keepout.categories.connector = {
    patterns: connectorPatterns, layers, mountingRuleTypes: rules, otherRuleTypes: rules,
    marginMil: connectorMargin, excludePads: false,
  };
  const proposedRegions = [], connectorPlans = [];
  const box = outline ? outline.bbox : oldOutline && oldOutline.bbox;
  if (box) {
    for (const layer of layers) {
      const layerId = layer === 'top' ? 1 : layer === 'bottom' ? 2 : /^inner(\d+)$/.exec(String(layer)) ? 14 + Number(/^inner(\d+)$/.exec(String(layer))[1]) : Number(layer);
      if (!Number.isInteger(layerId)) continue;
      const strips = [
        ['left', box.minX, box.minY, Math.min(box.maxX, box.minX + edgeWidth), box.maxY],
        ['right', Math.max(box.minX, box.maxX - edgeWidth), box.minY, box.maxX, box.maxY],
        ['bottom', box.minX, box.minY, box.maxX, Math.min(box.maxY, box.minY + edgeWidth)],
        ['top', box.minX, Math.max(box.minY, box.maxY - edgeWidth), box.maxX, box.maxY],
      ];
      for (const s of strips) proposedRegions.push(regionRecord('boardEdge', 'KEEPOUT_BOARD_EDGE_' + s[0].toUpperCase() + '_' + layer, layerId, rules, rectPolygon(s[1], s[2], s[3], s[4]), {
        widthMil: edgeWidth, geometrySource: outline ? 'new-outline-bbox' : 'old-outline-bbox',
        limitation: outline && outline.shape === 'polygon' ? '非矩形板仅给 bbox 板边带候选，不能当作精确内缩；当前 pcb_pour 不消费此 polygon。' : '当前 pcb_pour 不消费板边 polygon；未创建 Region。',
      }));
    }
  } else proposedRegions.push(regionRecord('boardEdge', 'KEEPOUT_BOARD_EDGE_UNMEASURED', null, rules, null, { widthMil: edgeWidth, applicationStatus: 'UNMEASURED', limitation: '没有新/旧板框 bbox，无法计算板边带。' }));
  const directionOverrides = isObj(A.connectorDirections) ? A.connectorDirections : {};
  for (const c of components.items) {
    if (!matchAny(connectorPatterns, c.designator)) continue;
    const rotation = ((c.rotation % 360) + 360) % 360;
    const estimated = ['right', 'up', 'left', 'down'][Math.round(rotation / 90) % 4];
    const direction = directionOverrides[c.designator] || estimated;
    const plan = {
      designator: c.designator, direction, directionSource: directionOverrides[c.designator] ? 'explicit-override' : 'rotation-estimate', directionStatus: ['left','right','up','down'].includes(direction) ? 'PLAN_ONLY' : 'UNMEASURED',
      rotation, marginMil: connectorMargin, layer: c.layer, bbox: c.box,
      applicationStatus: 'PARTIAL_COMPONENT_BBOX_SUPPORTED', writePerformed: false,
      limitation: 'pcbPourProfile.categories.connector 可被现有 pcb_pour 消费为四向 bbox 外扩；方向性插拔净空 polygon 不被消费，朝向仅为封装旋转估算，需人工确认。',
    };
    if (c.box && (box || !outline)) {
      const b = c.box;
      let r = [b.minX - connectorMargin, b.minY, b.maxX, b.maxY];
      if (direction === 'left') r = [b.minX - connectorMargin, b.minY, b.minX, b.maxY];
      if (direction === 'up') r = [b.minX, b.maxY, b.maxX, b.maxY + connectorMargin];
      if (direction === 'down') r = [b.minX, b.minY - connectorMargin, b.maxX, b.minY];
      plan.polygon = rectPolygon(r[0], r[1], r[2], r[3]);
    } else plan.applicationStatus = 'UNMEASURED';
    connectorPlans.push(plan);
    proposedRegions.push(regionRecord('connector', 'KEEPOUT_CONNECTOR_' + c.designator + '_' + layerNameOf(c.layer), c.layer, rules, plan.polygon, {
      designator: c.designator, direction, marginMil: connectorMargin, applicationStatus: plan.applicationStatus, limitation: plan.limitation,
    }));
  }
  const hvRaw = highVoltageDeclarations();
  const hvConflicts = [];
  const seenHv = new Map();
  for (const d of hvRaw) {
    if (seenHv.has(d.net)) {
      if (!sameNamedDeclaration(seenHv.get(d.net), d)) {
        seenHv.set(d.net, null);
        hvConflicts.push({ net: d.net, source: d.source, clearanceMil: null, conflicts: hvRaw.filter((x) => x.net === d.net).map((x) => ({ source: x.source, clearanceMil: x.clearanceMil })), applicationStatus: 'UNMEASURED', writePerformed: false, limitation: '同一高压网声明头不一致；不静默取第一个，必须人工确认后重跑。' });
      }
    } else seenHv.set(d.net, d);
  }
  const hvDeclarations = Array.from(seenHv.values()).filter((d) => {
    if (!d) return false;
    if (!d.explicit && !(num(d.clearanceMil) > 0)) { hvConflicts.push({ net: d.net, source: d.source, clearanceMil: null, applicationStatus: 'UNMEASURED', writePerformed: false, limitation: '仅列出高压网但未显式声明间距；不猜间距。' }); return false; }
    return true;
  });
  if (components.status !== 'MEASURED') W.push('keepoutPlan 器件/焊盘部分未测；高压只给已声明间距，不把未读到的焊盘当作没有焊盘');
  if (!box && components.items.length) W.push('没有新/旧板框 bbox，连接器净空只保留计划，不能用未知器件 bbox 计算');
  const hvPlans = hvConflicts;
  for (const decl of hvDeclarations) {
    const rawGap = decl.clearanceMil != null ? decl.clearanceMil : decl.clearanceMm;
    const clearance = decl.clearanceMil != null ? num(decl.clearanceMil, NaN) : (typeof decl.clearanceMm === 'number' ? decl.clearanceMm * MIL_PER_MM : NaN);
    const validGap = typeof rawGap === 'number' || (typeof rawGap === 'string' && rawGap.trim() !== '');
    if ((clearance > 0 && !validGap) || (validGap && !(clearance > 0))) {
      hvPlans.push({ net: decl.net || null, source: decl.source, clearanceMil: null, applicationStatus: 'UNMEASURED', writePerformed: false, limitation: '高压间距必须是有限正数（数字或可解析数字字符串）；不把无效值当作已声明间距。' });
      continue;
    }
    if (!decl.net || !(clearance > 0)) {
      hvPlans.push({ net: decl.net || null, source: decl.source, clearanceMil: null, applicationStatus: 'UNMEASURED', writePerformed: false, limitation: '高压网必须同时显式声明 clearanceMil 或 clearanceMm；不按网络名或猜电压生成间距。' });
      continue;
    }
    const pads = components.items.reduce((acc, c) => acc.concat(c.pads.filter((p) => p.net === decl.net).map((p) => Object.assign({ designator: c.designator }, p))), []);
    const plan = { net: decl.net, source: decl.source, clearanceMil: round(clearance, 3), pads: pads.length, status: components.status === 'MEASURED' ? 'MEASURED_PADS' : 'UNMEASURED', applicationStatus: pads.length ? 'NOT_SUPPORTED_BY_CURRENT_PCB_POUR' : 'UNMEASURED', writePerformed: false };
    if (pads.length) {
      const byLayer = new Map();
      for (const p of pads) { const arr = byLayer.get(p.layer) || []; arr.push(p); byLayer.set(p.layer, arr); }
      plan.regions = [];
      for (const [layer, ps] of byLayer.entries()) {
        const b = bboxOf(ps), polygon = rectPolygon(b.minX - clearance, b.minY - clearance, b.maxX + clearance, b.maxY + clearance);
        const rec = regionRecord('highVoltageCreepage', 'KEEPOUT_HV_' + decl.net.replace(/[^A-Za-z0-9_]/g, '_') + '_' + layerNameOf(layer), layer, [5, 7, 8], polygon, {
          net: decl.net, clearanceMil: round(clearance, 3), declarationSource: decl.source,
          limitation: '间距完全来自 ' + decl.source + ' 声明，未猜电压；焊盘 bbox 外扩只是爬电净空候选，未覆盖器件体/走线/其它层，不是安规认证，且当前 pcb_pour 不消费任意 polygon。',
        });
        plan.regions.push(rec); proposedRegions.push(rec);
      }
    } else plan.limitation = '未读到该声明网络的焊盘坐标（或该网络未匹配到任何焊盘）；不生成几何，不按网络名猜高压，不将未明确确认的无焊盘视为已测无高压节点。';
    hvPlans.push(plan);
  }
  return {
    action: 'keepout', writePerformed: false,
    applicationStatus: proposedRegions.some((r) => r.applicationStatus === 'UNMEASURED') ? 'UNMEASURED' : proposedRegions.some((r) => r.applicationStatus === 'NOT_SUPPORTED_BY_CURRENT_PCB_POUR') ? 'PLANNED_WITH_LIMITATIONS' : proposedRegions.length ? 'PARTIAL_COMPONENT_BBOX_SUPPORTED' : 'UNMEASURED',
    profileReady: components.status === 'MEASURED',
    pcbPourProfile,
    pcbPourArgs: { action: 'keepout', dryRun: true, profile: pcbPourProfile, proposedRegions },
    pcbPourProfileNote: '仅为有意的通用四向 bbox 外扩 profile（excludePads:false），不含方向性净空/板边/高压；不能把 proposedRegions 或 connectorClearance[].polygon 当作 pcb_pour 可消费的 profile；使用前核对既有禁布和覆盖范围。',
    supportedByCurrentPcbPour: ['profile.pour.keepout.categories（含 connector 的器件 bbox 四向外扩）'],
    supportedByCurrentPcbPourV58: ['proposedRegions（polygon.source M/L/Z 或 R；非 dryRun 仍需 confirmed:true）'],
    limitationsV58: [
      'applicationStatus/limitation 为 v5.7 兼容字段；v5.8 多边形支持状态以 applicationStatusV58/supportedByCurrentPcbPourV58 为准。',
      '连接器方向仍由旋转估算；高压电压/安规与板厂工艺仍需人工确认。',
    ],
    limitations: [
      '本工具从未调用 pcb_PrimitiveRegion.create/delete；所有条目均未落盘。',
      '当前 pcb_pour 不接受任意 polygon、板边带或高压网络计划；这些条目标 NOT_SUPPORTED_BY_CURRENT_PCB_POUR，不能声称可直接落盘。',
      '连接器方向由旋转估算；现有 pcb_pour 仅支持器件 bbox 四向外扩，不支持单向插拔净空。',
    ],
    boardEdgeBand: { widthMil: edgeWidth, profilePath: 'board.edgeClearanceMil', geometry: box ? 'bbox-strips' : 'UNMEASURED' },
    connectorClearance: connectorPlans,
    highVoltageCreepage: hvPlans,
    proposedRegions,
    componentReadStatus: components.status,
    componentReadWarnings: components.warnings || [],
    stackupLayers: selected ? selected.layers : null,
  };
}

function cloneJson(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }
function drcWritePlan(current, rulePlan, selected) {
  const plannedWrites = [
    { field: 'singleEndedWidthMil', value: rulePlan.singleEndedWidthMil },
    { field: 'differentialWidthMil', value: rulePlan.differentialWidthMil },
    { field: 'differentialGapMil', value: rulePlan.differentialGapMil },
    { field: 'minimumClearanceMil', value: rulePlan.minimumClearanceMil },
    { field: 'via.holeMil', value: rulePlan.via.holeMil },
    { field: 'via.diameterMil', value: rulePlan.via.diameterMil },
  ];
  const unmappedDetails = [
    ['differentialWidthMil', '差分线宽'],
    ['differentialGapMil', '差分间距'],
    ['minimumClearanceMil', '通用最小净距'],
    ['netClassWidth', '网络类线宽'],
    ['netClassClearance', '网络类间距'],
  ].map(([field, label]) => ({
    field, label, status: 'UNMEASURED',
    reason: label + ' 的当前官方配置路径未由包内源码或可核实文档证实，禁止猜写',
    missingEvidence: '需要 Sus 实机 getCurrentRuleConfiguration 脱敏快照，证明该字段的完整路径、单位及 overwrite 后回读语义',
  }));
  const out = { api: 'eda.pcb_Drc.overwriteCurrentRuleConfiguration', plannedWrites, concreteChanges: [], unmapped: ['differentialWidth/differentialGap/minimumClearance/netClassWidth/netClassClearance 的当前官方配置路径未由现有源码核实'], unmappedDetails, status: 'UNMEASURED', writePerformed: false, readbackStatus: 'UNMEASURED', stages: { plan: 'PASS', write: 'UNMEASURED', readback: 'UNMEASURED' } };
  if (!current || !rulePlan) return out;
  const next = cloneJson(current), root = next.config && isObj(next.config) ? next.config : next;
  const changes = [];
  function setIf(parent, key, value, path, unit) {
    if (!isObj(parent) || parent[key] === undefined) return;
    changes.push({ path, oldValue: parent[key], newValue: value, unit });
    parent[key] = value;
  }
  const trackKey = selected.outerCuOz >= 1.8 ? 'copperThickness2oz' : 'copperThickness1oz';
  const track = root.Physics && root.Physics.Track && root.Physics.Track[trackKey];
  if (track && track.form && isObj(track.form.data)) {
    for (const [layer, cfg] of Object.entries(track.form.data)) {
      if (cfg && cfg.minValue !== undefined) setIf(cfg, 'minValue', rulePlan.singleEndedWidthMil * MM_PER_MIL, 'Physics.Track.' + trackKey + '.form.data.' + layer + '.minValue', 'mm');
    }
  }
  const viaRaw = root.Physics && root.Physics['Via Size'];
  const viaObj = viaRaw && (viaRaw.viaSize || viaRaw), viaForm = viaObj && (viaObj.form || viaObj);
  if (viaForm) {
    setIf(viaForm, 'viaInnerdiameterMin', rulePlan.via.holeMil * MM_PER_MIL, "Physics['Via Size'].viaSize.form.viaInnerdiameterMin", 'mm');
    setIf(viaForm, 'viaOuterdiameterMin', rulePlan.via.diameterMil * MM_PER_MIL, "Physics['Via Size'].viaSize.form.viaOuterdiameterMin", 'mm');
  }
  out.concreteChanges = changes;
  out._nextConfiguration = next;
  if (!changes.length) out.unmapped.push('当前配置没有已核实的 Track.minValue / Via Size 字段，不能安全写入');
  return out;
}
async function applyDrcPlan(plan, capabilities) {
  delete plan._nextConfiguration;
  if (!capabilities.drcRead || !capabilities.drcWrite) { plan.status = 'UNMEASURED'; plan.reason = 'getCurrentRuleConfiguration/overwriteCurrentRuleConfiguration 不可用；仅保留 rulePlan'; return plan; }
  if (!plan.concreteChanges.length) { plan.status = 'UNMEASURED'; plan.reason = '没有已核实且可安全映射的字段，未调用写 API'; return plan; }
  return plan;
}
function readRulePath(obj, path) {
  return path.replace(/\[(['"])([^'"\]]+)\1\]/g, '.$2').split('.').filter(Boolean).reduce((cur, key) => cur == null ? undefined : cur[key], obj);
}
async function writeDrcPlan(plan, current, capabilities) {
  const next = plan._nextConfiguration;
  delete plan._nextConfiguration;
  if (!capabilities.drcRead || !capabilities.drcWrite) { plan.status = 'UNMEASURED'; plan.reason = 'DRC 读/写 API 不可用；仅保留 rulePlan'; return plan; }
  if (!next || !plan.concreteChanges.length) { plan.status = 'UNMEASURED'; plan.reason = '没有已核实且可安全映射的字段，未调用写 API'; return plan; }
  try {
    plan.writeAttempted = true;
    const result = await eda.pcb_Drc.overwriteCurrentRuleConfiguration(next);
    if (result !== true) { plan.status = 'UNMEASURED'; plan.reason = 'overwriteCurrentRuleConfiguration 未明确返回 true，未确认写入'; return plan; }
    plan.writePerformed = true;
    plan.stages.write = 'PASS';
    const readback = await eda.pcb_Drc.getCurrentRuleConfiguration();
    if (!readback || typeof readback !== 'object') throw new Error('回读 DRC 配置为空，不能确认写入');
    const root = readback.config && isObj(readback.config) ? readback.config : readback;
    const errors = plan.concreteChanges.filter((c) => {
      const actual = readRulePath(root, c.path);
      return typeof actual !== 'number' || Math.abs(actual - c.newValue) > 1e-6;
    }).map((c) => ({ path: c.path, expected: c.newValue, actual: readRulePath(root, c.path) }));
    plan.readbackStatus = errors.length ? 'UNMEASURED' : 'MOCK_READBACK_MEASURED';
    plan.readbackErrors = errors;
    plan.stages.readback = errors.length ? 'FAIL' : 'PASS';
    plan.status = 'UNMEASURED';
    plan.verification = errors.length ? 'UNMEASURED' : 'MOCK_READBACK_ONLY';
  } catch (e) {
    plan.status = 'UNMEASURED'; plan.readbackStatus = 'UNMEASURED'; plan.reason = msgOf(e);
    W.push('DRC 写入/回读失败：' + msgOf(e));
  }
  return plan;
}
function sourceClosed(source) {
  if (!Array.isArray(source)) return null;
  if (source.some((v) => String(v).toUpperCase() === 'Z')) return true;
  if (String(source[0]).toUpperCase() === 'R') return true;
  return null;
}
function sourceExplicitlyOpen(source) {
  return Array.isArray(source) && String(source[0]).toUpperCase() === 'M' && !source.some((v) => String(v).toUpperCase() === 'Z');
}
async function createOutline(outline, oldOutline, capabilities) {
  const result = {
    writeAttempted: false, writePerformed: false, createdPrimitiveId: null, partialWrite: false,
    source: null, apiPath: null, fallbackUsed: false, writeStatus: 'UNMEASURED', readbackStatus: 'UNMEASURED',
    readback: { status: 'UNMEASURED', closed: null, layer: null, bbox: null, maxBBoxErrorMil: null, toleranceMil: num(A.bboxToleranceMil, 0.5) },
  };
  if (!capabilities.polylineCreate || !capabilities.polygonCreate || !capabilities.polylineGet || !capabilities.primitiveBBox) {
    result.error = 'Polyline.create/createPolygon/get/getPrimitivesBBox 任一不可用';
    return result;
  }
  let created;
  result.writeAttempted = true;
  try {
    const oldSource = polygonSource(outline);
    result.source = oldSource;
    result.apiPath = 'eda.pcb_MathPolygon.createPolygon(M/L/Z)->eda.pcb_PrimitivePolyline.create';
    let polygon = eda.pcb_MathPolygon.createPolygon(oldSource);
    if (!polygon && (outline.shape === 'rectangle' || outline.shape === 'rounded-rectangle')) {
      const rSource = rectangleSource(outline);
      result.source = rSource;
      result.apiPath = 'eda.pcb_MathPolygon.createPolygon(R)->eda.pcb_PrimitivePolyline.create';
      result.fallbackUsed = true;
      polygon = eda.pcb_MathPolygon.createPolygon(rSource);
    }
    if (!polygon) { result.error = 'createPolygon 返回 undefined'; return result; }
    const strokeWidthMil = num(A.lineWidthMil, 6);
    created = await eda.pcb_PrimitivePolyline.create('', 11, polygon, strokeWidthMil, false);
    result.writePerformed = true; result.partialWrite = true;
    if (!created) { result.error = 'Polyline.create 返回 undefined'; return result; }
    result.writeStatus = 'PASS';
    result.createdPrimitiveId = created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
    if (!result.createdPrimitiveId) { result.error = '创建结果缺少 primitiveId'; return result; }
    let read = created;
    if (eda.pcb_PrimitivePolyline.get) read = (await eda.pcb_PrimitivePolyline.get(result.createdPrimitiveId)) || null;
    else {
      const all = (await eda.pcb_PrimitivePolyline.getAll()) || [];
      read = all.find((p) => p.getState_PrimitiveId && p.getState_PrimitiveId() === result.createdPrimitiveId) || null;
    }
    if (!read) { result.error = '创建后无法回读板框'; return result; }
    result.readback.layer = read.getState_Layer ? read.getState_Layer() : null;
    const poly = read.getState_Polygon ? read.getState_Polygon() : null;
    const readSource = poly && poly.getSource ? poly.getSource() : null;
    result.readback.closed = poly && poly.getSource ? sourceClosed(readSource) : null;
    if ((result.readback.layer != null && result.readback.layer !== 11) || (result.readback.closed != null && result.readback.closed !== true) || sourceExplicitlyOpen(readSource)) result.readbackStatus = 'FAIL';
    const box = await eda.pcb_Primitive.getPrimitivesBBox([result.createdPrimitiveId]);
    result.readback.bbox = cleanBBox(box);
    const boxReadable = box && ['minX', 'minY', 'maxX', 'maxY'].every((key) => typeof box[key] === 'number' && Number.isFinite(box[key]));
    if (!boxReadable) { result.error = '创建后 bbox 缺失或字段非有限数字'; return result; }
    // v6.0 修复：LCEDA Pro v4.1.x 的 getPrimitivesBBox 返回折线含半线宽（±lineWidthMil/2）的外包络，
    // 例如 6mil 线宽会在四边各外扩 3mil，导致旧版 0.5mil 误差门禁必然假失败；同时兼容中心线与含线宽两种返回口径。
    const halfStroke = strokeWidthMil / 2;
    const rawBBoxErrorMil = round(Math.max(
      Math.abs(box.minX - outline.bbox.minX), Math.abs(box.minY - outline.bbox.minY),
      Math.abs(box.maxX - outline.bbox.maxX), Math.abs(box.maxY - outline.bbox.maxY)), 6);
    const strokeAdjustedErrorMil = round(Math.max(
      Math.abs((box.minX + halfStroke) - outline.bbox.minX), Math.abs((box.minY + halfStroke) - outline.bbox.minY),
      Math.abs((box.maxX - halfStroke) - outline.bbox.maxX), Math.abs((box.maxY - halfStroke) - outline.bbox.maxY)), 6);
    result.readback.rawBBoxErrorMil = rawBBoxErrorMil;
    result.readback.strokeWidthMil = strokeWidthMil;
    result.readback.strokeAdjusted = strokeAdjustedErrorMil < rawBBoxErrorMil;
    result.readback.maxBBoxErrorMil = Math.min(rawBBoxErrorMil, strokeAdjustedErrorMil);
    if (result.readback.layer !== 11 || result.readback.closed !== true || result.readback.maxBBoxErrorMil > result.readback.toleranceMil) {
      if (result.readback.maxBBoxErrorMil > result.readback.toleranceMil) result.readbackStatus = 'FAIL';
      result.error = '板框回读未通过：需要 11 层、闭合且 bbox 误差 <= ' + result.readback.toleranceMil + 'mil';
      return result;
    }
    result.readbackStatus = 'PASS';
    if (oldOutline && oldOutline.primitiveIds.length) {
      const oldIds = oldOutline.primitiveIds.filter((id) => id !== result.createdPrimitiveId);
      const deleted = await deleteOldOutlines(oldIds, oldOutline.primitiveItems || []);
      result.deletedOldPrimitiveIds = deleted.deleted;
      result.failedOldPrimitiveIds = deleted.failed;
      if (deleted.failed.length) { result.error = '旧板框删除不完整：' + deleted.failed.join('、'); return result; }
    }
    result.readback.status = 'PASS';
    result.partialWrite = false;
    return result;
  } catch (e) { result.error = msgOf(e); return result; }
}
async function deleteOldOutlines(ids, items) {
  const deleted = [], failed = [];
  const groups = { polyline: [], line: [], arc: [], unknown: [] };
  for (const id of ids) {
    const item = items.find((it) => it.primitiveId === id) || {};
    const type = String(item.primitiveType || item.type || '').toLowerCase();
    if (type.includes('polyline')) groups.polyline.push(id);
    else if (type.includes('arc')) groups.arc.push(id);
    else if (type.includes('line')) groups.line.push(id);
    else groups.polyline.push(id); // 现有 11 层单闭合折线路径；删除 false 会明确失败，不伪报。
  }
  const specs = [
    ['polyline', eda.pcb_PrimitivePolyline], ['line', eda.pcb_PrimitiveLine], ['arc', eda.pcb_PrimitiveArc],
  ];
  for (const [key, api] of specs) {
    if (!groups[key].length) continue;
    if (!api || typeof api.delete !== 'function') { failed.push.apply(failed, groups[key]); continue; }
    try {
      const r = await api.delete(groups[key]);
      if (r === false) failed.push.apply(failed, groups[key]); else deleted.push.apply(deleted, groups[key]);
    } catch (e) { failed.push.apply(failed, groups[key]); }
  }
  if (groups.unknown.length) failed.push.apply(failed, groups.unknown);
  return { deleted, failed };
}

try {
  const dryRun = A.dryRun !== false;
  const confirmed = A.confirmed === true;
  const lineType = A.lineWidthMil === undefined ? 6 : A.lineWidthMil;
  if (typeof lineType !== 'number' || !Number.isFinite(lineType) || lineType <= 0) invalid('lineWidthMil 必须是有限正数');
  const capabilities = detectCapabilities();
  const data = {
    pcb: null, dryRun, confirmed, capabilities,
    oldOutline: null, newOutline: null, validation: null, readback: null,
    outlineStages: { plan: 'UNMEASURED', write: dryRun || !A.outline ? 'NOT_REQUESTED' : 'UNMEASURED', readback: dryRun || !A.outline ? 'NOT_REQUESTED' : 'UNMEASURED' },
    mountingHoles: null, stackupCheck: null, rulePlan: null, drcWrite: null, keepoutPlan: null,
    manual: null, profile: { source: A.profile ? 'provided+code-fallback' : 'code-fallback', fallbacks: profileFallbacks },
    stackupFallbacks,
    verification: { outline: 'UNMEASURED', stackup: 'UNMEASURED', drcWrite: 'UNMEASURED', keepout: 'PLANNED_ONLY', mountingHoles: 'PLANNED_ONLY' },
    notes: ['实机能力不能由存在性探测或 mock 推断；未实际调用成功的项目均为 UNMEASURED。'],
  };
  if (!dryRun && !confirmed) return fail('CONFIRMATION_REQUIRED', 'dryRun:false 必须同时 confirmed:true；本次未调用任何写 API', null, data);
  const outline = normalizeOutline(A.outline);
  const selected = selectStackup();
  data.newOutline = publicOutline(outline);
  data.validation = outline ? outline.validation : null;
  data.manual = manualPlan(outline, null);
  data.outlineStages.plan = 'PASS';

  const project = await waitProject(30000);
  if (outline && (!project || !capabilities.polylineCreate || !capabilities.polygonCreate || !capabilities.polylineGet || !capabilities.primitiveBBox || !capabilities.primitiveFind)) {
    data.manual = manualPlan(outline, data.mountingHoles);
    data.manual.instructions = ['板框官方创建/读取/bbox 回读任一项不可用（或工程/PCB 当前不可读），本次未创建、未删除、未保存。', '在嘉立创 EDA 专业版手工绘制之前须先确认工程与旧板框，勿直接覆盖未知现状。'].concat(data.manual.instructions, ['人工编辑后在 GUI 或只读 pcb_inspect 回读 11 层闭合图元、bbox 与尺寸。', '结果 UNMEASURED；不以路径写盘或铜层走线代替。']);
    data.verification.outline = 'UNMEASURED';
    if (data.keepoutPlan) data.keepoutPlan.profileReady = false;
    return fail('API_UNAVAILABLE', project ? '板框官方创建/读取/回读 API 不可用；未调用写 API，GUI 手工坐标见 data.manual，实机结果 UNMEASURED' : '工程未加载或官方 API 不可用，不创建板框；GUI 手工坐标见 data.manual，实机结果 UNMEASURED', await snapshot(), data);
  }
  if (!project) return fail('NO_PROJECT', '当前没有打开的工程', null, data);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot(), data);
  const board = A.board ? boards.find((b) => b.name === A.board) : boards[0];
  if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot(), data);
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot(), data);
  data.pcb = { board: board.name, uuid: pcbUuid };
  await openAndActivate(pcbUuid);

  if (outline) {
    data.oldOutline = await readOldOutline(capabilities);
    if (data.oldOutline.status === 'UNMEASURED') {
      data.manual = manualPlan(outline, null);
      return fail('API_UNAVAILABLE', '无法官方读取现有板框，拒绝在状态未知时创建；请按手工坐标清单操作', await snapshot(), data);
    }
    if (data.oldOutline.primitiveIds.length && A.replace !== true) {
      return fail('OUTLINE_EXISTS', '已存在 11 层板框；默认拒绝覆盖。旧尺寸见 oldOutline.bbox，确认后使用 replace:true（dryRun 仍默认 true）', await snapshot(), data);
    }
    const required = capabilities.polylineCreate && capabilities.polygonCreate && capabilities.polylineGet && capabilities.primitiveBBox && capabilities.polylineDelete;
    if (data.oldOutline.primitiveIds.length && !capabilities.polylineDelete) {
      W.push('当前入口只证实 pcb_PrimitivePolyline.delete，未核实旧 Line/Arc 板框组件的替换删除能力；不自动混合删，须人工确认');
      data.manual = manualPlan(outline, null);
      return fail('API_UNAVAILABLE', '替换旧板框缺少可验证的旧图元清理能力；未调用删/写 API，GUI 手工坐标见 data.manual，实机结果 UNMEASURED', await snapshot(), data);
    }
    if (!required) {
      data.manual = manualPlan(outline, null);
      return fail('API_UNAVAILABLE', '板框官方创建/回读 API 不可用；未调用写 API，GUI 手工坐标见 data.manual，实机结果 UNMEASURED', await snapshot(), data);
    }
  } else if (capabilities.primitiveFind && capabilities.primitiveBBox) {
    try { data.oldOutline = await readOldOutline(capabilities); } catch (e) { data.oldOutline = { status: 'UNMEASURED', primitiveIds: [], bbox: null, error: msgOf(e) }; }
  }

  data.mountingHoles = planMountingHoles(outline, data.oldOutline);
  if (data.manual) data.manual.mountingHoles = data.mountingHoles.items;
  data.stackupCheck = await checkStackup(selected, capabilities);
  data.verification.stackup = data.stackupCheck ? data.stackupCheck.status : 'NOT_REQUESTED';
  data.rulePlan = makeRulePlan(selected);
  let currentRuleConfiguration = null;
  if (data.rulePlan && capabilities.drcRead) {
    try { currentRuleConfiguration = await eda.pcb_Drc.getCurrentRuleConfiguration(); } catch (e) { W.push('读取当前 DRC 配置失败：' + msgOf(e)); }
  }
  if (data.rulePlan) {
    data.drcWrite = drcWritePlan(currentRuleConfiguration, data.rulePlan, selected);
    if (dryRun) {
      delete data.drcWrite._nextConfiguration;
      data.drcWrite.status = 'PLANNED';
      data.drcWrite.readbackStatus = 'UNMEASURED';
      data.drcWrite.stages = { plan: 'PASS', write: 'NOT_REQUESTED', readback: 'NOT_REQUESTED' };
      data.drcWrite.message = 'dryRun：plannedWrites/concreteChanges 仅报告将写什么，未调用 DRC 写 API；公式建议本身仍 UNMEASURED';
    }
  }
  const needComponents = !dryRun || A.includeKeepout !== false;
  const components = needComponents ? await readComponents(capabilities) : { status: 'UNMEASURED', items: [] };
  if (A.includeKeepout !== false) data.keepoutPlan = makeKeepoutPlan(outline, data.oldOutline, components, selected);
  data.profile.fallbacks = profileFallbacks;
  if (profileFallbacks.length) W.push('profile 缺省字段已使用代码 fallback，逐项见 data.profile.fallbacks');
  if (stackupFallbacks.length) W.push('显式叠层缺少阻抗起算字段，已使用代码 fallback 并逐项报告；不代表实际工程叠层');

  if (dryRun) {
    data.verification.outline = outline ? 'PLANNED' : 'NOT_REQUESTED';
    data.verification.drcWrite = data.drcWrite ? 'PLANNED' : 'NOT_REQUESTED';
    data.outlineStages = { plan: 'PASS', write: 'NOT_REQUESTED', readback: 'NOT_REQUESTED' };
    return ok(await snapshot(), data, '板框/叠层/禁布计划完成（dryRun=true，零写调用）');
  }

  if (outline) {
    const created = await createOutline(outline, data.oldOutline, capabilities);
    data.readback = created.readback;
    data.outlineStages.write = created.writeStatus;
    data.outlineStages.readback = created.readbackStatus;
    data.outlineWrite = { attempted: created.writeAttempted, performed: created.writePerformed, partialWrite: created.partialWrite, createdPrimitiveId: created.createdPrimitiveId, deletedOldPrimitiveIds: created.deletedOldPrimitiveIds || [], failedOldPrimitiveIds: created.failedOldPrimitiveIds || [], source: created.source, apiPath: created.apiPath, fallbackUsed: created.fallbackUsed };
    if (created.error) {
      data.manual = manualPlan(outline, data.mountingHoles);
      data.verification.outline = 'UNMEASURED';
      if (created.partialWrite) data.partialFailures = ['outlineWrite'];
      if (created.partialWrite) data.manual.instructions = [created.createdPrimitiveId ? '本次已创建板框图元 ' + created.createdPrimitiveId + '，先检查画布并人工清理或继续，勿盲目重放。' : '创建调用已发起但 primitiveId 未回读，画布可能已有部分写入，必须先检查再重试。', '旧板框替换不完整时保留原图元；failedOldPrimitiveIds 列出未删除项，请在 GUI 核验并保存，不将本次记为 PASS。'].concat(data.manual.instructions);
      const message = '板框官方创建/替换/回读失败：' + created.error + '；不得视为成功，手工坐标见 data.manual，旧板框/当前状态 ' + (created.partialWrite ? 'PARTIAL_WRITE_UNMEASURED' : 'UNMEASURED');
      if (created.readbackStatus === 'FAIL' || (created.failedOldPrimitiveIds || []).length) return fail('API_UNAVAILABLE', message, await snapshot(), data);
      return unknown('API_UNAVAILABLE', message + '；创建/回读结果未明确，禁止自动重试', await snapshot(), data);
    }
    if (A.save !== false) {
      if (!capabilities.documentSave) {
        data.manual = manualPlan(outline, data.mountingHoles);
        data.manual.instructions = ['当前编辑器已创建板框并回读，勿重复手工创建。', '官方 pcb_Document.save 不可用，进程持久化未确认；在 GUI 检查并保存，随后回读确认。'].concat(data.manual.instructions);
        data.outlineWrite.partialWrite = true;
        data.partialFailures = ['outlineWrite'];
        return unknown('API_UNAVAILABLE', '板框已创建并回读，但 pcb_Document.save 不可用；持久化 UNMEASURED，禁止自动重试创建', await snapshot(), data);
      }
      let saved;
      try { saved = await eda.pcb_Document.save(); } catch (e) { saved = false; W.push('保存板框失败：' + msgOf(e)); }
      data.outlineWrite.saved = saved;
      data.outlineWrite.persistenceStatus = saved === true ? 'SAVED' : 'UNMEASURED';
      if (saved !== true) {
        data.outlineWrite.partialWrite = true;
        data.manual = manualPlan(outline, data.mountingHoles);
        data.manual.instructions = ['当前编辑器已创建板框并回读，勿重复手工创建。', '保存未明确成功；进程持久化 UNMEASURED，在 GUI 核验并保存，随后回读确认。'].concat(data.manual.instructions);
        data.partialFailures = ['outlineWrite'];
        return unknown('API_UNAVAILABLE', '板框已创建并回读，但保存未明确成功；持久化 UNMEASURED，禁止自动重试创建', await snapshot(), data);
      }
    } else {
      data.outlineWrite.saved = null;
      data.outlineWrite.persistenceStatus = 'NOT_REQUESTED';
      W.push('save:false：板框画布创建与几何回读已完成，但持久化未请求/UNMEASURED');
    }
    data.verification.outline = A.save === false ? 'UNMEASURED' : 'PASS';
  }
  if (data.drcWrite) {
    data.drcWrite = await writeDrcPlan(data.drcWrite, currentRuleConfiguration, capabilities);
    data.verification.drcWrite = data.drcWrite.status;
    const drcReadbackOk = data.drcWrite.writePerformed === true
      && data.drcWrite.readbackStatus === 'MOCK_READBACK_MEASURED'
      && (!data.drcWrite.readbackErrors || data.drcWrite.readbackErrors.length === 0);
    // v5.8 8.5 返工：显式请求 DRC 写（stackup+confirmed+dryRun:false）且读写能力齐备，
    // 但当前配置无已核实字段路径时零 overwrite 且明确失败，不报 ok:true 假成功。
    // 能力缺失（入口不存在）仍按旧语义 UNMEASURED 不阻塞板框（v5.7 #18）。
    if (!drcReadbackOk && capabilities.drcRead && capabilities.drcWrite
      && (data.drcWrite.writeAttempted === true || !(data.drcWrite.concreteChanges || []).length)) {
      data.partialFailures = ['drcWrite'];
      return fail('DRC_WRITE_UNCONFIRMED', 'DRC 写入已尝试但未确认（返回 false/异常/回读不一致）；rulePlan 仅供人工填写。若板框已完成，见 outlineWrite/readback，勿盲目重放', await snapshot(), data);
    }
  }
  const expectedIdle = outline ? 'PASS' : 'NOT_REQUESTED';
  if (data.outlineStages.plan !== 'PASS' || data.outlineStages.write !== expectedIdle || data.outlineStages.readback !== expectedIdle) {
    return unknown('OUTLINE_UNCONFIRMED', '板框 plan/write/readback 三档未全部符合，禁止把本次调用视为成功或自动重试', await snapshot(), data);
  }
  return ok(await snapshot(), data, '板框设置执行完成；请逐项读取 verification/applicationStatus，禁布与安装孔仍 only-plan');
} catch (e) {
  return fail(codeOf(e), msgOf(e), await snapshot().catch(() => null), {
    capabilities: (() => { try { return detectCapabilities(); } catch (ignored) { return {}; } })(),
    profile: { source: A.profile ? 'provided+code-fallback' : 'code-fallback', fallbacks: profileFallbacks },
    stackupFallbacks,
    verification: { outline: 'UNMEASURED', stackup: 'UNMEASURED', drcWrite: 'UNMEASURED', keepout: 'UNMEASURED' },
  });
}
