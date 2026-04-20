# CRM + Neon on Vercel

## 1) Create the tables in Neon
Run `schema-tailored.sql` in your Neon SQL editor.

## 2) Add env vars in Vercel
Set:
- `DATABASE_URL` = your Neon connection string

## 3) Deploy the app
Keep:
- `index.html` at the project root
- `api/crm.js` inside `/api`

## 4) What this schema stores
- `crm_invoices`: your CRM rows
- `crm_state`: shared app state for keys like `bc_paid4`, `bc_live_paid`, `bc_status_overrides`, `bc_bal_overrides`, `bc_weekly_paid`, `bc_live_active`
- `crm_paid_events`: optional audit history for paid items

## 5) API routes
- `GET /api/crm?action=ping`
- `GET /api/crm?action=getAll`
- `GET /api/crm?action=getState`
- `POST /api/crm` with `{ action: 'setState', key, value }`
- `POST /api/crm` with `{ action: 'replaceNotes', invoice, notes, reportingDate, liveSnap }`
- `POST /api/crm` with `{ action: 'bulkUpsert', rows: [...] }`
