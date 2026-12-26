// Chạy: node --test
// Thử trọng số set khác: node test/scheduler.test.js --tune 25
const test = require('node:test');
const assert = require('node:assert');
const S = require('../js/scheduler.js');

function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

/* Mô phỏng một buổi: các sân kết thúc lệch giờ, có thể có người đến muộn và về sớm. */
function simulate({ n, courts, minutes = 150, levels = 8, sets = [1], late = 0, early = 0, seed = 1, mode = 'balanced' }) {
  const rand = rng(seed);
  const MIN = 60000;
  const state = { players: [], matches: [] };
  const add = (i, now) => {
    const p = { id: 'p' + String(i).padStart(2, '0'), name: 'P' + i, level: Math.floor(rand() * levels), status: 'here', since: now, offset: 0, adjust: 0 };
    state.players.push(p);
    p.offset = S.joinOffset(state, p.id);
  };
  for (let i = 0; i < n - late; i++) add(i, 0);
  const free = new Set(Array.from({ length: courts }, (_, i) => i));
  let maxWait = 0;
  for (let t = 0; t <= minutes; t++) {
    const now = t * MIN;
    if (t === 45) for (let i = n - late; i < n; i++) add(i, now);
    for (const m of state.matches) if (m.end == null && m.due <= t) { m.end = now; free.add(m.courtId); }
    if (t >= 100 && early) {
      const st = S.computeStats(state);
      const p = state.players.find(x => x.status === 'here' && !st.byId[x.id].playing);
      if (p) { p.status = 'left'; early--; }
    }
    if (t > minutes - 12) continue;
    const list = [...free];
    const plans = S.suggestMany(state, list.map(() => 'any'), { now, mode, levelCount: levels });
    const before = S.computeStats(state);
    plans.forEach((r, i) => {
      if (!r) return;
      for (const id of [...r.a, ...r.b]) maxWait = Math.max(maxWait, t - before.byId[id].waitFrom / MIN);
      free.delete(list[i]);
      const k = sets[Math.floor(rand() * sets.length)];
      state.matches.push({ courtId: list[i], a: r.a, b: r.b, sets: k, start: now, end: null, due: t + k * (11 + Math.floor(rand() * 7)) });
    });
  }
  for (const m of state.matches) if (m.end == null) m.end = minutes * MIN;
  const st = S.computeStats(state);
  const lateIds = new Set(state.players.filter(p => p.since > 0).map(p => p.id));
  const stay = state.players.filter(p => p.status === 'here' && !lateIds.has(p.id)).map(p => st.byId[p.id].sets);
  const lv = Object.fromEntries(state.players.map(p => [p.id, p.level]));
  const sp = state.matches.map(m => { const x = [...m.a, ...m.b].map(i => lv[i]); return Math.max(...x) - Math.min(...x); });
  return {
    matches: state.matches.length, min: Math.min(...stay), max: Math.max(...stay),
    maxPartner: Math.max(...Object.values(st.partner)), maxOpp: Math.max(...Object.values(st.opponent)),
    avgSpread: +(sp.reduce((a, b) => a + b, 0) / sp.length).toFixed(2), maxWait,
    late: [...lateIds].map(i => st.byId[i].sets).join(',')
  };
}

const CASES = [
  { n: 8, courts: 1 }, { n: 8, courts: 2 }, { n: 10, courts: 2 }, { n: 14, courts: 2 }, { n: 14, courts: 3 },
  { n: 22, courts: 4 }, { n: 22, courts: 3, late: 4, early: 3 }, { n: 32, courts: 4 }
];

if (process.argv.includes('--tune')) {
  // node test/scheduler.test.js --tune [trọng số set] [set mỗi trận, vd 1 hoặc 1,2]
  const at = process.argv.indexOf('--tune');
  S.WEIGHTS.sets = Number(process.argv[at + 1]) || S.WEIGHTS.sets;
  const sets = (process.argv[at + 2] || '1').split(',').map(Number);
  for (const mode of ['even', 'balanced', 'level']) {
    const gaps = {}; let spread = 0, partner = 0, opp = 0, runs = 0;
    for (const c of CASES) for (let seed = 1; seed <= 8; seed++) {
      const r = simulate({ ...c, seed, mode, sets });
      gaps[r.max - r.min] = (gaps[r.max - r.min] || 0) + 1;
      spread += r.avgSpread; runs++;
      if (c.n >= 14) { partner = Math.max(partner, r.maxPartner); opp = Math.max(opp, r.maxOpp); }
    }
    console.log(process.argv.slice(at + 1).join(' '), mode, 'chênh set', JSON.stringify(gaps), 'chênh trình', (spread / runs).toFixed(2), 'chung đội', partner, 'đối đầu', opp);
  }
} else if (process.argv.includes('--report')) {
  for (const mode of ['even', 'balanced', 'level'])
    for (const c of CASES) for (const seed of [1, 2, 3])
      console.log(mode, JSON.stringify({ ...c, seed }), JSON.stringify(simulate({ ...c, seed, mode })));
} else {
  // 8 mức trình như mặc định của app; độ chênh tính theo số trận
  for (const k of [1, 2]) test(`trận ${k} set: chênh không quá 2 trận, cặp đồng đội ít lặp`, () => {
    for (const c of CASES) for (let seed = 1; seed <= 8; seed++) {
      const r = simulate({ ...c, seed, sets: [k] });
      assert.ok(r.max - r.min <= 2 * k, JSON.stringify({ c, seed, r }));
      if (c.n >= 14) assert.ok(r.maxPartner <= 2, JSON.stringify({ c, seed, r }));
    }
  });

  const mk = (levels) => ({
    players: levels.map((level, i) => ({ id: 'p' + i, name: 'P' + i, level, status: 'here', since: 0, offset: 0, adjust: 0 })),
    matches: []
  });
  const done = (a, b) => ({ courtId: 1, a, b, sets: 1, start: 0, end: 0 });

  test('ưu tiên 4 người cùng trình', () => {
    const [r] = S.suggest(mk([0, 4, 0, 4, 0, 4, 0]), { now: 0 });
    assert.deepEqual([...r.a, ...r.b].sort(), ['p0', 'p2', 'p4', 'p6']);
  });
  test('chỉ có 4 người thì đổi cách chia đội', () => {
    const s = mk([2, 2, 2, 2]);
    s.matches.push(done(['p0', 'p1'], ['p2', 'p3']));
    const [r] = S.suggest(s, { now: 0 });
    assert.ok(!r.a.includes('p0') || !r.a.includes('p1'));
  });
  test('dưới 4 người hoặc đang nghỉ thì không gợi ý', () => {
    const s = mk([1, 1, 1, 1]);
    s.players[0].status = 'rest';
    assert.deepEqual(S.suggest(s, { now: 0 }), []);
    assert.deepEqual(S.suggestMany(s, ['any', 'any'], { now: 0 }), [null, null]);
  });
  test('người đến muộn vào ngang nhịp chung, chế độ đánh bù thì được ưu tiên', () => {
    const s = mk([1, 1, 1, 1]);
    for (let i = 0; i < 4; i++) s.matches.push(done(['p0', 'p1'], ['p2', 'p3']));
    s.players.push({ id: 'new', name: 'N', level: 1, status: 'here', since: 0, offset: 0, adjust: 0 });
    assert.equal(S.joinOffset(s, 'new'), 4);
    s.players[4].offset = 4;
    const st = S.computeStats(s);
    assert.equal(S.loadOf(s.players[4], st, false), 4);
    assert.equal(S.loadOf(s.players[4], st, true), 0);
  });
  test('gợi ý đúng loại trận: đôi nam, đôi nữ, nam nữ', () => {
    const s = mk([1, 5, 2, 6, 3, 4, 2, 5, 1, 3, 4, 2]);
    s.players.forEach((p, i) => { p.gender = i === 11 ? null : i % 2 ? 'f' : 'm'; });
    const g = id => s.players.find(p => p.id === id).gender;
    const sexes = r => [r.a, r.b].map(t => t.map(g).sort().join('')).join(' ');
    const want = { men: 'mm mm', women: 'ff ff', mixed: 'fm fm' };
    for (const kind of Object.keys(want)) {
      const list = S.suggest(s, { now: 0, kind });
      assert.ok(list.length > 1);
      for (const r of list) assert.equal(sexes(r), want[kind]);
    }
    // 6 nam, 5 nữ, 1 chưa rõ: xếp cả ba sân, sân "tất cả" không giành người của sân có yêu cầu
    const plans = S.suggestMany(s, ['any', 'women', 'men'], { now: 0 });
    assert.equal(sexes(plans[1]), 'ff ff');
    assert.equal(sexes(plans[2]), 'mm mm');
    assert.equal(new Set(plans.flatMap(r => [...r.a, ...r.b])).size, 12);
    assert.deepEqual(S.suggestMany(s, ['women', 'women'], { now: 0 }).map(Boolean), [true, false]);
  });
  test('trận đang đánh không cộng set và người đó không bị xếp lại', () => {
    const s = mk([1, 1, 1, 1, 1, 1, 1, 1]);
    s.matches.push({ courtId: 1, a: ['p0', 'p1'], b: ['p2', 'p3'], sets: 1, start: 0, end: null });
    assert.equal(S.computeStats(s).byId.p0.sets, 0);
    const [r] = S.suggest(s, { now: 0 });
    assert.deepEqual([...r.a, ...r.b].sort(), ['p4', 'p5', 'p6', 'p7']);
  });
}
