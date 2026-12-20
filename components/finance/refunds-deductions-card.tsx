"use client";

import { memo, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  actorName,
  DepartmentKey,
  departmentLabels,
  filterTransactionsBySearch,
  formatTransactionItems,
  PnlResponse,
  Transaction,
  transactionDestination,
} from "./finance-utils";

interface RefundsDeductionsCardProps {
  pnl: PnlResponse | null;
  refundLogs: Transaction[];
  refundDeptFilter: "all" | DepartmentKey;
  onRefundDeptFilterChange: (value: "all" | DepartmentKey) => void;
}

const PAGE_SIZE = 25;

export const RefundsDeductionsCard = memo(function RefundsDeductionsCard({
  pnl,
  refundLogs,
  refundDeptFilter,
  onRefundDeptFilterChange,
}: RefundsDeductionsCardProps) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const filtered = useMemo(
    () => filterTransactionsBySearch(refundLogs, search),
    [refundLogs, search],
  );

  useEffect(() => {
    setPage(1);
  }, [refundDeptFilter, search, refundLogs.length]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE).map((item) => ({
      item,
      details: formatTransactionItems(item),
      area: transactionDestination(item),
      confirmedBy:
        actorName(item, "approved") !== "—"
          ? actorName(item, "approved")
          : actorName(item, "performed"),
    }));
  }, [filtered, safePage]);

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Refunds &amp; Deductions by Business Area</CardTitle>
            <p className="text-sm text-muted-foreground">
              Every refund across Hotel, Restaurant, Event Organization, Gym
              &amp; Fitness, Shared Event, and Shared / Corporate is deducted
              from its originating business area and logged below.
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/refunds">Open Refund Management</Link>
          </Button>
        </div>
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={refundDeptFilter === "all" ? "default" : "outline"}
              onClick={() => onRefundDeptFilterChange("all")}
            >
              All Areas (GHS {(pnl?.totals.refundAmount ?? 0).toFixed(2)})
            </Button>
            {(pnl?.departments ?? []).map((dept) => (
              <Button
                key={dept.department}
                type="button"
                size="sm"
                variant={
                  refundDeptFilter === dept.department ? "default" : "outline"
                }
                onClick={() => onRefundDeptFilterChange(dept.department)}
              >
                {departmentLabels[dept.department]} (-GHS{" "}
                {dept.refundAmount.toFixed(2)})
              </Button>
            ))}
          </div>
          {refundLogs.length > 0 && (
            <div className="relative w-full lg:w-64 shrink-0">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search refunds..."
                aria-label="Search refunds"
                className="h-9 pl-8 text-sm"
              />
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {refundLogs.length === 0
              ? `No refunds have been deducted in ${refundDeptFilter === "all" ? "any business area" : departmentLabels[refundDeptFilter]} yet.`
              : "No refunds match your search query."}
          </p>
        ) : (
          <div className="space-y-3">
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className="w-full min-w-[780px] text-sm">
                <thead className="sticky top-0 bg-background/95 backdrop-blur">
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
                  {pageRows.map(({ item, details, area, confirmedBy }, idx) => (
                    <tr
                      key={`${item.transaction_id ?? item.created_at}-${idx}`}
                      className="border-b last:border-0"
                    >
                      <td className="p-2.5 font-medium">
                        {item.transaction_id ?? "—"}
                      </td>
                      <td className="p-2.5">{area}</td>
                      <td
                        className="max-w-[280px] truncate p-2.5 text-xs text-muted-foreground"
                        title={details}
                      >
                        {details}
                      </td>
                      <td className="p-2.5 capitalize">
                        {item.payment_method ?? "—"}
                      </td>
                      <td className="p-2.5 font-semibold text-destructive">
                        - GHS {Math.abs(Number(item.amount || 0)).toFixed(2)}
                      </td>
                      <td className="p-2.5">{confirmedBy}</td>
                      <td className="p-2.5 whitespace-nowrap">
                        {new Date(item.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {filtered.length > PAGE_SIZE && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Showing {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filtered.length)} of{" "}
                  {filtered.length} refunds
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Prev
                  </Button>
                  <span>
                    Page {safePage} / {totalPages}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
});
