"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Paperclip,
  Plus,
  RefreshCw,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

type Expense = {
  id: string;
  title: string;
  category: string;
  department: string;
  vendor?: string;
  description?: string;
  amount: number | string;
  currency: string;
  expense_date: string;
  payment_method?: string;
  status: string;
  requester_name?: string;
  approver_name?: string;
  payer_name?: string;
  maintenance_ticket_id?: string | null;
  ticket_number?: string | null;
  ticket_status?: string | null;
  ticket_verifier_name?: string | null;
  quote_url?: string | null;
  receipt_url?: string | null;
  repair_stage?: string | null;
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

export default function ExpensesPage() {
  const { user } = useAuth();
  const canOpenOperations = hasPermission(user?.role, "operations");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [tickets, setTickets] = useState<TicketOption[]>([]);
  const [auditFlags, setAuditFlags] = useState<AuditFlag[]>([]);
  const [actingAuthority, setActingAuthority] = useState(false);
  const [readOnlyOversight, setReadOnlyOversight] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [formOpen, setFormOpen] = useState(false);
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
    }),
    [expenses],
  );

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
        setMessage(data?.error || "Attachment upload failed");
        return;
      }
      setForm((prev) => ({ ...prev, [target]: data.url }));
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
    setMessage(response.ok ? "Expense submitted for approval." : data.error || "Unable to submit expense");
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

  const updateStatus = async (expense: Expense, status: string) => {
    const note = status === "rejected" ? window.prompt("Reason for rejection") || "Rejected by finance" : "";
    let receiptUrl: string | undefined;
    if (
      status === "paid" &&
      expense.category === "maintenance" &&
      Number(expense.amount) > 100 &&
      !expense.receipt_url
    ) {
      setMessage(
        `Expense "${expense.title}" requires a final receipt before paying. Use the receipt upload button on the row or submit with a receipt.`,
      );
      return;
    }
    const response = await fetch("/api/expenses", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: expense.id, status, note, receiptUrl }),
    });
    const data = await response.json();
    setMessage(response.ok ? `Expense ${status}.` : data.error || "Unable to update expense");
    if (response.ok) await load();
  };

  const uploadAndPayWithReceipt = async (expense: Expense, file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", "receipt");
      const up = await fetch("/api/maintenance/evidence", { method: "POST", body: fd });
      const upData = await up.json().catch(() => null);
      if (!up.ok) {
        setMessage(upData?.error || "Receipt upload failed");
        return;
      }
      const response = await fetch("/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: expense.id, status: "paid", receiptUrl: upData.url }),
      });
      const data = await response.json();
      setMessage(response.ok ? "Receipt attached and expense marked paid." : data.error || "Unable to pay expense");
      if (response.ok) await load();
    } finally {
      setUploading(false);
    }
  };

  return (
    <RoleGuard section="finance">
      <main className="min-h-screen bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 text-foreground dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
        <header className="sticky top-0 z-20 flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-orange-200 bg-white/80 px-3 py-3 backdrop-blur-md dark:border-orange-700 dark:bg-gray-900/80 sm:px-4 md:px-6">
          <div className="flex items-center gap-2 sm:gap-3">
            <Button asChild variant="outline" size="icon" className="rounded-xl border-orange-200 bg-white/80 dark:border-orange-700 dark:bg-gray-800/80" aria-label="Back to dashboard">
              <Link href="/"><ArrowLeft className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" /></Link>
            </Button>
            <LogoDisplay size="sm" />
            <div>
              <p className="text-xs font-medium text-primary">
                Finance workspace {actingAuthority ? "· General Manager Acting Finance" : readOnlyOversight ? "· General Manager Oversight (Read-Only)" : ""}
              </p>
              <h1 className="text-lg font-bold tracking-tight text-balance sm:text-2xl">Operating expenses</h1>
            </div>
          </div>
          <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
            {canOpenOperations ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/operations"><Wrench data-icon="inline-start" /> Operations</Link>
              </Button>
            ) : (
              <Button asChild variant="outline" size="sm">
                <Link href="/finance">Finance Desk</Link>
              </Button>
            )}
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RefreshCw data-icon="inline-start" /> Refresh
            </Button>
            <Button onClick={() => setFormOpen((open) => !open)} disabled={readOnlyOversight}>
              <Plus data-icon="inline-start" /> New expense
            </Button>
          </div>
        </header>

        <div className="mx-auto flex max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
          {readOnlyOversight && (
            <Alert className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
              <AlertTitle>General Manager Read-Only Oversight</AlertTitle>
              <AlertDescription>
                An active Finance Manager handles expense approvals and payouts. You can inspect all expense entries, maintenance fraud alerts, and receipts here.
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

          <section className="grid gap-4 sm:grid-cols-3">
            <Card><CardHeader><CardTitle className="text-sm">Awaiting approval</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">GHS {totals.submitted.toFixed(2)}</p></CardContent></Card>
            <Card><CardHeader><CardTitle className="text-sm">Approved to pay</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">GHS {totals.approved.toFixed(2)}</p></CardContent></Card>
            <Card><CardHeader><CardTitle className="text-sm">Paid expenses</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">GHS {totals.paid.toFixed(2)}</p></CardContent></Card>
          </section>

          {formOpen && (
            <Card>
              <CardHeader>
                <CardTitle>Submit an expenditure</CardTitle>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Record a hotel, restaurant, or shared business cost. Maintenance &amp; repair expenses require an open Maintenance Ticket, vendor payee, and proof over GHS 100.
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
                    <Label htmlFor="expense-receipt">Quote / Receipt Attachment (JPG, PNG, PDF)</Label>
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
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><CircleDollarSign className="text-primary" /> Expense register</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading expenses...</p>
              ) : expenses.length === 0 ? (
                <p className="text-sm text-muted-foreground">No operating expenses recorded.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[950px] text-sm">
                    <thead>
                      <tr className="border-b text-left">
                        <th className="p-3">Expense &amp; Ticket</th>
                        <th className="p-3">Category / Method</th>
                        <th className="p-3">Department</th>
                        <th className="p-3">Amount</th>
                        <th className="p-3">Proof</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenses.map((expense) => (
                        <tr className="border-b last:border-0" key={expense.id}>
                          <td className="p-3">
                            <p className="font-medium">{expense.title}</p>
                            <p className="text-xs text-muted-foreground">
                              {expense.vendor || "No vendor"} · {expense.expense_date}
                              {expense.requester_name ? ` · Req: ${expense.requester_name}` : ""}
                            </p>
                            {expense.ticket_number && (
                              <Badge variant="outline" className="mt-1 text-[11px]">
                                {expense.ticket_number}
                                {expense.ticket_verifier_name ? ` · Verified by ${expense.ticket_verifier_name}` : ""}
                              </Badge>
                            )}
                          </td>
                          <td className="p-3 capitalize">
                            <p>{expense.category}</p>
                            <p className="text-xs text-muted-foreground">{(expense.payment_method || "cash").replace("_", " ")}</p>
                          </td>
                          <td className="p-3 capitalize">{expense.department}</td>
                          <td className="p-3 font-medium">GHS {Number(expense.amount).toFixed(2)}</td>
                          <td className="p-3 text-xs">
                            {expense.receipt_url ? (
                              <a href={expense.receipt_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-emerald-700 underline">
                                <Paperclip className="h-3 w-3" /> Receipt
                              </a>
                            ) : expense.quote_url ? (
                              <a href={expense.quote_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-orange-700 underline">
                                <Paperclip className="h-3 w-3" /> Quote
                              </a>
                            ) : (
                              <span className="text-muted-foreground">None</span>
                            )}
                          </td>
                          <td className="p-3">
                            <Badge variant={expense.status === "paid" ? "default" : expense.status === "rejected" ? "destructive" : "secondary"}>
                              {expense.status}
                            </Badge>
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap gap-2">
                              {!readOnlyOversight && expense.status === "submitted" && (
                                <>
                                  <Button size="sm" onClick={() => void updateStatus(expense, "approved")}>
                                    <CheckCircle2 data-icon="inline-start" /> Approve
                                  </Button>
                                  <Button size="sm" variant="outline" onClick={() => void updateStatus(expense, "rejected")}>
                                    <XCircle data-icon="inline-start" /> Reject
                                  </Button>
                                </>
                              )}
                              {!readOnlyOversight && expense.status === "approved" && (
                                <>
                                  {expense.category === "maintenance" && Number(expense.amount) > 100 && !expense.receipt_url ? (
                                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-orange-300 bg-orange-50 px-2.5 py-1.5 text-xs font-medium text-orange-900 hover:bg-orange-100">
                                      <Paperclip className="h-3.5 w-3.5" />
                                      Upload Receipt &amp; Pay
                                      <input
                                        type="file"
                                        accept="image/jpeg,image/png,image/webp,application/pdf"
                                        className="hidden"
                                        disabled={uploading}
                                        onChange={(e) => {
                                          const f = e.target.files?.[0];
                                          if (f) void uploadAndPayWithReceipt(expense, f);
                                        }}
                                      />
                                    </label>
                                  ) : (
                                    <Button size="sm" onClick={() => void updateStatus(expense, "paid")}>
                                      <CheckCircle2 data-icon="inline-start" /> Mark paid
                                    </Button>
                                  )}
                                </>
                              )}
                              {expense.status === "paid" && <span className="text-xs text-muted-foreground">Payment recorded</span>}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Clock3 className="size-4" /> Every submission, approval, rejection, and payment is recorded in the audit history.
          </p>
        </div>
      </main>
    </RoleGuard>
  );
}
