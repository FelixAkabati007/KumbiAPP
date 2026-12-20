"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type CancelEventTarget = {
  id: string;
  name: string;
  client_name?: string;
  total_invoiced?: number;
  total_paid?: number;
};

export function CancelEventDialog({
  target,
  onClose,
  onCancelled,
}: {
  target: CancelEventTarget | null;
  onClose: () => void;
  onCancelled: (result: { refundRequested: boolean; refundAmount: number }) => Promise<void> | void;
}) {
  const paidAmount = Number(target?.total_paid ?? 0);
  const invoicedAmount = Number(target?.total_invoiced ?? 0);
  const [reason, setReason] = useState("Customer cancelled event");
  const [requestRefund, setRequestRefund] = useState(paidAmount > 0);
  const [refundAmount, setRefundAmount] = useState(paidAmount > 0 ? paidAmount.toFixed(2) : "0.00");
  const [refundMethod, setRefundMethod] = useState("cash");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!target) return;
    const paid = Number(target.total_paid ?? 0);
    setReason("Customer cancelled event");
    setRequestRefund(paid > 0);
    setRefundAmount(paid > 0 ? paid.toFixed(2) : "0.00");
    setRefundMethod("cash");
    setError("");
  }, [target]);

  const parsedRefund = Number(refundAmount || 0);
  const retainedFee = Math.max(0, paidAmount - (requestRefund ? parsedRefund : 0));

  const submit = async () => {
    if (!target) return;
    if (!reason.trim()) {
      setError("Please provide a cancellation reason.");
      return;
    }
    if (requestRefund && paidAmount > 0) {
      if (!Number.isFinite(parsedRefund) || parsedRefund <= 0 || parsedRefund > paidAmount + 0.005) {
        setError(`Refund amount must be between GHS 0.01 and GHS ${paidAmount.toFixed(2)}.`);
        return;
      }
    }

    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/events", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: target.id,
          status: "cancelled",
          cancellationReason: reason.trim(),
          requestRefund: requestRefund && paidAmount > 0,
          refundAmount: requestRefund && paidAmount > 0 ? parsedRefund : undefined,
          refundMethod,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Unable to cancel event.");
        setSubmitting(false);
        return;
      }
      await onCancelled({
        refundRequested: requestRefund && paidAmount > 0,
        refundAmount: requestRefund && paidAmount > 0 ? parsedRefund : 0,
      });
      onClose();
    } catch {
      setError("Network error while cancelling event.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && !submitting && onClose()}>
      <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-5 w-5" />
            Cancel Event &amp; Link Refund
          </DialogTitle>
          <DialogDescription>
            Cancelling <strong>{target?.name}</strong>{" "}
            {target?.client_name ? `(${target.client_name}) ` : ""}
            will void unpaid invoice balances and prevent further collections.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-sm">
          <div className="grid grid-cols-2 gap-2 rounded-xl border bg-muted/40 p-3">
            <div>
              <p className="text-xs text-muted-foreground">Invoiced</p>
              <p className="font-semibold">GHS {invoicedAmount.toFixed(2)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Net Paid Collected</p>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                GHS {paidAmount.toFixed(2)}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cancel-event-reason">Cancellation Reason</Label>
            <Textarea
              id="cancel-event-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Client postponed / cancelled venue booking"
              rows={2}
            />
          </div>

          {paidAmount > 0 && (
            <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 dark:border-amber-800 dark:bg-amber-950/30">
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={requestRefund}
                  onChange={(e) => setRequestRefund(e.target.checked)}
                  className="mt-1 size-4 accent-orange-600"
                />
                <span>
                  <span className="font-semibold block">
                    Send Refund Request to Refund Management &amp; Finance
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Creates a linked refund ticket in Refund Management (/refunds) for Finance approval and ledger reversal.
                  </span>
                </span>
              </label>

              {requestRefund && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="cancel-refund-amount">Refund Amount (GHS)</Label>
                    <Input
                      id="cancel-refund-amount"
                      type="number"
                      min="0.01"
                      max={paidAmount.toFixed(2)}
                      step="0.01"
                      value={refundAmount}
                      onChange={(e) => setRefundAmount(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="cancel-refund-method">Refund Method</Label>
                    <select
                      id="cancel-refund-method"
                      value={refundMethod}
                      onChange={(e) => setRefundMethod(e.target.value)}
                      className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm"
                    >
                      <option value="cash">Cash</option>
                      <option value="card">Card</option>
                      <option value="mobile">Mobile money</option>
                    </select>
                  </div>
                  <p className="sm:col-span-2 text-xs text-muted-foreground">
                    Retained / cancellation fee kept: <strong>GHS {retainedFee.toFixed(2)}</strong>
                  </p>
                </div>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={onClose} disabled={submitting}>
            Keep Event Active
          </Button>
          <Button variant="destructive" onClick={() => void submit()} disabled={submitting}>
            {submitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Cancelling…
              </>
            ) : requestRefund && paidAmount > 0 ? (
              "Cancel Event & Request Refund"
            ) : (
              "Confirm Cancel Event"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
