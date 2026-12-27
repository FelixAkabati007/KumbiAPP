"use client";

import { useEffect, useMemo, useState } from "react";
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
import { AlertCircle, Award, Calculator, CheckCircle2, Printer, RefreshCw, Users } from "lucide-react";

type Staff = { id: string; first_name: string; last_name: string; position?: string };
type ApprovedRewardItem = {
  id: string;
  staff_profile_id: string;
  staff_name: string;
  reward_title: string;
  points_cost: string | number;
  monetary_value_ghs: string | number;
};
type Profile = {
  id: string;
  staff_profile_id: string;
  first_name: string;
  last_name: string;
  pay_frequency: string;
  base_amount: string;
  allowances: string;
  default_deductions: string;
  effective_from: string;
};
type RecordItem = {
  id: string;
  first_name: string;
  last_name: string;
  pay_period_start: string;
  pay_period_end: string;
  gross_amount: string;
  deductions: string;
  net_amount: string;
  status: string;
  compensation_snapshot?: { rewardBonus?: number; rewardClaimIds?: string[] } | null;
};

const money = (value: string | number) => `GHS ${Number(value || 0).toFixed(2)}`;

const PAYROLL_NEXT_STATES: Record<string, string[]> = {
  draft: ["submitted"],
  submitted: ["approved", "rejected"],
  approved: ["processed"],
  processed: ["paid"],
  rejected: ["submitted"],
  paid: [],
};

/**
 * Estimates standard Ghana employee statutory deductions:
 * - Employee SSNIT (Tier 1 & 2): 5.5% of basic salary
 * - Progressive monthly PAYE estimate on taxable earnings (gross - SSNIT)
 */
export function computeGhanaMonthlyStatutoryDeductions(baseAmount: number, allowances: number) {
  const safeBase = Math.max(0, Number(baseAmount) || 0);
  const safeAllow = Math.max(0, Number(allowances) || 0);
  const ssnitEmployee = Number((safeBase * 0.055).toFixed(2));
  const taxable = Math.max(0, safeBase + safeAllow - ssnitEmployee);

  // Ghana GRA monthly PAYE graduated bands (GHS)
  const bands: Array<{ limit: number; rate: number }> = [
    { limit: 490, rate: 0 },
    { limit: 110, rate: 0.05 },
    { limit: 130, rate: 0.1 },
    { limit: 3166.67, rate: 0.175 },
    { limit: 16000, rate: 0.25 },
    { limit: 30520, rate: 0.3 },
    { limit: Number.POSITIVE_INFINITY, rate: 0.35 },
  ];

  let remaining = taxable;
  let paye = 0;
  for (const band of bands) {
    if (remaining <= 0) break;
    const slice = Math.min(remaining, band.limit);
    paye += slice * band.rate;
    remaining -= slice;
  }
  paye = Number(paye.toFixed(2));
  const totalDeductions = Number((ssnitEmployee + paye).toFixed(2));
  const estimatedNet = Math.max(0, Number((safeBase + safeAllow - totalDeductions).toFixed(2)));
  return { ssnitEmployee, paye, totalDeductions, estimatedNet };
}

export function PayrollDesk() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [records, setRecords] = useState<RecordItem[]>([]);
  const [approvedRewards, setApprovedRewards] = useState<ApprovedRewardItem[]>([]);
  const [includeApprovedRewards, setIncludeApprovedRewards] = useState(true);
  const [attachingRewards, setAttachingRewards] = useState(false);
  const [period, setPeriod] = useState({
    start: new Date().toISOString().slice(0, 8) + "01",
    end: new Date().toISOString().slice(0, 10),
  });
  const [form, setForm] = useState({
    staffProfileId: "",
    payFrequency: "monthly",
    baseAmount: "",
    allowances: "0",
    defaultDeductions: "0",
    effectiveFrom: new Date().toISOString().slice(0, 10),
  });
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [readOnlyOversight, setReadOnlyOversight] = useState(false);
  const [payslipRecord, setPayslipRecord] = useState<RecordItem | null>(null);

  const statutoryPreview = useMemo(
    () =>
      computeGhanaMonthlyStatutoryDeductions(
        Number(form.baseAmount) || 0,
        Number(form.allowances) || 0,
      ),
    [form.baseAmount, form.allowances],
  );

  const load = async () => {
    try {
      const response = await fetch("/api/payroll", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Unable to load payroll data.");
      setProfiles(data.profiles ?? []);
      setRecords(data.records ?? []);
      setStaff(data.staff ?? []);
      setApprovedRewards(data.approvedRewards ?? []);
      setReadOnlyOversight(Boolean(data.readOnlyOversight));
    } catch (error) {
      setMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Unable to load payroll data.",
      });
    }
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    const response = await fetch("/api/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "profile",
        ...form,
        baseAmount: Number(form.baseAmount),
        allowances: Number(form.allowances),
        defaultDeductions: Number(form.defaultDeductions),
      }),
    });
    const data = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setMessage({ kind: "error", text: data.error ?? "Unable to save compensation profile." });
      return;
    }
    setMessage({
      kind: "success",
      text: "Compensation profile saved. The previous active version was preserved.",
    });
    setForm((current) => ({ ...current, baseAmount: "", allowances: "0", defaultDeductions: "0" }));
    void load();
  };

  const generate = async () => {
    setGenerating(true);
    setMessage(null);
    const response = await fetch("/api/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "generate",
        payPeriodStart: period.start,
        payPeriodEnd: period.end,
        includeApprovedRewards,
      }),
    });
    const data = await response.json().catch(() => ({}));
    setGenerating(false);
    setMessage(
      response.ok
        ? {
            kind: "success",
            text: `${data.created ?? 0} draft payroll record(s) prepared${Number(data.rewardsAttached ?? 0) > 0 ? ` (${data.rewardsAttached} approved reward bonus(es) totaling GHS ${Number(data.rewardsTotalAmount ?? 0).toFixed(2)} included)` : ""}. Existing periods were not duplicated.`,
          }
        : { kind: "error", text: data.error ?? "Unable to prepare payroll." },
    );
    if (response.ok) void load();
  };

  const attachApprovedRewardsToDrafts = async () => {
    setAttachingRewards(true);
    setMessage(null);
    const response = await fetch("/api/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "attach_rewards" }),
    });
    const data = await response.json().catch(() => ({}));
    setAttachingRewards(false);
    setMessage(
      response.ok
        ? {
            kind: "success",
            text:
              Number(data.attached ?? 0) > 0
                ? `Attached ${data.attached} approved staff reward bonus(es) (GHS ${Number(data.totalAmount ?? 0).toFixed(2)}) to draft payroll records.`
                : "No matching draft payroll records found for the queued staff reward bonuses.",
          }
        : { kind: "error", text: data.error ?? "Unable to attach approved rewards." },
    );
    if (response.ok) void load();
  };

  const updateStatus = async (id: string, status: string) => {
    setMessage(null);
    const response = await fetch("/api/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "status", id, status }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      setMessage({
        kind: "error",
        text: data.error ?? "Unable to update payroll status.",
      });
      return;
    }
    setMessage({ kind: "success", text: `Payroll marked ${status}.` });
    void load();
  };

  const monthlyTotal = useMemo(
    () =>
      profiles.reduce(
        (sum, item) =>
          sum + Math.max(0, Number(item.base_amount) + Number(item.allowances) - Number(item.default_deductions)),
        0,
      ),
    [profiles],
  );

  return (
    <Card className="min-w-0 overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
      <CardHeader className="rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 p-4 sm:p-6 dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
        <CardTitle className="flex items-center gap-2">
          <Users className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />
          Payroll &amp; compensation
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Manage recurring profiles with Ghana SSNIT/PAYE calculations, prepare draft payroll runs, enforce four-eyes approvals, and print payslips.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        {readOnlyOversight && (
          <Alert className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
            <AlertTitle>General Manager Read-Only Oversight</AlertTitle>
            <AlertDescription>
              An active Finance Manager handles compensation changes and payroll payouts. You can inspect active profiles and payroll status here.
            </AlertDescription>
          </Alert>
        )}

        {message && (
          <Alert variant={message.kind === "error" ? "destructive" : "default"}>
            <div>
              {message.kind === "error" ? (
                <AlertCircle className="h-4 w-4" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
            </div>
            <AlertTitle>
              {message.kind === "error" ? "Payroll action failed" : "Payroll updated"}
            </AlertTitle>
            <AlertDescription>{message.text}</AlertDescription>
          </Alert>
        )}

        {!readOnlyOversight && (
          <form onSubmit={save} className="grid gap-4 rounded-lg border bg-muted/20 p-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-2">
              <Label>Staff member</Label>
              <Select
                value={form.staffProfileId}
                onValueChange={(value) => setForm((current) => ({ ...current, staffProfileId: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select staff" />
                </SelectTrigger>
                <SelectContent>
                  {staff.map((person) => (
                    <SelectItem key={person.id} value={person.id}>
                      {person.first_name} {person.last_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Pay frequency</Label>
              <Select
                value={form.payFrequency}
                onValueChange={(value) => setForm((current) => ({ ...current, payFrequency: value }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="biweekly">Biweekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Effective from</Label>
              <Input
                type="date"
                value={form.effectiveFrom}
                onChange={(event) => setForm((current) => ({ ...current, effectiveFrom: event.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Base amount (GHS)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.baseAmount}
                onChange={(event) => setForm((current) => ({ ...current, baseAmount: event.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Allowances (GHS)</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.allowances}
                onChange={(event) => setForm((current) => ({ ...current, allowances: event.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>Default deductions (GHS)</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs text-primary"
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      defaultDeductions: String(statutoryPreview.totalDeductions),
                    }))
                  }
                >
                  <Calculator className="mr-1 h-3 w-3" />
                  Apply SSNIT+PAYE
                </Button>
              </div>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.defaultDeductions}
                onChange={(event) => setForm((current) => ({ ...current, defaultDeductions: event.target.value }))}
              />
              {Number(form.baseAmount || 0) > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  SSNIT (5.5%): GHS {statutoryPreview.ssnitEmployee.toFixed(2)} · Est. PAYE: GHS{" "}
                  {statutoryPreview.paye.toFixed(2)} · Net: GHS {statutoryPreview.estimatedNet.toFixed(2)}
                </p>
              )}
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <Button type="submit" disabled={saving || !form.staffProfileId}>
                {saving ? "Saving..." : "Save compensation profile"}
              </Button>
            </div>
          </form>
        )}

        <section className="space-y-3" aria-labelledby="profiles-heading">
          <div className="flex items-center justify-between">
            <div>
              <h3 id="profiles-heading" className="font-semibold">
                Active compensation profiles
              </h3>
              <p className="text-sm text-muted-foreground">
                Estimated recurring net pay: {money(monthlyTotal)}
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-2 h-4 w-4" /> Refresh
            </Button>
          </div>
          <div
            className="vertical-scroll-panel max-h-[min(46dvh,28rem)] rounded-lg border"
            aria-label="Staff compensation profiles list"
          >
            <table className="w-full min-w-[720px] text-sm">
              <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur">
                <tr className="text-left">
                  <th className="p-3">Staff</th>
                  <th className="p-3">Frequency</th>
                  <th className="p-3">Base</th>
                  <th className="p-3">Allowances</th>
                  <th className="p-3">Deductions</th>
                  <th className="p-3">Est. net</th>
                  <th className="p-3">Effective</th>
                </tr>
              </thead>
              <tbody>
                {profiles.length ? (
                  profiles.map((item) => (
                    <tr key={item.id} className="border-t">
                      <td className="p-3 font-medium">
                        {item.first_name} {item.last_name}
                      </td>
                      <td className="p-3 capitalize">{item.pay_frequency}</td>
                      <td className="p-3">{money(item.base_amount)}</td>
                      <td className="p-3">{money(item.allowances)}</td>
                      <td className="p-3">{money(item.default_deductions)}</td>
                      <td className="p-3">
                        {money(
                          Math.max(
                            0,
                            Number(item.base_amount) + Number(item.allowances) - Number(item.default_deductions),
                          ),
                        )}
                      </td>
                      <td className="p-3">{item.effective_from}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={7}>
                      No active compensation profiles yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {approvedRewards.length > 0 && (
          <Alert className="border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30">
            <Award className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            <AlertTitle className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {approvedRewards.length} Approved Staff Reward Bonus{approvedRewards.length > 1 ? "es" : ""} Ready for Payroll
              </span>
              {!readOnlyOversight && records.some((r) => r.status === "draft") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={attachingRewards}
                  onClick={() => void attachApprovedRewardsToDrafts()}
                >
                  {attachingRewards ? "Attaching..." : "Attach to Draft Records"}
                </Button>
              )}
            </AlertTitle>
            <AlertDescription className="mt-1 text-xs">
              {approvedRewards
                .map(
                  (r) =>
                    `${r.staff_name}: ${r.reward_title} (+GHS ${Number(r.monetary_value_ghs).toFixed(2)})`,
                )
                .join(" · ")}
            </AlertDescription>
          </Alert>
        )}

        {!readOnlyOversight && (
          <section className="space-y-3" aria-labelledby="prepare-payroll-heading">
            <div>
              <h3 id="prepare-payroll-heading" className="font-semibold">
                Prepare payroll period
              </h3>
              <p className="text-sm text-muted-foreground">
                Creates draft records from active profiles without duplicating an existing period.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={includeApprovedRewards}
                onChange={(e) => setIncludeApprovedRewards(e.target.checked)}
                className="h-4 w-4 rounded border"
              />
              <span>
                Automatically include queued approved staff reward bonuses ({approvedRewards.length} waiting · GHS{" "}
                {approvedRewards.reduce((s, r) => s + Number(r.monetary_value_ghs || 0), 0).toFixed(2)})
              </span>
            </label>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="space-y-2">
                <Label>Period start</Label>
                <Input
                  type="date"
                  value={period.start}
                  onChange={(event) => setPeriod((current) => ({ ...current, start: event.target.value }))}
                />
              </div>
              <div className="space-y-2">
                <Label>Period end</Label>
                <Input
                  type="date"
                  value={period.end}
                  onChange={(event) => setPeriod((current) => ({ ...current, end: event.target.value }))}
                />
              </div>
              <Button onClick={() => void generate()} disabled={generating || !profiles.length}>
                {generating ? "Preparing..." : "Prepare draft payroll"}
              </Button>
            </div>
          </section>
        )}

        <section className="space-y-3" aria-labelledby="records-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="records-heading" className="font-semibold">
              Payroll records
            </h3>
            <Badge variant="outline" className="text-xs font-normal">
              Four-eyes rule: Draft creator submits; Admin/GM approves &amp; authorizes payout
            </Badge>
          </div>
          <div
            className="vertical-scroll-panel max-h-[min(48dvh,30rem)] rounded-lg border"
            aria-label="Payroll records list"
          >
            <table className="w-full min-w-[780px] text-sm">
              <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur">
                <tr className="text-left">
                  <th className="p-3">Staff</th>
                  <th className="p-3">Period</th>
                  <th className="p-3">Gross</th>
                  <th className="p-3">Deductions</th>
                  <th className="p-3">Net</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Payslip</th>
                </tr>
              </thead>
              <tbody>
                {records.length ? (
                  records.map((item) => {
                    const nextOptions = PAYROLL_NEXT_STATES[item.status] ?? [];
                    return (
                      <tr key={item.id} className="border-t">
                        <td className="p-3 font-medium">
                          {item.first_name} {item.last_name}
                        </td>
                        <td className="p-3">
                          {item.pay_period_start} – {item.pay_period_end}
                        </td>
                        <td className="p-3">
                          <div>{money(item.gross_amount)}</div>
                          {Number(item.compensation_snapshot?.rewardBonus ?? 0) > 0 && (
                            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                              Incl. +{money(item.compensation_snapshot?.rewardBonus ?? 0)} reward bonus
                            </span>
                          )}
                        </td>
                        <td className="p-3">{money(item.deductions)}</td>
                        <td className="p-3">{money(item.net_amount)}</td>
                        <td className="p-3 capitalize">{item.status}</td>
                        <td className="p-3">
                          {nextOptions.length > 0 ? (
                            <Select
                              disabled={readOnlyOversight}
                              value={item.status}
                              onValueChange={(value) => {
                                if (value !== item.status) void updateStatus(item.id, value);
                              }}
                            >
                              <SelectTrigger className="w-[140px]">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={item.status} disabled>
                                  {item.status}
                                </SelectItem>
                                {nextOptions.map((next) => (
                                  <SelectItem key={next} value={next}>
                                    → {next}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Badge variant="default" className="capitalize">
                              {item.status}
                            </Badge>
                          )}
                        </td>
                        <td className="p-3">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setPayslipRecord(item)}
                          >
                            <Printer className="mr-1 h-3.5 w-3.5" />
                            Payslip
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td className="p-4 text-muted-foreground" colSpan={8}>
                      No payroll records prepared yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <Dialog open={Boolean(payslipRecord)} onOpenChange={(open) => { if (!open) setPayslipRecord(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Employee Payslip Summary</DialogTitle>
              <DialogDescription>
                Official Kumbisaly Heritage payroll disbursement statement
              </DialogDescription>
            </DialogHeader>
            {payslipRecord && (
              <div className="space-y-3 rounded-xl border p-4 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Staff Member</span>
                  <span className="font-semibold">
                    {payslipRecord.first_name} {payslipRecord.last_name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pay Period</span>
                  <span>
                    {payslipRecord.pay_period_start} – {payslipRecord.pay_period_end}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Gross Earnings</span>
                  <span>{money(payslipRecord.gross_amount)}</span>
                </div>
                {Number(payslipRecord.compensation_snapshot?.rewardBonus ?? 0) > 0 && (
                  <div className="flex justify-between text-xs text-emerald-700 dark:text-emerald-300">
                    <span>Approved Performance Reward Bonus</span>
                    <span>+ {money(payslipRecord.compensation_snapshot?.rewardBonus ?? 0)}</span>
                  </div>
                )}
                <div className="flex justify-between text-destructive">
                  <span>Statutory / Deductions</span>
                  <span>- {money(payslipRecord.deductions)}</span>
                </div>
                <div className="flex justify-between border-t pt-2 text-base font-bold">
                  <span>Net Payable</span>
                  <span>{money(payslipRecord.net_amount)}</span>
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Workflow Status</span>
                  <span className="capitalize">{payslipRecord.status}</span>
                </div>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setPayslipRecord(null)}>
                Close
              </Button>
              <Button onClick={() => window.print()}>
                <Printer className="mr-1.5 h-4 w-4" />
                Print Payslip
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
