import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import ExcelJS from 'exceljs';

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(toolDir, '..', '..');
const workspaceDir = path.resolve(projectDir, '..');
const outputDir = path.join(projectDir, 'demo-data-output');
const asOf = process.argv[2] || '2026-08-24';
const seed = 20260824;

if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
  throw new Error('As-of date must use YYYY-MM-DD.');
}

const studentSources = [
  { grade: '11', take: 28, file: path.join(workspaceDir, 'students_extracted_11th.xlsx'), sheet: 'Std11' },
  { grade: '9', take: 28, file: path.join(workspaceDir, 'students_extracted_9.xlsx'), sheet: 'Std9' },
];
const bookSource = path.join(projectDir, 'register-extraction-output', 'books-import-ready.xlsx');

function normalise(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join('').trim();
    if (value.result !== undefined) return cellText(value.result);
    if (value.text !== undefined) return String(value.text).trim();
  }
  return String(value).trim();
}

function headerMap(sheet) {
  const map = new Map();
  sheet.getRow(1).eachCell({ includeEmpty: false }, (cell, column) => {
    map.set(normalise(cellText(cell.value)), column);
  });
  return map;
}

function valueFor(row, map, aliases) {
  for (const alias of aliases) {
    const column = map.get(normalise(alias));
    if (column) {
      const value = cellText(row.getCell(column).value);
      if (value) return value;
    }
  }
  return '';
}

function mulberry32(initialSeed) {
  let state = initialSeed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(seed);

function shuffle(values) {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

function dateNumber(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function isoDate(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function addDays(iso, days) {
  return isoDate(dateNumber(iso) + days * 86400000);
}

function randomInt(minimum, maximum) {
  return minimum + Math.floor(random() * (maximum - minimum + 1));
}

function randomDate(start, end) {
  const dayCount = Math.floor((dateNumber(end) - dateNumber(start)) / 86400000);
  return addDays(start, randomInt(0, dayCount));
}

function isSunday(iso) {
  return new Date(`${iso}T12:00:00Z`).getUTCDay() === 0;
}

function schoolDay(iso, direction = 1) {
  return isSunday(iso) ? addDays(iso, direction) : iso;
}

async function readStudents(source) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(source.file);
  const sheet = workbook.getWorksheet(source.sheet);
  if (!sheet) throw new Error(`Worksheet ${source.sheet} not found in ${source.file}`);
  const map = headerMap(sheet);
  const students = [];

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const name = valueFor(row, map, ['TxtStudName', 'Student Name', 'Name']);
    const extractStatus = valueFor(row, map, ['extract_status', 'Extract Status']);
    if (!name || (extractStatus && normalise(extractStatus) !== 'ok')) continue;
    students.push({
      name,
      section: valueFor(row, map, ['comboSection', 'Section']),
      roll: valueFor(row, map, ['txtrollnumber', 'Roll No', 'Roll Number']),
    });
  }

  if (students.length < source.take) {
    throw new Error(`Only ${students.length} valid students found for grade ${source.grade}.`);
  }

  return shuffle(students).slice(0, source.take).map((student, index) => ({
    memberId: `DEMO-${source.grade.padStart(2, '0')}-${String(index + 1).padStart(3, '0')}`,
    name: student.name,
    type: 'Student',
    className: student.section ? `${source.grade}-${student.section}` : source.grade,
    roll: student.roll,
    phone: '',
    status: 'Active',
  }));
}

async function readBooks() {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(bookSource);
  const sheet = workbook.getWorksheet('Books') || workbook.worksheets[0];
  const map = headerMap(sheet);
  const books = [];

  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const accession = valueFor(row, map, ['Acc No', 'Accession No', 'Accession Number']);
    if (!accession) continue;
    books.push({
      accession,
      title: valueFor(row, map, ['Title Gujarati', 'Title English', 'Title', 'Book Name']),
    });
  }
  return books;
}

function styleTable(sheet, widths) {
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: 'A1', to: `${String.fromCharCode(64 + widths.length)}1` };
  sheet.getRow(1).height = 24;
  sheet.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA61E4D' } };
    cell.alignment = { vertical: 'middle' };
  });
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
}

function addInfoSheet(workbook, summary) {
  const sheet = workbook.addWorksheet('Info');
  sheet.columns = [{ width: 28 }, { width: 74 }];
  const rows = [
    ['Dataset', 'SIMULATED DEMO HISTORY — not historical evidence of library use'],
    ['As of', asOf],
    ['Random seed', String(seed)],
    ['Purpose', 'School-team product testing and demonstration'],
    ['Privacy', 'Uses student name, class and roll only; excludes Aadhaar, DOB, phone and source IDs'],
    ['Audit / cleanup marker', 'All generated member IDs begin with DEMO-'],
    ...summary,
  ];
  sheet.addRows(rows);
  sheet.getColumn(1).font = { bold: true };
  sheet.getRow(1).font = { bold: true, color: { argb: 'FF9C183F' } };
  sheet.eachRow(row => { row.alignment = { vertical: 'top', wrapText: true }; });
}

function makeTransactions(members, books) {
  const statuses = shuffle([
    ...Array(116).fill('returned_on_time'),
    ...Array(34).fill('returned_late'),
    ...Array(10).fill('issued'),
    ...Array(8).fill('overdue'),
  ]);
  const memberSlots = shuffle(members.flatMap(member => [member, member, member]));
  const selectedBooks = shuffle(books).slice(0, statuses.length);
  if (selectedBooks.length !== statuses.length) {
    throw new Error(`Need ${statuses.length} books but only ${selectedBooks.length} are available.`);
  }

  return statuses.map((status, index) => {
    let issueDate;
    let returnDate = '';
    if (status === 'returned_on_time') {
      issueDate = schoolDay(randomDate(addDays(asOf, -90), addDays(asOf, -16)));
      returnDate = addDays(issueDate, randomInt(5, 15));
      if (isSunday(returnDate)) returnDate = addDays(returnDate, -1);
    } else if (status === 'returned_late') {
      issueDate = schoolDay(randomDate(addDays(asOf, -90), addDays(asOf, -30)));
      returnDate = addDays(issueDate, randomInt(16, 29));
      if (isSunday(returnDate)) returnDate = addDays(returnDate, returnDate < asOf ? 1 : -1);
    } else if (status === 'issued') {
      issueDate = schoolDay(randomDate(addDays(asOf, -14), addDays(asOf, -1)));
    } else {
      issueDate = schoolDay(randomDate(addDays(asOf, -35), addDays(asOf, -17)));
    }

    const dueDate = addDays(issueDate, 15);
    const labels = {
      returned_on_time: 'Returned on time',
      returned_late: 'Returned late',
      issued: 'Issued',
      overdue: 'Overdue',
    };
    return {
      accession: selectedBooks[index].accession,
      bookTitle: selectedBooks[index].title,
      memberId: memberSlots[index].memberId,
      memberName: memberSlots[index].name,
      className: memberSlots[index].className,
      issueDate,
      dueDate,
      returnDate,
      status: labels[status],
      issuedBy: 'Simulated demo seed',
    };
  }).sort((left, right) => left.issueDate.localeCompare(right.issueDate) || left.accession.localeCompare(right.accession));
}

async function writeMembers(members) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SNGH Library Management demo-data generator';
  const sheet = workbook.addWorksheet('Members');
  sheet.addRow(['Member ID', 'Name', 'Type', 'Class', 'Roll No', 'Phone', 'Status']);
  for (const member of members) {
    sheet.addRow([member.memberId, member.name, member.type, member.className, member.roll, member.phone, member.status]);
  }
  styleTable(sheet, [16, 32, 12, 12, 12, 14, 12]);
  addInfoSheet(workbook, [
    ['Members', String(members.length)],
    ['Grade split', '28 from grade 11; 28 from grade 9'],
  ]);
  await workbook.xlsx.writeFile(path.join(outputDir, 'demo-members.xlsx'));
}

async function writeIssues(transactions) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SNGH Library Management demo-data generator';
  const sheet = workbook.addWorksheet('Issues');
  sheet.addRow(['Acc No', 'Book Title', 'Member ID', 'Member Name', 'Class', 'Issue Date', 'Due Date', 'Return Date', 'Status', 'Issued By']);
  for (const entry of transactions) {
    sheet.addRow([
      entry.accession, entry.bookTitle, entry.memberId, entry.memberName, entry.className,
      entry.issueDate, entry.dueDate, entry.returnDate, entry.status, entry.issuedBy,
    ]);
  }
  styleTable(sheet, [10, 36, 16, 30, 12, 13, 13, 13, 18, 22]);
  addInfoSheet(workbook, [
    ['Transactions', String(transactions.length)],
    ['Returned on time', '116'],
    ['Returned late', '34'],
    ['Currently issued', '10'],
    ['Currently overdue', '8'],
    ['Loan period', 'Due Date is 15 calendar days after Issue Date'],
  ]);
  await workbook.xlsx.writeFile(path.join(outputDir, 'demo-issues.xlsx'));
}

await fs.mkdir(outputDir, { recursive: true });
const memberGroups = await Promise.all(studentSources.map(readStudents));
const members = memberGroups.flat();
const books = await readBooks();
const transactions = makeTransactions(members, books);
await writeMembers(members);
await writeIssues(transactions);

const counts = transactions.reduce((result, entry) => {
  result[entry.status] = (result[entry.status] || 0) + 1;
  return result;
}, {});
const dates = transactions.map(entry => entry.issueDate).sort();
console.log(JSON.stringify({
  asOf,
  members: members.length,
  transactions: transactions.length,
  issueDateRange: [dates[0], dates.at(-1)],
  counts,
  outputs: ['demo-data-output/demo-members.xlsx', 'demo-data-output/demo-issues.xlsx'],
}, null, 2));
