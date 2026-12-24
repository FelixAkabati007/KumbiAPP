import { query } from "@/lib/db";

let backfillCompleted = false;

/**
 * Idempotently normalizes legacy `canonical_financial_ledger` metadata and backfills
 * missing legacy `transactions` rows. Intended for scheduled reconciliation or explicit
 * one-time initialization rather than running on every P&L read poll.
 */
export async function backfillCanonicalFinancialLedger(force = false): Promise<void> {
  if (backfillCompleted && !force) return;

  await query(
    `UPDATE canonical_financial_ledger
     SET metadata = CASE
       WHEN LOWER(COALESCE(metadata->>'source', source, '')) IN ('hotel-restaurant-paid-at-order', 'hotel-folio-restaurant', 'hotel_folio_instant_food') THEN metadata || jsonb_build_object('department','Restaurant','businessUnit','Restaurant','classificationRule','hotel-folio-restaurant','classificationResolvedAt',now())
       WHEN LOWER(COALESCE(event_key, '')) LIKE 'f0-%' OR LOWER(COALESCE(event_key, '')) LIKE 'fo-%' OR LOWER(COALESCE(source, '')) LIKE 'f0-%' OR LOWER(COALESCE(source, '')) LIKE 'fo-%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'fo-%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'fo-%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'f0-%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'fo-%' THEN metadata || jsonb_build_object('department','Shared','businessUnit','Corporate','classificationRule','f0-corporate','classificationResolvedAt',now())
       WHEN LOWER(COALESCE(event_key, '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(source, '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'vip-authorization%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'vip-authorization%' THEN metadata || jsonb_build_object('department','Shared Event','businessUnit','Shared Event','classificationRule','vip-authorization-shared-event','classificationResolvedAt',now())
       WHEN LOWER(COALESCE(event_key, '')) LIKE 'event-payment:%' OR LOWER(COALESCE(source, '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'source', '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'department', '')) LIKE 'event-payment:%' OR LOWER(COALESCE(metadata->>'businessUnit', '')) LIKE 'event-payment:%' THEN metadata || jsonb_build_object('department','Event Organization','businessUnit','Event Organization','classificationRule','event-payment-event-organization','classificationResolvedAt',now())
       WHEN LOWER(COALESCE(event_key, '')) LIKE 'gym-%' OR LOWER(COALESCE(event_key, '')) LIKE 'gym:%' OR LOWER(COALESCE(source, '')) LIKE 'gym%' THEN metadata || jsonb_build_object('department','Gym & Fitness','businessUnit','Gym & Fitness','classificationRule','gym-operations','classificationResolvedAt',now())
       ELSE metadata
     END,
     payment_method = CASE WHEN COALESCE((metadata->>'complimentary')::boolean, false) THEN 'complimentary-waived' ELSE payment_method END
     WHERE (
       LOWER(COALESCE(event_key, '')) LIKE 'f0-%'
       OR LOWER(COALESCE(event_key, '')) LIKE 'vip-authorization%'
       OR LOWER(COALESCE(event_key, '')) LIKE 'event-payment:%'
       OR LOWER(COALESCE(event_key, '')) LIKE 'gym-%'
       OR LOWER(COALESCE(event_key, '')) LIKE 'gym:%'
       OR LOWER(COALESCE(metadata->>'source', source, '')) LIKE 'f0-%'
       OR LOWER(COALESCE(metadata->>'source', source, '')) LIKE 'vip-authorization%'
       OR LOWER(COALESCE(metadata->>'source', source, '')) LIKE 'event-payment:%'
       OR LOWER(COALESCE(metadata->>'source', source, '')) LIKE 'gym%'
     ) AND COALESCE(metadata->>'classificationRule', '') = ''`,
    [],
  );

  await query(
    `INSERT INTO canonical_financial_ledger
       (event_key, amount, currency, direction, status, source, payment_method, entity_type, entity_id, journal_type, metadata, occurred_at)
     SELECT t.transaction_reference, ABS(t.amount), COALESCE(t.currency, 'GHS'), 'credit',
       CASE WHEN LOWER(t.status) IN ('completed','paid','success','succeeded') THEN 'posted' ELSE LOWER(t.status) END,
       CASE
         WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('hotel','room','accommodation') THEN 'hotel-payment'
         WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('restaurant','pos','food_beverage','food_and_beverage','pos-order-completion') THEN 'pos-order-completion'
         WHEN LOWER(COALESCE(t.metadata->>'department', t.metadata->>'businessUnit', t.metadata->>'source', '')) IN ('gym','fitness','wellness','gym_payment','gym-payment') THEN 'gym_payment'
         WHEN LOWER(COALESCE(t.metadata->>'source', '')) LIKE 'event-payment:%' THEN 'event-payment'
         ELSE COALESCE(t.metadata->>'source', 'legacy-transaction')
       END,
       t.method, 'legacy_transaction', t.id,
       'operational',
       jsonb_set(
         jsonb_set(
           COALESCE(t.metadata, '{}'::jsonb),
           '{performedBy}',
           jsonb_build_object('id', t.performed_by, 'accountName', COALESCE(u.name, u.email, t.performed_by::text)),
           true
         ),
         '{approvedBy}',
         COALESCE(t.metadata->'approvedBy', 'null'::jsonb),
         true
       ),
       COALESCE(t.created_at, now())
     FROM transactions t
     LEFT JOIN users u ON u.id = t.performed_by
     WHERE COALESCE(t.amount, 0) <> 0
       AND LOWER(t.status) IN ('completed','paid','success','succeeded','posted')
       AND COALESCE(t.method::text, '') <> 'guest-folio'
       AND COALESCE(t.metadata->>'source', '') <> 'hotel-folio-charge'
       AND NOT EXISTS (
         SELECT 1 FROM canonical_financial_ledger l
         WHERE l.event_key = t.transaction_reference
            OR l.event_key = 'pos-order:' || t.transaction_reference
            OR (l.entity_type = 'restaurant_order' AND l.metadata->>'orderNumber' = t.transaction_reference)
       )
     ON CONFLICT (event_key) DO NOTHING`,
    [],
  );

  // Normalize historical paid expenses logged before journalType='expense' was passed
  await query(
    `UPDATE canonical_financial_ledger
     SET journal_type = 'expense', updated_at = now()
     WHERE direction = 'debit'
       AND LOWER(COALESCE(source, '')) = 'expense'
       AND COALESCE(journal_type, 'operational') = 'operational'`,
    [],
  ).catch(() => undefined);

  // Backfill historical paid payroll records from transaction_logs into canonical_financial_ledger
  await query(
    `INSERT INTO canonical_financial_ledger
       (event_key, amount, currency, direction, status, source, payment_method, entity_type, entity_id, journal_type, metadata, occurred_at)
     SELECT
       'payroll-paid-' || COALESCE(tl.metadata->>'payrollRecordId', tl.transaction_id),
       ABS(tl.amount),
       COALESCE(tl.currency, 'GHS'),
       'debit',
       'paid',
       'payroll',
       'payroll',
       'payroll_record',
       COALESCE(tl.metadata->>'payrollRecordId', tl.transaction_id),
       'payroll',
       COALESCE(tl.metadata, '{}'::jsonb) || jsonb_build_object('department', 'Shared', 'businessUnit', 'Corporate'),
       COALESCE(tl.created_at, now())
     FROM transaction_logs tl
     WHERE COALESCE(tl.metadata->>'source', '') = 'payroll'
       AND LOWER(COALESCE(tl.status, '')) = 'paid'
       AND COALESCE(tl.amount, 0) > 0
     ON CONFLICT (event_key) DO NOTHING`,
    [],
  ).catch(() => undefined);

  backfillCompleted = true;
}
