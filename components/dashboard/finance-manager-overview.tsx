"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CreditCard, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface FinanceOverviewMetrics {
  submittedExpensesCount: number;
  submittedExpensesAmount: number;
  approvedUnpaidExpensesCount: number;
  approvedUnpaidExpensesAmount: number;
  pendingGymVerifications: number;
  pendingPayrollRecords: number;
  unresolvedExceptionsCount: number;
  todayNetRevenue: number;
  todayRefundTotal: number;
}

export function FinanceManagerOverview({ userRole }: { userRole: string }) {
  const isFinanceLead = userRole === "finance";
  const [metrics, setMetrics] = useState<FinanceOverviewMetrics | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!isFinanceLead) return;
    setLoading(true);
    try {
      const res = await fetch("/api/finance/overview", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setMetrics(data.metrics ?? null);
      }
    } finally {
      setLoading(false);
    }
  }, [isFinanceLead]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isFinanceLead) return null;

  const cards: Array<{ label: string; value: string | number; href: string; urgent?: boolean }> = metrics
    ? [
        {
          label: "Expenses Awaiting Approval",
          value: `${metrics.submittedExpensesCount} (GHS ${metrics.submittedExpensesAmount.toFixed(2)})`,
          href: "/expenses",
          urgent: metrics.submittedExpensesCount > 0,
        },
        {
          label: "Approved Ready to Pay",
          value: `${metrics.approvedUnpaidExpensesCount} (GHS ${metrics.approvedUnpaidExpensesAmount.toFixed(2)})`,
          href: "/expenses",
          urgent: metrics.approvedUnpaidExpensesCount > 0,
        },
        {
          label: "Classification Exceptions",
          value: metrics.unresolvedExceptionsCount,
          href: "/finance",
          urgent: metrics.unresolvedExceptionsCount > 0,
        },
        {
          label: "Gym Settlements Pending",
          value: metrics.pendingGymVerifications,
          href: "/finance",
          urgent: metrics.pendingGymVerifications > 0,
        },
        {
          label: "Open Payroll Records",
          value: metrics.pendingPayrollRecords,
          href: "/payroll",
          urgent: metrics.pendingPayrollRecords > 0,
        },
        {
          label: "Today's Net Revenue",
          value: `GHS ${metrics.todayNetRevenue.toFixed(2)}`,
          href: "/payments",
        },
        {
          label: "Today's Refunds Deducted",
          value: `GHS ${metrics.todayRefundTotal.toFixed(2)}`,
          href: "/refunds",
        },
      ]
    : [];

  return (
    <Card className="mb-6 rounded-3xl border border-orange-200 bg-white/80 shadow-md backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/80">
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-gray-100">
            <CreditCard className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Finance Reconciliation &amp; Disbursements Pulse
          </CardTitle>
          <CardDescription>
            Live operating expense approvals, classification exceptions, gym settlements, payroll queue, and canonical collections
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {!metrics ? (
          <p className="text-sm text-muted-foreground">{loading ? "Loading finance pulse..." : "Metrics unavailable."}</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
            {cards.map((card) => (
              <Link
                key={card.label}
                href={card.href}
                className="flex flex-col justify-between rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 transition hover:border-orange-400 hover:bg-orange-50 dark:border-orange-800/70 dark:bg-orange-950/20 dark:hover:border-orange-600"
              >
                <span className="text-xs font-medium text-muted-foreground leading-snug">{card.label}</span>
                <div className="mt-2 flex items-center justify-between gap-1">
                  <span className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">{card.value}</span>
                  {card.urgent && <Badge variant="destructive" className="text-[10px] px-1.5 py-0">Action</Badge>}
                </div>
              </Link>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
