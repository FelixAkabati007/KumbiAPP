import { PROPERTY_TIME_ZONE } from "@/lib/property-time";
import type { TaxConfiguration } from "@/lib/settings";
import { calculateTaxes, defaultTaxConfiguration, roundMoney } from "@/lib/tax-calc";
import type { RefundRequest, SalesData } from "@/lib/types";
import { classifyRefundDepartment } from "@/lib/refund-scope";

export type SalesDepartment = "hotel" | "restaurant" | "event" | "gym";

export const SALES_SUCCESS_STATUSES = [
  "success",
  "successful",
  "completed",
  "succeeded",
  "paid",
  "posted",
] as const;

export const SALES_CATEGORY_META: Record<
  string,
  { label: string; shortLabel: string; color: string; badgeClass: string }
> = {
  ghanaian: {
    label: "Ghanaian Cuisine",
    shortLabel: "Ghanaian",
    color: "hsl(var(--chart-1))",
    badgeClass:
      "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/30 dark:text-red-200 dark:border-red-700",
  },
  continental: {
    label: "Continental",
    shortLabel: "Continental",
    color: "hsl(var(--chart-2))",
    badgeClass:
      "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/30 dark:text-blue-200 dark:border-blue-700",
  },
  beverages: {
    label: "Beverages & Bar",
    shortLabel: "Beverages",
    color: "hsl(var(--chart-3))",
    badgeClass:
      "bg-cyan-100 text-cyan-800 border-cyan-200 dark:bg-cyan-900/30 dark:text-cyan-200 dark:border-cyan-700",
  },
  desserts: {
    label: "Desserts",
    shortLabel: "Desserts",
    color: "hsl(var(--chart-4))",
    badgeClass:
      "bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-900/30 dark:text-pink-200 dark:border-pink-700",
  },
  sides: {
    label: "Sides & Extras",
    shortLabel: "Sides",
    color: "hsl(var(--chart-5))",
    badgeClass:
      "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700",
  },
  gym: {
    label: "Gym & Fitness",
    shortLabel: "Gym",
    color: "hsl(var(--chart-1))",
    badgeClass:
      "bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-900/30 dark:text-orange-200 dark:border-orange-700",
  },
  hotel: {
    label: "Hotel & Rooms",
    shortLabel: "Hotel",
    color: "hsl(var(--chart-2))",
    badgeClass:
      "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700",
  },
  event: {
    label: "Events & Rentals",
    shortLabel: "Events",
    color: "hsl(var(--chart-3))",
    badgeClass:
      "bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-900/30 dark:text-purple-200 dark:border-purple-700",
  },
  restaurant: {
    label: "Restaurant & Bar",
    shortLabel: "Restaurant",
    color: "hsl(var(--chart-4))",
    badgeClass:
      "bg-yellow-100 text-yellow-800 border-yellow-200 dark:bg-yellow-900/30 dark:text-yellow-200 dark:border-yellow-700",
  },
  other: {
    label: "Other Services",
    shortLabel: "Other",
    color: "hsl(var(--chart-5))",
    badgeClass:
      "bg-gray-100 text-gray-800 border-gray-200 dark:bg-gray-900/30 dark:text-gray-200 dark:border-gray-700",
  },
};

export function getCategoryMeta(categoryKey: string) {
  return (
    SALES_CATEGORY_META[categoryKey] ?? {
      label: categoryKey
        .replace(/[_-]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase()),
      shortLabel: categoryKey.slice(0, 12),
      color: "hsl(var(--chart-5))",
      badgeClass: SALES_CATEGORY_META.other.badgeClass,
    }
  );
}

export function normalizePaymentMethodKey(raw?: unknown): string {
  const cleaned = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (!cleaned || cleaned === "unknown") return "unknown";
  if (cleaned === "cash") return "cash";
  if (cleaned === "mobile" || cleaned === "mobile_money" || cleaned === "momo") {
    return "mobile_money";
  }
  if (
    cleaned === "card" ||
    cleaned === "pos_card" ||
    cleaned === "visa" ||
    cleaned === "mastercard" ||
    cleaned === "debit_card" ||
    cleaned === "credit_card"
  ) {
    return "card";
  }
  if (cleaned === "bank_transfer" || cleaned === "transfer" || cleaned === "bank") {
    return "bank_transfer";
  }
  if (cleaned === "paid_at_order") return "paid_at_order";
  if (cleaned === "room_charge" || cleaned === "guest_folio") return "room_charge";
  return cleaned;
}

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  mobile_money: "Mobile Money",
  card: "Card",
  bank_transfer: "Bank Transfer",
  paid_at_order: "Paid at Order",
  room_charge: "Room Charge",
  unknown: "Unspecified",
};

export function formatPaymentMethodLabel(raw?: unknown): string {
  const key = normalizePaymentMethodKey(raw);
  if (PAYMENT_METHOD_LABELS[key]) return PAYMENT_METHOD_LABELS[key];
  return key
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function normalizeSalesDepartment(
  source?: unknown,
  orderType?: unknown,
  orderNumber?: unknown,
): SalesDepartment {
  const s = String(source ?? "").trim().toLowerCase();
  const ot = String(orderType ?? "").trim().toLowerCase();
  const num = String(orderNumber ?? "").trim().toUpperCase();

  if (
    s.startsWith("gym") ||
    ot.includes("gym") ||
    num.startsWith("GYM-")
  ) {
    return "gym";
  }
  if (
    s.startsWith("event") ||
    ot === "event" ||
    num.startsWith("EVENT-")
  ) {
    return "event";
  }
  if (
    s === "hotel-restaurant-paid-at-order" ||
    s === "hotel-folio-restaurant" ||
    s === "hotel_folio_instant_food" ||
    s === "pos-order-completion" ||
    s.startsWith("restaurant") ||
    ot === "room-service" ||
    ot === "dine-in" ||
    ot === "takeout" ||
    ot === "delivery" ||
    num.startsWith("ORD-") ||
    num.startsWith("POS-")
  ) {
    return "restaurant";
  }
  if (
    s.startsWith("hotel") ||
    ot === "hotel" ||
    num.startsWith("HOTEL-") ||
    num.startsWith("RES") ||
    num.startsWith("FOLIO-")
  ) {
    return "hotel";
  }
  return "restaurant";
}

export function resolveSalesItemCategoryKey(
  rawCategory?: unknown,
  orderType?: unknown,
  source?: unknown,
  orderNumber?: unknown,
): string {
  const raw = String(rawCategory ?? "").trim().toLowerCase();
  if (
    raw === "ghanaian" ||
    raw === "continental" ||
    raw === "beverages" ||
    raw === "desserts" ||
    raw === "sides"
  ) {
    return raw;
  }

  const dept = normalizeSalesDepartment(source, orderType, orderNumber);
  if (
    raw.includes("gym") ||
    raw.includes("fitness") ||
    raw.includes("membership") ||
    raw.includes("workout") ||
    raw.includes("pass") ||
    dept === "gym"
  ) {
    return "gym";
  }
  if (
    raw.includes("hotel") ||
    raw.includes("room") ||
    raw.includes("stay") ||
    raw.includes("folio") ||
    dept === "hotel"
  ) {
    return "hotel";
  }
  if (
    raw.includes("event") ||
    raw.includes("venue") ||
    raw.includes("hall") ||
    raw.includes("rental") ||
    dept === "event"
  ) {
    return "event";
  }
  if (raw.includes("beverage") || raw.includes("drink") || raw.includes("bar")) {
    return "beverages";
  }
  if (dept === "restaurant") {
    return "restaurant";
  }
  return "other";
}

export function allocateOrderCategoryEntries(order: SalesData): Array<{
  categoryKey: string;
  label: string;
  quantity: number;
  revenue: number;
  subtotal: number;
  itemName: string;
  isRental: boolean;
}> {
  const dept = normalizeSalesDepartment(order.source, order.orderType, order.orderNumber);
  if (!Array.isArray(order.items) || order.items.length === 0) {
    const fallbackName = order.customerName
      ? `${order.orderNumber} (${order.customerName})`
      : order.orderNumber;
    const categoryKey = dept;
    return [
      {
        categoryKey,
        label: getCategoryMeta(categoryKey).label,
        quantity: 1,
        revenue: roundMoney(order.total),
        subtotal: roundMoney(order.subtotal ?? order.total),
        itemName: fallbackName,
        isRental: dept === "hotel" || dept === "event",
      },
    ];
  }

  const rawLines = order.items.map((item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = Number(item.price) || 0;
    const lineSubtotal = roundMoney(unitPrice * qty);
    const categoryKey = resolveSalesItemCategoryKey(
      (item as { reportCategory?: unknown }).reportCategory ?? item.category,
      order.orderType,
      order.source,
      order.orderNumber,
    );
    const isRental =
      dept === "event" ||
      dept === "hotel" ||
      /venue|hire|rental|rent|sound system|premises|chair|room/i.test(item.name || "");
    return {
      categoryKey,
      label: getCategoryMeta(categoryKey).label,
      quantity: qty,
      lineSubtotal,
      itemName: item.name || order.orderNumber,
      isRental,
    };
  });

  const subtotalSum = rawLines.reduce((sum, l) => sum + Math.max(0, l.lineSubtotal), 0);
  const targetTotal = roundMoney(order.total);
  let allocatedRunning = 0;

  return rawLines.map((line, index) => {
    let allocatedGross: number;
    if (index === rawLines.length - 1) {
      allocatedGross = roundMoney(Math.max(0, targetTotal - allocatedRunning));
    } else if (subtotalSum > 0) {
      allocatedGross = roundMoney((Math.max(0, line.lineSubtotal) / subtotalSum) * targetTotal);
    } else {
      allocatedGross = roundMoney(targetTotal / rawLines.length);
    }
    allocatedRunning = roundMoney(allocatedRunning + allocatedGross);

    return {
      categoryKey: line.categoryKey,
      label: line.label,
      quantity: line.quantity,
      revenue: allocatedGross,
      subtotal: line.lineSubtotal,
      itemName: line.itemName,
      isRental: line.isRental,
    };
  });
}

export function getAccraDateIso(input: Date | string = new Date()): string {
  const dt = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: PROPERTY_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PROPERTY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

export function getAccraHourNumber(input: Date | string): number {
  const dt = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(dt.getTime())) return 0;
  const hourStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: PROPERTY_TIME_ZONE,
    hour: "2-digit",
    hour12: false,
  }).format(dt);
  const parsed = Number.parseInt(hourStr, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

export function formatAccraDateLabel(dateIso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return dateIso;
  const dt = new Date(`${dateIso}T12:00:00.000Z`);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: PROPERTY_TIME_ZONE,
    month: "short",
    day: "numeric",
  }).format(dt);
}

export function getPropertyDateBoundaries(now: Date = new Date()) {
  const todayIso = getAccraDateIso(now);
  const startOfToday = new Date(`${todayIso}T00:00:00.000Z`);
  const dayOfWeek = startOfToday.getUTCDay();
  const startOfWeek = new Date(startOfToday.getTime() - dayOfWeek * 86_400_000);
  const [year, month] = todayIso.split("-");
  const startOfMonth = new Date(`${year}-${month}-01T00:00:00.000Z`);
  return { todayIso, startOfToday, startOfWeek, startOfMonth };
}

export interface RevenueTrendPoint {
  bucketKey: string;
  label: string;
  revenue: number;
  orders: number;
}

export function buildRevenueTrendSeries(
  orders: SalesData[],
  dateFilter: string,
  now: Date = new Date(),
): RevenueTrendPoint[] {
  if (dateFilter === "today") {
    const byHour = new Map<number, { revenue: number; orders: number }>();
    let maxHour = getAccraHourNumber(now);
    let minHour = 6;
    for (const order of orders) {
      const hr = getAccraHourNumber(order.date);
      minHour = Math.min(minHour, hr);
      maxHour = Math.max(maxHour, hr);
      const curr = byHour.get(hr) ?? { revenue: 0, orders: 0 };
      curr.revenue = roundMoney(curr.revenue + (Number(order.total) || 0));
      curr.orders += 1;
      byHour.set(hr, curr);
    }
    const points: RevenueTrendPoint[] = [];
    for (let h = minHour; h <= maxHour; h += 1) {
      const stat = byHour.get(h) ?? { revenue: 0, orders: 0 };
      const hh = `${String(h).padStart(2, "0")}:00`;
      points.push({
        bucketKey: hh,
        label: hh,
        revenue: stat.revenue,
        orders: stat.orders,
      });
    }
    return points;
  }

  const byDate = new Map<string, { revenue: number; orders: number }>();
  for (const order of orders) {
    const dateKey = getAccraDateIso(order.date);
    const curr = byDate.get(dateKey) ?? { revenue: 0, orders: 0 };
    curr.revenue = roundMoney(curr.revenue + (Number(order.total) || 0));
    curr.orders += 1;
    byDate.set(dateKey, curr);
  }

  if (dateFilter === "week" || dateFilter === "month") {
    const { todayIso, startOfWeek, startOfMonth } = getPropertyDateBoundaries(now);
    const startDate = dateFilter === "week" ? startOfWeek : startOfMonth;
    const endDate = new Date(`${todayIso}T00:00:00.000Z`);
    const points: RevenueTrendPoint[] = [];
    for (
      let cursor = startDate.getTime();
      cursor <= endDate.getTime();
      cursor += 86_400_000
    ) {
      const iso = new Date(cursor).toISOString().slice(0, 10);
      const stat = byDate.get(iso) ?? { revenue: 0, orders: 0 };
      points.push({
        bucketKey: iso,
        label: formatAccraDateLabel(iso),
        revenue: stat.revenue,
        orders: stat.orders,
      });
    }
    return points;
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([iso, stat]) => ({
      bucketKey: iso,
      label: formatAccraDateLabel(iso),
      revenue: stat.revenue,
      orders: stat.orders,
    }));
}

export interface CategorySummaryRow {
  categoryKey: string;
  label: string;
  shortLabel: string;
  color: string;
  badgeClass: string;
  count: number;
  revenue: number;
  sharePercent: number;
}

export interface PaymentSummaryRow {
  methodKey: string;
  label: string;
  color: string;
  count: number;
  revenue: number;
  sharePercent: number;
}

export interface TopSellingSummaryRow {
  name: string;
  categoryLabel: string;
  quantity: number;
  revenue: number;
  isRental: boolean;
}

export function summarizeSalesWorkspace(input: {
  sales: SalesData[];
  refunds: RefundRequest[];
  dateFilter: string;
  sourceFilter: string;
  searchQuery: string;
  taxConfig?: Partial<TaxConfiguration>;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const { startOfToday, startOfWeek, startOfMonth } = getPropertyDateBoundaries(now);
  const queryLower = input.searchQuery.trim().toLowerCase();

  const totalRevenue = roundMoney(
    input.sales.reduce((sum, item) => sum + (Number(item.total) || 0), 0),
  );
  const totalOrders = input.sales.length;
  const averageOrderValue = totalOrders > 0 ? roundMoney(totalRevenue / totalOrders) : 0;

  const matchingRefunds = input.refunds.filter((r) => {
    const refundDate = new Date(r.completedAt ?? r.requestedAt);
    if (input.dateFilter === "today" && refundDate < startOfToday) return false;
    if (input.dateFilter === "week" && refundDate < startOfWeek) return false;
    if (input.dateFilter === "month" && refundDate < startOfMonth) return false;
    if (input.sourceFilter !== "all") {
      const dept = classifyRefundDepartment({
        orderNumber: r.orderNumber,
        transactionId: r.transactionId,
        additionalNotes: r.additionalNotes,
      });
      if (dept !== input.sourceFilter) return false;
    }
    if (queryLower) {
      const hay = `${r.orderNumber || ""} ${r.customerName || ""}`.toLowerCase();
      if (!hay.includes(queryLower)) return false;
    }
    return true;
  });

  // Only completed refunds reduce settled net revenue (prevents premature deduction of unapproved/unpaid refunds)
  const completedRefunds = matchingRefunds.filter((r) => r.status === "completed");
  const pendingRefunds = matchingRefunds.filter(
    (r) => r.status === "pending" || r.status === "approved",
  );
  const totalRefunded = roundMoney(
    completedRefunds.reduce((sum, r) => sum + (Number(r.refundAmount) || 0), 0),
  );
  const pendingRefundAmount = roundMoney(
    pendingRefunds.reduce((sum, r) => sum + (Number(r.refundAmount) || 0), 0),
  );
  const refundCount = completedRefunds.length;

  const catMap = new Map<string, { count: number; revenue: number }>();
  const payMap = new Map<string, { count: number; revenue: number }>();
  const itemMap = new Map<
    string,
    { name: string; categoryLabel: string; quantity: number; revenue: number; isRental: boolean }
  >();

  for (const order of input.sales) {
    const methodKey = normalizePaymentMethodKey(order.paymentMethod);
    const payCurr = payMap.get(methodKey) ?? { count: 0, revenue: 0 };
    payCurr.count += 1;
    payCurr.revenue = roundMoney(payCurr.revenue + (Number(order.total) || 0));
    payMap.set(methodKey, payCurr);

    const allocatedEntries = allocateOrderCategoryEntries(order);
    for (const entry of allocatedEntries) {
      const catCurr = catMap.get(entry.categoryKey) ?? { count: 0, revenue: 0 };
      catCurr.count += entry.quantity;
      catCurr.revenue = roundMoney(catCurr.revenue + entry.revenue);
      catMap.set(entry.categoryKey, catCurr);

      const itemKey = `${entry.categoryKey}::${entry.itemName.trim().toLowerCase()}`;
      const itemCurr = itemMap.get(itemKey) ?? {
        name: entry.itemName,
        categoryLabel: entry.label,
        quantity: 0,
        revenue: 0,
        isRental: entry.isRental,
      };
      itemCurr.isRental ||= entry.isRental;
      itemCurr.quantity += entry.quantity;
      itemCurr.revenue = roundMoney(itemCurr.revenue + entry.revenue);
      itemMap.set(itemKey, itemCurr);
    }
  }

  const categoryRows: CategorySummaryRow[] = Array.from(catMap.entries())
    .map(([categoryKey, stat]) => {
      const meta = getCategoryMeta(categoryKey);
      return {
        categoryKey,
        label: meta.label,
        shortLabel: meta.shortLabel,
        color: meta.color,
        badgeClass: meta.badgeClass,
        count: stat.count,
        revenue: stat.revenue,
        sharePercent: totalRevenue > 0 ? roundMoney((stat.revenue / totalRevenue) * 100) : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.count - a.count);

  const paymentRows: PaymentSummaryRow[] = Array.from(payMap.entries())
    .map(([methodKey, stat], index) => ({
      methodKey,
      label: formatPaymentMethodLabel(methodKey),
      color: `hsl(var(--chart-${(index % 5) + 1}))`,
      count: stat.count,
      revenue: stat.revenue,
      sharePercent: totalRevenue > 0 ? roundMoney((stat.revenue / totalRevenue) * 100) : 0,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.count - a.count);

  const topItems: TopSellingSummaryRow[] = Array.from(itemMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity)
    .slice(0, 6);

  const trendSeries = buildRevenueTrendSeries(input.sales, input.dateFilter, now);

  // Extract statutory GRA taxes from gross collected turnover (no double tax-on-tax)
  const netRevenue = roundMoney(Math.max(0, totalRevenue - totalRefunded));
  const netRatio = totalRevenue > 0 ? netRevenue / totalRevenue : 0;

  let taxSummary = calculateTaxes(
    netRevenue,
    { ...(input.taxConfig ?? defaultTaxConfiguration), pricingMode: "inclusive" },
    "pos",
  );

  // If orders carry explicit stored subtotal/tax splits, honor exact stored figures proportionally to net revenue
  const mergedTaxConfig: TaxConfiguration = {
    ...defaultTaxConfiguration,
    ...(input.taxConfig ?? {}),
  };
  if (mergedTaxConfig.enabled && input.sales.length > 0 && netRevenue > 0) {
    let grossBaseSum = 0;
    let grossNhil = 0;
    let grossGetFund = 0;
    let grossTourism = 0;
    let grossCovid = 0;
    let grossVat = 0;
    let grossTaxTotal = 0;

    for (const order of input.sales) {
      const dept = normalizeSalesDepartment(order.source, order.orderType, order.orderNumber);
      const moduleKey =
        dept === "hotel"
          ? "rooms"
          : dept === "event"
            ? "events"
            : dept === "gym"
              ? "gym"
              : "pos";
      const orderCalc =
        order.subtotal != null && order.tax != null
          ? Number(order.tax) === 0
            ? {
                subtotal: roundMoney(Number(order.subtotal)),
                tax: 0,
                total: roundMoney(Number(order.total) || 0),
                effectiveRate: 0,
                breakdown: {
                  nhil: 0,
                  getFund: 0,
                  getfund: 0,
                  tourism: 0,
                  covidLevy: 0,
                  vat: 0,
                  standardVat: 0,
                  vatTaxableBase: roundMoney(Number(order.subtotal)),
                  taxableBase: roundMoney(Number(order.subtotal)),
                  totalTax: 0,
                  graEVat: 0,
                },
                tin: mergedTaxConfig.tin,
                isGraEVatEnabled: Boolean(mergedTaxConfig.graEVatEnabled),
              }
            : calculateTaxes(
                Number(order.subtotal),
                { ...mergedTaxConfig, pricingMode: "exclusive" },
                moduleKey,
              )
          : calculateTaxes(
              Number(order.total) || 0,
              { ...mergedTaxConfig, pricingMode: "inclusive" },
              moduleKey,
            );
      grossBaseSum += orderCalc.breakdown.taxableBase;
      grossNhil += orderCalc.breakdown.nhil;
      grossGetFund += orderCalc.breakdown.getFund;
      grossTourism += orderCalc.breakdown.tourism;
      grossCovid += orderCalc.breakdown.covidLevy;
      grossVat += orderCalc.breakdown.vat;
      grossTaxTotal += orderCalc.breakdown.totalTax;
    }

    const nhil = roundMoney(grossNhil * netRatio);
    const getFund = roundMoney(grossGetFund * netRatio);
    const tourism = roundMoney(grossTourism * netRatio);
    const covidLevy = roundMoney(grossCovid * netRatio);
    const vat = roundMoney(grossVat * netRatio);
    const totalTax = roundMoney(grossTaxTotal * netRatio);
    const taxableBase = roundMoney(Math.max(0, netRevenue - totalTax));
    const vatTaxableBase = roundMoney(taxableBase + nhil + getFund + tourism + covidLevy);
    const effectiveRate = taxableBase > 0 ? roundMoney((totalTax / taxableBase) * 100) : 0;

    taxSummary = {
      subtotal: taxableBase,
      tax: totalTax,
      total: netRevenue,
      effectiveRate,
      tin: mergedTaxConfig.tin || "C0029384756",
      isGraEVatEnabled: Boolean(mergedTaxConfig.graEVatEnabled),
      breakdown: {
        nhil,
        getFund,
        getfund: getFund,
        tourism,
        covidLevy,
        vat,
        standardVat: vat,
        vatTaxableBase,
        taxableBase,
        totalTax,
        graEVat: 0,
      },
    };
  }

  return {
    totalRevenue,
    netRevenue,
    totalOrders,
    averageOrderValue,
    totalRefunded,
    refundCount,
    pendingRefundAmount,
    pendingRefundCount: pendingRefunds.length,
    categoryRows,
    paymentRows,
    topItems,
    trendSeries,
    taxSummary,
  };
}
