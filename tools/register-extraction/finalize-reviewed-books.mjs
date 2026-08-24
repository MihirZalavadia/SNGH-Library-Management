import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(toolDir, '..', '..');
const outputDir = path.resolve(projectDir, 'register-extraction-output');
const inputFile = path.resolve(process.argv[2] || path.join(outputDir, 'register-books-review.xlsx'));
const outputFile = path.resolve(process.argv[3] || path.join(outputDir, 'books-import-ready.xlsx'));

function text(value) {
  if (value == null) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join('').trim();
    if (value.result != null) return text(value.result);
    if (value.text != null) return String(value.text).trim();
  }
  return String(value).trim();
}

function headerMap(ws) {
  const map = new Map();
  ws.getRow(1).eachCell((cell, column) => map.set(text(cell.value).toLowerCase(), column));
  return map;
}

function styleHeader(ws) {
  ws.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA61E4D' } };
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: 'A1', to: 'J1' };
}

async function main() {
  const reviewWb = new ExcelJS.Workbook();
  await reviewWb.xlsx.readFile(inputFile);
  const review = reviewWb.getWorksheet('Review');
  if (!review) throw new Error('The workbook has no Review sheet');
  const headers = headerMap(review);
  const required = ['approved', 'acc no', 'title (gujarati)', 'title (english)'];
  for (const name of required) {
    if (!headers.has(name)) throw new Error(`Required column missing: ${name}`);
  }
  const get = (row, name) => text(row.getCell(headers.get(name)).value);
  const approved = [];
  const seen = new Map();
  const errors = [];
  for (let rowNumber = 2; rowNumber <= review.rowCount; rowNumber++) {
    const row = review.getRow(rowNumber);
    if (get(row, 'approved').toUpperCase() !== 'YES') continue;
    const accNo = get(row, 'acc no').replace(/\.0+$/, '');
    const titleGu = get(row, 'title (gujarati)');
    const titleEn = get(row, 'title (english)');
    if (!/^\d+$/.test(accNo)) errors.push(`Row ${rowNumber}: Acc No must contain digits only`);
    if (!titleGu && !titleEn) errors.push(`Row ${rowNumber}: title is blank`);
    if (seen.has(accNo)) errors.push(`Rows ${seen.get(accNo)} and ${rowNumber}: duplicate Acc No ${accNo}`);
    seen.set(accNo, rowNumber);
    approved.push({
      acc_no: accNo,
      title_gu: titleGu,
      title_en: titleEn,
      author: get(row, 'author'),
      publisher: get(row, 'publisher'),
      category: get(row, 'category'),
      price: get(row, 'price'),
      year: get(row, 'year'),
      status: 'Available',
      remarks: get(row, 'remarks'),
    });
  }
  if (!approved.length) errors.push('No rows have Approved=YES');
  if (errors.length) throw new Error(`Cannot create import file:\n- ${errors.slice(0, 30).join('\n- ')}`);

  approved.sort((a, b) => Number(a.acc_no) - Number(b.acc_no));
  const wb = new ExcelJS.Workbook();
  const books = wb.addWorksheet('Books');
  books.columns = [
    { header: 'Acc No', key: 'acc_no', width: 11 },
    { header: 'Title (Gujarati)', key: 'title_gu', width: 38 },
    { header: 'Title (English)', key: 'title_en', width: 34 },
    { header: 'Author', key: 'author', width: 25 },
    { header: 'Publisher', key: 'publisher', width: 25 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Price', key: 'price', width: 10 },
    { header: 'Year', key: 'year', width: 9 },
    { header: 'Status', key: 'status', width: 11 },
    { header: 'Remarks', key: 'remarks', width: 24 },
  ];
  approved.forEach(row => books.addRow(row));
  styleHeader(books);
  const instructions = wb.addWorksheet('Instructions');
  [
    ['APP-READY BOOK IMPORT'],
    [`Approved books: ${approved.length}`],
    ['Import this file from Import / Export → Books. Acc No is the unique upsert key.'],
    ['All books enter as Available. Use the separate Issued Books import for current loans.'],
  ].forEach(row => instructions.addRow(row));
  instructions.getColumn(1).width = 105;
  instructions.getRow(1).font = { bold: true, size: 13 };
  await wb.xlsx.writeFile(outputFile);
  console.log(`Created ${outputFile} with ${approved.length} approved book(s).`);
}

main().catch(error => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
