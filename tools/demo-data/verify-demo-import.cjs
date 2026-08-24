'use strict';

const fs = require('node:fs');
const path = require('node:path');

const projectDir = path.resolve(__dirname, '..', '..');
const outputDir = path.join(projectDir, 'demo-data-output');
const testDb = path.join(outputDir, 'demo-import-test.db');
fs.rmSync(testDb, { force: true });
process.env.SNGH_DB_PATH = testDb;
delete process.env.TURSO_DATABASE_URL;
delete process.env.TURSO_AUTH_TOKEN;

const { db, ready } = require('../../src/db');
const { importBooks, importMembers, importIssues } = require('../../src/excel');

function assertEqual(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${expected}, received ${actual}`);
}

async function workbook(name) {
  return fs.promises.readFile(path.join(outputDir, name));
}

(async () => {
  await ready;
  db.exec('DELETE FROM issues; DELETE FROM members; DELETE FROM books;');

  const booksResult = await importBooks(await fs.promises.readFile(
    path.join(projectDir, 'register-extraction-output', 'books-import-ready.xlsx')));
  const membersResult = await importMembers(await workbook('demo-members.xlsx'));
  const issuesBuffer = await workbook('demo-issues.xlsx');
  const issuesResult = await importIssues(issuesBuffer, 'demo-verification');
  const retryResult = await importIssues(issuesBuffer, 'demo-verification');

  const counts = db.prepare(`SELECT
    COUNT(*) AS transactions,
    SUM(CASE WHEN return_date IS NULL THEN 1 ELSE 0 END) AS open,
    SUM(CASE WHEN return_date IS NULL AND due_date < '2026-08-24' THEN 1 ELSE 0 END) AS overdue,
    SUM(CASE WHEN return_date IS NOT NULL THEN 1 ELSE 0 END) AS returned,
    SUM(CASE WHEN return_date IS NOT NULL AND return_date > due_date THEN 1 ELSE 0 END) AS late,
    SUM(CASE WHEN return_date IS NOT NULL AND return_date <= due_date THEN 1 ELSE 0 END) AS on_time
    FROM issues`).get();
  const bookCounts = db.prepare("SELECT SUM(CASE WHEN status='issued' THEN 1 ELSE 0 END) AS issued FROM books").get();
  const memberCount = db.prepare('SELECT COUNT(*) AS total FROM members').get();
  const consistency = db.prepare(`SELECT
    COUNT(DISTINCT book_id) AS distinct_books,
    SUM(CASE WHEN CAST(julianday(due_date) - julianday(issue_date) AS INTEGER) = 15 THEN 1 ELSE 0 END) AS fifteen_day_loans
    FROM issues`).get();
  const perMember = db.prepare(`SELECT MIN(transaction_count) AS minimum, MAX(transaction_count) AS maximum
    FROM (SELECT COUNT(*) AS transaction_count FROM issues GROUP BY member_id)`).get();
  const gradeSplit = db.prepare(`SELECT
    SUM(CASE WHEN member_no LIKE 'DEMO-11-%' THEN 1 ELSE 0 END) AS grade_11,
    SUM(CASE WHEN member_no LIKE 'DEMO-09-%' THEN 1 ELSE 0 END) AS grade_9
    FROM members`).get();

  assertEqual(booksResult.added, 1248, 'Imported books');
  assertEqual(membersResult.added, 56, 'Imported members');
  assertEqual(issuesResult.added, 168, 'Imported transactions');
  assertEqual(issuesResult.errors.length, 0, 'Transaction import errors');
  assertEqual(retryResult.skipped, 168, 'Idempotent retry skips');
  assertEqual(retryResult.errors.length, 0, 'Idempotent retry errors');
  assertEqual(memberCount.total, 56, 'Member total');
  assertEqual(counts.transactions, 168, 'Transaction total');
  assertEqual(counts.open, 18, 'Open loans');
  assertEqual(counts.overdue, 8, 'Overdue loans');
  assertEqual(counts.returned, 150, 'Returned loans');
  assertEqual(counts.late, 34, 'Late returns');
  assertEqual(counts.on_time, 116, 'On-time returns');
  assertEqual(bookCounts.issued, 18, 'Books marked issued');
  assertEqual(consistency.distinct_books, 168, 'Unique circulated books');
  assertEqual(consistency.fifteen_day_loans, 168, '15-day loan periods');
  assertEqual(perMember.minimum, 3, 'Minimum transactions per member');
  assertEqual(perMember.maximum, 3, 'Maximum transactions per member');
  assertEqual(gradeSplit.grade_11, 28, 'Grade 11 members');
  assertEqual(gradeSplit.grade_9, 28, 'Grade 9 members');

  console.log(JSON.stringify({
    books: booksResult.added,
    members: memberCount.total,
    transactions: counts.transactions,
    returned: counts.returned,
    onTime: counts.on_time,
    late: counts.late,
    open: counts.open,
    overdue: counts.overdue,
    distinctBooks: consistency.distinct_books,
    transactionsPerMember: perMember.minimum,
    retrySkipped: retryResult.skipped,
  }, null, 2));
})().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
