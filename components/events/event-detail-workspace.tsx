"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { canConfirmRefund, canManageEvents, hasPermission } from "@/lib/roles";
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { LogoDisplay } from "@/components/logo-display";
import {
  EventActivity,
  EventDocuments,
  EventFinance,
  EventOperations,
  EventPayments,
  type WorkspaceData,
} from "@/components/events/event-workspace-panels";
import { EventBookingPanel } from "@/components/events/event-booking-panel";
import { EventPricingDesk } from "@/components/events/event-pricing-desk";
import { CancelEventDialog, type CancelEventTarget } from "@/components/events/cancel-event-dialog";

type EventRecord = {
  id: string;
  name: string;
  client_name: string;
  venue: string;
  starts_at: string;
  ends_at?: string | null;
  guest_count: number;
  status: string;
  notes?: string | null;
  payment_status?: string;
  receipt_id?: string | null;
  quote_approved?: boolean;
  finance_posted?: boolean;
};

type Tab =
  | "quote"
  | "payments"
  | "documents"
  | "operations"
  | "overview"
  | "finance"
  | "activity";

const labels: Record<string, string> = {
  planning: "Planning",
  confirmed: "Confirmed",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

const validTabs = new Set<Tab>(["quote", "payments", "documents", "operations", "overview", "finance", "activity"]);

export function EventDetailWorkspace({
  eventId,
  autoPrint = false,
}: {
  eventId: string;
  autoPrint?: boolean;
}) {
  const { user } = useAuth();
  const canPrice = Boolean(user?.role && hasPermission(user.role, "eventPricing"));
  const canMutateEvents = Boolean(user?.role && canManageEvents(user.role));
  const canApproveRefund = Boolean(user?.role && canConfirmRefund(user.role));
  const [event, setEvent] = useState<EventRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<CancelEventTarget | null>(null);
  const [cancelNotice, setCancelNotice] = useState("");
  const [tab, setTab] = useState<Tab>("quote");
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);
  const [quoteRefreshKey, setQuoteRefreshKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  const [workspaceData, setWorkspaceData] = useState<WorkspaceData>({
    receipts: [],
    payments: [],
    ledger: [],
    activity: [],
    tasks: [],
    paymentsSummary: {
      invoiceTotal: 0,
      paidTotal: 0,
      balanceDue: 0,
      status: "not_invoiced",
      transactionCount: 0,
      successfulTransactionCount: 0,
      pendingTransactionCount: 0,
      failedTransactionCount: 0,
      receiptId: null,
      lastPaymentAt: null,
      reconciliation: "not_applicable",
      exception: null,
    },
    finance: {
      invoiceTotal: 0,
      subtotal: null,
      tax: null,
      paidTotal: 0,
      balanceDue: 0,
      ledgerPostedTotal: 0,
      transactionCount: 0,
      receiptId: null,
      status: "not_invoiced",
      reconciliation: "not_applicable",
      lastUpdatedAt: null,
      exception: null,
    },
    booking: {
      status: "neutral",
      detail: "Loading booking status",
      action: null,
      quoteStatus: "pending",
      secured: false,
    },
    collections: {
      status: "neutral",
      detail: "Loading collection status",
      action: null,
      invoiced: 0,
      paid: 0,
      balanceDue: 0,
      transactionCount: 0,
    },
    delivery: {
      status: "neutral",
      detail: "Loading delivery status",
      action: null,
      openTasks: 0,
      completedTasks: 0,
    },
    records: {
      status: "neutral",
      detail: "Loading records",
      action: null,
      documentsAvailable: 0,
      activityCount: 0,
      lastActivityAt: null,
    },
    refreshedAt: new Date().toISOString(),
  });

  useEffect(() => {
    const requestedTab = new URLSearchParams(window.location.search).get("tab");
    fetch("/api/events", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => {
        const found =
          (data.events ?? []).find((item: EventRecord) => item.id === eventId) ??
          null;
        setEvent(found);
        if (requestedTab && validTabs.has(requestedTab as Tab)) {
          setTab(requestedTab === "finance" || requestedTab === "activity" ? "overview" : (requestedTab as Tab));
        } else if (found) {
          if (!found.quote_approved || !found.receipt_id) setTab("quote");
          else if (found.payment_status !== "paid") setTab("payments");
          else setTab("documents");
        }
      })
      .finally(() => setLoading(false));
  }, [eventId]);

  function openTab(nextTab: Tab) {
    setTab(nextTab);
    window.history.replaceState(null, "", `/events/${eventId}?tab=${nextTab}`);
  }

  useEffect(() => {
    if (event && autoPrint) window.setTimeout(() => window.print(), 250);
  }, [event, autoPrint]);

  const refreshWorkspace = useCallback(async () => {
    setRefreshing(true);
    try {
      const [eventsResponse, workspaceResponse] = await Promise.all([
        fetch("/api/events", { cache: "no-store" }),
        fetch(`/api/events/${eventId}/workspace`, { cache: "no-store" }),
      ]);
      if (eventsResponse.ok) {
        const data = (await eventsResponse.json()) as { events?: EventRecord[] };
        setEvent(
          (data.events ?? []).find((item) => item.id === eventId) ?? null,
        );
      }
      if (workspaceResponse.ok) {
        setWorkspaceData(await workspaceResponse.json());
        setWorkspaceError("");
      } else {
        setWorkspaceError("Could not refresh workspace data.");
      }
      setQuoteRefreshKey((k) => k + 1);
    } catch {
      setWorkspaceError("Could not refresh workspace data.");
    } finally {
      setRefreshing(false);
    }
  }, [eventId]);

  useEffect(() => {
    let active = true;
    const loadWorkspace = () =>
      fetch(`/api/events/${eventId}/workspace`, { cache: "no-store" })
        .then((response) => response.json())
        .then((data) => {
          if (active) setWorkspaceData(data);
        })
        .catch(() => undefined);
    void loadWorkspace();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadWorkspace();
      void fetch("/api/events", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          if (!active || !data) return;
          setEvent(
            (data.events ?? []).find((item: EventRecord) => item.id === eventId) ??
              null,
          );
        })
        .catch(() => undefined);
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [eventId]);

  const eventDate = useMemo(
    () =>
      event
        ? `${new Date(event.starts_at).toLocaleString()}${
            event.ends_at ? ` – ${new Date(event.ends_at).toLocaleString()}` : ""
          }`
        : "",
    [event],
  );

  if (loading)
    return (
      <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 p-6 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <p className="mx-auto max-w-6xl text-sm text-muted-foreground">
          Loading event workspace…
        </p>
      </main>
    );
  if (!event)
    return (
      <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 p-6 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <div className="mx-auto max-w-6xl space-y-4">
          <p className="text-sm text-destructive">Event not found.</p>
          <Button asChild variant="outline">
            <Link href="/events">
              <ArrowLeft data-icon="inline-start" />
              Back to events
            </Link>
          </Button>
        </div>
      </main>
    );

  const stepGuides: Array<{
    number: string;
    title: string;
    detail: string;
    done: boolean;
    nextRecommended: boolean;
    targetTab: Tab;
    icon: typeof CalendarDays;
  }> = [
    {
      number: "1",
      title: "Quote & Booking",
      detail: event.receipt_id
        ? `Confirmed · GHS ${workspaceData.paymentsSummary.invoiceTotal.toFixed(2)}`
        : event.quote_approved
          ? "Quote approved · Click Secure Venue"
          : "Build & approve quote",
      done: Boolean(event.receipt_id),
      nextRecommended: !event.receipt_id,
      targetTab: "quote",
      icon: FileText,
    },
    {
      number: "2",
      title: "Payments & Receipt",
      detail:
        workspaceData.paymentsSummary.status === "paid"
          ? "Paid in full · Receipt ready"
          : workspaceData.paymentsSummary.paidTotal > 0
            ? `GHS ${workspaceData.paymentsSummary.paidTotal.toFixed(2)} paid · Bal GHS ${workspaceData.paymentsSummary.balanceDue.toFixed(2)}`
            : event.receipt_id
              ? "Record deposit or full payment"
              : "Locked until Step 1 secured",
      done: workspaceData.paymentsSummary.paidTotal > 0,
      nextRecommended: Boolean(event.receipt_id && workspaceData.paymentsSummary.paidTotal <= 0),
      targetTab: "payments",
      icon: Wallet,
    },
    {
      number: "3",
      title: "Ordered Documents",
      detail:
        workspaceData.paymentsSummary.paidTotal > 0
          ? "1. Confirmation · 2. Invoice · 3. Receipt"
          : event.receipt_id || event.quote_approved
            ? "1. Confirmation · 2. Invoice ready"
            : "1. Confirmation ready",
      done: Boolean(event.receipt_id && workspaceData.paymentsSummary.paidTotal > 0),
      nextRecommended: false,
      targetTab: "documents",
      icon: ExternalLink,
    },
    {
      number: "4",
      title: "Banquet Tasks",
      detail:
        workspaceData.delivery.openTasks > 0
          ? `${workspaceData.delivery.openTasks} open task(s)`
          : workspaceData.tasks.length > 0
            ? "All tasks complete"
            : "Assign setup tasks",
      done: workspaceData.tasks.length > 0 && workspaceData.delivery.openTasks === 0,
      nextRecommended: Boolean(
        event.receipt_id &&
          workspaceData.paymentsSummary.paidTotal > 0 &&
          (workspaceData.tasks.length === 0 || workspaceData.delivery.openTasks > 0),
      ),
      targetTab: "operations",
      icon: ClipboardList,
    },
    {
      number: "5",
      title: "Overview & Finance",
      detail: `Ledger: ${workspaceData.finance.reconciliation === "matched" ? "Matched" : workspaceData.finance.status.replace(/_/g, " ")}`,
      done: workspaceData.finance.reconciliation === "matched" && workspaceData.paymentsSummary.status === "paid",
      nextRecommended: false,
      targetTab: "overview",
      icon: CalendarDays,
    },
  ];

  const activeStep = stepGuides.find((s) => s.targetTab === tab) ?? stepGuides[0];
  const printDocType =
    workspaceData.paymentsSummary.paidTotal > 0
      ? "receipt"
      : event.receipt_id || event.quote_approved
        ? "invoice"
        : "confirmation";

  return (
    <main className="flex min-h-screen flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Button
              asChild
              variant="outline"
              size="icon"
              className="h-10 w-10 shrink-0 rounded-full border-orange-200 hover:bg-orange-100 dark:border-orange-700 dark:hover:bg-orange-900/30"
            >
              <Link href="/events" aria-label="Back to events">
                <ArrowLeft className="h-4 w-4 text-orange-600 dark:text-orange-400" />
              </Link>
            </Button>
            <LogoDisplay size="sm" />
            <div className="min-w-0">
              <p className="hidden truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300 sm:block">
                Event Workspace · {event.client_name}
              </p>
              <h1 className="truncate text-base font-bold tracking-tight sm:text-xl">
                {event.name}
              </h1>
            </div>
          </div>
          <div className="workspace-navbar-actions">
            <Badge variant={event.status === "cancelled" ? "destructive" : "secondary"}>
              {labels[event.status] ?? event.status}
            </Badge>
            {canMutateEvents && event.status !== "cancelled" && event.status !== "completed" && (
              <Button
                variant="outline"
                size="sm"
                className="h-9 border-destructive/40 text-destructive hover:bg-destructive/10"
                onClick={() =>
                  setCancelTarget({
                    id: event.id,
                    name: event.name,
                    client_name: event.client_name,
                    total_invoiced: workspaceData.paymentsSummary.invoiceTotal,
                    total_paid: workspaceData.paymentsSummary.paidTotal,
                  })
                }
              >
                Cancel Event
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => void refreshWorkspace()}
              disabled={refreshing}
              aria-label="Refresh event workspace"
            >
              <RefreshCw
                data-icon="inline-start"
                className={refreshing ? "animate-spin" : undefined}
              />
              {refreshing ? "Refreshing" : "Refresh"}
            </Button>
            <Button asChild variant="outline" size="sm" className="h-9">
              <a href={`/events/${event.id}/documents/${printDocType}`} target="_blank" rel="noreferrer">
                <Printer data-icon="inline-start" />
                Print {printDocType === "confirmation" ? "Confirmation" : printDocType === "invoice" ? "Invoice" : "Receipt"}
              </a>
            </Button>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl flex-1 space-y-5 p-4 md:p-8">
        {/* Compact Summary Strip */}
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card className="bg-white/80 dark:bg-gray-900/70">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Schedule &amp; Venue</p>
              <p className="mt-1 truncate text-sm font-semibold">{event.venue}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{eventDate}</p>
            </CardContent>
          </Card>
          <Card className="bg-white/80 dark:bg-gray-900/70">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Client &amp; Guests</p>
              <p className="mt-1 truncate text-sm font-semibold">
                {event.client_name}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                <Users className="size-3.5 text-primary" />
                {event.guest_count} guests
              </p>
            </CardContent>
          </Card>
          <Card className="bg-white/80 dark:bg-gray-900/70">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Financial Status</p>
              <p className="mt-1 text-sm font-semibold">
                GHS {workspaceData.paymentsSummary.paidTotal.toFixed(2)} / GHS{" "}
                {workspaceData.paymentsSummary.invoiceTotal.toFixed(2)}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Balance due: GHS{" "}
                {workspaceData.paymentsSummary.balanceDue.toFixed(2)}
              </p>
            </CardContent>
          </Card>
          <Card className="bg-white/80 dark:bg-gray-900/70">
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">Booking Status</p>
              <p className="mt-1 text-sm font-semibold">
                {event.receipt_id ? "Venue Secured" : "Awaiting Confirmation"}
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {workspaceData.receipts[0]?.snapshot?.bookingAccount?.name ??
                  workspaceData.receipts[0]?.snapshot?.bookedBy?.name ??
                  (event.quote_approved ? "Quote approved" : "Quote needed")}
              </p>
            </CardContent>
          </Card>
        </section>

        {cancelNotice && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100"
          >
            <span>{cancelNotice}</span>
            {canApproveRefund ? (
              <Button asChild size="sm" variant="outline">
                <Link href="/refunds">Open Refund Management</Link>
              </Button>
            ) : (
              <Badge variant="outline">Submitted to Approving Managers</Badge>
            )}
          </div>
        )}

        {event.status === "cancelled" && workspaceData.paymentsSummary.paidTotal > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50/90 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
          >
            <div>
              <p className="font-semibold">
                Event Cancelled with GHS {workspaceData.paymentsSummary.paidTotal.toFixed(2)} Net Paid Still Held
              </p>
              <p className="text-xs opacity-90">
                {(workspaceData.paymentsSummary.pendingRefundTotal ?? 0) > 0
                  ? `GHS ${(workspaceData.paymentsSummary.pendingRefundTotal ?? 0).toFixed(2)} refund request is pending Finance/Refund approval.`
                  : "Go to Step 2 · Payments & Receipt to request or process the client's refund."}
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => openTab("payments")}>
                Manage Event Refund
              </Button>
              {canApproveRefund && (
                <Button asChild size="sm">
                  <Link href="/refunds">Open /refunds</Link>
                </Button>
              )}
            </div>
          </div>
        )}

        {workspaceError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span>{workspaceError}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void refreshWorkspace()}
            >
              Retry
            </Button>
          </div>
        )}

        {/* Unified 5-Step Badged Guide & Navigation */}
        <section
          aria-label="Event workflow steps 1 to 5"
          className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5"
        >
          {stepGuides.map((item) => {
            const active = tab === item.targetTab || ((tab === "finance" || tab === "activity") && item.targetTab === "overview");
            const Icon = item.icon;
            return (
              <button
                key={item.number}
                type="button"
                onClick={() => openTab(item.targetTab)}
                className={`flex items-start gap-3 rounded-2xl border p-3.5 text-left transition-all ${
                  active
                    ? "border-primary bg-white shadow-md ring-2 ring-primary/25 dark:bg-gray-900"
                    : item.done
                      ? "border-emerald-300 bg-emerald-50/75 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30"
                      : "border-orange-200/80 bg-white/75 hover:bg-white dark:border-orange-800/60 dark:bg-gray-900/60"
                }`}
              >
                <span
                  className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    item.done
                      ? "bg-emerald-600 text-white"
                      : active
                        ? "bg-primary text-primary-foreground"
                        : "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200"
                  }`}
                >
                  {item.done ? <CheckCircle2 className="size-4" /> : item.number}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                      Step {item.number}
                    </span>
                    {item.nextRecommended && !item.done && (
                      <Badge className="h-4 px-1.5 text-[10px]">Next</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 flex items-center gap-1 truncate text-sm font-semibold">
                    <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{item.title}</span>
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {item.detail}
                  </p>
                </div>
              </button>
            );
          })}
        </section>

        <Card className="rounded-3xl border-orange-200/80 bg-white/90 shadow-sm dark:border-orange-800/60 dark:bg-gray-900/85">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-4">
            <div className="flex items-center gap-2.5">
              <Badge className="rounded-full px-2.5 py-0.5">Step {activeStep.number}</Badge>
              <CardTitle>{activeStep.title}</CardTitle>
            </div>
            <p className="text-xs text-muted-foreground">{activeStep.detail}</p>
          </CardHeader>
          <CardContent className="space-y-5 pt-5">
            {(tab === "overview" || tab === "finance" || tab === "activity") && (
              <div className="space-y-6">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-border p-4">
                    <p className="text-xs font-medium text-muted-foreground">Client Name</p>
                    <p className="mt-1 font-semibold">{event.client_name}</p>
                  </div>
                  <div className="rounded-2xl border border-border p-4">
                    <p className="text-xs font-medium text-muted-foreground">Venue &amp; Capacity</p>
                    <p className="mt-1 font-semibold">
                      {event.venue} · {event.guest_count} guests
                    </p>
                  </div>
                  <div className="rounded-2xl border border-border p-4">
                    <p className="text-xs font-medium text-muted-foreground">Notes &amp; Contact Details</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {event.notes || "No special notes recorded"}
                    </p>
                  </div>
                </div>
                <div className="space-y-3 border-t pt-5">
                  <h3 className="text-base font-semibold">Finance Reconciliation &amp; Ledger</h3>
                  <EventFinance
                    data={workspaceData}
                    eventId={event.id}
                    onGenerated={() => void refreshWorkspace()}
                  />
                </div>
                <div className="space-y-3 border-t pt-5">
                  <h3 className="text-base font-semibold">Event Activity &amp; Audit Log</h3>
                  <EventActivity
                    data={workspaceData}
                    eventId={event.id}
                    receiptId={event.receipt_id}
                  />
                </div>
              </div>
            )}

            {tab === "quote" && (
              <>
                <EventPricingDesk
                  eventId={event.id}
                  canEdit={canPrice}
                  guestCount={event.guest_count}
                  secured={Boolean(event.receipt_id)}
                  onSaved={() => void refreshWorkspace()}
                  onQuoteSecured={async () => {
                    await refreshWorkspace();
                    openTab("payments");
                  }}
                />
                <QuoteApprovalPanel
                  eventId={event.id}
                  refreshKey={quoteRefreshKey}
                  canApprove={canPrice}
                  secured={Boolean(event.receipt_id)}
                  onChanged={() => void refreshWorkspace()}
                  onSecureQuote={(quoteId) => {
                    setSelectedQuoteId(quoteId);
                    window.setTimeout(
                      () =>
                        document
                          .getElementById("event-booking-panel")
                          ?.scrollIntoView({ behavior: "smooth", block: "center" }),
                      50,
                    );
                  }}
                />
                <EventBookingPanel
                  eventId={event.id}
                  secured={Boolean(event.receipt_id)}
                  quoteApproved={Boolean(event.quote_approved)}
                  selectedQuoteId={selectedQuoteId}
                  receiptId={event.receipt_id}
                  onReviewQuote={() =>
                    document
                      .getElementById("event-pricing-desk")
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  }
                  onSecured={refreshWorkspace}
                />
              </>
            )}

            {tab === "payments" && (
              <EventPayments
                data={workspaceData}
                eventId={event.id}
                eventStatus={event.status}
                canApproveRefund={canApproveRefund}
                onRecorded={() => void refreshWorkspace()}
              />
            )}
            {tab === "operations" && (
              <EventOperations
                event={event}
                data={workspaceData}
                eventId={event.id}
                onChanged={() => void refreshWorkspace()}
              />
            )}
            {tab === "documents" && (
              <EventDocuments
                eventId={event.id}
                receiptId={event.receipt_id}
                paidTotal={workspaceData.paymentsSummary.paidTotal}
                refundedTotal={workspaceData.paymentsSummary.refundedTotal ?? 0}
                invoiceEnabled={Boolean(
                  event.quote_approved || event.receipt_id || selectedQuoteId,
                )}
              />
            )}
          </CardContent>
        </Card>
      </div>
      <CancelEventDialog
        target={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onCancelled={async (result) => {
          await refreshWorkspace();
          setCancelNotice(
            result.refundRequested
              ? `Event cancelled and refund request for GHS ${result.refundAmount.toFixed(2)} created in Refund Management (/refunds).`
              : "Event cancelled and invoice balance voided.",
          );
        }}
      />
    </main>
  );
}

type Quote = {
  id: string;
  status: string;
  subtotal: number;
  tax_amount: number;
  deposit_percent?: number;
  total: number;
  currency?: string;
  created_at: string;
  items: Array<{ label: string; quantity: number; amount: number }>;
};

function QuoteApprovalPanel({
  eventId,
  refreshKey,
  canApprove,
  secured,
  onChanged,
  onSecureQuote,
}: {
  eventId: string;
  refreshKey: number;
  canApprove: boolean;
  secured: boolean;
  onChanged: () => void;
  onSecureQuote: (quoteId: string) => void;
}) {
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [quoteToDelete, setQuoteToDelete] = useState<Quote | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const load = useCallback(
    () =>
      fetch(`/api/events/quotes?eventId=${eventId}`, { cache: "no-store" })
        .then((response) => response.json())
        .then((data) => setQuotes(data.quotes ?? []))
        .finally(() => setLoading(false)),
    [eventId],
  );

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const deleteQuote = async (quote: Quote) => {
    setIsDeleting(true);
    setErrorMessage("");
    try {
      const response = await fetch(
        `/api/events/quotes?quoteId=${encodeURIComponent(quote.id)}`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ quoteId: quote.id }),
        },
      );
      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        setErrorMessage(errorData.error ?? "Unable to delete quote version.");
        setIsDeleting(false);
        return;
      }
      setQuoteToDelete(null);
      await load();
      onChanged();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to delete quote version.",
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const transition = async (
    quoteId: string,
    status: string,
    andSecure = false,
  ) => {
    setBusy(quoteId);
    setErrorMessage("");
    const response = await fetch("/api/events/quotes", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ quoteId, status }),
    });
    if (!response.ok) {
      setErrorMessage(
        (await response.json().catch(() => ({}))).error ??
          "Unable to update quote status.",
      );
      setBusy(null);
      return;
    }
    if (andSecure && !secured) {
      await fetch("/api/events/secure", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ eventId, quoteId }),
      });
    }
    await load();
    onChanged();
    setBusy(null);
  };

  if (loading)
    return (
      <p className="text-sm text-muted-foreground">Loading quote versions…</p>
    );
  if (!quotes.length)
    return (
      <div className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">
        No saved quotes yet. Use the Quote &amp; Package Builder above to create a draft or approve &amp; secure immediately.
      </div>
    );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Saved Quote Versions ({quotes.length})</h3>
        <span className="text-xs text-muted-foreground">
          Approved quotes lock pricing and unlock venue confirmation.
        </span>
      </div>
      {errorMessage && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      )}
      {quotes.map((quote) => {
        const locked = ["approved", "sent", "accepted", "superseded"].includes(
          quote.status,
        );
        return (
          <div
            key={quote.id}
            className={`rounded-2xl border p-4 ${
              locked
                ? "border-amber-400 bg-amber-50/60 dark:border-amber-700 dark:bg-amber-950/20"
                : "border-border bg-background/70"
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold">
                  Quote {quote.id.slice(0, 8).toUpperCase()}
                </p>
                <p className="text-xs text-muted-foreground">
                  Created {new Date(quote.created_at).toLocaleString()} ·{" "}
                  {quote.items.length} line item
                  {quote.items.length === 1 ? "" : "s"}
                </p>
              </div>
              <Badge
                variant={
                  quote.status === "approved" || quote.status === "accepted"
                    ? "default"
                    : "secondary"
                }
              >
                {quote.status.replace("_", " ")}
              </Badge>
            </div>
            {quote.items.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
                {quote.items.map((item, idx) => (
                  <span
                    key={idx}
                    className="rounded-lg border border-border/70 bg-background/80 px-2.5 py-1"
                  >
                    {item.label} × {item.quantity} (GHS{" "}
                    {Number(item.amount).toFixed(2)})
                  </span>
                ))}
              </div>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-lg font-semibold">
                {quote.currency ?? "GHS"} {Number(quote.total).toFixed(2)}
              </p>
              <div className="flex flex-wrap gap-2">
                {quote.status === "draft" && canApprove && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void transition(quote.id, "approved", false)}
                      disabled={busy === quote.id}
                    >
                      Approve quote
                    </Button>
                    {!secured && (
                      <Button
                        size="sm"
                        className="bg-emerald-600 text-white hover:bg-emerald-700"
                        onClick={() => void transition(quote.id, "approved", true)}
                        disabled={busy === quote.id}
                      >
                        Approve &amp; Secure Venue
                      </Button>
                    )}
                  </>
                )}
                {quote.status === "draft" && !canApprove && (
                  <Button
                    size="sm"
                    onClick={() =>
                      void transition(quote.id, "pending_approval", false)
                    }
                    disabled={busy === quote.id}
                  >
                    Submit for approval
                  </Button>
                )}
                {quote.status === "pending_approval" && canApprove && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void transition(quote.id, "approved", false)}
                      disabled={busy === quote.id}
                    >
                      Approve quote
                    </Button>
                    {!secured && (
                      <Button
                        size="sm"
                        className="bg-emerald-600 text-white hover:bg-emerald-700"
                        onClick={() => void transition(quote.id, "approved", true)}
                        disabled={busy === quote.id}
                      >
                        Approve &amp; Secure Venue
                      </Button>
                    )}
                  </>
                )}
                {quote.status === "approved" && !secured && (
                  <Button size="sm" onClick={() => onSecureQuote(quote.id)}>
                    Select to secure
                  </Button>
                )}
                {locked && (
                  <span className="self-center text-xs text-muted-foreground">
                    Locked version
                  </span>
                )}
                {quote.status !== "accepted" || !secured ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setQuoteToDelete(quote)}
                    disabled={busy === quote.id || isDeleting}
                    title="Delete saved quote version"
                  >
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                    Delete
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        );
      })}

      <Dialog
        open={Boolean(quoteToDelete)}
        onOpenChange={(open) => !open && !isDeleting && setQuoteToDelete(null)}
      >
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />
              Delete Saved Quote Version
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{" "}
              <strong>
                Quote {quoteToDelete?.id.slice(0, 8).toUpperCase()}
              </strong>{" "}
              ({quoteToDelete?.status}) with total amount of{" "}
              <strong>
                {quoteToDelete?.currency ?? "GHS"}{" "}
                {Number(quoteToDelete?.total ?? 0).toFixed(2)}
              </strong>
              ? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-2 sm:justify-end">
            <Button
              variant="outline"
              onClick={() => setQuoteToDelete(null)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => quoteToDelete && void deleteQuote(quoteToDelete)}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete Quote"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default EventDetailWorkspace;
