import jwt from "jsonwebtoken";
import { getJwtSecret } from "@/lib/auth";
import { query } from "@/lib/db";
import { calculateTaxes, getTaxConfiguration } from "@/lib/tax";

export const POS_SELF_DISCOUNT_MAX_PERCENT = 10;

export const SUPERVISOR_DISCOUNT_ROLES = new Set([
  "admin",
  "manager",
  "generalManager",
  "restaurantManager",
]);

export type PosPricingOrderItem = {
  id?: string;
  name: string;
  price: number;
  originalPrice?: number;
  barcode?: string;
  category?: string;
  quantity: number;
  notes?: string;
  prepTime?: number;
  discountPercent?: number;
  discountAmount?: number;
  discountReason?: string;
  approvedBy?: string;
  approvalToken?: string;
};

export type PosOrderDiscount = {
  type: "percent" | "fixed";
  value: number;
  reason?: string;
  approvedBy?: string;
  approvalToken?: string;
};

type DiscountApprovalPayload = {
  purpose: "pos_discount_approval";
  managerId: string;
  managerName: string;
  managerRole: string;
};

export function createDiscountApprovalToken(manager: {
  id: string;
  name: string;
  role: string;
}): string {
  return jwt.sign(
    {
      purpose: "pos_discount_approval",
      managerId: String(manager.id),
      managerName: String(manager.name || "Manager"),
      managerRole: String(manager.role),
    } satisfies DiscountApprovalPayload,
    getJwtSecret(),
    { expiresIn: "24h" },
  );
}

export function verifyDiscountApprovalToken(
  token: unknown,
): { id: string; name: string; role: string } | null {
  if (typeof token !== "string" || !token.trim()) return null;
  try {
    const decoded = jwt.verify(token.trim(), getJwtSecret()) as Partial<DiscountApprovalPayload>;
    if (
      decoded?.purpose !== "pos_discount_approval" ||
      !decoded.managerId ||
      !decoded.managerRole ||
      !SUPERVISOR_DISCOUNT_ROLES.has(String(decoded.managerRole))
    ) {
      return null;
    }
    return {
      id: String(decoded.managerId),
      name: String(decoded.managerName || "Manager"),
      role: String(decoded.managerRole),
    };
  } catch {
    return null;
  }
}

export type ResolvedPosPricingResult =
  | {
      ok: true;
      pricedItems: Array<PosPricingOrderItem & { price: number; discountPercent: number }>;
      pricedItemsSubtotal: number;
      computedSubtotal: number;
      authoritativeUnitPricesApplied: boolean;
    }
  | {
      ok: false;
      status: 400 | 403 | 409;
      error: string;
    };

/**
 * Validates POS line-item prices against authoritative `menu_items.price` records,
 * enforces supervisor authorization for fixed or >10% concessions, and verifies
 * the billed total against discounted line items and active tax rules.
 */
export async function validateAndResolvePosOrderPricing(input: {
  sessionRole: string;
  items: PosPricingOrderItem[];
  total: number;
  tax?: number;
  orderDiscount?: PosOrderDiscount;
  discountApprovalToken?: string;
  isOfflineSync?: boolean;
  skipTotalCheck?: boolean;
}): Promise<ResolvedPosPricingResult> {
  const {
    sessionRole,
    items,
    total,
    tax,
    orderDiscount,
    discountApprovalToken,
    isOfflineSync = false,
    skipTotalCheck = false,
  } = input;

  for (const item of items) {
    if (
      !Number.isFinite(Number(item.price)) ||
      Number(item.price) < 0 ||
      !Number.isInteger(Number(item.quantity)) ||
      Number(item.quantity) <= 0
    ) {
      return { ok: false, status: 400, error: "Invalid order item pricing or quantity" };
    }
    if (
      !Number.isFinite(Number(item.discountPercent ?? 0)) ||
      Number(item.discountPercent ?? 0) < 0 ||
      Number(item.discountPercent ?? 0) > 100
    ) {
      return { ok: false, status: 400, error: "Discount must be between 0 and 100 percent" };
    }
  }

  if (orderDiscount && typeof orderDiscount === "object") {
    const discountVal = Number(orderDiscount.value ?? 0);
    if (!Number.isFinite(discountVal) || discountVal < 0) {
      return { ok: false, status: 400, error: "Invalid order discount value" };
    }
    if (orderDiscount.type === "percent" && discountVal > 100) {
      return { ok: false, status: 400, error: "Order discount percent cannot exceed 100%" };
    }
  }

  // Enforce supervisor approval server-side for fixed discounts or concessions > 10%
  const exceedsSelfPercent =
    items.some((item) => Number(item.discountPercent ?? 0) > POS_SELF_DISCOUNT_MAX_PERCENT) ||
    (orderDiscount?.type === "percent" && Number(orderDiscount.value ?? 0) > POS_SELF_DISCOUNT_MAX_PERCENT);
  const hasFixedDiscount =
    orderDiscount?.type === "fixed" && Number(orderDiscount.value ?? 0) > 0;

  if (exceedsSelfPercent || hasFixedDiscount) {
    const isSupervisor = SUPERVISOR_DISCOUNT_ROLES.has(sessionRole);
    const candidateTokens = [
      discountApprovalToken,
      orderDiscount?.approvalToken,
      ...items.map((item) => item.approvalToken),
    ];
    const verifiedManager = candidateTokens
      .map((tok) => verifyDiscountApprovalToken(tok))
      .find((mgr) => mgr !== null);

    if (!isSupervisor && !verifiedManager) {
      return {
        ok: false,
        status: 403,
        error: "Manager authorization required for fixed discounts or concessions above 10%",
      };
    }
  }

  // Resolve authoritative menu_items prices from DB strictly for UUID items (plus name fallback for non-UUID legacy items)
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const itemIds = Array.from(
    new Set(
      items
        .map((item) => (typeof item.id === "string" ? item.id.trim() : ""))
        .filter((id) => id.length > 0),
    ),
  );
  const itemNamesLower = Array.from(
    new Set(
      items
        .map((item) => item.name.trim().toLowerCase())
        .filter((name) => name.length > 0),
    ),
  );
  const dbPriceById = new Map<string, number>();
  const dbPriceByName = new Map<string, number>();
  let hasCatalogRows = false;
  if (itemIds.length > 0 || itemNamesLower.length > 0) {
    try {
      const catalogCountRes = await query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM menu_items`,
      );
      hasCatalogRows = Number(catalogCountRes?.rows?.[0]?.count ?? 0) > 0;
      const priceRes = await query<{ id: string; name: string; price: string | number }>(
        `SELECT id::text AS id, name, price
         FROM menu_items
         WHERE id::text = ANY($1::text[]) OR LOWER(TRIM(name)) = ANY($2::text[])`,
        [itemIds, itemNamesLower],
      );
      for (const row of priceRes?.rows ?? []) {
        const numericDbPrice = Number(row.price);
        if (Number.isFinite(numericDbPrice) && numericDbPrice >= 0) {
          dbPriceById.set(String(row.id), numericDbPrice);
          if (row.name) dbPriceByName.set(String(row.name).trim().toLowerCase(), numericDbPrice);
        }
      }
    } catch (err) {
      const pgCode = (err as { code?: string })?.code;
      if (pgCode !== "42P01") {
        // Re-throw unexpected DB errors in production rather than trusting client prices blindly
        if (process.env.NODE_ENV === "production") {
          throw err;
        }
      }
    }
  }

  let authoritativeUnitPricesApplied = false;
  for (const item of items) {
    const itemId = typeof item.id === "string" ? item.id.trim() : "";
    const resolvedDbPrice =
      (itemId ? dbPriceById.get(itemId) : undefined) ??
      dbPriceByName.get(item.name.trim().toLowerCase());
    if (hasCatalogRows && itemId && uuidRegex.test(itemId) && resolvedDbPrice === undefined) {
      return {
        ok: false,
        status: 409,
        error: `Menu item "${item.name}" is missing from the active catalog. Please refresh POS.`,
      };
    }
    if (resolvedDbPrice === undefined) continue;
    authoritativeUnitPricesApplied = true;
    const authoritativePrice = resolvedDbPrice;
    const submittedBase = Number(item.originalPrice ?? item.price);
    if (!isOfflineSync && Math.abs(authoritativePrice - submittedBase) > 0.01) {
      return {
        ok: false,
        status: 409,
        error: `Menu price for "${item.name}" changed (expected ${authoritativePrice.toFixed(2)}). Please refresh POS cart.`,
      };
    }
  }

  const hasPerItemDiscounts = items.some((item) => Number(item.discountPercent ?? 0) > 0);
  const pricedItems = items.map((item) => {
    const itemId = typeof item.id === "string" ? item.id.trim() : "";
    const catalogPrice =
      (itemId ? dbPriceById.get(itemId) : undefined) ??
      dbPriceByName.get(item.name.trim().toLowerCase());
    const basePrice =
      catalogPrice !== undefined
        ? catalogPrice
        : Number(item.price);
    const itemDiscount = Number(item.discountPercent ?? 0);
    const effectivePct =
      itemDiscount > 0
        ? itemDiscount
        : orderDiscount?.type === "percent" && Number(orderDiscount.value) > 0
          ? Math.min(100, Math.max(0, Number(orderDiscount.value)))
          : 0;
    return {
      ...item,
      discountPercent: effectivePct,
      price: basePrice * (1 - effectivePct / 100),
    };
  });

  const pricedItemsSubtotal = pricedItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  let rawSubtotal = pricedItemsSubtotal;
  if (orderDiscount && orderDiscount.type === "fixed" && Number(orderDiscount.value) > 0) {
    rawSubtotal = Math.max(0, rawSubtotal - Number(orderDiscount.value));
  } else if (!hasPerItemDiscounts && orderDiscount && orderDiscount.type === "percent" && Number(orderDiscount.value) > 0) {
    // Already applied via effectivePct per item above
  }
  const computedSubtotal = rawSubtotal;

  if (!skipTotalCheck) {
    const numericTotal = Number(total);
    const roundingTolerance = Math.max(0.05, items.length * 0.01);
    const explicitTax = Number.isFinite(Number(tax)) && Number(tax) >= 0 ? Number(tax) : 0;
    const matchesSubtotal = Math.abs(computedSubtotal - numericTotal) <= roundingTolerance;
    const matchesExplicitTax =
      explicitTax > 0 && Math.abs(computedSubtotal + explicitTax - numericTotal) <= roundingTolerance;

    let matchesConfiguredTax = false;
    if (!matchesSubtotal && !matchesExplicitTax) {
      try {
        const taxConfig = await getTaxConfiguration();
        const taxResult = calculateTaxes(computedSubtotal, taxConfig, "pos");
        matchesConfiguredTax = Math.abs(taxResult.total - numericTotal) <= roundingTolerance;
      } catch {
        matchesConfiguredTax = false;
      }
    }

    const matchesOfflineHistoricalTax =
      isOfflineSync &&
      numericTotal >= computedSubtotal - roundingTolerance &&
      numericTotal <= computedSubtotal * 1.5 + 1;

    if (!matchesSubtotal && !matchesExplicitTax && !matchesConfiguredTax && !matchesOfflineHistoricalTax) {
      return {
        ok: false,
        status: 400,
        error: "Order total does not match discounted line items",
      };
    }
  }

  return {
    ok: true,
    pricedItems,
    pricedItemsSubtotal,
    computedSubtotal,
    authoritativeUnitPricesApplied,
  };
}
