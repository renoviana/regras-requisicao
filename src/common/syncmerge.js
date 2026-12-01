/*
 * Junção das regras entre aparelhos (sem API do navegador).
 *
 * Estado sincronizado: {rules, meta, tombstones}
 * - meta[id] = quando a regra foi alterada pela última vez (ms);
 * - tombstones[id] = quando a regra foi excluída (ms).
 * A junção é por regra: vence a alteração mais nova; uma exclusão mais nova que a última
 * alteração remove a regra. Assim duas máquinas editando regras diferentes não perdem nada.
 */
(function (root) {
  'use strict';

  const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

  function empty() {
    return { rules: [], meta: {}, tombstones: {} };
  }

  function normalizeState(s) {
    s = s || {};
    return {
      rules: Array.isArray(s.rules) ? s.rules.filter((r) => r && r.id) : [],
      meta: Object.assign({}, s.meta),
      tombstones: Object.assign({}, s.tombstones),
    };
  }

  /**
   * Junta o estado local (a) com o remoto (b). A ordem da lista segue a local, e as regras
   * que só existem no remoto entram no fim, na ordem de lá.
   */
  function merge(a, b, now) {
    a = normalizeState(a);
    b = normalizeState(b);
    now = now || Date.now();

    const tomb = {};
    for (const src of [a.tombstones, b.tombstones]) {
      for (const [id, ts] of Object.entries(src)) tomb[id] = Math.max(tomb[id] || 0, Number(ts) || 0);
    }

    const byIdA = new Map(a.rules.map((r) => [r.id, r]));
    const byIdB = new Map(b.rules.map((r) => [r.id, r]));
    const order = [...a.rules.map((r) => r.id), ...b.rules.map((r) => r.id).filter((id) => !byIdA.has(id))];

    const rules = [];
    const meta = {};
    for (const id of order) {
      const ra = byIdA.get(id);
      const rb = byIdB.get(id);
      // Regra sem data (anterior à sincronização) conta como a mais antiga possível.
      const ta = ra ? Number(a.meta[id]) || 1 : 0;
      const tb = rb ? Number(b.meta[id]) || 1 : 0;
      const [rule, ts] = ta >= tb ? [ra, ta] : [rb, tb];
      if (tomb[id] && tomb[id] >= ts) continue;
      if (tomb[id]) delete tomb[id];
      rules.push(rule);
      meta[id] = ts;
    }

    for (const [id, ts] of Object.entries(tomb)) if (now - ts > TOMBSTONE_TTL_MS) delete tomb[id];
    return { rules, meta, tombstones: tomb };
  }

  /**
   * Registra uma alteração local: compara as regras antes e depois e devolve
   * {meta, tombstones} atualizados (regra nova ou alterada ganha a hora atual;
   * regra que sumiu vira exclusão).
   */
  function stamp(oldRules, newRules, meta, tombstones, now) {
    now = now || Date.now();
    meta = Object.assign({}, meta);
    tombstones = Object.assign({}, tombstones);
    const before = new Map((oldRules || []).filter((r) => r && r.id).map((r) => [r.id, JSON.stringify(r)]));
    const after = new Set();
    for (const r of newRules || []) {
      if (!r || !r.id) continue;
      after.add(r.id);
      if (before.get(r.id) !== JSON.stringify(r)) {
        meta[r.id] = now;
        delete tombstones[r.id];
      }
    }
    for (const id of before.keys()) {
      if (!after.has(id)) {
        tombstones[id] = now;
        delete meta[id];
      }
    }
    return { meta, tombstones };
  }

  /** Dois estados têm as mesmas regras, datas e exclusões? */
  function same(a, b) {
    const key = (s) => {
      s = normalizeState(s);
      const sort = (o) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
      return JSON.stringify(s.rules) + sort(s.meta) + sort(s.tombstones);
    };
    return key(a) === key(b);
  }

  const api = { merge, stamp, same, empty, normalizeState, TOMBSTONE_TTL_MS };
  root.FRRSyncMerge = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
