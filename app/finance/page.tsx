"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  RefreshCw,
  Search,
  TrendingUp,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RoleGuard } from "@/components/role-guard";
import { LogoDisplay } from "@/components/logo-display";
import { StaffRewardsPanel } from "@/components/finance/staff-rewards-panel";
import { GymFinanceQueuePanel } from "@/components/finance/gym-finance-queue-panel";
import { RefundsDeductionsCard } from "@/components/finance/refunds-deductions-card";
import {
  actorName,
  classifyTransaction,
  DatePreset,
  DepartmentKey,
  departmentLabels,
  ExceptionHistoryItem,
  exportTransactionsToCsv,
  exportTransactionsToExcel,
  filterTransactionsBySearch,
  formatTransactionItems,
  isCreditCollectionEntry,
  isExpenseOrPayrollEntry,
  isRefundEntry,
  PnlResponse,
  resolveDateRange,
  Transaction,
  transactionDestination,
} from "@/components/finance/finance-utils";

const DepartmentTransactionsDialog = dynamic(
  () =>
    import("@/components/finance/department-transactions-dialog").then(
      (mod) => mod.DepartmentTransactionsDialog,
    ),
  { ssr: false },
);

function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

const FINANCE_AREAS = [
  {
    title: "Reconciliation",
    summary: "Sales, refunds & payment methods",
    href: "#transactions",
    cta: "Review ledger",
  },
  {
    title: "Operating expenses",
    summary: "Electricity, repairs & approved costs",
    href: "/expenses",
    cta: "Expense register",
  },
  {
    title: "Payroll & comp",
    summary: "Staff pay profiles & preparation",
    href: "/payroll",
    cta: "Open payroll",
  },
  {
    title: "Payments ledger",
    summary: "Settlements, methods & trends",
    href: "/payments",
    cta: "Open payments",
  },
  {
    title: "Reports",
    summary: "Department vs shared comparisons",
    href: "/reports",
    cta: "Open reports",
  },
] as const;

export default function FinancePage() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [pnl, setPnl] = useState<PnlResponse | null>(null);
  const [source, setSource] = useState("all");
  const [department, setDepartment] = useState("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");
  const [discountMenuItem, setDiscountMenuItem] = useState("");
  const [discountStaff, setDiscountStaff] = useState("");
  const [minDiscount, setMinDiscount] = useState("");
  const [maxDiscount, setMaxDiscount] = useState("");
  const [txSearch, setTxSearch] = useState("");
  const [txPage, setTxPage] = useState(1);
  const [txPageSize, setTxPageSize] = useState(25);
  const [loading, setLoading] = useState(true);
  const [pnlLoading, setPnlLoading] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [authority, setAuthority] = useState<{
    actingAuthority: boolean;
    readOnlyOversight?: boolean;
    departmentScope?: "restaurant" | "hotel" | null;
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
  const [selectedDepartment, setSelectedDepartment] =
    useState<DepartmentKey | null>(null);
  const [refundDeptFilter, setRefundDeptFilter] = useState<"all" | DepartmentKey>(
    "all",
  );

  // Debounce free-text and numeric filters so typing does not fire 1000-row API fetches on every keystroke.
  const debouncedMenuItem = useDebouncedValue(discountMenuItem, 300);
  const debouncedStaff = useDebouncedValue(discountStaff, 300);
  const debouncedMinDiscount = useDebouncedValue(minDiscount, 300);
  const debouncedMaxDiscount = useDebouncedValue(maxDiscount, 300);
  const debouncedHistoryResolver = useDebouncedValue(historyResolver, 300);

  const activeDateRange = useMemo(
    () => resolveDateRange(datePreset, customStartDate, customEndDate),
    [datePreset, customStartDate, customEndDate],
  );

  const fetchTransactions = useCallback(
    async (signal?: AbortSignal, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "1000" });
        if (source !== "all") params.set("source", source);
        if (activeDateRange.startDate) {
          params.set("startDate", activeDateRange.startDate);
        }
        if (activeDateRange.endDate) {
          params.set("endDate", activeDateRange.endDate);
        }
        if (debouncedMenuItem.trim()) {
          params.set("menuItem", debouncedMenuItem.trim());
        }
        if (debouncedStaff.trim()) {
          params.set("staff", debouncedStaff.trim());
        }
        if (debouncedMinDiscount) params.set("minDiscount", debouncedMinDiscount);
        if (debouncedMaxDiscount) params.set("maxDiscount", debouncedMaxDiscount);

        const response = await fetch(`/api/transactions?${params.toString()}`, {
          cache: "no-store",
          signal,
        });
        if (response.ok) {
          const data = await response.json();
          setTransactions(
            Array.isArray(data) ? data : (data.transactions ?? []),
          );
          setLastSyncedAt(new Date());
        }
      } catch (error: unknown) {
        if ((error as { name?: string })?.name !== "AbortError") {
          // Keep previous data intact on transient poll errors
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [
      source,
      activeDateRange.startDate,
      activeDateRange.endDate,
      debouncedMenuItem,
      debouncedStaff,
      debouncedMinDiscount,
      debouncedMaxDiscount,
    ],
  );

  const fetchPnl = useCallback(
    async (signal?: AbortSignal, silent = false) => {
      if (!silent) setPnlLoading(true);
      try {
        const params = new URLSearchParams();
        if (department !== "all") params.set("department", department);
        if (activeDateRange.startDate) {
          params.set("startDate", activeDateRange.startDate);
        }
        if (activeDateRange.endDate) {
          params.set("endDate", activeDateRange.endDate);
        }
        const qs = params.toString();
        const response = await fetch(`/api/finance/pnl${qs ? `?${qs}` : ""}`, {
          cache: "no-store",
          signal,
        });
        if (response.ok) {
          const data = await response.json();
          if (data) setPnl(data);
        }
      } catch (error: unknown) {
        if ((error as { name?: string })?.name !== "AbortError") {
          // Non-fatal
        }
      } finally {
        if (!signal?.aborted) setPnlLoading(false);
      }
    },
    [department, activeDateRange.startDate, activeDateRange.endDate],
  );

  const fetchExceptionHistory = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const params = new URLSearchParams();
        if (debouncedHistoryResolver.trim()) {
          params.set("resolver", debouncedHistoryResolver.trim());
        }
        if (historySource !== "all") params.set("source", historySource);
        if (historyFrom) params.set("from", historyFrom);
        if (historyTo) params.set("to", historyTo);
        const response = await fetch(`/api/finance/exceptions?${params}`, {
          cache: "no-store",
          signal,
        });
        if (response.ok) setExceptionHistory(await response.json());
      } catch (error: unknown) {
        if ((error as { name?: string })?.name !== "AbortError") {
          // Non-fatal
        }
      }
    },
    [debouncedHistoryResolver, historySource, historyFrom, historyTo],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/finance/access", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data) return;
        setAuthority(data);
        if (data.departmentScope === "restaurant") {
          setSource("restaurant");
          setDepartment("restaurant");
          setRefundDeptFilter("restaurant");
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchExceptionHistory(controller.signal);
    return () => controller.abort();
  }, [fetchExceptionHistory]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchTransactions(controller.signal, false);
    return () => controller.abort();
  }, [fetchTransactions]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchPnl(controller.signal, false);
    return () => controller.abort();
  }, [fetchPnl]);

  // Single coordinated visibility-aware background poll (30s) instead of separate uncoordinated 15s timers.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void Promise.all([
          fetchTransactions(undefined, true),
          fetchPnl(undefined, true),
        ]);
      }
    }, 30000);
    return () => window.clearInterval(timer);
  }, [fetchTransactions, fetchPnl]);

  const handleRefreshAll = useCallback(() => {
    setRefreshKey((k) => k + 1);
    void Promise.all([
      fetchTransactions(undefined, false),
      fetchPnl(undefined, false),
      fetchExceptionHistory(undefined),
    ]);
  }, [fetchTransactions, fetchPnl, fetchExceptionHistory]);

  const handleGymUpdated = useCallback(() => {
    void Promise.all([
      fetchTransactions(undefined, true),
      fetchPnl(undefined, true),
    ]);
  }, [fetchTransactions, fetchPnl]);

  const totals = useMemo(() => {
    let gross = 0;
    let refundValue = 0;
    let count = 0;
    let refunds = 0;
    for (const item of transactions) {
      if (isRefundEntry(item)) {
        refunds += 1;
        refundValue += Math.abs(Number(item.amount || 0));
      } else if (isCreditCollectionEntry(item)) {
        count += 1;
        gross += Number(item.amount || 0);
      }
    }
    return { gross, refundValue, count, refunds };
  }, [transactions]);

  const refundLogs = useMemo(() => {
    const allRefunds = transactions.filter((item) => isRefundEntry(item));
    if (refundDeptFilter === "all") return allRefunds;
    return allRefunds.filter(
      (item) => classifyTransaction(item) === refundDeptFilter,
    );
  }, [transactions, refundDeptFilter]);

  const filteredTransactions = useMemo(
    () => filterTransactionsBySearch(transactions, txSearch),
    [transactions, txSearch],
  );

  useEffect(() => {
    setTxPage(1);
  }, [
    txSearch,
    txPageSize,
    source,
    datePreset,
    customStartDate,
    customEndDate,
    debouncedMenuItem,
    debouncedStaff,
    debouncedMinDiscount,
    debouncedMaxDiscount,
  ]);

  const txTotalPages = Math.max(
    1,
    Math.ceil(filteredTransactions.length / txPageSize),
  );
  const safeTxPage = Math.min(txPage, txTotalPages);

  // Format heavy strings once per rendered row on the current page instead of during render loops.
  const visibleTransactionRows = useMemo(() => {
    const start = (safeTxPage - 1) * txPageSize;
    return filteredTransactions.slice(start, start + txPageSize).map((item) => {
      const metadata = item.metadata ?? {};
      const itemSource =
        typeof metadata.source === "string" ? metadata.source : "unclassified";
      const isRefund = isRefundEntry(item);
      const isOutflow = isExpenseOrPayrollEntry(item);
      return {
        item,
        isRefund: isRefund || isOutflow,
        sourceLabel: isRefund
          ? `Refund (${transactionDestination(item)})`
          : isOutflow
            ? `${String(item.journal_type ?? itemSource).toUpperCase()} (${transactionDestination(item)})`
            : itemSource.replaceAll("_", " "),
        details: formatTransactionItems(item),
        performedBy: actorName(item, "performed"),
        approvedBy: actorName(item, "approved"),
      };
    });
  }, [filteredTransactions, safeTxPage, txPageSize]);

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
      await Promise.all([
        fetchPnl(undefined, true),
        fetchExceptionHistory(undefined),
      ]);
    } else {
      const payload = await response.json().catch(() => null);
      setResolutionError(payload?.error || "Unable to save classification.");
    }
    setResolutionSaving(false);
  };

  return (
    <RoleGuard section="finance">
      <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
          <div className="workspace-navbar-inner">
            <div className="workspace-navbar-brand">
              <Button
                asChild
                variant="outline"
                size="icon"
                className="h-10 w-10 shrink-0 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80"
                aria-label="Back to dashboard"
              >
                <Link href="/">
                  <ArrowLeft
                    className="h-4 w-4 text-orange-600 dark:text-orange-400"
                    aria-hidden="true"
                  />
                </Link>
              </Button>
              <LogoDisplay size="sm" />
              <div className="min-w-0">
                <p className="hidden truncate text-xs font-semibold uppercase tracking-wide text-orange-600 dark:text-orange-400 sm:block">
                  Finance workspace
                </p>
                <h1 className="truncate text-base font-bold tracking-tight sm:text-xl md:text-2xl">
                  Reconciliation and cash flow
                </h1>
              </div>
            </div>
            <div className="workspace-navbar-actions">
              <Button
                variant="outline"
                size="sm"
                onClick={handleRefreshAll}
                disabled={loading || pnlLoading}
                aria-label="Refresh finance transactions"
                className="h-9 rounded-xl border-orange-200 bg-white/80 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-800/80 dark:hover:bg-orange-950/30"
                title={
                  lastSyncedAt
                    ? `Last synced at ${lastSyncedAt.toLocaleTimeString()}`
                    : "Refresh finance data"
                }
              >
                <RefreshCw
                  className={`mr-1.5 h-4 w-4 text-orange-600 dark:text-orange-400 ${loading || pnlLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Refresh
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-9 rounded-xl border-orange-200 bg-white/80 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-800/80 dark:hover:bg-orange-950/30"
              >
                <Link href="/expenses">Operating expenses</Link>
              </Button>
              <Button
                size="sm"
                onClick={() => exportTransactionsToExcel(filteredTransactions)}
                disabled={filteredTransactions.length === 0}
                className="h-9 rounded-xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 font-semibold text-white shadow-sm hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"
              >
                <Download className="mr-1.5 h-4 w-4" aria-hidden="true" /> Export Excel
              </Button>
            </div>
          </div>
        </header>

        <div className="workspace-page-container flex w-full flex-col gap-5 p-3 sm:p-4 lg:p-8">
          <div className="responsive-toolbar rounded-2xl border border-orange-200/80 bg-white/80 p-3 shadow-sm dark:border-orange-700 dark:bg-gray-800/75" aria-label="Finance ledger filters">
            <Select
              value={datePreset}
              onValueChange={(value) => setDatePreset(value as DatePreset)}
            >
              <SelectTrigger
                className="w-full rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80 sm:w-[155px]"
                aria-label="Reporting period"
              >
                <SelectValue placeholder="All time" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All time</SelectItem>
                <SelectItem value="today">Today</SelectItem>
                <SelectItem value="7d">Last 7 days</SelectItem>
                <SelectItem value="30d">Last 30 days</SelectItem>
                <SelectItem value="custom">Custom range</SelectItem>
              </SelectContent>
            </Select>
            {datePreset === "custom" && (
              <>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  aria-label="Report start date"
                  className="h-10 w-full rounded-xl border border-orange-200 bg-white/85 px-2.5 text-sm dark:border-orange-700 dark:bg-gray-800/85 sm:w-auto"
                />
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  aria-label="Report end date"
                  className="h-10 w-full rounded-xl border border-orange-200 bg-white/85 px-2.5 text-sm dark:border-orange-700 dark:bg-gray-800/85 sm:w-auto"
                />
              </>
            )}
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger
                className="w-full rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80 sm:w-[165px]"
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
                className="w-full rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80 sm:w-[180px]"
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
          </div>
          {/* Compact quick-links strip so Profit and loss by business area stays immediately above the fold */}
          <section
            aria-labelledby="finance-areas-heading"
            className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5"
          >
            <h2 id="finance-areas-heading" className="sr-only">
              Finance areas
            </h2>
            {FINANCE_AREAS.map((area) => (
              <Link
                key={area.title}
                href={area.href}
                className="group flex flex-col justify-between rounded-2xl border border-orange-200/80 bg-white/80 px-3.5 py-2.5 shadow-sm backdrop-blur-sm transition hover:border-orange-400 hover:bg-orange-50/75 hover:shadow-md dark:border-orange-700 dark:bg-gray-800/75 dark:hover:border-orange-500"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">{area.title}</span>
                  <span className="text-xs font-semibold text-orange-600 group-hover:underline dark:text-orange-400">
                    {area.cta}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {area.summary}
                </p>
              </Link>
            ))}
          </section>

          {authority?.actingAuthority && (
            <Alert className="rounded-2xl border-orange-300 bg-orange-50/80 dark:border-orange-700 dark:bg-orange-950/30">
              <AlertTitle>Acting Finance Authority</AlertTitle>
              <AlertDescription>
                No active Finance Manager is assigned. As General Manager, you
                temporarily have operational Finance access until a Finance
                Manager is appointed or reactivated. All actions are audited.
              </AlertDescription>
            </Alert>
          )}
          {authority?.readOnlyOversight && !authority?.departmentScope && (
            <Alert className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
              <AlertTitle>General Manager Oversight (Read-Only)</AlertTitle>
              <AlertDescription>
                A Finance Manager is currently active, so ledger reclassifications
                and disbursements remain restricted to Finance / Admin while you
                retain full P&amp;L and transaction audit visibility.
              </AlertDescription>
            </Alert>
          )}
          {authority?.departmentScope === "restaurant" && (
            <Alert className="border-orange-300 bg-orange-50/80 dark:border-orange-800 dark:bg-orange-950/30">
              <AlertTitle>Restaurant Finance Oversight (Restaurant Scope · Read-Only)</AlertTitle>
              <AlertDescription>
                Viewing Restaurant revenue, refunds, P&amp;L, and operating expenses only. Other property departments remain isolated to Finance / General Manager / Admin.
              </AlertDescription>
            </Alert>
          )}

          <section aria-labelledby="pnl-heading" className="space-y-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-orange-600 dark:text-orange-400">
                  Departmental performance
                </p>
                <h2
                  id="pnl-heading"
                  className="text-2xl font-bold tracking-tight"
                >
                  Profit and loss by business area
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>Net collected revenue minus paid operating expenses and paid payroll.</span>
                {(pnl?.pendingLiabilities?.unpaidCount ?? 0) > 0 && (
                  <Link
                    href="/expenses"
                    className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    Unpaid claims: GHS{" "}
                    {(
                      (pnl?.pendingLiabilities?.submittedExpenses ?? 0) +
                      (pnl?.pendingLiabilities?.approvedUnpaidExpenses ?? 0)
                    ).toFixed(2)}{" "}
                    ({pnl?.pendingLiabilities?.unpaidCount})
                  </Link>
                )}
                {lastSyncedAt && (
                  <span className="rounded-xl border border-orange-200/80 bg-white/85 px-2.5 py-0.5 font-medium text-orange-900 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200">
                    Synced {lastSyncedAt.toLocaleTimeString()}
                  </span>
                )}
              </div>
            </div>

            {pnlLoading && !pnl ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {Array.from({ length: 4 }).map((_, index) => (
                  <Card key={index} className="h-36 animate-pulse rounded-3xl border-orange-200 bg-white/60 dark:border-orange-700 dark:bg-gray-800/60" />
                ))}
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {(pnl?.departments ?? []).map((item) => (
                  <Card
                    key={item.department}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedDepartment(item.department)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedDepartment(item.department);
                      }
                    }}
                    className="cursor-pointer overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm transition hover:-translate-y-0.5 hover:border-orange-400 hover:shadow-md dark:border-orange-700 dark:bg-gray-800/75 dark:hover:border-orange-500"
                  >
                    <CardHeader className="rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-2 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
                      <CardTitle className="text-base">
                        {departmentLabels[item.department]}
                      </CardTitle>
                      <p className="text-xs text-muted-foreground">
                        {item.margin.toFixed(1)}% margin · View transactions
                      </p>
                    </CardHeader>
                    <CardContent className="space-y-2 pt-3">
                      <p className="text-2xl font-bold text-orange-800 dark:text-orange-200">
                        GHS {item.profit.toFixed(2)}
                      </p>
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>Net Rev GHS {item.revenue.toFixed(2)}</span>
                        <span>Costs GHS {item.expense.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span>Gross GHS {item.grossRevenue.toFixed(2)}</span>
                        <span
                          className={
                            item.refundAmount > 0
                              ? "font-medium text-destructive"
                              : ""
                          }
                        >
                          Refunds -GHS {item.refundAmount.toFixed(2)}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-orange-100 dark:bg-orange-950/60">
                        <div
                          className={`h-full ${item.profit >= 0 ? "bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500" : "bg-destructive"}`}
                          style={{
                            width: `${Math.min(Math.max(item.revenue ? Math.abs(item.profit / item.revenue) * 100 : 0, 0), 100)}%`,
                          }}
                        />
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            <Card className="overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
              <CardHeader className="rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-3 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
                <CardTitle>Consolidated P&amp;L</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Use this view for management decisions; reconciliation remains
                  in the transaction register below.
                </p>
              </CardHeader>
              <CardContent className="pt-4">
                {pnlLoading && !pnl ? (
                  <p className="text-sm text-muted-foreground">
                    Calculating departmental results...
                  </p>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div className="rounded-2xl border border-orange-200/70 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/40">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Gross revenue
                      </p>
                      <p className="mt-0.5 text-xl font-semibold">
                        GHS {(pnl?.totals.grossRevenue ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-orange-200/70 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/40">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Refunds
                      </p>
                      <p className="mt-0.5 text-xl font-semibold text-destructive">
                        GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-orange-200/70 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/40">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Net revenue
                      </p>
                      <p className="mt-0.5 text-xl font-semibold">
                        GHS {(pnl?.totals.revenue ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-orange-200/70 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/40">
                      <p className="text-xs uppercase tracking-wide text-muted-foreground">
                        Total costs
                      </p>
                      <p className="mt-0.5 text-xl font-semibold">
                        GHS {(pnl?.totals.expense ?? 0).toFixed(2)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-orange-300/80 bg-gradient-to-br from-orange-50 via-amber-50/80 to-yellow-50/70 p-3 dark:border-orange-700 dark:from-orange-950/40 dark:via-amber-950/30 dark:to-yellow-950/20">
                      <p className="text-xs uppercase tracking-wide text-orange-900/80 dark:text-orange-200/80">
                        Net profit
                      </p>
                      <p
                        className={`mt-0.5 text-xl font-bold ${(pnl?.totals.profit ?? 0) >= 0 ? "text-orange-700 dark:text-orange-300" : "text-destructive"}`}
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

            <RefundsDeductionsCard
              pnl={pnl}
              refundLogs={refundLogs}
              refundDeptFilter={refundDeptFilter}
              onRefundDeptFilterChange={setRefundDeptFilter}
            />

            <div className="rounded-2xl border border-orange-200 bg-gradient-to-r from-orange-50/90 via-amber-50/80 to-yellow-50/70 px-4 py-3 text-xs leading-5 text-muted-foreground dark:border-orange-800 dark:from-orange-950/40 dark:via-amber-950/30 dark:to-yellow-950/20">
              <span className="font-semibold text-foreground">
                Finance terms:
              </span>{" "}
              <span className="font-medium text-foreground">Gross Value</span>{" "}
              is sales before waivers ·{" "}
              <span className="font-medium text-foreground">Complimentary</span>{" "}
              is waived value ·{" "}
              <span className="font-medium text-foreground">Net Collected</span>{" "}
              is cash received ·{" "}
              <span className="font-medium text-foreground">Cost</span> is
              operational cost consumed · Stock is deducted by the fulfilled
              operational order, not by Finance.
            </div>
          </section>

          {(pnl?.exceptions?.length ?? 0) > 0 && (
            <Alert className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
              <AlertTitle>Finance classification exceptions</AlertTitle>
              <AlertDescription>
                These postings still need manual review because no canonical
                Finance rule matched their source or department metadata.
                Recognized F0-, VIP authorization, and event-payment postings
                are mapped automatically and do not appear here.{" "}
                {pnl?.exceptions.length} unresolved exception(s) are available.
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
                      {exception.paymentMethod === "complimentary-waived" && (
                        <span>Complimentary waived</span>
                      )}
                      {exception.initiatedBy && (
                        <span>
                          Initiated by:{" "}
                          {typeof exception.initiatedBy === "string"
                            ? exception.initiatedBy
                            : (exception.initiatedBy.accountName ??
                              exception.initiatedBy.name ??
                              exception.initiatedBy.email ??
                              "Unknown account")}
                        </span>
                      )}
                      {exception.approvedBy && (
                        <span>
                          Approved by:{" "}
                          {typeof exception.approvedBy === "string"
                            ? exception.approvedBy
                            : (exception.approvedBy.accountName ??
                              exception.approvedBy.name ??
                              exception.approvedBy.email ??
                              "Unknown account")}
                        </span>
                      )}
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
                            <SelectItem value="gym">Gym &amp; Fitness</SelectItem>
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
                          disabled={
                            resolutionReason.trim().length < 10 ||
                            resolutionSaving
                          }
                        >
                          {resolutionSaving ? "Saving..." : "Save"}
                        </Button>
                        {resolutionError && (
                          <p
                            className="text-sm text-destructive sm:col-span-3"
                            role="alert"
                          >
                            {resolutionError}
                          </p>
                        )}
                      </div>
                    ) : !authority?.readOnlyOversight ? (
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
                    ) : null}
                  </div>
                ))}
              </div>
            </Alert>
          )}

          <GymFinanceQueuePanel
            onUpdated={handleGymUpdated}
            refreshKey={refreshKey}
          />

          <Card
            aria-labelledby="exception-history-heading"
            className="overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75"
          >
            <CardHeader className="rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-3 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
              <CardTitle id="exception-history-heading">
                Classification history
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Audited source assignments, including the original
                classification and reason.
              </p>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <input
                  value={historyResolver}
                  onChange={(event) => setHistoryResolver(event.target.value)}
                  placeholder="Filter by resolver"
                  className="h-10 rounded-xl border border-orange-200 bg-white/90 px-3 text-sm dark:border-orange-700 dark:bg-gray-900/70"
                />
                <Select value={historySource} onValueChange={setHistorySource}>
                  <SelectTrigger
                    aria-label="Filter assigned source"
                    className="rounded-xl border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/70"
                  >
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
                  className="h-10 rounded-xl border border-orange-200 bg-white/90 px-3 text-sm dark:border-orange-700 dark:bg-gray-900/70"
                />
                <input
                  type="date"
                  value={historyTo}
                  onChange={(event) => setHistoryTo(event.target.value)}
                  aria-label="History to date"
                  className="h-10 rounded-xl border border-orange-200 bg-white/90 px-3 text-sm dark:border-orange-700 dark:bg-gray-900/70"
                />
              </div>
              {exceptionHistory.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No resolved classifications match these filters.
                </p>
              ) : (
                <div className="vertical-scroll-panel max-h-72 rounded-xl border border-orange-200/80 dark:border-orange-700">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="sticky top-0 z-10 bg-orange-50/95 backdrop-blur dark:bg-gray-900/95">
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
              <p className="text-xs font-semibold uppercase tracking-wide text-orange-600 dark:text-orange-400">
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
            <StaffRewardsPanel key={refreshKey} />
          </section>

          <section
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
            aria-label="Finance summary"
          >
            <Card className="overflow-hidden rounded-2xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
              <CardHeader className="rounded-t-2xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-2 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
                <CardTitle className="text-sm">Completed gross</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Revenue from completed hotel and restaurant transactions.
                </p>
              </CardHeader>
              <CardContent className="pt-3">
                <p className="text-2xl font-bold text-orange-800 dark:text-orange-200">
                  GHS {totals.gross.toFixed(2)}
                </p>
              </CardContent>
            </Card>
            <Card className="overflow-hidden rounded-2xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
              <CardHeader className="rounded-t-2xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-2 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
                <CardTitle className="text-sm">Settled payments</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Completed payments included in the current finance review.
                </p>
              </CardHeader>
              <CardContent className="pt-3">
                <p className="text-2xl font-bold text-amber-700 dark:text-amber-300">{totals.count}</p>
              </CardContent>
            </Card>
            <Card className="overflow-hidden rounded-2xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
              <CardHeader className="rounded-t-2xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-2 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
                <CardTitle className="text-sm">Refunds issued</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Count and value of refund postings in the current register.
                </p>
              </CardHeader>
              <CardContent className="pt-3">
                <p className="text-2xl font-bold text-destructive">{totals.refunds}</p>
                <p className="text-xs text-muted-foreground">
                  GHS {totals.refundValue.toFixed(2)} reversed
                </p>
              </CardContent>
            </Card>
            <Card className="overflow-hidden rounded-2xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
              <CardHeader className="rounded-t-2xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-2 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
                <CardTitle className="text-sm">Complimentary waived</CardTitle>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Approved VIP/complimentary value used, sourced from
                  authorization usage.
                </p>
              </CardHeader>
              <CardContent className="pt-3">
                <p className="text-2xl font-bold text-orange-700 dark:text-orange-300">
                  GHS {(pnl?.complimentary.waivedAmount ?? 0).toFixed(2)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {pnl?.complimentary.usageCount ?? 0} applied exception(s)
                </p>
              </CardContent>
            </Card>
          </section>

          <Card
            id="transactions"
            className="overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75"
          >
            <CardHeader className="space-y-3 rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-4 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <CreditCard
                      className="h-5 w-5 text-orange-600 dark:text-orange-400"
                      aria-hidden="true"
                    />
                    Recent transactions
                    <span className="text-xs font-normal text-muted-foreground">
                      ({filteredTransactions.length} matching)
                    </span>
                  </CardTitle>
                  <p className="text-sm text-muted-foreground">
                    Immutable transaction and discount audit log.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => exportTransactionsToCsv(filteredTransactions)}
                    disabled={filteredTransactions.length === 0}
                    className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70 dark:hover:bg-orange-950/30"
                  >
                    <Download className="mr-1.5 h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
                    Export CSV
                  </Button>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    aria-label="Quick search ledger"
                    placeholder="Quick search ref, guest, room..."
                    value={txSearch}
                    onChange={(event) => setTxSearch(event.target.value)}
                    className="rounded-xl border-orange-200 bg-white/90 pl-8 dark:border-orange-700 dark:bg-gray-900/70"
                  />
                </div>
                <Input
                  aria-label="Filter by menu item"
                  placeholder="Menu item"
                  value={discountMenuItem}
                  onChange={(event) => setDiscountMenuItem(event.target.value)}
                  className="rounded-xl border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/70"
                />
                <Input
                  aria-label="Filter by staff member"
                  placeholder="Staff member or email"
                  value={discountStaff}
                  onChange={(event) => setDiscountStaff(event.target.value)}
                  className="rounded-xl border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/70"
                />
                <Input
                  aria-label="Minimum discount"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Min discount (GHS)"
                  value={minDiscount}
                  onChange={(event) => setMinDiscount(event.target.value)}
                  className="rounded-xl border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/70"
                />
                <Input
                  aria-label="Maximum discount"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Max discount (GHS)"
                  value={maxDiscount}
                  onChange={(event) => setMaxDiscount(event.target.value)}
                  className="rounded-xl border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/70"
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-3 pt-4">
              {loading && transactions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Loading transactions...
                </p>
              ) : filteredTransactions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No transactions found.
                </p>
              ) : (
                <>
                  <div className="vertical-scroll-panel max-h-[24rem] rounded-xl border border-orange-200/80 dark:border-orange-700">
                    <table className="w-full min-w-[760px] text-sm">
                      <thead className="sticky top-0 z-10 bg-orange-50/95 backdrop-blur dark:bg-gray-900/95">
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
                        {visibleTransactionRows.map(
                          (
                            {
                              item,
                              isRefund,
                              sourceLabel,
                              details,
                              performedBy,
                              approvedBy,
                            },
                            index,
                          ) => (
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
                              <td className="p-3 capitalize">{sourceLabel}</td>
                              <td
                                className="max-w-[240px] truncate p-3 text-xs text-muted-foreground"
                                title={details}
                              >
                                {details}
                              </td>
                              <td
                                className={`p-3 whitespace-nowrap ${isRefund ? "font-semibold text-destructive" : ""}`}
                              >
                                {isRefund ? "- " : ""}GHS{" "}
                                {Number(item.amount || 0).toFixed(2)}
                              </td>
                              <td className="p-3">
                                {Number(item.discount_count || 0) > 0 ? (
                                  <span className="font-medium text-orange-700 dark:text-orange-300">
                                    GHS{" "}
                                    {Number(item.discount_amount || 0).toFixed(
                                      2,
                                    )}{" "}
                                    ({item.discount_count} item
                                    {item.discount_count === 1 ? "" : "s"})
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">
                                    —
                                  </span>
                                )}
                              </td>
                              <td className="p-3 capitalize">{item.status}</td>
                              <td className="p-3 capitalize">
                                {item.payment_method === "complimentary-waived"
                                  ? "Complimentary waived"
                                  : (item.payment_method ?? "—")}
                              </td>
                              <td className="p-3">
                                {performedBy}
                                {item.performed_by_role ? (
                                  <span className="ml-1 text-xs text-muted-foreground">
                                    ({item.performed_by_role})
                                  </span>
                                ) : null}
                              </td>
                              <td className="p-3">
                                {approvedBy}
                                {item.approved_by_role ? (
                                  <span className="ml-1 text-xs text-muted-foreground">
                                    ({item.approved_by_role})
                                  </span>
                                ) : null}
                              </td>
                              <td className="p-3 whitespace-nowrap">
                                {new Date(item.created_at).toLocaleString()}
                              </td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      Showing {(safeTxPage - 1) * txPageSize + 1}–
                      {Math.min(
                        safeTxPage * txPageSize,
                        filteredTransactions.length,
                      )}{" "}
                      of {filteredTransactions.length} transactions
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Select
                        value={String(txPageSize)}
                        onValueChange={(value) => setTxPageSize(Number(value))}
                      >
                        <SelectTrigger
                          className="h-8 w-[105px] rounded-xl border-orange-200 bg-white/85 text-xs dark:border-orange-700 dark:bg-gray-900/70"
                          aria-label="Rows per page"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="25">25 / page</SelectItem>
                          <SelectItem value="50">50 / page</SelectItem>
                          <SelectItem value="100">100 / page</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={safeTxPage <= 1}
                        onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                        className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        Prev
                      </Button>
                      <span>
                        Page {safeTxPage} / {txTotalPages}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={safeTxPage >= txTotalPages}
                        onClick={() =>
                          setTxPage((p) => Math.min(txTotalPages, p + 1))
                        }
                        className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70"
                      >
                        Next
                        <ChevronRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {selectedDepartment && (
            <DepartmentTransactionsDialog
              selectedDepartment={selectedDepartment}
              onClose={() => setSelectedDepartment(null)}
              allTransactions={transactions}
              activeSource={source}
              hasSubFilters={Boolean(
                debouncedMenuItem.trim() ||
                  debouncedStaff.trim() ||
                  debouncedMinDiscount ||
                  debouncedMaxDiscount,
              )}
              startDate={activeDateRange.startDate}
              endDate={activeDateRange.endDate}
              onExportExcel={(dept, rows) =>
                exportTransactionsToExcel(rows, dept)
              }
            />
          )}

          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <TrendingUp className="h-4 w-4" aria-hidden="true" /> Finance access
            is limited to authorized roles.
          </div>
        </div>
      </main>
    </RoleGuard>
  );
}
