// Giả lập phần Google Apps Script mà Code.gs dùng, để chạy thử trên máy không cần Google.
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

module.exports = function createSheetApp() {
  const sheets = new Map(), props = {};
  const makeSheet = name => {
    const cells = [];
    const sh = {
      name, cells, hidden: false,
      getLastRow() { for (let r = cells.length; r > 0; r--) if ((cells[r - 1] || []).some(v => v !== '' && v != null)) return r; return 0; },
      hideSheet() { sh.hidden = true; }, setFrozenRows() {},
      getRange(r, c, h, w) {
        if (h < 1 || w < 1) throw new Error('Vùng ô không hợp lệ');
        const range = {
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => (cells[r - 1 + i] || [])[c - 1 + j] ?? '')),
          setValues(v) {
            if (v.length !== h || v.some(x => x.length !== w)) throw new Error('Sai kích thước vùng ô');
            v.forEach((row, i) => row.forEach((x, j) => {
              if (x === undefined) throw new Error('Giá trị undefined');
              if (typeof x === 'string' && x.length > 50000) throw new Error('Ô quá 50000 ký tự');
              if (typeof x === 'string' && /^=/.test(x)) x = '#CÔNG THỨC';
              (cells[r - 1 + i] ||= [])[c - 1 + j] = typeof x === 'string' && x[0] === "'" ? x.slice(1) : x;
            }));
            return range;
          },
          clearContent() { for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (cells[r - 1 + i]) cells[r - 1 + i][c - 1 + j] = ''; return range; },
          setFontWeight: () => range,
          setDataValidation(rule) { (sh.rules ||= {})[c] = rule; return range; }
        };
        return range;
      }
    };
    return sh;
  };
  const ss = {
    getSheetByName: n => sheets.get(n) || null,
    insertSheet(n) { const s = makeSheet(n); sheets.set(n, s); return s; },
    getSpreadsheetTimeZone: () => 'Asia/Ho_Chi_Minh'
  };
  const store = {
    getProperties: () => ({ ...props }), getProperty: k => props[k] ?? null,
    setProperty(k, v) { props[k] = String(v); }
  };
  const output = text => ({ text, setMimeType() { return this; } });
  const ctx = vm.createContext({
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush() {},
      newDataValidation() { const r = { requireValueInList(l) { r.list = [...l]; return r; }, setAllowInvalid: () => r, build: () => r }; return r; }
    },
    PropertiesService: { getScriptProperties: () => store },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { createTextOutput: output, MimeType: { JSON: 'json' } },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz, f) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map(x => [x.type, x.value]));
        return f.replace('dd', p.day).replace('MM', p.month).replace('yyyy', p.year).replace('HH', p.hour).replace('mm', p.minute);
      }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../google-sheet/Code.gs'), 'utf8'), ctx);
  return {
    post: body => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text),
    choices: (name, col) => sheets.get(name).rules?.[col]?.list,
    table: name => { const s = sheets.get(name); return s ? s.cells.slice(0, s.getLastRow()).map(r => [...r]) : null; },
    /* Người dùng gõ tay vào Sheet */
    type(name, row, col, value, { trigger = true } = {}) { ((sheets.get(name).cells[row - 1] ||= []))[col - 1] = value; if (trigger) ctx.onEdit(); }
  };
};
