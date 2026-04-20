create table if not exists crm_invoices (
  id bigserial primary key,
  invoice text not null,
  customer_name text,
  store_division text,
  due_date date,
  open_balance numeric(14,2),
  address text,
  notes_crm text default '',
  aging integer,
  aging_category text,
  reporting_date date not null,
  live_snap date,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_invoices_unique unique (invoice, reporting_date)
);

create index if not exists crm_invoices_reporting_date_idx on crm_invoices (reporting_date desc);
create index if not exists crm_invoices_invoice_idx on crm_invoices (invoice);
create index if not exists crm_invoices_store_division_idx on crm_invoices (store_division);
create index if not exists crm_invoices_due_date_idx on crm_invoices (due_date);
create index if not exists crm_invoices_aging_category_idx on crm_invoices (aging_category);

create table if not exists crm_state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists crm_paid_events (
  id bigserial primary key,
  week_key text,
  week_label text,
  invoice text not null,
  customer_name text,
  balance numeric(14,2),
  paid_at timestamptz not null default now(),
  raw jsonb not null default '{}'::jsonb
);

create index if not exists crm_paid_events_invoice_idx on crm_paid_events (invoice);
create index if not exists crm_paid_events_week_key_idx on crm_paid_events (week_key);
create index if not exists crm_paid_events_paid_at_idx on crm_paid_events (paid_at desc);
