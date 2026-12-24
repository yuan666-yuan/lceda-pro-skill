// lceda-pro skill / route_arc.js (v5.9 阶段 6)
// 圆弧走线（圆角转弯 / Arc Fillet Routing）零依赖纯函数模块：
//   - 与现有 45° 折线并存：默认关闭（arcRouting=false），显式开启或对指定网类（highSpeed/diffPair）启用
//   - 对每个转弯生成精确相切圆弧，按细步长离散复查异网焊盘/线/孔/禁布/板框间距与端到端连通性
//   - 任一圆弧校验不过时先缩半径重试，仍不过自动退回原 45° 折角并留痕，绝不带病落盘
'use strict';

const RG = require('./route_geom.js');
const { num, round2, round3, polylineLength, segmentViolations } = RG;

const DEFAULT_ARC_RADIUS_MIL = 20;
const MIN_ARC_RADIUS_MIL = 2.0;

function ptDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// 将单个圆弧按给定步长（mil）离散成折线点列（含精确起止点），供间距校验使用
function sampleArcPoints(arc, stepMil) {
  const step = Math.max(0.5, num(stepMil, 1.5));
  const arcLen = Math.abs(arc.arcAngleDeg) * Math.PI / 180 * arc.radiusMil;
  const segs = Math.max(4, Math.ceil(arcLen / step));
  const startRad = arc.startAngleDeg * Math.PI / 180;
  const sweepRad = arc.arcAngleDeg * Math.PI / 180;
  const pts = [[round3(arc.start[0]), round3(arc.start[1])]];
  for (let i = 1; i < segs; i++) {
    const a = startRad + sweepRad * (i / segs);
    pts.push([round3(arc.center[0] + arc.radiusMil * Math.cos(a)), round3(arc.center[1] + arc.radiusMil * Math.sin(a))]);
  }
  pts.push([round3(arc.end[0]), round3(arc.end[1])]);
  return pts;
}

// 为顶点 P_i（前点 prev，后点 next）构造半径 R 的精确相切圆弧
function buildCornerArc(prev, curr, next, radiusMil) {
  const v1x = curr[0] - prev[0], v1y = curr[1] - prev[1];
  const v2x = next[0] - curr[0], v2y = next[1] - curr[1];
  const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
  if (l1 < 1e-6 || l2 < 1e-6) return null;
  const u1x = v1x / l1, u1y = v1y / l1;
  const u2x = v2x / l2, u2y = v2y / l2;
  const dot = Math.max(-1, Math.min(1, u1x * u2x + u1y * u2y));
  const cross = u1x * u2y - u1y * u2x;
  if (Math.abs(cross) < 1e-6) return null; // 共线，无需圆弧
  const turnRad = Math.acos(dot); // 转向角（0..pi），45° 折弯对应 pi/4
  if (turnRad < 1e-3 || turnRad > Math.PI - 1e-3) return null;
  const halfTan = Math.tan(turnRad / 2);
  const setback = radiusMil * halfTan;
  if (setback <= 1e-4) return null;

  const t1 = [round3(curr[0] - u1x * setback), round3(curr[1] - u1y * setback)];
  const t2 = [round3(curr[0] + u2x * setback), round3(curr[1] + u2y * setback)];
  // 指向弯内侧的单位法向量：cross > 0 表示左转（CCW），内侧法向量为 (-u1y, u1x)
  const ccw = cross > 0;
  const nx = ccw ? -u1y : u1y;
  const ny = ccw ? u1x : -u1x;
  const center = [round3(t1[0] + nx * radiusMil), round3(t1[1] + ny * radiusMil)];

  // 几何精度自检：圆心到两切点距离必须等于半径
  const r1 = ptDist(center, t1), r2 = ptDist(center, t2);
  if (Math.abs(r1 - radiusMil) > 0.05 || Math.abs(r2 - radiusMil) > 0.05) return null;

  const startAngleDeg = round3(Math.atan2(t1[1] - center[1], t1[0] - center[0]) * 180 / Math.PI);
  const endAngleDeg = round3(Math.atan2(t2[1] - center[1], t2[0] - center[0]) * 180 / Math.PI);
  const sweepDeg = round3(turnRad * 180 / Math.PI);
  const arcAngleDeg = round3(ccw ? sweepDeg : -sweepDeg);
  const arcLengthMil = round3(radiusMil * turnRad);

  return {
    type: 'arc',
    start: t1,
    end: t2,
    center,
    radiusMil: round3(radiusMil),
    setbackMil: round3(setback),
    startAngleDeg,
    endAngleDeg,
    sweepDeg,
    arcAngleDeg,
    ccw,
    arcLengthMil,
  };
}

// 检查单个圆弧的离散弦段对所有异网障碍是否零违规
function arcClearanceViolations(arc, meta, obstacles, opts) {
  const samplePts = sampleArcPoints(arc, num(opts && opts.sampleStepMil, 1.5));
  const out = [];
  for (let i = 1; i < samplePts.length; i++) {
    const seg = { net: meta.net, layer: meta.layer, widthMil: meta.widthMil, a: samplePts[i - 1], b: samplePts[i] };
    for (const v of segmentViolations(seg, obstacles, opts)) {
      out.push(Object.assign({ chordIndex: i - 1 }, v));
    }
  }
  return out;
}

// 验证由 line/arc 组成的图元链端到端连通性不变
function verifyPrimitiveChainConnectivity(primitives, origStart, origEnd) {
  if (!Array.isArray(primitives) || !primitives.length) return false;
  const firstPt = primitives[0].type === 'arc' ? primitives[0].start : primitives[0].from;
  const lastPrim = primitives[primitives.length - 1];
  const lastPt = lastPrim.type === 'arc' ? lastPrim.end : lastPrim.to;
  if (ptDist(firstPt, origStart) > 0.02 || ptDist(lastPt, origEnd) > 0.02) return false;
  for (let i = 1; i < primitives.length; i++) {
    const prevEnd = primitives[i - 1].type === 'arc' ? primitives[i - 1].end : primitives[i - 1].to;
    const curStart = primitives[i].type === 'arc' ? primitives[i].start : primitives[i].from;
    if (ptDist(prevEnd, curStart) > 0.02) return false;
  }
  return true;
}

// 单条 45° 折线转圆弧走线；任一转角校验不通过自动退回原 45° 折角并留痕
function filletPolylineToArcs(route, obstacles, opts) {
  const o = opts || {};
  const pts = (route.points || []).map((p) => [round3(p[0]), round3(p[1])]);
  const lengthBefore = round2(polylineLength(pts));
  const bendsOriginal = Math.max(0, pts.length - 2);
  const fallbacks = [];

  if (pts.length < 3) {
    const prims = pts.length === 2 ? [{ type: 'line', from: pts[0], to: pts[1] }] : [];
    return {
      route: Object.assign({}, route, { points: pts }),
      arcCount: 0,
      bendsOriginal,
      bendsRemaining45: bendsOriginal,
      lengthBeforeMil: lengthBefore,
      lengthAfterMil: lengthBefore,
      fallbacks,
      violations: 0,
      connectivityPreserved: true,
      primitives: prims,
    };
  }

  const reqRadius = Math.max(MIN_ARC_RADIUS_MIL, num(o.arcRadiusMil, DEFAULT_ARC_RADIUS_MIL));
  const meta = { net: route.net, layer: route.layer, widthMil: num(route.widthMil, 6) };
  const cornerArcs = new Array(pts.length).fill(null);

  // 为每个内部拐点规划最大可用 setback，防止相邻两圆弧切点在共享边上重叠
  const segLens = [];
  for (let i = 1; i < pts.length; i++) segLens.push(ptDist(pts[i - 1], pts[i]));

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1], curr = pts[i], next = pts[i + 1];
    const lPrev = segLens[i - 1], lNext = segLens[i];
    // 共享边最多各占 45%，保证两切点之间仍留有 ≥10% 直线过渡段
    const maxSetback = 0.45 * Math.min(lPrev, lNext);
    const v1x = curr[0] - prev[0], v1y = curr[1] - prev[1];
    const v2x = next[0] - curr[0], v2y = next[1] - curr[1];
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / Math.max(1e-9, lPrev * lNext)));
    const turnRad = Math.acos(dot);
    const halfTan = Math.tan(turnRad / 2);
    if (halfTan <= 1e-6) continue;
    const rLimit = maxSetback / halfTan;
    if (rLimit < MIN_ARC_RADIUS_MIL) {
      fallbacks.push({
        net: route.net, bendIndex: i, vertex: curr,
        reason: '相邻直段过短（可用最大圆弧半径 ' + round2(rLimit) + 'mil < ' + MIN_ARC_RADIUS_MIL + 'mil），自动退回 45° 折角',
        revertedTo: '45deg',
      });
      continue;
    }

    const rBase = Math.min(reqRadius, rLimit);
    const triedRadii = [rBase, rBase * 0.6, rBase * 0.35].filter((r) => r >= MIN_ARC_RADIUS_MIL - 1e-6);
    let accepted = null;
    let lastFailReason = '几何或间距校验未通过';
    for (const rCand of triedRadii) {
      const arc = buildCornerArc(prev, curr, next, rCand);
      if (!arc) { lastFailReason = '圆弧几何构造不合法'; continue; }
      const vios = arcClearanceViolations(arc, meta, obstacles, o);
      if (vios.length === 0) {
        accepted = arc;
        break;
      }
      lastFailReason = '圆弧间距/障碍校验违规（' + vios[0].kind + '，gap/dist=' + (vios[0].distanceMil != null ? vios[0].distanceMil : '?') + 'mil）';
    }
    if (accepted) {
      cornerArcs[i] = accepted;
    } else {
      fallbacks.push({
        net: route.net, bendIndex: i, vertex: curr,
        reason: lastFailReason + '，自动退回 45° 折角',
        revertedTo: '45deg',
      });
    }
  }

  // 拼接直线 + 圆弧图元链
  const primitives = [];
  let cursor = pts[0];
  let totalLen = 0;
  let arcCount = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const arc = cornerArcs[i];
    if (arc) {
      if (ptDist(cursor, arc.start) > 1e-4) {
        primitives.push({ type: 'line', from: cursor, to: arc.start });
        totalLen += ptDist(cursor, arc.start);
      }
      primitives.push(arc);
      totalLen += arc.arcLengthMil;
      arcCount++;
      cursor = arc.end;
    } else {
      if (ptDist(cursor, pts[i]) > 1e-4) {
        primitives.push({ type: 'line', from: cursor, to: pts[i] });
        totalLen += ptDist(cursor, pts[i]);
      }
      cursor = pts[i];
    }
  }
  const endPt = pts[pts.length - 1];
  if (ptDist(cursor, endPt) > 1e-4) {
    primitives.push({ type: 'line', from: cursor, to: endPt });
    totalLen += ptDist(cursor, endPt);
  }

  // 整线连通性与残余直段间距终检（仅在确实生成圆弧时复检）；任何异常整线安全退回原 45°
  if (arcCount === 0) {
    return {
      route: Object.assign({}, route, { points: pts }),
      arcCount: 0,
      bendsOriginal,
      bendsRemaining45: bendsOriginal,
      lengthBeforeMil: lengthBefore,
      lengthAfterMil: lengthBefore,
      fallbacks,
      violations: 0,
      connectivityPreserved: true,
      primitives: pts.slice(1).map((p, idx) => ({ type: 'line', from: pts[idx], to: p })),
    };
  }
  const connOk = verifyPrimitiveChainConnectivity(primitives, pts[0], endPt);
  let straightVios = 0;
  for (const pr of primitives) {
    if (pr.type === 'line') {
      const vs = segmentViolations({ net: route.net, layer: route.layer, widthMil: meta.widthMil, a: pr.from, b: pr.to }, obstacles, o);
      straightVios += vs.length;
    }
  }
  if (!connOk || straightVios > 0) {
    fallbacks.push({
      net: route.net, bendIndex: -1, vertex: null,
      reason: !connOk ? '圆弧链连通性复查失败，整线自动退回 45°' : ('圆弧拼接后直线段存在 ' + straightVios + ' 处间距违规，整线自动退回 45°'),
      revertedTo: '45deg',
    });
    return {
      route: Object.assign({}, route, { points: pts }),
      arcCount: 0,
      bendsOriginal,
      bendsRemaining45: bendsOriginal,
      lengthBeforeMil: lengthBefore,
      lengthAfterMil: lengthBefore,
      fallbacks,
      violations: 0,
      connectivityPreserved: true,
      primitives: pts.slice(1).map((p, idx) => ({ type: 'line', from: pts[idx], to: p })),
    };
  }

  const outRoute = Object.assign({}, route, {
    points: pts,
    arcMode: arcCount > 0,
    arcCount,
    primitives,
    fallbackPoints: pts,
  });
  return {
    route: outRoute,
    arcCount,
    bendsOriginal,
    bendsRemaining45: Math.max(0, bendsOriginal - arcCount),
    lengthBeforeMil: lengthBefore,
    lengthAfterMil: round2(totalLen),
    fallbacks,
    violations: 0,
    connectivityPreserved: true,
    primitives,
  };
}

// 批量圆弧转换入口（按 arcRouting=true 或 arcNetClasses 命中过滤）
function applyArcRouting(routes, ctx, opts) {
  const o = opts || {};
  const enabledAll = o.arcRouting === true;
  const targetClasses = Array.isArray(o.arcNetClasses) ? o.arcNetClasses.map(String) : [];
  const enabled = enabledAll || targetClasses.length > 0;
  if (!enabled) {
    return { routes, report: null };
  }
  const classOf = typeof o.classOf === 'function' ? o.classOf : (() => 'signal');
  const outRoutes = [];
  const allFallbacks = [];
  let routesProcessed = 0, arcsGenerated = 0, bendsBefore = 0, bendsAfter45 = 0;
  let totalLenBefore = 0, totalLenAfter = 0, violationsAfter = 0;

  for (let ri = 0; ri < routes.length; ri++) {
    const r = routes[ri];
    const cls = classOf(r.net);
    const shouldArc = enabledAll || targetClasses.includes(cls);
    if (!shouldArc) {
      outRoutes.push(r);
      continue;
    }
    routesProcessed++;
    const ignoreSet = new Set([ri]);
    const obs = {
      pads: ctx.pads || [],
      lines: ctx.lines || [],
      vias: ctx.vias || [],
      keepouts: ctx.keepouts || [],
      boardBox: ctx.boardBox || null,
      routes: outRoutes.concat(routes.slice(ri + 1)),
    };
    const res = filletPolylineToArcs(r, obs, {
      arcRadiusMil: num(o.arcRadiusMil, DEFAULT_ARC_RADIUS_MIL),
      clearanceMil: num(o.clearanceMil, 6),
      boardMarginMil: num(o.boardMarginMil, 0),
      sampleStepMil: num(o.sampleStepMil, 1.5),
      ignoreRouteIndexes: ignoreSet,
    });
    outRoutes.push(res.route);
    arcsGenerated += res.arcCount;
    bendsBefore += res.bendsOriginal;
    bendsAfter45 += res.bendsRemaining45;
    totalLenBefore += res.lengthBeforeMil;
    totalLenAfter += res.lengthAfterMil;
    violationsAfter += res.violations;
    for (const fb of res.fallbacks) allFallbacks.push(Object.assign({ routeIndex: ri }, fb));
  }

  return {
    routes: outRoutes,
    report: {
      enabled: true,
      arcRouting: enabledAll,
      arcNetClasses: targetClasses,
      arcRadiusMil: num(o.arcRadiusMil, DEFAULT_ARC_RADIUS_MIL),
      routesProcessed,
      arcsGenerated,
      bendsBefore,
      bendsAfter45,
      totalLengthBeforeMil: round2(totalLenBefore),
      totalLengthAfterMil: round2(totalLenAfter),
      lengthSavedMil: round2(totalLenBefore - totalLenAfter),
      fallbackCount: allFallbacks.length,
      fallbacks: allFallbacks,
      violationsAfter,
    },
  };
}

module.exports = {
  sampleArcPoints,
  buildCornerArc,
  arcClearanceViolations,
  verifyPrimitiveChainConnectivity,
  filletPolylineToArcs,
  applyArcRouting,
};
