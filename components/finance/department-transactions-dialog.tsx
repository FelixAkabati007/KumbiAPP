"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  actorName,
  calculateDepartmentNetRevenue,
  classifyTransaction,
  DepartmentKey,
  departmentLabels,
  filterTransactionsBySearch,
  formatTransactionItems,
  isRefundEntry,
  Transaction,
  transactionDestination,
} from "./finance-utils";

interface DepartmentTransactionsDialogProps {
  selectedDepartment: DepartmentKey | null;
  onClose: () => void;
  allTransactions: Transaction[];
  activeSource: string;
  hasSubFilters?: boolean;
  startDate?: string;
  endDate?: string;
  onExportExcel: (dept: DepartmentKey, rows: Transaction[]) => void;
}

const PAGE_SIZE = 25;

export function DepartmentTransactionsDialog({
  selectedDepartment,
  onClose,
  allTransactions,
  activeSource,
  hasSubFilters = false,
  startDate,
  endDate,
  onExportExcel,
}: DepartmentTransactionsDialogProps) {
  const [fetchedRows, setFetchedRows] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  // Reuse already-fetched transactions when no narrower source or discount filter is hiding records.
  const canReuseCache =
    activeSource === "all" &&
    !hasSubFilters &&
    allTransactions.length > 0 &&
    allTransactions.length < 1000;

  useEffect(() => {
    setSearch("");
    setPage(1);
    if (!selectedDepartment) {
      setFetchedRows([]);
      return;
    }
    if (canReuseCache) {
      setFetchedRows(
        allTransactions.filter(
          (item) => classifyTransaction(item) === selectedDepartment,
        ),
      );
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      limit: "1000",
      source: selectedDepartment,
    });
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);

    fetch(`/api/transactions?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => {
        const rows = Array.isArray(data) ? data : (data.transactions ?? []);
        setFetchedRows(rows);
      })
      .catch((error: unknown) => {
        if ((error as { name?: string })?.name !== "AbortError") {
          setFetchedRows([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [
    selectedDepartment,
    canReuseCache,
    allTransactions,
    startDate,
    endDate,
  ]);

  const filtered = useMemo(
    () => filterTransactionsBySearch(fetchedRows, search),
    [fetchedRows, search],
  );

  const departmentRevenue = useMemo(
    () => calculateDepartmentNetRevenue(filtered),
    [filtered],
  );

  useEffect(() => {
    setPage(1);
  }, [search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE).map((item) => ({
      item,
      details: formatTransactionItems(item),
      area: transactionDestination(item),
      isRefund: isRefundEntry(item),
      performedBy: actorName(item, "performed"),
      approvedBy: actorName(item, "approved"),
    }));
  }, [filtered, safePage]);

  return (
    <Dialog
      open={Boolean(selectedDepartment)}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto rounded-3xl border border-orange-200 bg-white/95 backdrop-blur-md dark:border-orange-700 dark:bg-gray-900/95 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="text-orange-950 dark:text-orange-100">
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
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter department entries..."
              aria-label="Filter department transactions"
              className="h-9 rounded-xl border-orange-200 bg-white/90 pl-8 text-sm dark:border-orange-700 dark:bg-gray-900/70"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              selectedDepartment && onExportExcel(selectedDepartment, filtered)
            }
            disabled={!selectedDepartment || filtered.length === 0}
            className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-800/80"
          >
            <Download className="mr-2 h-4 w-4 text-orange-600 dark:text-orange-400" /> Download Excel
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-orange-200/80 bg-orange-50/70 px-3 py-2 text-sm dark:border-orange-800/60 dark:bg-orange-950/30">
          <span>Canonical ledger postings: {filtered.length}</span>
          <span className="font-semibold text-orange-900 dark:text-orange-200">
            Net revenue GHS {departmentRevenue.toFixed(2)}
          </span>
        </div>
        <div className="vertical-scroll-panel max-h-[50vh] rounded-xl border border-orange-200/80 dark:border-orange-700">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="sticky top-0 z-10 bg-orange-50/95 backdrop-blur dark:bg-gray-900/95">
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
              {loading || pageRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="p-6 text-center text-sm text-muted-foreground"
                  >
                    {loading
                      ? "Loading canonical ledger entries…"
                      : "No canonical ledger postings match this department."}
                  </td>
                </tr>
              ) : (
                pageRows.map(
                  (
                    { item, details, area, isRefund, performedBy, approvedBy },
                    index,
                  ) => (
                    <tr
                      className="border-b last:border-0"
                      key={item.transaction_id ?? `${item.created_at}-${index}`}
                    >
                      <td className="p-3 font-medium">
                        {item.transaction_id ?? "—"}
                      </td>
                      <td className="p-3">
                        <div>
                          {String(
                            item.metadata?.source ??
                              item.source ??
                              "unclassified",
                          ).replaceAll("_", " ")}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {area}
                        </div>
                      </td>
                      <td
                        className="max-w-[260px] truncate p-3 text-xs text-muted-foreground"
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
                      <td className="p-3 capitalize">{item.status}</td>
                      <td className="p-3">{performedBy}</td>
                      <td className="p-3">{approvedBy}</td>
                      <td className="p-3 whitespace-nowrap">
                        {new Date(item.created_at).toLocaleString()}
                      </td>
                    </tr>
                  ),
                )
              )}
            </tbody>
          </table>
        </div>
        {filtered.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filtered.length)} of{" "}
              {filtered.length} entries
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-800/80"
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
                className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-800/80"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
