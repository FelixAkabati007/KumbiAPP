"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Download,
  History,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { hasPermission } from "@/lib/roles";
import { RoleGuard } from "@/components/role-guard";
import { LogoDisplay } from "@/components/logo-display";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";

type ApprovalHistoryEntry = {
  id: string;
  action: string;
  note?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  createdAt: string;
};

type Expense = {
  id: string;
  title: string;
  category: string;
  department: string;
  vendor?: string | null;
  description?: string | null;
  amount: number | string;
  currency: string;
  expense_date: string;
  payment_method?: string | null;
  status: string;
  requested_by?: string | null;
  requester_name?: string | null;
  approver_name?: string | null;
  payer_name?: string | null;
  approved_at?: string | null;
  paid_at?: string | null;
  rejection_reason?: string | null;
  maintenance_ticket_id?: string | null;
  ticket_number?: string | null;
  ticket_status?: string | null;
  ticket_verifier_name?: string | null;
  quote_url?: string | null;
  receipt_url?: string | null;
  repair_stage?: string | null;
  approval_history?: ApprovalHistoryEntry[];
};

type TicketOption = {
  id: string;
  ticket_number: string;
  status: string;
  estimated_cost?: number | string | null;
};

type AuditFlag = {
  code: string;
  severity: "high" | "medium";
  ticketId: string;
  message: string;
};

const categories = [
  "utilities",
  "maintenance",
  "transport",
  "supplies",
  "communications",
  "guest_amenities",
  "laundry_linen",
  "security",
  "food_beverage",
  "cooking_fuel",
  "packaging",
  "pest_control",
  "marketing",
  "professional_services",
  "rent_property",
  "bank_charges",
  "taxes_licenses",
  "staff_welfare",
  "miscellaneous",
];

const categoryLabels: Record<string, string> = {
  utilities: "Utilities",
  maintenance: "Maintenance & repairs",
  transport: "Transport & fuel",
  supplies: "Cleaning & office supplies",
  communications: "Internet & telephone",
  guest_amenities: "Guest amenities",
  laundry_linen: "Laundry & linen",
  security: "Security services",
  food_beverage: "Food & beverage",
  cooking_fuel: "Cooking gas & fuel",
  packaging: "Packaging & takeaway",
  pest_control: "Pest control",
  marketing: "Marketing & promotions",
  professional_services: "Professional services",
  rent_property: "Rent & property",
  bank_charges: "Bank & payment charges",
  taxes_licenses: "Taxes & licenses",
  staff_welfare: "Staff welfare",
  miscellaneous: "Miscellaneous",
};

const departments = ["hotel", "restaurant", "event", "gym", "operations", "administration", "finance"];
const departmentLabels: Record<string, string> = {
  hotel: "Hotel",
  restaurant: "Restaurant",
  event: "Event Organization",
  gym: "Gym & Fitness",
  operations: "Operations",
  administration: "Administration",
  finance: "Finance",
};

function exportExpensesCsv(rows: Expense[]) {
  const header = [
    "Title",
    "Category",
    "Department",
    "Vendor",
    "Amount",
    "Currency",
    "Method",
    "Date",
    "Status",
    "Requester",
    "Approver",
    "Payer",
    "Ticket",
    "Rejection / Cancellation Note",
  ];
  const csvRows = [
    header,
    ...rows.map((e) => [
      e.title,
      categoryLabels[e.category] || e.category,
      departmentLabels[e.department] || e.department,
      e.vendor || "",
      Number(e.amount || 0).toFixed(2),
      e.currency || "GHS",
      e.payment_method || "",
      e.expense_date || "",
      e.status,
      e.requester_name || "",
      e.approver_name || "",
      e.payer_name || "",
      e.ticket_number || "",
      e.rejection_reason || "",
    ]),
  ];
  const content = csvRows
    .map((line) => line.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([content], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `operating-expenses-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function ExpensesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const canOpenOperations = hasPermission(user?.role, "operations");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [tickets, setTickets] = useState<TicketOption[]>([]);
  const [auditFlags, setAuditFlags] = useState<AuditFlag[]>([]);
  const [actingAuthority, setActingAuthority] = useState(false);
  const [readOnlyOversight, setReadOnlyOversight] = useState(false);
  const [hasActiveFinanceUser, setHasActiveFinanceUser] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [formOpen, setFormOpen] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const [decisionDialog, setDecisionDialog] = useState<{
    expense: Expense;
    action: "rejected" | "cancelled";
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [historyExpense, setHistoryExpense] = useState<Expense | null>(null);

  const [form, setForm] = useState({
    title: "",
    category: "utilities",
    department: "operations",
    vendor: "",
    amount: "",
    expenseDate: new Date().toISOString().slice(0, 10),
    paymentMethod: "mobile_money",
    maintenanceTicketId: "",
    repairStage: "parts",
    quoteUrl: "",
    receiptUrl: "",
    description: "",
  });

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/expenses", { cache: "no-store" });
      const data = await response.json();
      if (response.ok) {
        setExpenses(data.expenses || []);
        setTickets(data.tickets || []);
        setAuditFlags(data.auditFlags || []);
        setActingAuthority(Boolean(data.actingAuthority));
        setReadOnlyOversight(Boolean(data.readOnlyOversight));
        setHasActiveFinanceUser(Boolean(data.hasActiveFinanceUser));
      } else {
        setMessage(data.error || "Unable to load expenses");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const totals = useMemo(
    () => ({
      submitted: expenses.filter((e) => e.status === "submitted").reduce((s, e) => s + Number(e.amount), 0),
      approved: expenses.filter((e) => e.status === "approved").reduce((s, e) => s + Number(e.amount), 0),
      paid: expenses.filter((e) => e.status === "paid").reduce((s, e) => s + Number(e.amount), 0),
      rejected: expenses
        .filter((e) => e.status === "rejected" || e.status === "cancelled")
        .reduce((s, e) => s + Number(e.amount), 0),
    }),
    [expenses],
  );

  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return expenses.filter((expense) => {
      if (statusFilter !== "all" && expense.status !== statusFilter) return false;
      if (departmentFilter !== "all" && expense.department !== departmentFilter) return false;
      if (categoryFilter !== "all" && expense.category !== categoryFilter) return false;
      if (!q) return true;
      const haystack = [
        expense.title,
        expense.vendor || "",
        expense.description || "",
        expense.category,
        expense.department,
        expense.requester_name || "",
        expense.approver_name || "",
        expense.payer_name || "",
        expense.ticket_number || "",
        expense.rejection_reason || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [expenses, searchQuery, statusFilter, departmentFilter, categoryFilter]);

  const openTickets = useMemo(
    () => tickets.filter((t) => !["resolved", "closed", "completed"].includes(t.status)),
    [tickets],
  );

  const uploadAttachment = async (file: File, target: "quoteUrl" | "receiptUrl") => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", target === "receiptUrl" ? "receipt" : "quote");
      const res = await fetch("/api/maintenance/evidence", { method: "POST", body: fd });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const errMsg = data?.error || "Attachment upload failed";
        setMessage(errMsg);
        toast({ title: errMsg, variant: "destructive" });
        return;
      }
      setForm((prev) => ({ ...prev, [target]: data.url }));
      toast({ title: target === "receiptUrl" ? "Receipt attached" : "Quote attached" });
    } finally {
      setUploading(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const payload = {
      ...form,
      maintenanceTicketId: form.maintenanceTicketId || null,
      quoteUrl: form.quoteUrl || null,
      receiptUrl: form.receiptUrl || null,
      repairStage: form.category === "maintenance" ? form.repairStage : null,
    };
    const response = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    const statusText = response.ok ? "Expense submitted for approval." : data.error || "Unable to submit expense";
    setMessage(statusText);
    toast({ title: statusText, variant: response.ok ? "default" : "destructive" });
    if (response.ok) {
      setFormOpen(false);
      setForm({
        ...form,
        title: "",
        vendor: "",
        amount: "",
        maintenanceTicketId: "",
        quoteUrl: "",
        receiptUrl: "",
        description: "",
      });
      await load();
    }
  };

  const updateStatus = async (
    expense: Expense,
    status: "approved" | "rejected" | "paid" | "cancelled",
    note = "",
    adminOverride = false,
  ) => {
    if (
      status === "paid" &&
      expense.category === "maintenance" &&
      Number(expense.amount) > 100 &&
      !expense.receipt_url
    ) {
      const receiptErr = `Expense "${expense.title}" requires a final receipt before paying. Use Upload Receipt & Pay on the row.`;
      setMessage(receiptErr);
      toast({ title: receiptErr, variant: "destructive" });
      return;
    }

    setProcessingId(expense.id);
    try {
      const response = await fetch("/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: expense.id, status, note, adminOverride }),
      });
      const data = await response.json().catch(() => null);
      const outcomeMsg = response.ok
        ? status === "cancelled"
          ? `Expense "${expense.title}" withdrawn.`
          : `Expense "${expense.title}" ${status}.`
        : data?.error || "Unable to update expense";
      setMessage(outcomeMsg);
      toast({ title: outcomeMsg, variant: response.ok ? "default" : "destructive" });
      if (response.ok) {
        setDecisionDialog(null);
        setDecisionNote("");
        await load();
      }
    } finally {
      setProcessingId(null);
    }
  };

  const uploadAndPayWithReceipt = async (expense: Expense, file: File) => {
    setUploading(true);
    setProcessingId(expense.id);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "receipt");
      const up = await fetch("/api/maintenance/evidence", { method: "POST", body: fd });
      const upData = await up.json().catch(() => null);
      if (!up.ok) {
        const err = upData?.error || "Receipt upload failed";
        setMessage(err);
        toast({ title: err, variant: "destructive" });
        return;
      }
      const response = await fetch("/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: expense.id,
          status: "paid",
          receiptUrl: upData.url,
          adminOverride: Boolean(user?.role === "admin" && expense.requested_by === user.id),
        }),
      });
      const data = await response.json().catch(() => null);
      const msg = response.ok ? "Receipt attached and expense marked paid." : data?.error || "Unable to pay expense";
      setMessage(msg);
      toast({ title: msg, variant: response.ok ? "default" : "destructive" });
      if (response.ok) await load();
    } finally {
      setUploading(false);
      setProcessingId(null);
    }
  };

  return (
    <RoleGuard section="finance">
      <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
          <div className="workspace-navbar-inner">
            <div className="workspace-navbar-brand">
              <Button asChild variant="outline" size="icon" className="h-10 w-10 shrink-0 rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80" aria-label="Back to dashboard">
                <Link href="/"><ArrowLeft className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" /></Link>
              </Button>
              <LogoDisplay size="sm" />
              <div className="min-w-0">
                <p className="hidden truncate text-xs font-medium text-primary sm:block">
                  Finance workspace {actingAuthority ? "· General Manager Acting Finance" : readOnlyOversight ? "· General Manager Oversight (Read-Only)" : ""}
                </p>
                <h1 className="truncate text-base font-bold tracking-tight sm:text-xl md:text-2xl">Operating expenses</h1>
              </div>
            </div>
            <div className="workspace-navbar-actions">
              {canOpenOperations ? (
                <Button asChild variant="outline" size="sm" className="h-9 rounded-xl">
                  <Link href="/operations"><Wrench data-icon="inline-start" /> Operations</Link>
                </Button>
              ) : (
                <Button asChild variant="outline" size="sm" className="h-9 rounded-xl">
                  <Link href="/finance">Finance Desk</Link>
                </Button>
              )}
              <Button variant="outline" size="sm" className="h-9 rounded-xl" onClick={() => void load()} disabled={loading}>
                <RefreshCw data-icon="inline-start" /> Refresh
              </Button>
              <Button size="sm" className="h-9 rounded-xl" onClick={() => setFormOpen((open) => !open)} disabled={readOnlyOversight}>
                <Plus data-icon="inline-start" /> New expense
              </Button>
            </div>
          </div>
        </header>

        <div className="mx-auto flex max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
          {readOnlyOversight && (
            <Alert className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
              <AlertTitle>Read-Only Oversight</AlertTitle>
              <AlertDescription>
                Expense approvals and payouts remain restricted to active Finance / Acting GM / Admin reviewers. You can inspect all scoped entries, rejection reasons, audit flags, and receipts here.
              </AlertDescription>
            </Alert>
          )}
          {message && (
            <Alert>
              <AlertTitle>Expense workflow</AlertTitle>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}

          {auditFlags.length > 0 && (
            <Card className="border-red-300 bg-red-50/80 dark:border-red-900 dark:bg-red-950/40">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base text-red-900 dark:text-red-200">
                  <ShieldAlert className="h-5 w-5 text-red-600" />
                  Maintenance Spend &amp; Fraud Controls ({auditFlags.length} alert{auditFlags.length > 1 ? "s" : ""})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {auditFlags.map((flag, idx) => (
                  <div key={`${flag.ticketId}-${flag.code}-${idx}`} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/80 px-3 py-1.5 dark:bg-gray-900/60">
                    <Badge variant={flag.severity === "high" ? "destructive" : "secondary"}>{flag.code}</Badge>
                    <span>{flag.message}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card><CardHeader><CardTitle className="text-sm">Awaiting approval</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">GHS {totals.submitted.toFixed(2)}</p></CardContent></Card>
            <Card><CardHeader><CardTitle className="text-sm">Approved to pay</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">GHS {totals.approved.toFixed(2)}</p></CardContent></Card>
            <Card><CardHeader><CardTitle className="text-sm">Paid expenses</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">GHS {totals.paid.toFixed(2)}</p></CardContent></Card>
            <Card><CardHeader><CardTitle className="text-sm">Denied / Withdrawn</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold text-muted-foreground">GHS {totals.rejected.toFixed(2)}</p></CardContent></Card>
          </section>

          {formOpen && (
            <Card>
              <CardHeader>
                <CardTitle>Submit an expenditure</CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Record a hotel, restaurant, or shared business cost. Maintenance &amp; repair expenses require an open Maintenance Ticket, vendor payee, and proof over GHS 100. Four-eyes separation requires a different reviewer to approve &amp; pay.
                </p>
              </CardHeader>
              <CardContent>
                <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
                  <div className="grid gap-2">
                    <Label htmlFor="expense-title">Title</Label>
                    <Input id="expense-title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Electricity bill or repair item" />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="expense-vendor">Vendor or payee</Label>
                    <Input id="expense-vendor" required={form.category === "maintenance"} value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="ECG / supplier / technician name" />
                  </div>
                  <div className="grid gap-2">
                    <Label>Category</Label>
                    <Select value={form.category} onValueChange={(category) => setForm({ ...form, category, department: category === "maintenance" ? "operations" : form.department })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{categories.map((category) => <SelectItem key={category} value={category}>{categoryLabels[category]}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label>Department</Label>
                    <Select value={form.department} onValueChange={(department) => setForm({ ...form, department })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{departments.map((department) => <SelectItem key={department} value={department}>{departmentLabels[department]}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  {form.category === "maintenance" && (
                    <div className="grid gap-2 md:col-span-2">
                      <Label>Linked Maintenance Ticket (Required for Maintenance)</Label>
                      <Select value={form.maintenanceTicketId} onValueChange={(v) => setForm({ ...form, maintenanceTicketId: v })}>
                        <SelectTrigger><SelectValue placeholder="Select an open or in-progress maintenance ticket" /></SelectTrigger>
                        <SelectContent>
                          {openTickets.map((t) => (
                            <SelectItem key={t.id} value={t.id}>
                              {t.ticket_number} ({t.status.replace("_", " ")})
                              {t.estimated_cost ? ` — Est GHS ${Number(t.estimated_cost).toFixed(2)}` : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor="expense-amount">Amount (GHS)</Label>
                    <Input id="expense-amount" required type="number" min="0.01" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                  </div>
                  <div className="grid gap-2">
                    <Label>Payment Method</Label>
                    <Select value={form.paymentMethod} onValueChange={(paymentMethod) => setForm({ ...form, paymentMethod })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="mobile_money">Mobile Money</SelectItem>
                        <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                        <SelectItem value="card">Card</SelectItem>
                        <SelectItem value="cash">Cash (Maintenance max GHS 200)</SelectItem>
                        <SelectItem value="other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="expense-date">Expense date</Label>
                    <Input id="expense-date" required type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="expense-quote">Quote Attachment (Optional, JPG/PNG/PDF)</Label>
                    <Input
                      id="expense-quote"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      disabled={uploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void uploadAttachment(file, "quoteUrl");
                      }}
                    />
                    {form.quoteUrl && <span className="text-xs text-orange-700">Quote attached cleanly.</span>}
                  </div>
                  <div className="grid gap-2 md:col-span-2">
                    <Label htmlFor="expense-receipt">Receipt Attachment (JPG, PNG, WebP, PDF)</Label>
                    <Input
                      id="expense-receipt"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      disabled={uploading}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void uploadAttachment(file, "receiptUrl");
                      }}
                    />
                    {form.receiptUrl && <span className="text-xs text-emerald-700">Receipt attached cleanly.</span>}
                  </div>
                  <div className="grid gap-2 md:col-span-2">
                    <Label htmlFor="expense-description">Business reason</Label>
                    <Textarea id="expense-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Explain why this expense is needed" />
                  </div>
                  <div className="flex gap-2 md:col-span-2">
                    <Button type="submit" disabled={uploading}>{uploading ? "Uploading..." : "Submit for approval"}</Button>
                    <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>Cancel</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <CircleDollarSign className="text-primary" />
                  Expense register
                  <span className="text-xs font-normal text-muted-foreground">
                    ({filteredExpenses.length} of {expenses.length})
                  </span>
                </CardTitle>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => exportExpensesCsv(filteredExpenses)}
                  disabled={filteredExpenses.length === 0}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export CSV
                </Button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    aria-label="Search expenses"
                    placeholder="Search title, vendor, ticket, staff..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-8"
                  />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger aria-label="Filter status">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="submitted">Awaiting approval (Submitted)</SelectItem>
                    <SelectItem value="approved">Approved to pay</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="rejected">Denied / Rejected</SelectItem>
                    <SelectItem value="cancelled">Withdrawn / Cancelled</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                  <SelectTrigger aria-label="Filter department">
                    <SelectValue placeholder="All departments" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All departments</SelectItem>
                    {departments.map((dept) => (
                      <SelectItem key={dept} value={dept}>
                        {departmentLabels[dept]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger aria-label="Filter category">
                    <SelectValue placeholder="All categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All categories</SelectItem>
                    {categories.map((cat) => (
                      <SelectItem key={cat} value={cat}>
                        {categoryLabels[cat]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading expenses...</p>
              ) : filteredExpenses.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {expenses.length === 0 ? "No operating expenses recorded." : "No operating expenses match the selected filters."}
                </p>
              ) : (
                <div
                  className="vertical-scroll-panel max-h-[min(46dvh,22rem)] rounded-md border"
                  aria-label="Expense register list"
                >
                  <table className="w-full min-w-[1040px] text-sm">
                    <thead className="sticky top-0 z-10 bg-background/95 shadow-[0_1px_0_0_hsl(var(--border))] backdrop-blur">
                      <tr className="border-b text-left">
                        <th className="whitespace-nowrap p-3">Expense &amp; Ticket</th>
                        <th className="whitespace-nowrap p-3">Category / Method</th>
                        <th className="whitespace-nowrap p-3">Department</th>
                        <th className="whitespace-nowrap p-3">Amount</th>
                        <th className="whitespace-nowrap p-3">Proof</th>
                        <th className="whitespace-nowrap p-3">Status &amp; Audit</th>
                        <th className="whitespace-nowrap p-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredExpenses.map((expense) => {
                        const isSelfRequested = Boolean(user?.id && expense.requested_by === user.id);
                        const isBusy = processingId === expense.id;
                        const canWithdraw =
                          expense.status === "submitted" &&
                          !readOnlyOversight &&
                          (isSelfRequested || user?.role === "admin");

                        return (
                          <tr className="border-b last:border-0" key={expense.id}>
                            <td className="p-3 align-top">
                              <p className="font-medium">{expense.title}</p>
                              <p className="text-xs text-muted-foreground">
                                {expense.vendor || "No vendor"} · {expense.expense_date}
                                {expense.requester_name ? ` · Req: ${expense.requester_name}` : ""}
                              </p>
                              {expense.description && (
                                <p className="mt-0.5 max-w-xs truncate text-xs text-muted-foreground" title={expense.description}>
                                  {expense.description}
                                </p>
                              )}
                              {expense.ticket_number && (
                                <Badge variant="outline" className="mt-1 text-[11px]">
                                  {expense.ticket_number}
                                  {expense.ticket_verifier_name ? ` · Verified by ${expense.ticket_verifier_name}` : ""}
                                </Badge>
                              )}
                            </td>
                            <td className="p-3 align-top capitalize">
                              <p>{categoryLabels[expense.category] || expense.category}</p>
                              <p className="text-xs text-muted-foreground">{(expense.payment_method || "cash").replace("_", " ")}</p>
                            </td>
                            <td className="whitespace-nowrap p-3 align-top capitalize">
                              {departmentLabels[expense.department] || expense.department}
                            </td>
                            <td className="p-3 align-top font-medium whitespace-nowrap">GHS {Number(expense.amount).toFixed(2)}</td>
                            <td className="whitespace-nowrap p-3 align-top text-xs">
                              <div className="flex flex-col gap-1">
                                {expense.receipt_url && (
                                  <a href={expense.receipt_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-emerald-700 underline">
                                    <Paperclip className="h-3 w-3 shrink-0" /> Receipt
                                  </a>
                                )}
                                {expense.quote_url && (
                                  <a href={expense.quote_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-orange-700 underline">
                                    <Paperclip className="h-3 w-3 shrink-0" /> Quote
                                  </a>
                                )}
                                {!expense.receipt_url && !expense.quote_url && (
                                  <span className="text-muted-foreground">None</span>
                                )}
                              </div>
                            </td>
                            <td className="p-3 align-top">
                              <div className="space-y-1">
                                <Badge
                                  variant={
                                    expense.status === "paid"
                                      ? "default"
                                      : expense.status === "rejected" || expense.status === "cancelled"
                                        ? "destructive"
                                        : "secondary"
                                  }
                                >
                                  {expense.status === "rejected" ? "denied" : expense.status}
                                </Badge>
                                {expense.approver_name && (
                                  <p className="text-[11px] text-muted-foreground">
                                    {expense.status === "rejected" ? "Denied" : "Approved"} by {expense.approver_name}
                                  </p>
                                )}
                                {expense.payer_name && (
                                  <p className="text-[11px] text-muted-foreground">Paid by {expense.payer_name}</p>
                                )}
                                {expense.rejection_reason && (
                                  <p className="max-w-xs text-[11px] text-red-700 dark:text-red-300">
                                    Note: {expense.rejection_reason}
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className="p-3 align-top">
                              <div className="flex flex-wrap items-center gap-2">
                                {!readOnlyOversight && expense.status === "submitted" && (
                                  <>
                                    {isSelfRequested && user?.role !== "admin" ? (
                                      <Badge variant="outline" className="text-[11px]">
                                        2nd reviewer needed to Approve
                                      </Badge>
                                    ) : (
                                      <>
                                        {isSelfRequested && user?.role === "admin" && (
                                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[11px] text-amber-900">
                                            {hasActiveFinanceUser ? "Admin override" : "Admin solo authority"}
                                          </Badge>
                                        )}
                                        <Button
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() =>
                                            void updateStatus(
                                              expense,
                                              "approved",
                                              isSelfRequested && user?.role === "admin"
                                                ? hasActiveFinanceUser
                                                  ? "Admin self-approval override"
                                                  : "Approved under solo Admin authority"
                                                : "",
                                              Boolean(isSelfRequested && user?.role === "admin"),
                                            )
                                          }
                                        >
                                          <CheckCircle2 data-icon="inline-start" />{" "}
                                          {isSelfRequested && user?.role === "admin" && hasActiveFinanceUser ? "Approve (Override)" : "Approve"}
                                        </Button>
                                      </>
                                    )}
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isBusy}
                                      onClick={() => {
                                        setDecisionNote("");
                                        setDecisionDialog({ expense, action: "rejected" });
                                      }}
                                    >
                                      <XCircle data-icon="inline-start" /> Deny
                                    </Button>
                                    {canWithdraw && (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        disabled={isBusy}
                                        onClick={() => {
                                          setDecisionNote("");
                                          setDecisionDialog({ expense, action: "cancelled" });
                                        }}
                                      >
                                        <Ban data-icon="inline-start" /> Withdraw
                                      </Button>
                                    )}
                                  </>
                                )}
                                {!readOnlyOversight && expense.status === "approved" && (
                                  <>
                                    {isSelfRequested && user?.role !== "admin" ? (
                                      <Badge variant="outline" className="text-[11px]">
                                        2nd reviewer needed to Pay
                                      </Badge>
                                    ) : expense.category === "maintenance" && Number(expense.amount) > 100 && !expense.receipt_url ? (
                                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2.5 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100">
                                        <Paperclip className="h-3.5 w-3.5" />
                                        Upload Receipt &amp; Pay
                                        <input
                                          type="file"
                                          accept="image/jpeg,image/png,image/webp,application/pdf"
                                          className="hidden"
                                          disabled={uploading || isBusy}
                                          onChange={(e) => {
                                            const f = e.target.files?.[0];
                                            if (f) void uploadAndPayWithReceipt(expense, f);
                                          }}
                                        />
                                      </label>
                                    ) : (
                                      <>
                                        {isSelfRequested && user?.role === "admin" && (
                                          <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[11px] text-amber-900">
                                            {hasActiveFinanceUser ? "Admin override" : "Admin solo authority"}
                                          </Badge>
                                        )}
                                        <Button
                                          size="sm"
                                          disabled={isBusy}
                                          onClick={() =>
                                            void updateStatus(
                                              expense,
                                              "paid",
                                              isSelfRequested && user?.role === "admin"
                                                ? hasActiveFinanceUser
                                                  ? "Admin self-payout override"
                                                  : "Paid under solo Admin authority"
                                                : "",
                                              Boolean(isSelfRequested && user?.role === "admin"),
                                            )
                                          }
                                        >
                                          <CheckCircle2 data-icon="inline-start" />{" "}
                                          {isSelfRequested && user?.role === "admin" && hasActiveFinanceUser ? "Mark paid (Override)" : "Mark paid"}
                                        </Button>
                                      </>
                                    )}
                                  </>
                                )}
                                {(expense.approval_history?.length ?? 0) > 0 && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setHistoryExpense(expense)}
                                    title="View approval audit log"
                                  >
                                    <History className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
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
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Clock3 className="size-4" /> Every submission, approval, denial, withdrawal, and payment is recorded in the audit history.
          </p>
        </div>

        <Dialog open={Boolean(decisionDialog)} onOpenChange={(open) => { if (!open) setDecisionDialog(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {decisionDialog?.action === "rejected" ? "Deny Operating Expense" : "Withdraw Submitted Expense"}
              </DialogTitle>
              <DialogDescription>
                {decisionDialog
                  ? `${decisionDialog.expense.title} — GHS ${Number(decisionDialog.expense.amount).toFixed(2)}`
                  : ""}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <Label htmlFor="decision-note">
                {decisionDialog?.action === "rejected" ? "Reason for denial *" : "Reason for withdrawal (optional)"}
              </Label>
              <Textarea
                id="decision-note"
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder={
                  decisionDialog?.action === "rejected"
                    ? "Explain why this expense is denied (e.g. duplicate claim, missing authorization, over budget)"
                    : "e.g. Duplicate submission or entered incorrect amount"
                }
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDecisionDialog(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={
                  !decisionDialog ||
                  processingId === decisionDialog.expense.id ||
                  (decisionDialog.action === "rejected" && decisionNote.trim().length < 3)
                }
                onClick={() => {
                  if (decisionDialog) {
                    void updateStatus(decisionDialog.expense, decisionDialog.action, decisionNote.trim());
                  }
                }}
              >
                {decisionDialog?.action === "rejected" ? "Confirm Denial" : "Confirm Withdrawal"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={Boolean(historyExpense)} onOpenChange={(open) => { if (!open) setHistoryExpense(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Expense Approval Timeline</DialogTitle>
              <DialogDescription>{historyExpense?.title}</DialogDescription>
            </DialogHeader>
            <div className="max-h-72 space-y-2 overflow-y-auto py-2 text-sm">
              {(historyExpense?.approval_history ?? []).map((entry) => (
                <div key={entry.id} className="rounded-lg border p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline" className="capitalize">{entry.action}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-1 text-xs font-medium">
                    Actor: {entry.actorName || "Staff"} {entry.actorRole ? `(${entry.actorRole})` : ""}
                  </p>
                  {entry.note && <p className="mt-0.5 text-xs text-muted-foreground">{entry.note}</p>}
                </div>
              ))}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setHistoryExpense(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </RoleGuard>
  );
}
