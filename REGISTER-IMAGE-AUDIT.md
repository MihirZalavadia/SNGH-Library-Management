# Register image audit

Checked on 2026-08-24 against `../Register images`.

- The folder contains 64 JPEG photographs, each 1200 × 1600 pixels.
- The first checked pages contain accession numbers 1747–1768 and 1769–1790.
- The final checked page contains accession numbers 3954–3975.
- The app database contains only 12 books because `src/db.js` originally seeded 12 manually selected sample rows. The application does not read or OCR the register photographs automatically.

The photographs contain handwritten Gujarati/Hindi/English text. Bulk insertion should be done through a reviewed Excel transcription so incorrect titles, authors or accession numbers are not silently added. The app's Import / Export page already supports safe upsert by Acc No.
