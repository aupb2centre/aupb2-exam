# AUPB2 app – decisions so far
- Hosting: GitHub Pages (app) + Supabase (data + auth), region Mumbai. Config in config.js.
- Roles: Admin (Centre Supdt), Deputy Centre Supdt – both full rights INCLUDING user & password management;
  QP Coordinator – question-paper data + QP downloads; Answer Sheet Coordinator – answer-sheet data + AS downloads
  (also absentees/UFM/receiving).
- User management in the app needs a Supabase Edge Function holding the secret key (never in the browser).
- Public sign-ups to be disabled in Supabase Auth.
- Daily export of the day workbook in the existing Excel format (offline fallback) + import back.
- Data wiped after exams ("Delete all exam data" button / delete project).
- Reusable next year: centre, rooms, datesheet, staff, box size all configurable.
- Users: Admin on Windows (Excel 2024), Deputy on MacBook (Excel for Mac); internet reliable at centre.
- PDFs received (14.12.2026 Morning sample); reader filters by room list + floor, ignores the centre name printed in the PDF.
- Attendance is on paper: absentees are typed in by enrollment number.
