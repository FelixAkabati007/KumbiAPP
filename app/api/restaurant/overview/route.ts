import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/api-auth";
import { propertyDayExpression } from "@/lib/operational-day";

export const dynamic = "force-dynamic";

async function safeNumber(sql: string): Promise<number> {
  try {
    const res = await query<{ count?: string | number; total?: string | number }>(sql);
    return Number(res.rows[0]?.count ?? res.rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

export async function GET() {
  const { session, error } = await requireRole("admin", "manager", "restaurantManager");
  if (error) return error;

  const dayExpr = propertyDayExpression();
  const [
    activeKitchenOrders,
    pendingTopUps,
    pendingVariances,
    lowStockRestaurantItems,
    pendingRestaurantRefunds,
    pendingRestaurantAttendance,
    todayRestaurantOrders,
    todayRestaurantSales,
  ] = await Promise.all([
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM public.kitchenorders WHERE kitchen_closed_at IS NULL AND LOWER(COALESCE(status, '')) IN ('pending', 'accepted', 'preparing', 'ready')`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM inventory_top_up_audit WHERE COALESCE(status, request_metadata->>'status', 'pending_review') = 'pending_review'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM inventory_variances WHERE LOWER(COALESCE(status, '')) = 'pending'`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM inventory WHERE LOWER(COALESCE(category, 'ingredient')) IN ('ingredient', 'beverage', 'beverages', 'food', 'bar', 'kitchen') AND COALESCE(quantity, 0) <= COALESCE(reorder_level, 0)`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM refundrequests WHERE LOWER(COALESCE(status, '')) = 'pending' AND (COALESCE(additionalnotes, '') ILIKE '%[FolioSource:hotel_folio_restaurant]%' OR (UPPER(COALESCE(ordernumber, '')) NOT LIKE 'EVENT-%' AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'GYM-%' AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'RES-%' AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'HOTEL-%' AND UPPER(COALESCE(ordernumber, '')) NOT LIKE 'FOLIO-%'))`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count
       FROM attendance_records ar
       LEFT JOIN staff_profiles sp ON sp.id = ar.staff_id
       LEFT JOIN users u ON u.id = COALESCE(ar.user_id, sp.user_id, ar.staff_id)
       WHERE COALESCE(ar.verification_status, 'pending') = 'pending'
         AND ar.check_in_at IS NOT NULL
         AND (${propertyDayExpression("COALESCE(ar.check_in_at, ar.created_at)")} = ${dayExpr} OR ar.check_in_at >= NOW() - INTERVAL '24 hours')
         AND (
           u.role::text IN ('kitchen', 'restaurantFrontDesk', 'waiterWaitress', 'staff', 'restaurantManager')
           OR LOWER(COALESCE(to_jsonb(sp)->>'department', '')) LIKE '%restaurant%'
         )`,
    ),
    safeNumber(
      `SELECT COUNT(*)::int AS count FROM public.kitchenorders WHERE created_at >= ${dayExpr} AND LOWER(COALESCE(status, '')) <> 'cancelled'`,
    ),
    safeNumber(
      `SELECT COALESCE(SUM(total), 0)::numeric AS total FROM public.kitchenorders WHERE created_at >= ${dayExpr} AND LOWER(COALESCE(status, '')) <> 'cancelled'`,
    ),
  ]);

  return NextResponse.json({
    role: session.role,
    generatedAt: new Date().toISOString(),
    metrics: {
      activeKitchenOrders,
      pendingTopUps,
      pendingVariances,
      lowStockRestaurantItems,
      pendingRestaurantRefunds,
      pendingRestaurantAttendance,
      todayRestaurantOrders,
      todayRestaurantSales: Number(todayRestaurantSales.toFixed(2)),
    },
  });
}
