"use client";

import dynamic from "next/dynamic";
import React, { useState, useEffect, useCallback, useRef, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  getRefunds,
  getRefundStats,
  getRefundService,
  type RefundRequest,
} from "@/lib/refund-service";
import { useAuth } from "@/components/auth-provider";
import { canConfirmRefund } from "@/lib/roles";
import { RefundRequestDialog } from "@/components/refund-request-dialog";
import { RoleGuard } from "@/components/role-guard";
import { LogoDisplay } from "@/components/logo-display";
import { ArrowLeft, DollarSign, Plus, RefreshCw, Loader2 } from "lucide-react";

const RefundStats = dynamic(
  () =>
    import("@/components/refunds/RefundStats").then((mod) => mod.RefundStats),
  {
    loading: () => (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-32 animate-pulse bg-gray-100 dark:bg-gray-800 rounded-3xl"
          />
        ))}
      </div>
    ),
  },
);

const RefundList = dynamic(
  () => import("@/components/refunds/RefundList").then((mod) => mod.RefundList),
  {
    loading: () => (
      <div className="h-96 animate-pulse bg-gray-100 dark:bg-gray-800 rounded-3xl" />
    ),
  },
);

type RefundAuditLog = {
  id: string;
  action: string;
  actor: string | null;
  message: string | null;
  created_at: string;
};

function RefundsPageContent() {
  const { toast } = useToast();
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const initialOrderNumber = searchParams.get("orderNumber") ?? undefined;
  const [refunds, setRefunds] = useState<RefundRequest[]>([]);
  const [stats, setStats] = useState({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    completed: 0,
    totalAmount: 0,
  });
  const [isLoading, setIsLoading] = useState(false);

  // Filter states
  const isRestaurantRefundScoped =
    user?.role === "restaurantManager" || user?.role === "staff";
  const isHotelRefundScoped =
    user?.role === "hotelManager" || user?.role === "frontDesk";
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState(
    isRestaurantRefundScoped ? "restaurant" : isHotelRefundScoped ? "hotel" : "all",
  );

  useEffect(() => {
    if (isRestaurantRefundScoped && sourceFilter !== "restaurant") {
      setSourceFilter("restaurant");
    } else if (isHotelRefundScoped && sourceFilter !== "hotel") {
      setSourceFilter("hotel");
    }
  }, [isRestaurantRefundScoped, isHotelRefundScoped, sourceFilter]);

  // Dialog states
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  const [selectedRefund, setSelectedRefund] = useState<RefundRequest | null>(
    null,
  );
  const [detailsDialogOpen, setDetailsDialogOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<RefundAuditLog[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);

  const [approvalDialogOpen, setApprovalDialogOpen] = useState(false);
  const [rejectionDialogOpen, setRejectionDialogOpen] = useState(false);
  const [processDialogOpen, setProcessDialogOpen] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [processMethod, setProcessMethod] = useState("cash");
  const [processTransactionId, setProcessTransactionId] = useState("");
  const pendingNoticeShownRef = useRef(false);

  const loadRefunds = useCallback(async () => {
    setIsLoading(true);
    try {
      const filters: Parameters<typeof getRefunds>[0] = {};

      if (searchTerm.trim()) filters.search = searchTerm.trim();
      if (statusFilter !== "all") filters.status = statusFilter;
      if (sourceFilter !== "all") filters.source = sourceFilter;

      if (dateFilter !== "all") {
        const now = new Date();
        const start = new Date();
        if (dateFilter === "today") {
          start.setHours(0, 0, 0, 0);
        } else if (dateFilter === "week") {
          start.setDate(now.getDate() - 7);
        } else if (dateFilter === "month") {
          start.setMonth(now.getMonth() - 1);
        }
        filters.startDate = start.toISOString();
      }

      const [allRefunds, newStats] = await Promise.all([
        getRefunds(filters),
        getRefundStats(),
      ]);

      setRefunds(allRefunds);
      setStats(newStats);
      return true;
    } catch (error) {
      console.error("Failed to load refunds:", error);
      toast({
        title: "Error",
        description: "Failed to load refunds data",
        variant: "destructive",
      });
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [toast, searchTerm, statusFilter, dateFilter, sourceFilter]);

  const handleRefresh = async () => {
    if (isLoading) return;
    const success = await loadRefunds();
    if (success) {
      toast({
        title: "Refreshed",
        description: "Refund list updated successfully",
      });
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadRefunds();
    }, 300);
    return () => clearTimeout(timer);
  }, [loadRefunds]);

  // Show a single summary toast once per visit when confirmation roles open the page with pending requests
  useEffect(() => {
    if (!user || pendingNoticeShownRef.current) return;
    if (canConfirmRefund(user.role) && stats.pending > 0) {
      pendingNoticeShownRef.current = true;
      toast({
        title: "Pending Refund Approval",
        description: `You have ${stats.pending} refund request(s) awaiting confirmation.`,
      });
    }
  }, [stats.pending, user, toast]);

  const openDetailsDialog = async (refund: RefundRequest) => {
    setSelectedRefund(refund);
    setDetailsDialogOpen(true);
    setDetailsLoading(true);
    try {
      const detail = await getRefundService().getRefundDetails(refund.id);
      if (detail.refund) setSelectedRefund(detail.refund);
      setAuditLogs(detail.auditLogs);
    } catch {
      setAuditLogs([]);
    } finally {
      setDetailsLoading(false);
    }
  };

  const handleApproveRefund = async () => {
    if (!selectedRefund) return;

    setIsLoading(true);
    try {
      const service = getRefundService();
      await service.approveRefund(
        selectedRefund.id,
        user?.name || user?.email || "Manager",
        approvalNotes,
      );

      toast({
        title: "Refund Approved",
        description: "Refund request has been approved and is ready to process.",
      });

      setApprovalDialogOpen(false);
      setSelectedRefund(null);
      setApprovalNotes("");
      await loadRefunds();
    } catch (error) {
      toast({
        title: "Error",
        description:
          error instanceof Error ? error.message : "Failed to approve refund request",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleRejectRefund = async () => {
    if (!selectedRefund) return;

    setIsLoading(true);
    try {
      const service = getRefundService();
      await service.rejectRefund(
        selectedRefund.id,
        user?.name || user?.email || "Manager",
        rejectionReason,
      );

      toast({
        title: "Refund Rejected",
        description: "Refund request has been rejected.",
      });

      setRejectionDialogOpen(false);
      setSelectedRefund(null);
      setRejectionReason("");
      await loadRefunds();
    } catch (error) {
      toast({
        title: "Error",
        description:
          error instanceof Error ? error.message : "Failed to reject refund request",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  const openProcessDialog = (refund: RefundRequest) => {
    setSelectedRefund(refund);
    setProcessMethod(refund.refundMethod || refund.paymentMethod || "cash");
    setProcessTransactionId(refund.transactionId || refund.orderNumber || "");
    setProcessDialogOpen(true);
  };

  const handleConfirmProcessRefund = async () => {
    if (!selectedRefund) return;
    const trimmedRef = processTransactionId.trim();
    if (processMethod !== "cash" && !trimmedRef) {
      toast({
        title: "Transaction Reference Required",
        description:
          "Enter the card/mobile transfer reference number before completing non-cash payouts.",
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    try {
      const service = getRefundService();
      await service.processRefund(
        selectedRefund.id,
        processMethod,
        trimmedRef || undefined,
      );

      toast({
        title: "Refund Processed",
        description: "Refund payout completed and posted to Finance ledger.",
      });

      setProcessDialogOpen(false);
      setSelectedRefund(null);
      setProcessTransactionId("");
      await loadRefunds();
    } catch (error) {
      toast({
        title: "Process Failed",
        description:
          error instanceof Error ? error.message : "Failed to process refund",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center justify-between gap-2 sm:gap-4 border-b bg-white/90 dark:bg-gray-900/90 backdrop-blur-md px-3 py-2 sm:min-h-16 sm:px-4 md:px-6 border-orange-200 dark:border-orange-700">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <Link
            href="/"
            aria-label="Back to dashboard"
            className="flex min-w-0 items-center gap-2 hover:opacity-80 transition-opacity"
          >
            <ArrowLeft className="h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400" />
            <LogoDisplay size="sm" />
            <DollarSign className="hidden h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400 sm:block" />
            <h1 className="text-base sm:text-lg md:text-xl font-semibold truncate text-gray-800 dark:text-gray-200">
              Refund Management
            </h1>
          </Link>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5 sm:gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={isLoading}
            aria-label="Refresh refund list"
            aria-busy={isLoading}
            className="h-10 px-2.5 sm:px-3.5 bg-white/70 dark:bg-gray-800/70 border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300 transition-all duration-200"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin sm:mr-2" />
            ) : (
              <RefreshCw className="h-4 w-4 sm:mr-2" />
            )}
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button
            onClick={() => setRefundDialogOpen(true)}
            size="sm"
            aria-label="New Refund"
            className="h-10 px-3 sm:px-4 bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg relative overflow-hidden"
          >
            <Plus className="h-4 w-4 sm:mr-2" />
            <span className="hidden xs:inline sm:inline">New Refund</span>
          </Button>
        </div>
      </header>

      <main className="flex flex-1 flex-col p-2 sm:p-4 md:p-6">
        <div className="mb-4 flex items-center gap-3">
          <label
            htmlFor="refund-source"
            className="text-sm font-medium text-orange-800 dark:text-orange-200"
          >
            Activity source
          </label>
          <select
            id="refund-source"
            value={
              isRestaurantRefundScoped
                ? "restaurant"
                : isHotelRefundScoped
                  ? "hotel"
                  : sourceFilter
            }
            disabled={isRestaurantRefundScoped || isHotelRefundScoped}
            onChange={(event) => setSourceFilter(event.target.value)}
            className="rounded-xl border border-orange-200 bg-white/70 px-3 py-2 text-sm text-orange-900 disabled:opacity-70 dark:border-orange-700 dark:bg-gray-800/70 dark:text-orange-100"
          >
            <option value="all">All activity</option>
            <option value="hotel">Hotel activity</option>
            <option value="restaurant">Restaurant refunds</option>
            <option value="event">Event bookings</option>
            <option value="gym">Gym &amp; Fitness</option>
          </select>
        </div>
        <RefundStats stats={stats} />
        <RefundList
          canConfirm={canConfirmRefund(user?.role)}
          refunds={refunds}
          onView={(refund) => void openDetailsDialog(refund)}
          onApprove={(refund) => {
            setSelectedRefund(refund);
            setApprovalDialogOpen(true);
          }}
          onReject={(refund) => {
            setSelectedRefund(refund);
            setRejectionDialogOpen(true);
          }}
          onProcess={openProcessDialog}
          searchTerm={searchTerm}
          statusFilter={statusFilter}
          dateFilter={dateFilter}
          onSearchChange={setSearchTerm}
          onStatusChange={setStatusFilter}
          onDateChange={setDateFilter}
        />
      </main>

      {/* Refund Request Dialog */}
      <RefundRequestDialog
        open={refundDialogOpen}
        onOpenChange={setRefundDialogOpen}
        onCreated={() => void loadRefunds()}
        initialOrderNumber={initialOrderNumber}
      />

      {/* Audit Details Dialog */}
      <Dialog open={detailsDialogOpen} onOpenChange={setDetailsDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-lg max-h-[88dvh] overflow-y-auto bg-white/95 dark:bg-gray-800/95 backdrop-blur-md border border-orange-200 dark:border-orange-700 rounded-2xl sm:rounded-3xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-orange-800 dark:text-orange-200">
              Refund Request Details
            </DialogTitle>
            <DialogDescription className="text-orange-600 dark:text-orange-400">
              {selectedRefund?.orderNumber} · {selectedRefund?.customerName}
            </DialogDescription>
          </DialogHeader>
          {selectedRefund && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3 rounded-2xl border border-orange-200/70 bg-orange-50/40 p-3 dark:border-orange-800 dark:bg-orange-950/20">
                <div>
                  <p className="text-xs text-muted-foreground">Status</p>
                  <p className="font-semibold capitalize">{selectedRefund.status}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Refund / Original</p>
                  <p className="font-semibold">
                    ₵{selectedRefund.refundAmount.toFixed(2)} / ₵
                    {selectedRefund.originalAmount.toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Payment / Payout Method</p>
                  <p className="capitalize">
                    {selectedRefund.paymentMethod}
                    {selectedRefund.refundMethod &&
                    selectedRefund.refundMethod !== selectedRefund.paymentMethod
                      ? ` → ${selectedRefund.refundMethod}`
                      : ""}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Reference / TX ID</p>
                  <p className="break-all font-mono text-xs">
                    {selectedRefund.transactionId || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Requested by</p>
                  <p>{selectedRefund.requestedBy}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Confirmed by</p>
                  <p>{selectedRefund.approvedBy || "Pending"}</p>
                </div>
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Reason</p>
                <p className="mt-0.5 rounded-xl border p-2.5">{selectedRefund.reason}</p>
              </div>
              {selectedRefund.additionalNotes && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Notes</p>
                  <p className="mt-0.5 whitespace-pre-wrap rounded-xl border p-2.5 text-xs">
                    {selectedRefund.additionalNotes}
                  </p>
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-1.5">
                  Audit Timeline
                </p>
                {detailsLoading ? (
                  <p className="text-xs text-muted-foreground">Loading audit trail...</p>
                ) : auditLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No audit entries recorded.</p>
                ) : (
                  <div className="vertical-scroll-panel max-h-40 space-y-1.5 rounded-xl border p-2.5 text-xs">
                    {auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex items-start justify-between gap-2 border-b pb-1.5 last:border-0 last:pb-0"
                      >
                        <div>
                          <span className="font-semibold capitalize">{log.action}</span>
                          {log.actor ? ` by ${log.actor}` : ""}
                          {log.message ? ` — ${log.message}` : ""}
                        </div>
                        <span className="shrink-0 text-muted-foreground">
                          {new Date(log.created_at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDetailsDialogOpen(false)}
              className="rounded-2xl"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Process Refund Payout Dialog */}
      <Dialog open={processDialogOpen} onOpenChange={setProcessDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md bg-white/95 dark:bg-gray-800/95 backdrop-blur-md border border-orange-200 dark:border-orange-700 rounded-2xl sm:rounded-3xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-orange-800 dark:text-orange-200">
              Complete Refund Payout
            </DialogTitle>
            <DialogDescription className="text-orange-600 dark:text-orange-400">
              Confirm payout method and reference for{" "}
              <strong>{selectedRefund?.orderNumber}</strong> (₵
              {selectedRefund?.refundAmount.toFixed(2)}).
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-3">
            <div className="grid gap-2">
              <Label htmlFor="processMethod">Payout Method</Label>
              <Select value={processMethod} onValueChange={setProcessMethod}>
                <SelectTrigger id="processMethod" className="rounded-2xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="card">Card</SelectItem>
                  <SelectItem value="mobile">Mobile Money</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="processTransactionId">
                Transaction / Payout Reference{" "}
                {processMethod !== "cash" ? "*" : "(Optional for cash)"}
              </Label>
              <Input
                id="processTransactionId"
                value={processTransactionId}
                onChange={(e) => setProcessTransactionId(e.target.value)}
                placeholder={
                  processMethod === "cash"
                    ? "Optional cash voucher reference"
                    : "Enter card reversal or MoMo reference"
                }
                className="rounded-2xl"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setProcessDialogOpen(false)}
              className="rounded-2xl"
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={handleConfirmProcessRefund}
              disabled={isLoading}
              className="rounded-2xl bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 text-white"
            >
              {isLoading ? "Processing..." : "Confirm & Post Refund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Approval Dialog */}
      <Dialog open={approvalDialogOpen} onOpenChange={setApprovalDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md bg-white/90 dark:bg-gray-800/90 backdrop-blur-md border border-orange-200 dark:border-orange-700 rounded-2xl sm:rounded-3xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-orange-800 dark:text-orange-200">
              Approve Refund Request
            </DialogTitle>
            <DialogDescription className="text-orange-600 dark:text-orange-400">
              Are you sure you want to approve this refund request?
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label
                htmlFor="approvalNotes"
                className="text-sm text-gray-700 dark:text-gray-300"
              >
                Approval Notes (Optional)
              </Label>
              <Textarea
                id="approvalNotes"
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                placeholder="Add any notes about this approval..."
                className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setApprovalDialogOpen(false)}
              className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300"
            >
              Cancel
            </Button>
            <Button
              onClick={handleApproveRefund}
              disabled={isLoading}
              className="rounded-2xl bg-gradient-to-r from-green-500 to-emerald-500 hover:from-green-600 hover:to-emerald-600 text-white"
            >
              {isLoading ? "Approving..." : "Approve Refund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rejection Dialog */}
      <Dialog open={rejectionDialogOpen} onOpenChange={setRejectionDialogOpen}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md bg-white/90 dark:bg-gray-800/90 backdrop-blur-md border border-orange-200 dark:border-orange-700 rounded-2xl sm:rounded-3xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-orange-800 dark:text-orange-200">
              Reject Refund Request
            </DialogTitle>
            <DialogDescription className="text-orange-600 dark:text-orange-400">
              Please provide a reason for rejecting this refund request.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label
                htmlFor="rejectionReason"
                className="text-sm text-gray-700 dark:text-gray-300"
              >
                Rejection Reason
              </Label>
              <Textarea
                id="rejectionReason"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Why is this request being rejected?"
                className="rounded-2xl border-orange-200 dark:border-orange-700 focus:border-orange-500 dark:focus:border-orange-400 bg-white/50 dark:bg-gray-800/50"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRejectionDialogOpen(false)}
              className="rounded-2xl border-orange-200 dark:border-orange-700 hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-700 dark:text-orange-300"
            >
              Cancel
            </Button>
            <Button
              onClick={handleRejectRefund}
              disabled={isLoading || !rejectionReason.trim()}
              className="rounded-2xl bg-gradient-to-r from-red-500 to-pink-500 hover:from-red-600 hover:to-pink-600 text-white"
            >
              {isLoading ? "Rejecting..." : "Reject Refund"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function RefundsPage() {
  return (
    <RoleGuard section="refunds">
      <Suspense fallback={null}>
        <RefundsPageContent />
      </Suspense>
    </RoleGuard>
  );
}
