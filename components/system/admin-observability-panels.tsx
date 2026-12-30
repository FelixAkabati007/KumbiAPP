"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  Shield,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";

interface MetricsPayload {
  requests: number;
  dbHealthy: boolean;
  uptimeSeconds: number;
  timestamp: string;
}

interface OutboxStatusRow {
  status: string;
  count: number;
}

interface HotelInvariantChecks {
  dirtyRoomsWithoutCleaningTask: number;
  duplicateActiveCleaningTasks: number;
  cleaningTasksOnReadyRooms: number;
  checkedInReservationsWithoutOccupiedRoom: number;
  occupiedRoomsWithoutCheckedInReservation: number;
  activeReservationsWithoutRoom: number;
  openFoliosWithoutReservation: number;
}

interface HotelInvariantResponse {
  generatedAt: string;
  healthy: boolean;
  checks: HotelInvariantChecks;
}

interface AuditLogEntry {
  id?: string;
  action_id?: string;
  action_type: string;
  actor_id?: string | null;
  actor_name?: string | null;
  actor_role?: string | null;
  target_staff_id?: string | null;
  target_staff_name?: string | null;
  status?: string | null;
  error_message?: string | null;
  ip_address?: string | null;
  timestamp_utc?: string;
  created_at?: string;
}

const INVARIANT_LABELS: Array<{ key: keyof HotelInvariantChecks; label: string }> = [
  { key: "dirtyRoomsWithoutCleaningTask", label: "Dirty rooms missing cleaning task" },
  { key: "duplicateActiveCleaningTasks", label: "Duplicate active cleaning tasks" },
  { key: "cleaningTasksOnReadyRooms", label: "Cleaning tasks on ready rooms" },
  { key: "checkedInReservationsWithoutOccupiedRoom", label: "Checked-in reservations without occupied room" },
  { key: "occupiedRoomsWithoutCheckedInReservation", label: "Occupied rooms without checked-in guest" },
  { key: "activeReservationsWithoutRoom", label: "Active reservations missing room" },
  { key: "openFoliosWithoutReservation", label: "Orphan guest folios" },
];

export function AdminDiagnosticsPanel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === "admin";

  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);
  const [outboxStatuses, setOutboxStatuses] = useState<OutboxStatusRow[]>([]);
  const [invariants, setInvariants] = useState<HotelInvariantResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [draining, setDraining] = useState(false);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    try {
      const metricsPromise = fetch("/api/metrics", { cache: "no-store" })
        .then(async (res) => {
          if (res.ok) setMetrics(await res.json());
        })
        .catch(() => undefined);

      const outboxPromise = fetch("/api/system/outbox", { cache: "no-store" })
        .then(async (res) => {
          if (res.ok) {
            const data = await res.json();
            setOutboxStatuses(Array.isArray(data.statuses) ? data.statuses : []);
          }
        })
        .catch(() => undefined);

      const invPromise = isAdmin
        ? fetch("/api/admin/hotel-invariants", { cache: "no-store" })
            .then(async (res) => {
              if (res.ok) setInvariants(await res.json());
            })
            .catch(() => undefined)
        : Promise.resolve();

      await Promise.all([metricsPromise, outboxPromise, invPromise]);
    } catch {
      toast({
        title: "Diagnostics Error",
        description: "Unable to load live server diagnostics.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [isAdmin, toast]);

  useEffect(() => {
    void loadDiagnostics();
  }, [loadDiagnostics]);

  const handleDrainOutbox = async () => {
    setDraining(true);
    try {
      const res = await fetch("/api/system/outbox", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Outbox drain failed");
      toast({
        title: "Outbox Drained",
        description: `Processed ${Number(data?.count ?? 0)} queued operational event(s).`,
      });
      await loadDiagnostics();
    } catch (error) {
      toast({
        title: "Drain Failed",
        description: error instanceof Error ? error.message : "Could not process outbox",
        variant: "destructive",
      });
    } finally {
      setDraining(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Database className="h-4 w-4 text-primary" />
                Database &amp; Server Health
              </CardTitle>
              <CardDescription>Live Neon PostgreSQL connectivity &amp; runtime metrics</CardDescription>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadDiagnostics()} disabled={loading}>
              <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Check
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {metrics ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">PostgreSQL Status</span>
                  <Badge variant={metrics.dbHealthy ? "default" : "destructive"}>
                    {metrics.dbHealthy ? "Healthy" : "Unreachable"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Process Uptime</span>
                  <span className="font-mono font-medium">{metrics.uptimeSeconds}s</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Metrics Probes</span>
                  <span className="font-mono font-medium">{metrics.requests}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Checked At</span>
                  <span className="text-xs text-muted-foreground">
                    {new Date(metrics.timestamp).toLocaleString()}
                  </span>
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">{loading ? "Checking metrics..." : "Metrics unavailable."}</p>
            )}
          </CardContent>
        </Card>

        <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Zap className="h-4 w-4 text-primary" />
                Operational Outbox Queue
              </CardTitle>
              <CardDescription>Reliable async event sync &amp; retry queue</CardDescription>
            </div>
            <Button size="sm" onClick={handleDrainOutbox} disabled={draining || loading}>
              <Activity className="mr-1.5 h-3.5 w-3.5" />
              {draining ? "Draining..." : "Drain Queue"}
            </Button>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {outboxStatuses.length === 0 ? (
              <p className="text-muted-foreground">No outbox events recorded.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {outboxStatuses.map((row) => (
                  <Badge key={row.status} variant={row.status === "failed" ? "destructive" : "secondary"}>
                    {row.status}: {row.count}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {isAdmin && (
        <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Shield className="h-4 w-4 text-primary" />
                Hotel Room, Folio &amp; Housekeeping Invariants
              </CardTitle>
              <CardDescription>
                Cross-table state consistency audit across reservations, rooms, folios, and cleaning tasks
              </CardDescription>
            </div>
            {invariants && (
              <Badge variant={invariants.healthy ? "default" : "destructive"} className="gap-1">
                {invariants.healthy ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                {invariants.healthy ? "All Invariants Clean" : "Drift Detected"}
              </Badge>
            )}
          </CardHeader>
          <CardContent>
            {invariants ? (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {INVARIANT_LABELS.map(({ key, label }) => {
                  const count = invariants.checks[key] ?? 0;
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between rounded-lg border bg-background/80 px-3 py-2 text-sm"
                    >
                      <span className="text-muted-foreground">{label}</span>
                      <Badge variant={count === 0 ? "outline" : "destructive"}>{count}</Badge>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {loading ? "Running invariant checks..." : "Invariant report unavailable."}
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function AdminAuditLogsPanel() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [logSource, setLogSource] = useState<"staff" | "system">("staff");
  const [actionType, setActionType] = useState("all");
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const limit = 25;

  const isAdmin = user?.role === "admin";

  const loadLogs = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
        source: logSource,
      });
      if (logSource === "staff" && actionType !== "all") params.set("actionType", actionType);
      const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const payload = await res.json();
        setLogs(Array.isArray(payload.data) ? payload.data : []);
      }
    } finally {
      setLoading(false);
    }
  }, [isAdmin, actionType, logSource, offset]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          Security audit logs are restricted to Administrators.
        </CardContent>
      </Card>
    );
  }

  const exportCsvUrl = `/api/admin/audit-logs?format=csv${
    actionType !== "all" ? `&actionType=${encodeURIComponent(actionType)}` : ""
  }`;

  return (
    <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Shield className="h-4 w-4 text-primary" />
            Security &amp; Administrative Audit Logs
          </CardTitle>
          <CardDescription>
            Immutable log of logins, account actions, approvals, settings, and system mutations
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={logSource}
            onValueChange={(value) => {
              setOffset(0);
              setLogSource(value as "staff" | "system");
            }}
          >
            <SelectTrigger className="h-9 w-[170px]" aria-label="Audit log source">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="staff">Staff &amp; Security</SelectItem>
              <SelectItem value="system">System &amp; Operations</SelectItem>
            </SelectContent>
          </Select>
          {logSource === "staff" && (
          <Select
            value={actionType}
            onValueChange={(value) => {
              setOffset(0);
              setActionType(value);
            }}
          >
            <SelectTrigger className="h-9 w-[170px]" aria-label="Filter audit action type">
              <SelectValue placeholder="All actions" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All actions</SelectItem>
              <SelectItem value="login">Login</SelectItem>
              <SelectItem value="logout">Logout</SelectItem>
              <SelectItem value="staff_created">Staff Created</SelectItem>
              <SelectItem value="staff_updated">Staff Updated</SelectItem>
              <SelectItem value="staff_deleted">Staff Deleted</SelectItem>
              <SelectItem value="password_reset">Password Reset</SelectItem>
              <SelectItem value="approval_granted">Approval Granted</SelectItem>
              <SelectItem value="approval_rejected">Approval Rejected</SelectItem>
              <SelectItem value="feature_toggle_changed">Feature Toggle Changed</SelectItem>
              <SelectItem value="termination_requested">Termination Requested</SelectItem>
            </SelectContent>
          </Select>
          )}
          <Button size="sm" variant="outline" onClick={() => void loadLogs()} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {logSource === "staff" && (
          <Button size="sm" variant="outline" asChild>
            <a href={exportCsvUrl}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export CSV
            </a>
          </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading && logs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Loading audit logs...</p>
        ) : logs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No audit log entries match this filter.</p>
        ) : (
          <div className="vertical-scroll-panel max-h-96 rounded-md border">
            <table className="w-full min-w-[680px] text-sm">
              <thead className="sticky top-0 bg-background/95 backdrop-blur">
                <tr className="border-b text-left">
                  <th className="p-2.5">Action</th>
                  <th className="p-2.5">Actor</th>
                  <th className="p-2.5">Role</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">IP / Details</th>
                  <th className="p-2.5">Time</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((entry, idx) => {
                  const ts = entry.timestamp_utc || entry.created_at;
                  return (
                    <tr key={entry.action_id || entry.id || `${entry.action_type}-${idx}`} className="border-b last:border-0">
                      <td className="p-2.5 font-medium">{entry.action_type}</td>
                      <td className="p-2.5">{entry.actor_name || entry.actor_id || "—"}</td>
                      <td className="p-2.5 capitalize">{entry.actor_role || "—"}</td>
                      <td className="p-2.5">
                        <Badge variant={entry.status === "failed" ? "destructive" : "outline"}>
                          {entry.status || "completed"}
                        </Badge>
                      </td>
                      <td
                        className="max-w-[240px] truncate p-2.5 text-xs text-muted-foreground"
                        title={entry.error_message || entry.target_staff_name || entry.ip_address || ""}
                      >
                        {entry.error_message || entry.target_staff_name || entry.ip_address || "—"}
                      </td>
                      <td className="p-2.5 whitespace-nowrap text-xs">
                        {ts ? new Date(ts).toLocaleString() : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Showing {logs.length} record(s)</span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={offset === 0 || loading}
              onClick={() => setOffset((o) => Math.max(0, o - limit))}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={logs.length < limit || loading}
              onClick={() => setOffset((o) => o + limit)}
            >
              Next
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

interface SystemEventRow {
  id: string;
  event_type: string;
  payload: Record<string, unknown> | null;
  created_at: string;
}

export function AdminSystemEventsPanel() {
  const [events, setEvents] = useState<SystemEventRow[]>([]);
  const [loading, setLoading] = useState(true);

  const loadEvents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/system/events?limit=50", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setEvents(Array.isArray(data.events) ? data.events : []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvents();
  }, [loadEvents]);

  return (
    <Card className="border-orange-200 dark:border-orange-700 bg-white/70 dark:bg-gray-800/70">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            Persisted System Events
          </CardTitle>
          <CardDescription>
            Live database event log recorded across settings, sync, and operational updates
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadEvents()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {loading && events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Loading system events...</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-muted-foreground">No persisted system events recorded yet.</p>
        ) : (
          <div className="vertical-scroll-panel max-h-96 space-y-2 pr-1">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col gap-1 rounded-xl border border-orange-200/70 bg-background/80 p-3 text-sm sm:flex-row sm:items-center sm:justify-between dark:border-orange-800/60"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="border-orange-300 text-orange-800 dark:border-orange-700 dark:text-orange-200">
                      {ev.event_type}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {new Date(ev.created_at).toLocaleString()}
                    </span>
                  </div>
                  {ev.payload && (
                    <p className="truncate text-xs text-muted-foreground font-mono">
                      {JSON.stringify(ev.payload)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
