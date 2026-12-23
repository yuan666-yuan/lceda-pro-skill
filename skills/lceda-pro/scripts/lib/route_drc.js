// lceda-pro skill / scripts/lib/route_drc.js (v5.8 P0-B)
// 零依赖纯函数：项目 Safe Spacing、飞线幽灵过滤、官方 DRC 映射与三态汇总。
// 注意：getCurrentRuleConfiguration 的真实 Safe Spacing 形状尚未实机验证；这里仅兼容常见配置形状。
'use strict';

const TYPES = ['track', 'pad', 'via', 'throughHole'];
const SPACING_PAIRS = [];
for (let i = 0; i < TYPES.length; i += 1) {
  for (let j = i; j < TYPES.length; j += 1) SPACING_PAIRS.push(TYPES[i] + '-' + TYPES[j]);
}

const UNIT_TO_MIL = {
  mil: 1,
  mm: 1000 / 25.4,
  um: 1 / 25.4,
  inch: 1000,
};
const MISSING = Symbol('missing');

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function finiteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeUnit(value) {
  if (value === null || value === undefined) return null;
  const unit = String(value).trim().toLowerCase().replace(/µ|μ/g, 'u');
  if (unit === 'mil' || unit === 'mils') return 'mil';
  if (unit === 'mm' || unit === 'millimeter' || unit === 'millimeters') return 'mm';
  if (unit === 'um' || unit === 'micrometer' || unit === 'micrometers') return 'um';
  if (unit === 'in' || unit === 'inch' || unit === 'inches') return 'inch';
  return null;
}

function normalizeType(value) {
  if (isObject(value)) {
    const keys = ['type', 'objectType', 'primitiveType', 'kind', 'category', 'name'];
    for (const key of keys) {
      if (typeof value[key] === 'string') {
        const normalized = normalizeType(value[key]);
        if (normalized) return normalized;
      }
    }
    return null;
  }
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const compact = String(value)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim().toLowerCase().replace(/[^a-z]/g, '');
  if (['track', 'tracks', 'trace', 'traces', 'line', 'lines', 'wire'].includes(compact)) return 'track';
  if (['pad', 'pads'].includes(compact)) return 'pad';
  if (['via', 'vias'].includes(compact)) return 'via';
  if (['throughhole', 'throughholes', 'tht', 'pth', 'platedthroughhole'].includes(compact)) return 'throughHole';
  return null;
}

function canonicalPair(a, b) {
  const left = normalizeType(a);
  const right = normalizeType(b);
  if (!left || !right) return null;
  return TYPES.indexOf(left) <= TYPES.indexOf(right) ? left + '-' + right : right + '-' + left;
}

function parsePairKey(key) {
  if (typeof key !== 'string' && typeof key !== 'number') return null;
  let text = String(key)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/走线|导线|线路/g, ' track ')
    .replace(/焊盘/g, ' pad ')
    .replace(/通孔/g, ' through hole ')
    .replace(/过孔/g, ' via ')
    .replace(/2/g, ' - ')
    .replace(/\b(?:to|and)\b|到|至|与|和/gi, ' - ');
  const rawTokens = text.split(/[^a-zA-Z]+/).filter(Boolean);
  const tokens = [];
  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i].toLowerCase();
    if ((token === 'through' || token === 'thru') && rawTokens[i + 1] && rawTokens[i + 1].toLowerCase() === 'hole') {
      tokens.push('throughHole');
      i += 1;
    } else if (token === 'plated' && rawTokens[i + 1] && rawTokens[i + 1].toLowerCase() === 'through' && rawTokens[i + 2] && rawTokens[i + 2].toLowerCase() === 'hole') {
      tokens.push('throughHole');
      i += 2;
    } else {
      tokens.push(rawTokens[i]);
    }
  }
  return tokens.length === 2 ? canonicalPair(tokens[0], tokens[1]) : null;
}

function measurement(value, inheritedUnit) {
  let raw = value;
  let unit = inheritedUnit;
  if (isObject(value)) {
    const unitKeys = ['unit', 'units', 'u'];
    for (const key of unitKeys) {
      if (hasOwn(value, key)) {
        unit = normalizeUnit(value[key]);
        if (!unit) return null;
        break;
      }
    }
    const valueKeys = ['value', 'minValue', 'clearance', 'safeSpacing', 'spacing', 'distance', 'min'];
    raw = MISSING;
    for (const key of valueKeys) {
      if (hasOwn(value, key)) {
        raw = value[key];
        break;
      }
    }
    if (raw === MISSING) return null;
  }
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  let embeddedUnit = null;
  if (typeof raw === 'string') {
    const match = raw.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(mm|mils?|um|micrometers?|in|inch|inches|µm|μm)?$/i);
    if (!match) return null;
    raw = match[1];
    embeddedUnit = normalizeUnit(match[2]);
  }
  const number = finiteNumber(raw);
  if (number === null || number < 0) return null;
  // 未读到显式单位时宁可降级，也不能默认 mil 而低估项目 mm 规则。
  const finalUnit = embeddedUnit || unit;
  if (!finalUnit) return null;
  const factor = UNIT_TO_MIL[finalUnit];
  return factor ? number * factor : null;
}

function ownKey(object, wanted) {
  if (!isObject(object)) return null;
  const compact = wanted.toLowerCase().replace(/[^a-z]/g, '');
  return Object.keys(object).find((key) => key.toLowerCase().replace(/[^a-z]/g, '') === compact) || null;
}

function unalignedResult(values, missingPairs, unmapped, reason) {
  return {
    aligned: false,
    status: 'UNALIGNED',
    reason: '口径未对齐：' + reason,
    values,
    missingPairs,
    source: 'project-drc',
    unit: 'mil',
    unmapped,
  };
}

function parseSafeSpacingMatrix(cfg) {
  const values = {};
  const unmapped = [];
  const config = cfg && isObject(cfg.config) ? cfg.config : cfg;
  const spacingKey = ownKey(config, 'Spacing');
  const spacing = spacingKey ? config[spacingKey] : null;
  const safeKey = ownKey(spacing, 'Safe Spacing');
  const safeRoot = safeKey ? spacing[safeKey] : null;
  if (!isObject(safeRoot) && !Array.isArray(safeRoot)) {
    return unalignedResult({}, SPACING_PAIRS.slice(), unmapped, '缺少 Spacing[Safe Spacing] 项目矩阵');
  }

  function record(pair, rawValue, unit, path) {
    const mil = measurement(rawValue, unit);
    if (mil === null) {
      unmapped.push({ path, pair, reason: 'INVALID_OR_UNSUPPORTED_VALUE' });
      return;
    }
    // 同一对若经多个兼容形状出现，取保守最大值，避免后值覆盖放大风险。
    values[pair] = hasOwn(values, pair) ? Math.max(values[pair], mil) : mil;
  }

  function arrayPair(node, unit, path) {
    const leftKey = hasOwn(node, 'a') ? 'a' : (hasOwn(node, 'obj1') ? 'obj1' : null);
    const rightKey = hasOwn(node, 'b') ? 'b' : (hasOwn(node, 'obj2') ? 'obj2' : null);
    if (!leftKey || !rightKey) return false;
    const pair = canonicalPair(node[leftKey], node[rightKey]);
    const valueKeys = ['value', 'minValue', 'clearance', 'safeSpacing', 'spacing', 'distance', 'min'];
    const valueKey = valueKeys.find((key) => hasOwn(node, key));
    if (!pair || !valueKey) {
      unmapped.push({ path, pair: pair || null, reason: 'UNRECOGNIZED_PAIR_ENTRY' });
    } else {
      record(pair, node[valueKey], unit, path + '.' + valueKey);
    }
    return true;
  }

  function walk(node, inheritedUnit, path, depth, prefixType) {
    if (depth > 24 || node === null || node === undefined) return;
    if (Array.isArray(node)) {
      node.forEach((entry, index) => {
        if (isObject(entry) && arrayPair(entry, inheritedUnit, path + '[' + index + ']')) return;
        walk(entry, inheritedUnit, path + '[' + index + ']', depth + 1, prefixType);
      });
      return;
    }
    if (!isObject(node)) return;

    let unit = inheritedUnit;
    for (const key of ['unit', 'units', 'u']) {
      if (hasOwn(node, key)) {
        unit = normalizeUnit(node[key]);
        if (!unit) {
          unmapped.push({ path: path + '.' + key, reason: 'UNSUPPORTED_UNIT' });
          return;
        }
        break;
      }
    }
    if (arrayPair(node, unit, path)) return;

    for (const key of Object.keys(node)) {
      if (['unit', 'units', 'u', 'a', 'b', 'obj1', 'obj2', 'value', 'minValue'].includes(key)) continue;
      const child = node[key];
      const childPath = path + '.' + key;
      const pair = parsePairKey(key);
      if (pair) {
        record(pair, child, unit, childPath);
        continue;
      }
      const singleType = normalizeType(key);
      if (prefixType && singleType) {
        const nestedPair = canonicalPair(prefixType, singleType);
        record(nestedPair, child, unit, childPath);
        continue;
      }
      if (isObject(child) || Array.isArray(child)) {
        walk(child, unit, childPath, depth + 1, singleType || prefixType || null);
      }
    }
  }

  walk(safeRoot, null, 'Spacing[Safe Spacing]', 0, null);
  const missingPairs = SPACING_PAIRS.filter((pair) => !hasOwn(values, pair));
  if (missingPairs.length) {
    return unalignedResult(values, missingPairs, unmapped, 'Safe Spacing 缺少 ' + missingPairs.length + ' 对：' + missingPairs.join(', '));
  }
  return {
    aligned: true,
    status: 'ALIGNED',
    reason: null,
    values,
    missingPairs: [],
    source: 'project-drc',
    unit: 'mil',
    unmapped,
  };
}

function requiredClearance(matrix, a, b) {
  const pair = canonicalPair(a, b);
  if (!pair || !matrix || typeof matrix !== 'object') return null;
  const values = isObject(matrix.values) ? matrix.values : matrix;
  const value = finiteNumber(values[pair]);
  return value !== null && value >= 0 ? value : null;
}

function pointOf(value) {
  if (Array.isArray(value) && value.length >= 2) {
    const x = finiteNumber(value[0]);
    const y = finiteNumber(value[1]);
    return x !== null && y !== null ? { x, y } : null;
  }
  if (isObject(value)) {
    const x = finiteNumber(value.x);
    const y = finiteNumber(value.y);
    return x !== null && y !== null ? { x, y } : null;
  }
  return null;
}

function ratlineEndpoints(item) {
  let start = pointOf(item && item.start);
  let end = pointOf(item && item.end);
  if (!start && item) start = pointOf([item.startX !== undefined ? item.startX : item.x1, item.startY !== undefined ? item.startY : item.y1]);
  if (!end && item) end = pointOf([item.endX !== undefined ? item.endX : item.x2, item.endY !== undefined ? item.endY : item.y2]);
  return { start, end };
}

function partitionRatlines(items, eps) {
  const list = Array.isArray(items) ? items : [];
  const parsedEps = finiteNumber(eps);
  const threshold = parsedEps !== null && parsedEps >= 0 ? parsedEps : 0.01;
  const real = [];
  const ghosts = [];
  const unknown = [];
  let realLength = 0;

  for (const original of list) {
    const item = isObject(original) ? original : {};
    let length = finiteNumber(item.length);
    const { start, end } = ratlineEndpoints(item);
    let computed = false;
    if (length === null && start && end) {
      length = Math.hypot(end.x - start.x, end.y - start.y);
      computed = true;
    }
    const coincident = !!(start && end && start.x === end.x && start.y === end.y);
    const isGhost = (length !== null && length <= threshold) || coincident;
    const output = computed && isObject(original) ? Object.assign({}, original, { length, lengthComputed: true }) : original;
    if (isGhost) {
      ghosts.push(output);
    } else {
      real.push(output);
      if (length === null) unknown.push(output);
      else realLength += length;
    }
  }
  return {
    real,
    ghosts,
    rawCount: list.length,
    realCount: real.length,
    ghostCount: ghosts.length,
    realLength,
    needsReopen: ghosts.length > 0,
    unknown,
    unknownCount: unknown.length,
  };
}

function primitiveIds(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return [];
  if (typeof raw === 'string' || typeof raw === 'number') {
    const text = String(raw);
    return text ? [text] : [];
  }
  if (Array.isArray(raw)) return raw.flatMap(primitiveIds);
  if (isObject(raw)) {
    for (const key of ['primitiveId', 'id', 'globalIndex']) {
      if (hasOwn(raw, key)) return primitiveIds(raw[key]);
    }
  }
  return [];
}

function pointSegmentDistance(point, line) {
  const x1 = finiteNumber(line.x1);
  const y1 = finiteNumber(line.y1);
  const x2 = finiteNumber(line.x2);
  const y2 = finiteNumber(line.y2);
  if (!point || [x1, y1, x2, y2].some((value) => value === null)) return null;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  let t = lengthSquared ? ((point.x - x1) * dx + (point.y - y1) * dy) / lengthSquared : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(point.x - (x1 + t * dx), point.y - (y1 + t * dy));
}

function sameLayer(violation, line) {
  const layers = Array.isArray(violation.layerIds) ? violation.layerIds.map(finiteNumber).filter((v) => v !== null) : [];
  const layer = finiteNumber(line.layer);
  return !layers.length || layer === null || layers.includes(layer);
}

function safeSpacingViolation(violation) {
  return /safe[\s_-]*spacing|安全间距/i.test([violation.ruleName, violation.errorType, violation.explanation].filter(Boolean).join(' '));
}

function noConnectionViolation(violation) {
  return /no[\s_-]*connection|未连接|开路/i.test([violation.ruleName, violation.errorType, violation.explanation].filter(Boolean).join(' '));
}

function suggestionFor(violation, routeIndex, viaIndex, net, minDistanceMil, requiredClearanceMil) {
  let kind = 'manual-review';
  let action = 'manual-review';
  let message;
  if (safeSpacingViolation(violation)) {
    kind = 'safe-spacing';
    action = 'adjust-clearance';
    const required = requiredClearanceMil !== null ? '所需间距 ' + requiredClearanceMil + ' mil' : '所需间距未知（项目矩阵未对齐）';
    const route = routeIndex !== null ? String(routeIndex) : 'i';
    message = required + '；调整 route[' + route + '] 与相邻图元的间距' + (routeIndex === null ? '（尚未可靠映射，先人工定位）' : '') + '。';
  } else if (noConnectionViolation(violation)) {
    kind = 'no-connection';
    action = 'check-net-endpoints-ratlines';
    message = '检查对应网络' + (net ? ' ' + net : '') + ' 的端点/飞线，确认连接关系后再处理。';
  } else {
    message = '人工复核该 DRC 违规及对应图元，不自动修改。';
  }
  return {
    kind,
    action,
    routeIndex,
    viaIndex,
    net: net || null,
    minDistanceMil,
    requiredClearanceMil,
    message,
    hint: message,
    text: message,
  };
}

function mapDrcViolations(violations, geometry, owners) {
  const list = Array.isArray(violations) ? violations : [];
  const geo = isObject(geometry) ? geometry : {};
  const ownerData = isObject(owners) ? owners : {};
  const lines = Array.isArray(ownerData.lines) ? ownerData.lines : [];
  const vias = Array.isArray(ownerData.vias) ? ownerData.vias : [];
  const options = isObject(geo.options) ? geo.options : {};
  const configuredTolerance = finiteNumber(geo.positionToleranceMil !== undefined ? geo.positionToleranceMil : (geo.matchToleranceMil !== undefined ? geo.matchToleranceMil : (geo.toleranceMil !== undefined ? geo.toleranceMil : options.positionToleranceMil)));
  const baseTolerance = configuredTolerance !== null && configuredTolerance >= 0 ? configuredTolerance : 2;
  const matrix = geo.safeSpacing || geo.spacingMatrix || geo.matrix || geo;

  return list.map((rawViolation) => {
    const violation = isObject(rawViolation) ? rawViolation : {};
    let routeIndex = null;
    let viaIndex = null;
    let routeOwner = null;
    let viaOwner = null;
    let routeMatchedBy = null;
    let viaMatchedBy = null;
    let distanceMil = null;

    for (const field of ['globalIndex', 'obj1', 'obj2']) {
      const ids = primitiveIds(violation[field]);
      for (const id of ids) {
        if (routeIndex === null) {
          const line = lines.find((candidate) => primitiveIds(candidate && candidate.primitiveId).includes(id));
          if (line) {
            routeOwner = line;
            routeIndex = finiteNumber(line.routeIndex);
            routeMatchedBy = field;
          }
        }
        if (viaIndex === null) {
          const via = vias.find((candidate) => primitiveIds(candidate && candidate.primitiveId).includes(id));
          if (via) {
            viaOwner = via;
            viaIndex = finiteNumber(via.viaIndex);
            viaMatchedBy = field;
          }
        }
      }
    }

    if (routeIndex === null && viaIndex === null) {
      const position = pointOf(violation.position);
      const candidates = [];
      if (position) {
        for (const line of lines) {
          if (!sameLayer(violation, line)) continue;
          const distance = pointSegmentDistance(position, line);
          if (distance === null) continue;
          const width = finiteNumber(line.width !== undefined ? line.width : (line.widthMil !== undefined ? line.widthMil : (line.lineWidth !== undefined ? line.lineWidth : line.trackWidth)));
          const tolerance = baseTolerance + (width !== null && width >= 0 ? width / 2 : 0);
          if (distance <= tolerance) candidates.push({ line, distance });
        }
      }
      candidates.sort((a, b) => a.distance - b.distance);
      if (candidates.length) {
        const ambiguous = candidates.length > 1 && Math.abs(candidates[0].distance - candidates[1].distance) <= 1e-9 && candidates[0].line.routeIndex !== candidates[1].line.routeIndex;
        if (!ambiguous) {
          routeOwner = candidates[0].line;
          routeIndex = finiteNumber(routeOwner.routeIndex);
          routeMatchedBy = 'position';
          distanceMil = candidates[0].distance;
        }
      }
    }

    const endpointTypes = [];
    for (const field of ['obj1', 'obj2', 'a', 'b', 'type1', 'type2']) {
      const type = normalizeType(violation[field]);
      if (type && !endpointTypes.includes(type)) endpointTypes.push(type);
    }
    if (routeOwner && !endpointTypes.includes('track')) endpointTypes.push('track');
    if (viaOwner && !endpointTypes.includes('via')) endpointTypes.push('via');
    const minRaw = finiteNumber(violation.minDistance);
    const clearanceRaw = finiteNumber(violation.clearance);
    const minDistanceMil = minRaw !== null && minRaw >= 0 ? minRaw * 10 : null;
    let requiredClearanceMil = clearanceRaw !== null && clearanceRaw >= 0 ? clearanceRaw * 10 : null;
    if (requiredClearanceMil === null && endpointTypes.length >= 2) {
      requiredClearanceMil = requiredClearance(matrix, endpointTypes[0], endpointTypes[1]);
    }
    const net = violation.net || (routeOwner && routeOwner.net) || (viaOwner && viaOwner.net) || null;
    const matchedByValues = [...new Set([routeMatchedBy, viaMatchedBy].filter(Boolean))];
    const matchedBy = matchedByValues.length ? matchedByValues.join('+') : null;
    const matched = routeIndex !== null || viaIndex !== null;
    const match = {
      matched,
      matchedBy,
      routeMatchedBy,
      viaMatchedBy,
      routeIndex,
      viaIndex,
      routePrimitiveId: routeOwner && routeOwner.primitiveId !== undefined ? routeOwner.primitiveId : null,
      viaPrimitiveId: viaOwner && viaOwner.primitiveId !== undefined ? viaOwner.primitiveId : null,
      distanceMil,
    };
    return Object.assign({}, violation, {
      routeIndex,
      viaIndex,
      match,
      matchedBy,
      minDistanceMil,
      requiredClearanceMil,
      suggestedFix: suggestionFor(violation, routeIndex, viaIndex, net, minDistanceMil, requiredClearanceMil),
    });
  });
}

function officialResultOf(result) {
  if (!isObject(result)) return null;
  if (isObject(result.data) && isObject(result.data.pcb)) return result.data.pcb;
  if (isObject(result.data) && (hasOwn(result.data, 'state') || hasOwn(result.data, 'total') || hasOwn(result.data, 'failedItems'))) return result.data;
  return result;
}

function summarizeOfficialDrc(result, mapped) {
  const official = officialResultOf(result);
  const groups = official && Array.isArray(official.groups) ? official.groups : [];
  let violations = Array.isArray(mapped) ? mapped : null;
  if (violations === null) {
    violations = [];
    for (const group of groups) {
      for (const key of ['violations', 'items']) {
        if (Array.isArray(group && group[key])) violations.push(...group[key]);
      }
    }
  }
  const explicitTotal = official ? finiteNumber(official.totalCount) : null;
  const legacyTotal = official ? finiteNumber(official.total) : null;
  const total = explicitTotal !== null ? explicitTotal : (legacyTotal !== null ? legacyTotal : (official ? violations.length : null));
  const failedItems = official ? finiteNumber(official.failedItems) : null;
  const state = official && official.state !== undefined ? String(official.state).toLowerCase() : '';
  const incomplete = !official || official.incomplete === true || official.complete === false || state === 'incomplete';

  if (incomplete) {
    return { status: 'UNMEASURED', pass: false, complete: false, total, failedItems, groups, violations };
  }
  // failedItems 表示仍有未取全/未完成的失败项，不能包装成完整 FAIL。
  if (failedItems !== null && failedItems > 0) {
    return { status: 'UNMEASURED', pass: false, complete: false, total, failedItems, groups, violations };
  }
  if (state === 'failed' || state === 'fail' || state === 'error' || (total !== null && total > 0) || violations.length > 0) {
    return { status: 'FAIL', pass: false, complete: true, total, failedItems, groups, violations };
  }
  if (state === 'passed' && total === 0 && failedItems === 0) {
    return { status: 'PASS', pass: true, complete: true, total, failedItems, groups, violations };
  }
  return { status: 'UNMEASURED', pass: false, complete: false, total, failedItems, groups, violations };
}

module.exports = {
  SPACING_PAIRS,
  parseSafeSpacingMatrix,
  requiredClearance,
  partitionRatlines,
  mapDrcViolations,
  summarizeOfficialDrc,
  canonicalPair,
  normalizeType,
  pointSegmentDistance,
};
