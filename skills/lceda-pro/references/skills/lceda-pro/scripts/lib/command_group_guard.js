// lceda-pro skill / scripts/lib/command_group_guard.js (v6.0.0)
// 统一事务命令组守卫：根治 LCEDA Pro v4.1.x 僵尸 beginCommandGroup 导致 save() 谎报 true、
// 关标签整板回滚丢线的致命持久化缺陷（HPM5E-EC-DEV 实机复盘根因）。
//
// 硬铁律：
//   1) beginCommandGroup(name) 返回 { groupId } 对象或字符串，必须提取字符串 groupId；
//   2) 若 beginCommandGroup 报 CONFLICT（已有打开的命令组 apigroup-...），绝不吞警告继续写盘，
//      默认立即硬拦截返回 COMMAND_GROUP_CONFLICT 并附带泄漏 groupId 与恢复指引；
//      仅当调用方显式传 recoverCommandGroup: 'commit' | 'rollback' 时才先清理再重试一次；
//   3) commitCommandGroup 失败一律判 COMMAND_GROUP_COMMIT_FAILED，绝不返回 ok:true / saved:true；
//   4) pcb_reload_check 在 closeDocument() 前调用 detectOpenCommandGroup()，发现僵尸命令组立即拒关标签！
'use strict';

function msgOf(e) {
  return String((e && (e.message || (e.error && e.error.message))) || e || '');
}

function extractGroupIdValue(res) {
  if (typeof res === 'string' && res.trim()) return res.trim();
  if (res && typeof res === 'object') {
    const cand = res.groupId || res.id || res.name;
    if (typeof cand === 'string' && cand.trim()) return cand.trim();
  }
  return null;
}

function extractLeakedGroupId(err) {
  const m = msgOf(err).match(/(apigroup-[A-Za-z0-9_.:-]+)/i);
  return m ? m[1] : null;
}

function isConflictError(err) {
  const m = msgOf(err);
  return /CONFLICT|已有打开的命令组|already.*open.*command\s*group|active.*command\s*group|apigroup-/i.test(m);
}

async function recoverLeakedGroup(doc, leakedGroupId, mode) {
  if (!doc || !leakedGroupId) return { ok: false, error: 'missing-doc-or-groupId' };
  const fnName = mode === 'commit' ? 'commitCommandGroup' : 'rollbackCommandGroup';
  if (typeof doc[fnName] !== 'function') {
    return { ok: false, error: 'eda.pcb_Document.' + fnName + ' 不可用' };
  }
  try {
    const r = await doc[fnName](leakedGroupId);
    if (r === false) return { ok: false, error: fnName + '(' + leakedGroupId + ') 返回 false' };
    return { ok: true, action: mode, groupId: leakedGroupId };
  } catch (e) {
    return { ok: false, error: fnName + '(' + leakedGroupId + ') 异常：' + msgOf(e) };
  }
}

async function beginGuardedCommandGroup(edaObj, name, opts) {
  const o = opts || {};
  const warnings = Array.isArray(o.warnings) ? o.warnings : [];
  const doc = edaObj && edaObj.pcb_Document;
  if (!doc || typeof doc.beginCommandGroup !== 'function') {
    return { ok: true, supported: false, groupId: null, recovered: null };
  }
  const groupName = String(name || 'lceda_cmd_group').trim() || 'lceda_cmd_group';
  const tryBegin = async () => {
    const raw = await doc.beginCommandGroup(groupName);
    const gid = extractGroupIdValue(raw);
    if (!gid) {
      return {
        ok: false,
        supported: true,
        code: 'COMMAND_GROUP_INVALID_ID',
        message: 'beginCommandGroup(' + groupName + ') 未返回合法字符串 groupId（原始返回：' + JSON.stringify(raw) + '）；为防止未提交命令组导致假保存，已中止写入',
        raw,
      };
    }
    return { ok: true, supported: true, groupId: gid, recovered: null };
  };

  try {
    return await tryBegin();
  } catch (e) {
    const emsg = msgOf(e);
    if (isConflictError(e)) {
      const leakedGroupId = extractLeakedGroupId(e);
      const recoverMode = o.recoverCommandGroup === 'commit'
        ? 'commit'
        : ((o.recoverCommandGroup === 'rollback' || o.recoverCommandGroup === 'abort') ? 'rollback' : null);
      if (recoverMode && leakedGroupId) {
        const rec = await recoverLeakedGroup(doc, leakedGroupId, recoverMode);
        if (!rec.ok) {
          return {
            ok: false,
            supported: true,
            code: 'COMMAND_GROUP_CONFLICT',
            leakedGroupId,
            recoveryAttempted: recoverMode,
            recoveryError: rec.error,
            message: '检测到僵尸未提交命令组 ' + leakedGroupId + '，自动 ' + recoverMode + ' 失败（' + rec.error + '）；已硬拦截拒绝写入，请先手动处理后再继续',
          };
        }
        warnings.push('已按 recoverCommandGroup=' + recoverMode + ' 清理僵尸命令组 ' + leakedGroupId);
        try {
          const retry = await tryBegin();
          if (retry.ok) retry.recovered = rec;
          return retry;
        } catch (e2) {
          return {
            ok: false,
            supported: true,
            code: 'COMMAND_GROUP_CONFLICT',
            leakedGroupId: extractLeakedGroupId(e2) || leakedGroupId,
            recoveryAttempted: recoverMode,
            message: '清理命令组后重新开启 beginCommandGroup 仍失败：' + msgOf(e2) + '；已硬拦截拒绝写入',
          };
        }
      }
      return {
        ok: false,
        supported: true,
        code: 'COMMAND_GROUP_CONFLICT',
        leakedGroupId,
        message: '检测到未提交的僵尸命令组' + (leakedGroupId ? ' ' + leakedGroupId : '')
          + '（' + emsg + '）。LCEDA Pro 在命令组未关闭时 save() 会静默假成功并在关闭标签时整板回滚！'
          + '已硬拦截且零写入；请先用 eda.pcb_Document.commitCommandGroup/rollbackCommandGroup("'
          + (leakedGroupId || '<groupId>') + '") 清理，或显式传 recoverCommandGroup:"commit"|"rollback"。',
      };
    }
    if (o.strictBegin === true) {
      return {
        ok: false,
        supported: true,
        code: 'COMMAND_GROUP_BEGIN_FAILED',
        message: 'beginCommandGroup(' + groupName + ') 失败：' + emsg + '；已中止写入',
      };
    }
    warnings.push('beginCommandGroup 不可用或非冲突异常（继续逐项执行，无原子回滚）：' + emsg);
    return { ok: true, supported: false, groupId: null, recovered: null, beginWarning: emsg };
  }
}

async function commitGuardedCommandGroup(edaObj, handle, opts) {
  const o = opts || {};
  const doc = edaObj && edaObj.pcb_Document;
  const gid = extractGroupIdValue(handle);
  if (!gid) return { ok: true, committed: false, skipped: true };
  if (!doc || typeof doc.commitCommandGroup !== 'function') {
    return {
      ok: false,
      committed: false,
      code: 'COMMAND_GROUP_COMMIT_FAILED',
      groupId: gid,
      message: '已开启命令组 ' + gid + ' 但 eda.pcb_Document.commitCommandGroup 不可用；禁止视为已保存',
    };
  }
  try {
    const r = await doc.commitCommandGroup(gid);
    if (r === false) {
      return {
        ok: false,
        committed: false,
        code: 'COMMAND_GROUP_COMMIT_FAILED',
        groupId: gid,
        message: 'commitCommandGroup(' + gid + ') 返回 false；命令组未提交，save() 不会真正持久化，禁止宣称成功',
      };
    }
    return { ok: true, committed: true, groupId: gid };
  } catch (e) {
    return {
      ok: false,
      committed: false,
      code: 'COMMAND_GROUP_COMMIT_FAILED',
      groupId: gid,
      message: 'commitCommandGroup(' + gid + ') 异常：' + msgOf(e) + '；命令组未提交，禁止宣称成功',
    };
  }
}

async function rollbackGuardedCommandGroup(edaObj, handle, opts) {
  const o = opts || {};
  const warnings = Array.isArray(o.warnings) ? o.warnings : [];
  const doc = edaObj && edaObj.pcb_Document;
  const gid = extractGroupIdValue(handle);
  if (!gid || !doc || typeof doc.rollbackCommandGroup !== 'function') return { ok: true, rolledBack: false };
  try {
    await doc.rollbackCommandGroup(gid);
    return { ok: true, rolledBack: true, groupId: gid };
  } catch (e) {
    warnings.push('rollbackCommandGroup(' + gid + ') 失败：' + msgOf(e));
    return { ok: false, rolledBack: false, groupId: gid, error: msgOf(e) };
  }
}

// 只读探活：通过瞬开瞬闭一个空命令组检测文档是否存在未关闭的僵尸命令组。
// 用于 pcb_reload_check 在 closeDocument() 之前防误触发整板回滚，以及 pcb_pour 落盘前护栏。
async function detectOpenCommandGroup(edaObj, opts) {
  const o = opts || {};
  const doc = edaObj && edaObj.pcb_Document;
  if (!doc || typeof doc.beginCommandGroup !== 'function' || typeof doc.commitCommandGroup !== 'function') {
    return { ok: true, supported: false, conflict: false, leakedGroupId: null };
  }
  const probeName = 'lceda_guard_probe_' + Date.now();
  try {
    const raw = await doc.beginCommandGroup(probeName);
    const gid = extractGroupIdValue(raw);
    if (gid) {
      await doc.commitCommandGroup(gid).catch(() => {});
    }
    return { ok: true, supported: true, conflict: false, leakedGroupId: null };
  } catch (e) {
    if (isConflictError(e)) {
      const leakedGroupId = extractLeakedGroupId(e);
      if ((o.recoverCommandGroup === 'commit' || o.recoverCommandGroup === 'rollback') && leakedGroupId) {
        const rec = await recoverLeakedGroup(doc, leakedGroupId, o.recoverCommandGroup);
        if (rec.ok) {
          return { ok: true, supported: true, conflict: false, leakedGroupId, recovered: rec };
        }
        return {
          ok: false, supported: true, conflict: true, code: 'COMMAND_GROUP_CONFLICT', leakedGroupId,
          message: '发现僵尸命令组 ' + leakedGroupId + ' 且自动恢复失败：' + rec.error,
        };
      }
      return {
        ok: false, supported: true, conflict: true, code: 'COMMAND_GROUP_CONFLICT', leakedGroupId,
        message: '检测到文档存在未关闭的僵尸命令组' + (leakedGroupId ? ' ' + leakedGroupId : '')
          + '（' + msgOf(e) + '）；继续关闭/重开标签将导致 LCEDA Pro 回滚丢弃全部未提交图元！请先 commitCommandGroup("'
          + (leakedGroupId || '<groupId>') + '") 再执行。',
      };
    }
    return { ok: true, supported: true, conflict: false, leakedGroupId: null, probeWarning: msgOf(e) };
  }
}

module.exports = {
  extractGroupIdValue,
  extractLeakedGroupId,
  isConflictError,
  beginGuardedCommandGroup,
  commitGuardedCommandGroup,
  rollbackGuardedCommandGroup,
  detectOpenCommandGroup,
};
