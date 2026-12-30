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
  if (['pad', 'pads', 'smdpad', 'smdpads', 'surfacepad'].includes(compact)) return 'pad';
  if (['via', 'vias'].includes(compact)) return 'via';
  if (['throughhole', 'throughholes', 'tht', 'pth', 'platedthroughhole', 'thpad', 'thpads', 'throughholepad', 'thruholepad'].includes(compact)) return 'throughHole';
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

  let activeProfile = null;

  function mapProTableHeader(label) {
    if (typeof label !== 'string') return null;
    const s = label.trim().toLowerCase().replace(/\s+/g, ' ');
    // 严格区分 Pro 表格里的 "Track"(电气走线) 与 "Line"(图元/丝印线条)，避免 Line 规则覆盖 Track-Track
    if (s === 'track' || s === 'tracks' || s === '导线' || s === '走线') return 'track';
    if (s === 'smd pad' || s === 'smd pads' || s === 'pad' || s === '贴片焊盘') return 'pad';
    if (s === 'th pad' || s === 'th pads' || s === 'through-hole pad' || s === 'through hole pad' || s === '插件焊盘' || s === '通孔焊盘') return 'throughHole';
    if (s === 'via' || s === 'vias' || s === '过孔') return 'via';
    return null;
  }

  function parseProTableProfile(prof, path) {
    if (!isObject(prof) || !Array.isArray(prof.row) || !Array.isArray(prof.column) || !isObject(prof.tables)) return false;
    const unit = normalizeUnit(prof.unit || prof.units || prof.u);
    if (!unit) {
      unmapped.push({ path: path + '.unit', reason: 'UNSUPPORTED_UNIT' });
      return true;
    }
    const tableEntries = Object.entries(prof.tables).filter(([, t]) => isObject(t) && Array.isArray(t.content));
    if (!tableEntries.length) return true;
    const enabledTables = tableEntries.filter(([, t]) => t.status === 1);
    const selectedTables = enabledTables.length ? enabledTables : tableEntries.filter(([, t]) => t.status !== 0);
    for (const [tKey, tbl] of (selectedTables.length ? selectedTables : tableEntries)) {
      const content = tbl.content;
      for (let r = 0; r < content.length && r < prof.row.length; r += 1) {
        const rowArr = content[r];
        if (!Array.isArray(rowArr)) continue;
        const rType = mapProTableHeader(prof.row[r]);
        if (!rType) continue;
        for (let c = 0; c < rowArr.length && c < prof.column.length; c += 1) {
          const cType = mapProTableHeader(prof.column[c]);
          if (!cType) continue;
          const pair = canonicalPair(rType, cType);
          if (pair) record(pair, rowArr[c], unit, path + '.tables.' + tKey + '.content[' + r + '][' + c + ']');
        }
      }
    }
    return true;
  }

  // v5.9.4：兼容嘉立创 EDA Pro v4.1.x 实机 Safe Spacing 下三角矩阵
  // （例：Spacing["Safe Spacing"].copperThickness1oz = { unit:"mm", isSetDefault:true, row:[...], column:[...], tables:{"1":{status:1, content:[[...]]}} }）
  // 存在多个铜厚档位时优先仅采纳 isSetDefault===true 的激活档位，避免 2oz 档位覆盖 1oz 默认值。
  let handledProTables = false;
  if (isObject(safeRoot)) {
    if (Array.isArray(safeRoot.row) && Array.isArray(safeRoot.column) && isObject(safeRoot.tables)) {
      parseProTableProfile(safeRoot, 'Spacing[Safe Spacing]');
      activeProfile = safeRoot.editName || 'Safe Spacing';
      handledProTables = true;
    } else {
      const tableProfiles = Object.entries(safeRoot).filter(([, v]) => isObject(v) && Array.isArray(v.row) && Array.isArray(v.column) && isObject(v.tables));
      if (tableProfiles.length) {
        const defaults = tableProfiles.filter(([, v]) => v.isSetDefault === true);
        const chosen = defaults.length ? defaults : tableProfiles;
        for (const [pKey, prof] of chosen) {
          parseProTableProfile(prof, 'Spacing[Safe Spacing].' + pKey);
        }
        if (chosen.length === 1) activeProfile = chosen[0][1].editName || chosen[0][0];
        handledProTables = true;
      }
    }
  }

  if (!handledProTables) walk(safeRoot, null, 'Spacing[Safe Spacing]', 0, null);
  const missingPairs = SPACING_PAIRS.filter((pair) => !hasOwn(values, pair));
  if (missingPairs.length) {
    return unalignedResult(values, missingPairs, unmapped, 'Safe Spacing 缺少 ' + missingPairs.length + ' 对：' + missingPairs.join(', '));
  }
  const out = {
    aligned: true,
    status: 'ALIGNED',
    reason: null,
    values,
    missingPairs: [],
    source: 'project-drc',
    unit: 'mil',
    unmapped,
  };
  if (activeProfile) out.activeProfile = activeProfile;
  return out;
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

// ---------- v5.9 阶段 3：统一禁布多边形（Keepout）几何口径 ----------
// 求解器（pcb_route_solve）、手写路由校验（route_geom）、pcb_route dryRun 三处共用此单一实现。
function parseKeepoutPoints(raw) {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length >= 3) {
    // 形式 A：[[x,y], ...] 或 [{x,y}, ...]
    if (Array.isArray(raw[0]) && raw[0].length >= 2) {
      const pts = raw.map((p) => [Number(p[0]), Number(p[1])]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      return pts.length >= 3 ? pts : null;
    }
    if (isObject(raw[0]) && finiteNumber(raw[0].x) !== null && finiteNumber(raw[0].y) !== null) {
      const pts = raw.map((p) => [Number(p.x), Number(p.y)]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      return pts.length >= 3 ? pts : null;
    }
    // 形式 B：LCEDA Polygon source 数组 ['R', x, top, w, h] 或 [x0, y0, 'L', x1, y1, ...]
    if (String(raw[0]).toUpperCase() === 'R' && raw.length >= 5) {
      const x = Number(raw[1]), top = Number(raw[2]), w = Number(raw[3]), h = Number(raw[4]);
      if ([x, top, w, h].every(Number.isFinite)) {
        return [[x, top - h], [x + w, top - h], [x + w, top], [x, top]];
      }
    }
    const nums = raw.filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (nums.length >= 6 && nums.length % 2 === 0) {
      const pts = [];
      for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
      if (pts.length >= 4) {
        const a = pts[0], b = pts[pts.length - 1];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) pts.pop();
      }
      return pts.length >= 3 ? pts : null;
    }
  }
  if (isObject(raw)) {
    if (Array.isArray(raw.points)) return parseKeepoutPoints(raw.points);
    if (typeof raw.getPoints === 'function') return parseKeepoutPoints(raw.getPoints());
    if (Array.isArray(raw.source)) return parseKeepoutPoints(raw.source);
  }
  return null;
}

function normalizeKeepout(k, defaultLayers) {
  if (!k || typeof k !== 'object') return null;
  let pts = parseKeepoutPoints(k.points || k.polygon || k.source);
  let minX = finiteNumber(k.minX) !== null ? finiteNumber(k.minX) : finiteNumber(k.x1);
  let maxX = finiteNumber(k.maxX) !== null ? finiteNumber(k.maxX) : finiteNumber(k.x2);
  let minY = finiteNumber(k.minY) !== null ? finiteNumber(k.minY) : finiteNumber(k.y1);
  let maxY = finiteNumber(k.maxY) !== null ? finiteNumber(k.maxY) : finiteNumber(k.y2);
  let isRect = false;
  if (!pts) {
    if ([minX, maxX, minY, maxY].every((v) => v !== null)) {
      const x0 = Math.min(minX, maxX), x1 = Math.max(minX, maxX);
      const y0 = Math.min(minY, maxY), y1 = Math.max(minY, maxY);
      pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
      minX = x0; maxX = x1; minY = y0; maxY = y1;
      isRect = true;
    } else {
      return null;
    }
  } else {
    minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity;
    for (const p of pts) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  const layers = Array.isArray(k.layers) && k.layers.length
    ? k.layers.map(Number).filter(Number.isFinite)
    : (finiteNumber(k.layer) !== null ? [Number(k.layer)] : (Array.isArray(defaultLayers) ? defaultLayers.map(Number) : null));
  const ruleTypes = Array.isArray(k.ruleTypes) && k.ruleTypes.length
    ? k.ruleTypes.map(Number).filter(Number.isFinite)
    : null;
  return {
    _normalized: true,
    id: k.id || k.name || null,
    reason: k.reason || null,
    isRect,
    points: pts,
    minX, maxX, minY, maxY,
    layers,
    ruleTypes,
    clearanceMil: finiteNumber(k.clearanceMil),
  };
}

function normalizeKeepouts(list, defaultLayers) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const nk = normalizeKeepout(item, defaultLayers);
    if (nk) out.push(nk);
  }
  return out;
}

// 规则类型：5=禁布线(track)，6=禁过孔(via)，7=禁铺铜(pour)，8=禁填充/实心区域(fill/teardrop)；未指定 ruleTypes 时默认全禁
function keepoutAppliesTo(nk, kind, layer) {
  if (!nk) return false;
  if (layer != null && Array.isArray(nk.layers) && nk.layers.length && !nk.layers.includes(Number(layer))) return false;
  if (!Array.isArray(nk.ruleTypes) || !nk.ruleTypes.length) return true;
  if (kind === 'track') return nk.ruleTypes.includes(5) || nk.ruleTypes.includes(1);
  if (kind === 'via') return nk.ruleTypes.includes(5) || nk.ruleTypes.includes(6) || nk.ruleTypes.includes(1);
  if (kind === 'fill') return nk.ruleTypes.includes(7) || nk.ruleTypes.includes(8) || nk.ruleTypes.includes(1);
  if (kind === 'pour') return nk.ruleTypes.includes(7) || nk.ruleTypes.includes(1);
  return true;
}

function pointInPolygon(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-18) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function segSegIntersect2D(ax, ay, bx, by, cx, cy, dx, dy) {
  const orient = (p1x, p1y, p2x, p2y, p3x, p3y) => (p2x - p1x) * (p3y - p1y) - (p2y - p1y) * (p3x - p1x);
  const o1 = orient(ax, ay, bx, by, cx, cy), o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay), o4 = orient(cx, cy, dx, dy, bx, by);
  if (((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9)) &&
      ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9))) return true;
  const on = (p1x, p1y, p2x, p2y, qx, qy) => Math.abs(orient(p1x, p1y, p2x, p2y, qx, qy)) <= 1e-7 &&
    qx >= Math.min(p1x, p2x) - 1e-7 && qx <= Math.max(p1x, p2x) + 1e-7 &&
    qy >= Math.min(p1y, p2y) - 1e-7 && qy <= Math.max(p1y, p2y) + 1e-7;
  return on(ax, ay, bx, by, cx, cy) || on(ax, ay, bx, by, dx, dy) || on(cx, cy, dx, dy, ax, ay) || on(cx, cy, dx, dy, bx, by);
}

function pointSegDist2D(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 1e-18 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function segSegDist2D(ax, ay, bx, by, cx, cy, dx, dy) {
  if (segSegIntersect2D(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
  return Math.min(
    pointSegDist2D(ax, ay, cx, cy, dx, dy),
    pointSegDist2D(bx, by, cx, cy, dx, dy),
    pointSegDist2D(cx, cy, ax, ay, bx, by),
    pointSegDist2D(dx, dy, ax, ay, bx, by)
  );
}

function pointToPolygonDist(px, py, pts) {
  if (!Array.isArray(pts) || pts.length < 3) return Infinity;
  if (pointInPolygon(px, py, pts)) return 0;
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const d = pointSegDist2D(px, py, a[0], a[1], b[0], b[1]);
    if (d < best) best = d;
  }
  return best;
}

function segToPolygonDist(ax, ay, bx, by, pts) {
  if (!Array.isArray(pts) || pts.length < 3) return Infinity;
  if (pointInPolygon(ax, ay, pts) || pointInPolygon(bx, by, pts)) return 0;
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const d = segSegDist2D(ax, ay, bx, by, p[0], p[1], q[0], q[1]);
    if (d < best) best = d;
    if (best === 0) return 0;
  }
  return best;
}

// 统一禁布区校验（走线）：铜边到禁布多边形边界的净距 gap = segToPolygonDist - width/2；
// 需满足 gap >= requiredClearance（默认 clearanceMil；若禁布区显式设 clearanceMil 则优先）。
function checkSegmentKeepouts(seg, keepouts, clearanceMil) {
  const out = [];
  const halfW = (finiteNumber(seg.widthMil) !== null ? finiteNumber(seg.widthMil) : (finiteNumber(seg.width) !== null ? finiteNumber(seg.width) : 6)) / 2;
  const ax = seg.a ? seg.a[0] : seg.x1, ay = seg.a ? seg.a[1] : seg.y1;
  const bx = seg.b ? seg.b[0] : seg.x2, by = seg.b ? seg.b[1] : seg.y2;
  const aMinX = Math.min(ax, bx), aMaxX = Math.max(ax, bx);
  const aMinY = Math.min(ay, by), aMaxY = Math.max(ay, by);
  for (let i = 0; i < (keepouts || []).length; i++) {
    const nk = keepouts[i] && keepouts[i]._normalized === true ? keepouts[i] : normalizeKeepout(keepouts[i]);
    if (!nk || !keepoutAppliesTo(nk, 'track', seg.layer)) continue;
    const reqClr = finiteNumber(nk.clearanceMil) !== null ? nk.clearanceMil : (finiteNumber(clearanceMil) !== null ? finiteNumber(clearanceMil) : 6);
    const padR = halfW + reqClr;
    if (nk.maxX + padR < aMinX || nk.minX - padR > aMaxX || nk.maxY + padR < aMinY || nk.minY - padR > aMaxY) continue;
    const dist = segToPolygonDist(ax, ay, bx, by, nk.points);
    const gap = dist - halfW;
    if (gap < reqClr - 0.01) {
      out.push({
        keepoutIndex: i,
        keepoutId: nk.id,
        reason: nk.reason,
        distanceMil: Math.round(dist * 1000) / 1000,
        gapMil: Math.round(gap * 1000) / 1000,
        requiredMil: Math.round(reqClr * 1000) / 1000,
        intrusion: gap <= 0.05,
      });
    }
  }
  return out;
}

// 统一禁布区校验（过孔）：过孔铜环到禁布多边形边界的净距 gap = pointToPolygonDist - dia/2
function checkViaKeepouts(via, keepouts, clearanceMil) {
  const out = [];
  const vr = (finiteNumber(via.diameterMil) !== null ? finiteNumber(via.diameterMil) : (finiteNumber(via.diameter) !== null ? finiteNumber(via.diameter) : 20)) / 2;
  for (let i = 0; i < (keepouts || []).length; i++) {
    const nk = keepouts[i] && keepouts[i]._normalized === true ? keepouts[i] : normalizeKeepout(keepouts[i]);
    if (!nk || !keepoutAppliesTo(nk, 'via', null)) continue;
    const reqClr = finiteNumber(nk.clearanceMil) !== null ? nk.clearanceMil : (finiteNumber(clearanceMil) !== null ? finiteNumber(clearanceMil) : 6);
    const padR = vr + reqClr;
    if (nk.maxX + padR < via.x || nk.minX - padR > via.x || nk.maxY + padR < via.y || nk.minY - padR > via.y) continue;
    const dist = pointToPolygonDist(via.x, via.y, nk.points);
    const gap = dist - vr;
    if (gap < reqClr - 0.01) {
      out.push({
        keepoutIndex: i,
        keepoutId: nk.id,
        reason: nk.reason,
        distanceMil: Math.round(dist * 1000) / 1000,
        gapMil: Math.round(gap * 1000) / 1000,
        requiredMil: Math.round(reqClr * 1000) / 1000,
        intrusion: gap <= 0.05,
      });
    }
  }
  return out;
}

module.exports = {
  SPACING_PAIRS,
  parseSafeSpacingMatrix,
  readDrcSafeSpacing: parseSafeSpacingMatrix,
  requiredClearance,
  partitionRatlines,
  mapDrcViolations,
  summarizeOfficialDrc,
  canonicalPair,
  normalizeType,
  pointSegmentDistance,
  normalizeKeepout,
  normalizeKeepouts,
  keepoutAppliesTo,
  pointInPolygon,
  pointToPolygonDist,
  segToPolygonDist,
  checkSegmentKeepouts,
  checkViaKeepouts,
};
