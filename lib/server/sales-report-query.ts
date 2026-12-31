import { financeDepartmentSql } from "@/lib/finance-classification";
import { SALES_SUCCESS_STATUSES } from "@/lib/sales-report";

const SUCCESS_STATUSES = [...SALES_SUCCESS_STATUSES];

export interface SalesReportQueryExecutor {
  query: <R = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: R[]; rowCount?: number | null }>;
}

export async function fetchCanonicalSalesRows(
  executor: SalesReportQueryExecutor,
  options: {
    startDate?: string | null;
    endDate?: string | null;
    source?: string | null;
    search?: string | null;
  } = {},
) {
  const params: unknown[] = [];
  const baseFilters: string[] = [
    `LOWER(TRIM(status)) = ANY($${params.length + 1}::text[])`,
    `amount > 0`,
  ];
  params.push(SUCCESS_STATUSES);

  const outerFilters: string[] = [`row_rank = 1`];
  const tlDateFilters: string[] = [
    `LOWER(COALESCE(metadata->>'source', '')) NOT IN ('refund', 'payroll', 'expense', 'hotel-folio-charge', 'hotel_folio')`,
  ];
  const txDateFilters: string[] = [
    `COALESCE(t.method::text, '') <> 'guest-folio'`,
    `LOWER(COALESCE(t.metadata->>'source', '')) NOT IN ('hotel-folio-charge', 'hotel_folio', 'refund', 'expense', 'payroll')`,
  ];
  const ledgerDateFilters: string[] = [
    `COALESCE(l.amount, 0) > 0`,
    `l.direction = 'credit'`,
    `COALESCE(l.journal_type, 'operational') NOT IN ('refund', 'reversal', 'adjustment', 'expense', 'payroll')`,
    `COALESCE(l.source, '') NOT IN ('event_booking', 'event_booking_void', 'hotel_folio')`,
    `COALESCE(l.payment_method, '') <> 'guest-folio'`,
  ];

  if (options.startDate) {
    const idx = params.length + 1;
    outerFilters.push(`(created_at AT TIME ZONE 'Africa/Accra')::date >= $${idx}::date`);
    // Allow 1-day lookback in transaction_logs for late-posted ledger enrichment joins
    tlDateFilters.push(`(created_at AT TIME ZONE 'Africa/Accra')::date >= ($${idx}::date - interval '1 day')::date`);
    txDateFilters.push(`(t.created_at AT TIME ZONE 'Africa/Accra')::date >= $${idx}::date`);
    ledgerDateFilters.push(`(l.occurred_at AT TIME ZONE 'Africa/Accra')::date >= $${idx}::date`);
    params.push(options.startDate);
  }
  if (options.endDate) {
    const idx = params.length + 1;
    outerFilters.push(`(created_at AT TIME ZONE 'Africa/Accra')::date <= $${idx}::date`);
    tlDateFilters.push(`(created_at AT TIME ZONE 'Africa/Accra')::date <= ($${idx}::date + interval '1 day')::date`);
    txDateFilters.push(`(t.created_at AT TIME ZONE 'Africa/Accra')::date <= $${idx}::date`);
    ledgerDateFilters.push(`(l.occurred_at AT TIME ZONE 'Africa/Accra')::date <= $${idx}::date`);
    params.push(options.endDate);
  }
  if (options.source && ["hotel", "restaurant", "event", "gym"].includes(options.source)) {
    outerFilters.push(`source = $${params.length + 1}::text`);
    params.push(options.source);
  }
  if (options.search?.trim()) {
    outerFilters.push(
      `(LOWER(order_number) LIKE LOWER($${params.length + 1}) OR LOWER(COALESCE(customer_name, '')) LIKE LOWER($${params.length + 1}))`,
    );
    params.push(`%${options.search.trim()}%`);
  }

  const departmentCase = financeDepartmentSql.replace(
    /\b(event_key|source|metadata|entity_type)\b/g,
    (match) => `l.${match}`,
  );

  const sql = `
    WITH tl_normalized AS (
      SELECT
        id::text AS source_id,
        transaction_id::text AS raw_tx_id,
        REGEXP_REPLACE(LOWER(TRIM(transaction_id::text)), '^(sale-|pos-order:|gym-payment:)', '') AS dedupe_key,
        COALESCE(
          NULLIF(TRIM(COALESCE(metadata->>'orderNumber', metadata->>'receiptNumber', '')), ''),
          NULLIF(REGEXP_REPLACE(TRIM(transaction_id::text), '^(sale-|pos-order:|gym-payment:)', '', 'i'), ''),
          transaction_id::text
        ) AS display_order_number,
        amount,
        status,
        CASE
          WHEN LOWER(COALESCE(metadata->>'department', metadata->>'source', '')) LIKE 'gym%'
            OR UPPER(transaction_id::text) LIKE 'GYM-%' THEN 'gym'
          WHEN LOWER(COALESCE(metadata->>'department', metadata->>'source', '')) LIKE 'event%'
            OR UPPER(transaction_id::text) LIKE 'EVENT-%' THEN 'event'
          WHEN LOWER(COALESCE(metadata->>'source', '')) IN ('hotel', 'hotel-pre-checkin', 'hotel_checkout')
            OR LOWER(COALESCE(metadata->>'department', '')) = 'hotel' THEN 'hotel'
          ELSE 'restaurant'
        END AS source,
        LOWER(COALESCE(payment_method, 'unknown')) AS payment_method,
        COALESCE(
          NULLIF(TRIM(COALESCE(metadata->>'customerName', metadata->>'guestName', '')), ''),
          NULLIF(TRIM(COALESCE(customer_id::text, '')), '')
        ) AS customer_name,
        COALESCE(
          NULLIF(TRIM(COALESCE(metadata->>'orderType', '')), ''),
          CASE
            WHEN LOWER(COALESCE(metadata->>'department', metadata->>'source', '')) LIKE 'gym%' THEN 'gym'
            ELSE 'dine-in'
          END
        ) AS order_type,
        CASE
          WHEN jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0 THEN items
          WHEN jsonb_typeof(metadata->'items') = 'array' AND jsonb_array_length(metadata->'items') > 0 THEN metadata->'items'
          ELSE '[]'::jsonb
        END AS resolved_items,
        NULLIF(metadata->>'subtotal', '')::numeric AS meta_subtotal,
        NULLIF(metadata->>'taxAmount', '')::numeric AS meta_tax,
        created_at
      FROM transaction_logs
      WHERE ${tlDateFilters.join(" AND ")}
    ),
    tl_by_key AS (
      SELECT DISTINCT ON (dedupe_key)
        dedupe_key,
        resolved_items,
        customer_name,
        order_type,
        display_order_number
      FROM tl_normalized
      ORDER BY dedupe_key,
        CASE WHEN jsonb_array_length(resolved_items) > 0 THEN 0 ELSE 1 END,
        created_at DESC
    ),
    raw_sales AS (
      SELECT
        tl.source_id,
        tl.dedupe_key,
        tl.display_order_number AS order_number,
        tl.amount,
        tl.status,
        tl.source,
        tl.payment_method,
        tl.customer_name,
        tl.order_type,
        tl.resolved_items AS items,
        tl.meta_subtotal AS subtotal,
        tl.meta_tax AS tax,
        tl.created_at,
        3 AS precedence
      FROM tl_normalized tl

      UNION ALL

      SELECT
        t.id::text AS source_id,
        REGEXP_REPLACE(LOWER(TRIM(t.transaction_reference::text)), '^(sale-|pos-order:|gym-payment:)', '') AS dedupe_key,
        t.transaction_reference::text AS order_number,
        t.amount,
        t.status,
        CASE
          WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) LIKE 'gym%'
            OR UPPER(t.transaction_reference::text) LIKE 'GYM-%' THEN 'gym'
          WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) LIKE 'event%'
            OR UPPER(t.transaction_reference::text) LIKE 'EVENT-%' THEN 'event'
          WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('restaurant', 'pos', 'food_beverage', 'food_and_beverage', 'pos-order-completion', 'hotel-restaurant-paid-at-order', 'hotel-folio-restaurant')
            OR UPPER(t.transaction_reference::text) LIKE 'ORD-%'
            OR UPPER(t.transaction_reference::text) LIKE 'POS-%' THEN 'restaurant'
          ELSE 'hotel'
        END AS source,
        LOWER(COALESCE(t.method::text, 'unknown')) AS payment_method,
        NULLIF(TRIM(COALESCE(t.metadata->>'customerName', t.metadata->>'guestName', '')), '') AS customer_name,
        COALESCE(NULLIF(TRIM(COALESCE(t.metadata->>'orderType', '')), ''), 'direct') AS order_type,
        CASE
          WHEN jsonb_typeof(t.metadata->'items') = 'array' AND jsonb_array_length(t.metadata->'items') > 0 THEN t.metadata->'items'
          ELSE '[]'::jsonb
        END AS items,
        NULLIF(t.metadata->>'subtotal', '')::numeric AS subtotal,
        NULLIF(t.metadata->>'taxAmount', '')::numeric AS tax,
        t.created_at,
        2 AS precedence
      FROM transactions t
      WHERE ${txDateFilters.join(" AND ")}

      UNION ALL

      SELECT
        l.id::text AS source_id,
        REGEXP_REPLACE(LOWER(TRIM(l.event_key::text)), '^(sale-|pos-order:|gym-payment:)', '') AS dedupe_key,
        CASE
          WHEN l.entity_type = 'event' THEN COALESCE(
            NULLIF(TRIM(COALESCE(l.metadata->>'transactionReference', '')), ''),
            'EVENT-' || UPPER(LEFT(l.entity_id::text, 8)) || '-' || UPPER(LEFT(l.id::text, 4))
          )
          WHEN l.entity_type IN ('gym_booking', 'gym_membership', 'gym_payment') THEN COALESCE(
            NULLIF(TRIM(COALESCE(l.metadata->>'orderNumber', '')), ''),
            NULLIF(TRIM(COALESCE(l.metadata->>'paymentReference', '')), ''),
            l.event_key
          )
          WHEN LOWER(l.event_key) LIKE 'pos-order:%' THEN SUBSTRING(l.event_key FROM 11)
          ELSE COALESCE(NULLIF(TRIM(COALESCE(l.metadata->>'orderNumber', '')), ''), l.event_key)
        END AS order_number,
        l.amount,
        l.status,
        CASE
          WHEN (${departmentCase}) IN ('hotel', 'restaurant', 'event', 'gym') THEN (${departmentCase})
          ELSE 'restaurant'
        END AS source,
        LOWER(COALESCE(l.payment_method, 'unknown')) AS payment_method,
        COALESCE(
          NULLIF(TRIM(COALESCE(l.metadata->>'customerName', l.metadata->>'guestName', '')), ''),
          ev.client_name,
          tlm.customer_name
        ) AS customer_name,
        COALESCE(
          NULLIF(TRIM(COALESCE(l.metadata->>'orderType', '')), ''),
          tlm.order_type,
          CASE
            WHEN (${departmentCase}) IN ('hotel', 'restaurant', 'event', 'gym') THEN (${departmentCase})
            ELSE 'direct'
          END
        ) AS order_type,
        CASE
          WHEN jsonb_typeof(l.metadata->'items') = 'array' AND jsonb_array_length(l.metadata->'items') > 0 THEN l.metadata->'items'
          WHEN tlm.resolved_items IS NOT NULL AND jsonb_array_length(tlm.resolved_items) > 0 THEN tlm.resolved_items
          WHEN l.entity_type = 'event' AND ev.name IS NOT NULL THEN jsonb_build_array(
            jsonb_build_object(
              'id', l.entity_id,
              'name', ev.name,
              'category', 'event',
              'price', l.amount,
              'quantity', 1
            )
          )
          ELSE '[]'::jsonb
        END AS items,
        NULLIF(l.metadata->>'subtotal', '')::numeric AS subtotal,
        NULLIF(l.metadata->>'taxAmount', '')::numeric AS tax,
        l.occurred_at AS created_at,
        4 AS precedence
      FROM canonical_financial_ledger l
      LEFT JOIN events ev ON l.entity_type = 'event' AND ev.id::text = l.entity_id
      LEFT JOIN tl_by_key tlm
        ON tlm.dedupe_key = REGEXP_REPLACE(LOWER(TRIM(l.event_key::text)), '^(sale-|pos-order:|gym-payment:)', '')
      WHERE ${ledgerDateFilters.join(" AND ")}
    ),
    ranked AS (
      SELECT *,
        ROW_NUMBER() OVER (
          PARTITION BY dedupe_key
          ORDER BY precedence DESC, created_at DESC
        ) AS row_rank
      FROM raw_sales
      WHERE ${baseFilters.join(" AND ")}
    )
    SELECT
      source_id AS id,
      order_number,
      amount,
      source,
      order_type,
      payment_method,
      customer_name,
      COALESCE(items, '[]'::jsonb) AS items,
      subtotal,
      tax,
      created_at
    FROM ranked
    WHERE ${outerFilters.join(" AND ")}
    ORDER BY created_at DESC
  `;

  const result = await executor.query<Record<string, unknown>>(sql, params);
  return result.rows.map((row) => ({
    id: String(row.id),
    orderNumber: String(row.order_number ?? ""),
    date: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    total: Number(row.amount) || 0,
    subtotal: row.subtotal != null ? Number(row.subtotal) : undefined,
    tax: row.tax != null ? Number(row.tax) : undefined,
    source: String(row.source ?? "restaurant"),
    orderType: String(row.order_type ?? row.source ?? "dine-in"),
    paymentMethod: String(row.payment_method ?? "unknown"),
    customerName: row.customer_name ? String(row.customer_name) : null,
    items: Array.isArray(row.items) ? row.items : [],
  }));
}
