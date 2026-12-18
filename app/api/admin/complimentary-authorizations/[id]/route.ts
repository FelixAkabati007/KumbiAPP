import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api-auth";
import { query } from "@/lib/db";
import { API_PERMISSIONS } from "@/lib/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = "home";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireRole(...API_PERMISSIONS["/api/admin/complimentary-authorizations"]);
    if (auth.error) return auth.error;
    const { id } = await params;
    const result = await query(
      `SELECT a.id, a.guest_name, a.scope, a.reservation_id, a.order_id, a.room_id, a.stay_nights, a.room_waived, a.folio_waived, a.approved_amount, a.valid_from, a.valid_until, a.reason, a.ceo_reference, a.status, a.created_by, a.created_at, a.revoked_by, a.revoked_at,
        COALESCE(SUM(u.amount_used), 0) AS used_amount,
        CASE WHEN a.approved_amount <= 0 THEN NULL ELSE GREATEST(0, a.approved_amount - COALESCE(SUM(u.amount_used), 0)) END AS remaining_amount,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'hotel'), 0) AS hotel_waived,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'restaurant'), 0) AS restaurant_waived,
        COALESCE(SUM(u.amount_used) FILTER (WHERE u.transaction_type = 'folio'), 0) AS folio_waived,
        res.reservation_number,
        res.status AS reservation_status,
        res.check_in_date,
        res.check_out_date,
        rm.room_number,
        rt.name AS room_type_name,
        (SELECT MAX(al.created_at) FROM public.complimentary_authorization_audit al WHERE al.authorization_id = a.id AND al.action = 'checked_out') AS checked_out_at,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'id', usage_row.id,
                'amount_used', usage_row.amount_used,
                'transaction_type', usage_row.transaction_type,
                'transaction_id', usage_row.transaction_id,
                'applied_by', usage_row.applied_by,
                'applied_by_name', COALESCE(au.name, au.email),
                'applied_at', usage_row.applied_at,
                'note', usage_row.note,
                'order_number', ko.ordernumber,
                'order_status', ko.status,
                'order_items', COALESCE(
                  (
                    SELECT json_agg(
                      json_build_object(
                        'name', koi.name,
                        'quantity', koi.quantity,
                        'price', koi.price,
                        'category', koi.category
                      )
                      ORDER BY koi.id ASC
                    )
                    FROM public.kitchen_orderitems koi
                    WHERE koi.kitchenorderid = ko.id
                  ),
                  '[]'::json
                )
              )
              ORDER BY usage_row.applied_at DESC, usage_row.id DESC
            ),
            '[]'::json
          )
          FROM public.complimentary_authorization_usage usage_row
          LEFT JOIN public.users au ON au.id::text = usage_row.applied_by
          LEFT JOIN public.kitchenorders ko ON usage_row.transaction_type = 'restaurant' AND ko.id::text = usage_row.transaction_id
          WHERE usage_row.authorization_id = a.id
        ) AS usage,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'id', al.id,
                'action', al.action,
                'actor_id', al.actor_id,
                'actor_name', COALESCE(actor.name, actor.email),
                'details', al.details,
                'created_at', al.created_at
              )
              ORDER BY al.created_at DESC
            ),
            '[]'::json
          )
          FROM public.complimentary_authorization_audit al
          LEFT JOIN public.users actor ON actor.id = al.actor_id
          WHERE al.authorization_id = a.id
        ) AS audit_log,
        gf.id AS folio_id,
        gf.total_charges AS folio_total_charges,
        gf.paid_amount AS folio_paid_amount,
        gf.balance AS folio_balance,
        CASE WHEN gf.id IS NULL THEN 'pending_link' ELSE 'linked' END AS folio_state,
        (SELECT COALESCE(json_agg(json_build_object('id', fi.id, 'category', fi.category, 'description', fi.description, 'quantity', fi.quantity, 'unit_amount', fi.unit_amount, 'total_amount', fi.total_amount, 'created_at', fi.created_at) ORDER BY fi.created_at ASC), '[]') FROM public.guest_folio_items fi WHERE fi.folio_id = gf.id) AS folio_items,
        (SELECT json_build_object('gross_amount', COALESCE(gf.total_charges, 0), 'complimentary_amount', COALESCE((SELECT SUM(u2.amount_used) FROM public.complimentary_authorization_usage u2 WHERE u2.authorization_id = a.id), 0), 'paid_amount', COALESCE(gf.paid_amount, 0), 'balance', COALESCE(gf.balance, 0))) AS folio_summary
       FROM public.complimentary_authorizations a
       LEFT JOIN public.complimentary_authorization_usage u ON u.authorization_id = a.id
       LEFT JOIN public.guest_folios gf ON gf.reservation_id = a.reservation_id
       LEFT JOIN public.reservations res ON res.id = a.reservation_id
       LEFT JOIN public.rooms rm ON rm.id = COALESCE(res.room_id, a.room_id)
       LEFT JOIN public.room_types rt ON rt.id = COALESCE(res.room_type_id, rm.room_type_id)
       WHERE a.id = $1
       GROUP BY a.id, gf.id, res.id, rm.id, rt.id`,
      [id]
    );
    if (!result.rows[0]) return NextResponse.json({ error: "Authorization not found" }, { status: 404 });
    return NextResponse.json(result.rows[0]);
  } catch (error) {
    console.error("Failed to fetch complimentary authorization detail:", error);
    return NextResponse.json({ error: "Failed to fetch authorization detail" }, { status: 500 });
  }
}
