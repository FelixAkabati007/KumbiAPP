"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Award, ArrowUpRight, CheckCircle2, Gift, Loader2, Users, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import {
  getAccraMonthStartKey,
  getAccraTodayKey,
  REWARD_STATUS_LABELS,
  REWARD_TYPE_LABELS,
} from "@/lib/performance-utils";

type PerformanceResponse = {
  summary?: {
    staff_count: number;
    total_points: string;
    available_points?: string;
    event_count: number;
  };
  staff?: Array<{
    staff_id: string;
    staff_name: string;
    department: string;
    points: string;
    available_points?: string;
  }>;
};

type RewardClaim = {
  id: string;
  staff_id: string;
  staff_name: string;
  department: string;
  reward_title: string;
  reward_type: string;
  points_cost: string | number;
  monetary_value_ghs: string | number;
  status: string;
  created_at: string;
};

export function StaffRewardsPanel() {
  const { toast } = useToast();
  const [data, setData] = useState<PerformanceResponse | null>(null);
  const [claims, setClaims] = useState<RewardClaim[]>([]);
  const [summaryCounts, setSummaryCounts] = useState({ pendingCount: 0, approvedPayrollCount: 0 });
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const from = getAccraMonthStartKey();
    const to = getAccraTodayKey();
    const [perfRes, rewardsRes] = await Promise.all([
      fetch(`/api/performance?from=${from}&to=${to}`, { cache: "no-store" }),
      fetch(`/api/performance/rewards`, { cache: "no-store" }),
    ]);
    if (perfRes.ok) {
      const perf = await perfRes.json().catch(() => null);
      if (perf) setData(perf);
    }
    if (rewardsRes.ok) {
      const rewards = await rewardsRes.json().catch(() => null);
      if (rewards) {
        setClaims(Array.isArray(rewards.claims) ? rewards.claims : []);
        setSummaryCounts({
          pendingCount: Number(rewards.summary?.pendingCount ?? 0),
          approvedPayrollCount: Number(rewards.summary?.approvedPayrollCount ?? 0),
        });
      }
    }
  }, []);

  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);

  const handleDecision = async (claimId: string, action: "approve" | "reject") => {
    setBusyClaimId(claimId);
    try {
      const res = await fetch("/api/performance/rewards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "decide",
          claimId,
          action,
          reason: action === "reject" ? "Declined during Finance reward review" : undefined,
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || "Unable to review reward claim");
      toast({
        title: action === "approve" ? "Reward approved" : "Reward rejected",
        description:
          action === "approve"
            ? "Cash bonus is now queued for Payroll disbursement."
            : "Claim rejected and points refunded to the staff ledger.",
      });
      await load();
    } catch (err) {
      toast({
        title: "Review action failed",
        description: err instanceof Error ? err.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setBusyClaimId(null);
    }
  };

  const summary = data?.summary;
  const topStaff = [...(data?.staff ?? [])].sort((a, b) => Number(b.points) - Number(a.points)).slice(0, 3);
  const activeQueue = claims.filter((c) => ["pending_manager", "approved_for_payroll"].includes(c.status));

  return (
    <Card className="overflow-hidden rounded-3xl border border-orange-200 bg-white/80 shadow-sm backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/75">
      <CardHeader className="flex flex-col gap-3 rounded-t-3xl bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-yellow-500/10 pb-3 sm:flex-row sm:items-start sm:justify-between dark:from-orange-400/10 dark:via-amber-400/10 dark:to-yellow-400/10">
        <div>
          <div className="flex items-center gap-2">
            <Award className="h-5 w-5 text-orange-600 dark:text-orange-400" aria-hidden="true" />
            <CardTitle>Staff Points &amp; Rewards</CardTitle>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Monitor this month&apos;s Accra incentive activity, approve reward claims, and route monetary bonuses to Payroll.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70 dark:hover:bg-orange-950/30"
          >
            <Link href="/payroll">
              Payroll integration <ArrowUpRight className="ml-1.5 h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
            </Link>
          </Button>
          <Button
            asChild
            variant="outline"
            size="sm"
            className="rounded-xl border-orange-200 bg-white/85 hover:bg-orange-50 dark:border-orange-700 dark:bg-gray-900/70 dark:hover:bg-orange-950/30"
          >
            <Link href="/performance">
              Open performance dashboard <ArrowUpRight className="ml-1.5 h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 pt-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/50">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Staff measured</p>
            <p className="mt-1 text-xl font-semibold">{summary?.staff_count ?? 0}</p>
          </div>
          <div className="rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/50">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Points this month</p>
            <p className="mt-1 text-xl font-semibold text-orange-700 dark:text-orange-300">{Number(summary?.total_points ?? 0).toLocaleString()}</p>
          </div>
          <div className="rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/50">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Pending approvals</p>
            <p className="mt-1 text-xl font-semibold text-amber-700 dark:text-amber-300">{summaryCounts.pendingCount}</p>
          </div>
          <div className="rounded-2xl border border-orange-200/80 bg-orange-50/40 p-3 dark:border-orange-800/60 dark:bg-gray-900/50">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">Queued for payroll</p>
            <p className="mt-1 text-xl font-semibold text-emerald-700 dark:text-emerald-300">{summaryCounts.approvedPayrollCount}</p>
          </div>
        </div>

        {topStaff.length > 0 ? (
          <div className="divide-y divide-orange-100 rounded-2xl border border-orange-200/80 bg-white/85 dark:divide-orange-900/40 dark:border-orange-800/60 dark:bg-gray-900/50">
            {topStaff.map((member, index) => (
              <div className="flex items-center justify-between gap-3 p-3" key={member.staff_id}>
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-r from-orange-500 to-amber-500 text-sm font-semibold text-white shadow-sm">
                    {index + 1}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{member.staff_name}</p>
                    <p className="truncate text-xs text-muted-foreground">{member.department}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {member.available_points !== undefined && (
                    <span className="text-xs text-muted-foreground">
                      Avail: {Number(member.available_points).toLocaleString()} pts
                    </span>
                  )}
                  <Badge
                    variant={Number(member.points) >= 0 ? "default" : "destructive"}
                    className={Number(member.points) >= 0 ? "border-0 bg-gradient-to-r from-orange-500 to-amber-500 text-white" : ""}
                  >
                    {Number(member.points).toLocaleString()} pts
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-2xl border border-dashed border-orange-200 p-4 text-sm text-muted-foreground dark:border-orange-800">
            <Users className="h-4 w-4" aria-hidden="true" />
            No verified points recorded this month.
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <Gift className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
              Reward Claims Queue
            </p>
            <span className="text-xs text-muted-foreground">{activeQueue.length} active</span>
          </div>
          {activeQueue.length > 0 ? (
            <div className="vertical-scroll-panel max-h-60 divide-y divide-orange-100 rounded-2xl border border-orange-200/80 bg-white/85 dark:divide-orange-900/40 dark:border-orange-800/60 dark:bg-gray-900/50">
              {activeQueue.map((claim) => (
                <div key={claim.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0 space-y-0.5">
                    <p className="truncate font-medium">
                      {claim.staff_name} · <span className="text-primary">{claim.reward_title}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {claim.department} · {REWARD_TYPE_LABELS[claim.reward_type] ?? claim.reward_type} ·{" "}
                      {Number(claim.points_cost)} pts
                      {Number(claim.monetary_value_ghs) > 0
                        ? ` · GHS ${Number(claim.monetary_value_ghs).toFixed(2)}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={claim.status === "approved_for_payroll" ? "default" : "secondary"}>
                      {REWARD_STATUS_LABELS[claim.status] ?? claim.status}
                    </Badge>
                    {claim.status === "pending_manager" && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyClaimId === claim.id}
                          onClick={() => void handleDecision(claim.id, "approve")}
                        >
                          {busyClaimId === claim.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="mr-1 h-3.5 w-3.5 text-emerald-600" />
                          )}
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          disabled={busyClaimId === claim.id}
                          onClick={() => void handleDecision(claim.id, "reject")}
                        >
                          <XCircle className="mr-1 h-3.5 w-3.5" />
                          Reject
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
              No pending reward claims or unattached payroll bonuses right now.
            </p>
          )}
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          Points are redeemed atomically against available balances; cash bonuses approved here are attached once to draft Payroll and marked Paid on disbursement.
        </p>
      </CardContent>
    </Card>
  );
}
