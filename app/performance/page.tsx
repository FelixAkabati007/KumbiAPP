"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Award, BarChart3, CheckCircle2, Gift, Loader2, Plus, RefreshCw, Settings2, Users, XCircle } from "lucide-react";
import { DashboardPageShell } from "@/components/layout/dashboard-page-shell";
import { useAuth } from "@/components/auth-provider";
import { useOptionalRealtime } from "@/components/realtime-provider";
import { RoleGuard } from "@/components/role-guard";
import { ALL_USER_ROLES, managementRoles, type UserRole } from "@/lib/roles";
import {
  getAccraMonthStartKey,
  getAccraTodayKey,
  REWARD_STATUS_LABELS,
  REWARD_TYPE_LABELS,
} from "@/lib/performance-utils";

type Staff = {
  staff_id: string;
  staff_name: string;
  department: string;
  points: string;
  available_points?: string;
  events: number;
  last_activity: string | null;
};
type Event = {
  id: string;
  points: string;
  source_type: string;
  completed_at: string;
  metadata: { reason?: string; category?: string } | null;
  staff_name: string;
  department: string;
};
type RewardCatalogItem = {
  id: string;
  title: string;
  description: string;
  reward_type: "cash_bonus" | "meal_voucher" | "day_off" | "recognition_perk";
  points_cost: string | number;
  monetary_value_ghs: string | number;
  is_active: boolean;
};
type RewardClaim = {
  id: string;
  staff_id: string;
  user_id: string | null;
  staff_name: string;
  department: string;
  reward_title: string;
  reward_type: string;
  points_cost: string | number;
  monetary_value_ghs: string | number;
  status: string;
  rejection_reason?: string | null;
  created_at: string;
};

export default function PerformancePage() {
  const { toast } = useToast();
  const { user } = useAuth();
  const realtime = useOptionalRealtime();
  const lastEvent = realtime?.lastEvent ?? null;
  const isManagerial = Boolean(
    user?.role && managementRoles.includes(user.role as UserRole),
  );
  const canRecordManualPoints = Boolean(isManagerial && user?.role !== "finance");
  const isAdmin = user?.role === "admin";

  const [data, setData] = useState<{
    summary?: { staff_count: number; total_points: string; available_points?: string; event_count: number };
    staff: Staff[];
    eligibleStaff: Staff[];
    events: Event[];
    scope: string;
  }>({ staff: [], eligibleStaff: [], events: [], scope: "" });
  const [catalog, setCatalog] = useState<RewardCatalogItem[]>([]);
  const [claims, setClaims] = useState<RewardClaim[]>([]);
  const [balance, setBalance] = useState({ availablePoints: 0, netOperationalPoints: 0, redeemedPoints: 0 });
  const [canManageCatalog, setCanManageCatalog] = useState(false);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [from, setFrom] = useState(() => getAccraMonthStartKey());
  const [to, setTo] = useState(() => getAccraTodayKey());
  const [open, setOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState("");
  const [points, setPoints] = useState("1");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogForm, setCatalogForm] = useState({
    title: "",
    description: "",
    rewardType: "cash_bonus" as RewardCatalogItem["reward_type"],
    pointsCost: "50",
    monetaryValueGhs: "50",
  });
  const [savingCatalog, setSavingCatalog] = useState(false);
  const [busyClaimId, setBusyClaimId] = useState<string | null>(null);
  const [claimingRewardId, setClaimingRewardId] = useState<string | null>(null);
  const [visibleStaffLimit, setVisibleStaffLimit] = useState(50);
  const [visibleClaimsLimit, setVisibleClaimsLimit] = useState(50);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [perfResponse, rewardsResponse] = await Promise.all([
        fetch(`/api/performance?from=${from}&to=${to}`, { cache: "no-store" }),
        fetch("/api/performance/rewards", { cache: "no-store" }),
      ]);
      const result = await perfResponse.json();
      if (!perfResponse.ok) throw new Error(result.error || "Unable to load performance");
      setData(result);

      if (rewardsResponse.ok) {
        const rw = await rewardsResponse.json();
        setCatalog(Array.isArray(rw.catalog) ? rw.catalog : []);
        setClaims(Array.isArray(rw.claims) ? rw.claims : []);
        setCanManageCatalog(Boolean(rw.canManageCatalog));
        if (rw.balance) {
          setBalance({
            availablePoints: Number(rw.balance.availablePoints ?? 0),
            netOperationalPoints: Number(rw.balance.netOperationalPoints ?? 0),
            redeemedPoints: Number(rw.balance.redeemedPoints ?? 0),
          });
        }
      }
    } catch (error) {
      toast({
        title: "Unable to load performance",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [from, to, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (lastEvent?.topic === "performance.updated" || lastEvent?.topic === "attendance.updated") {
      void load();
    }
  }, [lastEvent, load]);

  async function syncNow() {
    setSyncing(true);
    try {
      const response = await fetch("/api/performance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "sync", from, to }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Unable to sync operational points");
      toast({
        title: "Operational points synced",
        description: `Synced ${result.synced ?? 0} new event(s) in this period.`,
      });
      await load();
    } catch (error) {
      toast({
        title: "Sync failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSyncing(false);
    }
  }

  async function saveAdjustment() {
    setSaving(true);
    try {
      const response = await fetch("/api/performance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staffId: selectedStaff, points: Number(points), reason }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to save adjustment");
      setOpen(false);
      setSelectedStaff("");
      setReason("");
      setPoints("1");
      await load();
      toast({ title: "Points recorded", description: "The performance ledger was updated." });
    } catch (error) {
      toast({
        title: "Could not record points",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }

  async function claimReward(rewardId: string) {
    setClaimingRewardId(rewardId);
    try {
      const res = await fetch("/api/performance/rewards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "claim", rewardId }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || "Unable to claim reward");
      toast({
        title: "Reward claim submitted",
        description: "Points were reserved and sent for manager approval.",
      });
      await load();
    } catch (error) {
      toast({
        title: "Reward claim failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setClaimingRewardId(null);
    }
  }

  async function decideClaim(claimId: string, action: "approve" | "fulfill" | "reject" | "cancel") {
    setBusyClaimId(claimId);
    try {
      const res = await fetch("/api/performance/rewards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "decide", claimId, action }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || "Unable to update reward claim");
      toast({ title: `Claim ${action === "cancel" ? "cancelled" : `${action}d`}` });
      await load();
    } catch (error) {
      toast({
        title: "Claim action failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setBusyClaimId(null);
    }
  }

  async function createCatalogItem() {
    setSavingCatalog(true);
    try {
      const res = await fetch("/api/performance/rewards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "catalog_save",
          title: catalogForm.title,
          description: catalogForm.description,
          rewardType: catalogForm.rewardType,
          pointsCost: Number(catalogForm.pointsCost),
          monetaryValueGhs:
            catalogForm.rewardType === "day_off" ? 0 : Number(catalogForm.monetaryValueGhs || 0),
        }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || "Unable to save reward item");
      setCatalogForm({
        title: "",
        description: "",
        rewardType: "cash_bonus",
        pointsCost: "50",
        monetaryValueGhs: "50",
      });
      await load();
      toast({ title: "Reward added to catalog" });
    } catch (error) {
      toast({
        title: "Could not save reward",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSavingCatalog(false);
    }
  }

  async function toggleCatalogItem(id: string, isActive: boolean) {
    const res = await fetch("/api/performance/rewards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "catalog_toggle", id, isActive }),
    });
    if (res.ok) await load();
  }

  const isFinanceRole = user?.role === "finance";
  const backHref = isFinanceRole ? "/finance" : "/";
  const backLabel = isFinanceRole ? "Back to Finance" : "Back to Dashboard";

  return (
    <RoleGuard section="reports" allowedRoles={ALL_USER_ROLES}>
    <DashboardPageShell
      eyebrow="Operations intelligence"
      title="Staff Performance & Rewards"
      description="System-scored attendance, shift completion, front desk check-ins, events, POS service, kitchen, and hotel tasks with an audited reward redemption workflow."
      backHref={backHref}
      backLabel={backLabel}
      actions={
        <>
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>
          {isManagerial && (
            <Button variant="outline" onClick={() => void syncNow()} disabled={syncing}>
              {syncing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Sync operations
            </Button>
          )}
          {canManageCatalog && (
            <Button variant="outline" onClick={() => setCatalogOpen(true)}>
              <Settings2 className="mr-2 h-4 w-4" />
              Manage catalog
            </Button>
          )}
          {canRecordManualPoints && (
            <Button onClick={() => setOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Record points
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-background p-4">
          <div className="grid gap-1">
            <Label htmlFor="from">From</Label>
            <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="to">To</Label>
            <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <Badge variant="secondary" className="mb-2">
            Scope: {data.scope || "Loading"}
          </Badge>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Staff measured</CardTitle>
              <Users className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{data.summary?.staff_count ?? 0}</div>
              <p className="text-xs text-muted-foreground">With verified activity</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Operational points</CardTitle>
              <Award className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{Number(data.summary?.total_points ?? 0).toLocaleString()}</div>
              <p className="text-xs text-muted-foreground">Net earned in selected period</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Ledger events</CardTitle>
              <BarChart3 className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{data.summary?.event_count ?? 0}</div>
              <p className="text-xs text-muted-foreground">Auditable verified events</p>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Performance ranking</CardTitle>
            <CardDescription>
              Period operational points stay fair on the ranking board while Available Balance tracks redeemable points after claims.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            ) : (
              <div
                className="vertical-scroll-panel max-h-[min(50dvh,32rem)] rounded-xl border"
                aria-label="Performance points leaderboard"
              >
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-background/95 backdrop-blur">
                    <TableRow>
                      <TableHead>Staff member</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Period pts</TableHead>
                      <TableHead>Available balance</TableHead>
                      <TableHead>Events</TableHead>
                      <TableHead>Last activity</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.staff.length ? (
                      data.staff.slice(0, visibleStaffLimit).map((member) => (
                        <TableRow key={member.staff_id}>
                          <TableCell className="font-medium">{member.staff_name}</TableCell>
                          <TableCell>{member.department}</TableCell>
                          <TableCell>
                            <Badge variant={Number(member.points) >= 0 ? "default" : "destructive"}>
                              {Number(member.points).toLocaleString()}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline">
                              {Number(member.available_points ?? member.points).toLocaleString()} pts
                            </Badge>
                          </TableCell>
                          <TableCell>{member.events}</TableCell>
                          <TableCell>{member.last_activity ? new Date(member.last_activity).toLocaleDateString() : "—"}</TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                          No verified points in this period.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                {data.staff.length > visibleStaffLimit && (
                  <div className="flex justify-center border-t p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setVisibleStaffLimit((prev) => prev + 50)}
                    >
                      Show more staff ({Math.min(visibleStaffLimit, data.staff.length)} of {data.staff.length})
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Gift className="h-5 w-5 text-primary" />
                Rewards Catalog &amp; Claims
              </CardTitle>
              <CardDescription>
                Redeem available performance points for cash payroll bonuses or perks. Approved cash bonuses flow into Payroll automatically.
              </CardDescription>
            </div>
            {!isAdmin && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-right dark:border-amber-800 dark:bg-amber-950/30">
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground">My Available Balance</p>
                <p className="text-lg font-bold text-amber-700 dark:text-amber-300">
                  {balance.availablePoints.toLocaleString()} pts
                </p>
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {catalog
                .filter((item) => item.is_active)
                .map((item) => {
                  const cost = Number(item.points_cost);
                  const canAfford = balance.availablePoints >= cost;
                  return (
                    <div key={item.id} className="flex flex-col justify-between rounded-xl border bg-muted/20 p-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant="outline">{REWARD_TYPE_LABELS[item.reward_type] ?? item.reward_type}</Badge>
                          <Badge>{cost} pts</Badge>
                        </div>
                        <p className="font-semibold text-sm">{item.title}</p>
                        {item.description && (
                          <p className="text-xs text-muted-foreground">{item.description}</p>
                        )}
                        {Number(item.monetary_value_ghs) > 0 && (
                          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                            Value: GHS {Number(item.monetary_value_ghs).toFixed(2)}
                          </p>
                        )}
                      </div>
                      {!isAdmin && (
                        <Button
                          size="sm"
                          className="mt-3 w-full"
                          variant={canAfford ? "default" : "outline"}
                          disabled={!canAfford || claimingRewardId === item.id}
                          onClick={() => void claimReward(item.id)}
                        >
                          {claimingRewardId === item.id
                            ? "Claiming..."
                            : canAfford
                              ? "Claim Reward"
                              : `Need ${(cost - balance.availablePoints).toFixed(1)} more pts`}
                        </Button>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-semibold">Reward Claims Queue &amp; History</p>
              <div className="vertical-scroll-panel max-h-72 rounded-xl border">
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-background/95 backdrop-blur">
                    <TableRow>
                      <TableHead>Staff</TableHead>
                      <TableHead>Reward</TableHead>
                      <TableHead>Points</TableHead>
                      <TableHead>Value</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {claims.length ? (
                      claims.slice(0, visibleClaimsLimit).map((claim) => {
                        const isSelfClaim = claim.user_id === user?.id;
                        return (
                          <TableRow key={claim.id}>
                            <TableCell className="font-medium">
                              <div>{claim.staff_name}</div>
                              <div className="text-xs text-muted-foreground">{claim.department}</div>
                            </TableCell>
                            <TableCell>{claim.reward_title}</TableCell>
                            <TableCell>{Number(claim.points_cost)} pts</TableCell>
                            <TableCell>
                              {Number(claim.monetary_value_ghs) > 0
                                ? `GHS ${Number(claim.monetary_value_ghs).toFixed(2)}`
                                : "Perk"}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  claim.status === "paid_in_payroll" || claim.status === "fulfilled"
                                    ? "default"
                                    : claim.status === "rejected" || claim.status === "cancelled"
                                      ? "destructive"
                                      : "secondary"
                                }
                              >
                                {REWARD_STATUS_LABELS[claim.status] ?? claim.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              {claim.status === "pending_manager" && (
                                <div className="flex justify-end gap-1.5">
                                  {isManagerial && !isSelfClaim && (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={busyClaimId === claim.id}
                                        onClick={() => void decideClaim(claim.id, "approve")}
                                      >
                                        <CheckCircle2 className="mr-1 h-3.5 w-3.5 text-emerald-600" />
                                        Approve
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="text-destructive"
                                        disabled={busyClaimId === claim.id}
                                        onClick={() => void decideClaim(claim.id, "reject")}
                                      >
                                        <XCircle className="mr-1 h-3.5 w-3.5" />
                                        Reject
                                      </Button>
                                    </>
                                  )}
                                  {isSelfClaim && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={busyClaimId === claim.id}
                                      onClick={() => void decideClaim(claim.id, "cancel")}
                                    >
                                      Cancel
                                    </Button>
                                  )}
                                </div>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    ) : (
                      <TableRow>
                        <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                          No reward claims recorded yet.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                {claims.length > visibleClaimsLimit && (
                  <div className="flex justify-center border-t p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setVisibleClaimsLimit((prev) => prev + 50)}
                    >
                      Show more claims ({Math.min(visibleClaimsLimit, claims.length)} of {claims.length})
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent ledger activity</CardTitle>
            <CardDescription>Every point award, adjustment, or reward redemption remains traceable to its operational source and reason.</CardDescription>
          </CardHeader>
          <CardContent>
            <div
              className="vertical-scroll-panel max-h-[min(50dvh,32rem)] rounded-xl border"
              aria-label="Performance ledger activity"
            >
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-background/95 backdrop-blur">
                  <TableRow>
                    <TableHead>Staff</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Points</TableHead>
                    <TableHead>Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.events.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell>{event.staff_name}</TableCell>
                      <TableCell>{event.metadata?.category || event.source_type}</TableCell>
                      <TableCell>{event.metadata?.reason || "System verified event"}</TableCell>
                      <TableCell className={Number(event.points) < 0 ? "text-destructive font-semibold" : "text-emerald-600 font-semibold"}>
                        {Number(event.points) > 0 ? "+" : ""}
                        {Number(event.points)}
                      </TableCell>
                      <TableCell>{new Date(event.completed_at).toLocaleDateString()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record performance points</DialogTitle>
              <DialogDescription>
                Use a clear reason. Positive and negative adjustments (-50 to +50 pts) are logged in the immutable audit ledger. Self-awarding is blocked.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label>Staff member</Label>
                <Select value={selectedStaff} onValueChange={setSelectedStaff}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select staff" />
                  </SelectTrigger>
                  <SelectContent>
                    {data.eligibleStaff.map((member) => (
                      <SelectItem value={member.staff_id} key={member.staff_id}>
                        {member.staff_name} · {member.department}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="points">Points (-50 to +50)</Label>
                <Input
                  id="points"
                  type="number"
                  min="-50"
                  max="50"
                  step="0.5"
                  value={points}
                  onChange={(e) => setPoints(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="reason">Reason</Label>
                <Input
                  id="reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Guest recognition for exceptional service"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => void saveAdjustment()} disabled={saving || !selectedStaff || reason.trim().length < 3}>
                {saving ? "Saving..." : "Record points"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={catalogOpen} onOpenChange={setCatalogOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Manage Reward Catalog</DialogTitle>
              <DialogDescription>
                Configure perks and monetary payroll bonuses staff can claim using verified performance points.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div className="grid gap-3 rounded-xl border bg-muted/20 p-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="rw-title">Reward title</Label>
                  <Input
                    id="rw-title"
                    value={catalogForm.title}
                    onChange={(e) => setCatalogForm((f) => ({ ...f, title: e.target.value }))}
                    placeholder="e.g. Weekend Excellence Bonus"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="grid gap-1.5">
                    <Label>Type</Label>
                    <Select
                      value={catalogForm.rewardType}
                      onValueChange={(val) =>
                        setCatalogForm((f) => ({
                          ...f,
                          rewardType: val as RewardCatalogItem["reward_type"],
                        }))
                      }
                    >
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="cash_bonus">Cash Bonus</SelectItem>
                        <SelectItem value="meal_voucher">Meal Voucher</SelectItem>
                        <SelectItem value="day_off">Paid Rest Day</SelectItem>
                        <SelectItem value="recognition_perk">Perk</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="rw-cost">Points cost</Label>
                    <Input
                      id="rw-cost"
                      type="number"
                      min="1"
                      value={catalogForm.pointsCost}
                      onChange={(e) => setCatalogForm((f) => ({ ...f, pointsCost: e.target.value }))}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="rw-ghs">GHS Value</Label>
                    <Input
                      id="rw-ghs"
                      type="number"
                      min="0"
                      disabled={catalogForm.rewardType === "day_off"}
                      value={catalogForm.rewardType === "day_off" ? "0" : catalogForm.monetaryValueGhs}
                      onChange={(e) => setCatalogForm((f) => ({ ...f, monetaryValueGhs: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="rw-desc">Description</Label>
                  <Input
                    id="rw-desc"
                    value={catalogForm.description}
                    onChange={(e) => setCatalogForm((f) => ({ ...f, description: e.target.value }))}
                    placeholder="Short eligibility or fulfillment note"
                  />
                </div>
                <Button
                  size="sm"
                  disabled={savingCatalog || catalogForm.title.trim().length < 2}
                  onClick={() => void createCatalogItem()}
                >
                  {savingCatalog ? "Saving..." : "Add Reward Option"}
                </Button>
              </div>

              <div className="vertical-scroll-panel max-h-56 divide-y rounded-xl border">
                {catalog.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{item.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {Number(item.points_cost)} pts · GHS {Number(item.monetary_value_ghs).toFixed(2)}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={item.is_active ? "outline" : "secondary"}
                      onClick={() => void toggleCatalogItem(item.id, !item.is_active)}
                    >
                      {item.is_active ? "Disable" : "Enable"}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCatalogOpen(false)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardPageShell>
    </RoleGuard>
  );
}
