/**
 * Xếp sân cầu lông - phần chạy trong Google Sheet.
 * Cách cài: xem HUONG-DAN.md.
 *
 * Dữ liệu gốc nằm ở tab ẩn "_dulieu". Ba tab còn lại để người đọc xem, và nhập thêm người:
 *  - "Buổi này": gõ tên ở dòng trống đầu tiên để đăng ký trước. Sửa được cột Tên, Giới tính, Trình.
 *  - "Người đã lưu": gõ tên ở dòng trống đầu tiên để lưu sẵn. Sửa được cột Giới tính, Trình.
 *  - "Trận": chỉ để xem.
 *
 * @OnlyCurrentDoc  (chỉ xin quyền trên đúng bảng tính này)
 */
const T_SESSION = 'Buổi này';
const T_ROSTER = 'Người đã lưu';
const T_MATCHES = 'Trận';
const T_DATA = '_dulieu';
const COLLECTIONS = ['courts', 'players', 'matches', 'drafts', 'roster', 'settings'];
const DEFAULT_LEVELS = ['Mới chơi', 'Yếu', 'TB yếu', 'TB-', 'TB', 'TB+', 'Khá', 'Giỏi'];
const HEAD_SESSION = ['Tên', 'Giới tính', 'Trình', 'Trạng thái', 'Số set', 'Chuyển khoản', 'Mã (đừng sửa)'];
const HEAD_ROSTER = ['Tên', 'Giới tính', 'Trình', 'Đi gần nhất'];
const HEAD_MATCHES = ['Sân', 'Đội 1', 'Đội 2', 'Số set', 'Bắt đầu', 'Kết thúc'];
const CHUNK = 40000;

function doGet() {
  return ContentService.createTextOutput('Đã cài xong. Chép đường link này và dán vào app Xếp sân cầu lông.');
}

function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    out = handle_(req.rev, Array.isArray(req.changes) ? req.changes : []);
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Có người gõ thẳng vào Sheet: lần đồng bộ tới sẽ đọc lại. */
function onEdit() {
  PropertiesService.getScriptProperties().setProperty('dirty', '1');
}

function handle_(clientRev, changes) {
  const props = PropertiesService.getScriptProperties();
  const p = props.getProperties();
  const rev = Number(p.rev || 0);
  const now = Date.now();
  const checkSheet = p.dirty === '1' || now - Number(p.checked || 0) > 60000;
  if (!changes.length && !checkSheet && rev > 0 && clientRev === rev) return { ok: true, rev: rev };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let cur = Number(props.getProperty('rev') || 0);
    const doc = readDoc_(ss);
    let changed = cur === 0;
    // Sắp ghi đè các tab thì luôn đọc lại trước, vì onEdit có thể chưa kịp chạy cho tên vừa gõ
    if (checkSheet || changes.length) {
      props.setProperty('dirty', '0');
      if (readEdits_(ss, doc)) changed = true;
      props.setProperty('checked', String(now));
    }
    const rejected = applyChanges_(doc, changes);
    if (changes.length > rejected.length) changed = true;
    if (changed) {
      cur++;
      writeDoc_(ss, doc);
      props.setProperty('rev', String(cur));
      render_(ss, doc);
    }
    SpreadsheetApp.flush();
    const res = { ok: true, rev: cur, rejected: rejected };
    if (changes.length || clientRev !== cur) res.doc = doc;
    return res;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Dữ liệu gốc ---------- */
function sheet_(ss, name, head) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (head) {
      sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else sh.hideSheet();
  }
  return sh;
}

function readDoc_(ss) {
  const sh = sheet_(ss, T_DATA);
  const n = sh.getLastRow();
  const text = n ? sh.getRange(1, 1, n, 1).getValues().map(function (r) { return String(r[0]).slice(1); }).join('') : '';
  const doc = text ? JSON.parse(text) : {};
  COLLECTIONS.forEach(function (c) { if (!Array.isArray(doc[c])) doc[c] = []; });
  return doc;
}

/** Mỗi ô chứa tối đa 50.000 ký tự nên phải cắt đoạn; ký tự "#" đầu ô để Sheet luôn hiểu là chữ. */
function writeDoc_(ss, doc) {
  const sh = sheet_(ss, T_DATA);
  const text = JSON.stringify(doc);
  const rows = [];
  for (let i = 0; i < text.length; i += CHUNK) rows.push(['#' + text.slice(i, i + CHUNK)]);
  const old = sh.getLastRow();
  sh.getRange(1, 1, rows.length, 1).setValues(rows);
  if (old > rows.length) sh.getRange(rows.length + 1, 1, old - rows.length, 1).clearContent();
}

/** Áp thay đổi của một host. Trả về những thay đổi bị từ chối vì host khác đã làm trước. */
function applyChanges_(doc, changes) {
  const rejected = [];
  const find = function (c, id) { return doc[c].filter(function (r) { return r.id === id; })[0]; };
  const active = function () { return doc.matches.filter(function (m) { return m.end == null; }); };
  const people = function (m) { return (m.a || []).concat(m.b || []); };
  // Xoá trận trước tiên, xoá người và sân sau cùng, để không vướng nhau
  const order = function (ch) { return !ch.del ? 1 : ch.c === 'matches' ? 0 : ch.c === 'players' || ch.c === 'courts' ? 2 : 1; };
  changes = changes.filter(function (ch) { return ch && COLLECTIONS.indexOf(ch.c) >= 0 && ch.id != null; });
  changes = [0, 1, 2].reduce(function (all, n) { return all.concat(changes.filter(function (ch) { return order(ch) === n; })); }, []);
  const leaving = changes.filter(function (ch) { return ch.del && ch.c === 'players'; }).map(function (ch) { return ch.id; });

  changes.forEach(function (ch) {
    const cur = find(ch.c, ch.id);
    let why = '';
    if (ch.del) {
      if (ch.c === 'players' && doc.matches.some(function (m) { return people(m).indexOf(ch.id) >= 0; })) why = 'used';
      if (ch.c === 'courts' && active().some(function (m) { return m.courtId === ch.id; })) why = 'used';
    } else if (ch.c === 'matches' && (cur || ch.add)) {
      const m = Object.assign({}, cur || {}, ch.set);
      const ids = people(m);
      if (ids.some(function (id) { return !find('players', id); })) why = 'gone';
      else if (m.end == null) {
        const others = active().filter(function (x) { return x.id !== ch.id; });
        if (!find('courts', m.courtId)) why = 'gone';
        else if (others.some(function (x) { return x.courtId === m.courtId; })) why = 'court';
        else if (others.some(function (x) { return people(x).some(function (id) { return ids.indexOf(id) >= 0; }); })) why = 'player';
      }
    } else if (ch.c === 'players' && ch.add && !cur && ch.set && doc.players.some(function (p) { return leaving.indexOf(p.id) < 0 && key_(p.name) === key_(ch.set.name); })) {
      why = 'name';
    }
    if (why) { rejected.push({ c: ch.c, id: ch.id, why: why }); return; }
    if (ch.del) doc[ch.c] = doc[ch.c].filter(function (r) { return r.id !== ch.id; });
    else if (cur) Object.assign(cur, ch.set);
    else if (ch.add) doc[ch.c].push(Object.assign({ id: ch.id }, ch.set));
  });
  return rejected;
}

/* ---------- Đọc những gì người dùng gõ thẳng vào Sheet ---------- */
function key_(name) { return String(name == null ? '' : name).normalize('NFC').trim().toLowerCase(); }
function levels_(doc) {
  const s = doc.settings[0];
  return s && Array.isArray(s.levels) && s.levels.length ? s.levels : DEFAULT_LEVELS;
}
function gender_(v) { const k = key_(v); return k === 'nam' ? 'm' : k === 'nữ' ? 'f' : null; }
function level_(doc, v) {
  const k = key_(v), ls = levels_(doc);
  for (let i = 0; i < ls.length; i++) if (key_(ls[i]) === k) return i;
  return null;
}
function rows_(ss, name, width) {
  const sh = ss.getSheetByName(name);
  const n = sh ? sh.getLastRow() : 0;
  return n > 1 ? sh.getRange(2, 1, n - 1, width).getValues() : [];
}

function readEdits_(ss, doc) {
  let changed = false;
  const saved = function (k) { return doc.roster.filter(function (r) { return r.id === k; })[0]; };
  const mid = Math.floor((levels_(doc).length - 1) / 2);
  const set = function (rec, field, value) {
    if (rec && value != null && rec[field] !== value) { rec[field] = value; changed = true; }
  };

  rows_(ss, T_ROSTER, 3).forEach(function (r) {
    const name = String(r[0]).trim(), k = key_(name);
    if (!k) return;
    const rec = saved(k);
    if (rec) { set(rec, 'gender', gender_(r[1])); set(rec, 'level', level_(doc, r[2])); return; }
    const lv = level_(doc, r[2]);
    doc.roster.push({ id: k, name: name, gender: gender_(r[1]), level: lv == null ? mid : lv, last: 0 });
    changed = true;
  });

  rows_(ss, T_SESSION, 7).forEach(function (r) {
    const name = String(r[0]).trim(), k = key_(name), id = String(r[6]).trim();
    const taken = function (skip) { return doc.players.some(function (p) { return p.id !== skip && key_(p.name) === k; }); };
    if (id) {
      const p = doc.players.filter(function (x) { return x.id === id; })[0];
      if (!p) return;                       // người này vừa bị xoá trong app
      const rec = saved(key_(p.name));
      if (k && name !== p.name && !taken(id)) {
        if (rec) {
          doc.roster = doc.roster.filter(function (x) { return x === rec || x.id !== k; });
          rec.id = k; rec.name = name;
        }
        p.name = name; changed = true;
      }
      const g = gender_(r[1]), lv = level_(doc, r[2]);
      // Chỉ sửa danh sách đã lưu khi ô ở tab này thật sự được sửa
      if (g && g !== p.gender) { set(p, 'gender', g); set(rec, 'gender', g); }
      if (lv != null && lv !== p.level) { set(p, 'level', lv); set(rec, 'level', lv); }
      return;
    }
    if (!k || taken('')) return;
    let rec = saved(k);
    const g = gender_(r[1]), lv = level_(doc, r[2]);
    if (!rec) {
      rec = { id: k, name: name, gender: g, level: lv == null ? mid : lv, last: 0 };
      doc.roster.push(rec);
    }
    doc.players.push({
      id: 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 9), name: name,
      gender: g || rec.gender || null, level: lv == null ? rec.level : lv,
      status: 'rest', came: false, since: Date.now(), offset: 0, adjust: 0, paidAt: null
    });
    changed = true;
  });
  return changed;
}

/* ---------- Ghi ra các tab để xem ---------- */
/** Dấu nháy đầu để tên như "=A1" hay "-" không bị hiểu thành công thức hoặc số. */
function text_(v) { const s = String(v == null ? '' : v); return /^[=+\-@'\d]/.test(s) ? "'" + s : s; }

function table_(ss, name, head, rows) {
  const sh = sheet_(ss, name, head);
  const old = sh.getLastRow() - 1;
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  if (rows.length) sh.getRange(2, 1, rows.length, head.length).setValues(rows);
  if (old > rows.length) sh.getRange(rows.length + 2, 1, old - rows.length, head.length).clearContent();
}

/** Danh sách chọn cho cột Giới tính và Trình, để Sheet không tự điền "TB" thành "TB-". Chỉ đặt lại khi các mức trình đổi. */
function choices_(ss, ls) {
  const props = PropertiesService.getScriptProperties();
  const key = JSON.stringify(ls);
  if (props.getProperty('choices') === key) return;
  const rule = function (list) { return SpreadsheetApp.newDataValidation().requireValueInList(list, true).setAllowInvalid(true).build(); };
  [T_SESSION, T_ROSTER].forEach(function (name) {
    const sh = ss.getSheetByName(name);
    sh.getRange(2, 2, 500, 1).setDataValidation(rule(['Nam', 'Nữ']));
    sh.getRange(2, 3, 500, 1).setDataValidation(rule(ls));
  });
  props.setProperty('choices', key);
}

function render_(ss, doc) {
  const ls = levels_(doc);
  const tz = ss.getSpreadsheetTimeZone();
  const when = function (t, f) { return t ? "'" + Utilities.formatDate(new Date(t), tz, f) : ''; };
  const sex = function (g) { return g === 'm' ? 'Nam' : g === 'f' ? 'Nữ' : ''; };
  const names = {}, courts = {}, sets = {}, playing = {};
  doc.players.forEach(function (p) { names[p.id] = p.name; sets[p.id] = Number(p.adjust) || 0; });
  doc.courts.forEach(function (c) { courts[c.id] = c.name; });
  doc.matches.forEach(function (m) {
    m.a.concat(m.b).forEach(function (id) { if (m.end == null) playing[id] = true; else sets[id] += m.sets; });
  });
  const status = function (p) {
    if (playing[p.id]) return 'Đang đánh';
    if (p.status === 'here') return 'Đang chờ';
    if (p.status === 'left') return 'Đã về';
    return p.came ? 'Tạm nghỉ' : 'Chưa tới';
  };
  table_(ss, T_SESSION, HEAD_SESSION, doc.players.map(function (p) {
    return [text_(p.name), sex(p.gender), text_(ls[p.level]), status(p), sets[p.id],
      p.paidAt ? 'Đã CK ' + Utilities.formatDate(new Date(p.paidAt), tz, 'HH:mm') : '', text_(p.id)];
  }));
  table_(ss, T_ROSTER, HEAD_ROSTER, doc.roster.map(function (r) {
    return [text_(r.name), sex(r.gender), text_(ls[r.level]), when(r.last, 'dd/MM/yyyy')];
  }));
  const team = function (t) { return text_(t.map(function (id) { return names[id] || '?'; }).join(' + ')); };
  table_(ss, T_MATCHES, HEAD_MATCHES, doc.matches.map(function (m) {
    return [text_(courts[m.courtId] || m.courtName), team(m.a), team(m.b), m.sets, when(m.start, 'HH:mm'), m.end == null ? 'Đang đánh' : when(m.end, 'HH:mm')];
  }));
  choices_(ss, ls);
}
