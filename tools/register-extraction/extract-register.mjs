import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(toolDir, '..', '..');
const defaults = {
  input: path.resolve(projectDir, '..', 'Register images'),
  output: path.resolve(projectDir, 'register-extraction-output'),
  model: process.env.OPENAI_MODEL || 'gpt-5.6-terra',
  passes: 2,
  limit: 0,
  inventory: false,
  checkpointsOnly: false,
  force: false,
};

function parseArgs(argv) {
  const opts = { ...defaults };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (!argv[i + 1]) throw new Error(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === '--input') opts.input = path.resolve(next());
    else if (arg === '--output') opts.output = path.resolve(next());
    else if (arg === '--model') opts.model = next();
    else if (arg === '--passes') opts.passes = Number(next());
    else if (arg === '--limit') opts.limit = Number(next());
    else if (arg === '--inventory') opts.inventory = true;
    else if (arg === '--checkpoints-only') opts.checkpointsOnly = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (![1, 2].includes(opts.passes)) throw new Error('--passes must be 1 or 2');
  if (!Number.isInteger(opts.limit) || opts.limit < 0) throw new Error('--limit must be a whole number');
  return opts;
}

function usage() {
  return `Register image extraction

Usage:
  npm run register:inventory
  npm run register:extract -- [--limit 2] [--passes 1|2] [--force]

Options:
  --input <folder>   Image folder (default: ../Register images)
  --output <folder>  Checkpoints and review workbook output folder
  --model <id>       OpenAI vision model (default: OPENAI_MODEL or gpt-5.6-terra)
  --passes <1|2>     Extract once or extract + independent verification (default: 2)
  --limit <number>   Process only the first N images; useful for a trial
  --force            Reprocess images even when a checkpoint exists
  --inventory        List images only; makes no API calls
  --checkpoints-only Build Excel from existing local checkpoints; no API calls

OPENAI_API_KEY is read from the environment and is never written to disk.`;
}

const nullableString = { type: ['string', 'null'] };
const registerSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['page_label', 'rows', 'page_notes'],
  properties: {
    page_label: nullableString,
    page_notes: { type: 'string' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'accession_no', 'title_exact', 'language', 'author_exact',
          'publisher_exact', 'category_exact', 'price_exact', 'year_exact',
          'remarks_exact', 'confidence', 'needs_review', 'review_reason',
        ],
        properties: {
          accession_no: { type: 'string' },
          title_exact: { type: 'string' },
          language: { type: 'string', enum: ['Gujarati', 'Hindi', 'English', 'Mixed', 'Unknown'] },
          author_exact: { type: 'string' },
          publisher_exact: { type: 'string' },
          category_exact: { type: 'string' },
          price_exact: { type: 'string' },
          year_exact: { type: 'string' },
          remarks_exact: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          needs_review: { type: 'boolean' },
          review_reason: { type: 'string' },
        },
      },
    },
  },
};

const extractionPrompt = `Read this photographed school library accession register page row by row.

Accuracy rules:
- Transcribe what is visibly written; do not translate, modernize, autocomplete, or invent text.
- accession_no is the unique accession/book number, not a row count, price, or year.
- Preserve Gujarati, Hindi, and English spelling exactly as seen.
- Use an empty string for a missing field.
- If any character or column assignment is uncertain, keep the best literal reading, set needs_review=true, lower confidence, and explain briefly in review_reason.
- Include every actual book row exactly once. Ignore headings, totals, signatures, and blank rows.
- Do not infer category, year, author, or publisher from general knowledge.
- page_label may contain the visible page/register number, otherwise null.`;

function verificationPrompt(firstPass) {
  return `Independently re-read the same register photograph and verify the draft OCR JSON below.
Correct transcription, row boundaries, omitted rows, duplicate rows, and especially accession numbers.
Do not trust the draft when it disagrees with the photograph. Apply the same literal-transcription and uncertainty rules.

DRAFT OCR JSON:
${JSON.stringify(firstPass)}`;
}

async function listImages(folder) {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries
    .filter(e => e.isFile() && /\.(jpe?g|png|webp)$/i.test(e.name))
    .map(e => e.name)
    .sort((a, b) => {
      // WhatsApp adds " (1)", " (2)" after the first photo with the same
      // timestamp. Sort the unsuffixed original first so --limit 1 starts
      // with the first register page.
      const parts = name => {
        const match = name.match(/^(.*?)(?: \((\d+)\))?(\.[^.]+)$/);
        return match ? [match[1], Number(match[2] || 0)] : [name, 0];
      };
      const [aBase, aCopy] = parts(a);
      const [bBase, bCopy] = parts(b);
      return aBase.localeCompare(bBase, undefined, { numeric: true, sensitivity: 'base' }) || aCopy - bCopy;
    });
}

function responseText(response) {
  if (typeof response.output_text === 'string' && response.output_text) return response.output_text;
  for (const item of response.output || []) {
    for (const part of item.content || []) {
      if (part.type === 'output_text' && typeof part.text === 'string') return part.text;
    }
  }
  throw new Error('The API response did not contain output text');
}

async function callVision({ apiKey, model, imagePath, prompt }) {
  const image = await readFile(imagePath);
  const ext = path.extname(imagePath).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      store: false,
      input: [{
        role: 'user',
        content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: `data:${mime};base64,${image.toString('base64')}`, detail: 'original' },
        ],
      }],
      text: {
        format: {
          type: 'json_schema',
          name: 'library_register_page',
          strict: true,
          schema: registerSchema,
        },
      },
      max_output_tokens: 12000,
    }),
  });
  const body = await response.json();
  if (!response.ok) {
    const message = body?.error?.message || JSON.stringify(body);
    throw new Error(`OpenAI API ${response.status}: ${message}`);
  }
  return JSON.parse(responseText(body));
}

const digitPairs = [
  ['૦૧૨૩૪૫૬૭૮૯', '0123456789'],
  ['०१२३४५६७८९', '0123456789'],
];

function normaliseDigits(value) {
  let result = String(value ?? '').trim();
  for (const [from, to] of digitPairs) {
    result = [...result].map(char => {
      const index = from.indexOf(char);
      return index >= 0 ? to[index] : char;
    }).join('');
  }
  return result.replace(/\.0+$/, '');
}

function checkpointName(imageName) {
  return `${imageName.replace(/[^a-z0-9._-]+/gi, '_')}.json`;
}

function collectRows(pages) {
  const rows = [];
  for (const page of pages) {
    for (const source of page.result.rows || []) {
      const accNo = normaliseDigits(source.accession_no);
      const title = String(source.title_exact || '').trim();
      const indic = /[\u0900-\u097f\u0a80-\u0aff]/.test(title);
      rows.push({
        approved: '',
        source_image: page.source_image,
        acc_no: accNo,
        title_gu: indic ? title : '',
        title_en: indic ? '' : title,
        author: String(source.author_exact || '').trim(),
        publisher: String(source.publisher_exact || '').trim(),
        category: String(source.category_exact || '').trim(),
        price: String(source.price_exact || '').trim(),
        year: String(source.year_exact || '').trim(),
        status: 'Available',
        remarks: String(source.remarks_exact || '').trim(),
        language: source.language,
        confidence: source.confidence,
        needs_review: source.needs_review ? 'YES' : 'NO',
        review_reason: String(source.review_reason || '').trim(),
        validation: '',
      });
    }
  }

  const byAcc = new Map();
  for (const row of rows) {
    if (!byAcc.has(row.acc_no)) byAcc.set(row.acc_no, []);
    byAcc.get(row.acc_no).push(row);
  }
  const byImage = new Map();
  for (const row of rows) {
    if (!byImage.has(row.source_image)) byImage.set(row.source_image, []);
    byImage.get(row.source_image).push(row);
  }
  for (const row of rows) {
    const issues = [];
    if (!/^\d+$/.test(row.acc_no)) issues.push('Acc No is not numeric');
    if (!row.title_gu && !row.title_en) issues.push('Title is blank');
    if ((byAcc.get(row.acc_no) || []).length > 1) issues.push('Duplicate Acc No in extraction');
    if (row.confidence !== 'high') issues.push(`${row.confidence} OCR confidence`);
    if (row.needs_review === 'YES') issues.push('OCR requested review');
    row.validation = issues.join('; ');
  }
  for (const imageRows of byImage.values()) {
    const numeric = imageRows
      .filter(r => /^\d+$/.test(r.acc_no))
      .sort((a, b) => Number(a.acc_no) - Number(b.acc_no));
    for (let i = 1; i < numeric.length; i++) {
      if (Number(numeric[i].acc_no) !== Number(numeric[i - 1].acc_no) + 1) {
        const message = `Possible within-page sequence gap after ${numeric[i - 1].acc_no}`;
        numeric[i].validation = [numeric[i].validation, message].filter(Boolean).join('; ');
      }
    }
  }
  const numericRows = rows
    .filter(row => /^\d+$/.test(row.acc_no))
    .sort((a, b) => Number(a.acc_no) - Number(b.acc_no));
  for (let i = 1; i < numericRows.length; i++) {
    const previous = Number(numericRows[i - 1].acc_no);
    const current = Number(numericRows[i].acc_no);
    if (current > previous + 1) {
      const range = current > previous + 2 ? `${previous + 1}-${current - 1}` : String(previous + 1);
      const message = `Possible register sequence gap: missing ${range}`;
      numericRows[i].validation = [numericRows[i].validation, message].filter(Boolean).join('; ');
    }
  }
  return rows.sort((a, b) => {
    const an = /^\d+$/.test(a.acc_no) ? Number(a.acc_no) : Number.MAX_SAFE_INTEGER;
    const bn = /^\d+$/.test(b.acc_no) ? Number(b.acc_no) : Number.MAX_SAFE_INTEGER;
    return an - bn || a.acc_no.localeCompare(b.acc_no);
  });
}

function styleHeader(ws) {
  const header = ws.getRow(1);
  header.height = 24;
  header.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA61E4D' } };
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: 'A1', to: 'Q1' };
}

async function writeReviewWorkbook(outputDir, pages) {
  const rows = collectRows(pages);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SNGH Library register extraction';
  const ws = wb.addWorksheet('Review');
  ws.columns = [
    { header: 'Approved', key: 'approved', width: 11 },
    { header: 'Source Image', key: 'source_image', width: 43 },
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
    { header: 'Language', key: 'language', width: 12 },
    { header: 'Confidence', key: 'confidence', width: 12 },
    { header: 'Needs Review', key: 'needs_review', width: 14 },
    { header: 'OCR Notes', key: 'review_reason', width: 35 },
    { header: 'Validation', key: 'validation', width: 44 },
  ];
  rows.forEach(row => ws.addRow(row));
  styleHeader(ws);
  ws.getColumn('approved').dataValidation = undefined;
  for (let row = 2; row <= ws.rowCount; row++) {
    ws.getCell(row, 1).dataValidation = {
      type: 'list', allowBlank: true, formulae: ['"YES,NO"'],
    };
    if (ws.getCell(row, 17).value) {
      ws.getRow(row).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE5E5' } };
    }
  }

  const guide = wb.addWorksheet('Instructions');
  [
    ['REGISTER OCR REVIEW — DO NOT IMPORT THIS FILE DIRECTLY'],
    ['1. Compare every row with Source Image. Red rows have an automatic warning.'],
    ['2. Correct Acc No, title, author, publisher, price and other text in this sheet.'],
    ['3. Set Approved to YES only after that row matches the photograph.'],
    ['4. Run: npm run register:finalize'],
    ['5. Import the generated books-import-ready.xlsx in the app Books import.'],
    ['6. Import current loans separately through the Issued Books template; book status is not set to Issued by the Books file.'],
    [`Images processed: ${pages.length}`],
    [`Rows extracted: ${rows.length}`],
  ].forEach(values => guide.addRow(values));
  guide.getColumn(1).width = 115;
  guide.getRow(1).font = { bold: true, size: 13 };

  const file = path.join(outputDir, 'register-books-review.xlsx');
  await wb.xlsx.writeFile(file);
  return { file, rows };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    return;
  }
  let images = await listImages(opts.input);
  if (opts.limit) images = images.slice(0, opts.limit);
  console.log(`Found ${images.length} register image(s) in ${opts.input}`);
  if (opts.inventory) {
    images.forEach((name, index) => console.log(`${String(index + 1).padStart(2, '0')}  ${name}`));
    return;
  }
  await mkdir(opts.output, { recursive: true });
  const checkpointDir = path.join(opts.output, 'checkpoints');
  await mkdir(checkpointDir, { recursive: true });

  const pages = [];
  const missing = [];
  for (let index = 0; index < images.length; index++) {
    const sourceImage = images[index];
    const checkpoint = path.join(checkpointDir, checkpointName(sourceImage));
    if (!opts.force) {
      try {
        const saved = JSON.parse(await readFile(checkpoint, 'utf8'));
        if (saved.result?.rows) {
          pages.push(saved);
          console.log(`[${index + 1}/${images.length}] checkpoint: ${sourceImage} (${saved.result.rows.length} rows)`);
          continue;
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable checkpoint ${checkpoint}: ${error.message}`);
      }
    }

    if (opts.checkpointsOnly) {
      missing.push(sourceImage);
      console.log(`[${index + 1}/${images.length}] missing:    ${sourceImage}`);
      continue;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(`OPENAI_API_KEY is not set. ${sourceImage} needs extraction; no image was uploaded and no API call was made.`);
    }
    console.log(`[${index + 1}/${images.length}] extracting: ${sourceImage}`);
    const imagePath = path.join(opts.input, sourceImage);
    const firstPass = await callVision({ apiKey, model: opts.model, imagePath, prompt: extractionPrompt });
    let result = firstPass;
    if (opts.passes === 2) {
      console.log(`[${index + 1}/${images.length}] verifying:  ${sourceImage}`);
      result = await callVision({ apiKey, model: opts.model, imagePath, prompt: verificationPrompt(firstPass) });
    }
    const saved = {
      source_image: sourceImage,
      model: opts.model,
      pass_count: opts.passes,
      extracted_at: new Date().toISOString(),
      result,
    };
    await writeFile(checkpoint, `${JSON.stringify(saved, null, 2)}\n`, 'utf8');
    pages.push(saved);
    console.log(`[${index + 1}/${images.length}] saved:       ${result.rows.length} rows`);
  }

  if (!pages.length) {
    throw new Error('No completed local checkpoints were found; no workbook was created.');
  }
  const { file, rows } = await writeReviewWorkbook(opts.output, pages);
  const warnings = rows.filter(row => row.validation).length;
  console.log(`Review workbook: ${file}`);
  console.log(`Extracted ${rows.length} rows; ${warnings} row(s) have automatic warnings.`);
  if (missing.length) console.log(`Local checkpoint progress: ${pages.length}/${images.length} pages (${missing.length} remaining).`);
  console.log('Review against the photographs, set Approved=YES, then run npm run register:finalize');
}

main().catch(error => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
