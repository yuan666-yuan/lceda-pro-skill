// lceda-pro skill / scripts/lib/pad_geometry.js (v5.8 P0-A)
// 统一焊盘几何适配层：兼容嘉立创 EDA Pro V4.1.128+ getState_Pad() 数组形状
// （['RECT', w, h, ...], ['OVAL', w, h], ['ELLIPSE', d] / ['ELLIPSE', w, h]）
// 以及旧版对象形状（{ width, height, bbox, layerIds/layers }）。
// 铁律：绝不伪造 20mil / 18mil 等默认焊盘尺寸；读不到就显式返回 valid:false 与 null 几何。
'use strict';

function finiteNum(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function parseNum(v) {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'string' && v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeRotation(raw) {
  const n = finiteNum(raw);
  if (n === null) return 0;
  const mod = ((n % 360) + 360) % 360;
  return Math.abs(mod - 360) < 1e-9 ? 0 : mod;
}

function applyRotationDims(rawW, rawH, rotation) {
  const rot = normalizeRotation(rotation);
  if (Math.abs(rot - 90) < 1e-4 || Math.abs(rot - 270) < 1e-4) {
    return { width: rawH, height: rawW };
  }
  if (Math.abs(rot) < 1e-4 || Math.abs(rot - 180) < 1e-4) {
    return { width: rawW, height: rawH };
  }
  const rad = (rot * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return {
    width: rawW * c + rawH * s,
    height: rawW * s + rawH * c,
  };
}

function normalizeLayerIds(rawLayers, padLayer, fallbackLayer, thtLayers) {
  const thtMap = Array.isArray(thtLayers) && thtLayers.length
    ? thtLayers.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [1, 2];

  let sawLayer12 = false;
  const expand = (ids) => {
    const out = [];
    for (const item of ids) {
      const n = Number(item);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (n === 12) {
        sawLayer12 = true;
        for (const tl of thtMap) {
          if (out.indexOf(tl) < 0) out.push(tl);
        }
      } else if (out.indexOf(n) < 0) {
        out.push(n);
      }
    }
    return out;
  };

  let layerIds = null;
  if (Array.isArray(rawLayers) && rawLayers.length) {
    const expanded = expand(rawLayers);
    if (expanded.length) layerIds = expanded;
  }
  if (!layerIds) {
    const pl = finiteNum(padLayer);
    if (pl !== null && pl > 0) {
      layerIds = expand([pl]);
    }
  }
  if (!layerIds) {
    const fl = finiteNum(fallbackLayer);
    if (fl !== null && fl > 0) {
      layerIds = expand([fl]);
    }
  }

  const isThroughHole = sawLayer12 || padLayer === 12 || (Array.isArray(layerIds) && layerIds.length > 1);
  return { layerIds, isThroughHole };
}

function invalidResult(reason, partial) {
  return Object.assign({
    valid: false,
    reason,
    shape: null,
    x: null,
    y: null,
    width: null,
    height: null,
    rotation: 0,
    bbox: null,
    layer: null,
    layerIds: null,
    isThroughHole: false,
    raw: null,
  }, partial || {});
}

/**
 * 解析单个焊盘图元的真实全局几何。
 * @param {object} pad - eda PCB 焊盘图元
 * @param {object} [opts]
 * @param {number} [opts.fallbackLayer] - 当焊盘自身未返回层号时的兜底器件层
 * @param {number[]} [opts.thtLayers] - 通孔层 12 的展开目标层，默认 [1, 2]
 * @returns {{
 *   valid: boolean,
 *   reason: string|null,
 *   shape: string|null,
 *   x: number|null,
 *   y: number|null,
 *   width: number|null,
 *   height: number|null,
 *   rotation: number,
 *   bbox: {minX:number, minY:number, maxX:number, maxY:number}|null,
 *   layer: number|null,
 *   layerIds: number[]|null,
 *   isThroughHole: boolean,
 *   raw: any
 * }}
 */
function padGeometry(pad, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  if (!pad || typeof pad !== 'object') {
    return invalidResult('INVALID_PAD');
  }

  let px = null;
  let py = null;
  try {
    px = typeof pad.getState_X === 'function' ? parseNum(pad.getState_X()) : null;
    py = typeof pad.getState_Y === 'function' ? parseNum(pad.getState_Y()) : null;
  } catch (e) {
    return invalidResult('COORDS_READ_ERROR');
  }

  let rotation = 0;
  try {
    if (typeof pad.getState_Rotation === 'function') {
      const rv = parseNum(pad.getState_Rotation());
      rotation = rv !== null ? normalizeRotation(rv) : 0;
    }
  } catch (e) {
    rotation = 0;
  }

  let rawLayer = null;
  try {
    if (typeof pad.getState_Layer === 'function') {
      const lv = parseNum(pad.getState_Layer());
      if (lv !== null && lv > 0) rawLayer = lv;
    }
  } catch (e) {
    rawLayer = null;
  }

  let g = null;
  try {
    g = typeof pad.getState_Pad === 'function' ? pad.getState_Pad() : null;
  } catch (e) {
    const li = normalizeLayerIds(null, rawLayer, o.fallbackLayer, o.thtLayers);
    return invalidResult('PAD_READ_ERROR', {
      x: px, y: py, rotation, layer: rawLayer, layerIds: li.layerIds, isThroughHole: li.isThroughHole,
    });
  }

  const objLayers = g && !Array.isArray(g) && typeof g === 'object'
    ? (Array.isArray(g.layerIds) && g.layerIds.length ? g.layerIds : (Array.isArray(g.layers) && g.layers.length ? g.layers : null))
    : null;
  const { layerIds, isThroughHole } = normalizeLayerIds(objLayers, rawLayer, o.fallbackLayer, o.thtLayers);

  if (px === null || py === null) {
    return invalidResult('MISSING_COORDS', {
      x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
    });
  }

  const tryFallbackBBox = (shapeName) => {
    if (!o.fallbackBBox || typeof o.fallbackBBox !== 'object') return null;
    const fb = o.fallbackBBox;
    const fMinX = finiteNum(fb.minX), fMaxX = finiteNum(fb.maxX), fMinY = finiteNum(fb.minY), fMaxY = finiteNum(fb.maxY);
    if (fMinX === null || fMaxX === null || fMinY === null || fMaxY === null || !(fMaxX > fMinX && fMaxY > fMinY)) return null;
    return {
      valid: true,
      reason: null,
      shape: shapeName || 'FALLBACK_BBOX',
      x: px,
      y: py,
      width: fMaxX - fMinX,
      height: fMaxY - fMinY,
      rotation,
      bbox: { minX: fMinX, minY: fMinY, maxX: fMaxX, maxY: fMaxY },
      layer: rawLayer,
      layerIds,
      isThroughHole,
      raw: g,
    };
  };

  if (!g || (typeof g !== 'object')) {
    const fb = tryFallbackBBox('FALLBACK_BBOX');
    if (fb) return fb;
    return invalidResult('EMPTY_PAD_STATE', {
      x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
    });
  }

  // 1) EasyEDA Pro V4.1.128+ 数组形状：['RECT', w, h, ...], ['OVAL', w, h], ['ELLIPSE', d], ['POLYGON', ...]/['POLY', ...]
  if (Array.isArray(g)) {
    if (g.length < 2) {
      const fb = tryFallbackBBox(g[0] ? String(g[0]).trim().toUpperCase() : 'FALLBACK_BBOX');
      if (fb) return fb;
      return invalidResult('EMPTY_PAD_ARRAY', {
        x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
      });
    }
    const shape = String(g[0] == null ? '' : g[0]).trim().toUpperCase();
    let rawW = null;
    let rawH = null;
    let polygonBBox = null;
    if (shape === 'RECT' || shape === 'OVAL' || shape === 'SLOT') {
      rawW = parseNum(g[1]);
      rawH = g.length >= 3 ? parseNum(g[2]) : null;
    } else if (shape === 'ELLIPSE' || shape === 'CIRCLE' || shape === 'ROUND') {
      rawW = parseNum(g[1]);
      rawH = g.length >= 3 && g[2] !== null && g[2] !== undefined ? parseNum(g[2]) : rawW;
    } else if (shape === 'POLYGON' || shape === 'POLY' || shape === 'CUSTOM') {
      // v6.0：支持 USB-C 等封装中的 ['POLYGON', [x0, y0, 'L', x1, y1, ...]] 或平铺顶点数组，
      // 不再直接报 UNSUPPORTED_PAD_SHAPE 毒化整板 routeContext。
      const rawVerts = Array.isArray(g[1]) ? g[1] : g.slice(1);
      const pts = [];
      for (let i = 0; i < rawVerts.length;) {
        const tok = rawVerts[i];
        if (typeof tok === 'string') {
          const op = tok.trim().toUpperCase();
          if (op === 'Z') { i += 1; continue; }
          if (op === 'M' || op === 'L') { i += 1; continue; }
          if (op === 'ARC' || op === 'A' || op === 'CARC') {
            // 跳弧命令及附加参数，保留可解析顶点
            i += 1; continue;
          }
          i += 1; continue;
        }
        const vx = parseNum(tok);
        const vy = i + 1 < rawVerts.length ? parseNum(rawVerts[i + 1]) : null;
        if (vx !== null && vy !== null) {
          pts.push([vx, vy]);
          i += 2;
        } else {
          i += 1;
        }
      }
      if (pts.length >= 3) {
        const rad = (rotation * Math.PI) / 180;
        const cosR = Math.cos(rad), sinR = Math.sin(rad);
        let lMinX = Infinity, lMaxX = -Infinity, lMinY = Infinity, lMaxY = -Infinity;
        for (const [vx, vy] of pts) {
          if (vx < lMinX) lMinX = vx;
          if (vx > lMaxX) lMaxX = vx;
          if (vy < lMinY) lMinY = vy;
          if (vy > lMaxY) lMaxY = vy;
        }
        // 判断顶点是焊盘局部坐标（接近 0 中心）还是世界坐标（接近 px, py）
        const lcx = (lMinX + lMaxX) / 2, lcy = (lMinY + lMaxY) / 2;
        const isWorld = Math.hypot(lcx - px, lcy - py) <= Math.max(lMaxX - lMinX, lMaxY - lMinY, 20)
          && (Math.abs(px) > 100 || Math.abs(py) > 100)
          && (Math.abs(lcx) > 50 || Math.abs(lcy) > 50);
        let wMinX = Infinity, wMaxX = -Infinity, wMinY = Infinity, wMaxY = -Infinity;
        for (const [vx, vy] of pts) {
          let wx, wy;
          if (isWorld) {
            wx = vx; wy = vy;
          } else {
            wx = px + vx * cosR - vy * sinR;
            wy = py + vx * sinR + vy * cosR;
          }
          if (wx < wMinX) wMinX = wx;
          if (wx > wMaxX) wMaxX = wx;
          if (wy < wMinY) wMinY = wy;
          if (wy > wMaxY) wMaxY = wy;
        }
        if (wMaxX > wMinX && wMaxY > wMinY) {
          polygonBBox = { minX: wMinX, minY: wMinY, maxX: wMaxX, maxY: wMaxY };
          rawW = wMaxX - wMinX;
          rawH = wMaxY - wMinY;
        }
      }
      if (!polygonBBox && o.fallbackBBox && typeof o.fallbackBBox === 'object') {
        const fb = o.fallbackBBox;
        const fMinX = finiteNum(fb.minX), fMaxX = finiteNum(fb.maxX), fMinY = finiteNum(fb.minY), fMaxY = finiteNum(fb.maxY);
        if (fMinX !== null && fMaxX !== null && fMinY !== null && fMaxY !== null && fMaxX > fMinX && fMaxY > fMinY) {
          polygonBBox = { minX: fMinX, minY: fMinY, maxX: fMaxX, maxY: fMaxY };
          rawW = fMaxX - fMinX;
          rawH = fMaxY - fMinY;
        }
      }
      if (!polygonBBox) {
        return invalidResult('UNSUPPORTED_PAD_SHAPE', {
          shape: shape || null, x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
        });
      }
    } else if (o.fallbackBBox && typeof o.fallbackBBox === 'object') {
      const fb = o.fallbackBBox;
      const fMinX = finiteNum(fb.minX), fMaxX = finiteNum(fb.maxX), fMinY = finiteNum(fb.minY), fMaxY = finiteNum(fb.maxY);
      if (fMinX !== null && fMaxX !== null && fMinY !== null && fMaxY !== null && fMaxX > fMinX && fMaxY > fMinY) {
        polygonBBox = { minX: fMinX, minY: fMinY, maxX: fMaxX, maxY: fMaxY };
        rawW = fMaxX - fMinX;
        rawH = fMaxY - fMinY;
      } else {
        return invalidResult('UNSUPPORTED_PAD_SHAPE', {
          shape: shape || null, x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
        });
      }
    } else {
      return invalidResult('UNSUPPORTED_PAD_SHAPE', {
        shape: shape || null, x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
      });
    }

    if (rawW === null || rawH === null || rawW <= 0 || rawH <= 0) {
      return invalidResult('INVALID_DIMENSIONS', {
        shape, x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
      });
    }

    if (polygonBBox) {
      return {
        valid: true,
        reason: null,
        shape,
        x: px,
        y: py,
        width: polygonBBox.maxX - polygonBBox.minX,
        height: polygonBBox.maxY - polygonBBox.minY,
        rotation,
        bbox: polygonBBox,
        layer: rawLayer,
        layerIds,
        isThroughHole,
        raw: g,
      };
    }

    const dims = applyRotationDims(rawW, rawH, rotation);
    const bbox = {
      minX: px - dims.width / 2,
      minY: py - dims.height / 2,
      maxX: px + dims.width / 2,
      maxY: py + dims.height / 2,
    };
    return {
      valid: true,
      reason: null,
      shape,
      x: px,
      y: py,
      width: dims.width,
      height: dims.height,
      rotation,
      bbox,
      layer: rawLayer,
      layerIds,
      isThroughHole,
      raw: g,
    };
  }

  // 2) 旧版对象形状：优先校准 bbox（可能为器件局部坐标），其次 width/height
  if (g.bbox && typeof g.bbox === 'object') {
    const bMinX = finiteNum(g.bbox.minX);
    const bMaxX = finiteNum(g.bbox.maxX);
    const bMinY = finiteNum(g.bbox.minY);
    const bMaxY = finiteNum(g.bbox.maxY);
    if (bMinX !== null && bMaxX !== null && bMinY !== null && bMaxY !== null) {
      const rMinX = Math.min(bMinX, bMaxX);
      const rMaxX = Math.max(bMinX, bMaxX);
      const rMinY = Math.min(bMinY, bMaxY);
      const rMaxY = Math.max(bMinY, bMaxY);
      const w = rMaxX - rMinX;
      const h = rMaxY - rMinY;
      if (w > 0 && h > 0) {
        const bcx = (rMinX + rMaxX) / 2;
        const bcy = (rMinY + rMaxY) / 2;
        let dx = 0;
        let dy = 0;
        if (Math.abs(bcx - px) > 1 || Math.abs(bcy - py) > 1) {
          const gx = finiteNum(g.x);
          const gy = finiteNum(g.y);
          if (gx !== null && gy !== null) {
            dx = px - gx;
            dy = py - gy;
          } else {
            dx = px - bcx;
            dy = py - bcy;
          }
        }
        const bbox = {
          minX: rMinX + dx,
          minY: rMinY + dy,
          maxX: rMaxX + dx,
          maxY: rMaxY + dy,
        };
        return {
          valid: true,
          reason: null,
          shape: 'BBOX',
          x: px,
          y: py,
          width: w,
          height: h,
          rotation,
          bbox,
          layer: rawLayer,
          layerIds,
          isThroughHole,
          raw: g,
        };
      }
    }
  }

  const objW = finiteNum(g.width);
  const objH = g.height === undefined ? objW : finiteNum(g.height);
  if (objW !== null && objH !== null && objW > 0 && objH > 0) {
    const dims = applyRotationDims(objW, objH, rotation);
    const bbox = {
      minX: px - dims.width / 2,
      minY: py - dims.height / 2,
      maxX: px + dims.width / 2,
      maxY: py + dims.height / 2,
    };
    return {
      valid: true,
      reason: null,
      shape: 'OBJECT',
      x: px,
      y: py,
      width: dims.width,
      height: dims.height,
      rotation,
      bbox,
      layer: rawLayer,
      layerIds,
      isThroughHole,
      raw: g,
    };
  }

  return invalidResult('INVALID_DIMENSIONS', {
    x: px, y: py, rotation, layer: rawLayer, layerIds, isThroughHole, raw: g,
  });
}

module.exports = {
  padGeometry,
  normalizeRotation,
  normalizeLayerIds,
  applyRotationDims,
};
