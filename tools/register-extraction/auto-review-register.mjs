import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const toolDir = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(toolDir, '..', '..');
const argumentsList = process.argv.slice(2);
const batch2 = argumentsList.includes('--batch2');
const explicitOutput = argumentsList.find(argument => argument !== '--batch2');
const outputDir = path.join(projectDir, batch2 ? 'register-extraction-output-batch2' : 'register-extraction-output');
const checkpointDir = path.join(outputDir, 'checkpoints');
const outputFile = path.resolve(explicitOutput || path.join(outputDir, 'register-books-reviewed.xlsx'));

const range = (start, end) => Array.from({ length: end - start + 1 }, (_, index) => start + index);

// These ranges were verified against the handwritten accession column in the
// source photographs. Several OCR results dropped or confused a leading digit.
const batch1ExpectedByImage = new Map([
  ['WhatsApp Image 2026-08-22 at 08.25.55.jpeg', range(1747, 1768)],
  ['WhatsApp Image 2026-08-22 at 08.25.55 (1).jpeg', range(1769, 1790)],
  ['WhatsApp Image 2026-08-22 at 08.25.55 (2).jpeg', range(1791, 1812)],
  ['WhatsApp Image 2026-08-22 at 08.25.56.jpeg', range(1813, 1834)],
  ['WhatsApp Image 2026-08-22 at 08.25.56 (1).jpeg', range(1879, 1900)],
  ['WhatsApp Image 2026-08-22 at 08.25.56 (2).jpeg', range(1835, 1856)],
  ['WhatsApp Image 2026-08-22 at 08.25.56 (3).jpeg', range(1857, 1878)],
  ['WhatsApp Image 2026-08-22 at 08.25.57.jpeg', range(1901, 1922)],
  ['WhatsApp Image 2026-08-22 at 08.25.57 (1).jpeg', range(1923, 1944)],
  ['WhatsApp Image 2026-08-22 at 08.25.57 (2).jpeg', range(1945, 1966)],
  ['WhatsApp Image 2026-08-22 at 08.25.58.jpeg', range(1967, 1987)],
  ['WhatsApp Image 2026-08-22 at 08.25.58 (1).jpeg', range(1998, 2015)],
  ['WhatsApp Image 2026-08-22 at 08.25.59.jpeg', range(2016, 2031)],
  ['WhatsApp Image 2026-08-22 at 08.25.59 (1).jpeg', range(2026, 2043)],
  ['WhatsApp Image 2026-08-22 at 08.25.59 (2).jpeg', range(2012, 2025)],
  ['WhatsApp Image 2026-08-22 at 08.26.00.jpeg', range(2066, 2087)],
  ['WhatsApp Image 2026-08-22 at 08.26.00 (1).jpeg', range(2044, 2065)],
  ['WhatsApp Image 2026-08-22 at 08.26.00 (2).jpeg', [...range(2088, 2099), ...range(3000, 3009)]],
  ['WhatsApp Image 2026-08-22 at 08.26.01.jpeg', range(3032, 3053)],
  ['WhatsApp Image 2026-08-22 at 08.26.01 (1).jpeg', range(3010, 3031)],
  ['WhatsApp Image 2026-08-22 at 08.26.01 (2).jpeg', range(3054, 3075)],
  ['WhatsApp Image 2026-08-22 at 08.26.02.jpeg', range(3076, 3097)],
  ['WhatsApp Image 2026-08-22 at 08.26.02 (1).jpeg', range(3098, 3119)],
  ['WhatsApp Image 2026-08-22 at 08.26.02 (2).jpeg', range(3120, 3141)],
  ['WhatsApp Image 2026-08-22 at 08.26.03.jpeg', range(3186, 3207)],
  ['WhatsApp Image 2026-08-22 at 08.26.03 (1).jpeg', range(3142, 3163)],
  ['WhatsApp Image 2026-08-22 at 08.26.03 (2).jpeg', range(3164, 3185)],
  ['WhatsApp Image 2026-08-22 at 08.26.04.jpeg', range(3252, 3273)],
  ['WhatsApp Image 2026-08-22 at 08.26.04 (1).jpeg', range(3208, 3229)],
  ['WhatsApp Image 2026-08-22 at 08.26.04 (2).jpeg', range(3230, 3251)],
  ['WhatsApp Image 2026-08-22 at 08.26.05.jpeg', range(3296, 3317)],
  ['WhatsApp Image 2026-08-22 at 08.26.05 (1).jpeg', range(3274, 3295)],
  ['WhatsApp Image 2026-08-22 at 08.26.06.jpeg', range(3318, 3339)],
  ['WhatsApp Image 2026-08-22 at 08.26.06 (1).jpeg', range(3340, 3361)],
  ['WhatsApp Image 2026-08-22 at 08.26.06 (2).jpeg', range(3362, 3383)],
  ['WhatsApp Image 2026-08-22 at 08.26.07.jpeg', range(3384, 3405)],
  ['WhatsApp Image 2026-08-22 at 08.26.07 (1).jpeg', range(3406, 3427)],
  ['WhatsApp Image 2026-08-22 at 08.26.07 (2).jpeg', range(3428, 3449)],
  ['WhatsApp Image 2026-08-22 at 08.26.08.jpeg', range(3450, 3471)],
  ['WhatsApp Image 2026-08-22 at 08.26.08 (1).jpeg', range(3494, 3515)],
  ['WhatsApp Image 2026-08-22 at 08.26.08 (2).jpeg', range(3472, 3493)],
  // 08.26.09.jpeg is a second photograph of 3494-3515 and was ignored upstream.
  ['WhatsApp Image 2026-08-22 at 08.26.09 (1).jpeg', range(3516, 3537)],
  ['WhatsApp Image 2026-08-22 at 08.26.10.jpeg', range(3538, 3557)],
  ['WhatsApp Image 2026-08-22 at 08.26.10 (1).jpeg', range(3602, 3623)],
  ['WhatsApp Image 2026-08-22 at 08.26.10 (2).jpeg', range(3558, 3579)],
  ['WhatsApp Image 2026-08-22 at 08.26.10 (3).jpeg', range(3580, 3601)],
  ['WhatsApp Image 2026-08-22 at 08.26.11.jpeg', range(3668, 3689)],
  ['WhatsApp Image 2026-08-22 at 08.26.11 (1).jpeg', range(3646, 3667)],
  ['WhatsApp Image 2026-08-22 at 08.26.11 (2).jpeg', range(3624, 3645)],
  ['WhatsApp Image 2026-08-22 at 08.26.12.jpeg', range(3690, 3711)],
  ['WhatsApp Image 2026-08-22 at 08.26.12 (1).jpeg', range(3712, 3733)],
  ['WhatsApp Image 2026-08-22 at 08.26.12 (2).jpeg', range(3734, 3755)],
  ['WhatsApp Image 2026-08-22 at 08.26.13.jpeg', range(3756, 3777)],
  ['WhatsApp Image 2026-08-22 at 08.26.13 (1).jpeg', range(3778, 3799)],
  ['WhatsApp Image 2026-08-22 at 08.26.13 (2).jpeg', range(3800, 3821)],
  ['WhatsApp Image 2026-08-22 at 08.26.13 (3).jpeg', range(3822, 3843)],
  // 08.26.14.jpeg is another photograph of the same 3822-3843 page.
  ['WhatsApp Image 2026-08-22 at 08.26.14.jpeg', range(3822, 3843)],
  ['WhatsApp Image 2026-08-22 at 08.26.14 (1).jpeg', range(3844, 3865)],
  ['WhatsApp Image 2026-08-22 at 08.26.14 (2).jpeg', range(3866, 3887)],
  ['WhatsApp Image 2026-08-22 at 08.26.15.jpeg', range(3888, 3909)],
  ['WhatsApp Image 2026-08-22 at 08.26.15 (1).jpeg', range(3910, 3931)],
  ['WhatsApp Image 2026-08-22 at 08.26.15 (2).jpeg', range(3932, 3953)],
  ['WhatsApp Image 2026-08-22 at 08.26.16.jpeg', range(3954, 3975)],
]);

// Batch 2 contains a complete, continuous accession run from 1 through 775.
// The photographs were received out of numerical order, so each visible page
// range was checked against its accession column before OCR reconciliation.
const batch2ExpectedByImage = new Map([
  ['WhatsApp Image 2026-08-31 at 12.09.40.jpeg', range(751, 775)],
  ['WhatsApp Image 2026-08-31 at 12.09.41.jpeg', range(701, 725)],
  ['WhatsApp Image 2026-08-31 at 12.09.41 (1).jpeg', range(726, 750)],
  ['WhatsApp Image 2026-08-31 at 12.09.41 (2).jpeg', range(676, 700)],
  ['WhatsApp Image 2026-08-31 at 12.09.42.jpeg', range(651, 675)],
  ['WhatsApp Image 2026-08-31 at 12.09.43.jpeg', range(601, 625)],
  ['WhatsApp Image 2026-08-31 at 12.09.43 (1).jpeg', range(576, 600)],
  ['WhatsApp Image 2026-08-31 at 12.09.44.jpeg', range(626, 650)],
  ['WhatsApp Image 2026-08-31 at 12.09.44 (1).jpeg', range(551, 575)],
  ['WhatsApp Image 2026-08-31 at 12.09.45.jpeg', range(526, 550)],
  ['WhatsApp Image 2026-08-31 at 12.09.46.jpeg', range(476, 500)],
  ['WhatsApp Image 2026-08-31 at 12.09.47.jpeg', range(501, 525)],
  ['WhatsApp Image 2026-08-31 at 12.09.48.jpeg', range(451, 475)],
  ['WhatsApp Image 2026-08-31 at 12.09.48 (1).jpeg', range(401, 425)],
  ['WhatsApp Image 2026-08-31 at 12.09.48 (2).jpeg', range(426, 450)],
  ['WhatsApp Image 2026-08-31 at 12.09.49.jpeg', range(376, 400)],
  ['WhatsApp Image 2026-08-31 at 12.09.49 (1).jpeg', range(351, 375)],
  ['WhatsApp Image 2026-08-31 at 12.09.50.jpeg', range(301, 325)],
  ['WhatsApp Image 2026-08-31 at 12.09.51.jpeg', range(326, 350)],
  ['WhatsApp Image 2026-08-31 at 12.09.51 (1).jpeg', range(276, 300)],
  ['WhatsApp Image 2026-08-31 at 12.09.52.jpeg', range(251, 275)],
  ['WhatsApp Image 2026-08-31 at 12.09.52 (1).jpeg', range(201, 225)],
  ['WhatsApp Image 2026-08-31 at 12.09.53.jpeg', range(226, 250)],
  ['WhatsApp Image 2026-08-31 at 12.09.53 (1).jpeg', range(176, 200)],
  ['WhatsApp Image 2026-08-31 at 12.09.53 (2).jpeg', range(151, 175)],
  ['WhatsApp Image 2026-08-31 at 12.09.53 (3).jpeg', range(101, 125)],
  ['WhatsApp Image 2026-08-31 at 12.09.54.jpeg', range(126, 150)],
  ['WhatsApp Image 2026-08-31 at 12.09.54 (1).jpeg', range(76, 100)],
  ['WhatsApp Image 2026-08-31 at 12.09.54 (2).jpeg', range(51, 75)],
  ['WhatsApp Image 2026-08-31 at 12.09.55.jpeg', range(1, 25)],
  ['WhatsApp Image 2026-08-31 at 12.09.55 (1).jpeg', range(26, 50)],
]);

// Pages where OCR omitted or split rows need an explicit visual-order map.
// A null entry means the OCR row is a duplicate fragment and is discarded.
const batch1ManualAccByImage = new Map([
  ['WhatsApp Image 2026-08-22 at 08.25.55 (1).jpeg', range(1769, 1789)],
  ['WhatsApp Image 2026-08-22 at 08.25.59.jpeg', [...range(2016, 2028), 2031]],
  ['WhatsApp Image 2026-08-22 at 08.25.59 (2).jpeg', [...range(2012, 2022), 2024, 2025]],
  ['WhatsApp Image 2026-08-22 at 08.26.00.jpeg', [...range(2066, 2072), null, ...range(2073, 2087)]],
  ['WhatsApp Image 2026-08-22 at 08.26.00 (2).jpeg', [...range(2088, 2099), 3000, 3001, null, ...range(3002, 3009)]],
  ['WhatsApp Image 2026-08-22 at 08.26.02.jpeg', [3076, 3077, 3078, 3080, 3081, 3082, 3083, 3084, 3086, 3087, 3088, 3090, 3091, 3092, 3093, 3094, 3096, 3097]],
  ['WhatsApp Image 2026-08-22 at 08.26.02 (1).jpeg', [...range(3098, 3101), ...range(3103, 3119)]],
  ['WhatsApp Image 2026-08-22 at 08.26.03 (1).jpeg', [...range(3142, 3158), 3162]],
  ['WhatsApp Image 2026-08-22 at 08.26.03 (2).jpeg', range(3165, 3185)],
  ['WhatsApp Image 2026-08-22 at 08.26.04 (2).jpeg', [3230, 3231, 3232, 3233, 3234, 3235, 3236, 3238, 3239, 3240, 3241, 3242, 3243, 3244, 3245, 3246, 3247, 3248, 3250, 3251]],
  ['WhatsApp Image 2026-08-22 at 08.26.08.jpeg', [...range(3450, 3458), ...range(3460, 3470)]],
  ['WhatsApp Image 2026-08-22 at 08.26.10 (2).jpeg', [...range(3558, 3568), ...range(3570, 3579)]],
  ['WhatsApp Image 2026-08-22 at 08.26.13 (2).jpeg', [...range(3800, 3808), ...range(3810, 3821)]],
  ['WhatsApp Image 2026-08-22 at 08.26.13 (3).jpeg', [3822, 3823, 3824, 3825, 3826, 3830, 3831, 3832, 3833, 3834, 3835, 3836, 3837, 3838, 3840, 3841, 3842]],
]);

// Surya emitted a header or trailing fragment on five Batch 2 pages, and
// merged the title lines for accessions 88-89 on another. These maps keep the genuine
// 25 register lines aligned while discarding only the non-book fragments.
const batch2ManualAccByImage = new Map([
  ['WhatsApp Image 2026-08-31 at 12.09.51 (1).jpeg', [null, ...range(276, 300)]],
  ['WhatsApp Image 2026-08-31 at 12.09.53.jpeg', [null, ...range(226, 250)]],
  ['WhatsApp Image 2026-08-31 at 12.09.54.jpeg', [...range(126, 150), null]],
  ['WhatsApp Image 2026-08-31 at 12.09.54 (1).jpeg', [...range(76, 88), ...range(90, 100)]],
  ['WhatsApp Image 2026-08-31 at 12.09.55.jpeg', [null, ...range(1, 25)]],
  ['WhatsApp Image 2026-08-31 at 12.09.55 (1).jpeg', [...range(26, 50), null]],
]);

// This duplicate photograph produced the same placeholder title for every row.
// The clearer photograph of the page is retained instead.
const batch1ExcludedCandidateImages = new Set(['WhatsApp Image 2026-08-22 at 08.26.14.jpeg']);
const expectedByImage = batch2 ? batch2ExpectedByImage : batch1ExpectedByImage;
const manualAccByImage = batch2 ? batch2ManualAccByImage : batch1ManualAccByImage;
const excludedCandidateImages = batch2 ? new Set() : batch1ExcludedCandidateImages;

function text(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function digits(value) {
  return text(value).replace(/[^0-9]/g, '');
}

function isDitto(value) {
  const valueText = text(value).replace(/\s/g, '');
  return valueText.length > 0 && /^["'“”‘’`´।॥|¦]+$/u.test(valueText);
}

function isBlankMark(value) {
  const valueText = text(value).replace(/\s/g, '');
  return !valueText || /^[-–—_.:,;]+$/u.test(valueText);
}

function isSubstantive(value) {
  const valueText = text(value);
  return valueText.length >= 2 && /[\p{L}\p{N}]/u.test(valueText) && !/^(?:n\.?b\.?t\.?|unknown)$/iu.test(valueText);
}

function containsIndic(value) {
  return /[\u0900-\u097f\u0a80-\u0aff]/u.test(value);
}

function normalizedComparable(value) {
  return text(value).toLocaleLowerCase('gu-IN').replace(/[^\p{L}\p{N}]+/gu, '');
}

function levenshtein(left, right) {
  const a = [...left];
  const b = [...right];
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

function similarity(left, right) {
  const a = normalizedComparable(left);
  const b = normalizedComparable(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

function accessionCost(rawValue, expected) {
  const raw = digits(rawValue);
  const wanted = String(expected);
  if (!raw) return 2.5;
  if (raw === wanted) return 0;
  if (wanted.endsWith(raw) || raw.endsWith(wanted)) return 0.2 + Math.abs(raw.length - wanted.length) * 0.05;
  return levenshtein(raw, wanted) * 0.55 + Math.abs(raw.length - wanted.length) * 0.05;
}

function alignRows(rows, expected) {
  if (rows.length === expected.length) {
    return rows.map((row, index) => ({ row, accNo: expected[index], cost: accessionCost(row.accession_no, expected[index]), directPosition: true }));
  }
  if (!rows.length) return [];

  const n = rows.length;
  const m = expected.length;
  const dp = Array.from({ length: n }, () => Array(m).fill(Number.POSITIVE_INFINITY));
  const previous = Array.from({ length: n }, () => Array(m).fill(-1));
  for (let j = 0; j < m; j++) dp[0][j] = accessionCost(rows[0].accession_no, expected[j]) + j * 0.65;

  for (let i = 1; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const matchCost = accessionCost(rows[i].accession_no, expected[j]);
      for (let prior = 0; prior <= j; prior++) {
        const advance = j - prior;
        const transition = advance === 0 ? 0.8 : advance === 1 ? 0 : (advance - 1) * 0.65;
        const candidate = dp[i - 1][prior] + transition + matchCost;
        if (candidate < dp[i][j]) {
          dp[i][j] = candidate;
          previous[i][j] = prior;
        }
      }
    }
  }

  let ending = 0;
  let endingCost = Number.POSITIVE_INFINITY;
  for (let j = 0; j < m; j++) {
    const candidate = dp[n - 1][j] + (m - 1 - j) * 0.65;
    if (candidate < endingCost) {
      endingCost = candidate;
      ending = j;
    }
  }

  const mapped = Array(n);
  let expectedIndex = ending;
  for (let i = n - 1; i >= 0; i--) {
    mapped[i] = {
      row: rows[i],
      accNo: expected[expectedIndex],
      cost: accessionCost(rows[i].accession_no, expected[expectedIndex]),
      directPosition: false,
    };
    expectedIndex = previous[i][expectedIndex];
  }
  return mapped;
}

function cleanField(value) {
  return isBlankMark(value) || isDitto(value) ? '' : text(value);
}

function repairPageFields(rows) {
  const prior = { title: '', author: '', publisher: '', category: '' };
  return rows.map(raw => {
    let titleValue = text(raw.title_exact);
    let authorValue = text(raw.author_exact);
    let publisherValue = text(raw.publisher_exact);
    let categoryValue = text(raw.category_exact);
    let priceValue = text(raw.price_exact);
    const notes = [];
    let inheritedTitle = false;
    let shiftedColumns = false;
    const titleDitto = isDitto(titleValue);

    if (!isSubstantive(titleValue) && isSubstantive(authorValue)) {
      titleValue = authorValue;
      authorValue = publisherValue;
      publisherValue = categoryValue;
      categoryValue = '';
      if (!isSubstantive(publisherValue) && isSubstantive(priceValue) && !/^[\d.,₹$]+$/u.test(priceValue)) {
        publisherValue = priceValue;
        priceValue = '';
      }
      shiftedColumns = true;
      notes.push('restored title from shifted OCR columns');
    }

    if (isDitto(titleValue) && prior.title) {
      titleValue = prior.title;
      inheritedTitle = true;
      notes.push('expanded title ditto mark');
    }
    if (isDitto(authorValue) && prior.author) authorValue = prior.author;
    if (isDitto(publisherValue) && prior.publisher) publisherValue = prior.publisher;
    if (isDitto(categoryValue) && prior.category) categoryValue = prior.category;

    const title = cleanField(titleValue);
    const author = cleanField(authorValue);
    const publisher = cleanField(publisherValue);
    const category = cleanField(categoryValue);
    const price = cleanField(priceValue);
    if (title) prior.title = title;
    if (author) prior.author = author;
    if (publisher) prior.publisher = publisher;
    if (category) prior.category = category;

    return {
      ...raw,
      repairedTitle: title,
      repairedAuthor: author,
      repairedPublisher: publisher,
      repairedCategory: category,
      repairedPrice: price,
      repairedYear: cleanField(raw.year_exact),
      repairedRemarks: cleanField(raw.remarks_exact),
      inheritedTitle,
      titleDitto,
      shiftedColumns,
      repairNotes: notes,
    };
  });
}

function candidateScore(candidate) {
  let score = isSubstantive(candidate.title) ? 100 : -100;
  score += Math.min([...candidate.title].length, 40) / 8;
  if (candidate.author) score += 1.5;
  if (candidate.publisher) score += 1;
  if (candidate.rawAcc === String(candidate.accNo)) score += 8;
  else if (String(candidate.accNo).endsWith(candidate.rawAcc)) score += 5;
  score -= candidate.alignmentCost * 2;
  if (candidate.directPosition) score += 2;
  if (candidate.shiftedColumns) score -= 0.5;
  if (candidate.inheritedTitle) score -= 1;
  return score;
}

function languageFor(title) {
  if (/[\u0a80-\u0aff]/u.test(title)) return 'Gujarati';
  if (/[\u0900-\u097f]/u.test(title)) return 'Hindi';
  if (/[A-Za-z]/u.test(title)) return 'English';
  return 'Unknown';
}

function styleHeader(row, color = 'FFA61E4D') {
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Nirmala UI' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  row.height = 30;
}

async function loadCheckpoints() {
  const files = (await fs.readdir(checkpointDir)).filter(file => file.endsWith('.json'));
  const byImage = new Map();
  for (const file of files) {
    const checkpoint = JSON.parse(await fs.readFile(path.join(checkpointDir, file), 'utf8'));
    if (checkpoint?.source_image) byImage.set(checkpoint.source_image, checkpoint);
  }
  return byImage;
}

async function main() {
  const checkpoints = await loadCheckpoints();
  const missingMappings = [];
  const candidatesByAcc = new Map();
  let rawRowCount = 0;
  let excludedCandidateRows = 0;

  for (const [sourceImage, checkpoint] of checkpoints) {
    const rawRows = checkpoint?.result?.rows || [];
    if (!rawRows.length) continue;
    const expected = expectedByImage.get(sourceImage);
    if (!expected) {
      missingMappings.push(sourceImage);
      continue;
    }
    rawRowCount += rawRows.length;
    if (excludedCandidateImages.has(sourceImage)) {
      excludedCandidateRows += rawRows.length;
      continue;
    }
    const repairedRows = repairPageFields(rawRows);
    const manualAccessions = manualAccByImage.get(sourceImage);
    if (manualAccessions && manualAccessions.length !== repairedRows.length) {
      throw new Error(`Manual row map length mismatch for ${sourceImage}: ${manualAccessions.length} vs ${repairedRows.length}`);
    }
    const aligned = manualAccessions
      ? repairedRows.map((row, index) => ({
          row,
          accNo: manualAccessions[index],
          cost: manualAccessions[index] == null ? 0 : accessionCost(row.accession_no, manualAccessions[index]),
          directPosition: true,
        })).filter(item => item.accNo != null)
      : alignRows(repairedRows, expected);
    for (const item of aligned) {
      const raw = item.row;
      const title = raw.repairedTitle;
      const candidate = {
        accNo: item.accNo,
        rawAcc: digits(raw.accession_no),
        sourceImage,
        title,
        author: raw.repairedAuthor,
        publisher: raw.repairedPublisher,
        category: raw.repairedCategory,
        price: raw.repairedPrice,
        year: raw.repairedYear,
        remarks: raw.repairedRemarks,
        language: languageFor(title),
        alignmentCost: item.cost,
        directPosition: item.directPosition,
        shiftedColumns: raw.shiftedColumns,
        inheritedTitle: raw.inheritedTitle,
        titleDitto: raw.titleDitto,
        repairNotes: [...raw.repairNotes],
        sourceConfidence: text(raw.confidence).toLowerCase(),
      };
      candidate.score = candidateScore(candidate);
      if (!candidatesByAcc.has(item.accNo)) candidatesByAcc.set(item.accNo, []);
      candidatesByAcc.get(item.accNo).push(candidate);
    }
  }

  if (missingMappings.length) throw new Error(`No verified range mapping for: ${missingMappings.join(', ')}`);

  const expectedAccessions = [...new Set([...expectedByImage.values()].flat())].sort((a, b) => a - b);
  const records = [];
  let duplicateCandidatesResolved = 0;
  let columnShiftsRestored = 0;
  let correctedAccessions = 0;

  const selectedByAcc = new Map();
  for (const accNo of expectedAccessions) {
    const candidates = [...(candidatesByAcc.get(accNo) || [])].sort((a, b) => b.score - a.score);
    selectedByAcc.set(accNo, candidates[0] || null);
  }
  for (const accNo of expectedAccessions) {
    const selected = selectedByAcc.get(accNo);
    const prior = selectedByAcc.get(accNo - 1);
    if (selected && !isSubstantive(selected.title) && selected.titleDitto && prior && isSubstantive(prior.title)) {
      selected.title = prior.title;
      selected.language = languageFor(selected.title);
      selected.inheritedTitle = true;
      selected.repairNotes.push('expanded title ditto mark from previous accession');
      selected.score = candidateScore(selected);
    }
  }

  for (const accNo of expectedAccessions) {
    const candidates = [...(candidatesByAcc.get(accNo) || [])].sort((a, b) => b.score - a.score);
    if (candidates.length > 1) duplicateCandidatesResolved += candidates.length - 1;
    const selected = selectedByAcc.get(accNo);
    const issues = [];
    const auditNotes = [];

    if (!selected) {
      issues.push('No OCR row was recovered for this photographed accession');
    } else {
      if (selected.rawAcc !== String(accNo)) {
        correctedAccessions++;
        auditNotes.push(`accession corrected from OCR ${selected.rawAcc || '(blank)'} using photographed page sequence`);
      }
      if (selected.shiftedColumns) {
        columnShiftsRestored++;
        auditNotes.push('title restored from shifted OCR columns');
      }
      if (selected.inheritedTitle) auditNotes.push('title expanded from a register ditto mark');
      if (candidates.length > 1) auditNotes.push(`best transcription selected from ${candidates.length} OCR candidates`);
      if (!isSubstantive(selected.title)) issues.push('Title is blank or unreadable');
      if (/\uFFFD|(?:Ã.|Â.|àª|à¤)/u.test(selected.title)) issues.push('Title contains broken text encoding');

      const credibleAlternatives = candidates.slice(1).filter(candidate =>
        isSubstantive(candidate.title) &&
        candidate.alignmentCost <= 0.8 &&
        candidate.score >= selected.score - 4
      );
      if (credibleAlternatives.some(candidate => similarity(selected.title, candidate.title) < 0.18)) {
        issues.push('Conflicting low-agreement title transcriptions');
      }
      if (!selected.directPosition && selected.alignmentCost > 1.15 && candidates.length === 1) {
        issues.push('Accession-to-row alignment has low probability');
      }
    }

    const approved = Boolean(selected && !issues.length);
    const title = selected?.title || '';
    const titleGu = containsIndic(title) ? title : '';
    const titleEn = containsIndic(title) ? '' : title;
    records.push({
      approved: approved ? 'YES' : 'NO',
      sourceImage: selected?.sourceImage || '',
      accNo: String(accNo),
      titleGu,
      titleEn,
      author: selected?.author || '',
      publisher: selected?.publisher || '',
      category: selected?.category || '',
      price: selected?.price || '',
      year: selected?.year || '',
      status: 'Available',
      remarks: selected?.remarks || '',
      language: selected?.language || 'Unknown',
      confidence: approved ? 'medium' : 'low',
      needsReview: approved ? 'NO' : 'YES',
      ocrNotes: auditNotes.join('; '),
      validation: issues.join('; '),
      decision: approved ? 'Approved after automated cross-check' : 'Flagged for manual check',
      candidateCount: candidates.length,
    });
  }

  if (batch2) {
    const visualFixes = new Map([
      [50, {
        sourceImage: 'WhatsApp Image 2026-08-31 at 12.09.55 (1).jpeg',
        title: 'सरल योग',
        language: 'Hindi',
      }],
      [88, {
        sourceImage: 'WhatsApp Image 2026-08-31 at 12.09.54 (1).jpeg',
        title: 'How to achieve',
        language: 'English',
      }],
      [89, {
        sourceImage: 'WhatsApp Image 2026-08-31 at 12.09.54 (1).jpeg',
        title: 'Progressive English',
        language: 'English',
      }],
      [99, {
        sourceImage: 'WhatsApp Image 2026-08-31 at 12.09.54 (1).jpeg',
        title: 'Open Office',
        language: 'English',
      }],
    ]);
    for (const record of records) {
      const fix = visualFixes.get(Number(record.accNo));
      if (!fix) continue;
      record.approved = 'YES';
      record.sourceImage = fix.sourceImage;
      record.titleGu = containsIndic(fix.title) ? fix.title : '';
      record.titleEn = containsIndic(fix.title) ? '' : fix.title;
      record.language = fix.language;
      record.confidence = 'medium';
      record.needsReview = 'NO';
      record.ocrNotes = [record.ocrNotes, 'title verified against source photograph'].filter(Boolean).join('; ');
      record.validation = '';
      record.decision = 'Approved after visual check';
    }
  }

  const approvedCount = records.filter(record => record.approved === 'YES').length;
  const flagged = records.filter(record => record.needsReview === 'YES');
  const missingRows = records.filter(record => record.validation.includes('No OCR row')).length;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SNGH Library Register Review';
  workbook.created = new Date();
  const review = workbook.addWorksheet('Review');
  review.columns = [
    { header: 'Approved', key: 'approved', width: 11 },
    { header: 'Source Image', key: 'sourceImage', width: 48 },
    { header: 'Acc No', key: 'accNo', width: 11 },
    { header: 'Title (Gujarati)', key: 'titleGu', width: 42 },
    { header: 'Title (English)', key: 'titleEn', width: 34 },
    { header: 'Author', key: 'author', width: 30 },
    { header: 'Publisher', key: 'publisher', width: 30 },
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Price', key: 'price', width: 12 },
    { header: 'Year', key: 'year', width: 10 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Remarks', key: 'remarks', width: 28 },
    { header: 'Language', key: 'language', width: 12 },
    { header: 'Confidence', key: 'confidence', width: 12 },
    { header: 'Needs Review', key: 'needsReview', width: 14 },
    { header: 'OCR Notes', key: 'ocrNotes', width: 54 },
    { header: 'Validation', key: 'validation', width: 46 },
    { header: 'Review Decision', key: 'decision', width: 32 },
    { header: 'Candidate Count', key: 'candidateCount', width: 16 },
  ];
  review.addRows(records);
  styleHeader(review.getRow(1));
  review.views = [{ state: 'frozen', ySplit: 1, xSplit: 3 }];
  review.autoFilter = { from: 'A1', to: 'S1' };
  for (let rowNumber = 2; rowNumber <= review.rowCount; rowNumber++) {
    const row = review.getRow(rowNumber);
    row.font = { name: 'Nirmala UI', size: 11 };
    row.alignment = { vertical: 'top', wrapText: true };
    if (row.getCell(15).value === 'YES') {
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE3E3' } };
    }
  }

  const flaggedSheet = workbook.addWorksheet('Flagged');
  flaggedSheet.columns = review.columns.map(column => ({ header: column.header, key: column.key, width: column.width }));
  flaggedSheet.addRows(flagged);
  styleHeader(flaggedSheet.getRow(1), 'FFC92A2A');
  flaggedSheet.views = [{ state: 'frozen', ySplit: 1, xSplit: 3 }];
  flaggedSheet.autoFilter = { from: 'A1', to: 'S1' };
  flaggedSheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) {
      row.font = { name: 'Nirmala UI', size: 11 };
      row.alignment = { vertical: 'top', wrapText: true };
    }
  });

  const summary = workbook.addWorksheet('Review Summary');
  summary.columns = [{ width: 36 }, { width: 90 }];
  summary.addRows([
    ['Register review result', 'Conservative automated review using the photographed accession sequence and duplicate-photo comparison'],
    ['Source batch', batch2 ? 'Batch 2 — 31 photographed pages' : 'Batch 1 — 64 photographed pages'],
    ['Source OCR rows', rawRowCount],
    ['Unique photographed accessions', records.length],
    ['Approved for import', approvedCount],
    ['Flagged for manual check', flagged.length],
    ['Photographed accessions with no OCR row', missingRows],
    ['Duplicate/extra OCR candidates resolved', duplicateCandidatesResolved],
    ['Accession numbers corrected', correctedAccessions],
    ['Shifted title columns restored', columnShiftsRestored],
    ['Unreliable duplicate-photo OCR rows excluded', excludedCandidateRows],
    ['Not present in supplied photographs', batch2 ? 'None — photographed range 1-775 is continuous' : '1988-1997'],
    ['Decision rule', 'Rows are flagged only when the title is unreadable, two credible transcriptions conflict strongly, or row alignment has low probability. Blanket OCR low-confidence labels are not carried forward.'],
    ['Original preserved', 'register-books-review.xlsx was not overwritten.'],
  ]);
  summary.getColumn(1).font = { bold: true, name: 'Nirmala UI' };
  summary.eachRow(row => {
    row.font = { ...row.font, name: 'Nirmala UI', size: 11 };
    row.alignment = { vertical: 'top', wrapText: true };
  });
  summary.getRow(1).height = 34;
  summary.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Nirmala UI' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF343A40' } };
  });

  await fs.mkdir(path.dirname(outputFile), { recursive: true });
  await workbook.xlsx.writeFile(outputFile);
  console.log(JSON.stringify({
    outputFile,
    rawRows: rawRowCount,
    uniqueAccessions: records.length,
    approved: approvedCount,
    flagged: flagged.length,
    missingRows,
    duplicateCandidatesResolved,
    correctedAccessions,
    columnShiftsRestored,
    excludedCandidateRows,
  }, null, 2));
}

main().catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
