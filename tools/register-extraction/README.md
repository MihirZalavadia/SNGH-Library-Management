# Register photo extraction

This tool converts register photographs into a reviewable workbook. It does **not** write directly to the library database.

There are two extraction routes:

- **Codex vision, no separate API key:** Codex reads pages during the working session and saves local JSON checkpoints. Run `npm run register:build-local` at any point to build a partial review workbook from completed pages.
- **Automated API batch:** `npm run register:extract` processes all photographs through the Responses API and requires `OPENAI_API_KEY`.
- **Local Surya batch:** `npm run register:surya` uses the locally installed Surya 2 GGUF model and creates a checkpoint after every photograph. It does not need an API key, but every row remains explicitly unapproved until a person checks it.

The first route does not require an API key, but it is page-by-page work performed through the Codex service; it should not be described as fully offline. Tesseract can run fully offline and its Gujarati/Hindi/English models are installed locally, but a test on this register's handwriting was not accurate enough for catalogue import.

The local Surya run is resumable. Re-running `npm run register:surya` skips completed page folders and refreshes `register-books-review.xlsx` after each new page. Its output is deliberately marked low-confidence and `Needs Review=YES`; sequence gaps between photographs are highlighted automatically.

For this 64-photo register set, the photographed accession ranges and overlapping pages have also been visually mapped. Run the conservative review pass with:

```powershell
npm run register:review
```

It preserves the raw workbook and creates `register-books-reviewed.xlsx` with one row per unique photographed accession, plus a `Flagged` sheet containing only unreadable, missing, conflicting, or low-probability rows. Create the import-only workbook from that reviewed result with:

```powershell
node tools/register-extraction/finalize-reviewed-books.mjs register-extraction-output/register-books-reviewed.xlsx register-extraction-output/books-import-ready.xlsx
```

## Batch 2

The 31 photographs in `Register images/images batch 2` contain a visually verified, continuous accession run from 1 through 775. They use their own checkpoints and workbooks in `register-extraction-output-batch2`.

Run the local OCR against a custom image and output directory:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/register-extraction/run-surya-register.ps1 `
  -InputDir "..\Register images\images batch 2" `
  -OutputRoot "register-extraction-output-batch2"
```

Then build the conservative review and import-only workbooks:

```powershell
npm run register:review:batch2
npm run register:finalize:batch2
```

## Safe first-time workflow

1. Confirm the local image inventory:

   ```powershell
   npm run register:inventory
   ```

2. Set the API key only in the current PowerShell session:

   ```powershell
   $env:OPENAI_API_KEY = "your-key"
   ```

   Do not save the key in this project or in an Excel file.

3. Trial one photograph first:

   ```powershell
   npm run register:extract -- --limit 1
   ```

4. Review `register-extraction-output/register-books-review.xlsx`. Compare every row with its Source Image, correct errors, and set `Approved` to `YES` only after checking.

5. Run all images. Existing per-image checkpoints are reused, so the first trial is not charged twice:

   ```powershell
   npm run register:extract
   ```

6. After reviewing the workbook, create the import-only file:

   ```powershell
   npm run register:finalize
   ```

7. In the app, import `register-extraction-output/books-import-ready.xlsx` under **Books**. Rows are added or updated by Acc No.

8. Export/fill the separate **Issued Books** template from the latest lending register and import it after books and members exist. This is what changes the current status from Available to Issued.

## Accuracy controls

- The default two-pass run extracts and then independently verifies each photograph.
- The image is sent at original detail for small handwriting and printed columns.
- Output is forced into a strict field schema rather than free-form prose.
- Checkpoints make the run resumable.
- Duplicate accession numbers, nonnumeric IDs, blank titles, uncertain OCR, and within-page sequence gaps are flagged in red.
- Only rows explicitly marked `Approved=YES` enter the final import workbook.

Images are sent to the configured OpenAI API model. The API key is read only from `OPENAI_API_KEY`; it is not stored by these scripts. Use `--passes 1` for a cheaper trial or `--model <model-id>` to override the model.
