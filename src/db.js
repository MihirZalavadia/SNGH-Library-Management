// Dual database layer: local node:sqlite on the school PC, Turso/libSQL on Vercel.
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');

const DATA_DIR = path.join(__dirname, '..', 'data');
const BACKUP_DIR = path.join(__dirname, '..', 'backups');
const DB_PATH = process.env.SNGH_DB_PATH
  ? path.resolve(process.env.SNGH_DB_PATH)
  : path.join(DATA_DIR, 'library.db');
const isRemote = Boolean(process.env.TURSO_DATABASE_URL);
const transactionContext = new AsyncLocalStorage();

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff')),
  is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0,1)),
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  acc_no TEXT NOT NULL UNIQUE,
  title_gu TEXT NOT NULL DEFAULT '',
  title_en TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  publisher TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  price REAL,
  year INTEGER,
  remarks TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','issued','lost','damaged')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_books_acc ON books (CAST(acc_no AS INTEGER));
CREATE INDEX IF NOT EXISTS idx_books_status ON books (status);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_no TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'Student' CHECK (type IN ('Student','Teacher','Staff')),
  class TEXT NOT NULL DEFAULT '',
  roll TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  return_date TEXT,
  issued_by TEXT NOT NULL DEFAULT '',
  returned_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_issues_open ON issues (book_id) WHERE return_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_issues_member ON issues (member_id);
CREATE TABLE IF NOT EXISTS access_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  name TEXT NOT NULL,
  pass_hash TEXT,
  salt TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_access_requests_pending_username
  ON access_requests(username) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_access_requests_status_date
  ON access_requests(status, requested_at);
`;

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function nowISO() {
  return new Date().toISOString();
}

function addDays(isoDate, days) {
  const d = new Date(isoDate + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function verifyPassword(user, password) {
  const h = Buffer.from(hashPassword(password, user.salt), 'hex');
  const stored = Buffer.from(user.pass_hash, 'hex');
  return h.length === stored.length && crypto.timingSafeEqual(h, stored);
}

function normaliseValue(value) {
  return typeof value === 'bigint' ? Number(value) : value;
}

function normaliseRow(row) {
  if (!row) return undefined;
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, normaliseValue(value)]));
}

function bindArgs(args) {
  return args.map(value => value === undefined ? null : value);
}

let localDb = null;
let remoteClient = null;

const db = {
  prepare(sql) {
    if (!isRemote) return localDb.prepare(sql);
    const executor = () => transactionContext.getStore() || remoteClient;
    const execute = args => executor().execute({ sql, args: bindArgs(args) });
    return {
      async run(...args) {
        const result = await execute(args);
        return { changes: result.rowsAffected, lastInsertRowid: normaliseValue(result.lastInsertRowid) };
      },
      async get(...args) {
        const result = await execute(args);
        return normaliseRow(result.rows[0]);
      },
      async all(...args) {
        const result = await execute(args);
        return result.rows.map(normaliseRow);
      },
    };
  },
  exec(sql) {
    if (!isRemote) return localDb.exec(sql);
    const executor = transactionContext.getStore() || remoteClient;
    return executor.executeMultiple(sql);
  },
};

async function makeUser(username, name, role, password, isOwner = 0) {
  const salt = crypto.randomBytes(16).toString('hex');
  return db.prepare('INSERT INTO users (username,name,role,is_owner,pass_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(username, name, role, isOwner ? 1 : 0, hashPassword(password, salt), salt, nowISO());
}

async function tx(fn) {
  if (!isRemote) {
    localDb.exec('BEGIN IMMEDIATE');
    try {
      const result = await fn();
      localDb.exec('COMMIT');
      return result;
    } catch (error) {
      localDb.exec('ROLLBACK');
      throw error;
    }
  }
  const transaction = await remoteClient.transaction('write');
  return transactionContext.run(transaction, async () => {
    try {
      const result = await fn();
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  });
}

// Daily file backup applies only to the school computer's local database.
function dailyBackup() {
  if (isRemote || !localDb || process.env.SNGH_DB_PATH) return;
  try {
    const name = `library-${today()}.db`;
    const dest = path.join(BACKUP_DIR, name);
    if (fs.existsSync(dest)) return;
    localDb.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(DB_PATH, dest);
    const all = fs.readdirSync(BACKUP_DIR).filter(f => /^library-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    while (all.length > 14) fs.unlinkSync(path.join(BACKUP_DIR, all.shift()));
  } catch (error) {
    console.error('Backup skipped:', error.message);
  }
}

const SAMPLE_BOOKS = [
  ['1747', 'ગુજરાતનો સાંસ્કૃતિક વારસો', 'Cultural Heritage of Gujarat', '', 'ICE', 'સામાન્ય જ્ઞાન'],
  ['1751', 'પંચાયતી રાજ', 'Panchayati Raj', '', 'World Inbox', 'સામાન્ય જ્ઞાન'],
  ['1752', 'સામાજિક વિજ્ઞાન', 'Social Science', '', 'Liberty', 'સામાજિક વિજ્ઞાન'],
  ['1753', 'પંચાયત રાજ', 'Panchayat Raj', '', 'Liberty', 'સામાન્ય જ્ઞાન'],
  ['1754', 'ગુજરાતના જિલ્લાઓ', 'Districts of Gujarat', '', 'ICE', 'સામાન્ય જ્ઞાન'],
  ['1755', 'ગુજરાત પરિચય', 'Gujarat Parichay', 'પ્રા. ડૉ. બી.સી. રાઠોડ', 'અક્ષર પબ્લિકેશન', 'સામાન્ય જ્ઞાન'],
  ['1757', 'ભારત પરિચય', 'Bharat Parichay', 'પ્રા. ડૉ. બી.સી. રાઠોડ', 'અક્ષર પબ્લિકેશન', 'સામાન્ય જ્ઞાન'],
  ['1759', 'ગુજરાતી વ્યાકરણ', 'Gujarati Grammar', 'વર્ષા મહેતા', 'Liberty', 'ભાષા'],
  ['1762', 'ભૂગોળ', 'Geography', '', 'Liberty', 'સામાજિક વિજ્ઞાન'],
  ['1763', 'કમ્પ્યુટર પરિચય', 'Computer Introduction', 'પ્રા. ડૉ. બી.સી. રાઠોડ', 'અક્ષર પબ્લિકેશન', 'કમ્પ્યુટર'],
  ['1764', 'ગુજરાતનો સંપૂર્ણ ઇતિહાસ', 'Complete History of Gujarat', '', 'Knowledge Eye Publication', 'ઇતિહાસ'],
  ['3299', '', 'Magic', 'C. K. Chauhan', '', 'બાળ સાહિત્ય'],
];

async function seedRemote() {
  const users = await db.prepare('SELECT COUNT(*) AS n FROM users').get();
  if (users.n === 0) {
    const ownerPassword = process.env.SNGH_OWNER_PASSWORD;
    if (!ownerPassword || ownerPassword.length < 8 || !/[A-Z]/.test(ownerPassword)
        || !/[0-9]/.test(ownerPassword) || !/[^A-Za-z0-9\s]/.test(ownerPassword)) {
      throw new Error('SNGH_OWNER_PASSWORD must be at least 8 characters and include an uppercase letter, number and symbol.');
    }
    await makeUser(
      String(process.env.SNGH_OWNER_USERNAME || 'sngh.admin').trim().toLowerCase(),
      String(process.env.SNGH_OWNER_NAME || 'SNGH Admin').trim(),
      'admin', ownerPassword, 1,
    );
    if (process.env.SNGH_ADMIN_PASSWORD) await makeUser('admin', 'Administrator', 'admin', process.env.SNGH_ADMIN_PASSWORD);
    if (process.env.SNGH_STAFF_PASSWORD) await makeUser('library', 'Librarian', 'staff', process.env.SNGH_STAFF_PASSWORD);
  }

  const books = await db.prepare('SELECT COUNT(*) AS n FROM books').get();
  if (books.n > 0 || process.env.SNGH_SEED_SAMPLE_DATA === 'false') return;
  const insertBook = db.prepare(`INSERT INTO books (acc_no,title_gu,title_en,author,publisher,category,price,year,remarks,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,'available',?,?)`);
  const insertMember = db.prepare('INSERT INTO members (member_no,name,type,class,roll,phone,active,created_at) VALUES (?,?,?,?,?,?,1,?)');
  const timestamp = nowISO();
  await tx(async () => {
    for (const row of SAMPLE_BOOKS) {
      await insertBook.run(row[0], row[1], row[2], row[3], row[4], row[5], null, null, 'Sample — from register photo', timestamp, timestamp);
    }
    await insertMember.run('101', 'Diya Patel (Sample)', 'Student', '8-A', '12', '', timestamp);
    await insertMember.run('102', 'Krishna Joshi (Sample)', 'Student', '9-B', '5', '', timestamp);
    await insertMember.run('103', 'Riya Solanki (Sample)', 'Student', '7-A', '21', '', timestamp);
    await insertMember.run('201', 'Meena Ben (Sample)', 'Teacher', '', '', '', timestamp);
  });
}

function seedLocal() {
  const users = localDb.prepare('SELECT COUNT(*) AS n FROM users').get();
  if (users.n === 0) {
    const insertUser = (username, name, role, password) => {
      const salt = crypto.randomBytes(16).toString('hex');
      localDb.prepare('INSERT INTO users (username,name,role,is_owner,pass_hash,salt,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(username, name, role, 0, hashPassword(password, salt), salt, nowISO());
    };
    insertUser('admin', 'Administrator', 'admin', 'admin123');
    insertUser('library', 'Librarian', 'staff', 'library123');
  }
  const books = localDb.prepare('SELECT COUNT(*) AS n FROM books').get();
  if (books.n > 0) return;

  const insertBook = localDb.prepare(`INSERT INTO books (acc_no,title_gu,title_en,author,publisher,category,price,year,remarks,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,'available',?,?)`);
  const insertMember = localDb.prepare('INSERT INTO members (member_no,name,type,class,roll,phone,active,created_at) VALUES (?,?,?,?,?,?,1,?)');
  const timestamp = nowISO();
  localDb.exec('BEGIN IMMEDIATE');
  try {
    for (const row of SAMPLE_BOOKS) {
      insertBook.run(row[0], row[1], row[2], row[3], row[4], row[5], null, null, 'Sample — from register photo', timestamp, timestamp);
    }
    insertMember.run('101', 'Diya Patel (Sample)', 'Student', '8-A', '12', '', timestamp);
    insertMember.run('102', 'Krishna Joshi (Sample)', 'Student', '9-B', '5', '', timestamp);
    insertMember.run('103', 'Riya Solanki (Sample)', 'Student', '7-A', '21', '', timestamp);
    insertMember.run('201', 'Meena Ben (Sample)', 'Teacher', '', '', '', timestamp);
    localDb.exec('COMMIT');
  } catch (error) {
    localDb.exec('ROLLBACK');
    throw error;
  }
}

let ready;
if (isRemote) {
  const { createClient } = require('@libsql/client');
  remoteClient = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  ready = (async () => {
    await db.exec(SCHEMA_SQL);
    const userColumns = (await db.prepare('PRAGMA table_info(users)').all()).map(column => column.name);
    if (!userColumns.includes('is_owner')) {
      await db.exec('ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0,1))');
    }
    await seedRemote();
  })();
} else {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  localDb = new DatabaseSync(DB_PATH);
  localDb.exec('PRAGMA journal_mode = WAL');
  localDb.exec('PRAGMA foreign_keys = ON');
  localDb.exec('PRAGMA busy_timeout = 5000');
  localDb.exec(SCHEMA_SQL);
  const userColumns = localDb.prepare('PRAGMA table_info(users)').all().map(column => column.name);
  if (!userColumns.includes('is_owner')) {
    localDb.exec('ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0,1))');
  }
  seedLocal();
  ready = Promise.resolve();
}

module.exports = {
  db, ready, isRemote, today, nowISO, addDays,
  hashPassword, makeUser, verifyPassword, tx, dailyBackup,
};
