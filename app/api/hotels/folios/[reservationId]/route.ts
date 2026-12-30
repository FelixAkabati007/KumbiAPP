import { NextRequest, NextResponse } from "next/server";
import { query, transaction } from "@/lib/db";
import { z } from "zod";
import { requirePermission } from "@/lib/api-auth";
import {
  syncOverdueRoomCharges,
  syncShortStayRoomCharges,
} from "@/lib/services/hotel-folio";
import { getAuthoritativeNow } from "@/lib/property-time";
import { recordFinancialLedgerEntry } from "@/lib/financial-ledger";
import { calculateTaxes, getTaxConfiguration, roundMoney } from "@/lib/tax";
import { logAudit } from "@/lib/audit";

const paramsSchema = z.object({
  reservationId: z.string().uuid({ message: "Invalid reservation id" }),
});

const addChargeSchema = z.object({
  chargeType: z.enum(["service", "food", "other"]),
  amount: z.coerce
    .number()
    .positive({ message: "Amount must be greater than zero" })
    .max(1_000_000, { message: "Amount is too large" }),
  unitAmount: z.coerce.number().positive().max(1_000_000).optional(),
  description: z.string().max(255).optional(),
  inventoryItemId: z.string().uuid().optional(),
  quantity: z.coerce.number().positive().max(1000).optional(),
  payNow: z.boolean().optional(),
  paymentMethod: z.enum(["cash", "card", "mobile"]).optional(),
});

const chargeColumn: Record<
  z.infer<typeof addChargeSchema>["chargeType"],
  string
> = {
  service: "service_charges",
  food: "food_charges",
  other: "other_charges",
};

// Get a guest's folio (room/service/food/other charges + balance) for a reservation
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  try {
    const { error: authError } = await requirePermission("guestFolio");
    if (authError) return authError;

    const paramsResult = paramsSchema.safeParse(await context.params);
    if (!paramsResult.success) {
      return NextResponse.json(
        { error: "Invalid reservation id" },
        { status: 400 },
      );
    }
    const { reservationId } = paramsResult.data;

    await query(
      `
      INSERT INTO guest_folios (reservation_id, room_charge, total_charges, balance)
      SELECT r.id,
        CASE WHEN EXISTS (
          SELECT 1 FROM complimentary_authorizations ca
          WHERE ca.reservation_id = r.id
            AND ca.status = 'active'
            AND ca.valid_until > NOW()
            AND ca.room_waived = true
        ) THEN 0 ELSE COALESCE(r.total_price, rt.base_price, 0) END,
        CASE WHEN EXISTS (
          SELECT 1 FROM complimentary_authorizations ca
          WHERE ca.reservation_id = r.id
            AND ca.status = 'active'
            AND ca.valid_until > NOW()
            AND ca.room_waived = true
        ) THEN 0 ELSE COALESCE(r.total_price, rt.base_price, 0) END,
        CASE WHEN EXISTS (
          SELECT 1 FROM complimentary_authorizations ca
          WHERE ca.reservation_id = r.id
            AND ca.status = 'active'
            AND ca.valid_until > NOW()
            AND ca.room_waived = true
        ) THEN 0 ELSE COALESCE(r.total_price, rt.base_price, 0) END
      FROM reservations r
      JOIN room_types rt ON rt.id = r.room_type_id
      WHERE r.id = $1
        AND NOT EXISTS (SELECT 1 FROM guest_folios existing WHERE existing.reservation_id = r.id)
      `,
      [reservationId],
    );

  const authoritativeNow = await getAuthoritativeNow();
    const syncResult = await transaction(async (client) => {
      const overdueStay = await syncOverdueRoomCharges(
        client,
        reservationId,
        authoritativeNow,
      );
      const shortStay = await syncShortStayRoomCharges(
        client,
        reservationId,
        authoritativeNow,
      );
      return { ...overdueStay, shortStay };
    });
    const result = await query(
      `
      SELECT gf.*, r.reservation_number, g.first_name, g.last_name, rm.room_number
      FROM guest_folios gf
      JOIN reservations r ON r.id = gf.reservation_id
      JOIN guests g ON g.id = r.guest_id
      LEFT JOIN rooms rm ON rm.id = r.room_id
      WHERE gf.reservation_id = $1
      `,
      [reservationId],
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: "Folio not found" }, { status: 404 });
    }

    const items = await query(
      `SELECT i.id, i.category, i.description, i.quantity, i.unit_amount, i.total_amount,
              i.net_amount, i.tax_amount, i.source_type, i.source_id, i.created_at,
              i.created_by,
              u.name AS performed_by_name, u.email AS performed_by_email, u.role AS performed_by_role
       FROM guest_folio_items i
       LEFT JOIN users u ON u.id = i.created_by
       WHERE i.folio_id = (SELECT id FROM guest_folios WHERE reservation_id = $1) ORDER BY i.created_at ASC`,
      [reservationId],
    );

    const [restaurantOrdersRes, refundsRes] = await Promise.all([
      query(
        `SELECT ko.id, ko.ordernumber, ko.total, ko.paymentmethod, ko.status, ko.created_at,
                t.transaction_reference, t.metadata->'items' AS items
         FROM transactions t
         LEFT JOIN kitchenorders ko ON ko.ordernumber = t.transaction_reference
         WHERE t.metadata->>'reservationId' = $1
           AND t.metadata->>'source' = 'hotel-restaurant-paid-at-order'
           AND t.status = 'completed'
         ORDER BY t.created_at DESC`,
        [reservationId],
      ).catch(() => ({ rows: [] })),
      query(
        `SELECT id, orderid, ordernumber, refundamount, paymentmethod, refundmethod, reason, status, requestedat, transactionid
         FROM refundrequests
         WHERE orderid = $1 OR COALESCE(additionalnotes, '') ILIKE '%' || $1 || '%'
         ORDER BY requestedat DESC`,
        [reservationId],
      ).catch(() => ({ rows: [] })),
    ]);

    return NextResponse.json({
      ...result.rows[0],
      items: items.rows,
      restaurantOrders: restaurantOrdersRes.rows,
      refundRequests: refundsRes.rows,
      overdueStay: syncResult,
    });
  } catch (error) {
    console.error("Error fetching guest folio:", error);
    return NextResponse.json(
      { error: "Failed to fetch guest folio" },
      { status: 500 },
    );
  }
}

// Add a charge (service/food/other) to a guest's folio and recalculate totals/balance
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ reservationId: string }> },
) {
  try {
    const { session, error: authError } = await requirePermission("guestFolio");
    if (authError) return authError;

    const paramsResult = paramsSchema.safeParse(await context.params);
    if (!paramsResult.success) {
      return NextResponse.json(
        { error: "Invalid reservation id" },
        { status: 400 },
      );
    }
    const { reservationId } = paramsResult.data;

    const body = await request.json();
    const validationResult = addChargeSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error:
            validationResult.error.issues[0]?.message || "Invalid charge data",
        },
        { status: 400 },
      );
    }
    const {
      chargeType,
      amount: rawAmount,
      unitAmount: rawUnitAmount,
      quantity: rawQuantity,
      inventoryItemId,
      payNow = false,
      paymentMethod = "cash",
    } = validationResult.data;
    const qty = Number(rawQuantity ?? 1);
    const taxModule = chargeType === "food" ? "pos" : "rooms";
    const taxConfig = await getTaxConfiguration();
    const column = chargeColumn[chargeType];

    const result = await transaction(async (client) => {
      const folioResult = await client.query(
        `SELECT gf.id, r.status AS reservation_status, r.reservation_number, concat_ws(' ', g.first_name, g.last_name) AS guest_name, rm.room_number
         FROM guest_folios gf
         JOIN reservations r ON r.id = gf.reservation_id
         JOIN guests g ON g.id = r.guest_id
         LEFT JOIN rooms rm ON rm.id = r.room_id
         WHERE gf.reservation_id = $1 FOR UPDATE OF gf`,
        [reservationId],
      );
      const folio = folioResult.rows[0];
      if (!folio) return null;
      if (folio.reservation_status !== "checked_in") {
        throw new Error("RESERVATION_NOT_CHECKED_IN");
      }

      let resolvedDescription = validationResult.data.description?.trim() || `${chargeType} charge`;
      let baseAmount = rawUnitAmount != null ? roundMoney(rawUnitAmount * qty) : roundMoney(rawAmount);
      let inventoryAuditItem: { id: string; name: string; unitSellingPrice: number } | null = null;

      if (inventoryItemId) {
        const supplyRes = await client.query<{
          id: string;
          name: string | null;
          category: string | null;
          department_scope: string | null;
          is_guest_folio_item: boolean | null;
          quantity: string | number | null;
          unit: string | null;
          selling_price: string | number | null;
        }>(
          `SELECT id, name, category, COALESCE(department_scope, 'shared') AS department_scope,
                  COALESCE(is_guest_folio_item, false) AS is_guest_folio_item,
                  quantity, unit, selling_price
           FROM inventory
           WHERE id = $1
           FOR UPDATE`,
          [inventoryItemId],
        );
        const supply = supplyRes.rows[0];
        if (!supply) {
          throw new Error("Selected inventory item was not found");
        }
        const scope = String(supply.department_scope ?? "shared").toLowerCase();
        const storedSellingPrice =
          supply.selling_price !== null && supply.selling_price !== undefined
            ? Number(supply.selling_price)
            : 0;
        if (
          String(supply.category ?? "").toLowerCase() !== "supply" ||
          !["hotel", "shared"].includes(scope) ||
          !Boolean(supply.is_guest_folio_item) ||
          storedSellingPrice <= 0
        ) {
          await logAudit({
            action: "FOLIO_NON_RETAIL_SUPPLY_BLOCKED",
            entityType: "INVENTORY",
            entityId: supply.id,
            performedBy: session.id,
            details: {
              reservationId,
              reservationNumber: folio.reservation_number,
              itemName: supply.name,
              category: supply.category,
              departmentScope: scope,
              isGuestFolioItem: Boolean(supply.is_guest_folio_item),
              sellingPrice: storedSellingPrice,
              actorRole: session.role,
              actorEmail: session.email,
            },
          });
          throw new Error("Only approved Guest Retail supplies with an active Folio selling price can be billed here");
        }
        if (Number(supply.quantity ?? 0) < qty) {
          throw new Error("Selected inventory item is out of stock");
        }
        const canOverrideConfiguredPrice = ["admin", "manager", "hotelManager"].includes(session.role);
        if (!canOverrideConfiguredPrice) {
          baseAmount = roundMoney(storedSellingPrice * qty);
        }
        inventoryAuditItem = {
          id: supply.id,
          name: supply.name ?? resolvedDescription,
          unitSellingPrice: storedSellingPrice,
        };
        if (!validationResult.data.description?.trim() && supply.name) {
          resolvedDescription = supply.name.trim();
        }
      }

      const taxes = calculateTaxes(baseAmount, taxConfig, taxModule);
      const amount = roundMoney(taxes.total);
      const unitTaxInclusiveAmount = roundMoney(amount / qty);

      const rawDescription = resolvedDescription;
      const itemDescription = payNow
        ? `${rawDescription} (Paid Instantly · ${paymentMethod})`
        : rawDescription;

      await client.query(
        `INSERT INTO guest_folio_items
          (reservation_id, folio_id, category, description, quantity, unit_amount, total_amount, net_amount, tax_amount, source_type, source_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          reservationId,
          folio.id,
          chargeType,
          itemDescription,
          qty,
          unitTaxInclusiveAmount,
          amount,
          taxes.subtotal,
          taxes.tax,
          payNow ? "folio_instant" : "folio",
          inventoryItemId ?? null,
          session.id,
        ],
      );

      const chargeReference = `FOLIO-${reservationId}-${crypto.randomUUID()}`;
      const isFoodCharge = chargeType === "food";
      const chargeMetadata = {
        source: payNow
          ? (isFoodCharge ? "hotel-folio-instant-food" : "hotel-folio-instant")
          : "hotel-folio-charge",
        department: isFoodCharge ? "restaurant" : "hotel",
        departmentLabel: isFoodCharge ? "Restaurant" : "Hotel",
        reservationId,
        reservationNumber: folio.reservation_number,
        customerName: folio.guest_name,
        roomNumber: folio.room_number,
        chargeType,
        inventoryItemId: inventoryItemId ?? null,
        quantity: qty,
        payNow,
        paymentMethod: payNow ? paymentMethod : "guest-folio",
        description: rawDescription,
        items: [
          {
            name: rawDescription,
            quantity: qty,
            price: unitTaxInclusiveAmount,
            total: amount,
            category: chargeType,
          },
        ],
        grossAmount: amount,
        subtotal: taxes.subtotal,
        taxAmount: taxes.tax,
        taxBreakdown: taxes.breakdown,
        performedBy: {
          id: session.id,
          name: session.name,
          email: session.email,
          role: session.role,
        },
      };
      const folioActorUserId = session?.id && /^[0-9a-f-]{36}$/i.test(session.id) ? session.id : null;
      if (payNow) {
        await client.query(
          `INSERT INTO transactions (order_id, transaction_reference, amount, currency, method, status, metadata, performed_by)
           SELECT NULL, $1::text, $2::numeric, 'GHS', $3::payment_method_enum, 'completed', $4::jsonb, $5::uuid
           WHERE NOT EXISTS (
             SELECT 1 FROM transactions WHERE transaction_reference = $1::text
           )`,
          [
            chargeReference,
            amount.toFixed(2),
            paymentMethod,
            JSON.stringify(chargeMetadata),
            folioActorUserId,
          ],
        );
        await recordFinancialLedgerEntry(client, {
          eventKey: `folio-instant:${chargeReference}`,
          amount,
          direction: "credit",
          status: "posted",
          source: isFoodCharge ? "hotel_folio_instant_food" : "hotel_folio_instant",
          paymentMethod,
          entityType: "reservation",
          entityId: reservationId,
          metadata: chargeMetadata,
        });
      } else {
        await client.query(
          `INSERT INTO transactions (order_id, transaction_reference, amount, currency, method, status, metadata, performed_by)
           SELECT NULL, $1::text, $2::numeric, 'GHS', 'guest-folio', 'completed', $3::jsonb, $4::uuid
           WHERE NOT EXISTS (
             SELECT 1 FROM transactions WHERE transaction_reference = $1::text
           )`,
          [
            chargeReference,
            amount.toFixed(2),
            JSON.stringify(chargeMetadata),
            folioActorUserId,
          ],
        );
        await recordFinancialLedgerEntry(client, {
          eventKey: `folio-charge:${chargeReference}`,
          amount,
          direction: "debit",
          status: "posted",
          source: "hotel_folio",
          paymentMethod: "guest-folio",
          entityType: "reservation",
          entityId: reservationId,
          metadata: chargeMetadata,
        });
      }

      if (validationResult.data.inventoryItemId) {
        const deductQty = qty;
        const invRow = await client.query(
          `UPDATE inventory
           SET quantity = quantity - $1,
               container_count = CASE
                 WHEN COALESCE(quantity_per_container, 0) > 0 THEN ROUND((quantity - $1::numeric) / quantity_per_container, 4)
                 ELSE container_count
               END,
               last_updated = NOW()
           WHERE id = $2 AND quantity >= $1
           RETURNING id`,
          [deductQty, validationResult.data.inventoryItemId]
        );
        if (invRow.rowCount !== 1) {
          throw new Error("Selected inventory item is out of stock");
        }
        await client.query(
          `INSERT INTO inventory_movements (inventory_id, quantity_delta, movement_type, source_type, source_id, actor_id, reason)
           VALUES ($1, $2, 'sale', 'hotel_folio_charge', $3, $4, $5)`,
          [
            validationResult.data.inventoryItemId,
            -deductQty,
            chargeReference,
            session.id,
            `Guest folio sale (${deductQty}x): ${rawDescription}`,
          ]
        );
        await logAudit({
          action: "HOTEL_FOLIO_SUPPLY_SOLD",
          entityType: "INVENTORY",
          entityId: validationResult.data.inventoryItemId,
          performedBy: session.id,
          details: {
            reservationId,
            reservationNumber: folio.reservation_number,
            roomNumber: folio.room_number,
            itemName: inventoryAuditItem?.name ?? rawDescription,
            quantitySold: deductQty,
            unitSellingPrice: inventoryAuditItem?.unitSellingPrice ?? null,
            netSubtotal: taxes.subtotal,
            taxAmount: taxes.tax,
            totalBilled: amount,
            payNow,
            paymentMethod: payNow ? paymentMethod : "guest-folio",
            chargeReference,
            actorName: session.name,
            actorRole: session.role,
          },
        });
      }

      const updated = await client.query(
        `UPDATE guest_folios
         SET ${column} = COALESCE(${column}, 0) + $1,
             total_charges = COALESCE(room_charge, 0) + COALESCE(service_charges, 0) + COALESCE(food_charges, 0) + COALESCE(other_charges, 0) + $1,
             paid_amount = COALESCE(paid_amount, 0) + $3,
             balance = GREATEST(0, COALESCE(room_charge, 0) + COALESCE(service_charges, 0) + COALESCE(food_charges, 0) + COALESCE(other_charges, 0) + $1 - (COALESCE(paid_amount, 0) + $3)),
             last_updated = NOW()
         WHERE reservation_id = $2 RETURNING *`,
        [amount, reservationId, payNow ? amount : 0],
      );
      if (!updated.rows[0]) return null;
      const items = await client.query(
        `SELECT i.id, i.category, i.description, i.quantity, i.unit_amount, i.total_amount,
                i.net_amount, i.tax_amount, i.source_type, i.source_id, i.created_at,
                i.created_by,
                u.name AS performed_by_name, u.email AS performed_by_email, u.role AS performed_by_role
         FROM guest_folio_items i
         LEFT JOIN users u ON u.id = i.created_by
         WHERE i.folio_id = $1 ORDER BY i.created_at ASC`,
        [folio.id],
      );
      return {
        ...updated.rows[0],
        items: items.rows,
        addedCharge: {
          subtotal: taxes.subtotal,
          tax: taxes.tax,
          total: amount,
          breakdown: taxes.breakdown,
          quantity: qty,
        },
      };
    });

    if (!result) {
      return NextResponse.json({ error: "Folio not found" }, { status: 404 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Error updating guest folio:", error);
    const message = error instanceof Error ? error.message : "Failed to update guest folio";
    if (message === "RESERVATION_NOT_CHECKED_IN") {
      return NextResponse.json(
        { error: "Charges can only be added while the guest is checked in" },
        { status: 409 },
      );
    }
    if (
      message === "Selected inventory item is out of stock" ||
      message === "Selected inventory item was not found" ||
      message === "Only approved Guest Retail supplies with an active Folio selling price can be billed here"
    ) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    return NextResponse.json(
      { error: "Failed to update guest folio" },
      { status: 500 },
    );
  }
}
