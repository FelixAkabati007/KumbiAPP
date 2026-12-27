"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Dumbbell, ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { canConfirmRefund } from "@/lib/roles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";

interface PendingGymPayment {
  id: string;
  payment_reference: string;
  amount: number | string;
  method: string;
  status: string;
  verification_status: string;
  recorded_at: string;
  first_name: string;
  last_name: string;
  booking_number: string | null;
  membership_number: string | null;
}

interface PendingGymRefund {
  id: string;
  refund_number: string;
  amount: number | string;
  reason: string;
  status: string;
  payment_reference: string;
  first_name: string;
  last_name: string;
}

export function GymFinanceQueuePanel({
  onUpdated,
  refreshKey = 0,
}: {
  onUpdated?: () => void;
  refreshKey?: number;
}) {
  const { user } = useAuth();
  const canConfirmGymRefund = canConfirmRefund(user?.role);
  const { toast } = useToast();
  const [payments, setPayments] = useState<PendingGymPayment[]>([]);
  const [refunds, setRefunds] = useState<PendingGymRefund[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadQueue = useCallback(async (silent = false, signal?: AbortSignal) => {
    if (!silent) setLoading(true);
    try {
      const [payRes, refRes] = await Promise.all([
        fetch("/api/gym/payments", { cache: "no-store", signal }),
        fetch("/api/gym/refunds?status=pending_finance_approval", {
          cache: "no-store",
          signal,
        }),
      ]);
      if (payRes.ok) {
        const d = await payRes.json();
        const all: PendingGymPayment[] = d.payments ?? [];
        setPayments(
          all.filter(
            (p) =>
              p.verification_status === "pending_verification" ||
              p.verification_status === "pending_reconciliation",
          ),
        );
      }
      if (refRes.ok) {
        const d = await refRes.json();
        setRefunds(d.refunds ?? []);
      }
    } catch {
      // Non-fatal in background poll or abort
    } finally {
      if (!silent && !signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadQueue(refreshKey > 0, controller.signal);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadQueue(true);
      }
    }, 30000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [loadQueue, refreshKey]);

  async function handlePaymentAction(
    id: string,
    action: "approve_and_post" | "reconcile" | "reject",
  ) {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch("/api/gym/payments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paymentId: id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Finance review failed");
      toast({
        title:
          action === "approve_and_post"
            ? "Gym Payment Verified & Posted"
            : action === "reconcile"
              ? "Gym Payment Reconciled"
              : "Gym Payment Rejected",
        description: `${data.payment?.payment_reference ?? "Transaction"} updated in canonical ledger.`,
      });
      await loadQueue(true);
      onUpdated?.();
    } catch (err) {
      toast({
        title: "Action Failed",
        description: err instanceof Error ? err.message : "Unable to update payment",
        variant: "destructive",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRefundAction(id: string, action: "approve" | "reject") {
    if (busyId) return;
    setBusyId(id);
    try {
      const res = await fetch("/api/gym/refunds", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refundId: id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Refund decision failed");
      toast({
        title: action === "approve" ? "Gym Refund Approved & Reversed" : "Gym Refund Rejected",
        description: `${data.refund?.refund_number ?? "Refund"} processed.`,
      });
      await loadQueue(true);
      onUpdated?.();
    } catch (err) {
      toast({
        title: "Refund Action Failed",
        description: err instanceof Error ? err.message : "Unable to process refund",
        variant: "destructive",
      });
    } finally {
      setBusyId(null);
    }
  }

  const pendingTotal = payments.length + refunds.length;

  return (
    <Card className="overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
      <CardHeader
        className={`flex flex-col gap-2 rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 sm:flex-row sm:items-center sm:justify-between dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10 ${pendingTotal === 0 && !loading ? "py-3" : ""}`}
      >
        <div className="space-y-0.5">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <Dumbbell className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Gym &amp; Fitness Settlements &amp; Refund Approvals
            {pendingTotal > 0 ? (
              <Badge className="border-0 bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-sm">{pendingTotal} pending</Badge>
            ) : !loading ? (
              <span className="inline-flex items-center gap-1 text-xs font-normal text-muted-foreground">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                All reconciled
              </span>
            ) : null}
          </CardTitle>
          {(pendingTotal > 0 || loading) && (
            <CardDescription>
              Verify bank transfers, reconcile desk Gym collections, and approve Gym refund reversals.
            </CardDescription>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadQueue(false)}
            disabled={loading}
            className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70 dark:hover:bg-orange-950/30"
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 text-orange-600 dark:text-orange-400 ${loading ? "animate-spin" : ""}`} />
            Sync
          </Button>
          <Button
            asChild
            size="sm"
            variant="outline"
            className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70 dark:hover:bg-orange-950/30"
          >
            <Link href="/gym">
              Open Gym Desk
              <ExternalLink className="ml-1.5 h-3.5 w-3.5 text-orange-600 dark:text-orange-400" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      {(loading || pendingTotal > 0) && (
      <CardContent className="space-y-4 pt-4">
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading Gym Finance queue...</p>
        ) : (
          <div className="space-y-3">
            {payments.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 text-sm dark:border-orange-800/60 dark:bg-gray-900/50"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">{p.payment_reference}</span>
                    <Badge variant="outline" className="capitalize text-xs">
                      {p.verification_status.replaceAll("_", " ")}
                    </Badge>
                    <span className="text-xs capitalize text-muted-foreground">
                      via {p.method.replaceAll("_", " ")}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {p.first_name} {p.last_name} · {p.booking_number || p.membership_number || "Gym"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold">GHS {Number(p.amount).toFixed(2)}</span>
                  {p.verification_status === "pending_verification" ? (
                    <>
                      <Button
                        size="sm"
                        disabled={busyId === p.id}
                        onClick={() => void handlePaymentAction(p.id, "approve_and_post")}
                        className="rounded-xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 font-semibold text-white shadow-sm hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"
                      >
                        <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                        Verify &amp; Post
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === p.id}
                        onClick={() => void handlePaymentAction(p.id, "reject")}
                      >
                        Reject
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === p.id}
                      onClick={() => void handlePaymentAction(p.id, "reconcile")}
                    >
                      Mark Reconciled
                    </Button>
                  )}
                </div>
              </div>
            ))}

            {refunds.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300/80 bg-amber-50/40 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/20"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold">{r.refund_number}</span>
                    <Badge variant="secondary" className="text-xs">
                      Refund Approval Needed
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {r.first_name} {r.last_name} · Payment {r.payment_reference} · {r.reason}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-destructive">
                    GHS {Number(r.amount).toFixed(2)}
                  </span>
                  {canConfirmGymRefund ? (
                    <>
                      <Button
                        size="sm"
                        disabled={busyId === r.id}
                        onClick={() => void handleRefundAction(r.id, "approve")}
                        className="rounded-xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 font-semibold text-white shadow-sm hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"
                      >
                        Approve Refund
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === r.id}
                        onClick={() => void handleRefundAction(r.id, "reject")}
                      >
                        Reject
                      </Button>
                    </>
                  ) : (
                    <Badge variant="outline" className="text-xs">
                      Awaiting Confirming Manager
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
      )}
    </Card>
  );
}
