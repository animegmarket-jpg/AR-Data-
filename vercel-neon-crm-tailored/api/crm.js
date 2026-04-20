const { neon } = require('@neondatabase/serverless');

const DATABASE_URL = process.env.DATABASE_URL;
const sql = DATABASE_URL ? neon(DATABASE_URL) : null;

function json(res, statusCode, payload) {
  res.status(statusCode);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  return res.end(JSON.stringify(payload));
}

function parseJsonMaybe(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function asDateString(value) {
  if (!value) return null;
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function getAction(req) {
  return String(req.query.action || req.body?.action || '').trim();
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

async function ensureDb() {
  if (!sql) throw new Error('DATABASE_URL is not configured');
}

function mapRow(row) {
  return {
    invoice: String(row['Invoice'] ?? row.invoice ?? '').trim(),
    customer_name: row['Customer Name'] ?? row.customer_name ?? row.customer ?? null,
    store_division: row['Store Division'] ?? row.store_division ?? row.division ?? null,
    due_date: asDateString(row['Due Date'] ?? row.due_date ?? row.dueDate),
    open_balance: row['Open Balance'] ?? row.open_balance ?? row.balance ?? null,
    address: row['Address'] ?? row.address ?? null,
    notes_crm: row['Notes CRM'] ?? row.notes_crm ?? row.notes ?? '',
    aging: row['Aging'] ?? row.aging ?? null,
    aging_category: row['Aging Category'] ?? row.aging_category ?? null,
    reporting_date: asDateString(row['Reporting Date'] ?? row.reporting_date ?? row.reportingDate),
    live_snap: asDateString(row.liveSnap ?? row['liveSnap'] ?? row.live_snap),
    raw: row,
  };
}

async function getAll() {
  await ensureDb();
  const rows = await sql`
    SELECT
      invoice,
      customer_name,
      store_division,
      due_date,
      open_balance,
      address,
      notes_crm,
      aging,
      aging_category,
      reporting_date,
      live_snap,
      raw,
      updated_at
    FROM crm_invoices
    ORDER BY reporting_date DESC NULLS LAST, invoice ASC
  `;
  return rows;
}

async function getState() {
  await ensureDb();
  const rows = await sql`SELECT key, value FROM crm_state`;
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

async function setState(key, value) {
  await ensureDb();
  await sql`
    INSERT INTO crm_state (key, value, updated_at)
    VALUES (${String(key)}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key)
    DO UPDATE SET value = EXCLUDED.value, updated_at = now()
  `;
}

async function replaceNotes({ invoice, notes, reportingDate, liveSnap }) {
  await ensureDb();
  const inv = String(invoice || '').trim();
  if (!inv) throw new Error('Missing invoice');

  const rpt = asDateString(reportingDate);
  const snap = asDateString(liveSnap);
  const noteText = String(notes ?? '');

  const updated = await sql`
    UPDATE crm_invoices
    SET notes_crm = ${noteText},
        raw = jsonb_set(COALESCE(raw, '{}'::jsonb), '{Notes CRM}', to_jsonb(${noteText}::text), true),
        updated_at = now()
    WHERE invoice = ${inv}
      AND (${rpt}::date IS NULL OR reporting_date = ${rpt}::date)
      AND (${snap}::date IS NULL OR live_snap = ${snap}::date)
    RETURNING 1
  `;

  if (!updated.length) {
    const fallback = await sql`
      WITH target AS (
        SELECT reporting_date
        FROM crm_invoices
        WHERE invoice = ${inv}
        ORDER BY reporting_date DESC NULLS LAST
        LIMIT 1
      )
      UPDATE crm_invoices c
      SET notes_crm = ${noteText},
          raw = jsonb_set(COALESCE(raw, '{}'::jsonb), '{Notes CRM}', to_jsonb(${noteText}::text), true),
          updated_at = now()
      FROM target
      WHERE c.invoice = ${inv}
        AND c.reporting_date = target.reporting_date
      RETURNING 1
    `;
    if (!fallback.length) throw new Error('Invoice row not found');
  }
}

async function bulkUpsert(rows) {
  await ensureDb();
  if (!Array.isArray(rows)) throw new Error('rows must be an array');

  let count = 0;
  for (const row of rows) {
    const mapped = mapRow(row);
    if (!mapped.invoice) continue;
    if (!mapped.reporting_date) throw new Error(`Missing Reporting Date for invoice ${mapped.invoice}`);

    await sql`
      INSERT INTO crm_invoices (
        invoice,
        customer_name,
        store_division,
        due_date,
        open_balance,
        address,
        notes_crm,
        aging,
        aging_category,
        reporting_date,
        live_snap,
        raw,
        updated_at
      ) VALUES (
        ${mapped.invoice},
        ${mapped.customer_name},
        ${mapped.store_division},
        ${mapped.due_date}::date,
        ${mapped.open_balance},
        ${mapped.address},
        ${mapped.notes_crm},
        ${mapped.aging},
        ${mapped.aging_category},
        ${mapped.reporting_date}::date,
        ${mapped.live_snap}::date,
        ${JSON.stringify(mapped.raw)}::jsonb,
        now()
      )
      ON CONFLICT (invoice, reporting_date)
      DO UPDATE SET
        customer_name = EXCLUDED.customer_name,
        store_division = EXCLUDED.store_division,
        due_date = EXCLUDED.due_date,
        open_balance = EXCLUDED.open_balance,
        address = EXCLUDED.address,
        notes_crm = EXCLUDED.notes_crm,
        aging = EXCLUDED.aging,
        aging_category = EXCLUDED.aging_category,
        live_snap = EXCLUDED.live_snap,
        raw = EXCLUDED.raw,
        updated_at = now()
    `;
    count += 1;
  }

  return count;
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') return json(res, 204, {});

  try {
    await ensureDb();
    const action = getAction(req);

    if (req.method === 'GET' && action === 'ping') {
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && action === 'getAll') {
      return json(res, 200, { ok: true, data: await getAll() });
    }

    if (req.method === 'GET' && action === 'getState') {
      return json(res, 200, { ok: true, data: await getState() });
    }

    if (req.method === 'POST') {
      const body = await readBody(req);
      const postAction = String(body.action || '').trim();

      if (postAction === 'setState') {
        if (!body.key) throw new Error('Missing key');
        await setState(body.key, body.value ?? null);
        return json(res, 200, { ok: true });
      }

      if (postAction === 'replaceNotes') {
        await replaceNotes(body);
        return json(res, 200, { ok: true });
      }

      if (postAction === 'bulkUpsert') {
        const count = await bulkUpsert(body.rows || []);
        return json(res, 200, { ok: true, count });
      }

      return json(res, 400, { ok: false, error: 'Unknown action' });
    }

    return json(res, 400, { ok: false, error: 'Unsupported route' });
  } catch (err) {
    return json(res, 500, { ok: false, error: err.message || 'Server error' });
  }
};
