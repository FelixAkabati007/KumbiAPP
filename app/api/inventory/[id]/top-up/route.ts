import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/api-auth";
import { query, transaction } from "@/lib/db";
import { updateSystemState } from "@/lib/system-sync";
import { publishRealtime } from "@/lib/realtime";
import { parsePositiveQuantity } from "@/lib/inventory-top-up-validation";
import { canTopUpInventory } from "@/lib/roles";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { getInventoryUnitSqlExpression, getPurchaseToStockQuantity, normalizeInventoryUnit } from "@/lib/inventory-units";
import { putBlob } from "@/lib/blob-storage";
import { ensureTopUpReviewSchema } from "@/lib/db/ensure-topup-schema";
import { activeFlagExpr } from "@/lib/db/user-sql";

const inventoryUnitSql = getInventoryUnitSqlExpression("purchase_unit");

const priceRoles = new Set(["admin", "manager", "restaurantManager", "kitchen", "frontDesk"]);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requirePermission("inventory");
  if (access.error) return access.error;
  try {
    const { id } = await params;
    const url = new URL(req.url);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 200);
    const result = await transaction((client) => client.query(
      `SELECT e.id, e.inventory_id AS inventory_item_id, e.quantity_before,
              e.quantity_delta AS quantity_added, e.quantity_after, e.staff_id AS performed_by,
              e.created_at AS performed_at, e.event_type AS source, e.reason,
              e.purchase_packaging_price_before, e.purchase_packaging_price_after,
              e.staff_name AS performed_by_name, e.staff_role AS performed_by_role,
              e.correlation_id, e.idempotency_key,
              COALESCE(e.metadata->>'evidencePathname', e.metadata->>'evidence_pathname') as evidence_pathname,
              COALESCE(e.metadata->>'status', 'pending_review') as status,
              e.metadata->>'reviewed_by_name' as reviewed_by_name,
              e.metadata->>'review_notes' as review_notes
       FROM inventory_events e
       WHERE e.inventory_id = $1 ORDER BY e.created_at DESC LIMIT $2`, [id, limit]
    ));
    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("Top-up history failed:", error);
    return NextResponse.json({ error: "Failed to fetch top-up history" }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requirePermission("inventory");
  if (access.error) return access.error;
  const session = access.session;
  if (!canTopUpInventory(session.role)) {
    return NextResponse.json({ error: "Forbidden: stock top-up access is restricted" }, { status: 403 });
  }
  try {
    const { id } = await params;
    const contentType = req.headers.get("content-type") || "";
    let body: Record<string, unknown> = {};
    let evidenceFile: File | null = null;
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData().catch(() => new FormData());
      body = {
        quantityAdded: formData.get("quantityAdded"),
        purchaseUnit: formData.get("purchaseUnit"),
        purchasePackagingPrice: formData.get("purchasePackagingPrice") ?? formData.get("costPerContainer"),
        reason: formData.get("reason"),
        idempotencyKey: formData.get("idempotencyKey"),
      };
      const rawEvidence = formData.get("evidence");
      if (rawEvidence instanceof File && rawEvidence.size > 0) {
        evidenceFile = rawEvidence;
      }
    } else {
      body = await req.json().catch(() => ({}));
    }

    const enteredQuantity = parsePositiveQuantity(body.quantityAdded);
    if (enteredQuantity === null) return NextResponse.json({ error: "Top-up quantity must be a positive number", code: "INVALID_QUANTITY" }, { status: 400 });
    const purchaseUnit = body.purchaseUnit ? String(body.purchaseUnit).trim().toLowerCase() : null;
    const requestedPrice = body.purchasePackagingPrice ?? body.costPerContainer;
    const hasPriceChange = requestedPrice !== undefined && requestedPrice !== null && String(requestedPrice).trim() !== "";
    const purchasePackagingPrice = hasPriceChange ? Number(requestedPrice) : null;
    if (hasPriceChange && (!priceRoles.has(session.role) || purchasePackagingPrice === null || !Number.isFinite(purchasePackagingPrice) || purchasePackagingPrice < 0)) {
      return NextResponse.json({ error: "Only authorized staff may set a valid Purchase Packaging price", code: "INVALID_PACKAGING_PRICE" }, { status: 403 });
    }
    const reason = body.reason ? String(body.reason).trim().slice(0, 500) : null;
    if (hasPriceChange && !reason) return NextResponse.json({ error: "Explain the local market price change before saving it", code: "PRICE_CHANGE_REASON_REQUIRED" }, { status: 400 });
    const idempotencyKey = String(body.idempotencyKey || req.headers.get("Idempotency-Key") || crypto.randomUUID()).trim();
    if (!idempotencyKey || idempotencyKey.length > 120) return NextResponse.json({ error: "Invalid idempotency key", code: "INVALID_IDEMPOTENCY_KEY" }, { status: 400 });

    let evidencePathname: string | null = null;
    let evidenceUrl: string | null = null;
    if (evidenceFile) {
      const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
      const MAX_EVIDENCE_SIZE = 5 * 1024 * 1024;
      if (!IMAGE_TYPES.has(evidenceFile.type) || evidenceFile.size > MAX_EVIDENCE_SIZE) {
        return NextResponse.json({ error: "Evidence must be a JPEG, PNG, or WebP image under 5MB", code: "INVALID_EVIDENCE" }, { status: 400 });
      }
      const ext = evidenceFile.type.split("/")[1] || "jpeg";
      const blob = await putBlob(
        `inventory-evidence/top-up/${id}/${crypto.randomUUID()}.${ext}`,
        evidenceFile,
        { access: "private", addRandomSuffix: false }
      );
      evidencePathname = blob.pathname;
      evidenceUrl = blob.url;
    }

    const canonicalNow = await getCanonicalTransactionTimestamp();
    const result = await transaction(async (client) => {
      const existing = await client.query(`SELECT id, inventory_item_id, quantity_before, quantity_added, quantity_after, performed_by, performed_at, source, request_metadata FROM inventory_top_up_audit WHERE idempotency_key = $1`, [idempotencyKey]);
      if (existing.rowCount) return { audit: existing.rows[0], duplicate: true };
      const item = await client.query(`SELECT id, quantity, name, unit, category, cost_per_container, quantity_per_container, cost_per_item, container_unit, density_g_per_ml FROM inventory WHERE id = $1 FOR UPDATE`, [id]);
      if (!item.rowCount) throw Object.assign(new Error("Inventory item not found"), { code: "NOT_FOUND" });
      const row = item.rows[0];
      let quantityAdded = enteredQuantity;
      let appliedConversion = null;
      const stockUnit = String(row.unit ?? "units");
      if (purchaseUnit) {
        const conversion = await client.query(
          `SELECT purchase_unit, base_unit, conversion_factor_to_base, yield_factor
           FROM inventory_item_uoms
           WHERE inventory_id = $1
             AND (${inventoryUnitSql} = LOWER(TRIM($2)) OR LOWER(TRIM(purchase_unit)) = LOWER(TRIM($2)))
             AND is_active = true
             AND (effective_to IS NULL OR effective_to > CURRENT_TIMESTAMP)
           ORDER BY effective_from DESC LIMIT 1`,
          [id, purchaseUnit]
        );
        const rawRule = conversion.rows[0];
        const safeUomRule =
          rawRule &&
          normalizeInventoryUnit(String(rawRule.base_unit ?? stockUnit)) === normalizeInventoryUnit(stockUnit)
            ? {
                purchaseUnit: String(rawRule.purchase_unit),
                baseUnit: String(rawRule.base_unit),
                conversionFactorToBase: Number(rawRule.conversion_factor_to_base),
                yieldFactor: Number(rawRule.yield_factor ?? 1),
              }
            : null;
        const resolvedAdded = getPurchaseToStockQuantity(enteredQuantity, purchaseUnit, stockUnit, {
          containerUnit: row.container_unit ? String(row.container_unit) : null,
          quantityPerContainer: row.quantity_per_container != null ? Number(row.quantity_per_container) : null,
          densityGPerMl: row.density_g_per_ml != null ? Number(row.density_g_per_ml) : null,
          uomRule: safeUomRule,
        });
        if (resolvedAdded === null || resolvedAdded <= 0) {
          throw Object.assign(new Error("No active conversion rule exists for this purchase unit"), { code: "CONVERSION_NOT_FOUND" });
        }
        quantityAdded = resolvedAdded;
        appliedConversion = safeUomRule
          ? {
              purchaseUnit: safeUomRule.purchaseUnit,
              baseUnit: safeUomRule.baseUnit,
              factor: safeUomRule.conversionFactorToBase,
              yieldFactor: safeUomRule.yieldFactor,
            }
          : {
              purchaseUnit,
              baseUnit: normalizeInventoryUnit(stockUnit) ?? stockUnit,
              factor: Number((resolvedAdded / enteredQuantity).toFixed(6)),
              yieldFactor: 1,
            };
      }
      const before = Number(row.quantity ?? 0);
      const priceBefore = Number(row.cost_per_container ?? 0);
      const priceAfter = hasPriceChange ? purchasePackagingPrice! : priceBefore;
      const quantityPerContainer = Number(row.quantity_per_container ?? 0);
      const costPerItem = quantityPerContainer > 0 ? priceAfter / quantityPerContainer : Number(row.cost_per_item ?? 0);
      const updated = await client.query(
        `UPDATE inventory
         SET quantity = quantity + $1,
             container_count = CASE WHEN quantity_per_container > 0 THEN ROUND((quantity + $1) / quantity_per_container, 4) ELSE container_count END,
             cost_per_container = $2,
             cost_per_item = $3,
             cost_price = CASE
               WHEN quantity_per_container > 0 AND $2 > 0 THEN ROUND($2 * ((quantity + $1) / quantity_per_container), 2)
               WHEN COALESCE($3::numeric, 0) > 0 THEN ROUND(GREATEST(0, quantity + $1) * $3::numeric, 2)
               WHEN $5::boolean THEN $2
               ELSE cost_price
             END,
             last_updated = NOW()
         WHERE id = $4
         RETURNING id, name, quantity, unit, cost_per_container, cost_per_item, container_count, cost_price`,
        [quantityAdded, priceAfter, costPerItem, id, hasPriceChange]
      );
      const after = Number(updated.rows[0].quantity);
      const metadata = {
        eventType: hasPriceChange ? "RESTOCK_AND_PRICE_CHANGE" : "RESTOCK",
        reason,
        staffName: session.name || session.email,
        staffRole: session.role,
        priceField: "Purchase Packaging",
        purchasePackagingPriceBefore: priceBefore,
        purchasePackagingPriceAfter: priceAfter,
        enteredQuantity,
        purchaseUnit,
        appliedConversion,
        evidencePathname,
        evidenceUrl,
        status: "pending_review",
      };
      const audit = await client.query(
        `INSERT INTO inventory_top_up_audit (
           inventory_item_id, quantity_before, quantity_added, quantity_after,
           performed_by, idempotency_key, source, request_metadata, performed_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz)
         RETURNING id, inventory_item_id, quantity_before, quantity_added, quantity_after, performed_by, performed_at, source, request_metadata`,
        [id, before, quantityAdded, after, session.id, idempotencyKey, hasPriceChange ? "manual_top_up_price_change" : "manual_top_up", JSON.stringify(metadata), canonicalNow]
      );
      await client.query(
        `INSERT INTO inventory_events (
           inventory_id, event_type, quantity_before, quantity_delta, quantity_after,
           purchase_packaging_price_before, purchase_packaging_price_after,
           cost_per_item_before, cost_per_item_after, reason,
           staff_id, staff_name, staff_role, correlation_id, idempotency_key, metadata, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::timestamptz)`,
        [id, hasPriceChange ? "RESTOCK_AND_PRICE_CHANGE" : "RESTOCK", before, quantityAdded, after, priceBefore, priceAfter, Number(item.rows[0].cost_per_item ?? 0), costPerItem, reason, session.id, session.name || session.email || session.id, session.role, idempotencyKey, idempotencyKey, JSON.stringify(metadata), canonicalNow]
      );
      return { item: updated.rows[0], audit: audit.rows[0], duplicate: false, priceBefore };
    });

    if (!result.duplicate) {
      await ensureTopUpReviewSchema();

      // Notify active General Managers, Admins, and Restaurant Managers
      const managers = await query(
        `SELECT u.id, u.email, u.role::text AS role FROM users u WHERE u.role::text IN ('admin', 'manager', 'restaurantManager') AND ${activeFlagExpr("u")}`
      );

      const staffName = session.name || session.email;
      const convertedQuantityAdded = Number(result.audit.quantity_added ?? enteredQuantity);
      const unitNote =
        purchaseUnit && purchaseUnit !== String(result.item.unit || "").toLowerCase()
          ? ` (${enteredQuantity} ${purchaseUnit})`
          : "";
      const notifTitle = `Stock Topped Up: ${result.item.name}`;
      const notifMessage = `${staffName} (${session.role}) topped up ${result.item.name} (+${convertedQuantityAdded} ${result.item.unit}${unitNote}, new balance: ${result.item.quantity} ${result.item.unit})${hasPriceChange ? ` with packaging price set to GHS ${purchasePackagingPrice}` : ""}${reason ? `. Reason: ${reason}` : ""}`;

      const dedupeKey = `inventory_topup:${result.audit.id}`;
      const notifMetadata = {
        dedupeKey,
        auditId: result.audit.id,
        inventoryItemId: id,
        itemName: result.item.name,
        quantityAdded: convertedQuantityAdded,
        enteredQuantity,
        purchaseUnit: purchaseUnit || null,
        unit: result.item.unit,
        newBalance: result.item.quantity,
        hasPriceChange,
        purchasePackagingPrice: hasPriceChange ? purchasePackagingPrice : null,
        previousPackagingPrice: result.priceBefore ?? null,
        reason: reason || null,
        performedBy: session.id,
        performedByName: staffName,
        performedByRole: session.role,
        evidencePathname,
        status: "pending_review",
      };

      for (const manager of managers.rows) {
        try {
          await query(
            `INSERT INTO notifications (recipient_user_id, title, message, type, metadata)
             SELECT $1, $2, $3, 'inventory_topup', $4
             WHERE NOT EXISTS (
               SELECT 1 FROM notifications n
               WHERE n.recipient_user_id::text = $1::text
                 AND n.type = 'inventory_topup'
                 AND n.metadata->>'dedupeKey' = $5::text
             )`,
            [manager.id, notifTitle, notifMessage, JSON.stringify(notifMetadata), dedupeKey]
          );
        } catch {
          await query(
            `INSERT INTO notifications (recipient_user_id, title, message, type)
             VALUES ($1, $2, $3, 'inventory_topup')`,
            [manager.id, notifTitle, notifMessage]
          );
        }
      }

      await Promise.all([
        publishRealtime("inventory.updated", id),
        publishRealtime("notifications.updated", id),
        updateSystemState("inventory"),
      ]);
    }

    return NextResponse.json(result, { status: result.duplicate ? 200 : 201 });
  } catch (error) {
    const typed = error as { code?: string };
    if (typed.code === "NOT_FOUND") return NextResponse.json({ error: "Inventory item not found", code: "INVENTORY_ITEM_NOT_FOUND" }, { status: 404 });
    if (typed.code === "CONVERSION_NOT_FOUND") return NextResponse.json({ error: "No active conversion rule exists for this purchase unit", code: "CONVERSION_RULE_NOT_FOUND" }, { status: 400 });
    if (typed.code === "23505") return NextResponse.json({ error: "This top-up was already submitted", code: "DUPLICATE_TOP_UP" }, { status: 409 });
    console.error("Inventory top-up failed:", error);
    return NextResponse.json({ error: "Failed to top up inventory" }, { status: 500 });
  }
}
