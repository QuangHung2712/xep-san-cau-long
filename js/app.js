(function () {
  'use strict';
  const S = window.Scheduler, D = window.Doc;
  const KEY = 'xepsan.v1';
  const DEFAULT_LEVELS = ['Mới chơi', 'Yếu', 'TB yếu', 'TB-', 'TB', 'TB+', 'Khá', 'Giỏi'];
  const MODES = {
    balanced: ['Cân bằng', 'Đều set trước, sau đó tới cùng trình và ít lặp cặp.'],
    even: ['Đều set tối đa', 'Chấp nhận chênh trình nhiều hơn để ai cũng đánh như nhau.'],
    level: ['Cùng trình tối đa', 'Trận hợp trình hơn, số set có thể chênh nhau nhiều hơn.']
  };
  const KINDS = { any: 'Tất cả', men: 'Đôi nam', women: 'Đôi nữ', mixed: 'Nam nữ' };
  const GENDERS = { m: 'Nam', f: 'Nữ' };
  const $ = id => document.getElementById(id);
  const dlg = $('dlg');
  const uid = () => Math.random().toString(36).slice(2, 10);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const keyOf = name => String(name).normalize('NFC').trim().toLowerCase();
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // addAs: thêm người vào nhóm đăng ký trước ('reg') hay đã tới ('here'); null = tự chọn theo buổi
  const blank = () => ({
    addAs: null,
    levels: [...DEFAULT_LEVELS], mode: 'balanced', catchUp: false, sort: 'sets',
    courts: [{ id: uid(), name: 'Sân 1', kind: 'any' }, { id: uid(), name: 'Sân 2', kind: 'any' }],
    players: [], matches: [], drafts: {},
    roster: []   // người đã từng nhập, giữ qua các buổi: { name, gender, level, last }
  });

  /* Kiểm tra dữ liệu đọc từ bộ nhớ hoặc file sao lưu; trả về null nếu không dùng được. */
  function normalize(raw) {
    if (!raw || !Array.isArray(raw.players) || !Array.isArray(raw.matches) || !Array.isArray(raw.courts)) return null;
    const s = blank();
    const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
    if (Array.isArray(raw.levels) && raw.levels.length) s.levels = raw.levels.map(String);
    if (Object.hasOwn(MODES, raw.mode)) s.mode = raw.mode;
    s.catchUp = !!raw.catchUp;
    if (['sets', 'wait', 'level', 'name'].includes(raw.sort)) s.sort = raw.sort;
    if (['reg', 'here'].includes(raw.addAs)) s.addAs = raw.addAs;
    s.courts = raw.courts.filter(c => c && c.id).map(c => ({ id: String(c.id), name: String(c.name || 'Sân'), kind: Object.hasOwn(KINDS, c.kind) ? c.kind : 'any' }));
    s.players = raw.players.filter(p => p && p.id && p.name).map(p => ({
      id: String(p.id), name: String(p.name), gender: Object.hasOwn(GENDERS, p.gender) ? p.gender : null, level: clamp(Math.round(num(p.level)), 0, s.levels.length - 1),
      status: ['here', 'rest', 'left'].includes(p.status) ? p.status : 'here',
      since: num(p.since), offset: num(p.offset), adjust: num(p.adjust),
      came: typeof p.came === 'boolean' ? p.came : p.status === 'here',   // đã tới buổi này
      paidAt: Number.isFinite(p.paidAt) ? p.paidAt : null   // lúc host xác nhận đã chuyển khoản
    }));
    // Dữ liệu cũ chưa có danh sách đã lưu: lấy từ người đang có trong buổi
    const seen = new Set();
    s.roster = (Array.isArray(raw.roster) ? raw.roster : s.players.map(p => ({ ...p, last: p.since })))
      .filter(r => r && r.name && !seen.has(keyOf(r.name)) && seen.add(keyOf(r.name)))
      .map(r => ({ name: String(r.name), gender: Object.hasOwn(GENDERS, r.gender) ? r.gender : null,
        level: clamp(Math.round(num(r.level)), 0, s.levels.length - 1), last: num(r.last) }));
    const known = new Set(s.players.map(p => p.id));
    const four = m => m && [m.a, m.b].every(t => Array.isArray(t) && t.length === 2);
    s.matches = raw.matches.filter(m => four(m) && [...m.a, ...m.b].every(id => known.has(id)) && new Set([...m.a, ...m.b]).size === 4)
      .map(m => ({ id: String(m.id || uid()), courtId: String(m.courtId), courtName: String(m.courtName || ''), a: m.a, b: m.b,
        sets: Math.max(1, Math.round(num(m.sets, 1))), start: num(m.start), end: m.end == null ? null : num(m.end) }));
    for (const c of s.courts) {
      const d = raw.drafts && raw.drafts[c.id];
      if (four(d)) s.drafts[c.id] = { a: d.a.map(x => (known.has(x) ? x : null)), b: d.b.map(x => (known.has(x) ? x : null)) };
    }
    return s;
  }

  function load() {
    try { return normalize(JSON.parse(localStorage.getItem(KEY))) || blank(); } catch { return blank(); }
  }
  let state = load();
  const undoStack = [];   // mỗi phần tử là các thay đổi để quay ngược một thao tác của máy này

  /* Phần của state được dùng chung giữa các host (không gồm cách sắp xếp riêng của từng máy). */
  const toDoc = s => D.clone({
    courts: s.courts, players: s.players, matches: s.matches,
    drafts: Object.entries(s.drafts).map(([id, d]) => ({ id, a: d.a, b: d.b })),
    roster: s.roster.map(r => ({ id: keyOf(r.name), ...r })),
    settings: [{ id: 'main', levels: s.levels, mode: s.mode, catchUp: s.catchUp }]
  });
  const fromDoc = doc => normalize({
    ...(doc.settings[0] || {}), sort: state.sort, addAs: state.addAs,
    courts: doc.courts, players: doc.players, matches: doc.matches, roster: doc.roster,
    drafts: Object.fromEntries(doc.drafts.map(d => [d.id, d]))
  });

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch { toast('Trình duyệt không cho lưu dữ liệu. Hãy xuất file sao lưu trong Cài đặt.'); }
  }
  function commit(fn) {
    const before = toDoc(state);
    fn();
    cleanDrafts();
    const back = D.diff(toDoc(state), before);
    if (back.length) undoStack.push(back);
    if (undoStack.length > 50) undoStack.shift();
    save();
    render();
    syncSoon();
  }
  let toastTimer;
  function toast(text) {
    $('toast').textContent = text;
    // Mở lại mỗi lần để thông báo nằm trên cả hộp thoại đang mở
    if ($('toast').matches(':popover-open')) $('toast').hidePopover();
    $('toast').showPopover();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').hidePopover(), 3500);
  }

  /* ---------- Google Sheet ---------- */
  const CLOUD_KEY = 'xepsan.cloud';
  const POLL = 6000, RETRY = 8000;
  // cloud = { url, rev, base }: base là bản dữ liệu lần cuối giống với trên Sheet
  const loadCloud = () => {
    try { const c = JSON.parse(localStorage.getItem(CLOUD_KEY)); return c && validUrl(c.url) && c.base ? c : null; } catch { return null; }
  };
  function validUrl(u) {
    try {
      const x = new URL(u, location.href);
      return (x.origin === 'https://script.google.com' && /^\/(a\/)?macros\/.+\/exec$/.test(x.pathname)) || (x.origin === location.origin && x.pathname === '/exec');
    } catch { return false; }
  }
  // Link gắn sẵn trong js/config.js: mở trang là tự nối, máy nào cũng dùng chung một Sheet
  const HOME = validUrl(window.SHEET_URL) && window.SHEET_URL ? window.SHEET_URL : '';
  let cloud = loadCloud(), syncing = false, syncTimer, syncError = '', lastSync = 0;
  const pending = () => (cloud ? D.diff(cloud.base, toDoc(state)) : []);
  function saveCloud() {
    try { if (cloud) localStorage.setItem(CLOUD_KEY, JSON.stringify(cloud)); else localStorage.removeItem(CLOUD_KEY); } catch { /* đã báo ở save() */ }
  }

  async function call(url, body) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 30000);
    try {
      // Không đặt Content-Type để trình duyệt gửi thẳng, Apps Script không trả lời yêu cầu dò trước (preflight)
      const res = await fetch(url, { method: 'POST', body: JSON.stringify(body), signal: stop.signal });
      const text = await res.text();
      let out;
      try { out = JSON.parse(text); } catch { throw new Error('Link này không trả lời đúng. Kiểm tra lại mục "Ai có quyền truy cập" khi triển khai.'); }
      if (!out.ok) throw new Error('Google Sheet báo lỗi: ' + out.error);
      return out;
    } catch (e) {
      if (e.name === 'AbortError' || e instanceof TypeError) throw new Error('Không kết nối được tới Google Sheet.');
      throw e;
    } finally { clearTimeout(timer); }
  }

  function syncSoon(ms = 300) {
    if (!cloud) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(sync, ms);
    drawCloud();
  }
  async function sync() {
    if (!cloud || syncing) return;
    syncing = true;
    const link = cloud, sent = toDoc(state);
    const changes = D.diff(link.base, sent);
    drawCloud();
    try {
      const res = await call(link.url, { rev: link.rev, changes });
      if (cloud !== link) return;                       // vừa ngắt hoặc đổi Sheet
      if (res.doc) receive(res.doc, sent);
      link.rev = res.rev;
      saveCloud();
      syncError = ''; lastSync = Date.now();
      const why = (res.rejected || []).map(r => r.why);
      if (why.length) toast(why.includes('court') ? 'Sân này vừa được host khác bắt đầu trận.'
        : why.includes('player') ? 'Có người trong trận này vừa được host khác xếp vào sân.'
        : why.includes('name') ? 'Host khác vừa thêm người cùng tên, đã bỏ bản trùng.'
        : 'Host khác vừa sửa mục này, đã lấy lại bản mới nhất.');
    } catch (e) {
      if (cloud === link) syncError = e.message;
    } finally {
      syncing = false;
      if (cloud) syncSoon(syncError ? RETRY : pending().length ? 300 : POLL);
      if (document.hidden && !pending().length) clearTimeout(syncTimer);
      drawCloud();
    }
  }
  /* Lấy bản trên Sheet, rồi áp lại những gì vừa bấm trong lúc chờ. */
  function receive(doc, sent) {
    const old = toDoc(state), late = D.diff(sent, old);
    cloud.base = toDoc(fromDoc(D.clone(doc)));
    state = fromDoc(D.apply(D.clone(cloud.base), late));
    cleanDrafts();
    save();
    if (D.diff(old, toDoc(state)).length) { render(); if ($('r-list') && dlg.open) drawRoster(); }
  }
  function drawCloud() {
    const n = pending().length;
    const mode = !cloud ? 'none' : syncError ? 'bad' : syncing && n ? 'busy' : 'ok';
    $('cloud').dataset.mode = mode;
    $('cloud').title = { none: 'Dùng chung qua Google Sheet', bad: 'Mất kết nối Google Sheet', busy: 'Đang gửi lên Google Sheet', ok: 'Đã nối Google Sheet' }[mode];
    $('offline').hidden = mode !== 'bad';
    if (mode === 'bad') $('offline').textContent = syncError + (n ? ' Thay đổi của bạn vẫn được giữ và sẽ gửi khi có mạng.' : ' Đang thử lại.');
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncSoon(0); });
  addEventListener('online', () => syncSoon(0));

  /* first: bản trên Sheet ở lần nối đầu tiên */
  function attach(url, first) {
    // Sheet chưa có buổi nào mà máy này đang có: đưa buổi của máy này lên
    const isNew = !first.doc.settings.length || (url === HOME && !first.doc.players.length && state.players.length > 0);
    if (!isNew) {
      // Sheet đã có dữ liệu: dùng bản đó, chỉ góp thêm người đã lưu của máy này
      const mine = state.roster;
      state = fromDoc(D.clone(first.doc));
      cloud = { url, rev: first.rev, base: toDoc(state) };
      state.roster.push(...mine.filter(r => !saved(r.name)).map(r => ({ ...r, level: Math.min(r.level, state.levels.length - 1) })));
    } else {
      // Sheet trống: đưa dữ liệu máy này lên, bỏ người đã được gõ sẵn trên Sheet
      const there = new Set(state.players.map(p => keyOf(p.name)));
      const base = D.clone(first.doc);
      state.players.push(...base.players.filter(p => !there.has(keyOf(p.name))));
      state.roster.push(...base.roster.filter(r => !saved(r.name)));
      state = fromDoc(toDoc(state));
      cloud = { url, rev: first.rev, base };
    }
    undoStack.length = 0; syncError = '';
    save(); saveCloud(); render(); syncSoon(0);
    toast(isNew ? 'Đã nối. Dữ liệu của máy này đang được đưa lên Google Sheet.' : 'Đã nối và lấy dữ liệu từ Google Sheet.');
  }
  /* Tự nối tới Sheet gắn sẵn. Chỉ hỏi khi cả máy này và Sheet đều đang có người. */
  async function autoConnect() {
    if (!HOME || (cloud && cloud.url === HOME)) return;
    try {
      const first = await call(HOME, { rev: -1, changes: [] });
      if (cloud && cloud.url === HOME) return;
      if (dlg.open) return setTimeout(autoConnect, 2000);      // đang nhập dở, đợi đóng hộp thoại
      if (first.doc.players.length && state.players.length) {
        joining = { url: HOME, first };
        confirmDialog('Dùng dữ liệu trên Google Sheet?', `Máy này đang có ${state.players.length} người trong buổi, Google Sheet cũng đang có ${first.doc.players.length} người. Nếu đồng ý, buổi trên máy này được thay bằng buổi trên Sheet. Nếu cần giữ lại, hãy bấm Không rồi Xuất file trong Cài đặt.`, 'use-sheet', 'Dùng dữ liệu trên Sheet');
      } else attach(HOME, first);
    } catch (e) {
      $('offline').hidden = false;
      $('offline').textContent = e.message + ' Đang thử lại, dữ liệu tạm lưu trên máy này.';
      setTimeout(autoConnect, RETRY);
    }
  }
  const inviteLink = () => location.href.split('#')[0] + '#sheet=' + encodeURIComponent(cloud.url);
  function cloudDialog(url = '') {
    if (HOME && !url) {
      const n = pending().length, on = cloud && cloud.url === HOME;
      openDialog('Google Sheet', `<div class="stack"><p style="margin:0">${syncError ? esc(syncError) : on ? 'Đang tự lưu lên Google Sheet.' : 'Chưa nối được, tải lại trang để thử lại.'} ${n ? 'Còn thay đổi chưa gửi.' : on && lastSync ? 'Cập nhật lúc ' + clock(lastSync) + '.' : ''}</p>
        ${on ? '<div class="row"><button class="primary" data-act="sync-now">Cập nhật ngay</button></div>' : ''}</div>`);
      return;
    }
    if (!cloud || url) {
      openDialog('Dùng chung qua Google Sheet', `<form data-form="cloud"><p style="margin:0">Nhiều host cùng quản lý một buổi, ai sửa thì máy khác tự cập nhật sau vài giây.</p>
        <label>Link của Google Sheet<input id="cloud-url" type="url" value="${esc(url)}" placeholder="https://script.google.com/macros/s/.../exec" required></label>
        <p class="soft" style="margin:0">Đây là link lấy khi triển khai Apps Script (kết thúc bằng /exec), không phải link mở bảng tính. Host khác thì chỉ cần mở link mời.</p>
        <button class="primary">Kết nối</button></form>`);
      return;
    }
    const n = pending().length;
    openDialog('Google Sheet', `<div class="stack"><p style="margin:0">${syncError ? esc(syncError) : 'Đang dùng chung.'} ${n ? 'Còn thay đổi chưa gửi.' : lastSync ? 'Cập nhật lúc ' + clock(lastSync) + '.' : ''}</p>
      <label>Link mời host khác<input id="invite" readonly value="${esc(inviteLink())}"></label>
      <p class="soft" style="margin:0">Ai có link này đều xem và sửa được, chỉ gửi cho host.</p>
      <div class="row"><button class="primary" data-act="copy-invite">Chép link mời</button><button data-act="sync-now">Cập nhật ngay</button><button class="ghost danger" data-act="detach">Ngắt kết nối</button></div></div>`);
  }

  /* ---------- Truy vấn ---------- */
  const player = id => state.players.find(p => p.id === id);
  const court = id => state.courts.find(c => c.id === id);
  const active = courtId => state.matches.find(m => m.courtId === courtId && m.end == null);
  const levelName = p => state.levels[p.level];
  const about = p => (p.gender ? GENDERS[p.gender] + ', ' : '') + levelName(p);
  const saved = name => state.roster.find(r => keyOf(r.name) === keyOf(name));
  const kindOf = courtId => court(courtId).kind || 'any';
  const drafted = exceptCourt => Object.entries(state.drafts)
    .filter(([c]) => c !== exceptCourt).flatMap(([, d]) => [...d.a, ...d.b]).filter(Boolean);
  const opts = exclude => ({ now: Date.now(), mode: state.mode, catchUp: state.catchUp, levelCount: state.levels.length, exclude });

  function cleanDrafts() {
    const st = S.computeStats(state);
    const ok = id => { const p = id && player(id); return p && p.status === 'here' && !st.byId[id].playing ? id : null; };
    for (const c of Object.keys(state.drafts)) {
      const d = state.drafts[c];
      if (!court(c) || active(c)) { delete state.drafts[c]; continue; }
      d.a = d.a.map(ok); d.b = d.b.map(ok);
    }
  }
  const mins = t => Math.max(0, Math.floor((Date.now() - t) / 60000));
  const ago = (t, pre) => `<span data-since="${Number(t)}" data-pre="${pre}">${pre} ${mins(t)} phút</span>`;
  const clock = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

  /* ---------- Hiển thị ---------- */
  const ICONS = {
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
  };
  const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

  function slotsHtml(courtId, t, st) {
    const one = (side, i) => {
      const p = t[side][i] && player(t[side][i]);
      const data = `data-act="slot" data-id="${esc(courtId)}" data-side="${side}" data-i="${i}"`;
      return p
        ? `<button class="slot" ${data} title="Đổi người"><b>${esc(p.name)}</b><small>${esc(about(p))}, ${st.byId[p.id].sets} set</small></button>`
        : `<button class="slot none" ${data}>Chọn người</button>`;
    };
    return `<div class="mat">${one('a', 0)}${one('a', 1)}${one('b', 0)}${one('b', 1)}</div>`;
  }

  /* Chỉ nêu điều host cần để ý; trận hợp lý thì không ghi gì. */
  function notesFor(d, st, waiting, kind) {
    const ids = [...d.a, ...d.b];
    if (ids.some(x => !x)) return '';
    const out = [];
    if (!S.fits(kind, d.a.map(player), d.b.map(player))) out.push(`<li class="w">Đội hình này không đúng ${KINDS[kind].toLowerCase()}</li>`);
    for (const t of [d.a, d.b]) {
      const n = S.partnerCount(st, t[0], t[1]);
      if (n) out.push(`<li class="w">${esc(player(t[0]).name)} và ${esc(player(t[1]).name)} đã chung đội ${n} lần</li>`);
    }
    const ps = ids.map(player).sort((x, y) => x.level - y.level);
    const gap = ps[3].level - ps[0].level;
    if (gap >= 2) out.push(`<li class="w">Chênh ${gap} bậc trình (${esc(levelName(ps[0]))} tới ${esc(levelName(ps[3]))})</li>`);
    if (out.length && waiting <= 4 && state.matches.some(m => m.end == null)) out.push('<li>Đợi sân khác xong rồi gợi ý lại sẽ dễ trộn người hơn.</li>');
    return out.length ? `<ul class="notes">${out.join('')}</ul>` : '';
  }

  const stepper = m => `<div class="step"><button type="button" data-act="sets" data-id="${esc(m.id)}" data-d="-1" aria-label="Bớt 1 set" ${m.sets <= 1 ? 'disabled' : ''}>−</button><span>${m.sets} set</span><button type="button" data-act="sets" data-id="${esc(m.id)}" data-d="1" aria-label="Thêm 1 set">+</button></div>`;

  function courtHtml(c, st, waiting) {
    const m = active(c.id);
    const d = state.drafts[c.id];
    const id = `data-id="${esc(c.id)}"`;
    const kinds = `<div class="seg" role="group" aria-label="Loại trận ở ${esc(c.name)}">${Object.entries(KINDS).map(([k, t]) => `<button data-act="kind" ${id} data-v="${k}" aria-pressed="${k === kindOf(c.id)}">${t}</button>`).join('')}</div>`;
    let status = 'Trống', tool = '', body;
    if (m) {
      status = ago(m.start, 'Đang đánh');
      tool = `<button class="icon" data-act="more" ${id} aria-label="Tuỳ chọn khác cho ${esc(c.name)}">${icon('more')}</button>`;
      body = `${slotsHtml(c.id, m, st)}<div class="actions">${stepper(m)}<button class="primary" data-act="finish" ${id}>Kết thúc</button></div>`;
    } else if (d) {
      status = 'Xem trước';
      tool = `<button class="icon" data-act="drop" ${id} aria-label="Bỏ trận xem trước ở ${esc(c.name)}">${icon('close')}</button>`;
      body = `${[...d.a, ...d.b].every(Boolean) ? kinds : ''}<div class="draft">${slotsHtml(c.id, d, st)}</div>${notesFor(d, st, waiting, kindOf(c.id))}
        <div class="actions"><button data-act="next" ${id}>Gợi ý khác</button><button class="primary" data-act="start" ${id} ${[...d.a, ...d.b].every(Boolean) ? '' : 'disabled'}>Bắt đầu</button></div>`;
    } else {
      body = `${kinds}<div class="actions"><button class="ghost" data-act="manual" ${id}>Tự xếp</button><button class="primary" data-act="suggest" ${id}>Gợi ý trận</button></div>`;
    }
    return `<article class="card court"><div class="court-head"><b>${esc(c.name)}</b><span class="soft">${status}</span>${tool}</div>${body}</article>`;
  }

  function renderCourts(st) {
    if (!state.players.length) {
      $('courts').innerHTML = `<div class="card empty"><h2>Thêm người chơi để bắt đầu</h2>
        <p>Dán danh sách tên kèm trình, app sẽ gợi ý ai vào sân.</p>
        <div class="row"><button class="primary" data-act="add">Thêm người chơi</button></div></div>`;
      return;
    }
    const waiting = state.players.filter(p => p.status === 'here' && !st.byId[p.id].playing).length;
    const idle = state.courts.filter(c => !active(c.id) && !state.drafts[c.id]).length;
    $('courts').innerHTML = `<div class="bar"><h2>Sân</h2>${idle > 1 ? `<button class="ghost" data-act="all">Xếp cả ${idle} sân trống</button>` : ''}</div>
      <div class="court-list">${state.courts.map(c => courtHtml(c, st, waiting)).join('')}</div>
      <button class="addcourt" data-act="addcourt">Thêm sân</button>`;
  }

  function sorted(st) {
    const by = {
      sets: (x, y) => S.loadOf(x, st, state.catchUp) - S.loadOf(y, st, state.catchUp) || st.byId[x.id].waitFrom - st.byId[y.id].waitFrom,
      wait: (x, y) => st.byId[x.id].waitFrom - st.byId[y.id].waitFrom,
      level: (x, y) => y.level - x.level,
      name: () => 0
    }[state.sort];
    return [...state.players].sort((x, y) => by(x, y) || x.name.localeCompare(y.name, 'vi'));
  }

  function renderPlayers(st) {
    const inDraft = new Set(drafted());
    const sorts = { sets: 'Ít set trước', wait: 'Chờ lâu trước', level: 'Trình cao trước', name: 'Theo tên' };
    const groupOf = p => (st.byId[p.id].playing ? 'play' : p.status === 'rest' && !p.came ? 'absent' : p.status);
    const note = p => {
      if (st.byId[p.id].playing) {
        const m = state.matches.find(x => x.end == null && [...x.a, ...x.b].includes(p.id));
        return ', ' + esc((court(m.courtId) || { name: m.courtName }).name) + (p.status === 'here' ? '' : ', nghỉ sau trận này');
      }
      if (p.status !== 'here') return '';
      return ', ' + (inDraft.has(p.id) ? 'sắp vào sân' : ago(st.byId[p.id].waitFrom, 'chờ'));
    };
    const line = p => `<button class="line" data-act="player" data-id="${esc(p.id)}"><span><b>${esc(p.name)}</b><span class="meta">${esc(about(p))}${note(p)}</span></span><span class="num">${st.byId[p.id].sets} <small>set</small></span></button>`;
    const all = sorted(st);
    const groups = [['absent', 'Chưa tới'], ['here', 'Đang chờ'], ['play', 'Đang đánh'], ['rest', 'Tạm nghỉ'], ['left', 'Đã về']].map(([k, title]) => {
      const ps = all.filter(p => groupOf(p) === k);
      if (!ps.length) return '';
      if (k === 'absent') {
        return `<h3>${title} (${ps.length}), tick khi họ đến</h3><ul class="card">${ps.map(p => `<li class="arrive"><button class="icon" data-act="status" data-id="${esc(p.id)}" data-v="here" aria-label="Đã tới: ${esc(p.name)}"><span class="tick">${icon('check')}</span></button>
          <button class="line" data-act="player" data-id="${esc(p.id)}"><span><b>${esc(p.name)}</b><span class="meta">${esc(about(p))}</span></span></button></li>`).join('')}</ul>`;
      }
      return `<h3>${title} (${ps.length})</h3><ul class="card">${ps.map(p => k !== 'here' && k !== 'play'
        ? `<li class="off">${line(p)}<button class="ghost" data-act="status" data-id="${esc(p.id)}" data-v="here" aria-label="Vào lại: ${esc(p.name)}">Vào lại</button></li>`
        : `<li>${line(p)}</li>`).join('')}</ul>`;
    }).join('');
    const unset = all.filter(p => !p.gender).length;
    $('players').innerHTML = `<div class="bar"><h2>Người chơi</h2><button class="primary" data-act="add">Thêm người</button></div>` +
      (unset ? `<button class="hint" data-act="genders">${unset} người chưa chọn nam/nữ <b>Chọn ngay</b></button>` : '') +
      (all.length ? `<select id="sort" class="sort" aria-label="Sắp xếp">${Object.entries(sorts).map(([k, v]) => `<option value="${k}" ${k === state.sort ? 'selected' : ''}>${v}</option>`).join('')}</select><div class="groups">${groups}</div>`
        : '<p class="soft">Chưa có ai trong danh sách.</p>');
  }

  /* Người phải trả tiền: đã tới buổi này, kể cả khi đang nghỉ hoặc đã về. */
  const payers = st => state.players.filter(p => p.paidAt || p.came || st.byId[p.id].sets > 0 || st.byId[p.id].playing);

  function renderPay(st) {
    const all = payers(st).sort((x, y) => x.name.localeCompare(y.name, 'vi'));
    const owe = all.filter(p => !p.paidAt), paid = all.filter(p => p.paidAt);
    const row = p => `<li><button class="line check-line" data-act="paid" data-id="${esc(p.id)}" aria-pressed="${!!p.paidAt}"><span class="tick">${icon('check')}</span>
      <span><b>${esc(p.name)}</b><span class="meta">${st.byId[p.id].sets} set${p.status === 'left' ? ', đã về' : ''}${p.paidAt ? ', đã CK lúc ' + clock(p.paidAt) : ''}</span></span></button></li>`;
    $('pay').innerHTML = `<div class="bar"><h2>Thu tiền</h2><span class="soft">${paid.length}/${all.length} đã CK</span></div>` +
      (!all.length ? '<p class="soft">Chưa có ai cần thu tiền.</p>'
        : `<div class="progress" aria-hidden="true"><i style="width:${paid.length / all.length * 100}%"></i></div>` +
          (owe.length ? `<h3>Chưa chuyển khoản (${owe.length})</h3><ul class="card">${owe.map(row).join('')}</ul>` : '<p><b>Mọi người đã chuyển khoản đủ.</b></p>') +
          (paid.length ? `<h3>Đã chuyển khoản (${paid.length})</h3><ul class="card">${paid.map(row).join('')}</ul>` : ''));
  }

  const teamText = t => t.map(id => esc(player(id).name)).join(' + ');
  function renderHistory() {
    const done = state.matches.filter(m => m.end != null).sort((x, y) => y.end - x.end);
    $('history').innerHTML = `<div class="bar"><h2>Lịch sử</h2><span class="soft">${done.length} trận</span></div>` +
      (done.length ? `<ul class="card">${done.map(m => `<li><button class="line" data-act="match" data-id="${esc(m.id)}"><span><b>${teamText(m.a)}</b><br><b>${teamText(m.b)}</b>
        <span class="meta">${esc((court(m.courtId) || { name: m.courtName }).name)}, ${clock(m.start)} đến ${clock(m.end)}</span></span><span class="num">${m.sets} <small>set</small></span></button></li>`).join('')}</ul>`
        : '<p class="soft">Trận đã kết thúc sẽ hiện ở đây.</p>');
  }
  function matchDialog(id) {
    const m = state.matches.find(x => x.id === id);
    openDialog('Sửa trận', `<div class="stack"><p style="margin:0"><b>${teamText(m.a)}</b> gặp <b>${teamText(m.b)}</b></p>
      <div class="row">${stepper(m)}<button class="ghost danger" data-act="delmatch" data-id="${esc(id)}">Xoá trận</button></div></div>`);
  }

  function renderSummary(st) {
    const here = state.players.filter(p => p.status === 'here');
    if (!state.players.length) { $('summary').textContent = ''; return; }
    const total = state.players.length, came = state.players.filter(p => p.came).length;
    const sets = here.length ? here.map(p => st.byId[p.id].sets) : [0];
    const lo = Math.min(...sets), hi = Math.max(...sets);
    $('summary').innerHTML = (came < total ? `<span><b>${came}/${total}</b>đã tới</span>` : `<span><b>${here.length}</b>có mặt</span>`) + `<span><b>${here.filter(p => !st.byId[p.id].playing).length}</b>đang chờ</span><span><b>${lo === hi ? lo : lo + '–' + hi}</b>set mỗi người</span>`;
  }

  function render() {
    const el = document.activeElement;
    const key = el && el.dataset && el.dataset.act && !dlg.contains(el) ? { ...el.dataset } : null;
    const st = S.computeStats(state);
    renderSummary(st); renderCourts(st); renderPlayers(st); renderPay(st); renderHistory();
    $('undo').disabled = !undoStack.length;
    for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', b.dataset.id === document.body.dataset.tab);
    if (key) {
      const same = [...document.querySelectorAll(`[data-act="${key.act}"]`)].find(b => Object.keys(key).every(k => b.dataset[k] === key[k]));
      if (same) same.focus({ preventScroll: true });
    }
  }

  /* ---------- Hộp thoại ---------- */
  function openDialog(title, html, cls = '') {
    dlg.className = cls;
    dlg.innerHTML = `<div class="dlg-head"><h2 id="dlg-title">${esc(title)}</h2><button class="icon" data-act="close" aria-label="Đóng">${icon('close')}</button></div>${html}`;
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  }
  const levelOptions = sel => state.levels.map((l, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');

  function confirmDialog(title, text, act, label) {
    openDialog(title, `<div class="stack"><p style="margin:0">${esc(text)}</p><div class="row"><button class="primary" data-act="${act}">${esc(label)}</button><button data-act="close">Không</button></div></div>`);
  }

  function newDialog(text = '') {
    openDialog('Nhập người mới', `<form data-form="add"><div id="r-as">${asSwitch()}</div>
      <label>Mỗi dòng một người, có thể kèm nam/nữ và trình<textarea id="add-names" rows="7" placeholder="Minh - nam - TB\nLan - nữ - TB yếu\nHoà" required>${esc(text)}</textarea></label>
      <label>Nam/nữ cho dòng không ghi rõ<select id="add-gender"><option value="">Để chọn sau</option><option value="m">Nam</option><option value="f">Nữ</option></select></label>
      <label>Trình cho dòng không ghi rõ<select id="add-level">${levelOptions(Math.floor((state.levels.length - 1) / 2))}</select></label>
      <p class="soft" style="margin:0">Các mức trình: ${esc(state.levels.join(', '))}. Đổi tên các mức trong Cài đặt. Người nhập ở đây được lưu lại để lần sau chỉ cần chọn.</p>
      <button class="primary">Thêm vào danh sách</button></form>`);
    $('add-names').focus();
  }

  /* "1. Minh - nam - TB+" -> { name: 'Minh', gender: 'm', level: 5 }
   * Nam/nữ phải đứng sau dấu gạch, phẩy hoặc ngoặc, để "Hoài Nam" vẫn là tên. */
  function parseLine(line) {
    let sex = null;
    const takeSex = t => t.replace(/^(.*\S)\s*(?:[-–,:;]\s*|\(\s*)(nam|nữ)\s*\)?$/i, (_, head, g) => { sex = g.toLowerCase() === 'nam' ? 'm' : 'f'; return head; });
    let text = line.trim().normalize('NFC').replace(/^\d+\s*[.)]\s*/, '').trim();
    text = takeSex(text);
    const low = text.toLowerCase();
    const labels = state.levels.map((l, i) => [l.normalize('NFC').toLowerCase(), i]).sort((x, y) => y[0].length - x[0].length);
    for (const [label, i] of labels) {
      const wrapped = low.endsWith('(' + label + ')');
      const head = text.slice(0, text.length - label.length - (wrapped ? 2 : 0));
      if ((wrapped || (low.endsWith(label) && /[\s,:;\-–]$/.test(head))) && head.replace(/[\s,:;\-–]+$/, '')) {
        const name = takeSex(head.replace(/[\s,:;\-–]+$/, ''));
        return { name, gender: sex, level: i };
      }
    }
    return { name: text.replace(/[\s,:;\-–]+$/, ''), gender: sex, level: null };
  }

  /* items: { name, gender?, level? }. Thiếu thông tin thì lấy từ danh sách đã lưu, rồi mới tới mặc định.
   * Người đang nghỉ hoặc đã về mà được chọn lại thì cho vào lại. */
  function addPlayers(items, { gender = null, level = 0 } = {}) {
    const came = addAs() === 'here';
    const byName = new Map(state.players.map(p => [keyOf(p.name), p]));
    const skipped = [], back = [], fresh = [];
    for (const x of items) {
      const k = keyOf(x.name);
      if (!k) continue;
      const p = byName.get(k);
      if (p && p !== true && came && p.status !== 'here') back.push(p.id);
      else if (p) skipped.push(x.name);
      else {
        const old = saved(x.name) || {};
        fresh.push({ name: x.name, gender: x.gender ?? old.gender ?? gender, level: x.level ?? old.level ?? level });
      }
      byName.set(k, true);
    }
    const count = fresh.length + back.length;
    if (count) commit(() => {
      const now = Date.now();
      for (const id of back) comeBack(player(id));
      const added = fresh.map(x => ({ id: uid(), ...x, status: came ? 'here' : 'rest', since: now, offset: 0, adjust: 0, came, paidAt: null }));
      if (added.length && came) {
        const base = S.joinOffset({ players: [...state.players, added[0]], matches: state.matches }, added[0].id);
        for (const p of added) p.offset = base;
      }
      state.players.push(...added);
      for (const p of [...added, ...back.map(player)]) {
        const r = saved(p.name);
        const info = { name: p.name, gender: p.gender, level: p.level, last: came ? now : r ? r.last : 0 };
        if (r) Object.assign(r, info); else state.roster.push(info);
      }
    });
    toast(`${came ? 'Đã thêm' : 'Đã đăng ký'} ${count} người.` + (skipped.length ? ` Bỏ qua người đã có trong buổi: ${skipped.join(', ')}.` : ''));
  }
  function comeBack(p) {
    p.status = 'here'; p.came = true; p.since = Date.now();
    p.offset = S.joinOffset(state, p.id);
    const r = saved(p.name);
    if (r) r.last = p.since;
  }

  /* ---------- Bảng người đã lưu ---------- */
  const addAs = () => state.addAs || (state.matches.length ? 'here' : 'reg');
  const asSwitch = () => `<div class="seg two-wide" role="group" aria-label="Thêm vào nhóm">${[['reg', 'Đăng ký trước'], ['here', 'Đã tới sân']].map(([k, t]) => `<button type="button" data-act="add-as" data-v="${k}" aria-pressed="${addAs() === k}">${t}</button>`).join('')}</div>`;
  let chosen = new Set(), removing = false;
  const available = () => {
    const here = new Set(state.players.filter(p => addAs() === 'reg' || p.status === 'here').map(p => keyOf(p.name)));
    return state.roster.filter(r => !here.has(keyOf(r.name))).sort((x, y) => x.name.localeCompare(y.name, 'vi'));
  };
  function rosterDialog() {
    chosen = new Set(); removing = false;
    if (!state.roster.length && addAs() === 'reg') return newDialog();
    openDialog('Chọn người đã lưu', `<div id="r-as">${asSwitch()}</div><div class="find"><input id="r-find" type="search" placeholder="Tìm tên" aria-label="Tìm tên" autocomplete="off">
      <button data-act="new-person">Nhập người mới</button></div><div id="r-list"></div><div class="foot" id="r-foot"></div>`, 'sheet');
    drawRoster();
  }
  const plain = t => keyOf(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
  function drawRoster() {
    const q = $('r-find').value, all = available(), list = all.filter(r => plain(r.name).includes(plain(q)));
    const day = t => new Date(t).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: '2-digit' });
    $('r-list').innerHTML = list.length ? `<ul class="card">${list.map(r => {
      const k = esc(keyOf(r.name)), info = `<span><b>${esc(r.name)}</b><span class="meta">${esc(about(r))}${r.last ? ', đi ' + day(r.last) : ''}</span></span>`;
      return removing
        ? `<li class="off"><div class="line">${info}</div><button class="ghost danger" data-act="forget" data-name="${k}" aria-label="Xoá ${esc(r.name)}">Xoá</button></li>`
        : `<li><button class="line check-line" data-act="choose" data-name="${k}" aria-pressed="${chosen.has(keyOf(r.name))}"><span class="tick">${icon('check')}</span>${info}</button></li>`;
    }).join('')}</ul>` : `<p>${q.trim() ? 'Chưa lưu ai tên này.' : !state.roster.length ? 'Chưa có ai để chọn. Bấm Nhập người mới để thêm người vừa tới, hoặc nhập trước ở Đăng ký trước.' : 'Mọi người đã lưu đều có trong buổi.'}</p>${q.trim() ? `<button data-act="new-person" data-name="${esc(q.trim())}">Nhập "${esc(q.trim())}" là người mới</button>` : ''}`;
    const every = list.length > 0 && list.every(r => chosen.has(keyOf(r.name)));
    $('r-foot').innerHTML = removing
      ? '<button class="primary" data-act="removing">Xong</button>'
      : `<button class="ghost" data-act="choose-all" ${list.length ? '' : 'disabled'}>${every ? 'Bỏ chọn' : 'Chọn hết'}</button><button class="ghost" data-act="removing">Xoá bớt</button><button class="primary" data-act="add-chosen" ${chosen.size ? '' : 'disabled'}>Thêm${chosen.size ? ' ' + chosen.size + ' người' : ''}</button>`;
  }

  function playerDialog(id) {
    const p = player(id);
    const st = S.computeStats(state);
    const others = state.players.filter(o => o.id !== id);
    const list = fn => others.map(o => [o, fn(st, id, o.id)]).filter(x => x[1]).sort((x, y) => y[1] - x[1])
      .map(([o, n]) => `${esc(o.name)} (${n})`).join(', ') || 'Chưa có';
    const used = state.matches.some(m => [...m.a, ...m.b].includes(id));
    openDialog(p.name, `<form data-form="player" data-id="${esc(id)}">
      <label>Tên<input id="p-name" value="${esc(p.name)}" required></label>
      <label>Nam/nữ<select id="p-gender"><option value="">Chưa chọn</option>${Object.entries(GENDERS).map(([k, t]) => `<option value="${k}" ${p.gender === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>Trình<select id="p-level">${levelOptions(p.level)}</select></label>
      <label>Số set đã đánh<input id="p-sets" type="number" inputmode="numeric" min="0" step="1" value="${st.byId[id].sets}" required></label>
      <button class="primary">Lưu</button></form>
      <h3>Đã chung đội</h3><p style="margin:0">${list(S.partnerCount)}</p>
      <h3>Đã đối đầu</h3><p style="margin:0">${list(S.opponentCount)}</p>
      <div class="row" style="margin-top:18px">
        ${(!p.came && p.status === 'rest' ? ['here'] : ['here', 'rest', 'left'].filter(v => v !== p.status).concat(used || p.status !== 'here' ? [] : 'absent')).map(v => `<button data-act="status" data-id="${esc(id)}" data-v="${v}">${{ here: p.came ? 'Vào lại' : 'Đã tới', rest: 'Tạm nghỉ', left: 'Đã về', absent: 'Chưa tới' }[v]}</button>`).join('')}
        ${used ? '' : `<button class="ghost danger" data-act="delplayer" data-id="${esc(id)}">Xoá khỏi buổi này</button>`}</div>`);
  }

  /* Chọn nhanh nam/nữ cho cả danh sách, người chưa chọn nằm trên. */
  let genderOrder = [];
  function genderDialog(keep) {
    if (!keep) genderOrder = [...state.players].sort((x, y) => !!x.gender - !!y.gender || x.name.localeCompare(y.name, 'vi')).map(p => p.id);
    const html = genderOrder.map(player).filter(Boolean).map(p => `<div class="g"><b>${esc(p.name)}</b><div class="seg two" role="group" aria-label="${esc(p.name)}">${Object.entries(GENDERS).map(([k, t]) =>
      `<button data-act="gender" data-id="${esc(p.id)}" data-v="${k}" aria-pressed="${p.gender === k}">${t}</button>`).join('')}</div></div>`).join('');
    const top = dlg.scrollTop;
    openDialog('Chọn nam/nữ', html + '<div class="actions"><button class="primary" data-act="close">Xong</button></div>');
    if (keep) dlg.scrollTop = top;
  }

  let target = null;
  const board = courtId => active(courtId) || state.drafts[courtId];
  function pickDialog(courtId, side, i) {
    const t = board(courtId);
    if (!t) return;
    target = { courtId, side, i };
    const st = S.computeStats(state);
    const cur = t[side][i];
    const mate = t[side][1 - i];
    const here = new Set([...t.a, ...t.b].filter(Boolean));
    const other = new Set(drafted(courtId));
    const list = sorted(st).filter(p => p.id !== cur && (here.has(p.id) || (p.status === 'here' && !st.byId[p.id].playing)))
      .sort((x, y) => here.has(x.id) - here.has(y.id) || other.has(x.id) - other.has(y.id));
    openDialog(cur ? `Đổi ${player(cur).name}` : 'Chọn người', (list.length ? list.map(p => {
      const n = mate && mate !== p.id ? S.partnerCount(st, mate, p.id) : 0;
      const where = here.has(p.id) ? 'cùng sân, đổi vị trí' : other.has(p.id) ? 'đang xếp ở sân khác' : ago(st.byId[p.id].waitFrom, 'chờ');
      return `<button class="pick" data-act="pick" data-id="${esc(p.id)}"><span><b>${esc(p.name)}</b><span class="meta">${esc(about(p))}, ${where}${n ? `, đã chung đội với ${esc(player(mate).name)} ${n} lần` : ''}</span></span><b>${st.byId[p.id].sets} set</b></button>`;
    }).join('') : '<p>Không còn ai đang chờ.</p>') +
      (cur && !active(courtId) ? '<div class="row" style="margin-top:12px"><button data-act="clear">Để trống ô này</button></div>' : ''));
  }
  function place(id) {
    const { courtId, side, i } = target;
    commit(() => {
      const t = board(courtId);
      const cur = t[side][i];
      for (const o of [t, ...Object.values(state.drafts)]) for (const s of ['a', 'b']) {
        const at = o[s].indexOf(id);
        if (at >= 0) { o[s][at] = cur; t[side][i] = id; return; }
      }
      t[side][i] = id;
    });
  }

  function settingsDialog() {
    openDialog('Cài đặt', `<form data-form="settings">
      <fieldset><legend>Cách xếp</legend>${Object.entries(MODES).map(([k, [n, d]]) => `<label class="check"><input type="radio" name="mode" value="${k}" ${k === state.mode ? 'checked' : ''}><span>${n}<span class="soft">${d}</span></span></label>`).join('')}</fieldset>
      <label class="check"><input type="checkbox" id="s-catch" ${state.catchUp ? 'checked' : ''}><span>Cho người đến muộn đánh bù<span class="soft">Tắt: họ vào lượt ngang mọi người. Bật: họ được xếp liên tục tới khi đủ số set.</span></span></label>
      <fieldset><legend>Tên sân</legend>${state.courts.map(c => `<div class="courtname"><input id="court-${esc(c.id)}" data-court="${esc(c.id)}" value="${esc(c.name)}" aria-label="Tên sân" required><button type="button" class="ghost danger" data-act="delcourt" data-id="${esc(c.id)}" ${active(c.id) || state.courts.length < 2 ? 'disabled' : ''}>Xoá</button></div>`).join('')}</fieldset>
      <label>Các mức trình, từ thấp tới cao, mỗi dòng một mức<textarea id="s-levels" rows="8" required>${esc(state.levels.join('\n'))}</textarea></label>
      <button class="primary">Lưu cài đặt</button></form>
      <h3>Dữ liệu</h3><p class="soft" style="margin:0 0 10px">${cloud ? 'Dữ liệu đang dùng chung qua Google Sheet.' : 'Dữ liệu chỉ nằm trong trình duyệt này. Xuất file nếu muốn giữ lại, hoặc nối Google Sheet để dùng chung.'}</p>
      <div class="row"><button data-act="cloud">Google Sheet</button><button data-act="export">Xuất file</button><button data-act="import">Nhập file</button><button data-act="ask-new">Buổi mới</button><button class="ghost danger" data-act="ask-wipe">Xoá tất cả</button></div>
      <input type="file" id="file" accept="application/json,.json" hidden>`);
  }

  /* ---------- Hành động ---------- */
  /* Nói rõ vì sao không gợi ý được cho một sân. */
  function none(courtId) {
    const kind = kindOf(courtId);
    const st = S.computeStats(state), taken = new Set(drafted(courtId));
    const free = state.players.filter(p => p.status === 'here' && !st.byId[p.id].playing && !taken.has(p.id));
    const m = free.filter(p => p.gender === 'm').length, f = free.filter(p => p.gender === 'f').length;
    if (kind !== 'any' && free.length >= 4 && free.some(p => !p.gender)) {
      genderDialog();
      return toast('Hãy chọn nam/nữ để app xếp đúng loại trận.');
    }
    toast({
      any: `Cần 4 người đang chờ, hiện có ${free.length}.` + (state.players.some(p => !p.came) ? ' Vào Người chơi để tick ai đã tới.' : ''),
      men: `Đôi nam cần 4 nam đang chờ, hiện có ${m}.`,
      women: `Đôi nữ cần 4 nữ đang chờ, hiện có ${f}.`,
      mixed: `Trận nam nữ cần 2 nam và 2 nữ đang chờ, hiện có ${m} nam, ${f} nữ.`
    }[kind]);
  }
  function refocus(act, name) {
    const b = [...dlg.querySelectorAll(`[data-act="${act}"]`)].find(x => !name || x.dataset.name === name);
    if (b) b.focus({ preventScroll: true });
  }
  const actions = {
    tab(d) { document.body.dataset.tab = d.id; render(); scrollTo(0, 0); },
    undo() {
      if (!undoStack.length) return;
      state = fromDoc(D.apply(toDoc(state), undoStack.pop()));
      cleanDrafts(); save(); render(); syncSoon(); toast('Đã hoàn tác.');
    },
    close() { dlg.close(); },
    add: rosterDialog,
    'add-as'(d) {
      state.addAs = d.v; save();
      // Đã tới sân luôn là danh sách để chọn, trừ khi đang gõ dở tên; Đăng ký trước mà chưa lưu ai thì về ô nhập
      if (d.v === 'here' ? $('add-names') && !$('add-names').value.trim() : $('r-list') && !state.roster.length) rosterDialog();
      $('r-as').innerHTML = asSwitch();
      if ($('r-list')) {
        const ok = new Set(available().map(r => keyOf(r.name)));
        for (const k of chosen) if (!ok.has(k)) chosen.delete(k);
        drawRoster();
      }
      const b = dlg.querySelector(`[data-act=add-as][data-v=${d.v}]`);
      if (b) b.focus({ preventScroll: true });
    },
    cloud() { cloudDialog(); },
    'sync-now'() { dlg.close(); syncSoon(0); toast('Đang cập nhật.'); },
    detach() {
      cloud = null; syncError = ''; clearTimeout(syncTimer); saveCloud(); dlg.close(); drawCloud();
      toast('Đã ngắt. Máy này giữ một bản riêng, Google Sheet không đổi.');
    },
    async 'copy-invite'() {
      const box = $('invite');
      box.select();
      let ok = false;
      try { await navigator.clipboard.writeText(box.value); ok = true; } catch { ok = document.execCommand('copy'); }
      toast(ok ? 'Đã chép link mời.' : 'Chưa chép được, hãy giữ vào ô link để chép.');
    },
    'use-sheet'() { dlg.close(); if (joining) attach(joining.url, joining.first); joining = null; },
    'new-person'(d) { newDialog(d.name ? d.name + ' - ' : ''); },
    choose(d) {
      if (!chosen.delete(d.name)) chosen.add(d.name);
      drawRoster(); refocus('choose', d.name);
    },
    'choose-all'() {
      const q = plain($('r-find').value), keys = available().filter(r => plain(r.name).includes(q)).map(r => keyOf(r.name));
      const every = keys.every(k => chosen.has(k));
      for (const k of keys) if (every) chosen.delete(k); else chosen.add(k);
      drawRoster(); refocus('choose-all');
    },
    removing() { removing = !removing; drawRoster(); refocus('removing'); },
    forget(d) {
      chosen.delete(d.name);
      commit(() => { state.roster = state.roster.filter(r => keyOf(r.name) !== d.name); });
      drawRoster(); toast('Đã xoá khỏi danh sách lưu. Bấm Hoàn tác để lấy lại.');
    },
    'add-chosen'() {
      const items = state.roster.filter(r => chosen.has(keyOf(r.name)));
      dlg.close(); addPlayers(items);
    },
    settings: settingsDialog,
    player(d) { playerDialog(d.id); },
    suggest(d) {
      const [r] = S.suggest(state, { ...opts(drafted(d.id)), kind: kindOf(d.id), limit: 1 });
      if (!r) return none(d.id);
      commit(() => { state.drafts[d.id] = { a: r.a, b: r.b }; });
    },
    next(d) {
      const cur = state.drafts[d.id];
      const sig = t => [...t.a, ...t.b].sort().join();
      const all = S.suggest(state, { ...opts(drafted(d.id)), kind: kindOf(d.id), limit: 8 });
      if (!all.length) return none(d.id);
      const at = all.findIndex(r => sig(r) === sig(cur));
      commit(() => {
        if (all.length === 1 && at === 0) {           // chỉ có đúng 4 người: đổi cách chia đội
          let t = cur;
          do { t = { a: [t.a[0], t.b[0]], b: [t.b[1], t.a[1]] }; }
          while (!S.fits(kindOf(d.id), t.a.map(player), t.b.map(player)));
          state.drafts[d.id] = t;
        } else {
          const r = all[(at + 1) % all.length];
          state.drafts[d.id] = { a: r.a, b: r.b };
        }
      });
    },
    kind(d) {
      const c = court(d.id), old = kindOf(d.id);
      if (d.v === old) return;
      if (!state.drafts[d.id]) return commit(() => { c.kind = d.v; });
      const [r] = S.suggest(state, { ...opts(drafted(d.id)), kind: d.v, limit: 1 });
      if (!r) { c.kind = d.v; none(d.id); c.kind = old; return; }   // giữ nguyên trận đang xem trước
      commit(() => { c.kind = d.v; state.drafts[d.id] = { a: r.a, b: r.b }; });
    },
    genders() { genderDialog(); },
    gender(d) {
      commit(() => {
        const p = player(d.id), r = saved(p.name);
        p.gender = d.v;
        if (r) r.gender = d.v;
      });
      genderDialog(true);
      const b = dlg.querySelector(`[data-act=gender][data-id="${d.id}"][data-v="${d.v}"]`);
      if (b) b.focus({ preventScroll: true });
    },
    all() {
      const idle = state.courts.filter(c => !active(c.id) && !state.drafts[c.id]);
      const plans = S.suggestMany(state, idle.map(c => kindOf(c.id)), opts(drafted()));
      const ok = plans.filter(Boolean).length;
      if (!ok) return none(idle[0].id);
      commit(() => {
        plans.forEach((r, i) => { if (r) state.drafts[idle[i].id] = { a: r.a, b: r.b }; });
      });
      if (ok < idle.length) toast(`Không đủ người cho ${idle.filter((_, i) => !plans[i]).map(c => c.name).join(', ')}.`);
    },
    manual(d) { commit(() => { state.drafts[d.id] = { a: [null, null], b: [null, null] }; }); },
    drop(d) { commit(() => { delete state.drafts[d.id]; }); },
    slot(d) { pickDialog(d.id, d.side, Number(d.i)); },
    pick(d) { dlg.close(); place(d.id); },
    clear() { dlg.close(); commit(() => { board(target.courtId)[target.side][target.i] = null; }); },
    start(d) {
      const t = state.drafts[d.id];
      if (!t || ![...t.a, ...t.b].every(Boolean)) return;
      commit(() => {
        state.matches.push({ id: uid(), courtId: d.id, courtName: court(d.id).name, a: t.a, b: t.b, sets: 1, start: Date.now(), end: null });
        delete state.drafts[d.id];
      });
    },
    sets(d) { commit(() => { const m = state.matches.find(x => x.id === d.id); m.sets = Math.max(1, m.sets + Number(d.d)); }); if (dlg.open) matchDialog(d.id); },
    match(d) { matchDialog(d.id); },
    more(d) {
      openDialog(court(d.id).name, `<div class="stack"><p style="margin:0">Muốn thay người giữa trận, chạm vào tên trên sân.</p><div class="row"><button class="danger" data-act="cancel" data-id="${esc(d.id)}">Huỷ trận, không tính set</button></div></div>`);
    },
    finish(d) {
      const m = active(d.id);
      if (!m) return;
      commit(() => { m.end = Date.now(); });
      toast(`${court(d.id).name} xong, đã cộng ${m.sets} set cho 4 người.`);
    },
    cancel(d) {
      dlg.close();
      commit(() => { state.matches = state.matches.filter(m => m !== active(d.id)); });
      toast('Đã huỷ trận, không tính set.');
    },
    delmatch(d) { dlg.close(); commit(() => { state.matches = state.matches.filter(m => m.id !== d.id); }); toast('Đã xoá trận và trừ lại số set.'); },
    status(d) {
      if (dlg.open) dlg.close();
      commit(() => {
        const p = player(d.id);
        if (d.v === 'here') { if (p.status !== 'here') comeBack(p); }
        else if (d.v === 'absent') { p.status = 'rest'; p.came = false; }
        else p.status = d.v;
      });
      const p = player(d.id);
      if (d.v === 'left' && !p.paidAt && payers(S.computeStats(state)).includes(p)) toast(`${p.name} chưa chuyển khoản.`);
    },
    paid(d) { commit(() => { const p = player(d.id); p.paidAt = p.paidAt ? null : Date.now(); }); },
    delplayer(d) { dlg.close(); commit(() => { state.players = state.players.filter(p => p.id !== d.id); }); },
    addcourt() { commit(() => { state.courts.push({ id: uid(), name: 'Sân ' + (state.courts.length + 1), kind: 'any' }); }); },
    delcourt(d) { commit(() => { state.courts = state.courts.filter(c => c.id !== d.id); }); settingsDialog(); },
    export() {
      const a = document.createElement('a');
      const t = new Date();
      a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
      a.download = `xep-san-${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    import() { $('file').click(); },
    'ask-new'() {
      const owe = payers(S.computeStats(state)).filter(p => !p.paidAt).length;
      confirmDialog('Bắt đầu buổi mới?', (owe ? `Còn ${owe} người chưa chuyển khoản, danh sách thu tiền sẽ bị xoá. ` : '') + 'Xoá trận và số set của buổi này. Tên, trình và nam/nữ vẫn được lưu, bạn chỉ cần chọn lại ai đăng ký.' + (cloud ? ' Áp dụng cho mọi host đang dùng chung.' : ''), 'new', 'Bắt đầu buổi mới');
    },
    'ask-wipe'() { confirmDialog('Xoá tất cả?', 'Xoá cả người chơi, trận, cài đặt và danh sách người đã lưu.' + (cloud ? ' Dữ liệu trên Google Sheet và máy của các host khác cũng bị xoá. Nếu chỉ muốn dọn máy này, hãy ngắt kết nối trước.' : ''), 'wipe', 'Xoá tất cả'); },
    new() {
      dlg.close();
      commit(() => { state.matches = []; state.drafts = {}; state.players = []; state.addAs = null; });
      document.body.dataset.tab = 'players'; render(); scrollTo(0, 0);
      if (state.roster.length) rosterDialog();
    },
    wipe() { dlg.close(); commit(() => { state = blank(); }); }
  };

  let joining = null;
  const forms = {
    async cloud(f) {
      const url = $('cloud-url').value.trim(), btn = f.querySelector('.primary');
      if (!validUrl(url)) return toast('Link chưa đúng. Link cần bắt đầu bằng script.google.com và kết thúc bằng /exec.');
      btn.disabled = true; btn.textContent = 'Đang kết nối...';
      try {
        const first = await call(url, { rev: -1, changes: [] });
        if (!btn.isConnected) return;                 // người dùng đã đóng hộp thoại
        const has = state.players.length;
        if (first.doc.settings.length && has) {
          joining = { url, first };
          confirmDialog('Dùng dữ liệu trên Google Sheet?', `Máy này đang có ${has} người trong buổi. Danh sách đó và các trận sẽ được thay bằng dữ liệu trên Sheet. Người đã lưu của máy này vẫn được góp thêm vào. Nếu cần giữ lại, hãy bấm Không rồi Xuất file trước.`, 'use-sheet', 'Dùng dữ liệu trên Sheet');
        } else { dlg.close(); attach(url, first); }
      } catch (e) {
        if (!btn.isConnected) return;
        btn.disabled = false; btn.textContent = 'Kết nối';
        // Chọn sai quyền thì Google chuyển sang trang đăng nhập, trình duyệt chỉ báo như mất mạng
        toast(e.message + (e.message.startsWith('Không kết nối') ? ' Kiểm tra mạng, và khi triển khai phải chọn "Ai có quyền truy cập" là "Bất kỳ ai".' : ''));
      }
    },
    add() {
      const base = { gender: $('add-gender').value || null, level: Number($('add-level').value) };
      const items = $('add-names').value.split(/\r?\n/).filter(l => l.trim()).map(parseLine);
      dlg.close(); addPlayers(items, base);
    },
    player(f) {
      const id = f.dataset.id, name = $('p-name').value.trim(), level = Number($('p-level').value), gender = $('p-gender').value || null, sets = Math.round(Number($('p-sets').value));
      if (!name) return;
      if (!player(id)) { dlg.close(); return toast('Người này vừa được host khác xoá khỏi buổi.'); }
      if (state.players.some(p => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) return toast('Đã có người trùng tên này.');
      dlg.close();
      commit(() => {
        const p = player(id), now = S.computeStats(state).byId[id].sets;
        const r = saved(p.name), clash = saved(name);
        if (r) {
          if (clash && clash !== r) state.roster = state.roster.filter(x => x !== clash);
          Object.assign(r, { name, level, gender });
        }
        Object.assign(p, { name, level, gender });
        if (sets === now) return;
        p.adjust += sets - now;
        // Người đến muộn đã được bù lượt: tính lại phần bù theo số set mới, tránh cộng hai lần
        const old = p.offset;
        p.offset = 0;
        p.offset = Math.min(old, S.joinOffset(state, id));
      });
    },
    settings(f) {
      const levels = [...new Set($('s-levels').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
      if (!levels.length) return toast('Cần ít nhất một mức trình.');
      const names = [...f.querySelectorAll('[data-court]')].map(i => [i.dataset.court, i.value.trim()]);
      const mode = f.querySelector('[name=mode]:checked').value, catchUp = $('s-catch').checked;
      dlg.close();
      commit(() => {
        for (const p of [...state.players, ...state.roster]) {
          const at = levels.indexOf(state.levels[p.level]);
          p.level = at >= 0 ? at : Math.min(p.level, levels.length - 1);
        }
        for (const [id, n] of names) if (n && court(id)) court(id).name = n;
        Object.assign(state, { levels, mode, catchUp });
      });
      toast('Đã lưu cài đặt.');
    }
  };

  /* Mục đang bấm có còn tồn tại không (host khác có thể vừa xoá). */
  function gone({ act, id }) {
    if (['player', 'status', 'paid', 'delplayer', 'gender'].includes(act)) return !player(id);
    if (['sets', 'match', 'delmatch'].includes(act)) return !state.matches.some(m => m.id === id);
    if (['suggest', 'manual', 'kind', 'delcourt'].includes(act)) return !court(id);
    if (['next', 'drop', 'start'].includes(act)) return !court(id) || !state.drafts[id];
    if (['finish', 'cancel', 'more'].includes(act)) return !court(id) || !active(id);
    if (act === 'slot') return !board(id);
    if (act === 'pick') return !target || !board(target.courtId) || !player(id);
    if (act === 'clear') return !target || !state.drafts[target.courtId];
    return false;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (b && !b.disabled) {
      if (gone(b.dataset)) { if (dlg.open) dlg.close(); render(); return toast('Mục này vừa được host khác thay đổi.'); }
      actions[b.dataset.act](b.dataset);
    }
    else if (e.target === dlg) {
      const r = dlg.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
    }
  });
  document.addEventListener('input', e => { if (e.target.id === 'r-find') drawRoster(); });
  document.addEventListener('submit', e => { e.preventDefault(); forms[e.target.dataset.form](e.target); });
  document.addEventListener('change', async e => {
    if (e.target.id === 'sort') { state.sort = e.target.value; save(); render(); }
    if (e.target.id === 'file' && e.target.files[0]) {
      let s = null;
      try { s = normalize(JSON.parse(await e.target.files[0].text())); } catch { /* báo lỗi bên dưới */ }
      if (!s) return toast('File này không phải bản sao lưu hợp lệ.');
      const have = new Set(s.roster.map(r => keyOf(r.name)));
      s.roster.push(...state.roster.filter(r => !have.has(keyOf(r.name))).map(r => ({ ...r, level: Math.min(r.level, s.levels.length - 1) })));
      dlg.close(); commit(() => { state = s; }); toast('Đã nhập dữ liệu.');
    }
  });
  // Mở ở hai tab: tab còn lại tự cập nhật theo
  addEventListener('storage', e => { if (e.key === KEY || e.key === CLOUD_KEY) { state = load(); cloud = loadCloud(); undoStack.length = 0; render(); drawCloud(); } });
  setInterval(() => {
    for (const el of document.querySelectorAll('[data-since]')) el.textContent = `${el.dataset.pre} ${mins(Number(el.dataset.since))} phút`;
  }, 15000);

  render();
  drawCloud();
  syncSoon(0);
  autoConnect();
  function readInvite() {
    const invite = /^#sheet=(.+)$/.exec(location.hash);
    if (!invite) return;
    history.replaceState(null, '', location.pathname + location.search);
    let url = '';
    try { url = decodeURIComponent(invite[1]); } catch { /* link hỏng */ }
    if (HOME) return;
    if (!validUrl(url)) toast('Link mời không đúng.');
    else if (!cloud || cloud.url !== url) cloudDialog(url);
  }
  addEventListener('hashchange', readInvite);
  readInvite();
})();
