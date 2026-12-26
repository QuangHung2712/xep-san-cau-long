/* Phần dữ liệu dùng chung giữa các host, và cách so / ghép thay đổi. File thuần, test được bằng Node.
 *
 * doc = { courts, players, matches, drafts, roster, settings } - mỗi mục là mảng bản ghi có `id`.
 * Thay đổi: { c: tên mục, id, set: { trường: giá trị }, add? } hoặc { c, id, del: true }.
 * Ghép theo từng trường, nên một host tick chuyển khoản và một host cho nghỉ cùng một người vẫn giữ được cả hai.
 */
(function (root) {
  'use strict';
  const COLLECTIONS = ['courts', 'players', 'matches', 'drafts', 'roster', 'settings'];
  const empty = () => Object.fromEntries(COLLECTIONS.map(c => [c, []]));
  const clone = x => JSON.parse(JSON.stringify(x));
  const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

  /* Các thay đổi để biến `from` thành `to`. */
  function diff(from, to) {
    const out = [];
    for (const c of COLLECTIONS) {
      const old = new Map((from[c] || []).map(r => [r.id, r]));
      for (const r of to[c] || []) {
        const o = old.get(r.id);
        old.delete(r.id);
        const set = {};
        for (const k of new Set([...Object.keys(o || {}), ...Object.keys(r)])) {
          if (k !== 'id' && (!o || !same(o[k], r[k]))) set[k] = clone(r[k] ?? null);
        }
        if (!o) out.push({ c, id: r.id, add: true, set });
        else if (Object.keys(set).length) out.push({ c, id: r.id, set });
      }
      for (const id of old.keys()) out.push({ c, id, del: true });
    }
    return out;
  }

  /* Áp thay đổi vào doc (sửa trực tiếp). Sửa một bản ghi đã bị xoá thì bỏ qua. */
  function apply(doc, changes) {
    for (const ch of changes) {
      const list = doc[ch.c];
      const at = list.findIndex(r => r.id === ch.id);
      if (ch.del) { if (at >= 0) list.splice(at, 1); }
      else if (at >= 0) Object.assign(list[at], clone(ch.set));
      else if (ch.add) list.push({ id: ch.id, ...clone(ch.set) });
    }
    return doc;
  }

  const api = { COLLECTIONS, empty, clone, diff, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Doc = api;
})(typeof window !== 'undefined' ? window : globalThis);
