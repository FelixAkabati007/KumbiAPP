"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Lock,
  Loader2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  DATA_RESET_GROUPS,
  DATA_RESET_PRESETS,
  type DataResetGroupId,
  type DataResetPresetId,
} from "@/lib/data-reset-config";

interface ResetRow {
  table: string;
  count: number;
}

interface PreviewGroup {
  id: DataResetGroupId;
  label: string;
  description: string;
  recommendedInGoLive: boolean;
  selected: boolean;
  totalRecords: number;
  tables: ResetRow[];
}

interface Preview {
  resetTables: ResetRow[];
  preservedTables: string[];
  alwaysPreservedTables: string[];
  groups: PreviewGroup[];
  accountsPreserved: boolean;
  oneTimeRefundRequestsAvailable: boolean;
  oneTimeRefundRequestsCount: number;
  nonAvailableRoomsCount: number;
  stockedInventoryItemsCount: number;
}

const DEFAULT_GROUPS: DataResetGroupId[] = DATA_RESET_GROUPS.filter((g) => g.recommendedInGoLive).map(
  (g) => g.id,
);

export function DataResetPanel() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [preset, setPreset] = useState<DataResetPresetId>("go_live");
  const [selectedGroups, setSelectedGroups] = useState<DataResetGroupId[]>(DEFAULT_GROUPS);
  const [resetRoomsToAvailable, setResetRoomsToAvailable] = useState(true);
  const [zeroInventoryQuantities, setZeroInventoryQuantities] = useState(false);
  const [includeOneTimeRefundRequests, setIncludeOneTimeRefundRequests] = useState(true);

  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const loadPreview = async (
    nextGroups = selectedGroups,
    nextIncludeRefundReq = includeOneTimeRefundRequests,
  ) => {
    setLoading(true);
    setMessage(null);
    try {
      const qs = new URLSearchParams({
        groups: nextGroups.join(","),
        includeOneTimeRefundRequests: String(nextIncludeRefundReq),
      });
      const response = await fetch(`/api/admin/data-reset?${qs.toString()}`, { cache: "no-store" });
      const data = (await response.json()) as Preview & { error?: string };
      if (!response.ok) throw new Error(data.error || "Unable to load reset preview");
      setPreview(data);
      if (!data.oneTimeRefundRequestsAvailable) {
        setIncludeOneTimeRefundRequests(false);
      }
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Unable to load reset preview",
      });
    } finally {
      setLoading(false);
    }
  };

  const applyPreset = (presetId: Exclude<DataResetPresetId, "custom">) => {
    const found = DATA_RESET_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setPreset(presetId);
    const nextGroups = [...found.groups];
    setSelectedGroups(nextGroups);
    setResetRoomsToAvailable(found.resetRoomsToAvailable);
    setZeroInventoryQuantities(found.zeroInventoryQuantities);
    if (preview) {
      void loadPreview(nextGroups, includeOneTimeRefundRequests);
    }
  };

  const toggleGroup = (groupId: DataResetGroupId) => {
    setPreset("custom");
    setSelectedGroups((current) => {
      const exists = current.includes(groupId);
      const next = exists ? current.filter((id) => id !== groupId) : [...current, groupId];
      if (groupId === "hotel_reservations" && exists) {
        setResetRoomsToAvailable(false);
      }
      return next;
    });
  };

  const effectiveAffectedSummary = useMemo(() => {
    if (!preview) return { totalRecords: 0, affectedTables: [] as ResetRow[], preservedList: [] as string[] };
    const selectedSet = new Set<DataResetGroupId>(selectedGroups);
    const affectedTables: ResetRow[] = [];
    const unselectedTables: string[] = [];

    for (const grp of preview.groups) {
      if (selectedSet.has(grp.id)) {
        for (const t of grp.tables) {
          affectedTables.push(t);
        }
      } else {
        for (const t of grp.tables) {
          unselectedTables.push(t.table);
        }
      }
    }

    const canIncludeOneTime =
      preview.oneTimeRefundRequestsAvailable && includeOneTimeRefundRequests;
    if (canIncludeOneTime) {
      affectedTables.push({
        table: "refundrequests (one-time)",
        count: preview.oneTimeRefundRequestsCount,
      });
    } else {
      unselectedTables.push("refundrequests");
    }

    const totalRecords = affectedTables.reduce((sum, row) => sum + row.count, 0);
    const preservedList = [...preview.alwaysPreservedTables, ...unselectedTables];
    return { totalRecords, affectedTables, preservedList };
  }, [preview, selectedGroups, includeOneTimeRefundRequests]);

  const executeReset = async () => {
    if (confirmation !== "RESET OPERATIONAL DATA") return;
    setLoading(true);
    setMessage(null);
    try {
      const canSendOneTime =
        Boolean(preview?.oneTimeRefundRequestsAvailable) && includeOneTimeRefundRequests;
      const response = await fetch("/api/admin/data-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmation,
          selectedGroups,
          resetRoomsToAvailable:
            resetRoomsToAvailable && selectedGroups.includes("hotel_reservations"),
          zeroInventoryQuantities,
          includeOneTimeRefundRequests: canSendOneTime,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Reset failed");
      const totalDeleted = Array.isArray(data.cleared)
        ? data.cleared.reduce((s: number, row: ResetRow) => s + Number(row.count || 0), 0)
        : 0;
      setMessage({
        tone: "success",
        text: `Reset completed (${totalDeleted.toLocaleString()} record(s) removed${data.roomsResetCount ? `, ${data.roomsResetCount} room(s) reset to available` : ""}${data.inventoryZeroedCount ? `, ${data.inventoryZeroedCount} inventory stock count(s) zeroed` : ""}${data.oneTimeRefundRequestsConsumedNow ? ", legacy refundrequests cleared once and permanently locked" : ""}). Preserved accounts and settings were untouched.`,
      });
      setConfirmation("");
      setIncludeOneTimeRefundRequests(false);
      await loadPreview(selectedGroups, false);
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "Reset failed",
      });
    } finally {
      setLoading(false);
    }
  };

  const canRunReset =
    confirmation === "RESET OPERATIONAL DATA" &&
    !loading &&
    (selectedGroups.length > 0 ||
      (Boolean(preview?.oneTimeRefundRequestsAvailable) && includeOneTimeRefundRequests) ||
      zeroInventoryQuantities);

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="size-5 text-destructive" />
          Operational data reset
        </CardTitle>
        <CardDescription>
          Choose a recommended preset or select exactly which operational modules to reset vs preserve. Accounts, menus, room definitions, settings, and audit logs remain protected.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert>
          <AlertTriangle className="size-4" />
          <AlertTitle>Destructive administrative action</AlertTitle>
          <AlertDescription>
            Preview record counts first, review what is affected vs preserved, and confirm explicitly before wiping operational records.
          </AlertDescription>
        </Alert>

        {/* Step 1: Recommended Presets */}
        <div className="space-y-2">
          <Label className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="size-4 text-orange-600" />
            Recommended Reset Options
          </Label>
          <div className="grid gap-2.5 md:grid-cols-3">
            {DATA_RESET_PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => applyPreset(item.id)}
                  className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-all ${
                    active
                      ? "border-orange-500 bg-orange-50/80 ring-1 ring-orange-500/40 dark:border-orange-500 dark:bg-orange-950/30"
                      : "border-border bg-background hover:border-orange-300 hover:bg-muted/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">{item.label}</span>
                    {item.id === "go_live" && (
                      <Badge variant="outline" className="shrink-0 whitespace-nowrap border-orange-300 text-[10px] text-orange-700 dark:text-orange-300">
                        Recommended
                      </Badge>
                    )}
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    {item.summary}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Load Live Counts Preview */}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadPreview()}
            disabled={loading}
          >
            <ShieldCheck data-icon="inline-start" />
            {loading ? "Loading preview…" : preview ? "Refresh live counts" : "Preview affected & preserved data"}
          </Button>
          {preset === "custom" && (
            <Badge variant="secondary">Custom selection ({selectedGroups.length} module(s))</Badge>
          )}
        </div>

        {preview && (
          <div className="space-y-4 rounded-xl border p-4">
            <div className="grid gap-4 lg:grid-cols-2">
              {/* Left Column: Selectable Affected Modules & Special Toggles */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-destructive">
                    To Be Affected (Selected: {effectiveAffectedSummary.totalRecords.toLocaleString()} records)
                  </h4>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      className="underline text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setPreset("custom");
                        setSelectedGroups(DATA_RESET_GROUPS.map((g) => g.id));
                      }}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      className="underline text-muted-foreground hover:text-foreground"
                      onClick={() => {
                        setPreset("custom");
                        setSelectedGroups([]);
                        setResetRoomsToAvailable(false);
                      }}
                    >
                      Clear all
                    </button>
                  </div>
                </div>

                <div className="vertical-scroll-panel max-h-72 space-y-2 pr-1">
                  {preview.groups.map((group) => {
                    const checked = selectedGroups.includes(group.id);
                    return (
                      <label
                        key={group.id}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors ${
                          checked
                            ? "border-destructive/40 bg-destructive/[0.04]"
                            : "border-border bg-muted/20 opacity-75"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleGroup(group.id)}
                          className="mt-0.5 h-4 w-4 rounded border"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{group.label}</span>
                            <Badge variant={group.totalRecords > 0 && checked ? "destructive" : "secondary"} className="text-[10px]">
                              {group.totalRecords.toLocaleString()} rows
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground">{group.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {/* Companion / Special Guards */}
                <div className="space-y-2 rounded-lg border bg-muted/20 p-3 text-xs">
                  <p className="font-semibold text-foreground">Additional Cleanup &amp; One-Time Safeguards</p>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resetRoomsToAvailable && selectedGroups.includes("hotel_reservations")}
                      disabled={!selectedGroups.includes("hotel_reservations")}
                      onChange={(e) => {
                        setPreset("custom");
                        setResetRoomsToAvailable(e.target.checked);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border"
                    />
                    <span>
                      <strong>Reset room statuses to Available</strong> ({preview.nonAvailableRoomsCount} non-available room(s)) — recommended whenever clearing Hotel Reservations so rooms aren&apos;t left marked occupied/dirty.
                    </span>
                  </label>

                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={zeroInventoryQuantities}
                      onChange={(e) => {
                        setPreset("custom");
                        setZeroInventoryQuantities(e.target.checked);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border"
                    />
                    <span>
                      <strong>Zero out Inventory stock quantities</strong> ({preview.stockedInventoryItemsCount} stocked item(s)) — leave unchecked to preserve your current physical inventory counts.
                    </span>
                  </label>

                  {preview.oneTimeRefundRequestsAvailable ? (
                    <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50/70 p-2 cursor-pointer dark:border-amber-800 dark:bg-amber-950/30">
                      <input
                        type="checkbox"
                        checked={includeOneTimeRefundRequests}
                        onChange={(e) => setIncludeOneTimeRefundRequests(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border"
                      />
                      <span className="text-amber-950 dark:text-amber-100">
                        <strong>Include legacy <code>refundrequests</code> (One-Time Only · {preview.oneTimeRefundRequestsCount} row):</strong>{" "}
                        Authorized once for this reset. After execution, <code>refundrequests</code> is permanently locked as Preserved to safeguard <code>refund_audit_logs</code>.
                      </span>
                    </label>
                  ) : (
                    <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 p-2 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
                      <Lock className="size-3.5 shrink-0" />
                      <span>
                        <strong><code>refundrequests</code> Permanently Preserved:</strong> One-time cleanup has already been completed, protecting <code>refund_audit_logs</code> on all future resets.
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Live Affected Table Breakdown & Always Preserved List */}
              <div className="space-y-3">
                <div className="rounded-lg border p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Non-Empty Affected Tables ({effectiveAffectedSummary.affectedTables.filter((r) => r.count > 0).length})
                  </p>
                  <div className="vertical-scroll-panel mt-2 max-h-44 space-y-1 pr-1 text-xs">
                    {effectiveAffectedSummary.affectedTables.filter((r) => r.count > 0).length > 0 ? (
                      effectiveAffectedSummary.affectedTables
                        .filter((r) => r.count > 0)
                        .map((row) => (
                          <div key={row.table} className="flex justify-between gap-3 rounded px-1.5 py-0.5 hover:bg-muted/40">
                            <span className="font-mono text-[11px]">{row.table}</span>
                            <span className="font-semibold">{row.count.toLocaleString()}</span>
                          </div>
                        ))
                    ) : (
                      <p className="py-2 text-muted-foreground">No populated rows in the selected groups.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/40 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 className="size-3.5" />
                    Preserved Accounts, Configuration &amp; Unselected Modules ({effectiveAffectedSummary.preservedList.length} tables)
                  </p>
                  <div className="vertical-scroll-panel mt-2 max-h-44 pr-1 text-[11px] leading-relaxed text-muted-foreground">
                    {effectiveAffectedSummary.preservedList.join(", ")}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 border-t pt-3">
              <Label htmlFor="reset-confirmation">
                To execute this reset, type <span className="font-mono font-bold">RESET OPERATIONAL DATA</span>
              </Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="reset-confirmation"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                  placeholder="RESET OPERATIONAL DATA"
                  autoComplete="off"
                />
                <Button
                  type="button"
                  variant="destructive"
                  disabled={!canRunReset}
                  onClick={() => void executeReset()}
                >
                  {loading ? <Loader2 className="animate-spin" /> : "Execute selected reset"}
                </Button>
              </div>
            </div>
          </div>
        )}

        {message && (
          <Alert variant={message.tone === "error" ? "destructive" : "default"}>
            <AlertDescription>{message.text}</AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}
