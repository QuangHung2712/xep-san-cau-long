/* Thuật toán xếp sân. File thuần, không đụng tới giao diện để có thể test bằng Node.
 *
 * state = {
 *   players: [{ id, name, level, gender: 'm'|'f'|null, status: 'here'|'rest'|'left', since, offset, adjust }],
 *   matches: [{ id, courtId, a: [id, id], b: [id, id], sets, start, end }]   // end = null: đang đánh
 * }
 * Số set, số lần cùng đội, số lần đối đầu luôn được tính lại từ `matches`.
 */
(function (root) {
  'use strict';

  const WEIGHTS = {
    sets: 35,      // đánh nhiều hơn người ít set nhất (bình phương)
    spread: 4,     // chênh trình trong nhóm 4 người (bình phương)
    balance: 5,    // chênh tổng trình giữa hai đội (bình phương)
    partner: 14,   // mỗi lần đã từng chung đội
    opponent: 4,   // mỗi lần đã từng đối đầu
    wait: 0.25,    // trừ điểm cho mỗi phút chờ
    waitCap: 40    // số phút chờ tối đa được tính
  };
  const LEVEL_FACTOR = { even: 0.4, balanced: 1, level: 2.5 };
  const MAX_POOL = 26;

  /* Loại trận: any = tất cả, men = đôi nam, women = đôi nữ, mixed = mỗi đội một nam một nữ. */
  const allowed = (kind, p) => kind === 'any' || (kind === 'men' ? p.gender === 'm' : kind === 'women' ? p.gender === 'f' : !!p.gender);
  function fits(kind, a, b) {
    if (![...a, ...b].every(p => allowed(kind, p))) return false;
    return kind !== 'mixed' || (a[0].gender !== a[1].gender && b[0].gender !== b[1].gender);
  }

  const pairKey = (x, y) => (x < y ? x + '|' + y : y + '|' + x);

  function computeStats(state) {
    const byId = {};
    const partner = {};
    const opponent = {};
    for (const p of state.players) {
      byId[p.id] = { sets: p.adjust || 0, matches: 0, playing: false, waitFrom: p.since || 0 };
    }
    const bump = (map, x, y) => { const k = pairKey(x, y); map[k] = (map[k] || 0) + 1; };
    for (const m of state.matches) {
      for (const id of [...m.a, ...m.b]) {
        const s = byId[id];
        if (!s) continue;
        if (m.end == null) { s.playing = true; continue; }
        s.sets += m.sets;
        s.matches += 1;
        s.waitFrom = Math.max(s.waitFrom, m.end);
      }
      bump(partner, m.a[0], m.a[1]);
      bump(partner, m.b[0], m.b[1]);
      for (const x of m.a) for (const y of m.b) bump(opponent, x, y);
    }
    return { byId, partner, opponent };
  }

  const partnerCount = (stats, x, y) => stats.partner[pairKey(x, y)] || 0;
  const opponentCount = (stats, x, y) => stats.opponent[pairKey(x, y)] || 0;

  /* Số set dùng để xếp lượt: cộng thêm offset cho người đến muộn / nghỉ giữa chừng,
   * nếu không họ sẽ bị xếp đánh liên tục để đuổi kịp. */
  function loadOf(player, stats, catchUp) {
    return stats.byId[player.id].sets + (catchUp ? 0 : player.offset || 0);
  }

  /* Offset cho người vừa vào nhóm (hoặc quay lại), để họ ngang mức chung hiện tại. */
  function joinOffset(state, playerId) {
    const stats = computeStats(state);
    const others = state.players.filter(p => p.status === 'here' && p.id !== playerId);
    const me = state.players.find(p => p.id === playerId);
    const mine = me ? stats.byId[me.id].sets : 0;
    const old = me ? me.offset || 0 : 0;
    if (!others.length) return old;
    const avg = others.reduce((t, p) => t + loadOf(p, stats, false), 0) / others.length;
    return Math.max(old, Math.floor(avg) - mine);
  }

  function makeContext(state, opts) {
    const stats = computeStats(state);
    const now = opts.now;
    const busy = new Set(opts.exclude || []);
    const pool = state.players.filter(
      p => p.status === 'here' && !stats.byId[p.id].playing && !busy.has(p.id)
    );
    const f = LEVEL_FACTOR[opts.mode] || 1;
    // Thang trình dài hơn 5 mức thì co lại, để chênh trình không lấn át việc đều set
    const step = Math.min(1, 4 / Math.max(1, (opts.levelCount || 5) - 1));
    const lf = f * step * step;
    const w = { ...WEIGHTS, spread: WEIGHTS.spread * lf, balance: WEIGHTS.balance * lf };
    // Trận nhiều set: đo độ chênh theo số trận, không theo số set
    const ended = state.matches.filter(m => m.end != null);
    const unit = ended.length ? ended.reduce((t, m) => t + m.sets, 0) / ended.length : 1;
    const load = {};
    const waited = {};
    for (const p of state.players) {
      load[p.id] = loadOf(p, stats, opts.catchUp);
      waited[p.id] = Math.min(w.waitCap, Math.max(0, (now - stats.byId[p.id].waitFrom) / 60000));
    }
    const base = pool.length ? Math.min(...pool.map(p => load[p.id])) : 0;
    const own = {};
    for (const p of state.players) {
      own[p.id] = w.sets * (Math.max(0, load[p.id] - base) / unit) ** 2 - w.wait * waited[p.id];
    }
    return { stats, pool, w, load, waited, own };
  }

  /* Cách chia đội tốt nhất cho đúng 4 người; null nếu không hợp loại trận. */
  function bestSplit(g, ctx, kind = 'any') {
    const { stats, w, own } = ctx;
    const lv = g.map(p => p.level);
    const spread = Math.max(...lv) - Math.min(...lv);
    const fixed = own[g[0].id] + own[g[1].id] + own[g[2].id] + own[g[3].id] + w.spread * spread * spread;
    let best = null;
    for (const [i, j, k, l] of [[0, 1, 2, 3], [0, 2, 1, 3], [0, 3, 1, 2]]) {
      if (kind !== 'any' && !fits(kind, [g[i], g[j]], [g[k], g[l]])) continue;
      const diff = lv[i] + lv[j] - lv[k] - lv[l];
      const together = partnerCount(stats, g[i].id, g[j].id) + partnerCount(stats, g[k].id, g[l].id);
      const against =
        opponentCount(stats, g[i].id, g[k].id) + opponentCount(stats, g[i].id, g[l].id) +
        opponentCount(stats, g[j].id, g[k].id) + opponentCount(stats, g[j].id, g[l].id);
      const cost = fixed + w.balance * diff * diff + w.partner * together + w.opponent * against;
      if (!best || cost < best.cost) best = { cost, a: [g[i], g[j]], b: [g[k], g[l]] };
    }
    return best;
  }

  const toIds = r => ({ a: r.a.map(p => p.id), b: r.b.map(p => p.id), cost: r.cost });

  /* Các phương án cho một sân, tốt nhất đứng đầu, mỗi phương án là một nhóm 4 người khác nhau. */
  function suggest(state, opts) {
    const ctx = makeContext(state, opts);
    const kind = opts.kind || 'any';
    const cut = (list, max) => (list.length <= max ? list : [...list].sort((x, y) => ctx.own[x.id] - ctx.own[y.id]).slice(0, max));
    let pool = ctx.pool.filter(p => allowed(kind, p));
    pool = kind === 'mixed'
      ? ['m', 'f'].flatMap(s => cut(pool.filter(p => p.gender === s), MAX_POOL / 2))
      : cut(pool, MAX_POOL);
    if (pool.length < 4) return [];
    const limit = opts.limit || 8;
    const top = [];
    const n = pool.length;
    for (let i = 0; i < n - 3; i++)
      for (let j = i + 1; j < n - 2; j++)
        for (let k = j + 1; k < n - 1; k++)
          for (let l = k + 1; l < n; l++) {
            const r = bestSplit([pool[i], pool[j], pool[k], pool[l]], ctx, kind);
            if (!r) continue;
            if (top.length === limit && r.cost >= top[limit - 1].cost) continue;
            let at = top.length;
            while (at > 0 && top[at - 1].cost > r.cost) at--;
            top.splice(at, 0, r);
            if (top.length > limit) top.pop();
          }
    return top.map(toIds);
  }

  /* Xếp cùng lúc nhiều sân trống, `kinds` là loại trận của từng sân. Trả về mảng cùng thứ tự,
   * null ở sân không đủ người. Chọn lần lượt, rồi thử đổi người giữa các sân cho tốt hơn. */
  function suggestMany(state, kinds, opts) {
    const exclude = [...(opts.exclude || [])];
    const picked = kinds.map(() => null);
    // Sân có yêu cầu riêng chọn trước, sân "tất cả" chọn sau cùng
    const order = kinds.map((_, c) => c).sort((x, y) => (kinds[x] === 'any') - (kinds[y] === 'any') || x - y);
    for (const c of order) {
      const [r] = suggest(state, { ...opts, exclude, kind: kinds[c], limit: 1 });
      if (!r) continue;
      picked[c] = [...r.a, ...r.b];
      exclude.push(...picked[c]);
    }
    const ctx = makeContext(state, opts);
    const byId = Object.fromEntries(state.players.map(p => [p.id, p]));
    const slots = order.filter(c => picked[c]).sort((x, y) => x - y);
    const g = slots.map(c => picked[c].map(id => byId[id]));
    const res = g.map((x, n) => bestSplit(x, ctx, kinds[slots[n]]));
    for (let round = 0, improved = true; improved && round < 20; round++) {
      improved = false;
      for (let x = 0; x < g.length; x++)
        for (let y = x + 1; y < g.length; y++)
          for (let i = 0; i < 4; i++)
            for (let j = 0; j < 4; j++) {
              const gx = [...g[x]], gy = [...g[y]];
              [gx[i], gy[j]] = [gy[j], gx[i]];
              const rx = bestSplit(gx, ctx, kinds[slots[x]]), ry = bestSplit(gy, ctx, kinds[slots[y]]);
              if (rx && ry && rx.cost + ry.cost < res[x].cost + res[y].cost - 1e-6) {
                g[x] = gx; g[y] = gy; res[x] = rx; res[y] = ry;
                improved = true;
              }
            }
    }
    const out = kinds.map(() => null);
    slots.forEach((c, n) => { out[c] = toIds(res[n]); });
    return out;
  }

  const api = { WEIGHTS, computeStats, partnerCount, opponentCount, loadOf, joinOffset, fits, allowed, suggest, suggestMany };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Scheduler = api;
})(typeof window !== 'undefined' ? window : globalThis);
