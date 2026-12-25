export type DepartmentKey =
  | "hotel"
  | "restaurant"
  | "event"
  | "gym"
  | "shared_event"
  | "shared";

export type DatePreset = "all" | "today" | "7d" | "30d" | "custom";

export type Transaction = {
  transaction_id?: string;
  amount: number | string;
  currency?: string;
  status: string;
  direction?: string | null;
  journal_type?: string | null;
  payment_method?: string;
  metadata?: Record<string, unknown>;
  discount_amount?: number;
  discount_count?: number;
  source?: string | null;
  created_at: string;
  performed_by_name?: string | null;
  performed_by_account_name?: string | null;
  performed_by_email?: string | null;
  performed_by_role?: string | null;
  approved_by_name?: string | null;
  approved_by_account_name?: string | null;
  approved_by_email?: string | null;
  approved_by_role?: string | null;
};

export type DepartmentResult = {
  department: DepartmentKey;
  revenue: number;
  grossRevenue: number;
  refundAmount: number;
  expense: number;
  profit: number;
  margin: number;
};

export type PnlResponse = {
  departments: DepartmentResult[];
  totals: {
    revenue: number;
    grossRevenue: number;
    refundAmount: number;
    expense: number;
    profit: number;
    margin: number;
  };
  complimentary: { waivedAmount: number; usageCount: number };
  pendingLiabilities?: {
    submittedExpenses: number;
    approvedUnpaidExpenses: number;
    unpaidCount: number;
  };
  exceptions: Array<{
    transactionId?: string;
    amount: number;
    status: string;
    createdAt: string;
    source?: string | null;
    paymentMethod?: string | null;
    classification?: string | null;
    initiatedBy?:
      | string
      | { name?: string | null; accountName?: string | null; email?: string | null }
      | null;
    approvedBy?:
      | string
      | { name?: string | null; accountName?: string | null; email?: string | null }
      | null;
  }>;
};

export type ExceptionHistoryItem = {
  transactionId: string;
  resolver: string;
  assignedSource: string | null;
  originalSource: string | null;
  reason: string;
  resolvedAt: string;
};

export const departmentLabels: Record<DepartmentKey, string> = {
  hotel: "Hotel",
  restaurant: "Restaurant",
  event: "Event Organization",
  gym: "Gym & Fitness",
  shared_event: "Shared Event",
  shared: "Shared / Corporate",
};

const REFUND_SOURCES = new Set([
  "event_refund",
  "event_payment_reversal",
  "gym_refund",
  "hotel_folio_refund",
  "hotel_refund",
  "pos-refund",
  "shared_refund",
  "shared_event_refund",
]);

export function classifyTransaction(
  item: Pick<Transaction, "transaction_id" | "metadata" | "source">,
): DepartmentKey {
  const metadata = item.metadata ?? {};
  const explicitSource = String(metadata.source ?? item.source ?? "")
    .toLowerCase()
    .replaceAll("_", "-");
  if (
    [
      "hotel-restaurant-paid-at-order",
      "hotel-folio-restaurant",
      "hotel-folio-instant-food",
    ].includes(explicitSource) ||
    String(metadata.orderType ?? "").toLowerCase() === "room-service"
  ) {
    return "restaurant";
  }
  const raw =
    [
      item.transaction_id,
      item.source,
      metadata.source,
      metadata.department,
      metadata.businessUnit,
    ]
      .find(
        (value): value is string =>
          typeof value === "string" &&
          /^(f0-|fo-|vip-authorization|event-payment:|gym[-_:])/i.test(value),
      )
      ?.toLowerCase()
      .replaceAll("_", "-") ??
    String(
      metadata.department ??
        metadata.businessUnit ??
        metadata.source ??
        item.source ??
        "shared",
    )
      .toLowerCase()
      .replaceAll("_", "-");
  if (raw.startsWith("f0-") || raw.startsWith("fo-")) return "shared";
  if (raw.startsWith("vip-authorization")) return "shared_event";
  if (
    raw.startsWith("gym-") ||
    raw.startsWith("gym:") ||
    ["gym", "fitness", "wellness", "gym & fitness"].includes(raw)
  ) {
    return "gym";
  }
  if (raw.startsWith("event-payment:") || raw.startsWith("event-refund")) {
    return "event";
  }
  if (raw === "event-booking" || raw.includes("event")) {
    return raw.includes("shared") ? "shared_event" : "event";
  }
  if (
    [
      "hotel",
      "room",
      "rooms",
      "accommodation",
      "hotel-pre-checkin",
      "hotel-pre-check-in",
      "hotel-folio",
      "hotel-folio-instant",
      "hotel-folio-refund",
      "hotel-refund",
      "hotel-payment",
      "hotel-checkout",
    ].includes(raw) ||
    raw.startsWith("hotel-")
  ) {
    return "hotel";
  }
  if (
    [
      "restaurant",
      "pos",
      "food-beverage",
      "restaurant-order",
      "pos-order-completion",
      "hotel-folio-restaurant",
      "hotel-restaurant-paid-at-order",
      "pos-refund",
    ].includes(raw) ||
    raw.startsWith("restaurant-")
  ) {
    return "restaurant";
  }
  return raw === "shared-event" ? "shared_event" : "shared";
}

export function isRefundEntry(
  item: Pick<
    Transaction,
    "status" | "journal_type" | "direction" | "source" | "metadata"
  >,
): boolean {
  const status = String(item.status ?? "").toLowerCase();
  const journal = String(item.journal_type ?? "").toLowerCase();
  const source = String(item.source ?? "").toLowerCase();
  const metaSource = String(item.metadata?.source ?? "").toLowerCase();
  return (
    journal === "refund" ||
    journal === "reversal" ||
    status === "refunded" ||
    status === "reversed" ||
    metaSource === "refund" ||
    (item.direction === "debit" && REFUND_SOURCES.has(source))
  );
}

export function isExpenseOrPayrollEntry(
  item: Pick<Transaction, "journal_type" | "source" | "metadata">,
): boolean {
  const journal = String(item.journal_type ?? "").toLowerCase();
  const source = String(item.source ?? "").toLowerCase();
  const metaSource = String(item.metadata?.source ?? "").toLowerCase();
  return (
    journal === "expense" ||
    journal === "payroll" ||
    source === "expense" ||
    source === "payroll" ||
    metaSource === "expense" ||
    metaSource === "payroll"
  );
}

export function isCreditCollectionEntry(
  item: Pick<
    Transaction,
    "status" | "journal_type" | "direction" | "source" | "metadata"
  >,
): boolean {
  if (isRefundEntry(item) || isExpenseOrPayrollEntry(item)) return false;
  if (String(item.direction ?? "").toLowerCase() === "debit") return false;
  return ["completed", "succeeded", "success", "paid", "posted"].includes(
    String(item.status ?? "").toLowerCase(),
  );
}

export function formatTransactionItems(
  item: Pick<Transaction, "metadata" | "source" | "transaction_id">,
): string {
  const metadata = item.metadata ?? {};
  const parts: string[] = [];
  if (Array.isArray(metadata.items) && metadata.items.length > 0) {
    const itemText = (metadata.items as Array<Record<string, unknown>>)
      .map((entry) => {
        const name = String(entry.name ?? entry.description ?? "Item").trim();
        const qty = Number(entry.quantity ?? 1);
        return qty > 1 ? `${qty}x ${name}` : name;
      })
      .filter(Boolean)
      .join(", ");
    if (itemText) parts.push(itemText);
  }
  if (
    !parts.length &&
    typeof metadata.description === "string" &&
    metadata.description.trim()
  ) {
    parts.push(metadata.description.trim());
  }
  if (typeof metadata.reason === "string" && metadata.reason.trim()) {
    parts.push(`Reason: ${metadata.reason.trim()}`);
  }
  const customer =
    typeof metadata.customerName === "string"
      ? metadata.customerName.trim()
      : "";
  const room = metadata.roomNumber ? `Rm ${String(metadata.roomNumber)}` : "";
  const ref =
    typeof metadata.orderNumber === "string"
      ? metadata.orderNumber
      : typeof metadata.reservationNumber === "string"
        ? metadata.reservationNumber
        : "";
  const context = [customer, room, ref].filter(Boolean).join(" · ");
  if (parts.length && context) return `${parts.join(" · ")} (${context})`;
  return parts.join(" · ") || context || "—";
}

export function transactionDestination(
  item: Pick<Transaction, "transaction_id" | "metadata" | "source">,
): string {
  return departmentLabels[classifyTransaction(item)];
}

export function actorName(
  item: Pick<
    Transaction,
    | "performed_by_account_name"
    | "performed_by_name"
    | "performed_by_email"
    | "approved_by_account_name"
    | "approved_by_name"
    | "approved_by_email"
  >,
  kind: "performed" | "approved",
): string {
  const accountName =
    kind === "performed"
      ? item.performed_by_account_name
      : item.approved_by_account_name;
  const name =
    kind === "performed" ? item.performed_by_name : item.approved_by_name;
  const email =
    kind === "performed" ? item.performed_by_email : item.approved_by_email;
  return accountName ?? name ?? email ?? "—";
}

export function calculateDepartmentNetRevenue(
  rows: ReadonlyArray<
    Pick<Transaction, "source" | "amount" | "direction" | "journal_type">
  >,
): number {
  return rows.reduce((sum, item) => {
    if (
      item.source === "event_booking" ||
      item.source === "event_booking_void"
    ) {
      return sum;
    }
    const amount = Number(item.amount || 0);
    if (
      item.direction === "credit" &&
      !["refund", "reversal", "adjustment"].includes(item.journal_type ?? "")
    ) {
      return sum + amount;
    }
    if (
      item.direction === "debit" &&
      ["refund", "reversal", "adjustment"].includes(item.journal_type ?? "")
    ) {
      return sum - amount;
    }
    return sum;
  }, 0);
}

export function resolveDateRange(
  preset: DatePreset,
  customStart: string,
  customEnd: string,
  now: Date = new Date(),
): { startDate?: string; endDate?: string } {
  const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
  if (preset === "all") return {};
  if (preset === "today") {
    const today = toIsoDate(now);
    return { startDate: today, endDate: today };
  }
  if (preset === "7d") {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 6);
    return { startDate: toIsoDate(start), endDate: toIsoDate(now) };
  }
  if (preset === "30d") {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 29);
    return { startDate: toIsoDate(start), endDate: toIsoDate(now) };
  }
  return {
    startDate: customStart || undefined,
    endDate: customEnd || undefined,
  };
}

export function filterTransactionsBySearch(
  rows: ReadonlyArray<Transaction>,
  query: string,
): Transaction[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...rows];
  return rows.filter((item) => {
    const haystack = [
      item.transaction_id ?? "",
      item.source ?? "",
      String(item.metadata?.source ?? ""),
      item.payment_method ?? "",
      item.status ?? "",
      actorName(item, "performed"),
      actorName(item, "approved"),
      formatTransactionItems(item),
      transactionDestination(item),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(normalized);
  });
}

export function exportTransactionsToExcel(
  transactions: ReadonlyArray<Transaction>,
  departmentFilter?: DepartmentKey,
): void {
  const filtered = departmentFilter
    ? transactions.filter(
        (item) => classifyTransaction(item) === departmentFilter,
      )
    : transactions;
  const rows = [
    [
      "Transaction",
      "Amount",
      "Currency",
      "Status",
      "Payment Method",
      "Source",
      "Department",
      "Items / Order Details",
      "Initiated By",
      "Initiator Role",
      "Approved By",
      "Approver Role",
      "Event ID",
      "Quote ID",
      "Created",
    ],
    ...filtered.map((item) => [
      item.transaction_id ?? "",
      String(item.amount),
      String(item.currency ?? "GHS"),
      item.status,
      item.payment_method ?? "",
      String(item.metadata?.source ?? item.metadata?.department ?? ""),
      String(
        item.metadata?.departmentLabel ??
          (item.metadata?.department === "event" ? "Event Organization" : ""),
      ),
      formatTransactionItems(item),
      actorName(item, "performed"),
      item.performed_by_role ?? "",
      item.approved_by_name ?? item.approved_by_email ?? "",
      item.approved_by_role ?? "",
      String(item.metadata?.eventId ?? item.metadata?.event_id ?? ""),
      String(item.metadata?.quoteId ?? item.metadata?.quote_id ?? ""),
      item.created_at,
    ]),
  ];
  const escape = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const table = `<table><thead><tr>${rows[0].map((cell) => `<th>${escape(cell)}</th>`).join("")}</tr></thead><tbody>${rows
    .slice(1)
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
  const blob = new Blob(
    [
      `<html><head><meta charset="utf-8"><style>table{border-collapse:collapse}th,td{border:1px solid #999;padding:6px;text-align:left}</style></head><body>${table}</body></html>`,
    ],
    { type: "application/vnd.ms-excel" },
  );
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `finance-transactions-${departmentFilter ?? "all"}-${new Date().toISOString().slice(0, 10)}.xls`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function exportTransactionsToCsv(
  transactions: ReadonlyArray<Transaction>,
): void {
  const rows = [
    [
      "Transaction",
      "Amount",
      "Status",
      "Payment Method",
      "Source",
      "Items / Order Details",
      "Event ID",
      "Quote ID",
      "Created",
    ],
    ...transactions.map((item) => [
      item.transaction_id ?? "",
      String(item.amount),
      item.status,
      item.payment_method ?? "",
      String(item.metadata?.source ?? ""),
      formatTransactionItems(item),
      String(item.metadata?.eventId ?? item.metadata?.event_id ?? ""),
      String(item.metadata?.quoteId ?? item.metadata?.quote_id ?? ""),
      item.created_at,
    ]),
  ];
  const blob = new Blob(
    [
      rows
        .map((row) =>
          row.map((value) => `"${value.replaceAll('"', '""')}"`).join(","),
        )
        .join("\n"),
    ],
    { type: "text/csv" },
  );
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `finance-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}
