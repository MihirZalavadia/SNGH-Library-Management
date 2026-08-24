# SNGH Library Management

Library management for Smt. Sarojini Naidu Girls High School, Rajkot. The app handles the Gujarati/English book catalogue, members, issue/return, access approvals, and Excel import/export.

It supports two modes:

- School PC: Express with a local SQLite database, usable offline on the school Wi-Fi.
- Hosted: Vercel with a persistent Turso/libSQL database, usable securely from phones and computers.

The interface is responsive at phone widths, uses touch-sized controls and bottom navigation, and includes an installable web-app manifest. It remains an online web app; installing it does not make the hosted database available offline.

## Run on the school PC

1. Install Node.js 24 LTS.
2. Run `npm install` once.
3. Double-click `Start-Library.cmd`, or run `npm start`.
4. Open <http://localhost:8081>. Other devices on the same Wi-Fi can use the LAN address printed in the terminal.

Default accounts exist only when a new local database is first created:

| Username | Password | Role |
|---|---|---|
| `admin` | `admin123` | Admin |
| `library` | `library123` | Staff |

Change these passwords immediately. Existing databases and passwords are not replaced when the app starts.

## Phone use

Open the HTTPS deployment in Chrome on Android, sign in, then choose **Add to Home screen** from the browser menu. The phone layout provides a compact header, fixed bottom navigation, 16px form fields, touch-friendly buttons, card-style data rows, and bottom-sheet forms.

## Deploy to Vercel

SQLite files cannot provide persistent storage inside Vercel functions, so the hosted app requires Turso.

1. Import this GitHub repository as a new Vercel project.
2. In the Vercel project, install the **Turso Cloud** Marketplace integration and connect a database. Confirm that `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are available to Production, Preview, and Development as needed.
3. Add these project environment variables:

   - `SNGH_OWNER_USERNAME` — for example `sngh.admin`
   - `SNGH_OWNER_NAME` — the separate school owner account’s display name, for example `SNGH Admin`
   - `SNGH_OWNER_PASSWORD` — a private initial password of at least 8 characters, including an uppercase letter, number, and symbol
   - `SNGH_SEED_SAMPLE_DATA=false` — recommended for a real school deployment

4. Deploy. On the first successful request, the app creates the schema and separate Owner account. The Owner can then approve access requests or create staff accounts in **Manage Users**. Teacher Admin accounts can manage library records but cannot approve sign-in requests or manage the protected Owner account.

Never commit `.env`, `data/`, `backups/`, database files, OCR output, or exported spreadsheets. They are excluded by `.gitignore` and `.vercelignore`.

## Data migration

The local and hosted databases are separate. To move verified school data:

1. Export Books and Members from the local app.
2. Sign in to the hosted app as Owner or Staff.
3. Import Books, then Members, then any currently issued books through the Issued Books template.
4. Download a Full backup and check the totals before inviting the wider team.

Imports are repeatable: books match on Acc No, members match on Member ID, and blank cells do not erase existing values.

## Register-photo workflow

The resumable OCR and review tools are under `tools/register-extraction`. OCR output is never imported directly.

```powershell
npm run register:inventory
npm run register:surya
npm run register:finalize
```

Review `register-extraction-output/register-books-review.xlsx` against every photograph, correct uncertain rows, and mark verified rows `Approved=YES` before finalizing. The generated `books-import-ready.xlsx` can then be imported in the Books section.

## Backups

- Local mode creates daily SQLite backups in `backups/` and retains the latest 14.
- Use **Import/Export → Full backup** regularly in both modes and keep the workbook in a controlled school account.
- Turso backups and recovery settings are managed in the connected Turso account.

## Validation

```powershell
node --check server.js
node --check src/db.js
node --check src/excel.js
node --check public/app.js
npm audit
```

Tech stack: Node.js, Express, SQLite/libSQL, ExcelJS, and a dependency-free responsive web UI.
