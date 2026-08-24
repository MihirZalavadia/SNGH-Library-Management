# Demo circulation history

`npm run demo:generate` creates two local, git-ignored workbooks:

- `demo-data-output/demo-members.xlsx`
- `demo-data-output/demo-issues.xlsx`

The generator deterministically selects 28 grade 11 and 28 grade 9 students, assigns each a `DEMO-` member ID, and creates three circulation records per student. It deliberately excludes Aadhaar numbers, dates of birth, phone numbers, and source-system identifiers.

The output is simulated demonstration data, not evidence of past library use. Both workbooks say this explicitly. The `DEMO-` member-ID prefix provides a visible audit and cleanup marker.

By default the history is generated as of `2026-08-24`. Pass a different ISO date as the first argument when needed:

```powershell
npm run demo:generate -- 2026-08-24
```

Run `npm run demo:verify` to import the generated workbooks into an isolated local test database and check the expected totals. It never touches the normal local or production databases.
