"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RoleGuard } from "@/components/role-guard";
import Link from "next/link";
import {
  ArrowLeft,
  CreditCard,
  Download,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import { StaffRewardsPanel } from "@/components/finance/staff-rewards-panel";
import { GymFinanceQueuePanel } from "@/components/finance/gym-finance-queue-panel";
import { LogoDisplay } from "@/components/logo-display";

type Transaction = {
  transaction_id?: string;
  amount: number | string;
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

type DepartmentResult = {
  department: "hotel" | "restaurant" | "event" | "gym" | "shared_event" | "shared";
  revenue: number;
  grossRevenue: number;
  refundAmount: number;
  expense: number;
  profit: number;
  margin: number;
};

type PnlResponse = {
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
  exceptions: Array<{
    transactionId?: string;
    amount: number;
    status: string;
    createdAt: string;
    source?: string | null;
    paymentMethod?: string | null;
    classification?: string | null;
    initiatedBy?: string | { name?: string | null; accountName?: string | null; email?: string | null } | null;
    approvedBy?: string | { name?: string | null; accountName?: string | null; email?: string | null } | null;
  }>;
};
type ExceptionHistoryItem = {
  transactionId: string;
  resolver: string;
  assignedSource: string | null;
  originalSource: string | null;
  reason: string;
  resolvedAt: string;
};

const departmentLabels = {
  hotel: "Hotel",
  restaurant: "Restaurant",
  event: "Event Organization",
  gym: "Gym & Fitness",
  shared_event: "Shared Event",
  shared: "Shared / Corporate",
} as const;

function classifyTransaction(item: Pick<Transaction, "transaction_id" | "metadata" | "source">) {
  const metadata = item.metadata ?? {};
  const explicitSource = String(metadata.source ?? item.source ?? "").toLowerCase().replaceAll("_", "-");
  if (
    ["hotel-restaurant-paid-at-order", "hotel-folio-restaurant", "hotel-folio-instant-food"].includes(explicitSource) ||
    String(metadata.orderType ?? "").toLowerCase() === "room-service"
  ) {
    return "restaurant";
  }
  const raw = [item.transaction_id, item.source, metadata.source, metadata.department, metadata.businessUnit]
    .find((value): value is string => typeof value === "string" && /^(f0-|fo-|vip-authorization|event-payment:|gym[-_:])/i.test(value))
    ?.toLowerCase()
    .replaceAll("_", "-") ?? String(metadata.department ?? metadata.businessUnit ?? metadata.source ?? item.source ?? "shared").toLowerCase().replaceAll("_", "-");
  if (raw.startsWith("f0-") || raw.startsWith("fo-")) return "shared";
  if (raw.startsWith("vip-authorization")) return "shared_event";
  if (raw.startsWith("gym-") || raw.startsWith("gym:") || ["gym", "fitness", "wellness", "gym & fitness"].includes(raw)) return "gym";
  if (raw.startsWith("event-payment:") || raw.startsWith("event-refund")) return "event";
  if (raw === "event-booking" || raw.includes("event")) {
    return raw.includes("shared") ? "shared_event" : "event";
  }
  if (["hotel", "room", "rooms", "accommodation", "hotel-pre-checkin", "hotel-pre-check-in", "hotel-folio", "hotel-folio-instant", "hotel-folio-refund", "hotel-refund", "hotel-payment", "hotel-checkout"].includes(raw) || raw.startsWith("hotel-")) return "hotel";
  if (["restaurant", "pos", "food-beverage", "restaurant-order", "pos-order-completion", "hotel-folio-restaurant", "hotel-restaurant-paid-at-order", "pos-refund"].includes(raw) || raw.startsWith("restaurant-")) return "restaurant";
  return raw === "shared-event" ? "shared_event" : "shared";
}

function isRefundEntry(item: Pick<Transaction, "status" | "journal_type" | "direction" | "source" | "metadata">) {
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
    (item.direction === "debit" &&
      ["event_refund", "event_payment_reversal", "gym_refund", "hotel_folio_refund", "hotel_refund", "pos-refund", "shared_refund", "shared_event_refund"].includes(source))
  );
}

function formatTransactionItems(item: Pick<Transaction, "metadata" | "source" | "transaction_id">): string {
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
  if (!parts.length && typeof metadata.description === "string" && metadata.description.trim()) {
    parts.push(metadata.description.trim());
  }
  if (typeof metadata.reason === "string" && metadata.reason.trim()) {
    parts.push(`Reason: ${metadata.reason.trim()}`);
  }
  const customer = typeof metadata.customerName === "string" ? metadata.customerName.trim() : "";
  const room = metadata.roomNumber ? `Rm ${String(metadata.roomNumber)}` : "";
  const ref = typeof metadata.orderNumber === "string" ? metadata.orderNumber : typeof metadata.reservationNumber === "string" ? metadata.reservationNumber : "";
  const context = [customer, room, ref].filter(Boolean).join(" · ");
  if (parts.length && context) return `${parts.join(" · ")} (${context})`;
  return parts.join(" · ") || context || "—";
}

function transactionDestination(item: Pick<Transaction, "transaction_id" | "metadata" | "source">) {
  return departmentLabels[classifyTransaction(item) as keyof typeof departmentLabels];
}

function actorName(item: Transaction, kind: "performed" | "approved") {
  const accountName = kind === "performed" ? item.performed_by_account_name : item.approved_by_account_name;
  const name = kind === "performed" ? item.performed_by_name : item.approved_by_name;
  const email = kind === "performed" ? item.performed_by_email : item.approved_by_email;
  return accountName ?? name ?? email ?? "—";
}

export default function FinancePage() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [pnl, setPnl] = useState<PnlResponse | null>(null);
  const [source, setSource] = useState("all");
  const [department, setDepartment] = useState("all");
  const [discountMenuItem, setDiscountMenuItem] = useState("");
  const [discountStaff, setDiscountStaff] = useState("");
  const [minDiscount, setMinDiscount] = useState("");
  const [maxDiscount, setMaxDiscount] = useState("");
  const [loading, setLoading] = useState(true);
  const [pnlLoading, setPnlLoading] = useState(true);
  const [authority, setAuthority] = useState<{
    actingAuthority: boolean;
    authorityLabel: string;
    role?: string;
  } | null>(null);
  const [resolvingException, setResolvingException] = useState<string | null>(
    null,
  );
  const [resolutionSource, setResolutionSource] = useState("shared");
  const [resolutionReason, setResolutionReason] = useState("");
  const [resolutionSaving, setResolutionSaving] = useState(false);
  const [resolutionError, setResolutionError] = useState("");
  const [exceptionHistory, setExceptionHistory] = useState<
    ExceptionHistoryItem[]
  >([]);
  const [historyResolver, setHistoryResolver] = useState("");
  const [historySource, setHistorySource] = useState("all");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [selectedDepartment, setSelectedDepartment] = useState<
    DepartmentResult["department"] | null
  >(null);
  const [refundDeptFilter, setRefundDeptFilter] = useState<"all" | DepartmentResult["department"]>("all");
  const [departmentTransactions, setDepartmentTransactions] = useState<Transaction[]>([]);
  const [departmentTransactionsLoading, setDepartmentTransactionsLoading] = useState(false);

  const departmentRevenue = useMemo(
    () => departmentTransactions.reduce((sum, item) => {
      if (item.source === "event_booking" || item.source === "event_booking_void") return sum;
      const amount = Number(item.amount || 0);
      if (item.direction === "credit" && !["refund", "reversal", "adjustment"].includes(item.journal_type ?? "")) return sum + amount;
      if (item.direction === "debit" && ["refund", "reversal", "adjustment"].includes(item.journal_type ?? "")) return sum - amount;
      return sum;
    }, 0),
    [departmentTransactions],
  );

  const loadExceptionHistory = async () => {
    const params = new URLSearchParams();
    if (historyResolver.trim()) params.set("resolver", historyResolver.trim());
    if (historySource !== "all") params.set("source", historySource);
    if (historyFrom) params.set("from", historyFrom);
    if (historyTo) params.set("to", historyTo);
    const response = await fetch(`/api/finance/exceptions?${params}`, {
      cache: "no-store",
    });
    if (response.ok) setExceptionHistory(await response.json());
  };

  useEffect(() => {
    fetch("/api/finance/access", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => data && setAuthority(data))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadExceptionHistory();
  }, [historyResolver, historySource, historyFrom, historyTo]);

    const loadTransactions = async () => {
  setLoading(true);
  try {
  const params = new URLSearchParams({ limit: "1000" });
  if (source !== "all") params.set("source", source);
  if (discountMenuItem.trim()) params.set("menuItem", discountMenuItem.trim());
  if (discountStaff.trim()) params.set("staff", discountStaff.trim());
  if (minDiscount) params.set("minDiscount", minDiscount);
  if (maxDiscount) params.set("maxDiscount", maxDiscount);
  const response = await fetch(
    `/api/transactions?${params.toString()}`,
        { cache: "no-store" },
      );
      if (response.ok) {
        const data = await response.json();
        setTransactions(Array.isArray(data) ? data : (data.transactions ?? []));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadTransactions();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadTransactions();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [source, discountMenuItem, discountStaff, minDiscount, maxDiscount]);

  useEffect(() => {
    if (!selectedDepartment) {
      setDepartmentTransactions([]);
      return;
    }
    let cancelled = false;
    setDepartmentTransactionsLoading(true);
    fetch(`/api/transactions?limit=1000&source=${selectedDepartment}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => {
        if (!cancelled) setDepartmentTransactions(Array.isArray(data) ? data : data.transactions ?? []);
      })
      .catch(() => {
        if (!cancelled) setDepartmentTransactions([]);
      })
      .finally(() => {
        if (!cancelled) setDepartmentTransactionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDepartment]);

  useEffect(() => {
    const loadPnl = () => {
      setPnlLoading(true);
      fetch(
        `/api/finance/pnl${department !== "all" ? `?department=${department}` : ""}`,
        { cache: "no-store" },
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => data && setPnl(data))
        .catch(() => undefined)
        .finally(() => setPnlLoading(false));
    };
    loadPnl();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") loadPnl();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [department]);

  const totals = useMemo(() => {
    const refunded = transactions.filter((item) => isRefundEntry(item));
    const completed = transactions.filter(
      (item) =>
        !isRefundEntry(item) &&
        ["completed", "succeeded", "success", "paid", "posted"].includes(item.status.toLowerCase()),
    );
    return {
      gross: completed.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      refundValue: refunded.reduce(
        (sum, item) => sum + Math.abs(Number(item.amount || 0)),
        0,
      ),
      count: completed.length,
      refunds: refunded.length,
    };
  }, [transactions]);

  const refundLogs = useMemo(() => {
    const allRefunds = transactions.filter((item) => isRefundEntry(item));
    if (refundDeptFilter === "all") return allRefunds;
    return allRefunds.filter((item) => classifyTransaction(item) === refundDeptFilter);
  }, [transactions, refundDeptFilter]);

  const resolveException = async (transactionId: string) => {
    if (resolutionReason.trim().length < 10 || resolutionSaving) return;
    setResolutionSaving(true);
    setResolutionError("");
    const response = await fetch("/api/finance/exceptions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transactionId,
        source: resolutionSource,
        reason: resolutionReason.trim(),
      }),
    });
    if (response.ok) {
      setResolvingException(null);
      setResolutionReason("");
      setResolutionSource("shared");
      const refreshed = await fetch(
        `/api/finance/pnl${department !== "all" ? `?department=${department}` : ""}`,
        { cache: "no-store" },
      );
      if (refreshed.ok) setPnl(await refreshed.json());
    } else {
      const payload = await response.json().catch(() => null);
      setResolutionError(payload?.error || "Unable to save classification.");
    }
    setResolutionSaving(false);
  };

  const exportExcel = (departmentFilter?: DepartmentResult["department"]) => {
    const exportTransactions = departmentFilter
      ? transactions.filter((item) => {
          return departmentFilter ? classifyTransaction(item) === departmentFilter : true;
        })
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
      ...exportTransactions.map((item) => [
        item.transaction_id ?? "",
        String(item.amount),
        String((item as Transaction & { currency?: string }).currency ?? "GHS"),
        item.status,
        item.payment_method ?? "",
        String(item.metadata?.source ?? item.metadata?.department ?? ""),
        String(
          item.metadata?.departmentLabel ??
            (item.metadata?.department === "event" ? "Event Organization" : ""),
        ),
        formatTransactionItems(item),
        item.performed_by_account_name ?? item.performed_by_name ?? item.performed_by_email ?? "",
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
    anchor.download = `finance-transactions-${new Date().toISOString().slice(0, 10)}.xls`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const rows = [
      [
        "Transaction",
        "Amount",
        "Status",
        "Payment Method",
        "Source",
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
  };

  return (
    <RoleGuard section="finance">
      <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-orange-200 bg-white/80 px-3 py-3 backdrop-blur-md dark:border-orange-700 dark:bg-gray-900/80 sm:px-4 md:px-6">
          <div className="flex items-center gap-2 sm:gap-3">
            <Button
              asChild
              variant="outline"
              size="icon"
              className="shrink-0 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80"
              aria-label="Back to dashboard"
            >
              <Link href="/">
                <ArrowLeft className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
              </Link>
            </Button>
            <LogoDisplay size="sm" />
            <div>
              <p className="text-xs font-medium text-primary">
                Finance workspace
              </p>
              <h1 className="text-lg font-bold tracking-tight text-balance sm:text-2xl">
                Reconciliation and cash flow
              </h1>
            </div>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger
                className="w-full sm:w-[150px]"
                aria-label="Transaction source"
              >
                <SelectValue placeholder="All sources" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sources</SelectItem>
                <SelectItem value="hotel">Hotel activity</SelectItem>
                <SelectItem value="restaurant">Restaurant sales</SelectItem>
                <SelectItem value="event">Event organization</SelectItem>
                <SelectItem value="gym">Gym &amp; Fitness</SelectItem>
                <SelectItem value="shared_event">Shared Event</SelectItem>
                <SelectItem value="shared">Shared Operations</SelectItem>
                <SelectItem value="refund">Refunds</SelectItem>
              </SelectContent>
            </Select>
            <Select value={department} onValueChange={setDepartment}>
              <SelectTrigger
                className="w-full sm:w-[170px]"
                aria-label="Profit and loss department"
              >
                <SelectValue placeholder="All departments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All departments</SelectItem>
                <SelectItem value="hotel">Hotel</SelectItem>
                <SelectItem value="restaurant">Restaurant</SelectItem>
                <SelectItem value="event">Event Organization</SelectItem>
                <SelectItem value="gym">Gym &amp; Fitness</SelectItem>
                <SelectItem value="shared_event">Shared Event</SelectItem>
                <SelectItem value="shared">Shared / Corporate</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              onClick={() => void loadTransactions()}
              disabled={loading}
              aria-label="Refresh finance transactions"
            >
              <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />{" "}
              Refresh
            </Button>
            <Button asChild variant="outline">
              <Link href="/expenses">Operating expenses</Link>
            </Button>
            <Button
              onClick={() => exportExcel()}
              disabled={!transactions.length}
            >
              <Download className="mr-2 h-4 w-4" aria-hidden="true" /> Export
              Excel
            </Button>
          </div>
        </header>
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-3 sm:gap-6 sm:p-4 lg:p-8">
          <section
            aria-labelledby="finance-areas-heading"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"
          >
            <h2 id="finance-areas-heading" className="sr-only">
              Finance areas
            </h2>
            <Card className="flex min-h-[250px] flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Reconciliation</CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Review completed sales, refunds, and payment methods to
                  confirm reported revenue.
                </p>
              </CardHeader>
              <CardContent className="mt-auto pt-0">
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="#transactions">Open reconciliation</Link>
                </Button>
              </CardContent>
            </Card>
            <Card className="flex min-h-[250px] flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Operating expenses</CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Submit and track electricity, repairs, supplies, and other
                  approved business costs.
                </p>
              </CardHeader>
              <CardContent className="mt-auto pt-0">
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="/expenses">Open expense register</Link>
                </Button>
              </CardContent>
            </Card>
            <Card className="flex min-h-[250px] flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">
                  Payroll &amp; compensation
                </CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Maintain recurring staff pay profiles used for payroll
                  preparation and review.
                </p>
              </CardHeader>
              <CardContent className="mt-auto pt-0">
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="/payroll">Open payroll</Link>
                </Button>
              </CardContent>
            </Card>
            <Card className="flex min-h-[250px] flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Payables</CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Track approved supplier and service obligations without
                  duplicating purchase orders.
                </p>
              </CardHeader>
              <CardContent className="mt-auto pt-0">
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="/inventory">View procurement</Link>
                </Button>
              </CardContent>
            </Card>
            <Card className="flex min-h-[250px] flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Reports</CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Compare hotel, restaurant, and shared costs against revenue
                  and payment activity.
                </p>
              </CardHeader>
              <CardContent className="mt-auto pt-0">
                <Button asChild variant="link" className="h-auto p-0">
                  <Link href="/reports">Open reports</Link>
                </Button>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Refunds &amp; Deductions by Business Area</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Every refund across Hotel, Restaurant, Event Organization, Gym &amp; Fitness, Shared Event, and Shared / Corporate is deducted from its originating business area and logged below.
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/refunds">Open Refund Management</Link>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={refundDeptFilter === "all" ? "default" : "outline"}
                    onClick={() => setRefundDeptFilter("all")}
                  >
                    All Areas (GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)})
                  </Button>
                  {(pnl?.departments ?? []).map((dept) => (
                    <Button
                      key={dept.department}
                      type="button"
                      size="sm"
                      variant={refundDeptFilter === dept.department ? "default" : "outline"}
                      onClick={() => setRefundDeptFilter(dept.department)}
                    >
                      {departmentLabels[dept.department]} (-GHS {dept.refundAmount.toFixed(2)})
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <CardContent>
                {refundLogs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No refunds have been deducted in {refundDeptFilter === "all" ? "any business area" : departmentLabels[refundDeptFilter]} yet.
                  </p>
                ) : (
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full min-w-[780px] text-sm">
                      <thead>
                        <tr className="border-b text-left">
                          <th className="p-2.5">Reference</th>
                          <th className="p-2.5">Business Area</th>
                          <th className="p-2.5">Item / Order &amp; Reason</th>
                          <th className="p-2.5">Method</th>
                          <th className="p-2.5">Deducted</th>
                          <th className="p-2.5">Confirmed by</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {refundLogs.slice(0, 100).map((item, idx) => (
                          <tr key={`${item.transaction_id ?? item.created_at}-${idx}`} className="border-b last:border-0">
                            <td className="p-2.5 font-medium">{item.transaction_id ?? "—"}</td>
                            <td className="p-2.5">{transactionDestination(item)}</td>
                            <td className="max-w-[280px] p-2.5 text-xs text-muted-foreground" title={formatTransactionItems(item)}>
                              {formatTransactionItems(item)}
                            </td>
                            <td className="p-2.5 capitalize">{item.payment_method ?? "—"}</td>
                            <td className="p-2.5 font-semibold text-destructive">
                              - GHS {Math.abs(Number(item.amount || 0)).toFixed(2)}
                            </td>
                            <td className="p-2.5">{actorName(item, "approved") !== "—" ? actorName(item, "approved") : actorName(item, "performed")}</td>
                            <td className="p-2.5">{new Date(item.created_at).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
          {authority?.actingAuthority && (
            <Alert className="border-border bg-muted/50">
              <AlertTitle>Acting Finance Authority</AlertTitle>
              <AlertDescription>
                No active Finance Manager is assigned. As General Manager, you
                temporarily have operational Finance access until a Finance
                Manager is appointed or reactivated. All actions are audited.
              </AlertDescription>
            </Alert>
          )}
          <section aria-labelledby="pnl-heading" className="space-y-4">
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-4 text-foreground">
              <p className="text-sm font-semibold">Finance terms at a glance</p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                <span className="font-semibold">Gross Value</span> is sales
                before waivers.{" "}
                <span className="font-semibold">Complimentary</span> is the
                value waived.{" "}
                <span className="font-semibold">Net Collected</span> is cash
                received. <span className="font-semibold">Cost</span> is the
                operational cost consumed.{" "}
                <span className="font-semibold">Net Impact</span> is net
                collected minus cost. Stock is deducted by the fulfilled
                operational order, not by Finance.
              </p>
            </div>
            <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-medium text-primary">
                  Departmental performance
                </p>
                <h2
                  id="pnl-heading"
                  className="text-2xl font-bold tracking-tight"
                >
                  Profit and loss by business area
                </h2>
              </div>
              <p className="text-sm text-muted-foreground">
                Revenue minus approved expenses and processed payroll.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(pnl?.departments ?? []).map((item) => (
                <Card
                  key={item.department}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedDepartment(item.department)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ")
                      setSelectedDepartment(item.department);
                  }}
                  className="cursor-pointer overflow-hidden transition hover:border-primary hover:shadow-md"
                >
                  <CardHeader className="pb-2">
                    <CardTitle className="text-base">
                      {departmentLabels[item.department]}
                    </CardTitle>
                    <p className="text-xs text-muted-foreground">
                      {item.margin.toFixed(1)}% margin · View transactions
                    </p>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <p className="text-2xl font-bold">
                      GHS {item.profit.toFixed(2)}
                    </p>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Net Rev GHS {item.revenue.toFixed(2)}</span>
                      <span>Costs GHS {item.expense.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span>Gross GHS {item.grossRevenue.toFixed(2)}</span>
                      <span className={item.refundAmount > 0 ? "font-medium text-destructive" : ""}>
                        Refunds -GHS {item.refundAmount.toFixed(2)}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full ${item.profit >= 0 ? "bg-primary" : "bg-destructive"}`}
                        style={{
                          width: `${Math.min(Math.max(item.revenue ? Math.abs(item.profit / item.revenue) * 100 : 0, 0), 100)}%`,
                        }}
                      />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
            <Card>
              <CardHeader>
                <CardTitle>Consolidated P&L</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Use this view for management decisions; reconciliation remains
                  in the transaction register below.
                </p>
              </CardHeader>
              <CardContent>
                {pnlLoading ? (
                  <p className="text-sm text-muted-foreground">
                    Calculating departmental results...
                  </p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Gross revenue
                      </p>
                      <p className="text-xl font-semibold">
                        GHS {(pnl?.totals.grossRevenue ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Refunds
                      </p>
                      <p className="text-xl font-semibold">
                        GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Net revenue
                      </p>
                      <p className="text-xl font-semibold">
                        GHS {(pnl?.totals.revenue ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Total costs
                      </p>
                      <p className="text-xl font-semibold">
                        GHS {(pnl?.totals.expense ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Net profit
                      </p>
                      <p
                        className={`text-xl font-semibold ${(pnl?.totals.profit ?? 0) >= 0 ? "text-primary" : "text-destructive"}`}
                      >
                        GHS {(pnl?.totals.profit ?? 0).toFixed(2)}{" "}
                        <span className="text-sm font-normal">
                          ({(pnl?.totals.margin ?? 0).toFixed(1)}%)
                        </span>
                      </p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Refunds &amp; Deductions by Business Area</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Every refund across Hotel, Restaurant, Event Organization, Gym &amp; Fitness, Shared Event, and Shared / Corporate is deducted from its originating business area and logged below.
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/refunds">Open Refund Management</Link>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={refundDeptFilter === "all" ? "default" : "outline"}
                    onClick={() => setRefundDeptFilter("all")}
                  >
                    All Areas (GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)})
                  </Button>
                  {(pnl?.departments ?? []).map((dept) => (
                    <Button
                      key={dept.department}
                      type="button"
                      size="sm"
                      variant={refundDeptFilter === dept.department ? "default" : "outline"}
                      onClick={() => setRefundDeptFilter(dept.department)}
                    >
                      {departmentLabels[dept.department]} (-GHS {dept.refundAmount.toFixed(2)})
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <CardContent>
                {refundLogs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No refunds have been deducted in {refundDeptFilter === "all" ? "any business area" : departmentLabels[refundDeptFilter]} yet.
                  </p>
                ) : (
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full min-w-[780px] text-sm">
                      <thead>
                        <tr className="border-b text-left">
                          <th className="p-2.5">Reference</th>
                          <th className="p-2.5">Business Area</th>
                          <th className="p-2.5">Item / Order &amp; Reason</th>
                          <th className="p-2.5">Method</th>
                          <th className="p-2.5">Deducted</th>
                          <th className="p-2.5">Confirmed by</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {refundLogs.slice(0, 100).map((item, idx) => (
                          <tr key={`${item.transaction_id ?? item.created_at}-${idx}`} className="border-b last:border-0">
                            <td className="p-2.5 font-medium">{item.transaction_id ?? "—"}</td>
                            <td className="p-2.5">{transactionDestination(item)}</td>
                            <td className="max-w-[280px] p-2.5 text-xs text-muted-foreground" title={formatTransactionItems(item)}>
                              {formatTransactionItems(item)}
                            </td>
                            <td className="p-2.5 capitalize">{item.payment_method ?? "—"}</td>
                            <td className="p-2.5 font-semibold text-destructive">
                              - GHS {Math.abs(Number(item.amount || 0)).toFixed(2)}
                            </td>
                            <td className="p-2.5">{actorName(item, "approved") !== "—" ? actorName(item, "approved") : actorName(item, "performed")}</td>
                            <td className="p-2.5">{new Date(item.created_at).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
          {(pnl?.exceptions?.length ?? 0) > 0 && (
            <Alert className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <AlertTitle>Finance classification exceptions</AlertTitle>
              <AlertDescription>
  These postings still need manual review because no canonical Finance rule matched their source or department metadata. Recognized F0-, VIP authorization, and event-payment postings are mapped automatically and do not appear here. {pnl?.exceptions.length} unresolved exception(s) are available.
              </AlertDescription>
              <div className="mt-3 grid gap-3">
                {pnl?.exceptions.map((exception) => (
                  <div
                    key={exception.transactionId}
                    className="rounded-md border border-amber-300/70 bg-background p-3 text-foreground"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium">
                        {exception.transactionId}
                      </span>
  <span>
  GHS {exception.amount.toFixed(2)} · {exception.status}
  </span>
  </div>
  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
  <span>Source: {exception.source ?? "Unknown"}</span>
  {exception.paymentMethod === "complimentary-waived" && <span>Complimentary waived</span>}
  {exception.initiatedBy && <span>Initiated by: {typeof exception.initiatedBy === "string" ? exception.initiatedBy : exception.initiatedBy.accountName ?? exception.initiatedBy.name ?? exception.initiatedBy.email ?? "Unknown account"}</span>}
  {exception.approvedBy && <span>Approved by: {typeof exception.approvedBy === "string" ? exception.approvedBy : exception.approvedBy.accountName ?? exception.approvedBy.name ?? exception.approvedBy.email ?? "Unknown account"}</span>}
  </div>
  {resolvingException === exception.transactionId ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-[180px_1fr_auto]">
                        <Select
                          value={resolutionSource}
                          onValueChange={setResolutionSource}
                        >
                          <SelectTrigger
                            aria-label={`Source for ${exception.transactionId}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="hotel">Hotel</SelectItem>
                            <SelectItem value="restaurant">
                              Restaurant
                            </SelectItem>
                            <SelectItem value="event">
                              Event Organization
                            </SelectItem>
                            <SelectItem value="gym">
                              Gym &amp; Fitness
                            </SelectItem>
                            <SelectItem value="shared">
                              Shared / Corporate
                            </SelectItem>
                          </SelectContent>
                        </Select>
                        <input
                          value={resolutionReason}
                          onChange={(event) =>
                            setResolutionReason(event.target.value)
                          }
                          placeholder="Reason for classification"
                          className="h-10 rounded-md border bg-background px-3 text-sm"
                          minLength={10}
                        />
                        <Button
                          size="sm"
                          onClick={() =>
                            void resolveException(exception.transactionId ?? "")
                          }
                          disabled={resolutionReason.trim().length < 10 || resolutionSaving}
                        >
                          {resolutionSaving ? "Saving..." : "Save"}
                        </Button>
                        {resolutionError && (
                          <p className="text-sm text-destructive sm:col-span-3" role="alert">
                            {resolutionError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-3"
                        onClick={() =>
                          setResolvingException(exception.transactionId ?? null)
                        }
                      >
                        Resolve classification
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Alert>
          )}
          <GymFinanceQueuePanel onUpdated={() => void loadTransactions()} />
          <Card aria-labelledby="exception-history-heading">
            <CardHeader>
              <CardTitle id="exception-history-heading">
                Classification history
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Audited source assignments, including the original
                classification and reason.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  value={historyResolver}
                  onChange={(event) => setHistoryResolver(event.target.value)}
                  placeholder="Filter by resolver"
                  className="h-10 rounded-md border bg-background px-3 text-sm"
                />
                <Select value={historySource} onValueChange={setHistorySource}>
                  <SelectTrigger aria-label="Filter assigned source">
                    <SelectValue placeholder="Assigned source" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All assigned sources</SelectItem>
                    <SelectItem value="hotel">Hotel</SelectItem>
                    <SelectItem value="restaurant">Restaurant</SelectItem>
                    <SelectItem value="event">Event Organization</SelectItem>
                    <SelectItem value="gym">Gym &amp; Fitness</SelectItem>
                    <SelectItem value="shared">Shared / Corporate</SelectItem>
                  </SelectContent>
                </Select>
                <input
                  type="date"
                  value={historyFrom}
                  onChange={(event) => setHistoryFrom(event.target.value)}
                  aria-label="History from date"
                  className="h-10 rounded-md border bg-background px-3 text-sm"
                />
                <input
                  type="date"
                  value={historyTo}
                  onChange={(event) => setHistoryTo(event.target.value)}
                  aria-label="History to date"
                  className="h-10 rounded-md border bg-background px-3 text-sm"
                />
              </div>
              {exceptionHistory.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No resolved classifications match these filters.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="p-2">Transaction</th>
                        <th className="p-2">Original</th>
                        <th className="p-2">Assigned</th>
                        <th className="p-2">Resolver</th>
                        <th className="p-2">Reason</th>
                        <th className="p-2">Resolved</th>
                      </tr>
                    </thead>
                    <tbody>
                      {exceptionHistory.map((item) => (
                        <tr
                          key={`${item.transactionId}-${item.resolvedAt}`}
                          className="border-b last:border-0"
                        >
                          <td className="p-2 font-medium">
                            {item.transactionId}
                          </td>
                          <td className="p-2 capitalize">
                            {item.originalSource ?? "Unknown"}
                          </td>
                          <td className="p-2 capitalize">
                            {item.assignedSource ?? "—"}
                          </td>
                          <td className="p-2">{item.resolver}</td>
                          <td
                            className="max-w-[240px] truncate p-2"
                            title={item.reason}
                          >
                            {item.reason}
                          </td>
                          <td className="p-2">
                            {new Date(item.resolvedAt).toLocaleDateString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          <section aria-labelledby="people-costs-heading" className="space-y-4">
            <div>
              <p className="text-sm font-medium text-primary">
                People costs and incentives
              </p>
              <h2
                id="people-costs-heading"
                className="text-2xl font-bold tracking-tight"
              >
                Staff rewards
              </h2>
              <p className="text-sm text-muted-foreground">
                Review verified staff performance before approving monetary
                rewards.
              </p>
            </div>
            <StaffRewardsPanel />
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Refunds &amp; Deductions by Business Area</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Every refund across Hotel, Restaurant, Event Organization, Gym &amp; Fitness, Shared Event, and Shared / Corporate is deducted from its originating business area and logged below.
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/refunds">Open Refund Management</Link>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={refundDeptFilter === "all" ? "default" : "outline"}
                    onClick={() => setRefundDeptFilter("all")}
                  >
                    All Areas (GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)})
                  </Button>
                  {(pnl?.departments ?? []).map((dept) => (
                    <Button
                      key={dept.department}
                      type="button"
                      size="sm"
                      variant={refundDeptFilter === dept.department ? "default" : "outline"}
                      onClick={() => setRefundDeptFilter(dept.department)}
                    >
                      {departmentLabels[dept.department]} (-GHS {dept.refundAmount.toFixed(2)})
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <CardContent>
                {refundLogs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No refunds have been deducted in {refundDeptFilter === "all" ? "any business area" : departmentLabels[refundDeptFilter]} yet.
                  </p>
                ) : (
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full min-w-[780px] text-sm">
                      <thead>
                        <tr className="border-b text-left">
                          <th className="p-2.5">Reference</th>
                          <th className="p-2.5">Business Area</th>
                          <th className="p-2.5">Item / Order &amp; Reason</th>
                          <th className="p-2.5">Method</th>
                          <th className="p-2.5">Deducted</th>
                          <th className="p-2.5">Confirmed by</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {refundLogs.slice(0, 100).map((item, idx) => (
                          <tr key={`${item.transaction_id ?? item.created_at}-${idx}`} className="border-b last:border-0">
                            <td className="p-2.5 font-medium">{item.transaction_id ?? "—"}</td>
                            <td className="p-2.5">{transactionDestination(item)}</td>
                            <td className="max-w-[280px] p-2.5 text-xs text-muted-foreground" title={formatTransactionItems(item)}>
                              {formatTransactionItems(item)}
                            </td>
                            <td className="p-2.5 capitalize">{item.payment_method ?? "—"}</td>
                            <td className="p-2.5 font-semibold text-destructive">
                              - GHS {Math.abs(Number(item.amount || 0)).toFixed(2)}
                            </td>
                            <td className="p-2.5">{actorName(item, "approved") !== "—" ? actorName(item, "approved") : actorName(item, "performed")}</td>
                            <td className="p-2.5">{new Date(item.created_at).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
          <section
            className="grid gap-4 sm:grid-cols-3"
            aria-label="Finance summary"
          >
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Completed gross</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Revenue from completed hotel and restaurant transactions.
                </p>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">
                  GHS {totals.gross.toFixed(2)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Settled payments</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Completed payments included in the current finance review.
                </p>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{totals.count}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Refunds issued</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Count and value of refund postings in the current register.
                </p>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{totals.refunds}</p>
                <p className="text-xs text-muted-foreground">
                  GHS {totals.refundValue.toFixed(2)} reversed
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Complimentary waived</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Approved VIP/complimentary value used, sourced from
                  authorization usage.
                </p>
              </CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">
                  GHS {(pnl?.complimentary.waivedAmount ?? 0).toFixed(2)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {pnl?.complimentary.usageCount ?? 0} applied exception(s)
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Refunds &amp; Deductions by Business Area</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      Every refund across Hotel, Restaurant, Event Organization, Gym &amp; Fitness, Shared Event, and Shared / Corporate is deducted from its originating business area and logged below.
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/refunds">Open Refund Management</Link>
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={refundDeptFilter === "all" ? "default" : "outline"}
                    onClick={() => setRefundDeptFilter("all")}
                  >
                    All Areas (GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)})
                  </Button>
                  {(pnl?.departments ?? []).map((dept) => (
                    <Button
                      key={dept.department}
                      type="button"
                      size="sm"
                      variant={refundDeptFilter === dept.department ? "default" : "outline"}
                      onClick={() => setRefundDeptFilter(dept.department)}
                    >
                      {departmentLabels[dept.department]} (-GHS {dept.refundAmount.toFixed(2)})
                    </Button>
                  ))}
                </div>
              </CardHeader>
              <CardContent>
                {refundLogs.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No refunds have been deducted in {refundDeptFilter === "all" ? "any business area" : departmentLabels[refundDeptFilter]} yet.
                  </p>
                ) : (
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full min-w-[780px] text-sm">
                      <thead>
                        <tr className="border-b text-left">
                          <th className="p-2.5">Reference</th>
                          <th className="p-2.5">Business Area</th>
                          <th className="p-2.5">Item / Order &amp; Reason</th>
                          <th className="p-2.5">Method</th>
                          <th className="p-2.5">Deducted</th>
                          <th className="p-2.5">Confirmed by</th>
                          <th className="p-2.5">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {refundLogs.slice(0, 100).map((item, idx) => (
                          <tr key={`${item.transaction_id ?? item.created_at}-${idx}`} className="border-b last:border-0">
                            <td className="p-2.5 font-medium">{item.transaction_id ?? "—"}</td>
                            <td className="p-2.5">{transactionDestination(item)}</td>
                            <td className="max-w-[280px] p-2.5 text-xs text-muted-foreground" title={formatTransactionItems(item)}>
                              {formatTransactionItems(item)}
                            </td>
                            <td className="p-2.5 capitalize">{item.payment_method ?? "—"}</td>
                            <td className="p-2.5 font-semibold text-destructive">
                              - GHS {Math.abs(Number(item.amount || 0)).toFixed(2)}
                            </td>
                            <td className="p-2.5">{actorName(item, "approved") !== "—" ? actorName(item, "approved") : actorName(item, "performed")}</td>
                            <td className="p-2.5">{new Date(item.created_at).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </section>
          <Card id="transactions">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CreditCard
                  className="h-5 w-5 text-primary"
                  aria-hidden="true"
                />{" "}
                Recent transactions
  </CardTitle>
  <p className="text-sm text-muted-foreground">Immutable transaction and discount audit log.</p>
  <div className="grid gap-2 pt-3 sm:grid-cols-2 lg:grid-cols-4">
    <Input aria-label="Filter by menu item" placeholder="Menu item" value={discountMenuItem} onChange={(event) => setDiscountMenuItem(event.target.value)} />
    <Input aria-label="Filter by staff member" placeholder="Staff member or email" value={discountStaff} onChange={(event) => setDiscountStaff(event.target.value)} />
    <Input aria-label="Minimum discount" type="number" min="0" step="0.01" placeholder="Min discount (GHS)" value={minDiscount} onChange={(event) => setMinDiscount(event.target.value)} />
    <Input aria-label="Maximum discount" type="number" min="0" step="0.01" placeholder="Max discount (GHS)" value={maxDiscount} onChange={(event) => setMaxDiscount(event.target.value)} />
  </div>
  </CardHeader>
  <CardContent>
  {loading ? (
                <p className="text-sm text-muted-foreground">
                  Loading transactions...
                </p>
              ) : transactions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No transactions found.
                </p>
              ) : (
              <div className="max-h-[18rem] overflow-auto scrollbar-hide">
                <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="p-3">Transaction</th>
                        <th className="p-3">Source</th>
                        <th className="p-3">Items / Details</th>
                        <th className="p-3">Amount</th>
                        <th className="p-3">Discount</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Method</th>
                        <th className="p-3">Initiated by</th>
                        <th className="p-3">Approved by</th>
                        <th className="p-3">Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {transactions.slice(0, 100).map((item, index) => {
                        const metadata = item.metadata ?? {};
                        const itemSource =
                          typeof metadata.source === "string"
                            ? metadata.source
                            : "unclassified";
                        const isRefund = isRefundEntry(item);
                        return (
                          <tr
                            className="border-b last:border-0"
                            key={
                              item.transaction_id ??
                              `${item.created_at}-${index}`
                            }
                          >
                            <td className="p-3 font-medium">
                              {item.transaction_id ?? "—"}
                            </td>
                            <td className="p-3 capitalize">
                              {isRefund
                                ? `Refund (${transactionDestination(item)})`
                                : itemSource.replaceAll("_", " ")}
                            </td>
                            <td className="max-w-[240px] truncate p-3 text-xs text-muted-foreground" title={formatTransactionItems(item)}>
                              {formatTransactionItems(item)}
                            </td>
                            <td
                              className={`p-3 ${isRefund ? "text-destructive" : ""}`}
                            >
                              {isRefund ? "- " : ""}GHS {Number(item.amount || 0).toFixed(2)}
                            </td>
                            <td className="p-3">
                              {Number(item.discount_count || 0) > 0 ? (
                                <span className="font-medium text-orange-700 dark:text-orange-300">
                                  GHS {Number(item.discount_amount || 0).toFixed(2)} ({item.discount_count} item{item.discount_count === 1 ? "" : "s"})
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="p-3 capitalize">{item.status}</td>
                            <td className="p-3 capitalize">
                              {item.payment_method === "complimentary-waived" ? "Complimentary waived" : item.payment_method ?? "—"}
                            </td>
                            <td className="p-3">
                              {actorName(item, "performed")}
                              {item.performed_by_role ? (
                                <span className="ml-1 text-xs text-muted-foreground">
                                  ({item.performed_by_role})
                                </span>
                              ) : null}
                            </td>
                            <td className="p-3">
                              {actorName(item, "approved")}
                              {item.approved_by_role ? (
                                <span className="ml-1 text-xs text-muted-foreground">
                                  ({item.approved_by_role})
                                </span>
                              ) : null}
                            </td>
                            <td className="p-3">
                              {new Date(item.created_at).toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          <Dialog
            open={Boolean(selectedDepartment)}
            onOpenChange={(open) => !open && setSelectedDepartment(null)}
          >
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
              <DialogHeader>
                <DialogTitle>
                  {selectedDepartment
                    ? departmentLabels[selectedDepartment]
                    : "Department"}{" "}
                  transactions
                </DialogTitle>
                <DialogDescription>
                  Recent postings mapped to this department from the canonical
                  financial ledger.
                </DialogDescription>
              </DialogHeader>
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    selectedDepartment && exportExcel(selectedDepartment)
                  }
                  disabled={!selectedDepartment || !transactions.length}
                >
                  <Download className="mr-2 h-4 w-4" /> Download Excel
                </Button>
              </div>
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
  <span>Canonical ledger postings: {departmentTransactions.length}</span>
  <span className="font-semibold">Net revenue GHS {departmentRevenue.toFixed(2)}</span>
  </div>
  <div className="max-h-[50vh] overflow-auto rounded-md border">
  <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="p-3">Transaction</th>
                      <th className="p-3">Source</th>
                      <th className="p-3">Items / Ordered</th>
                      <th className="p-3">Amount</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Performed by</th>
                      <th className="p-3">Approved by</th>
                      <th className="p-3">Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {departmentTransactionsLoading || departmentTransactions.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-6 text-center text-sm text-muted-foreground">
                          {departmentTransactionsLoading ? "Loading canonical ledger entries…" : "No canonical ledger postings match this department."}
                        </td>
                      </tr>
                    ) : departmentTransactions
                      .slice(0, 100)
                      .map((item, index) => (
                        <tr
                          className="border-b last:border-0"
                          key={
                            item.transaction_id ?? `${item.created_at}-${index}`
                          }
                        >
                          <td className="p-3 font-medium">
                            {item.transaction_id ?? "—"}
                          </td>
                          <td className="p-3">
                            <div>{String(item.metadata?.source ?? item.source ?? "unclassified").replaceAll("_", " ")}</div>
                            <div className="text-xs text-muted-foreground">{transactionDestination(item)}</div>
                          </td>
                          <td className="max-w-[260px] p-3 text-xs text-muted-foreground" title={formatTransactionItems(item)}>
                            {formatTransactionItems(item)}
                          </td>
                          <td className={`p-3 ${isRefundEntry(item) ? "font-semibold text-destructive" : ""}`}>
                            {isRefundEntry(item) ? "- " : ""}GHS {Number(item.amount || 0).toFixed(2)}
                          </td>
                          <td className="p-3 capitalize">{item.status}</td>
                          <td className="p-3">
                            {item.performed_by_account_name ?? item.performed_by_name ?? item.performed_by_email ?? "—"}
                          </td>
                          <td className="p-3">
                            {item.approved_by_account_name ?? item.approved_by_name ?? item.approved_by_email ?? "—"}
                          </td>
                          <td className="p-3">
                            {new Date(item.created_at).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </DialogContent>
          </Dialog>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <TrendingUp className="h-4 w-4" aria-hidden="true" /> Finance access
            is limited to authorized roles.
          </div>
        </div>
      </main>
    </RoleGuard>
  );
}
