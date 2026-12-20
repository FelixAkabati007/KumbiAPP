"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

export type WorkspaceStatus =
  | "complete"
  | "action_required"
  | "awaiting_payment"
  | "neutral"
  | "exception"
  | "in_progress";
export type FinanceSummary = {
  invoiceTotal: number;
  subtotal: number | null;
  tax: number | null;
  paidTotal: number;
  balanceDue: number;
  ledgerPostedTotal: number;
  transactionCount: number;
  receiptId: string | null;
  status:
    "not_invoiced" | "invoice_posted" | "partially_paid" | "paid" | "exception";
  reconciliation: "matched" | "unmatched" | "not_applicable";
  lastUpdatedAt: string | null;
  exception: string | null;
};
export type PaymentSummary = {
  invoiceTotal: number;
  paidTotal: number;
  balanceDue: number;
  status:
    | "not_invoiced"
    | "awaiting_payment"
    | "partially_paid"
    | "paid"
    | "exception";
  transactionCount: number;
  successfulTransactionCount: number;
  pendingTransactionCount: number;
  failedTransactionCount: number;
  receiptId: string | null;
  lastPaymentAt: string | null;
  reconciliation: "matched" | "unmatched" | "not_applicable";
  exception: string | null;
};
export type WorkspaceSummary = {
  paymentsSummary: PaymentSummary;
  finance: FinanceSummary;
  booking: {
    status: WorkspaceStatus;
    detail: string;
    action: string | null;
    quoteStatus: string;
    secured: boolean;
  };
  collections: {
    status: WorkspaceStatus;
    detail: string;
    action: string | null;
    invoiced: number;
    paid: number;
    balanceDue: number;
    transactionCount: number;
  };
  delivery: {
    status: WorkspaceStatus;
    detail: string;
    action: string | null;
    openTasks: number;
    completedTasks: number;
  };
  records: {
    status: WorkspaceStatus;
    detail: string;
    action: string | null;
    documentsAvailable: number;
    activityCount: number;
    lastActivityAt: string | null;
  };
  refreshedAt: string;
};

export type WorkspaceData = WorkspaceSummary & {
  receipts: Array<{
    id: string;
    order_number: string;
    snapshot: {
      subtotal?: number;
      tax?: number;
      total?: number;
      bookingAccount?: { name?: string };
      bookedBy?: { name?: string };
    };
    created_at: string;
  }>;
  payments: Array<{
    id: string;
    receipt_id?: string;
    transaction_id?: string;
    amount: number;
    currency: string;
    status: string;
    payment_method?: string;
    created_at: string;
    source?: "event_payments";
  }>;
  ledger: Array<{
    id: string;
    amount: number;
    direction: string;
    currency: string;
    status: string;
    source?: string;
    occurred_at: string;
  }>;
  activity: Array<{
    id: string;
    event_type: string;
    description: string;
    occurred_at: string;
  }>;
  tasks: Array<{
    id: string;
    description: string;
    metadata: { status?: string };
    occurred_at: string;
  }>;
};

export function EventPayments({
  data,
  eventId,
  onRecorded,
}: {
  data: WorkspaceData;
  eventId: string;
  onRecorded?: () => void;
}) {
  const summary = data.paymentsSummary;
  const statusLabel = {
    not_invoiced: "Not invoiced",
    awaiting_payment: "Invoice posted · Awaiting payment",
    partially_paid: "Partially paid",
    paid: "Paid in full",
    exception: "Payment reconciliation exception",
  }[summary.status];
  const statusTone =
    summary.status === "exception"
      ? "border-destructive bg-destructive/5"
      : summary.status === "paid"
        ? "border-emerald-300 bg-emerald-50/50"
        : "border-primary/30 bg-primary/5";
  const cashPayments = data.payments;
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Invoice total" value={summary.invoiceTotal} />
        <Metric label="Paid" value={summary.paidTotal} />
        <Metric label="Balance due" value={summary.balanceDue} />
        <Metric
          label="Successful payments"
          value={summary.successfulTransactionCount}
        />
      </div>
      <div className={`rounded-2xl border p-4 ${statusTone}`}>
        <p className="font-semibold">{statusLabel}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {summary.successfulTransactionCount} successful ·{" "}
          {summary.pendingTransactionCount} pending ·{" "}
          {summary.failedTransactionCount} failed.
        </p>
        {summary.exception && (
          <p className="mt-2 text-sm font-medium text-destructive">
            {summary.exception}
          </p>
        )}
      </div>
      {summary.paidTotal > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50/70 p-4 dark:border-emerald-800 dark:bg-emerald-950/30">
          <div>
            <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-100">
              Official Payment Receipt Ready
            </p>
            <p className="text-xs text-emerald-800/80 dark:text-emerald-200/80">
              GHS {summary.paidTotal.toFixed(2)} received · Balance due GHS {summary.balanceDue.toFixed(2)}
            </p>
          </div>
          <Button asChild size="sm" className="bg-emerald-600 text-white hover:bg-emerald-700">
            <a href={`/events/${eventId}/documents/receipt`} target="_blank" rel="noreferrer">
              Open Payment Receipt
            </a>
          </Button>
        </div>
      )}
      <RecordPaymentForm
        eventId={eventId}
        receiptId={summary.receiptId}
        invoiceTotal={summary.invoiceTotal}
        balanceDue={summary.balanceDue}
        onRecorded={onRecorded}
      />
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Cash payment transactions</h3>
        <Badge variant="outline">{cashPayments.length} records</Badge>
      </div>
      {cashPayments.length ? (
        cashPayments.map((payment) => (
          <div
            key={payment.id}
            className="flex flex-wrap justify-between gap-3 rounded-2xl border p-4"
          >
            <div>
              <div className="flex items-center gap-2">
                <p className="font-medium">Payment transaction</p>
                <Badge variant="secondary">{payment.status}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                {payment.transaction_id ?? payment.receipt_id ?? payment.id} ·{" "}
                {new Date(payment.created_at).toLocaleString()}
              </p>
              <p className="text-xs text-muted-foreground">
                Method: {payment.payment_method ?? "Not specified"}
              </p>
            </div>
            <p className="font-semibold">
              {payment.currency} {Number(payment.amount).toFixed(2)}
            </p>
          </div>
        ))
      ) : (
        <Empty
          text={`No cash payment has been recorded for this event. The balance due is GHS ${summary.balanceDue.toFixed(2)}.`}
        />
      )}
    </div>
  );
}

export function EventFinance({
  data,
  eventId,
  onGenerated,
}: {
  data: WorkspaceData;
  eventId: string;
  onGenerated?: () => void;
}) {
  const finance = data.finance;
  const credits = data.ledger.filter((entry) => entry.direction === "credit");
  const entryLabel = (source?: string) =>
    source === "event_booking"
      ? "Invoice posted"
      : source === "event_payment"
        ? "Payment received"
        : source === "event_refund" || source === "event_payment_reversal"
          ? "Payment reversal"
          : "Ledger credit";
  const statusLabel = {
    not_invoiced: "Not invoiced",
    invoice_posted: "Invoice posted · Awaiting payment",
    partially_paid: "Partially paid",
    paid: "Paid in full",
    exception: "Finance exception",
  }[finance.status];
  const statusTone =
    finance.status === "exception"
      ? "border-destructive bg-destructive/5"
      : finance.status === "paid"
        ? "border-emerald-300 bg-emerald-50/50"
        : "border-primary/30 bg-primary/5";
  return (
    <div className="grid min-w-0 gap-3 sm:gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Invoice total" value={finance.invoiceTotal} />
        <Metric label="Paid" value={finance.paidTotal} />
        <Metric label="Balance due" value={finance.balanceDue} />
        <Metric label="Ledger posted" value={finance.ledgerPostedTotal} />
      </div>
      <div className={`rounded-2xl border p-4 ${statusTone}`}>
        <p className="font-semibold">{statusLabel}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {finance.reconciliation === "matched"
            ? "Receipt and ledger matched."
            : finance.reconciliation === "unmatched"
              ? "Receipt and ledger require review."
              : "No invoice has been posted for this event."}
        </p>
        {finance.exception && (
          <p className="mt-2 text-sm font-medium text-destructive">
            {finance.exception}
          </p>
        )}
      </div>
      {finance.status === "not_invoiced" && (
        <GenerateInvoiceAction eventId={eventId} onGenerated={onGenerated} />
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Metric
          label="Receipt subtotal"
          value={finance.subtotal ?? undefined}
        />
        <Metric label="Receipt VAT / tax" value={finance.tax ?? undefined} />
      </div>
      {credits.length ? (
        credits.map((entry) => (
          <div
            key={entry.id}
            className="flex items-center justify-between rounded-2xl border p-4"
          >
            <div>
              <p className="font-medium">{entryLabel(entry.source)}</p>
              <p className="text-sm text-muted-foreground">
                {new Date(entry.occurred_at).toLocaleString()} · {entry.status}
              </p>
            </div>
            <p className="font-semibold">
              {entry.currency} {Number(entry.amount).toFixed(2)}
            </p>
          </div>
        ))
      ) : (
        <Empty text="No finance ledger entries have been posted for this event yet." />
      )}
    </div>
  );
}

export function EventOperations({
  event,
  data,
  eventId,
  onChanged,
}: {
  event: {
    name: string;
    venue: string;
    guest_count: number;
    starts_at: string;
  };
  data: WorkspaceData;
  eventId: string;
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [tasks, setTasks] = useState(data.tasks);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const BANQUET_TASK_PRESETS = [
    "Confirm hall seating arrangement & tables",
    "Finalize catering menu & headcount with kitchen",
    "Test PA / sound system & microphones",
    "Assign banquet waiters, ushers & security",
    "Post-event hall & equipment inspection",
  ];

  const addTaskText = async (taskText: string) => {
    const trimmed = taskText.trim();
    if (!trimmed) return;
    setMessage(null);
    const response = await fetch(`/api/events/${eventId}/workspace`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ description: trimmed, status: "task" }),
    });
    if (response.ok) {
      const result = await response.json().catch(() => ({}));
      setTasks((current) => [
        ...current,
        {
          id: String(result.id ?? crypto.randomUUID()),
          description: trimmed,
          metadata: { status: "open" },
          occurred_at: new Date().toISOString(),
        },
      ]);
      setDescription("");
      setOpen(false);
      onChanged?.();
    } else setMessage("Unable to save the operational task.");
  };

  const add = async () => {
    await addTaskText(description);
  };

  const setTaskStatus = async (
    taskId: string,
    status: "completed" | "open",
  ) => {
    setBusyTaskId(taskId);
    setMessage(null);
    const response = await fetch(`/api/events/${eventId}/workspace`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ taskId, status }),
    });
    if (response.ok) {
      setTasks((current) =>
        current.map((task) =>
          task.id === taskId
            ? { ...task, metadata: { ...task.metadata, status } }
            : task,
        ),
      );
      onChanged?.();
    } else setMessage("Unable to update the task status.");
    setBusyTaskId(null);
  };

  return (
    <div className="grid gap-4">
      <div className="rounded-2xl border bg-muted/30 p-4">
        <p className="font-semibold">Setup brief</p>
        <p className="text-sm text-muted-foreground">
          {event.name} · {event.venue} · {event.guest_count} guests ·{" "}
          {new Date(event.starts_at).toLocaleString()}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {tasks.filter((task) => task.metadata?.status === "completed").length}{" "}
          completed ·{" "}
          {tasks.filter((task) => task.metadata?.status !== "completed").length}{" "}
          open
        </p>
        <Button variant="outline" onClick={() => setOpen((value) => !value)}>
          {open ? "Close task form" : "Add operational task"}
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {BANQUET_TASK_PRESETS.filter(
          (preset) =>
            !tasks.some(
              (t) => t.description.toLowerCase() === preset.toLowerCase(),
            ),
        ).map((preset) => (
          <Button
            key={preset}
            type="button"
            variant="outline"
            size="sm"
            className="h-8 rounded-full text-xs"
            onClick={() => void addTaskText(preset)}
          >
            + {preset}
          </Button>
        ))}
      </div>
      {open && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="e.g. Confirm catering setup"
            aria-label="Operational task description"
          />
          <Button onClick={() => void add()}>Save task</Button>
        </div>
      )}
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      <div className="grid gap-2">
        {tasks.map((task) => {
          const completed = task.metadata?.status === "completed";
          return (
            <div
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"
            >
              <div>
                <p
                  className={
                    completed
                      ? "text-sm text-muted-foreground line-through"
                      : "text-sm font-medium"
                  }
                >
                  {task.description}
                </p>
                <p className="text-xs text-muted-foreground">
                  {completed ? "Completed" : "Open"}
                </p>
              </div>
              <Button
                size="sm"
                variant={completed ? "outline" : "default"}
                disabled={busyTaskId === task.id}
                onClick={() =>
                  void setTaskStatus(task.id, completed ? "open" : "completed")
                }
              >
                {busyTaskId === task.id
                  ? "Saving…"
                  : completed
                    ? "Reopen task"
                    : "Complete task"}
              </Button>
            </div>
          );
        })}
      </div>
      {tasks.length === 0 && (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          No delivery tasks yet. Add the first task to start coordinating
          delivery.
        </p>
      )}
    </div>
  );
}

export function EventDocuments({
  eventId,
  receiptId,
  invoiceEnabled,
  paidTotal = 0,
}: {
  eventId: string;
  receiptId?: string | null;
  invoiceEnabled: boolean;
  paidTotal?: number;
  activeDocument?: "confirmation" | "invoice" | "receipt";
}) {
  const receiptUnlocked = Boolean(receiptId && paidTotal > 0);
  const docs = [
    {
      step: "1",
      title: "Booking Confirmation",
      description: "Provisional or confirmed schedule, venue, guest count & package summary.",
      ready: true,
      href: `/events/${eventId}/documents/confirmation`,
      cta: "Open Confirmation",
    },
    {
      step: "2",
      title: "Official Event Invoice",
      description: invoiceEnabled
        ? "Itemized quotation with statutory levies, deposit request & balance due."
        : "Approve the quote and secure the venue first to unlock the Official Invoice.",
      ready: invoiceEnabled,
      href: `/events/${eventId}/documents/invoice`,
      cta: "Open Invoice",
    },
    {
      step: "3",
      title: "Official Payment Receipt",
      description: receiptUnlocked
        ? `Payment acknowledgement (GHS ${paidTotal.toFixed(2)} received) with GRA fiscal details.`
        : "Record a deposit or full payment in Step 3 (Payments) first to unlock the Receipt.",
      ready: receiptUnlocked,
      href: `/events/${eventId}/documents/receipt`,
      cta: "Open Receipt",
    },
  ];

  return (
    <div className="grid gap-3 md:grid-cols-3">
      {docs.map((doc) => (
        <div
          key={doc.step}
          className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 ${
            doc.ready
              ? "border-emerald-200 bg-emerald-50/40 dark:border-emerald-900 dark:bg-emerald-950/20"
              : "border-border bg-muted/20"
          }`}
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Badge variant={doc.ready ? "default" : "secondary"}>Step {doc.step}</Badge>
              <p className="font-semibold text-sm">{doc.title}</p>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{doc.description}</p>
          </div>
          <Button
            variant={doc.ready ? "default" : "outline"}
            size="sm"
            disabled={!doc.ready}
            onClick={() => doc.ready && window.open(doc.href, "_blank", "noopener,noreferrer")}
          >
            {doc.ready ? doc.cta : `Locked (Complete Step ${Number(doc.step) - 1 || 1})`}
          </Button>
        </div>
      ))}
    </div>
  );
}

export function EventActivity({
  data,
  eventId,
  receiptId,
}: {
  data: WorkspaceData;
  eventId: string;
  receiptId?: string | null;
}) {
  const [printed, setPrinted] = useState(false);
  const hasPaid = data.paymentsSummary.paidTotal > 0;
  const docUrl = hasPaid
    ? `/events/${eventId}/documents/receipt`
    : `/events/${eventId}/documents/invoice`;
  const print = async () => {
    const response = await fetch(`/api/events/${eventId}/workspace`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        description: `Event ${hasPaid ? "receipt" : "invoice"} ${receiptId ?? ""} printed`,
        eventType: "receipt_printed",
        receiptId,
      }),
    });
    setPrinted(response.ok);
    if (receiptId) {
      window.open(docUrl, "_blank", "noopener,noreferrer");
    }
  };
  return (
    <div className="grid gap-3">
      <Button
        variant="outline"
        className="w-fit"
        disabled={!receiptId || printed}
        onClick={() => void print()}
      >
        {printed
          ? "Print logged"
          : hasPaid
            ? "Print official payment receipt"
            : "Print official invoice"}
      </Button>
      {data.activity.length ? (
        data.activity.map((item) => (
          <div key={item.id} className="rounded-xl border p-3">
            <p className="font-medium">{item.description}</p>
            <p className="text-xs text-muted-foreground">
              {item.event_type} · {new Date(item.occurred_at).toLocaleString()}
            </p>
          </div>
        ))
      ) : (
        <Empty text="No event activity recorded yet." />
      )}
    </div>
  );
}

function RecordPaymentForm({
  eventId,
  receiptId,
  invoiceTotal = 0,
  balanceDue = 0,
  onRecorded,
}: {
  eventId: string;
  receiptId: string | null;
  invoiceTotal?: number;
  balanceDue?: number;
  onRecorded?: () => void;
}) {
  const [open, setOpen] = useState(balanceDue > 0);
  const [amount, setAmount] = useState(
    balanceDue > 0 ? balanceDue.toFixed(2) : "",
  );
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState(
    `EVT-PAY-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`,
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const halfDeposit = Math.min(balanceDue, Math.round(invoiceTotal * 0.5 * 100) / 100);

  const submit = async () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setMessage({ type: "error", text: "Enter a valid payment amount" });
      return;
    }
    const effectiveReference =
      reference.trim() ||
      `EVT-${eventId.slice(0, 6).toUpperCase()}-${Date.now().toString().slice(-5)}`;
    setSaving(true);
    setMessage(null);
    const response = await fetch(`/api/events/${eventId}/payments`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ amount: value, method, reference: effectiveReference }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setMessage({
        type: "error",
        text: data.error ?? "Unable to record payment",
      });
      setSaving(false);
      return;
    }
    setMessage({ type: "success", text: "Payment recorded and posted to Finance." });
    setAmount("");
    setSaving(false);
    setOpen(false);
    onRecorded?.();
  };

  if (!receiptId)
    return (
      <div className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">
        Secure the booking and post an invoice before recording a payment.
      </div>
    );

  return (
    <div className="rounded-2xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">Record a payment</p>
          <p className="text-sm text-muted-foreground">
            Log cash, card, or mobile money received for this event.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {balanceDue > 0 && halfDeposit > 0 && halfDeposit < balanceDue && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setOpen(true);
                setAmount(halfDeposit.toFixed(2));
              }}
            >
              50% Deposit (GHS {halfDeposit.toFixed(2)})
            </Button>
          )}
          {balanceDue > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setOpen(true);
                setAmount(balanceDue.toFixed(2));
              }}
            >
              Full Balance (GHS {balanceDue.toFixed(2)})
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Close" : "Record payment"}
          </Button>
        </div>
      </div>
      {open && (
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <label className="grid gap-1.5 text-sm font-medium">
            Amount (GHS)
            <Input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Method
            <select
              value={method}
              onChange={(event) => setMethod(event.target.value)}
              className="h-10 rounded-xl border border-input bg-background px-3 font-normal"
            >
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="mobile">Mobile money</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Reference
            <Input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="e.g. Receipt #"
            />
          </label>
          <Button onClick={() => void submit()} disabled={saving}>
            {saving ? "Saving…" : "Save payment"}
          </Button>
        </div>
      )}
      {message && (
        <p
          className={`mt-3 text-sm font-medium ${message.type === "error" ? "text-destructive" : "text-emerald-600"}`}
          role="status"
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

function GenerateInvoiceAction({
  eventId,
  onGenerated,
}: {
  eventId: string;
  onGenerated?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  const generate = async () => {
    setBusy(true);
    setMessage(null);
    const quotesResponse = await fetch(
      `/api/events/approved-quotes?eventId=${encodeURIComponent(eventId)}`,
      { cache: "no-store" },
    );
    const quotesData = await quotesResponse
      .json()
      .catch(() => ({ quotes: [] }));
    const quote = (quotesData.quotes ?? [])[0];
    if (!quote) {
      setMessage({
        type: "error",
        text: "Approve a quote for this event before generating an invoice.",
      });
      setBusy(false);
      return;
    }
    const response = await fetch("/api/events/secure", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventId, quoteId: quote.id }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setMessage({
        type: "error",
        text: data.error ?? "Unable to generate invoice",
      });
      setBusy(false);
      return;
    }
    setMessage({
      type: "success",
      text: "Invoice generated and posted to the ledger.",
    });
    setBusy(false);
    onGenerated?.();
    if (data.receiptId)
      window.open(
        `/api/hotels/receipts/${data.receiptId}`,
        "_blank",
        "noopener,noreferrer",
      );
  };

  return (
    <div className="rounded-2xl border border-dashed p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-semibold">No invoice posted yet</p>
          <p className="text-sm text-muted-foreground">
            Generate the invoice from the approved quote to open collections and
            finance tracking.
          </p>
        </div>
        <Button size="sm" onClick={() => void generate()} disabled={busy}>
          {busy ? "Generating…" : "Generate invoice"}
        </Button>
      </div>
      {message && (
        <p
          className={`mt-3 text-sm font-medium ${message.type === "error" ? "text-destructive" : "text-emerald-600"}`}
          role="status"
        >
          {message.text}
        </p>
      )}
    </div>
  );
}

function Metric({ label, value }: { label: string; value?: number }) {
  return (
    <div className="rounded-2xl border p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold">
        GHS {Number(value || 0).toFixed(2)}
      </p>
    </div>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed p-5 text-sm text-muted-foreground">
      {text}
    </div>
  );
}
