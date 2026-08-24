// SNGH Library — Smt. Sarojini Naidu Girls High School, Rajkot
// Single-server library management: Express + SQLite + ExcelJS.
'use strict';

const express = require('express');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { db, ready, isRemote, today, nowISO, addDays, hashPassword, makeUser, verifyPassword, tx, dailyBackup } = require('./src/db');
const xl = require('./src/excel');

const app = express();
const PORT = process.env.PORT || 8081;
const COOKIE = 'sngh_sid';
const SESSION_DAYS = 30;
const LOAN_DAYS = 14;

// Express 4 does not forward rejected async handlers automatically.
const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
for (const method of ['get', 'post', 'put', 'delete']) {
  const register = app[method].bind(app);
  app[method] = (route, ...handlers) => {
    if (method === 'get' && handlers.length === 0) return register(route);
    return register(route, ...handlers.map(handler =>
      handler && handler.constructor && handler.constructor.name === 'AsyncFunction' ? asyncRoute(handler) : handler));
  };
}

dailyBackup();

app.disable('x-powered-by');
if (isRemote) app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  ready.then(() => next()).catch(next);
});
app.use(express.static(path.join(__dirname, 'public')));

// ---------------- auth ----------------
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
async function getUser(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const row = await db.prepare(`
    SELECT u.id, u.username, u.name, u.role, u.is_owner, s.token, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ?`).get(token);
  if (!row) return null;
  if (row.expires_at < nowISO()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return row;
}
function requireAuth(req, res, next) {
  getUser(req).then(user => {
    if (!user) return res.status(401).json({ error: 'Please sign in.' });
    req.user = user;
    next();
  }).catch(next);
}
function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
    next();
  });
}
function requireOwner(req, res, next) {
  requireAuth(req, res, () => {
    if (!req.user.is_owner) return res.status(403).json({ error: 'Owner access required.' });
    next();
  });
}
function publicUser(user) {
  return {
    username: user.username,
    name: user.name,
    role: user.role,
    is_owner: Boolean(user.is_owner),
    level: user.is_owner ? 'owner' : user.role,
  };
}

// small login throttle: after 8 failed tries from an IP, wait 60s
const loginFails = new Map();
function throttled(ip) {
  const f = loginFails.get(ip);
  if (!f) return false;
  if (Date.now() - f.at >= 60_000) {
    loginFails.delete(ip);
    return false;
  }
  return f.count >= 8;
}
function noteFail(ip) {
  const old = loginFails.get(ip);
  const f = old && Date.now() - old.at < 60_000 ? old : { count: 0, at: Date.now() };
  loginFails.set(ip, { count: f.count + 1, at: f.at });
}

app.post('/api/login', async (req, res) => {
  const ip = req.ip || 'x';
  if (throttled(ip)) return res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
  const { username, password } = req.body || {};
  const user = await db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim().toLowerCase());
  if (!user || !verifyPassword(user, String(password || ''))) {
    noteFail(ip);
    return res.status(401).json({ error: 'Wrong username or password.' });
  }
  loginFails.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowISO());
  await db.prepare('INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)').run(token, user.id, expires);
  const secure = isRemote || req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  res.json({ ok: true, user: publicUser(user) });
});

app.post('/api/logout', async (req, res) => {
  const token = parseCookies(req)[COOKIE];
  if (token) await db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  const secure = isRemote || req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`);
  res.json({ ok: true });
});

app.get('/api/me', async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  res.json(publicUser(user));
});

app.post('/api/me/password', requireAuth, async (req, res) => {
  const { current, next, confirm } = req.body || {};
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(user, String(current || ''))) return res.status(400).json({ error: 'Current password is wrong.' });
  const problem = passwordProblem(next);
  if (problem) return res.status(400).json({ error: problem });
  if (String(next) !== String(confirm || '')) return res.status(400).json({ error: 'New passwords do not match.' });
  const salt = crypto.randomBytes(16).toString('hex');
  await db.prepare('UPDATE users SET pass_hash=?, salt=? WHERE id=?').run(hashPassword(next, salt), salt, user.id);
  await db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(user.id, parseCookies(req)[COOKIE] || '');
  res.json({ ok: true });
});

// ---------------- helpers ----------------
const s = v => String(v ?? '').trim();
const loginId = v => s(v).toLowerCase();
function loginIdProblem(value) {
  const valueString = loginId(value);
  if (!/^[a-z0-9][a-z0-9._@+-]{2,79}$/.test(valueString)) {
    return 'Username / email must be 3–80 characters using letters, numbers, dot, @, +, _ or -.';
  }
  if (valueString.includes('@') && !/^[^@]+@[^@]+$/.test(valueString)) return 'Enter a valid username or email.';
  return '';
}
function passwordProblem(value) {
  const password = String(value || '');
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password must be no more than 128 characters.';
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include a number.';
  if (!/[^A-Za-z0-9\s]/.test(password)) return 'Password must include a symbol.';
  return '';
}

// Public access requests are limited per IP; only the Owner can review them.
const accessAttempts = new Map();
function acceptAccessAttempt(ip) {
  const cutoff = Date.now() - 60 * 60_000;
  const recent = (accessAttempts.get(ip) || []).filter(at => at > cutoff);
  if (recent.length >= 5) {
    accessAttempts.set(ip, recent);
    return false;
  }
  recent.push(Date.now());
  accessAttempts.set(ip, recent);
  return true;
}

app.post('/api/access-requests', async (req, res) => {
  const ip = req.ip || 'x';
  if (!acceptAccessAttempt(ip)) return res.status(429).json({ error: 'Too many access requests. Please try again later.' });

  const { username, name, password, confirmPassword } = req.body || {};
  const requestedUsername = loginId(username);
  const usernameProblem = loginIdProblem(requestedUsername);
  if (usernameProblem) return res.status(400).json({ error: usernameProblem });
  if (s(name).length < 2 || s(name).length > 80) return res.status(400).json({ error: 'Full name must be 2–80 characters.' });
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });
  if (String(password) !== String(confirmPassword || '')) return res.status(400).json({ error: 'Passwords do not match.' });

  const existingUser = await db.prepare('SELECT id FROM users WHERE username = ?').get(requestedUsername);
  const pending = await db.prepare("SELECT id FROM access_requests WHERE username = ? AND status = 'pending'").get(requestedUsername);
  if (existingUser || pending) return res.status(409).json({ error: 'This username / email already has an account or pending request.' });

  const salt = crypto.randomBytes(16).toString('hex');
  await db.prepare(`INSERT INTO access_requests (username,name,pass_hash,salt,status,requested_at)
              VALUES (?,?,?,?,'pending',?)`)
    .run(requestedUsername, s(name), hashPassword(password, salt), salt, nowISO());
  res.status(201).json({ ok: true, message: 'Request sent. The Owner must approve it before you can sign in.' });
});
function pager(req, defSize = 50) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const size = Math.min(200, Math.max(5, parseInt(req.query.size, 10) || defSize));
  return { page, size, offset: (page - 1) * size };
}
function normAcc(v) {
  let x = s(v);
  if (/^\d+\.0+$/.test(x)) x = x.replace(/\.0+$/, '');
  return x;
}

// ---------------- stats / meta ----------------
app.get('/api/stats', requireAuth, async (req, res) => {
  const t = today();
  const c = {
    books: (await db.prepare('SELECT COUNT(*) n FROM books').get()).n,
    available: (await db.prepare("SELECT COUNT(*) n FROM books WHERE status='available'").get()).n,
    issued: (await db.prepare('SELECT COUNT(*) n FROM issues WHERE return_date IS NULL').get()).n,
    overdue: (await db.prepare('SELECT COUNT(*) n FROM issues WHERE return_date IS NULL AND due_date < ?').get(t)).n,
    members: (await db.prepare('SELECT COUNT(*) n FROM members WHERE active=1').get()).n,
  };
  const recent = await db.prepare(`
    SELECT * FROM (
      SELECT 'issue' AS ev, i.issue_date AS d, i.id AS iid, b.acc_no, b.title_gu, b.title_en, m.name AS member_name
      FROM issues i JOIN books b ON b.id=i.book_id JOIN members m ON m.id=i.member_id
      UNION ALL
      SELECT 'return', i.return_date, i.id, b.acc_no, b.title_gu, b.title_en, m.name
      FROM issues i JOIN books b ON b.id=i.book_id JOIN members m ON m.id=i.member_id
      WHERE i.return_date IS NOT NULL
    ) ORDER BY d DESC, iid DESC LIMIT 10`).all();
  res.json({ counts: c, recent });
});

app.get('/api/meta', requireAuth, async (req, res) => {
  const categories = (await db.prepare("SELECT DISTINCT category FROM books WHERE category <> '' ORDER BY category").all()).map(r => r.category);
  const classes = (await db.prepare("SELECT DISTINCT class FROM members WHERE class <> '' ORDER BY class").all()).map(r => r.class);
  res.json({ categories, classes });
});

// ---------------- books ----------------
function bookWhere(req) {
  const cond = [];
  const params = [];
  const q = s(req.query.q);
  if (q) {
    cond.push('(b.acc_no = ? OR b.title_gu LIKE ? OR b.title_en LIKE ? OR b.author LIKE ? OR b.publisher LIKE ?)');
    params.push(normAcc(q), `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const status = s(req.query.status);
  if (['available', 'issued', 'lost', 'damaged'].includes(status)) {
    cond.push('b.status = ?');
    params.push(status);
  }
  const cat = s(req.query.category);
  if (cat) { cond.push('b.category = ?'); params.push(cat); }
  return { where: cond.length ? 'WHERE ' + cond.join(' AND ') : '', params };
}

app.get('/api/books', requireAuth, async (req, res) => {
  const { page, size, offset } = pager(req);
  const { where, params } = bookWhere(req);
  const total = (await db.prepare(`SELECT COUNT(*) n FROM books b ${where}`).get(...params)).n;
  const rows = await db.prepare(`
    SELECT b.*, i.id AS issue_id, i.due_date AS issue_due, m.name AS member_name, m.member_no AS mno
    FROM books b
    LEFT JOIN issues i ON i.book_id = b.id AND i.return_date IS NULL
    LEFT JOIN members m ON m.id = i.member_id
    ${where}
    ORDER BY CAST(b.acc_no AS INTEGER), b.acc_no
    LIMIT ? OFFSET ?`).all(...params, size, offset);
  res.json({ rows, total, page, size, today: today() });
});

app.get('/api/books/next-acc', requireAuth, async (req, res) => {
  const r = await db.prepare("SELECT MAX(CAST(acc_no AS INTEGER)) mx FROM books WHERE acc_no GLOB '[0-9]*'").get();
  res.json({ next: String((r.mx || 0) + 1) });
});

function bookPayload(req, res) {
  const b = req.body || {};
  const acc = normAcc(b.acc_no);
  if (!acc) { res.status(400).json({ error: 'Acc No is required.' }); return null; }
  if (!s(b.title_gu) && !s(b.title_en)) { res.status(400).json({ error: 'Enter a title (Gujarati or English).' }); return null; }
  let price = null;
  if (s(b.price) !== '') {
    price = parseFloat(String(b.price).replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(price)) { res.status(400).json({ error: 'Price must be a number.' }); return null; }
  }
  let year = null;
  if (s(b.year) !== '') {
    year = parseInt(b.year, 10);
    if (!(year >= 1000 && year <= 2200)) { res.status(400).json({ error: 'Year looks wrong.' }); return null; }
  }
  const status = ['available', 'lost', 'damaged'].includes(b.status) ? b.status : 'available';
  return {
    acc_no: acc, title_gu: s(b.title_gu), title_en: s(b.title_en), author: s(b.author),
    publisher: s(b.publisher), category: s(b.category), price, year, remarks: s(b.remarks), status,
  };
}

app.post('/api/books', requireAuth, async (req, res) => {
  const p = bookPayload(req, res);
  if (!p) return;
  const dupe = await db.prepare('SELECT id FROM books WHERE acc_no = ?').get(p.acc_no);
  if (dupe) return res.status(409).json({ error: `Acc No ${p.acc_no} already exists.` });
  const ts = nowISO();
  const r = await db.prepare(`INSERT INTO books (acc_no,title_gu,title_en,author,publisher,category,price,year,remarks,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(p.acc_no, p.title_gu, p.title_en, p.author, p.publisher, p.category, p.price, p.year, p.remarks, p.status, ts, ts);
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});

app.put('/api/books/:id', requireAuth, async (req, res) => {
  const book = await db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const p = bookPayload(req, res);
  if (!p) return;
  const dupe = await db.prepare('SELECT id FROM books WHERE acc_no = ? AND id <> ?').get(p.acc_no, book.id);
  if (dupe) return res.status(409).json({ error: `Acc No ${p.acc_no} already exists.` });
  const status = book.status === 'issued' ? 'issued' : p.status; // circulation owns 'issued'
  await db.prepare(`UPDATE books SET acc_no=?,title_gu=?,title_en=?,author=?,publisher=?,category=?,price=?,year=?,remarks=?,status=?,updated_at=? WHERE id=?`)
    .run(p.acc_no, p.title_gu, p.title_en, p.author, p.publisher, p.category, p.price, p.year, p.remarks, status, nowISO(), book.id);
  res.json({ ok: true });
});

app.delete('/api/books/:id', requireAdmin, async (req, res) => {
  const book = await db.prepare('SELECT * FROM books WHERE id = ?').get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const open = await db.prepare('SELECT id FROM issues WHERE book_id = ? AND return_date IS NULL').get(book.id);
  if (open) return res.status(400).json({ error: 'This book is currently issued — return it first.' });
  await tx(async () => {
    await db.prepare('DELETE FROM issues WHERE book_id = ?').run(book.id);
    await db.prepare('DELETE FROM books WHERE id = ?').run(book.id);
  });
  res.json({ ok: true });
});

// ---------------- members ----------------
app.get('/api/members', requireAuth, async (req, res) => {
  const { page, size, offset } = pager(req);
  const cond = [];
  const params = [];
  const q = s(req.query.q);
  if (q) {
    cond.push('(m.member_no = ? OR m.name LIKE ? OR m.class LIKE ? OR m.roll LIKE ? OR m.phone LIKE ?)');
    params.push(normAcc(q), `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (['Student', 'Teacher', 'Staff'].includes(s(req.query.type))) {
    cond.push('m.type = ?'); params.push(s(req.query.type));
  }
  if (req.query.active === '1') cond.push('m.active = 1');
  const where = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
  const total = (await db.prepare(`SELECT COUNT(*) n FROM members m ${where}`).get(...params)).n;
  const rows = await db.prepare(`
    SELECT m.*, (SELECT COUNT(*) FROM issues i WHERE i.member_id = m.id AND i.return_date IS NULL) AS borrowed
    FROM members m ${where}
    ORDER BY CAST(m.member_no AS INTEGER), m.member_no
    LIMIT ? OFFSET ?`).all(...params, size, offset);
  res.json({ rows, total, page, size });
});

async function memberPayload(req, res) {
  const b = req.body || {};
  let mno = normAcc(b.member_no);
  if (!mno) {
    const r = await db.prepare("SELECT MAX(CAST(member_no AS INTEGER)) mx FROM members WHERE member_no GLOB '[0-9]*'").get();
    mno = String((r.mx || 100) + 1);
  }
  if (!s(b.name)) { res.status(400).json({ error: 'Name is required.' }); return null; }
  const type = ['Student', 'Teacher', 'Staff'].includes(b.type) ? b.type : 'Student';
  const standard = s(b.standard);
  const division = s(b.class);
  if (type === 'Student' && !standard) { res.status(400).json({ error: 'Standard is required for a student.' }); return null; }
  if (type === 'Student' && !division) { res.status(400).json({ error: 'Class / division is required for a student.' }); return null; }
  if (type === 'Student' && !s(b.roll)) { res.status(400).json({ error: 'Roll number is required for a student.' }); return null; }
  const classValue = standard ? `${standard}${division ? '-' + division : ''}` : division;
  return { member_no: mno, name: s(b.name), type, class: classValue, roll: s(b.roll), phone: s(b.phone), active: b.active === 0 || b.active === false ? 0 : 1 };
}

async function memberDuplicates(name, roll, excludeId = 0) {
  const memberName = s(name);
  const rollNo = s(roll);
  if (!memberName && !rollNo) return [];
  return db.prepare(`
    SELECT id, member_no, name, type, class, roll, active
    FROM members
    WHERE id <> ? AND (
      (? <> '' AND LOWER(TRIM(name)) = LOWER(TRIM(?)))
      OR (? <> '' AND roll = ?)
    )
    ORDER BY active DESC, name, member_no
    LIMIT 12`).all(excludeId, memberName, memberName, rollNo, rollNo);
}

app.get('/api/members/duplicates', requireAuth, async (req, res) => {
  const rows = await memberDuplicates(req.query.name, req.query.roll, parseInt(req.query.exclude_id, 10) || 0);
  res.json({ rows });
});

async function conflictingStudent(p, excludeId = 0) {
  if (p.type !== 'Student') return null;
  const normalizedName = p.name.toLocaleLowerCase();
  return (await memberDuplicates(p.name, p.roll, excludeId)).find(existing => {
    if (existing.type !== 'Student' || existing.class.toLocaleLowerCase() !== p.class.toLocaleLowerCase()) return false;
    return (p.roll && existing.roll === p.roll) || existing.name.toLocaleLowerCase() === normalizedName;
  });
}

app.post('/api/members', requireAuth, async (req, res) => {
  const p = await memberPayload(req, res);
  if (!p) return;
  const dupe = await db.prepare('SELECT id FROM members WHERE member_no = ?').get(p.member_no);
  if (dupe) return res.status(409).json({ error: `Member ID ${p.member_no} already exists.` });
  const conflict = await conflictingStudent(p);
  if (conflict) return res.status(409).json({ error: `Possible duplicate: ${conflict.name} (${conflict.member_no}), ${conflict.class}, Roll ${conflict.roll}.` });
  const r = await db.prepare('INSERT INTO members (member_no,name,type,class,roll,phone,active,created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(p.member_no, p.name, p.type, p.class, p.roll, p.phone, p.active, nowISO());
  const member = await db.prepare('SELECT *, 0 AS borrowed FROM members WHERE id = ?').get(Number(r.lastInsertRowid));
  res.json({ ok: true, id: Number(r.lastInsertRowid), member_no: p.member_no, member });
});

app.put('/api/members/:id', requireAuth, async (req, res) => {
  const m = await db.prepare('SELECT * FROM members WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Member not found.' });
  const p = await memberPayload(req, res);
  if (!p) return;
  const dupe = await db.prepare('SELECT id FROM members WHERE member_no = ? AND id <> ?').get(p.member_no, m.id);
  if (dupe) return res.status(409).json({ error: `Member ID ${p.member_no} already exists.` });
  const conflict = await conflictingStudent(p, m.id);
  if (conflict) return res.status(409).json({ error: `Possible duplicate: ${conflict.name} (${conflict.member_no}), ${conflict.class}, Roll ${conflict.roll}.` });
  await db.prepare('UPDATE members SET member_no=?,name=?,type=?,class=?,roll=?,phone=?,active=? WHERE id=?')
    .run(p.member_no, p.name, p.type, p.class, p.roll, p.phone, p.active, m.id);
  const member = await db.prepare(`SELECT m.*, (SELECT COUNT(*) FROM issues i WHERE i.member_id=m.id AND i.return_date IS NULL) AS borrowed FROM members m WHERE m.id=?`).get(m.id);
  res.json({ ok: true, member });
});

app.delete('/api/members/:id', requireAdmin, async (req, res) => {
  const m = await db.prepare('SELECT * FROM members WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).json({ error: 'Member not found.' });
  const open = await db.prepare('SELECT id FROM issues WHERE member_id = ? AND return_date IS NULL').get(m.id);
  if (open) return res.status(400).json({ error: 'This member still has issued books — return them first.' });
  await tx(async () => {
    await db.prepare('DELETE FROM issues WHERE member_id = ?').run(m.id);
    await db.prepare('DELETE FROM members WHERE id = ?').run(m.id);
  });
  res.json({ ok: true });
});

// ---------------- circulation ----------------
app.get('/api/lookup/book/:acc', requireAuth, async (req, res) => {
  const book = await db.prepare('SELECT * FROM books WHERE acc_no = ?').get(normAcc(req.params.acc));
  if (!book) return res.status(404).json({ error: `No book with Acc No ${normAcc(req.params.acc)}.` });
  const issue = await db.prepare(`
    SELECT i.*, m.name AS member_name, m.member_no AS mno, m.class
    FROM issues i JOIN members m ON m.id = i.member_id
    WHERE i.book_id = ? AND i.return_date IS NULL`).get(book.id);
  res.json({ book, issue: issue || null, today: today() });
});

app.get('/api/issues', requireAuth, async (req, res) => {
  const { page, size, offset } = pager(req);
  const t = today();
  const cond = [];
  const params = [];
  const status = s(req.query.status) || 'active';
  if (status === 'active') cond.push('i.return_date IS NULL');
  else if (status === 'overdue') { cond.push('i.return_date IS NULL AND i.due_date < ?'); params.push(t); }
  else if (status === 'returned') cond.push('i.return_date IS NOT NULL');
  if (req.query.member_id) { cond.push('i.member_id = ?'); params.push(parseInt(req.query.member_id, 10) || 0); }
  const q = s(req.query.q);
  if (q) {
    cond.push('(b.acc_no = ? OR b.title_gu LIKE ? OR b.title_en LIKE ? OR m.name LIKE ? OR m.member_no = ?)');
    params.push(normAcc(q), `%${q}%`, `%${q}%`, `%${q}%`, normAcc(q));
  }
  const where = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
  const order = status === 'returned' ? 'i.return_date DESC, i.id DESC' : 'i.due_date ASC, i.id ASC';
  const total = (await db.prepare(`SELECT COUNT(*) n FROM issues i JOIN books b ON b.id=i.book_id JOIN members m ON m.id=i.member_id ${where}`).get(...params)).n;
  const rows = await db.prepare(`
    SELECT i.*, b.acc_no, b.title_gu, b.title_en, m.name AS member_name, m.member_no AS mno, m.class
    FROM issues i JOIN books b ON b.id=i.book_id JOIN members m ON m.id=i.member_id
    ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, size, offset);
  res.json({ rows, total, page, size, today: t });
});

app.post('/api/issues', requireAuth, async (req, res) => {
  const { acc_no, member_id, due_date } = req.body || {};
  const book = await db.prepare('SELECT * FROM books WHERE acc_no = ?').get(normAcc(acc_no));
  if (!book) return res.status(404).json({ error: `No book with Acc No ${normAcc(acc_no)}.` });
  const member = await db.prepare('SELECT * FROM members WHERE id = ?').get(parseInt(member_id, 10) || 0);
  if (!member) return res.status(400).json({ error: 'Select a member.' });
  if (!member.active) return res.status(400).json({ error: `${member.name} is inactive.` });
  const open = await db.prepare('SELECT i.*, m.name mn FROM issues i JOIN members m ON m.id=i.member_id WHERE i.book_id = ? AND i.return_date IS NULL').get(book.id);
  if (open) return res.status(400).json({ error: `This book is already issued to ${open.mn} (due ${open.due_date}).` });
  if (['lost', 'damaged'].includes(book.status)) return res.status(400).json({ error: `This book is marked ${book.status}.` });
  const t = today();
  let due = s(due_date) || addDays(t, LOAN_DAYS);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return res.status(400).json({ error: 'Due date looks wrong.' });
  await tx(async () => {
    await db.prepare('INSERT INTO issues (book_id,member_id,issue_date,due_date,issued_by) VALUES (?,?,?,?,?)')
      .run(book.id, member.id, t, due, req.user.username);
    await db.prepare("UPDATE books SET status='issued', updated_at=? WHERE id=?").run(nowISO(), book.id);
  });
  res.json({ ok: true, book: { acc_no: book.acc_no, title: book.title_gu || book.title_en }, member: member.name, due });
});

app.post('/api/issues/:id/return', requireAuth, async (req, res) => {
  const issue = await db.prepare('SELECT * FROM issues WHERE id = ?').get(req.params.id);
  if (!issue) return res.status(404).json({ error: 'Issue record not found.' });
  if (issue.return_date) return res.status(400).json({ error: 'Already returned.' });
  await tx(async () => {
    await db.prepare('UPDATE issues SET return_date=?, returned_by=? WHERE id=?').run(today(), req.user.username, issue.id);
    await db.prepare("UPDATE books SET status='available', updated_at=? WHERE id=?").run(nowISO(), issue.book_id);
  });
  res.json({ ok: true });
});

// ---------------- excel ----------------
function sendXlsx(res, buffer, name) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(buffer);
}
const dateTag = () => today();

app.get('/api/export/books.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.exportBooks(), `SNGH-Books-${dateTag()}.xlsx`); } catch (e) { next(e); }
});
app.get('/api/export/members.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.exportMembers(), `SNGH-Members-${dateTag()}.xlsx`); } catch (e) { next(e); }
});
app.get('/api/export/issues.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.exportIssues(), `SNGH-Issues-${dateTag()}.xlsx`); } catch (e) { next(e); }
});
app.get('/api/export/backup.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.exportBackup(req.user.username), `SNGH-Library-Backup-${dateTag()}.xlsx`); } catch (e) { next(e); }
});
app.get('/api/templates/books.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.templateBooks(), 'SNGH-Books-Template.xlsx'); } catch (e) { next(e); }
});
app.get('/api/templates/members.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.templateMembers(), 'SNGH-Members-Template.xlsx'); } catch (e) { next(e); }
});
app.get('/api/templates/issues.xlsx', requireAuth, async (req, res, next) => {
  try { sendXlsx(res, await xl.templateIssues(), 'SNGH-Issues-Template.xlsx'); } catch (e) { next(e); }
});

const rawBody = express.raw({ type: () => true, limit: '30mb' });
app.post('/api/import/:kind', requireAuth, rawBody, async (req, res) => {
  try {
    if (!req.body || !req.body.length) return res.status(400).json({ error: 'No file received.' });
    let result;
    if (req.params.kind === 'books') result = await xl.importBooks(req.body);
    else if (req.params.kind === 'members') result = await xl.importMembers(req.body);
    else if (req.params.kind === 'issues') result = await xl.importIssues(req.body, req.user.username);
    else return res.status(404).json({ error: 'Unknown import type.' });
    res.json({ ok: true, ...result });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ---------------- access approvals / users (owner only) ----------------
app.get('/api/access-requests', requireOwner, async (req, res) => {
  const rows = await db.prepare(`
    SELECT id, username, name, status, requested_at
    FROM access_requests
    WHERE status = 'pending'
    ORDER BY requested_at, id`).all();
  res.json({ rows });
});

app.post('/api/access-requests/:id/approve', requireOwner, async (req, res) => {
  const request = await db.prepare("SELECT * FROM access_requests WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!request) return res.status(404).json({ error: 'Pending access request not found.' });
  if (!request.pass_hash || !request.salt) return res.status(400).json({ error: 'This request no longer contains sign-in credentials.' });
  if (await db.prepare('SELECT id FROM users WHERE username = ?').get(request.username)) {
    return res.status(409).json({ error: 'A user with this username / email already exists.' });
  }
  await tx(async () => {
    await db.prepare(`INSERT INTO users (username,name,role,is_owner,pass_hash,salt,created_at)
                VALUES (?,?,'staff',0,?,?,?)`)
      .run(request.username, request.name, request.pass_hash, request.salt, nowISO());
    await db.prepare(`UPDATE access_requests
                SET status='approved', pass_hash=NULL, salt=NULL, reviewed_at=?, reviewed_by=?
                WHERE id=?`)
      .run(nowISO(), req.user.id, request.id);
  });
  res.json({ ok: true, username: request.username });
});

app.post('/api/access-requests/:id/reject', requireOwner, async (req, res) => {
  const request = await db.prepare("SELECT * FROM access_requests WHERE id = ? AND status = 'pending'").get(req.params.id);
  if (!request) return res.status(404).json({ error: 'Pending access request not found.' });
  await db.prepare(`UPDATE access_requests
              SET status='rejected', pass_hash=NULL, salt=NULL, reviewed_at=?, reviewed_by=?
              WHERE id=?`)
    .run(nowISO(), req.user.id, request.id);
  res.json({ ok: true });
});

app.get('/api/users', requireOwner, async (req, res) => {
  res.json({ rows: await db.prepare('SELECT id, username, name, role, is_owner, created_at FROM users ORDER BY is_owner DESC, id').all() });
});
app.post('/api/users', requireOwner, async (req, res) => {
  const { username, name, role, password, confirmPassword } = req.body || {};
  const u = loginId(username);
  const usernameProblem = loginIdProblem(u);
  if (usernameProblem) return res.status(400).json({ error: usernameProblem });
  if (!s(name)) return res.status(400).json({ error: 'Name is required.' });
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });
  if (String(password) !== String(confirmPassword || '')) return res.status(400).json({ error: 'Passwords do not match.' });
  if (await db.prepare('SELECT id FROM users WHERE username = ?').get(u)) return res.status(409).json({ error: 'Username already exists.' });
  await makeUser(u, s(name), role === 'admin' ? 'admin' : 'staff', password);
  res.json({ ok: true });
});
app.post('/api/users/:id/transfer-owner', requireOwner, async (req, res) => {
  const currentOwner = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(currentOwner, String(req.body?.currentPassword || ''))) {
    return res.status(400).json({ error: 'Current Owner password is wrong.' });
  }
  const target = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.id === currentOwner.id) return res.status(400).json({ error: 'This account is already the Owner.' });

  await tx(async () => {
    await db.prepare('UPDATE users SET is_owner=0 WHERE is_owner=1').run();
    await db.prepare("UPDATE users SET role='admin', is_owner=1 WHERE id=?").run(target.id);
    await db.prepare('DELETE FROM sessions WHERE user_id=?').run(target.id);
  });
  res.json({ ok: true, username: target.username });
});
app.put('/api/users/:id', requireOwner, async (req, res) => {
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.is_owner) return res.status(400).json({ error: 'The main Owner account is protected. Use Change password from the sidebar.' });
  const { name, role, password, confirmPassword } = req.body || {};
  const newRole = role === 'admin' ? 'admin' : 'staff';
  if (u.role === 'admin' && newRole !== 'admin') {
    const admins = (await db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get()).n;
    if (admins <= 1) return res.status(400).json({ error: 'Cannot remove the last admin.' });
  }
  if (password) {
    const problem = passwordProblem(password);
    if (problem) return res.status(400).json({ error: problem });
    if (String(password) !== String(confirmPassword || '')) return res.status(400).json({ error: 'Passwords do not match.' });
  }
  await db.prepare('UPDATE users SET name=?, role=? WHERE id=?').run(s(name) || u.name, newRole, u.id);
  if (password) {
    const salt = crypto.randomBytes(16).toString('hex');
    await db.prepare('UPDATE users SET pass_hash=?, salt=? WHERE id=?').run(hashPassword(password, salt), salt, u.id);
    await db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  }
  res.json({ ok: true });
});
app.delete('/api/users/:id', requireOwner, async (req, res) => {
  const u = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  if (u.is_owner) return res.status(400).json({ error: 'The main Owner account cannot be deleted.' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
  if (u.role === 'admin') {
    const admins = (await db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin'").get()).n;
    if (admins <= 1) return res.status(400).json({ error: 'Cannot delete the last admin.' });
  }
  await db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  res.json({ ok: true });
});

// ---------------- errors & start ----------------
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

function startLocalServer() {
  return app.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  SNGH Library — Smt. Sarojini Naidu Girls High School, Rajkot');
  console.log('  ------------------------------------------------------------');
  console.log(`  On this computer : http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`  On other devices : http://${n.address}:${PORT}`);
    }
  }
  console.log('');
  console.log('  Keep this window open while the library is in use.');
  console.log('');
  });
}

if (require.main === module) {
  ready.then(startLocalServer).catch(error => {
    console.error('Database startup failed:', error);
    process.exitCode = 1;
  });
}

module.exports = app;
