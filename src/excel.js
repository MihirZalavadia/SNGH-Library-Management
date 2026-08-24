// Excel import/export — ExcelJS. Imports are forgiving: flexible headers
// (English or Gujarati), blank cells keep existing values, upsert by key.
'use strict';

const ExcelJS = require('exceljs');
const { db, today, nowISO, addDays, tx } = require('./db');

const SCHOOL = 'Smt. Sarojini Naidu Girls High School, Rajkot';
const BRAND = 'FFA61E4D'; // berry
const HEAD_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };

// ---------------- shared helpers ----------------
function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9઀-૿ऀ-ॿ]/g, '');
}
function cellToStr(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map(r => r.text).join('').trim();
    if (v.result !== undefined) return cellToStr(v.result);
    if (v.text !== undefined) return String(v.text).trim();
    if (v.error !== undefined) return '';
    return String(v).trim();
  }
  if (typeof v === 'number') {
    return Number.isInteger(v) ? String(v) : String(v);
  }
  return String(v).trim();
}
function toPrice(s) {
  if (s === '' || s == null) return null;
  const n = parseFloat(String(s).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}
function toYear(s) {
  const n = parseInt(String(s).replace(/\D/g, ''), 10);
  return n >= 1000 && n <= 2200 ? n : null;
}
function normAcc(s) {
  let v = String(s ?? '').trim();
  if (/^\d+\.0+$/.test(v)) v = v.replace(/\.0+$/, '');
  return v;
}
function toDate(s) {
  const v = String(s ?? '').trim();
  if (!v) return '';
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; // dd/mm/yyyy
  return null; // invalid
}
const GU_SCRIPT = /[઀-૿ऀ-ॿ]/;

function styleHeader(ws) {
  const row = ws.getRow(1);
  row.eachCell(c => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
    c.font = HEAD_FONT;
    c.alignment = { vertical: 'middle' };
  });
  row.height = 22;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columns.length } };
}

async function wbBuffer(wb) {
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------------- header maps ----------------
const BOOK_ALIASES = {
  acc_no: ['accno', 'accessionno', 'accessionnumber', 'bookno', 'booknumber', 'acc', 'પુસ્તકક્રમાંક', 'ક્રમાંક'],
  title_gu: ['titlegujarati', 'titleguj', 'gujaratititle', 'titlegu', 'bookname gujarati', 'booknamegujarati', 'પુસ્તકનુંનામ', 'namegujarati', 'gujaratiname', 'ગુજરાતીનામ'],
  title_en: ['titleenglish', 'englishtitle', 'titleen', 'booknameenglish', 'nameenglish', 'englishname'],
  title_any: ['title', 'bookname', 'name'],
  author: ['author', 'writer', 'લેખક'],
  publisher: ['publisher', 'publication', 'પ્રકાશક'],
  category: ['category', 'subject', 'section', 'વિભાગ', 'વિષય'],
  price: ['price', 'cost', 'rate', 'amount', 'કિંમત', 'પુસ્તકનીકિંમત'],
  year: ['year', 'વર્ષ'],
  remarks: ['remarks', 'remark', 'note', 'notes', 'નોંધ'],
  status: ['status', 'સ્થિતિ'],
};
const MEMBER_ALIASES = {
  member_no: ['memberid', 'memberno', 'membernumber', 'id', 'grno', 'grnumber', 'gr', 'સભ્યનંબર', 'નંબર'],
  name: ['name', 'membername', 'studentname', 'નામ', 'સભ્યનુંનામ'],
  type: ['type', 'membertype', 'role', 'પ્રકાર'],
  class: ['class', 'std', 'standard', 'classdept', 'department', 'ધોરણ', 'વર્ગ'],
  roll: ['roll', 'rollno', 'rollnumber', 'રોલનંબર'],
  phone: ['phone', 'mobile', 'contact', 'phoneno', 'mobileno', 'ફોન', 'મોબાઈલ'],
  active: ['active', 'status', 'સ્થિતિ'],
};
const ISSUE_ALIASES = {
  acc_no: BOOK_ALIASES.acc_no.concat(['accno']),
  member_no: MEMBER_ALIASES.member_no,
  issue_date: ['issuedate', 'dateofissue', 'આપ્યાતારીખ', 'issuedon'],
  due_date: ['duedate', 'returnby', 'પરતતારીખ', 'due'],
  return_date: ['returndate', 'dateofreturn', 'returnedon', 'actualreturndate'],
};

function mapHeaders(ws, aliases) {
  const map = {}; // colNumber -> field
  const row = ws.getRow(1);
  row.eachCell({ includeEmpty: false }, (cell, col) => {
    const h = norm(cellToStr(cell.value));
    if (!h) return;
    for (const [field, list] of Object.entries(aliases)) {
      if (list.includes(h) || norm(field) === h) { map[col] = field; return; }
    }
  });
  return map;
}
function rowToObj(row, map) {
  const obj = {};
  for (const [col, field] of Object.entries(map)) {
    const val = cellToStr(row.getCell(Number(col)).value);
    if (val !== '') obj[field] = val;
  }
  return obj;
}

// ---------------- exports ----------------
const BOOK_COLS = [
  { header: 'Acc No', key: 'acc_no', width: 10 },
  { header: 'Title (Gujarati)', key: 'title_gu', width: 38 },
  { header: 'Title (English)', key: 'title_en', width: 32 },
  { header: 'Author', key: 'author', width: 24 },
  { header: 'Publisher', key: 'publisher', width: 24 },
  { header: 'Category', key: 'category', width: 18 },
  { header: 'Price', key: 'price', width: 10 },
  { header: 'Year', key: 'year', width: 8 },
  { header: 'Status', key: 'status', width: 12 },
  { header: 'Issued To', key: 'issued_to', width: 26 },
  { header: 'Due Date', key: 'due_date', width: 12 },
  { header: 'Remarks', key: 'remarks', width: 24 },
];
const MEMBER_COLS = [
  { header: 'Member ID', key: 'member_no', width: 12 },
  { header: 'Name', key: 'name', width: 30 },
  { header: 'Type', key: 'type', width: 12 },
  { header: 'Class', key: 'class', width: 10 },
  { header: 'Roll No', key: 'roll', width: 10 },
  { header: 'Phone', key: 'phone', width: 16 },
  { header: 'Books Borrowed', key: 'borrowed', width: 15 },
  { header: 'Status', key: 'active', width: 10 },
];
const ISSUE_COLS = [
  { header: 'Acc No', key: 'acc_no', width: 10 },
  { header: 'Book Title', key: 'title', width: 40 },
  { header: 'Member ID', key: 'member_no', width: 12 },
  { header: 'Member Name', key: 'member_name', width: 28 },
  { header: 'Class', key: 'class', width: 10 },
  { header: 'Issue Date', key: 'issue_date', width: 12 },
  { header: 'Due Date', key: 'due_date', width: 12 },
  { header: 'Return Date', key: 'return_date', width: 12 },
  { header: 'Status', key: 'status', width: 11 },
  { header: 'Issued By', key: 'issued_by', width: 14 },
];

async function addBooksSheet(wb) {
  const ws = wb.addWorksheet('Books');
  ws.columns = BOOK_COLS;
  const rows = await db.prepare(`
    SELECT b.*, m.name AS member_name, m.member_no AS mno, i.due_date AS dd
    FROM books b
    LEFT JOIN issues i ON i.book_id = b.id AND i.return_date IS NULL
    LEFT JOIN members m ON m.id = i.member_id
    ORDER BY CAST(b.acc_no AS INTEGER), b.acc_no`).all();
  for (const r of rows) {
    ws.addRow({
      acc_no: r.acc_no, title_gu: r.title_gu, title_en: r.title_en, author: r.author,
      publisher: r.publisher, category: r.category, price: r.price, year: r.year,
      status: r.status === 'issued' ? 'Issued' : r.status.charAt(0).toUpperCase() + r.status.slice(1),
      issued_to: r.member_name ? `${r.member_name} (${r.mno})` : '', due_date: r.dd || '', remarks: r.remarks,
    });
  }
  ws.getColumn('price').numFmt = '0.00';
  styleHeader(ws);
  return rows.length;
}
async function addMembersSheet(wb) {
  const ws = wb.addWorksheet('Members');
  ws.columns = MEMBER_COLS;
  const rows = await db.prepare(`
    SELECT m.*, (SELECT COUNT(*) FROM issues i WHERE i.member_id = m.id AND i.return_date IS NULL) AS borrowed
    FROM members m ORDER BY CAST(m.member_no AS INTEGER), m.member_no`).all();
  for (const r of rows) {
    ws.addRow({ member_no: r.member_no, name: r.name, type: r.type, class: r.class, roll: r.roll, phone: r.phone, borrowed: r.borrowed, active: r.active ? 'Active' : 'Inactive' });
  }
  styleHeader(ws);
  return rows.length;
}
async function addIssuesSheet(wb) {
  const ws = wb.addWorksheet('Issues');
  ws.columns = ISSUE_COLS;
  const t = today();
  const rows = await db.prepare(`
    SELECT i.*, b.acc_no, b.title_gu, b.title_en, m.member_no AS mno, m.name AS member_name, m.class
    FROM issues i JOIN books b ON b.id = i.book_id JOIN members m ON m.id = i.member_id
    ORDER BY i.id DESC`).all();
  for (const r of rows) {
    ws.addRow({
      acc_no: r.acc_no, title: r.title_gu || r.title_en, member_no: r.mno, member_name: r.member_name,
      class: r.class, issue_date: r.issue_date, due_date: r.due_date, return_date: r.return_date || '',
      status: r.return_date ? 'Returned' : (r.due_date < t ? 'Overdue' : 'Issued'), issued_by: r.issued_by,
    });
  }
  styleHeader(ws);
  return rows.length;
}

async function exportBooks() { const wb = new ExcelJS.Workbook(); await addBooksSheet(wb); return wbBuffer(wb); }
async function exportMembers() { const wb = new ExcelJS.Workbook(); await addMembersSheet(wb); return wbBuffer(wb); }
async function exportIssues() { const wb = new ExcelJS.Workbook(); await addIssuesSheet(wb); return wbBuffer(wb); }
async function exportBackup(username) {
  const wb = new ExcelJS.Workbook();
  const nb = await addBooksSheet(wb);
  const nm = await addMembersSheet(wb);
  const ni = await addIssuesSheet(wb);
  const info = wb.addWorksheet('Info');
  info.columns = [{ width: 22 }, { width: 60 }];
  info.addRows([
    ['School', SCHOOL],
    ['Exported at', new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })],
    ['Exported by', username || ''],
    ['Books', nb], ['Members', nm], ['Issue records', ni],
    [],
    ['Note', 'This file can be re-imported: Books and Members sheets are accepted by Import as-is.'],
  ]);
  info.getColumn(1).font = { bold: true };
  return wbBuffer(wb);
}

// ---------------- templates ----------------
function addInstructions(wb, lines) {
  const ws = wb.addWorksheet('Instructions');
  ws.columns = [{ width: 110 }];
  for (const l of lines) ws.addRow([l]);
  ws.getRow(1).font = { bold: true, size: 12 };
}
async function templateBooks() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Books');
  ws.columns = BOOK_COLS.filter(c => !['issued_to', 'due_date'].includes(c.key));
  styleHeader(ws);
  addInstructions(wb, [
    'Books import — how it works / પુસ્તકો આયાત કેવી રીતે કામ કરે છે',
    '',
    '1. Fill one book per row in the "Books" sheet. Do not change the header row.',
    '   દરેક હરોળમાં એક પુસ્તક ભરો. હેડર બદલશો નહીં.',
    '2. "Acc No" (પુસ્તક ક્રમાંક) is required and is the matching key.',
    '   If the Acc No already exists in the system, that book is UPDATED; otherwise it is ADDED.',
    '3. Blank cells are ignored — existing values in the system are kept.',
    '4. At least one of Title (Gujarati) / Title (English) is needed for new books.',
    '5. Status can be: Available, Lost, Damaged. (Issued status is managed by the app, not by import.)',
    '6. Price should be a number, e.g. 120 or 99.50.',
    '',
    'Tip: Export Books from the app, edit in Excel, and import the same file back.',
  ]);
  return wbBuffer(wb);
}
async function templateMembers() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Members');
  ws.columns = MEMBER_COLS.filter(c => c.key !== 'borrowed');
  styleHeader(ws);
  addInstructions(wb, [
    'Members import — how it works / સભ્યો આયાત',
    '',
    '1. One member per row. "Member ID" (GR No) is the matching key — existing IDs are updated, new IDs are added.',
    '2. "Name" is required for new members.',
    '3. Type: Student, Teacher or Staff (default Student).',
    '4. Status: Active or Inactive (default Active). Blank cells keep existing values.',
  ]);
  return wbBuffer(wb);
}
async function templateIssues() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Issues');
  ws.columns = [
    { header: 'Acc No', key: 'acc_no', width: 10 },
    { header: 'Member ID', key: 'member_no', width: 12 },
    { header: 'Issue Date', key: 'issue_date', width: 12 },
    { header: 'Due Date', key: 'due_date', width: 12 },
    { header: 'Return Date', key: 'return_date', width: 12 },
  ];
  styleHeader(ws);
  addInstructions(wb, [
    'Issued-books import — for one-time migration of books currently issued in the manual register.',
    '',
    '1. One row per issued book: Acc No + Member ID (both must already exist in the system).',
    '2. Dates format: YYYY-MM-DD or DD/MM/YYYY. If blank, Issue Date = today, Due Date = +14 days.',
    '3. Leave Return Date blank for a currently issued book; fill it for completed loan history.',
    '4. A currently issued book cannot be imported twice. Exact historical duplicates are skipped.',
  ]);
  return wbBuffer(wb);
}

// ---------------- imports ----------------
async function loadSheet(buffer, preferredNames) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch (e) {
    throw new Error('Could not read the file. Please upload an Excel .xlsx file (from Excel / Google Sheets: File → Download → .xlsx).');
  }
  let ws = null;
  for (const name of preferredNames) {
    ws = wb.worksheets.find(w => norm(w.name) === norm(name));
    if (ws) break;
  }
  if (!ws) ws = wb.worksheets.find(w => norm(w.name) !== 'instructions' && w.rowCount > 0) || wb.worksheets[0];
  if (!ws) throw new Error('The Excel file has no sheets.');
  return ws;
}

function importResult() {
  return { added: 0, updated: 0, skipped: 0, errors: [] };
}
function pushErr(res, rowN, msg) {
  res.skipped++;
  if (res.errors.length < 30) res.errors.push(`Row ${rowN}: ${msg}`);
  else if (res.errors.length === 30) res.errors.push('…more errors not shown');
}

async function importBooks(buffer) {
  const ws = await loadSheet(buffer, ['Books', 'પુસ્તકો']);
  const map = mapHeaders(ws, BOOK_ALIASES);
  if (!Object.values(map).includes('acc_no')) {
    throw new Error('Header row not recognised — an "Acc No" column is required. Download the template from this page to see the expected format.');
  }
  const res = importResult();
  const ts = nowISO();
  const sel = db.prepare('SELECT * FROM books WHERE acc_no = ?');
  const insert = db.prepare(`INSERT INTO books (acc_no,title_gu,title_en,author,publisher,category,price,year,remarks,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const update = db.prepare(`UPDATE books SET title_gu=?,title_en=?,author=?,publisher=?,category=?,price=?,year=?,remarks=?,status=?,updated_at=? WHERE id=?`);

  await tx(async () => {
    for (let n = 2; n <= ws.rowCount; n++) {
      const row = ws.getRow(n);
      const o = rowToObj(row, map);
      if (Object.keys(o).length === 0) continue; // fully blank row
      const acc = normAcc(o.acc_no || '');
      if (!acc) { pushErr(res, n, 'Acc No is blank'); continue; }

      // Generic "Title" column: put Gujarati/Hindi script into title_gu, else title_en.
      if (o.title_any) {
        if (GU_SCRIPT.test(o.title_any)) o.title_gu = o.title_gu || o.title_any;
        else o.title_en = o.title_en || o.title_any;
      }
      let status;
      if (o.status) {
        const st = norm(o.status);
        if (['available', 'ઉપલબ્ધ'].includes(st)) status = 'available';
        else if (['lost', 'ખોવાયેલ'].includes(st)) status = 'lost';
        else if (['damaged', 'ક્ષતિગ્રસ્ત'].includes(st)) status = 'damaged';
        // 'issued' from a file is ignored — circulation is managed in the app
      }
      const existing = await sel.get(acc);
      if (existing) {
        const merged = {
          title_gu: o.title_gu ?? existing.title_gu,
          title_en: o.title_en ?? existing.title_en,
          author: o.author ?? existing.author,
          publisher: o.publisher ?? existing.publisher,
          category: o.category ?? existing.category,
          price: o.price !== undefined ? toPrice(o.price) : existing.price,
          year: o.year !== undefined ? toYear(o.year) : existing.year,
          remarks: o.remarks ?? existing.remarks,
          status: existing.status === 'issued' ? 'issued' : (status || existing.status),
        };
        await update.run(merged.title_gu, merged.title_en, merged.author, merged.publisher, merged.category,
          merged.price, merged.year, merged.remarks, merged.status, ts, existing.id);
        res.updated++;
      } else {
        if (!(o.title_gu || o.title_en)) { pushErr(res, n, `Acc ${acc}: title missing`); continue; }
        await insert.run(acc, o.title_gu || '', o.title_en || '', o.author || '', o.publisher || '', o.category || '',
          toPrice(o.price), toYear(o.year), o.remarks || '', status || 'available', ts, ts);
        res.added++;
      }
    }
  });
  return res;
}

async function importMembers(buffer) {
  const ws = await loadSheet(buffer, ['Members', 'સભ્યો']);
  const map = mapHeaders(ws, MEMBER_ALIASES);
  if (!Object.values(map).includes('member_no')) {
    throw new Error('Header row not recognised — a "Member ID" column is required. Download the template to see the expected format.');
  }
  const res = importResult();
  const ts = nowISO();
  const sel = db.prepare('SELECT * FROM members WHERE member_no = ?');
  const insert = db.prepare('INSERT INTO members (member_no,name,type,class,roll,phone,active,created_at) VALUES (?,?,?,?,?,?,?,?)');
  const update = db.prepare('UPDATE members SET name=?,type=?,class=?,roll=?,phone=?,active=? WHERE id=?');

  const normType = t => {
    const v = norm(t || '');
    if (['teacher', 'શિક્ષક'].includes(v)) return 'Teacher';
    if (['staff', 'સ્ટાફ'].includes(v)) return 'Staff';
    if (['student', 'વિદ્યાર્થી', 'વિદ્યાર્થિની'].includes(v)) return 'Student';
    return null;
  };
  const normActive = a => {
    const v = norm(a || '');
    if (['active', 'yes', '1', 'true', 'સક્રિય'].includes(v)) return 1;
    if (['inactive', 'no', '0', 'false', 'left', 'નિષ્ક્રિય'].includes(v)) return 0;
    return null;
  };

  await tx(async () => {
    for (let n = 2; n <= ws.rowCount; n++) {
      const row = ws.getRow(n);
      const o = rowToObj(row, map);
      if (Object.keys(o).length === 0) continue;
      const mno = normAcc(o.member_no || '');
      if (!mno) { pushErr(res, n, 'Member ID is blank'); continue; }
      const existing = await sel.get(mno);
      if (existing) {
        await update.run(
          o.name ?? existing.name,
          normType(o.type) ?? existing.type,
          o.class ?? existing.class,
          normAcc(o.roll ?? existing.roll),
          o.phone ?? existing.phone,
          normActive(o.active) ?? existing.active,
          existing.id);
        res.updated++;
      } else {
        if (!o.name) { pushErr(res, n, `Member ${mno}: name missing`); continue; }
        await insert.run(mno, o.name, normType(o.type) || 'Student', o.class || '', normAcc(o.roll || ''), o.phone || '', normActive(o.active) ?? 1, ts);
        res.added++;
      }
    }
  });
  return res;
}

async function importIssues(buffer, username) {
  const ws = await loadSheet(buffer, ['Issues', 'Issued', 'આપેલ']);
  const map = mapHeaders(ws, ISSUE_ALIASES);
  const fields = Object.values(map);
  if (!fields.includes('acc_no') || !fields.includes('member_no')) {
    throw new Error('Header row not recognised — "Acc No" and "Member ID" columns are required. Download the template to see the format.');
  }
  const res = importResult();
  const selBook = db.prepare('SELECT * FROM books WHERE acc_no = ?');
  const selMember = db.prepare('SELECT * FROM members WHERE member_no = ?');
  const openIssue = db.prepare('SELECT id FROM issues WHERE book_id = ? AND return_date IS NULL');
  const existingIssue = db.prepare('SELECT id FROM issues WHERE book_id = ? AND member_id = ? AND issue_date = ?');
  const insert = db.prepare('INSERT INTO issues (book_id,member_id,issue_date,due_date,return_date,issued_by,returned_by) VALUES (?,?,?,?,?,?,?)');
  const mark = db.prepare("UPDATE books SET status='issued', updated_at=? WHERE id=?");

  await tx(async () => {
    for (let n = 2; n <= ws.rowCount; n++) {
      const row = ws.getRow(n);
      const o = rowToObj(row, map);
      if (Object.keys(o).length === 0) continue;
      const acc = normAcc(o.acc_no || '');
      const mno = normAcc(o.member_no || '');
      if (!acc || !mno) { pushErr(res, n, 'Acc No or Member ID is blank'); continue; }
      const book = await selBook.get(acc);
      if (!book) { pushErr(res, n, `Book with Acc No ${acc} not found — import Books first`); continue; }
      const member = await selMember.get(mno);
      if (!member) { pushErr(res, n, `Member ID ${mno} not found — import Members first`); continue; }

      let issueDate = toDate(o.issue_date);
      if (issueDate === null) { pushErr(res, n, `Invalid Issue Date "${o.issue_date}" (use YYYY-MM-DD or DD/MM/YYYY)`); continue; }
      if (!issueDate) issueDate = today();
      let dueDate = toDate(o.due_date);
      if (dueDate === null) { pushErr(res, n, `Invalid Due Date "${o.due_date}"`); continue; }
      if (!dueDate) dueDate = addDays(issueDate, 14);
      const returnDate = toDate(o.return_date);
      if (returnDate === null) { pushErr(res, n, `Invalid Return Date "${o.return_date}"`); continue; }
      if (issueDate > today()) { pushErr(res, n, 'Issue Date cannot be in the future'); continue; }
      if (dueDate < issueDate) { pushErr(res, n, 'Due Date cannot be before Issue Date'); continue; }
      if (returnDate && returnDate < issueDate) { pushErr(res, n, 'Return Date cannot be before Issue Date'); continue; }
      if (returnDate && returnDate > today()) { pushErr(res, n, 'Return Date cannot be in the future'); continue; }
      if (await existingIssue.get(book.id, member.id, issueDate)) { res.skipped++; continue; }

      if (!returnDate) {
        if (await openIssue.get(book.id)) { pushErr(res, n, `Acc ${acc} is already issued`); continue; }
        if (['lost', 'damaged'].includes(book.status)) { pushErr(res, n, `Acc ${acc} is marked ${book.status}`); continue; }
      }

      const actor = username || 'import';
      await insert.run(book.id, member.id, issueDate, dueDate, returnDate || null, actor, returnDate ? actor : '');
      if (!returnDate) await mark.run(nowISO(), book.id);
      res.added++;
    }
  });
  return res;
}

module.exports = {
  exportBooks, exportMembers, exportIssues, exportBackup,
  templateBooks, templateMembers, templateIssues,
  importBooks, importMembers, importIssues,
};
