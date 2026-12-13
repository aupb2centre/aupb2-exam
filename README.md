# AUPB2 Exam Centre Software

A web app for the AUPB2 examination centre (Amity University Punjab, Mohali). It reads the university's seating-plan and invigilation PDFs, keeps the question-paper, answer-sheet, absentee and receiving records for every exam day, prints all the centre formats, and exports and imports the Excel day workbook as an offline back-up.

- Hosting: GitHub Pages (these files) + Supabase (database and logins).
- Setup and daily use: see the Word guide "AUPB2 Exam Centre Software - Setup and Daily Use.docx".
- Practice mode: open the site with `?demo` at the end (users admin / deputy / qp / as, password `demo`). Demo data stays in that browser only.

## Files
| File / folder | Purpose |
|---|---|
| index.html, css/, js/ | the app |
| config.js | Supabase project URL and publishable key (public by design; never put a secret key here) |
| AUPB2_Day_Workbook.xlsx | Excel template filled by "Download Excel day workbook" |
| supabase/setup.sql | tables, security rules, audit log, wipe function – run once in the SQL Editor |
| supabase/seed_aupb2.sql | centre settings, 11 rooms, 211 teachers |
| supabase/admin-users/index.ts | Edge Function `admin-users` (create users / reset passwords) |
| js/vendor/ | supabase-js, SheetJS, JSZip, pdf.js (bundled, no CDN needed) |
