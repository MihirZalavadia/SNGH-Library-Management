import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(toolDir, '..', '..');
let inputDir = path.resolve(projectDir, '..', 'Register images');
let outputDir = path.resolve(projectDir, 'register-extraction-output');
let force = false;
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  const next = () => {
    if (!process.argv[index + 1]) throw new Error(`${argument} needs a value`);
    return process.argv[++index];
  };
  if (argument === '--input') inputDir = path.resolve(next());
  else if (argument === '--output') outputDir = path.resolve(next());
  else if (argument === '--force') force = true;
  else throw new Error(`Unknown option: ${argument}`);
}
const suryaDir = path.join(outputDir, 'surya-pages');
const checkpointDir = path.join(outputDir, 'checkpoints');

function imageSort(a, b) {
  const parts = name => {
    const match = name.match(/^(.*?)(?: \((\d+)\))?(\.[^.]+)$/);
    return match ? [match[1], Number(match[2] || 0)] : [name, 0];
  };
  const [aBase, aCopy] = parts(a);
  const [bBase, bCopy] = parts(b);
  return aBase.localeCompare(bBase, undefined, { numeric: true, sensitivity: 'base' }) || aCopy - bCopy;
}

function checkpointName(imageName) {
  return `${imageName.replace(/[^a-z0-9._-]+/gi, '_')}.json`;
}

function decodeHtml(value) {
  const named = {
    amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"',
  };
  return String(value || '')
    .replace(/<br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|nbsp|quot);/gi, (_, entity) => {
      const key = entity.toLowerCase();
      if (named[key] !== undefined) return named[key];
      const radix = key.startsWith('#x') ? 16 : 10;
      const digits = key.replace(/^#x?/, '');
      const codePoint = Number.parseInt(digits, radix);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function normaliseDigits(value) {
  const pairs = [
    ['૦૧૨૩૪૫૬૭૮૯', '0123456789'],
    ['०१२३४५६७८९', '0123456789'],
  ];
  let result = String(value || '').trim();
  for (const [from, to] of pairs) {
    result = [...result].map(char => {
      const index = from.indexOf(char);
      return index >= 0 ? to[index] : char;
    }).join('');
  }
  return result;
}

function languageOf(text) {
  const value = String(text || '');
  const gujarati = /[\u0a80-\u0aff]/.test(value);
  const hindi = /[\u0900-\u097f]/.test(value);
  const latin = /[A-Za-z]/.test(value);
  const count = [gujarati, hindi, latin].filter(Boolean).length;
  if (count > 1) return 'Mixed';
  if (gujarati) return 'Gujarati';
  if (hindi) return 'Hindi';
  if (latin) return 'English';
  return 'Unknown';
}

function rowsFromSurya(data) {
  const pages = Object.values(data).flat();
  const tables = pages
    .flatMap(page => page.blocks || [])
    .filter(block => block.label === 'Table' && block.html)
    .map(block => block.html);
  const rows = [];
  for (const tableHtml of tables) {
    const bodyRows = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map(rowMatch => [...rowMatch[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
        .map(match => decodeHtml(match[1])))
      .filter(cells => cells.length);
    const headerRows = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map(match => [...match[1].matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)]
        .map(cell => decodeHtml(cell[1])))
      .filter(cells => cells.length);
    const semanticHeader = headerRows.find(cells => cells.some(cell => (
      /name\s+of\s+(?:the\s+)?book|book|પુસ્તક|पुस्तक/i.test(cell)
    )));
    const semanticTitleIndex = semanticHeader?.findIndex(cell => (
      /name\s+of\s+(?:the\s+)?book|book|પુસ્તક|पुस्तक/i.test(cell)
    )) ?? -1;
    const accessionIndexes = bodyRows.map(cells => (
      cells.slice(0, 3).findIndex(cell => /\d{1,6}/.test(normaliseDigits(cell)))
    )).filter(index => index >= 0);
    const commonAccessionIndex = accessionIndexes.length
      ? accessionIndexes.sort((a, b) => (
          accessionIndexes.filter(value => value === b).length
          - accessionIndexes.filter(value => value === a).length
        ))[0]
      : 0;
    let titleOffsetOneVotes = 0;
    let titleOffsetTwoVotes = 0;
    for (const cells of bodyRows) {
      const index = cells.slice(0, 3).findIndex(cell => /\d{1,6}/.test(normaliseDigits(cell)));
      if (index < 0) continue;
      if (cells[index + 1]) titleOffsetOneVotes++;
      else if (cells[index + 2]) titleOffsetTwoVotes++;
    }
    const inferredTitleOffset = titleOffsetTwoVotes > titleOffsetOneVotes ? 2 : 1;

    for (const cells of bodyRows) {
      // Some pages include a repeated library-group column before Acc No. Find
      // the first plausible accession value instead of assuming column zero.
      let accessionIndex = cells.slice(0, 3).findIndex(cell => /\d{1,6}/.test(normaliseDigits(cell)));
      const accession = accessionIndex >= 0
        ? normaliseDigits(cells[accessionIndex]).match(/\d{1,6}/)?.[0] || ''
        : '';
      // Surya may emit either No./Section/Title/Writer/Publisher or the cropped
      // No./Title/Writer form. Prefer the semantic title header so a missing
      // Section column cannot shift Writer into Title.
      let titleIndex = accessionIndex >= 0
        ? accessionIndex + inferredTitleOffset
        : accessionIndexes.length
          ? commonAccessionIndex + inferredTitleOffset
          : semanticTitleIndex;
      if (titleIndex >= cells.length && semanticTitleIndex >= 0) titleIndex = semanticTitleIndex;
      // A focused crop can improve title recognition while causing the model to
      // leave the accession cells blank. Preserve substantive body rows in
      // visual order; the verified photographed page range restores Acc No.
      if (accessionIndex < 0 && titleIndex >= 0 && cells[titleIndex]
        && !/name\s+of\s+(?:the\s+)?book/i.test(cells[titleIndex])) {
        accessionIndex = Math.max(0, titleIndex - 2);
      }
      if (accessionIndex < 0 || titleIndex < 0) continue;
      const title = cells[titleIndex] || '';
      const incomplete = !title;
      rows.push({
        accession_no: accession,
        title_exact: title,
        language: languageOf(title),
        author_exact: cells[titleIndex + 1] || '',
        publisher_exact: cells[titleIndex + 2] || '',
        category_exact: '',
        price_exact: cells[titleIndex + 3] || '',
        year_exact: '',
        remarks_exact: '',
        confidence: 'low',
        needs_review: true,
        review_reason: incomplete
          ? 'Local Surya OCR produced an incomplete row; verify every field against the source image.'
          : 'Local Surya OCR is an unverified transcription; verify every field against the source image.',
      });
    }
  }
  return rows;
}

async function findResultsJson(folder) {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  for (const entry of entries) {
    const fullPath = path.join(folder, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === 'results.json') return fullPath;
    if (entry.isDirectory()) {
      const nested = await findResultsJson(fullPath);
      if (nested) return nested;
    }
  }
  return null;
}

async function main() {
  const images = (await readdir(inputDir, { withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.(jpe?g|png|webp)$/i.test(entry.name))
    .map(entry => entry.name)
    .sort(imageSort);
  await mkdir(checkpointDir, { recursive: true });

  let imported = 0;
  let skipped = 0;
  let rows = 0;
  for (let index = 0; index < images.length; index++) {
    const sourceImage = images[index];
    const pageDir = path.join(suryaDir, `page-${String(index + 1).padStart(3, '0')}`);
    const resultsPath = await findResultsJson(pageDir);
    if (!resultsPath) continue;

    const checkpointPath = path.join(checkpointDir, checkpointName(sourceImage));
    if (!force) {
      try {
        const existing = JSON.parse(await readFile(checkpointPath, 'utf8'));
        if (existing.result?.rows) {
          skipped++;
          continue;
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn(`Replacing unreadable checkpoint: ${checkpointPath}`);
      }
    }

    const result = rowsFromSurya(JSON.parse(await readFile(resultsPath, 'utf8')));
    if (!result.length) {
      console.warn(`[${index + 1}/${images.length}] no book rows found: ${sourceImage}`);
      continue;
    }
    const checkpoint = {
      source_image: sourceImage,
      model: 'Surya OCR 2 GGUF (local)',
      pass_count: 1,
      extracted_at: new Date().toISOString(),
      result: {
        page_label: null,
        page_notes: 'Local automated OCR. Every row must be checked against the source photograph before approval.',
        rows: result,
      },
    };
    await writeFile(checkpointPath, `${JSON.stringify(checkpoint, null, 2)}\n`, 'utf8');
    imported++;
    rows += result.length;
    console.log(`[${index + 1}/${images.length}] checkpoint: ${sourceImage} (${result.length} rows)`);
  }
  console.log(`Surya import complete: ${imported} new page(s), ${rows} row(s); ${skipped} existing checkpoint(s) preserved.`);
}

main().catch(error => {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
});
