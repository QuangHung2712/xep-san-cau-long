const test = require('node:test');
const assert = require('node:assert');
const Doc = require('../js/doc.js');
const createSheetApp = require('./gas-mock.js');

const P = (id, name, more = {}) => ({ id, name, gender: 'm', level: 4, status: 'here', came: true, since: 1, offset: 0, adjust: 0, paidAt: null, ...more });
function seed(n = 8) {
  const doc = Doc.empty();
  doc.courts = [{ id: 'c1', name: 'Sân 1', kind: 'any' }, { id: 'c2', name: 'Sân 2', kind: 'any' }];
  doc.players = Array.from({ length: n }, (_, i) => P('p' + i, 'Người ' + i));
  doc.settings = [{ id: 'main', levels: ['Yếu', 'TB-', 'TB', 'TB+', 'Khá'], mode: 'balanced', catchUp: false }];
  return doc;
}
const match = (id, courtId, ids, end = null) => ({ c: 'matches', id, add: true, set: { courtId, courtName: '', a: ids.slice(0, 2), b: ids.slice(2), sets: 1, start: 5, end } });
function started(n) {
  const app = createSheetApp();
  const r = app.post({ rev: 0, changes: Doc.diff(Doc.empty(), seed(n)) });
  assert.ok(r.ok, r.error);
  return { app, rev: r.rev, doc: r.doc };
}

test('diff rồi apply ra đúng bản mới, và áp ngược lại được', () => {
  const a = seed(), b = Doc.clone(a);
  b.players[0].paidAt = 9; b.players.splice(2, 1); b.matches.push({ id: 'm', a: [], b: [], end: null }); b.players.push(P('x', 'Mới'));
  assert.deepEqual(Doc.apply(Doc.clone(a), Doc.diff(a, b)), b);
  const back = Doc.apply(Doc.clone(b), Doc.diff(b, a));
  assert.deepEqual(Doc.diff(back, a), []);
});

test('hai host sửa cùng một người, khác trường, giữ được cả hai', () => {
  const { app, rev } = started();
  app.post({ rev, changes: [{ c: 'players', id: 'p1', set: { paidAt: 77 } }] });
  const r = app.post({ rev, changes: [{ c: 'players', id: 'p1', set: { status: 'left' } }] });
  const p = r.doc.players.find(x => x.id === 'p1');
  assert.equal(p.paidAt, 77); assert.equal(p.status, 'left');
});

test('hai host cùng bắt đầu một sân hoặc cùng dùng một người: người sau bị từ chối', () => {
  const { app, rev } = started(12);
  assert.deepEqual(app.post({ rev, changes: [match('m1', 'c1', ['p0', 'p1', 'p2', 'p3'])] }).rejected, []);
  assert.equal(app.post({ rev, changes: [match('m2', 'c1', ['p4', 'p5', 'p6', 'p7'])] }).rejected[0].why, 'court');
  const r = app.post({ rev, changes: [match('m3', 'c2', ['p3', 'p5', 'p6', 'p7'])] });
  assert.equal(r.rejected[0].why, 'player');
  assert.equal(r.doc.matches.length, 1);
  // gửi lại do mất mạng thì không bị coi là trùng
  assert.deepEqual(app.post({ rev, changes: [match('m1', 'c1', ['p0', 'p1', 'p2', 'p3'])] }).rejected, []);
});

test('không xoá người đang có trận; buổi mới xoá hết một lần thì được', () => {
  const { app, rev } = started();
  const r = app.post({ rev, changes: [match('m1', 'c1', ['p0', 'p1', 'p2', 'p3'], 9)] });
  assert.equal(app.post({ rev: r.rev, changes: [{ c: 'players', id: 'p0', del: true }] }).rejected[0].why, 'used');
  const clean = Doc.clone(r.doc); clean.players = []; clean.matches = [];
  const n = app.post({ rev: r.rev, changes: Doc.diff(r.doc, clean) });
  assert.deepEqual(n.rejected, []);
  assert.equal(n.doc.players.length, 0);
  assert.equal(app.table('Buổi này').length, 1);
});

test('không có gì mới thì chỉ trả về số phiên bản', () => {
  const { app, rev } = started();
  assert.deepEqual(app.post({ rev, changes: [] }).doc, undefined);
  assert.ok(app.post({ rev: rev - 1, changes: [] }).doc);
});

test('gõ thẳng vào Sheet: thêm người đăng ký, sửa trình, không đụng tới người khác', () => {
  const { app, rev } = started(2);
  app.type('Buổi này', 4, 1, 'Lan'); app.type('Buổi này', 4, 2, 'Nữ'); app.type('Buổi này', 4, 3, 'tb+');
  app.type('Buổi này', 2, 3, 'Yếu');
  app.type('Người đã lưu', 2, 1, 'Khách quen');
  const r = app.post({ rev, changes: [] });
  const lan = r.doc.players.find(p => p.name === 'Lan');
  assert.deepEqual([lan.gender, lan.level, lan.status, lan.came], ['f', 3, 'rest', false]);
  assert.equal(r.doc.players[0].level, 0);
  assert.equal(r.doc.players[1].level, 4);
  assert.deepEqual(r.doc.roster.map(x => x.name).sort(), ['Khách quen', 'Lan']);
  assert.equal(app.table('Buổi này')[3][3], 'Chưa tới');
  // lần đọc sau không thêm trùng
  app.type('Buổi này', 4, 3, 'Khá');
  const again = app.post({ rev: r.rev, changes: [] });
  assert.equal(again.doc.players.length, 3);
  assert.equal(again.doc.players[2].level, 4);
});

test('tên vừa gõ không bị ghi đè khi host khác bấm đúng lúc onEdit chưa chạy', () => {
  const { app, rev } = started(2);
  app.type('Buổi này', 4, 1, 'Vừa Gõ', { trigger: false });
  const r = app.post({ rev, changes: [{ c: 'players', id: 'p0', set: { paidAt: 5 } }] });
  assert.ok(r.doc.players.some(p => p.name === 'Vừa Gõ'));
  assert.equal(app.table('Buổi này')[3][0], 'Vừa Gõ');
});

test('sửa trình ở tab Người đã lưu không bị tab Buổi này ghi ngược lại', () => {
  const { app, rev } = started(1);
  app.type('Người đã lưu', 2, 1, 'Người 0'); app.type('Người đã lưu', 2, 3, 'Yếu');
  const r = app.post({ rev, changes: [] });
  assert.equal(r.doc.roster[0].level, 0);
  app.type('Người đã lưu', 2, 3, 'TB');
  const n = app.post({ rev: r.rev, changes: [] });
  assert.equal(n.doc.roster[0].level, 2);
  assert.equal(n.doc.players[0].level, 4);
});

test('gõ tên vào Sheet trước khi host nào kết nối', () => {
  const app = createSheetApp();
  const r0 = app.post({ rev: 0, changes: [] });
  assert.ok(r0.doc); assert.equal(r0.doc.settings.length, 0);
  app.type('Buổi này', 2, 1, 'Minh');
  assert.equal(app.post({ rev: r0.rev, changes: [] }).doc.players[0].name, 'Minh');
});

test('tên giống công thức vẫn là chữ, dữ liệu lớn được cắt đoạn', () => {
  const { app, rev } = started(1);
  const changes = [{ c: 'players', id: 'f', add: true, set: P('f', '=1+1') }];
  for (let i = 0; i < 700; i++) changes.push({ c: 'roster', id: 'r' + i, add: true, set: { name: 'R' + i, gender: null, level: 1, last: 0, note: 'x'.repeat(60) } });
  const r = app.post({ rev, changes });
  assert.ok(r.ok, r.error);
  assert.equal(app.table('Buổi này')[2][0], '=1+1');
  assert.ok(app.table('_dulieu').length > 1);
  assert.equal(app.post({ rev: 0, changes: [] }).doc.roster.length, 700);
});

test('dữ liệu gửi lên bị hỏng thì báo lỗi, không làm mất dữ liệu cũ', () => {
  const { app } = started();
  assert.equal(app.post('không phải json').ok, false);
  assert.equal(app.post({ rev: 0, changes: [null, { c: 'linh tinh', id: 1, del: true }] }).doc.players.length, 8);
});

test('cột Giới tính và Trình có danh sách chọn, đổi theo các mức trình', () => {
  const { app, rev } = started(1);
  assert.deepEqual(app.choices('Buổi này', 2), ['Nam', 'Nữ']);
  assert.deepEqual(app.choices('Buổi này', 3), ['Yếu', 'TB-', 'TB', 'TB+', 'Khá']);
  // tiêu đề không được bắt đầu bằng "Nam", nếu không Sheet tự điền "Nam" thành tiêu đề
  assert.equal(app.table('Buổi này')[0][1], 'Giới tính');
  app.post({ rev, changes: [{ c: 'settings', id: 'main', set: { levels: ['A', 'B', 'C', 'D', 'E'] } }] });
  assert.deepEqual(app.choices('Người đã lưu', 3), ['A', 'B', 'C', 'D', 'E']);
});
