// lceda-pro skill / pcb_pour.js
// 铺铜与禁铺区（带电气策略）：
//   - 只按 profile.pour.layers 指定的网络/层铺铜（默认 2 层板：顶层+底层 GND 实心铺铜）；
//   - 默认删除孤岛（preserveSilos=false）；同一网络/层只建一块，重复调用不会重复创建；
//   - 为天线/晶振/RF 等器件创建禁铺区（并默认同时禁布线：ruleTypes [5,7]），保护敏感区域；
//   - 建完后 rebuildAllCopperRegions() 生成填充。
// 官方 API（beta）：eda.pcb_PrimitivePolyline.getAll（板框 11 号层）、eda.pcb_PrimitivePour.create/getAll/rebuildAllCopperRegions、
//                   eda.pcb_PrimitiveRegion.create/getAll、eda.pcb_MathPolygon.createPolygon、eda.pcb_PrimitiveComponent.getAll、
//                   eda.pcb_Primitive.getPrimitivesBBox、eda.pcb_Layer.getAllLayers、eda.pcb_Document.beginCommandGroup/commitCommandGroup/save。
const TOOL = 'pcb_pour';
const A = (typeof __CLI__ === 'object' && __CLI__ && __CLI__.args) || {};
const T0 = Date.now();
const W = [];
const now = () => Date.now();
const sleep = (ms) => new Promise((r) => eda.sys_Timer.setTimeoutTimer('lceda_' + Math.random().toString(36).slice(2), ms, r));
const msgOf = (e) => String((e && (e.message || (e.error && e.error.message))) || e);
const codeOf = (e) => (e && (e.code || (e.error && e.error.code))) || 'EXECUTION_ERROR';
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const round = (v, p) => Math.round(v * 10 ** (p || 2)) / 10 ** (p || 2);
let writeAttempted = false;
let writeUncertain = false;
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
const outcomeFields = (data) => {
  if (data && data.outcome) return { outcome: data.outcome, retryAllowed: data.retryAllowed === true, nextAction: data.nextAction || null };
  const adjudicated = resolveMutationOutcome({ writeAttempted, readbackStatus: 'UNMEASURED' });
  return { outcome: adjudicated.outcome, retryAllowed: adjudicated.retryAllowed, nextAction: adjudicated.nextAction };
};
const fail = (code, message, project, data) => { const fields = outcomeFields(data); return Object.assign({ ok: false, tool: TOOL, code, message, project: project || null, data: Object.assign({}, data || {}, fields), warnings: W, elapsedMs: now() - T0 }, fields); };
const ok = (project, data, message) => { const fields = outcomeFields(data); return Object.assign({ ok: true, tool: TOOL, code: 'OK', message: message || 'ok', project, data: Object.assign({}, data || {}, fields), warnings: W, elapsedMs: now() - T0 }, fields); };
const cmdGuard = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_COMMAND_GROUP_GUARD__) return globalThis.__LCEDA_COMMAND_GROUP_GUARD__;
  if (typeof require === 'function') { try { return require('../lib/command_group_guard.js'); } catch (e) {} }
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/command_group_guard.js', 'lib/command_group_guard.js', '../lib/command_group_guard.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
  }
  return null;
})();
const { padGeometry } = (() => {
  if (typeof globalThis !== 'undefined' && globalThis.__LCEDA_PAD_GEOMETRY__) return globalThis.__LCEDA_PAD_GEOMETRY__;
  if (typeof require === 'function') return require('../lib/pad_geometry.js');
  if (typeof process === 'object' && process) {
    const mod = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('module') : null;
    const fs = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('fs') : null;
    const path = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('path') : null;
    if (mod && fs && path) {
      const seeds = [process.argv && process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : null, process.cwd()].filter(Boolean);
      for (const s of seeds) {
        let dir = s;
        for (let i = 0; i < 6; i += 1) {
          for (const rel of ['scripts/lib/pad_geometry.js', 'lib/pad_geometry.js', '../lib/pad_geometry.js']) {
            const cand = path.resolve(dir, rel);
            if (fs.existsSync(cand)) return mod.createRequire(cand)(cand);
          }
          const parent = path.dirname(dir);
          if (parent === dir) break;
          dir = parent;
        }
      }
    }
    if (process.mainModule && typeof process.mainModule.require === 'function') return process.mainModule.require(process.cwd() + '/scripts/lib/pad_geometry.js');
  }
  throw Object.assign(new Error('缺少共享模块 scripts/lib/pad_geometry.js：请通过 scripts/lceda-run.ps1 运行'), { code: 'PAD_GEOMETRY_MODULE_UNAVAILABLE' });
})();

const DEFAULTS = {
  pour: {
    enabled: true,
    layers: { top: ['GND'], bottom: ['GND'] },
    singleNetPerPlane: { inner1: true, inner2: true },
    fillMethod: 'solid', preserveSilos: false, pourPriority: 0, lineWidthMil: 8,
    insetMil: 12, innerPlaneInsetMil: 20,
    keepout: { refreshSkillKeepouts: true, componentPatterns: ['^ANT', '^Y\\d', '^X\\d', '^RF', '^U_ANT', '^AE\\d', '^L\\d', '^FB\\d', '^FL\\d', '^T\\d'], marginMil: 20, ruleTypes: [5, 7], layers: ['top', 'bottom'], excludePads: true },
  },
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function deepMerge(base, over) {
  if (!isObj(over)) return base;
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  for (const k of Object.keys(over)) {
    const ov = over[k];
    if (isObj(ov) && isObj(out[k])) out[k] = deepMerge(out[k], ov);
    else out[k] = ov;
  }
  return out;
}
const P = deepMerge(DEFAULTS, A.profile || {});
const PO = P.pour || {};
const KO = PO.keepout || {};
const matchers = (list) => (Array.isArray(list) ? list : []).map((p) => (p instanceof RegExp ? p : new RegExp(String(p))));
const matchAny = (list, s) => matchers(list).some((r) => r.test(s || ''));

function padBoxOf(pad) {
  const pg = padGeometry(pad);
  return pg.valid ? pg.bbox : null;
}
function padMetaOf(pad, compLayer) {
  const pg = padGeometry(pad);
  if (!pg.valid || !pg.bbox) return null;
  let layerIds = Array.isArray(pg.layerIds) && pg.layerIds.length ? pg.layerIds.map(Number).filter(Number.isFinite) : [];
  if (!layerIds.length) {
    try {
      const l = pad && typeof pad.getState_Layer === 'function' ? Number(pad.getState_Layer()) : NaN;
      if (Number.isFinite(l)) layerIds = [l];
    } catch (e) { /* ignore */ }
  }
  if (!layerIds.length) layerIds = [num(compLayer, 1)];
  const isThroughHole = pg.isThroughHole === true || layerIds.includes(12) || layerIds.length > 1 || num(pg.holeDiameter, 0) > 0;
  return { box: pg.bbox, layerIds, isThroughHole };
}
function unionBoxes(boxes) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const b of boxes || []) {
    if (!b) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return minX < maxX && minY < maxY ? { minX, maxX, minY, maxY } : null;
}
// 对称裁剪包络：器件本体通常关于焊盘中心线对称，而位号丝印偏居一侧；
// 取焊盘跨度与 box 对称半宽的较大值，既保住宽壳晶振（X1）本体宽度，又自动剥离偏置丝印。
function symmetricBodySpan(pMin, pMax, bMin, bMax) {
  const pc = (pMin + pMax) / 2;
  const pHalf = Math.max(0, (pMax - pMin) / 2);
  if (!Number.isFinite(bMin) || !Number.isFinite(bMax) || bMax <= bMin) return [pMin, pMax];
  const symHalf = Math.min(pc - bMin, bMax - pc);
  const half = Math.max(pHalf, symHalf > pHalf ? symHalf : pHalf);
  return [Math.max(bMin, pc - half), Math.min(bMax, pc + half)];
}
function componentBodyBox(box, padBoxes) {
  const u = unionBoxes(padBoxes);
  if (!u) return box;
  const [minX, maxX] = symmetricBodySpan(u.minX, u.maxX, box.minX, box.maxX);
  const [minY, maxY] = symmetricBodySpan(u.minY, u.maxY, box.minY, box.maxY);
  return { minX, maxX, minY, maxY };
}

// 把禁布矩形收缩到「本体」范围，让器件自己的焊盘留在禁布区外，避免路由器连不上焊盘。
// v5.9.3 修复：
//   - 2 脚器件（电感 L1/L2、插件晶振 X1 等）直接按两焊盘主轴（|dx|>=|dy| 判左右，否则判上下）精确取两焊盘内侧夹缝，
//     彻底杜绝含丝印外框把横放 2 脚电感错判为上下焊盘而在器件上下画出细长禁布条的实机 bug；
//   - 3+ 脚器件按焊盘联合包络做归一化边判定，不受丝印外框与长宽比干扰；
//   - 非安装层无本器件焊盘时（如 SMD 电感底面），innerBodyOnly 直接使用对称器件本体包络（不外扩、不偏移）。
function keepoutBoxFor(box, padBoxes, margin, excludePads, opts) {
  const o = opts || {};
  const padGap = Math.max(0, num(o.padGapMil, 0));
  const innerBodyOnly = o.innerBodyOnly === true;
  if (excludePads === false || !padBoxes || !padBoxes.length) {
    if (innerBodyOnly) {
      const bb = o.bodyBox || box;
      return { left: bb.minX, right: bb.maxX, bottom: bb.minY, top: bb.maxY, excludePads: false, innerBodyOnly: true, padGapMil: padGap };
    }
    return { left: box.minX - margin, right: box.maxX + margin, bottom: box.minY - margin, top: box.maxY + margin, excludePads: false };
  }
  const validPads = padBoxes.filter(Boolean);
  if (!validPads.length) {
    if (innerBodyOnly) {
      const bb = o.bodyBox || box;
      return { left: bb.minX, right: bb.maxX, bottom: bb.minY, top: bb.maxY, excludePads: false, innerBodyOnly: true, padGapMil: padGap };
    }
    return { left: box.minX - margin, right: box.maxX + margin, bottom: box.minY - margin, top: box.maxY + margin, excludePads: false };
  }
  const padUnion = unionBoxes(validPads) || box;
  const sideMargin = innerBodyOnly ? 0 : margin;

  // 2 脚器件：按两焊盘中心连线主轴直接取内侧夹缝，免疫丝印外框与封装长宽比
  if (validPads.length === 2) {
    const p0 = validPads[0], p1 = validPads[1];
    const c0x = (p0.minX + p0.maxX) / 2, c0y = (p0.minY + p0.maxY) / 2;
    const c1x = (p1.minX + p1.maxX) / 2, c1y = (p1.minY + p1.maxY) / 2;
    const dx = Math.abs(c1x - c0x), dy = Math.abs(c1y - c0y);
    let left, right, bottom, top;
    let effGap = padGap;
    if (dx >= dy) {
      const pL = c0x <= c1x ? p0 : p1, pR = c0x <= c1x ? p1 : p0;
      const innerSpan = pR.minX - pL.maxX;
      if (effGap > 6 && innerSpan - effGap * 2 < 6) effGap = Math.max(6, Math.min(effGap, Math.floor((innerSpan - 6) / 2)));
      left = pL.maxX + effGap;
      right = pR.minX - effGap;
      const [sy0, sy1] = symmetricBodySpan(padUnion.minY, padUnion.maxY, box.minY, box.maxY);
      bottom = innerBodyOnly ? sy0 : Math.min(box.minY, sy0) - sideMargin;
      top = innerBodyOnly ? sy1 : Math.max(box.maxY, sy1) + sideMargin;
    } else {
      const pB = c0y <= c1y ? p0 : p1, pT = c0y <= c1y ? p1 : p0;
      const innerSpan = pT.minY - pB.maxY;
      if (effGap > 6 && innerSpan - effGap * 2 < 6) effGap = Math.max(6, Math.min(effGap, Math.floor((innerSpan - 6) / 2)));
      bottom = pB.maxY + effGap;
      top = pT.minY - effGap;
      const [sx0, sx1] = symmetricBodySpan(padUnion.minX, padUnion.maxX, box.minX, box.maxX);
      left = innerBodyOnly ? sx0 : Math.min(box.minX, sx0) - sideMargin;
      right = innerBodyOnly ? sx1 : Math.max(box.maxX, sx1) + sideMargin;
    }
    if (right - left < 2 || top - bottom < 2) {
      return { left, right, bottom, top, excludePads: true, innerBodyOnly, padGapMil: effGap, skip: true, reason: 'pads-collapse' };
    }
    return { left, right, bottom, top, excludePads: true, innerBodyOnly, padGapMil: effGap };
  }

  // 3+ 脚或单脚器件：以对称器件本体 / 焊盘联合包络为参照，按归一化比例判边，不受丝印偏置影响
  const ref = innerBodyOnly ? componentBodyBox(box, validPads) : box;
  let left = ref.minX, right = ref.maxX, bottom = ref.minY, top = ref.maxY;
  const sides = { left: false, right: false, top: false, bottom: false };
  const refW = Math.max(1, padUnion.maxX - padUnion.minX);
  const refH = Math.max(1, padUnion.maxY - padUnion.minY);
  const cx = (padUnion.minX + padUnion.maxX) / 2, cy = (padUnion.minY + padUnion.maxY) / 2;
  const tolX = Math.max(1, refW * 0.08), tolY = Math.max(1, refH * 0.08);
  for (const pb of validPads) {
    const pcx = (pb.minX + pb.maxX) / 2, pcy = (pb.minY + pb.maxY) / 2;
    if (Math.abs(pcx - cx) < tolX && Math.abs(pcy - cy) < tolY) continue; // 中心焊盘（如散热盘）不收缩本体
    const d = [
      { side: 'left', v: (pcx - padUnion.minX) / refW },
      { side: 'right', v: (padUnion.maxX - pcx) / refW },
      { side: 'bottom', v: (pcy - padUnion.minY) / refH },
      { side: 'top', v: (padUnion.maxY - pcy) / refH },
    ].sort((a, b) => a.v - b.v);
    const side = d[0].side;
    sides[side] = true;
    if (side === 'left') left = Math.max(left, pb.maxX + padGap);
    else if (side === 'right') right = Math.min(right, pb.minX - padGap);
    else if (side === 'bottom') bottom = Math.max(bottom, pb.maxY + padGap);
    else top = Math.min(top, pb.minY - padGap);
  }
  if (right - left < 2 || top - bottom < 2) {
    return { left, right, bottom, top, excludePads: true, innerBodyOnly, padGapMil: padGap, skip: true, reason: 'pads-collapse' };
  }
  return {
    left: sides.left ? left : left - sideMargin,
    right: sides.right ? right : right + sideMargin,
    bottom: sides.bottom ? bottom : bottom - sideMargin,
    top: sides.top ? top : top + sideMargin,
    excludePads: true,
    innerBodyOnly,
    padGapMil: padGap,
  };
}

// 逻辑层名 -> 官方层 ID（TOP=1, BOTTOM=2, INNER_1..30 = 15..44）
const LAYER_IDS = { top: 1, bottom: 2 };
for (let i = 1; i <= 30; i += 1) LAYER_IDS['inner' + i] = 14 + i;
function layerIdOf(name) {
  if (typeof name === 'number') return name;
  const s = String(name || '').toLowerCase();
  if (LAYER_IDS[s] != null) return LAYER_IDS[s];
  if (/^\d+$/.test(s)) return Number(s);
  return null;
}
function layerNameOf(id) {
  if (id === 1) return 'TOP';
  if (id === 2) return 'BOTTOM';
  if (id >= 15 && id <= 44) return 'INNER_' + (id - 14);
  return String(id);
}

// proposedRegions 同时接受 points/rect 与 pcb_board_setup 的 polygon.source。
// 所有相交判断都在 mil 坐标系中完成；先 bbox 快筛，再做精确边相交/包含判断。
function pointOf(value) {
  const x = Array.isArray(value) ? value[0] : (isObj(value) ? value.x : null);
  const y = Array.isArray(value) ? value[1] : (isObj(value) ? value.y : null);
  return typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) ? { x, y } : null;
}
function bboxOfPoints(points) {
  return {
    minX: Math.min.apply(null, points.map((p) => p.x)), maxX: Math.max.apply(null, points.map((p) => p.x)),
    minY: Math.min.apply(null, points.map((p) => p.y)), maxY: Math.max.apply(null, points.map((p) => p.y)),
  };
}
function polygonArea(points) {
  let twice = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i], b = points[(i + 1) % points.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}
function orient(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
function onSegment(a, b, p) {
  const eps = 1e-7;
  return Math.abs(orient(a, b, p)) <= eps && p.x >= Math.min(a.x, b.x) - eps && p.x <= Math.max(a.x, b.x) + eps
    && p.y >= Math.min(a.y, b.y) - eps && p.y <= Math.max(a.y, b.y) + eps;
}
function segmentsIntersect(a, b, c, d) {
  const o1 = orient(a, b, c), o2 = orient(a, b, d), o3 = orient(c, d, a), o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}
function pointInPolygon(point, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i], b = points[j];
    if (onSegment(a, b, point)) return true;
    if (((a.y > point.y) !== (b.y > point.y)) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function boxesOverlap(a, b) {
  const eps = 1e-7;
  return !!a && !!b && a.minX <= b.maxX + eps && a.maxX + eps >= b.minX && a.minY <= b.maxY + eps && a.maxY + eps >= b.minY;
}
function polygonsOverlap(a, b) {
  if (!boxesOverlap(bboxOfPoints(a), bboxOfPoints(b))) return false;
  for (let i = 0; i < a.length; i += 1) {
    const a1 = a[i], a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j += 1) if (segmentsIntersect(a1, a2, b[j], b[(j + 1) % b.length])) return true;
  }
  return pointInPolygon(a[0], b) || pointInPolygon(b[0], a);
}
function validateSimplePolygon(input) {
  if (!Array.isArray(input) || input.length < 3) return { error: '顶点数必须不少于 3' };
  const points = input.slice();
  if (points.length > 1 && points[0].x === points[points.length - 1].x && points[0].y === points[points.length - 1].y) points.pop();
  if (points.length < 3) return { error: '去除闭合重复顶点后不足 3 个顶点' };
  for (let i = 0; i < points.length; i += 1) {
    if (points[i].x === points[(i + 1) % points.length].x && points[i].y === points[(i + 1) % points.length].y) return { error: '存在重复相邻顶点/零长度边' };
    for (let j = i + 1; j < points.length; j += 1) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
      if (segmentsIntersect(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length])) return { error: '多边形自交或非相邻边接触' };
    }
  }
  const area = polygonArea(points);
  if (!(area > 1e-9)) return { error: '多边形面积必须大于 0' };
  return { points, area, bbox: bboxOfPoints(points) };
}
function pointsFromSource(source) {
  if (!Array.isArray(source) || !source.length) return null;
  if (typeof source[0] === 'number' && typeof source[1] === 'number') {
    // v5.9.4：嘉立创 EDA Pro v4.1.x 原生多边形格式：[x0, y0, 'L', x1, y1, ...] 或 [x0, y0, 'L', x1, y1, 'L', x2, y2, ...]
    const points = [];
    const p0 = pointOf([source[0], source[1]]);
    if (!p0) return null;
    points.push(p0);
    for (let i = 2; i < source.length;) {
      if (typeof source[i] === 'string') {
        const op = source[i].toUpperCase();
        if (op === 'Z') { i += 1; continue; }
        if (op !== 'L') return null;
        i += 1;
        continue;
      }
      if (i + 1 >= source.length) return null;
      const p = pointOf([source[i], source[i + 1]]);
      if (!p) return null;
      points.push(p);
      i += 2;
    }
    return points.length >= 3 ? points : null;
  }
  const command = String(source[0] || '').toUpperCase();
  if (command === 'R') {
    if (source.length < 5 || !source.slice(1, 5).every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    const left = source[1], top = source[2], width = source[3], height = source[4];
    if (!(width > 0 && height > 0)) return null;
    return [{ x: left, y: top - height }, { x: left + width, y: top - height }, { x: left + width, y: top }, { x: left, y: top }];
  }
  const points = [];
  for (let i = 0; i < source.length;) {
    const op = String(source[i] || '').toUpperCase();
    if (op === 'Z') { i += 1; continue; }
    if (op !== 'M' && op !== 'L') return null;
    if (op === 'M' && points.length) return null;
    if (i + 2 >= source.length) return null;
    const p = pointOf([source[i + 1], source[i + 2]]);
    if (!p) return null;
    points.push(p);
    i += 3;
  }
  return points.length >= 3 ? points : null;
}
function isAxisAlignedRect(points) {
  if (!Array.isArray(points) || points.length !== 4) return null;
  const xs = Array.from(new Set(points.map((p) => round(p.x, 6))));
  const ys = Array.from(new Set(points.map((p) => round(p.y, 6))));
  if (xs.length !== 2 || ys.length !== 2) return null;
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  for (let i = 0; i < 4; i += 1) {
    const a = points[i], b = points[(i + 1) % 4];
    if (Math.abs(a.x - b.x) > 1e-6 && Math.abs(a.y - b.y) > 1e-6) return null;
  }
  return { minX, minY, maxX, maxY, width: round(maxX - minX, 6), height: round(maxY - minY, 6) };
}
function pointsToSource(points) {
  // v5.9.4：嘉立创 EDA Pro v4.1.x 的 pcb_MathPolygon.createPolygon 不接受 SVG ['M', ..., 'Z']（返回 undefined）；
  // 轴对齐矩形输出 ['R', left, top, w, h, 0, 0]，通用多边形输出 [x0, y0, 'L', x1, y1, 'L', ..., 'L', x0, y0]。
  const rect = isAxisAlignedRect(points);
  if (rect && rect.width > 0 && rect.height > 0) {
    return ['R', rect.minX, rect.maxY, rect.width, rect.height, 0, 0];
  }
  const source = [points[0].x, points[0].y];
  for (let i = 1; i < points.length; i += 1) source.push('L', points[i].x, points[i].y);
  source.push('L', points[0].x, points[0].y);
  return source;
}
function pointsToSingleLSource(points) {
  const source = [points[0].x, points[0].y, 'L'];
  for (let i = 1; i < points.length; i += 1) source.push(points[i].x, points[i].y);
  source.push(points[0].x, points[0].y);
  return source;
}
function rectPoints(rect) {
  if (Array.isArray(rect) && rect.length === 4 && rect.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return [{ x: rect[0], y: rect[1] }, { x: rect[2], y: rect[1] }, { x: rect[2], y: rect[3] }, { x: rect[0], y: rect[3] }];
  }
  if (!isObj(rect)) return null;
  let left, bottom, right, top;
  if ([rect.minX, rect.minY, rect.maxX, rect.maxY].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    left = rect.minX; bottom = rect.minY; right = rect.maxX; top = rect.maxY;
  } else if ([rect.left, rect.bottom, rect.right, rect.top].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    left = rect.left; bottom = rect.bottom; right = rect.right; top = rect.top;
  } else if ([rect.x1, rect.y1, rect.x2, rect.y2].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    left = rect.x1; bottom = rect.y1; right = rect.x2; top = rect.y2;
  } else {
    const width = rect.width != null ? rect.width : rect.w, height = rect.height != null ? rect.height : rect.h;
    if (![rect.x, rect.y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    left = rect.x; bottom = rect.y; right = rect.x + width; top = rect.y + height;
  }
  return [{ x: left, y: bottom }, { x: right, y: bottom }, { x: right, y: top }, { x: left, y: top }];
}
function proposedGeometry(raw) {
  let points = null, source = null;
  if (raw.points != null) {
    const values = Array.isArray(raw.points) && raw.points.every((v) => typeof v === 'number') && raw.points.length >= 6 && raw.points.length % 2 === 0
      ? Array.from({ length: raw.points.length / 2 }, (_, i) => [raw.points[i * 2], raw.points[i * 2 + 1]]) : raw.points;
    if (!Array.isArray(values)) return { error: 'points 必须是顶点数组' };
    points = values.map(pointOf);
    if (points.some((p) => !p)) return { error: '顶点必须是有限数字 [x,y] 或 {x,y}' };
  } else if (raw.rect != null) {
    points = rectPoints(raw.rect);
    if (!points) return { error: 'rect 必须是 [left,bottom,right,top] 或有限数字矩形对象' };
  } else {
    const polygon = raw.polygon != null ? raw.polygon : raw;
    try { source = Array.isArray(polygon) ? polygon : (polygon.source || (typeof polygon.getSource === 'function' ? polygon.getSource() : null)); } catch (e) { return { error: '读取 polygon.source 失败：' + msgOf(e) }; }
    points = pointsFromSource(source);
    if (!points) return { error: 'polygon.source 仅支持单个 M/L/Z 闭合轮廓或 R 矩形，且坐标必须为有限数字' };
  }
  const valid = validateSimplePolygon(points);
  if (valid.error) return valid;
  return { points: valid.points, area: valid.area, bbox: valid.bbox, source: pointsToSource(valid.points) };
}
function existingPolygonOf(object) {
  try {
    if (typeof object.getState_Polygon !== 'function') return null;
    const polygon = object.getState_Polygon();
    const source = Array.isArray(polygon) ? polygon : (polygon && (polygon.source || (typeof polygon.getSource === 'function' ? polygon.getSource() : null)));
    const points = pointsFromSource(source);
    return points && !validateSimplePolygon(points).error ? points : null;
  } catch (e) { return null; }
}
function canvasHint(e) {
  return /没有相关订阅|扩展 API 不可用|extensionApi/i.test(msgOf(e)) ? '；提示：PCB 编辑器未加载（客户端 pro-pcb 模块版本不匹配或不是离线/半离线模式时会出现）。' : '';
}
async function snapshot() {
  try {
    const p = await eda.dmt_Project.getCurrentProjectInfo();
    if (!p) return { open: false };
    const boards = (await eda.dmt_Board.getAllBoardsInfo().catch(() => [])) || [];
    return { open: true, uuid: p.uuid, friendlyName: p.friendlyName, boards: boards.map((b) => ({ name: b.name, schematic: b.schematic && b.schematic.uuid, pcb: b.pcb && b.pcb.uuid })) };
  } catch (e) { return { open: false }; }
}
async function waitProject(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const p = await eda.dmt_Project.getCurrentProjectInfo();
      if (p) {
        const b = await eda.dmt_Board.getAllBoardsInfo();
        if (Array.isArray(b) && b.length) return p;
      }
    } catch (e) { /* 工程加载中 */ }
    await sleep(700);
  }
  try { return await eda.dmt_Project.getCurrentProjectInfo(); } catch (e) { return null; }
}
async function openAndActivate(uuid) {
  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  if (!tab) throw Object.assign(new Error('打开 PCB 失败（openDocument 返回 undefined）'), { code: 'OPEN_DOC_FAILED' });
  if ((await eda.dmt_EditorControl.activateDocument(tab)) !== true) throw Object.assign(new Error('激活 PCB 失败'), { code: 'OPEN_DOC_FAILED' });
  await sleep(500);
}

try {
  const project = await waitProject(30000);
  if (!project) return fail('NO_PROJECT', '当前没有打开的工程（open --path 后需等工程加载完成，可直接重试一次）', null);
  const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
  if (!boards.length) return fail('NO_BOARD', '工程内没有 Board', await snapshot());
  let board = boards[0];
  if (A.board) { board = boards.find((b) => b.name === A.board); if (!board) return fail('NO_BOARD', '找不到 Board: ' + A.board, await snapshot()); }
  const pcbUuid = board.pcb && board.pcb.uuid;
  if (!pcbUuid) return fail('NO_PCB', 'Board 没有关联 PCB', await snapshot());
  await openAndActivate(pcbUuid);

  if (PO.enabled === false) return fail('POUR_DISABLED', 'profile.pour.enabled=false，未执行铺铜；如需铺铜请打开该开关', await snapshot());

  const action = A.action || 'all';
  if (!['all', 'pour', 'keepout', 'rebuild'].includes(action)) return fail('INVALID_PARAM', 'action 只能是 all / pour / keepout / rebuild，收到 ' + action, await snapshot());
  const dryRun = A.dryRun === true;
  const hasProposedRegions = Array.isArray(A.proposedRegions);
  if (hasProposedRegions && !dryRun && A.confirmed !== true) {
    return fail('CONFIRMATION_REQUIRED', 'proposedRegions 非 dryRun 必须 confirmed:true；先以 dryRun 核对面积、层与重叠警告，未调用任何创建/删除 API', await snapshot());
  }
  const skipLegacyForProposed = hasProposedRegions && A.includeLegacy !== true;
  const fillMethod = A.fillMethod || PO.fillMethod || 'solid';
  if (!['solid', '45grid', '90grid'].includes(fillMethod)) return fail('INVALID_PARAM', 'fillMethod 只能是 solid / 45grid / 90grid', await snapshot());
  const preserveSilos = A.preserveSilos === true ? true : (A.preserveSilos === false ? false : PO.preserveSilos === true);
  const priority = num(A.pourPriority, num(PO.pourPriority, 0));
  const lineWidth = num(A.lineWidthMil, num(PO.lineWidthMil, 8));

  // ---------- 层信息 ----------
  let activeLayers = [];
  try {
    const ls = (await eda.pcb_Layer.getAllLayers()) || [];
    activeLayers = ls.filter((l) => (l.type === 'SIGNAL' || l.type === 'PLANE') && l.layerStatus !== 0).map((l) => l.id);
  } catch (e) { W.push('读取层信息失败：' + msgOf(e)); }

  // ---------- 板框 ----------
  let boardBox = null, outlinePolygon = null, outlineFrom = 'none';
  try {
    const page = await eda.pcb_Primitive.findPrimitives({ layers: [11], limit: 500 });
    const ids = ((page && page.items) || []).map((it) => it.primitiveId).filter(Boolean);
    if (ids.length) {
      const b = await eda.pcb_Primitive.getPrimitivesBBox(ids);
      if (b) boardBox = { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
  } catch (e) { W.push('读取板框包围盒失败：' + msgOf(e)); }
  try {
    const polys = (await eda.pcb_PrimitivePolyline.getAll()) || [];
    for (const p of polys) {
      if (num(p.getState_Layer(), -1) !== 11) continue;
      const poly = p.getState_Polygon();
      if (poly) { outlinePolygon = poly; outlineFrom = 'polyline'; break; }
    }
  } catch (e) { W.push('读取板框轮廓失败：' + msgOf(e)); }
  if (!outlinePolygon) {
    if (!boardBox) {
      // 连板框包围盒都没有：用器件包围盒兜底
      try {
        const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
        const boxes = [];
        for (const c of comps) {
          const b = await eda.pcb_Primitive.getPrimitivesBBox([c.getState_PrimitiveId()]).catch(() => null);
          if (b) boxes.push(b);
        }
        if (boxes.length) {
          boardBox = {
            minX: Math.min.apply(null, boxes.map((b) => b.minX)), maxX: Math.max.apply(null, boxes.map((b) => b.maxX)),
            minY: Math.min.apply(null, boxes.map((b) => b.minY)), maxY: Math.max.apply(null, boxes.map((b) => b.maxY)),
          };
        }
      } catch (e) { W.push('兜底读取器件包围盒失败：' + msgOf(e)); }
    }
    if (boardBox) {
      const inset = num(A.insetMil, 0);
      const x = boardBox.minX + inset, y = boardBox.maxY - inset;
      const w = Math.max(1, boardBox.maxX - boardBox.minX - 2 * inset), h = Math.max(1, boardBox.maxY - boardBox.minY - 2 * inset);
      outlinePolygon = eda.pcb_MathPolygon.createPolygon(['R', x, y, w, h, 0, 0]);
      outlineFrom = 'bbox';
      if (inset) W.push('没有板框折线，按板框包围盒内缩 ' + inset + 'mil 生成铺铜轮廓');
      else W.push('没有找到板框折线（11 号层的闭合折线），铺铜轮廓改用板框包围盒矩形；非矩形板请自行确认');
    }
  }
  if (!outlinePolygon) return fail('NO_BOARD_OUTLINE', '找不到板框（11 号层）或任何器件包围盒，无法确定铺铜区域', await snapshot());

  // ---------- 网络解析（v5.4：多地网络边界防旁路提醒） ----------
  let allNets = [];
  try { allNets = (await (eda.pcb_Net.getAllNetsName ? eda.pcb_Net.getAllNetsName() : eda.pcb_Net.getAllNetName())) || []; } catch (e) { W.push('读取网络名失败：' + msgOf(e)); }
  const detectedGroundNets = allNets.filter((n) => /^(?:GND|AGND|DGND|PGND|GNDA|GNDD|VSS|0V)|(?:_GND|GND_)/i.test(String(n || '')));
  if (detectedGroundNets.length > 1) {
    W.push('检测到多个独立地网络（' + detectedGroundNets.join(', ') + '）：请按真实拓扑分别界定铺铜区，避免整板地铜意外旁路防反接 MOS、电流采样电阻或隔离边界');
  }
  function resolveNets(entry) {
    if (!entry) return [];
    if (allNets.includes(entry)) return [entry];
    try {
      const re = new RegExp('^' + entry + '$');
      const hit = allNets.filter((n) => re.test(n));
      return hit;
    } catch (e) { return []; }
  }

  function pourPolygonForLayer(layerId) {
    const isInner = layerId >= 15 && layerId <= 44;
    const inset = num(A.insetMil, isInner ? num(PO.innerPlaneInsetMil, num(PO.insetMil, 20)) : num(PO.insetMil, 0));
    if (boardBox && inset > 0) {
      const bw = boardBox.maxX - boardBox.minX, bh = boardBox.maxY - boardBox.minY;
      if (bw > 2 * inset + 2 && bh > 2 * inset + 2) {
        return eda.pcb_MathPolygon.createPolygon(['R', boardBox.minX + inset, boardBox.maxY - inset, bw - 2 * inset, bh - 2 * inset, 0, 0]);
      }
    }
    return outlinePolygon;
  }

  const poursCreated = [], poursExisting = [], poursSkipped = [];
  const poursRequested = [];

  // v6.0 僵尸命令组前置拦截：落盘铺铜/禁布前先探活，杜绝写入未提交命令组导致重开丢失
  if (!dryRun && cmdGuard && typeof cmdGuard.detectOpenCommandGroup === 'function' && A.skipCommandGroupProbe !== true) {
    const probe = await cmdGuard.detectOpenCommandGroup(eda, { recoverCommandGroup: A.recoverCommandGroup });
    if (probe && probe.conflict) {
      return fail(probe.code || 'COMMAND_GROUP_CONFLICT', probe.message, await snapshot(), {
        outcome: 'failure', retryAllowed: false, nextAction: 'COMMIT_OR_ROLLBACK_COMMAND_GROUP',
        leakedGroupId: probe.leakedGroupId || null,
      });
    }
    if (probe && probe.recovered) W.push('铺铜前已按 recoverCommandGroup 恢复僵尸命令组 ' + probe.recovered.groupId);
  }

  // v6.0：原生支持自定义多边形铺铜 customPours[]（适配多隔离区安全多边形与分割电源岛，不再被迫手写原生 create API）
  const customPoursInput = Array.isArray(A.customPours) ? A.customPours : [];
  if (customPoursInput.length && (action === 'all' || action === 'pour')) {
    let allExistingCustom = [];
    try { allExistingCustom = (await eda.pcb_PrimitivePour.getAll()) || []; } catch (e) { W.push('读取已有覆铜失败：' + msgOf(e)); }
    for (let ci = 0; ci < customPoursInput.length; ci += 1) {
      const cp = customPoursInput[ci] || {};
      const layerId = layerIdOf(cp.layer != null ? cp.layer : cp.layerId);
      const layerName = layerId != null ? layerNameOf(layerId).toLowerCase() : String(cp.layer || '');
      const net = String(cp.net || '').trim();
      if (!net || layerId == null) {
        poursSkipped.push({ index: ci, net, layer: layerName, reason: 'missing-net-or-layer' });
        W.push('customPours[' + ci + '] 缺少有效 net 或 layer，已跳过');
        continue;
      }
      if (activeLayers.length && !activeLayers.includes(layerId)) {
        poursSkipped.push({ index: ci, net, layer: layerName, layerId, reason: 'inactive-layer' });
        W.push('customPours[' + ci + '] 所在层 ' + layerName + ' 未启用，跳过');
        continue;
      }
      if (allNets.length && !allNets.includes(net)) {
        poursSkipped.push({ index: ci, net, layer: layerName, layerId, reason: 'unknown-net' });
        W.push('customPours[' + ci + '] 网络 ' + net + ' 不存在于 PCB，跳过');
        continue;
      }
      let rawPts = null;
      if (Array.isArray(cp.rect) && cp.rect.length >= 4) {
        const rx1 = Math.min(cp.rect[0], cp.rect[2]), rx2 = Math.max(cp.rect[0], cp.rect[2]);
        const ry1 = Math.min(cp.rect[1], cp.rect[3]), ry2 = Math.max(cp.rect[1], cp.rect[3]);
        rawPts = [{ x: rx1, y: ry1 }, { x: rx2, y: ry1 }, { x: rx2, y: ry2 }, { x: rx1, y: ry2 }];
      } else if (Array.isArray(cp.points)) {
        rawPts = cp.points.map(pointOf).filter(Boolean);
      } else if (cp.polygon && Array.isArray(cp.polygon.source)) {
        rawPts = pointsFromSource(cp.polygon.source);
      }
      const checked = rawPts ? validateSimplePolygon(rawPts) : { error: '缺少有效 points/rect/polygon' };
      if (checked.error) {
        poursSkipped.push({ index: ci, net, layer: layerName, layerId, reason: checked.error });
        W.push('customPours[' + ci + '] 多边形无效（' + checked.error + '），跳过');
        continue;
      }
      const pourName = String(cp.name || ('POUR_CUSTOM_' + net + '_' + layerName + '_' + (ci + 1)));
      poursRequested.push({ layer: layerName, layerId, net, name: pourName, custom: true });
      const dup = allExistingCustom.find((o) => {
        try { return num(o.getState_Layer(), -1) === layerId && String(o.getState_PourName ? o.getState_PourName() : '') === pourName; }
        catch (e) { return false; }
      });
      if (dup) {
        poursExisting.push({ net, layer: layerName, layerId, name: pourName, custom: true, id: dup.getState_PrimitiveId() });
        continue;
      }
      if (dryRun) {
        poursCreated.push({ net, layer: layerName, layerId, name: pourName, custom: true, dryRun: true, vertices: checked.points.length });
        continue;
      }
      try {
        const poly = eda.pcb_MathPolygon.createPolygon(pointsToSource(checked.points));
        if (!poly) throw new Error('createPolygon 返回空');
        const fm = cp.fillMethod != null ? (String(cp.fillMethod).toLowerCase() === 'grid' ? 2 : (String(cp.fillMethod).toLowerCase() === 'none' ? 0 : 1)) : fillMethod;
        const ps = cp.preserveSilos != null ? !!cp.preserveSilos : preserveSilos;
        const prio = num(cp.priority != null ? cp.priority : cp.pourPriority, priority);
        const lw = num(cp.lineWidthMil, lineWidth);
        writeAttempted = true;
        const created = await eda.pcb_PrimitivePour.create(net, layerId, poly, fm, ps, pourName, prio, lw, false);
        poursCreated.push({ net, layer: layerName, layerId, name: pourName, custom: true, id: created && created.getState_PrimitiveId ? created.getState_PrimitiveId() : null });
        if (!created) { writeUncertain = true; W.push('创建自定义覆铜返回空 ' + pourName + '：变更结果 unknown，禁止盲目重试'); }
      } catch (e) {
        writeUncertain = true;
        poursSkipped.push({ index: ci, net, layer: layerName, layerId, name: pourName, error: msgOf(e) });
        W.push('创建自定义覆铜失败 ' + pourName + '：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试');
      }
    }
  }

  const skipFullBoardForCustom = customPoursInput.length > 0 && A.layers == null && A.includeFullBoardPours !== true;
  if (!skipLegacyForProposed && !skipFullBoardForCustom && (action === 'all' || action === 'pour')) {
    const layersCfg = (A.layers && typeof A.layers === 'object') ? A.layers : (PO.layers || {});
    const singleMap = isObj(PO.singleNetPerPlane) ? PO.singleNetPerPlane : {};
    let allExistingPours = [];
    try { allExistingPours = (await eda.pcb_PrimitivePour.getAll()) || []; } catch (e) { W.push('读取已有覆铜失败：' + msgOf(e)); }
    for (const [layerName, entries] of Object.entries(layersCfg)) {
      const layerId = layerIdOf(layerName);
      if (layerId == null) { W.push('未知铺铜层名：' + layerName + '（可用 top/bottom/inner1..inner4 或层号）'); continue; }
      if (activeLayers.length && !activeLayers.includes(layerId)) { W.push('铺铜层 ' + layerName + '（ID ' + layerId + '）未启用或不存在，跳过'); continue; }
      const entryList = Array.isArray(entries) ? entries : [entries];
      const singleNet = !!singleMap[String(layerName).toLowerCase()];
      const nets = [];
      for (const entry of entryList) {
        const resolved = resolveNets(String(entry));
        for (const n of resolved) if (!nets.includes(n)) nets.push(n);
        if (singleNet && nets.length) break;
        if (!singleNet && !resolved.length) W.push('铺铜网络 ' + entry + ' 不存在于当前 PCB（层 ' + layerName + '），跳过');
      }
      if (singleNet && !nets.length) W.push('铺铜层 ' + layerName + ' 未匹配到任何现有网络（候选：' + entryList.join(', ') + '），跳过');
      if (!nets.length) continue;
      const targetNets = singleNet ? [nets[0]] : nets;
      for (const net of targetNets) poursRequested.push({ layer: layerName, layerId, net });

      const existing = allExistingPours.filter((o) => { try { return num(o.getState_Layer(), -1) === layerId; } catch (e) { return false; } });
      const layerPoly = pourPolygonForLayer(layerId);
      for (const net of targetNets) {
        const found = existing.find((o) => { try { return (o.getState_Net() || '') === net; } catch (e) { return false; } });
        if (found) { poursExisting.push({ net, layer: layerName, layerId, id: found.getState_PrimitiveId() }); continue; }
        if (dryRun) { poursCreated.push({ net, layer: layerName, layerId, dryRun: true }); continue; }
        try {
          writeAttempted = true;
          const created = await eda.pcb_PrimitivePour.create(net, layerId, layerPoly, fillMethod, preserveSilos, 'POUR_' + net + '_' + layerName, priority, lineWidth, false);
          poursCreated.push({ net, layer: layerName, layerId, id: created && created.getState_PrimitiveId ? created.getState_PrimitiveId() : null });
          if (!created) { writeUncertain = true; W.push('创建覆铜返回空 ' + net + '@' + layerName + '：变更结果 unknown，禁止盲目重试'); }
        } catch (e) { writeUncertain = true; poursSkipped.push({ net, layer: layerName, layerId, error: msgOf(e) }); W.push('创建覆铜失败 ' + net + '@' + layerName + '：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
      }
    }
  }

  // ---------- 分级禁铺区（天线全层净空 / 晶振保内层地 / 电感避涡流 / 安装孔退铜） ----------
  const keepoutsCreated = [], keepoutsExisting = [], keepoutsSkipped = [], keepoutsRemoved = [];
  if (!skipLegacyForProposed && (action === 'all' || action === 'keepout')) {
    const legacyLayers = (Array.isArray(KO.layers) ? KO.layers : ['top', 'bottom']).map((n) => ({ name: String(n), id: layerIdOf(n) })).filter((l) => l.id != null);
    const legacyMargin = num(KO.marginMil, 20);
    const legacyRules = Array.isArray(KO.ruleTypes) && KO.ruleTypes.length ? KO.ruleTypes : [5, 7];
    const cats = isObj(KO.categories) ? KO.categories : null;
    const refreshSkill = A.refreshSkillKeepouts != null ? !!A.refreshSkillKeepouts : KO.refreshSkillKeepouts !== false;
    let comps = [];
    try { comps = (await eda.pcb_PrimitiveComponent.getAll()) || []; } catch (e) { W.push('读取器件失败：' + msgOf(e)); }
    let existingRegions = [];
    try { existingRegions = (await eda.pcb_PrimitiveRegion.getAll()) || []; } catch (e) { W.push('读取已有区域失败：' + msgOf(e)); }
    const existingKey = new Set();
    const unnamedBoxes = [];
    const staleIds = [];
    for (const r of existingRegions) {
      try {
        const rn = String(r.getState_RegionName() || '');
        const rl = r.getState_Layer();
        const rid = r.getState_PrimitiveId && r.getState_PrimitiveId();
        if (refreshSkill && /^KEEPOUT_/.test(rn) && rid) staleIds.push({ id: rid, name: rn, layer: rl });
        else if (rn) existingKey.add(rn + '@' + rl);
        else if (rid) {
          const rb = await eda.pcb_Primitive.getPrimitivesBBox([rid]).catch(() => null);
          if (rb) unnamedBoxes.push({ id: rid, layer: rl, box: rb });
        }
      } catch (e) { /* 忽略单条 */ }
    }
    if (!dryRun && staleIds.length && typeof eda.pcb_PrimitiveRegion.delete === 'function') {
      try {
        writeAttempted = true;
        await eda.pcb_PrimitiveRegion.delete(staleIds.map((x) => x.id));
        for (const s of staleIds) keepoutsRemoved.push(s);
      } catch (e) { writeUncertain = true; W.push('清理旧 Skill 禁布区失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
    } else if (dryRun && staleIds.length) {
      for (const s of staleIds) keepoutsRemoved.push(Object.assign({ dryRun: true }, s));
    }

    const resolvePolicy = (des, padCount, footprintText) => {
      if (cats) {
        for (const [catName, cfg] of Object.entries(cats)) {
          if (cfg && matchAny(cfg.patterns, des)) {
            // v5.1：^H\d 常用于排针（Header），多脚器件（padCount > 1 且非 ^MH\d）绝不当作安装孔加禁布区！
            if (catName === 'mountingHole' && padCount > 1 && !/^MH\d/i.test(String(des || ''))) continue;
            // v6.0：^L\d 在部分工程可能用于千兆网口 RJ45（如 HPM5E L8），脚数 > maxPads(4) 或连接器封装绝不当作电感！
            if (catName === 'inductor') {
              const maxIndPads = num(cfg.maxPads, 4);
              const exFp = Array.isArray(cfg.excludeFootprintPatterns) && cfg.excludeFootprintPatterns.length
                ? cfg.excludeFootprintPatterns
                : ['RJ45', 'JACK', 'CONN', 'USB', 'HEADER', 'FPC', 'CARD', 'HDMI', 'DB9'];
              if (padCount > maxIndPads || (footprintText && matchAny(exFp, footprintText))) continue;
            }
            const ls = cfg.layers === 'all'
              ? (activeLayers.length ? activeLayers : [1, 2]).map((id) => ({ name: layerNameOf(id).toLowerCase(), id }))
              : (Array.isArray(cfg.layers) ? cfg.layers : ['top', 'bottom']).map((n) => ({ name: String(n), id: layerIdOf(n) })).filter((l) => l.id != null);
            return {
              category: catName, layers: ls, margin: num(cfg.marginMil, legacyMargin),
              excludePads: cfg.excludePads != null ? cfg.excludePads !== false : KO.excludePads !== false,
              innerBodyOnly: cfg.innerBodyOnly === true,
              padGapMil: num(cfg.padGapMil, cfg.innerBodyOnly === true ? 6 : 0),
              allowPadCover: cfg.allowPadCover === true || KO.allowPadCover === true || A.allowPadCover === true,
              mountingRuleTypes: Array.isArray(cfg.mountingRuleTypes) ? cfg.mountingRuleTypes : legacyRules,
              otherRuleTypes: Array.isArray(cfg.otherRuleTypes) ? cfg.otherRuleTypes : legacyRules,
            };
          }
        }
      }
      if (!matchAny(KO.componentPatterns, des)) return null;
      if (matchAny(['^L\\d', '^T\\d'], des) && (padCount > 4 || (footprintText && /(?:RJ45|JACK|CONN|USB|HEADER|FPC|CARD|HDMI|DB9)/i.test(footprintText)))) return null;
      return { category: 'legacy', layers: legacyLayers, margin: legacyMargin, excludePads: KO.excludePads !== false, allowPadCover: KO.allowPadCover === true || A.allowPadCover === true, mountingRuleTypes: legacyRules, otherRuleTypes: legacyRules };
    };

    for (const c of comps) {
      let designator = '', compLayer = 1, compFootprint = '';
      try {
        designator = String(c.getState_Designator() || '');
        compLayer = num(c.getState_Layer && c.getState_Layer(), 1);
        compFootprint = String((c.getState_FootprintName && c.getState_FootprintName()) || (c.getState_Name && c.getState_Name()) || '');
      } catch (e) { /* ignore */ }
      let rawPads = [];
      try {
        rawPads = (await eda.pcb_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId()).catch(() => [])) || [];
      } catch (e) { W.push('读取器件焊盘失败 ' + designator + '：' + msgOf(e)); }
      const pol = resolvePolicy(designator, rawPads.length, compFootprint);
      if (!pol) continue;
      let box = null;
      try { box = await eda.pcb_Primitive.getPrimitivesBBox([c.getState_PrimitiveId()]); } catch (e) { W.push('读取禁铺器件包围盒失败 ' + designator + '：' + msgOf(e)); }
      if (!box) continue;
      let padMetas = [];
      let padBoxes = [];
      if (pol.excludePads || pol.innerBodyOnly) {
        padMetas = rawPads.map((rp) => padMetaOf(rp, compLayer)).filter(Boolean);
        padBoxes = padMetas.map((pm) => pm.box);
        if (rawPads.length > padBoxes.length) {
          W.push('禁布器件 ' + designator + ' 有 ' + (rawPads.length - padBoxes.length) + '/' + rawPads.length + ' 个焊盘几何读不到真实尺寸，未使用默认尺寸替代');
        }
      }
      const bodyBox = componentBodyBox(box, padBoxes);
      const baseKb = keepoutBoxFor(box, padBoxes, pol.margin, pol.excludePads, { innerBodyOnly: pol.innerBodyOnly, padGapMil: pol.padGapMil, bodyBox });
      if (!pol.innerBodyOnly && baseKb.skip && !pol.allowPadCover) {
        keepoutsSkipped.push({ designator, category: pol.category, reason: baseKb.reason, padCount: padBoxes.length });
        W.push('禁布器件 ' + designator + '(' + pol.category + ') 排除焊盘后无净空本体（' + baseKb.reason + '），已跳过以免遮盖焊盘');
        continue;
      }
      let anyLayerValid = false;
      for (const L of pol.layers) {
        if (activeLayers.length && !activeLayers.includes(L.id)) { W.push('禁铺层 ' + L.name + ' 未启用，跳过 ' + designator); continue; }
        const rTypes = (L.id === compLayer) ? pol.mountingRuleTypes : pol.otherRuleTypes;
        if (!Array.isArray(rTypes) || !rTypes.length) continue;
        // v5.9.3：仅对启用 innerBodyOnly 的电感/晶振按层区分安装面与背面——
        // 安装面与通孔层严格排除本层焊盘（取两焊盘间内本体），SMD 背面无本器件焊盘时直接覆盖对称器件本体正下方；
        // 非 innerBodyOnly（legacy/antenna 等）维持整器件统一口径，确保 pads-collapse 跨层一致跳过。
        const layerPadBoxes = (pol.innerBodyOnly && pol.excludePads)
          ? padMetas.filter((pm) => pm.isThroughHole || pm.layerIds.includes(L.id)).map((pm) => pm.box)
          : padBoxes;
        let kb;
        if (pol.innerBodyOnly && pol.excludePads && !layerPadBoxes.length && padMetas.length && L.id !== compLayer) {
          kb = Object.assign(keepoutBoxFor(box, [], pol.margin, false, { innerBodyOnly: true, padGapMil: 0, bodyBox }), { excludePads: true, underBodyOppositeLayer: true });
        } else if (pol.innerBodyOnly && pol.excludePads && layerPadBoxes.length !== padBoxes.length) {
          kb = keepoutBoxFor(box, layerPadBoxes, pol.margin, true, { innerBodyOnly: true, padGapMil: pol.padGapMil, bodyBox });
        } else {
          kb = baseKb;
        }
        if (kb.skip) {
          if (pol.allowPadCover) {
            kb = { left: box.minX - pol.margin, right: box.maxX + pol.margin, bottom: box.minY - pol.margin, top: box.maxY + pol.margin, excludePads: false, fallback: 'pads-collapse' };
          } else {
            keepoutsSkipped.push({ designator, category: pol.category, layer: L.name, layerId: L.id, reason: kb.reason, padCount: layerPadBoxes.length });
            continue;
          }
        }
        anyLayerValid = true;
        const left = kb.left, top = kb.top, w = Math.max(1, kb.right - kb.left), h = Math.max(1, kb.top - kb.bottom);
        const name = 'KEEPOUT_' + designator + '_' + L.name;
        const key = name + '@' + L.id;
        const hitUnnamed = unnamedBoxes.find((u) => u.layer === L.id
          && Math.abs(u.box.minX - left) <= 1.5 && Math.abs(u.box.maxY - top) <= 1.5
          && Math.abs((u.box.maxX - u.box.minX) - w) <= 1.5 && Math.abs((u.box.maxY - u.box.minY) - h) <= 1.5);
        if (existingKey.has(key) || (!refreshSkill && hitUnnamed)) { keepoutsExisting.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name }); continue; }
        if (refreshSkill && hitUnnamed && !dryRun && typeof eda.pcb_PrimitiveRegion.delete === 'function') {
          try { writeAttempted = true; await eda.pcb_PrimitiveRegion.delete([hitUnnamed.id]); keepoutsRemoved.push({ id: hitUnnamed.id, name: '(unnamed-match:' + name + ')', layer: L.id }); } catch (e) { writeUncertain = true; W.push('清理匹配禁布区失败 ' + name + '：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
        }
        if (dryRun) { keepoutsCreated.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name, ruleTypes: rTypes, dryRun: true, excludePads: kb.excludePads, padCount: layerPadBoxes.length }); continue; }
        try {
          const poly = eda.pcb_MathPolygon.createPolygon(['R', left, top, w, h, 0, 0]);
          writeAttempted = true;
          const reg = await eda.pcb_PrimitiveRegion.create(L.id, poly, rTypes, name, 0, false);
          keepoutsCreated.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name, ruleTypes: rTypes, id: reg && reg.getState_PrimitiveId ? reg.getState_PrimitiveId() : null, excludePads: kb.excludePads, padCount: layerPadBoxes.length, fallback: kb.fallback || null });
          existingKey.add(key);
          if (!reg) { writeUncertain = true; W.push('创建禁铺区返回空 ' + name + '：变更结果 unknown，禁止盲目重试'); }
        } catch (e) { writeUncertain = true; keepoutsSkipped.push({ designator, category: pol.category, layer: L.name, layerId: L.id, name, error: msgOf(e) }); W.push('创建禁铺区失败 ' + name + '：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
      }
      if (!anyLayerValid && baseKb.skip) {
        W.push('禁布器件 ' + designator + '(' + pol.category + ') 排除焊盘后无净空本体（' + baseKb.reason + '），已跳过以免遮盖焊盘');
      }
    }
  }

  // ---------- v5.8 proposedRegions：多边形铺铜/定向禁布 ----------
  const proposedResult = { confirmed: A.confirmed === true, planned: [], created: [], skipped: [], overlapWarnings: [], overlapUnmeasured: [] };
  if (hasProposedRegions) {
    const existingPourObjects = (await eda.pcb_PrimitivePour.getAll().catch(() => [])) || [];
    const existingRegionObjects = (await eda.pcb_PrimitiveRegion.getAll().catch(() => [])) || [];
    const existingGeometry = [];
    for (const [kind, list] of [['pour', existingPourObjects], ['region', existingRegionObjects]]) {
      for (const obj of list) {
        const layer = num(obj.getState_Layer && obj.getState_Layer(), null);
        const id = obj.getState_PrimitiveId && obj.getState_PrimitiveId();
        let points = existingPolygonOf(obj);
        if (!points) {
          const box = await eda.pcb_Primitive.getPrimitivesBBox([id]).catch(() => null);
          if (box) points = rectPoints(box);
        }
        if (points) existingGeometry.push({ kind, id, layer, points });
        else proposedResult.overlapUnmeasured.push({ kind, id, layer, reason: 'EXISTING_POLYGON_UNREADABLE' });
      }
    }
    const normalized = [];
    for (let ri = 0; ri < A.proposedRegions.length; ri += 1) {
      const raw = A.proposedRegions[ri] || {};
      const id = String(raw.id || raw.regionName || raw.name || ('REGION_' + (ri + 1)));
      const geometry = proposedGeometry(raw);
      if (geometry.error) {
        normalized.push({ id, error: geometry.error });
        continue;
      }
      const rawRules = Array.isArray(raw.ruleTypes) ? raw.ruleTypes : [];
      const type = String(raw.ruleType || raw.type || (rawRules.length ? 'keepout' : (raw.net ? 'pour' : 'keepout'))).toLowerCase();
      if (type !== 'pour' && type !== 'keepout') {
        normalized.push({ id, error: 'ruleType 只能是 pour 或 keepout' });
        continue;
      }
      const layerInputs = Array.isArray(raw.layers) ? raw.layers : [raw.layerId != null ? raw.layerId : raw.layer];
      const layerIds = layerInputs.map(layerIdOf);
      if (!layerIds.length || layerIds.some((id) => id == null || (activeLayers.length && !activeLayers.includes(id)))) {
        normalized.push({ id, error: 'layer/layers 包含未启用或非法铜层：' + layerInputs.join(',') });
        continue;
      }
      if (type === 'pour' && (!raw.net || (allNets.length && !allNets.includes(raw.net)))) {
        normalized.push({ id, error: 'pour 必须指定当前 PCB 已存在的 net' });
        continue;
      }
      for (const layerId of layerIds) {
        const warnings = [];
        for (const other of existingGeometry) {
          if (other.layer != null && other.layer !== layerId) continue;
          if (polygonsOverlap(geometry.points, other.points)) {
            const hit = { regionId: id, withId: other.id || null, withType: other.kind, layerId };
            warnings.push(hit);
            proposedResult.overlapWarnings.push(hit);
          }
        }
        normalized.push({
          id, type, net: type === 'pour' ? String(raw.net) : null, layerId, points: geometry.points, source: geometry.source,
          areaMil2: round(geometry.area, 3), overlapWarnings: warnings,
          ruleTypes: type === 'keepout' ? (rawRules.length ? rawRules : [5]) : [],
          lineWidthMil: num(raw.lineWidthMil != null ? raw.lineWidthMil : raw.lineWidth, lineWidth),
          priority: num(raw.priority, priority), primitiveLock: raw.primitiveLock === true,
        });
      }
    }
    const invalid = normalized.filter((x) => x.error);
    if (invalid.length) {
      proposedResult.skipped = invalid;
      return fail('INVALID_PROPOSED_REGION', 'proposedRegions 含非法顶点/层/网络或自交多边形，未执行任何创建：' + invalid.map((x) => x.id + '(' + x.error + ')').join('；'), await snapshot(), { regions: proposedResult });
    }
    proposedResult.planned = normalized.map((x) => Object.assign({ dryRun: true }, x));
    if (!dryRun) {
      for (const item of normalized) {
        try {
          let poly = eda.pcb_MathPolygon.createPolygon(item.source);
          if (!poly && Array.isArray(item.points) && item.points.length >= 3) {
            poly = eda.pcb_MathPolygon.createPolygon(pointsToSingleLSource(item.points));
          }
          if (!poly) throw new Error('createPolygon 返回空');
          writeAttempted = true;
          let created = null;
          if (item.type === 'pour') {
            created = await eda.pcb_PrimitivePour.create(item.net, item.layerId, poly, fillMethod, preserveSilos, item.id, item.priority, item.lineWidthMil, item.primitiveLock);
            const primitiveId = created && created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
            const rec = Object.assign({}, item, { primitiveId, dryRun: false });
            proposedResult.created.push(rec);
            poursCreated.push({ net: item.net, layer: layerNameOf(item.layerId).toLowerCase(), layerId: item.layerId, id: primitiveId });
          } else {
            created = await eda.pcb_PrimitiveRegion.create(item.layerId, poly, item.ruleTypes, item.id, item.priority, item.primitiveLock);
            const primitiveId = created && created.getState_PrimitiveId ? created.getState_PrimitiveId() : null;
            const rec = Object.assign({}, item, { primitiveId, dryRun: false });
            proposedResult.created.push(rec);
            keepoutsCreated.push({ designator: null, category: 'proposedRegion', layer: layerNameOf(item.layerId).toLowerCase(), layerId: item.layerId, name: item.id, ruleTypes: item.ruleTypes, id: primitiveId });
          }
          if (!created) { writeUncertain = true; W.push('proposedRegion 创建返回空 ' + item.id + '：变更结果 unknown，禁止盲目重试'); }
        } catch (e) {
          writeUncertain = true;
          proposedResult.skipped.push({ id: item.id, layerId: item.layerId, error: msgOf(e) });
          W.push('proposedRegion 创建失败 ' + item.id + '：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试');
        }
      }
    }
  }

  // ---------- 重建铜区域并保存 ----------
  let rebuilt = null, saved = null;
  const shouldRebuild = !dryRun && (action === 'rebuild' || A.rebuild === true || (A.rebuild !== false && action !== 'keepout' && (poursCreated.length || keepoutsCreated.length || keepoutsRemoved.length)));
  if (shouldRebuild) {
    try {
      writeAttempted = true;
      const res = await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
      rebuilt = { count: Array.isArray(res) ? res.length : 0 };
    } catch (e) {
      writeUncertain = true;
      W.push('重建覆铜失败（覆铜边框可能已创建，禁止盲目重试，请先只读回读）：' + msgOf(e) + canvasHint(e));
      rebuilt = { error: msgOf(e) };
    }
  }

  // 创建/删除后必须通过官方 getAll 回读本批 primitiveId；缺失、空 ID 或回读异常均不得视为成功。
  const readback = { required: !dryRun && (poursCreated.length > 0 || keepoutsCreated.length > 0 || keepoutsRemoved.length > 0), passed: true, pours: null, keepouts: null, removed: null };
  if (readback.required) {
    const expectedPourIds = poursCreated.map((x) => x.id).filter(Boolean);
    const expectedKeepoutIds = keepoutsCreated.map((x) => x.id).filter(Boolean);
    const expectedRemovedIds = keepoutsRemoved.map((x) => x.id).filter(Boolean);
    readback.pours = { expected: poursCreated.length, confirmed: 0, missing: poursCreated.filter((x) => !x.id).map((x) => ({ net: x.net, layer: x.layer, reason: 'missing-primitive-id' })) };
    readback.keepouts = { expected: keepoutsCreated.length, confirmed: 0, missing: keepoutsCreated.filter((x) => !x.id).map((x) => ({ name: x.name, layer: x.layer, reason: 'missing-primitive-id' })) };
    readback.removed = { expected: keepoutsRemoved.length, confirmed: keepoutsRemoved.length - expectedRemovedIds.length, stillPresent: [], missingPrimitiveIds: keepoutsRemoved.length - expectedRemovedIds.length };
    if (expectedPourIds.length !== poursCreated.length || expectedKeepoutIds.length !== keepoutsCreated.length || expectedRemovedIds.length !== keepoutsRemoved.length) readback.passed = false;
    if (poursCreated.length) {
      try {
        const all = (await eda.pcb_PrimitivePour.getAll()) || [];
        const ids = new Set(all.map((x) => { try { return x.getState_PrimitiveId && x.getState_PrimitiveId(); } catch (e) { return null; } }).filter(Boolean));
        for (const x of poursCreated) {
          if (x.id && ids.has(x.id)) readback.pours.confirmed += 1;
          else if (x.id) readback.pours.missing.push({ id: x.id, net: x.net, layer: x.layer });
        }
      } catch (e) {
        readback.pours.error = msgOf(e);
        W.push('覆铜创建后官方 getAll 回读失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试');
      }
      if (readback.pours.confirmed !== poursCreated.length) readback.passed = false;
    }
    if (keepoutsCreated.length || keepoutsRemoved.length) {
      try {
        const all = (await eda.pcb_PrimitiveRegion.getAll()) || [];
        const ids = new Set(all.map((x) => { try { return x.getState_PrimitiveId && x.getState_PrimitiveId(); } catch (e) { return null; } }).filter(Boolean));
        for (const x of keepoutsCreated) {
          if (x.id && ids.has(x.id)) readback.keepouts.confirmed += 1;
          else if (x.id) readback.keepouts.missing.push({ id: x.id, name: x.name, layer: x.layer });
        }
        for (const x of keepoutsRemoved) {
          if (!x.id) continue;
          if (ids.has(x.id)) readback.removed.stillPresent.push({ id: x.id, name: x.name, layer: x.layer });
          else readback.removed.confirmed += 1;
        }
      } catch (e) {
        readback.keepouts.error = msgOf(e);
        readback.removed.error = msgOf(e);
        W.push('禁铺区创建/删除后官方 getAll 回读失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试');
      }
      if (readback.keepouts.confirmed !== keepoutsCreated.length || readback.removed.confirmed !== keepoutsRemoved.length || readback.removed.stillPresent.length) readback.passed = false;
    }
  }
  if (!dryRun && (poursCreated.length || keepoutsCreated.length || keepoutsRemoved.length || action === 'rebuild' || A.rebuild === true) && A.save !== false) {
    try { writeAttempted = true; saved = await eda.pcb_Document.save(); } catch (e) { writeUncertain = true; W.push('保存 PCB 失败：' + msgOf(e) + '；变更结果 unknown，禁止盲目重试'); }
  }
  const saveRequired = !dryRun && A.save !== false && (poursCreated.length || keepoutsCreated.length || keepoutsRemoved.length || action === 'rebuild' || A.rebuild === true);
  const adjudicated = resolveMutationOutcome({ writeAttempted: !dryRun, writeConfirmed: !writeUncertain, readbackStatus: (dryRun || (!writeUncertain && readback.passed && (!saveRequired || saved === true))) ? 'PASS' : 'UNMEASURED' });
  const mutationOutcome = adjudicated.outcome;

  return ok(await snapshot(), {
    outcome: mutationOutcome, retryAllowed: adjudicated.retryAllowed, nextAction: adjudicated.nextAction,
    pcb: { board: board.name, uuid: pcbUuid },
    action, dryRun, fillMethod, preserveSilos, pourPriority: priority, lineWidthMil: lineWidth,
    outline: { source: outlineFrom, insetMil: num(A.insetMil, num(PO.insetMil, 0)), innerPlaneInsetMil: num(PO.innerPlaneInsetMil, 20), boardBox: boardBox ? { minX: round(boardBox.minX), minY: round(boardBox.minY), maxX: round(boardBox.maxX), maxY: round(boardBox.maxY) } : null },
    pours: { requested: poursRequested, created: poursCreated, existing: poursExisting, skipped: poursSkipped },
    keepouts: { componentPatterns: KO.componentPatterns, categories: isObj(KO.categories) ? Object.keys(KO.categories) : [], ruleTypes: (KO.ruleTypes || [5, 7]), marginMil: num(KO.marginMil, 20), excludePads: KO.excludePads !== false, removed: keepoutsRemoved, created: keepoutsCreated, existing: keepoutsExisting, skipped: keepoutsSkipped },
    rebuilt, saved, readback, regions: proposedResult,
    notes: [
      '铺铜网络必须已在 PCB 网络表中存在（先 sync_to_pcb）；内电层按 singleNetPerPlane 自动匹配首个存在的主电源轨。',
      '分级禁布策略：天线全层净空；晶振禁无关走线并保留底层/Inner1 完整参考地；功率电感同层禁线禁铜；安装孔退让螺丝帽。',
      '默认刷新旧的 KEEPOUT_* 区域以跟随器件移动，绝不删除用户手动创建的自定义区域。',
    ],
  }, '铺铜完成：新建 ' + poursCreated.length + ' 块覆铜、' + keepoutsCreated.length + ' 个禁铺区（清理旧禁布 ' + keepoutsRemoved.length + '，现有 ' + poursExisting.length + ' 块覆铜）');
} catch (e) {
  return fail(codeOf(e), msgOf(e) + canvasHint(e), await snapshot());
}
