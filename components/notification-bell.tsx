"use client";

import useSWR from "swr";
import { memo, useEffect, useMemo, useState } from "react";
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Clock,
  ImageIcon,
  Loader2,
  LogIn,
  LogOut,
  Package,
  PackagePlus,
  RefreshCw,
  UserCheck,
  X,
} from "lucide-react";
import { requestDeviceNotificationPermissionAndSubscribe } from "@/lib/notifications";
import { usePropertyTime } from "@/components/property-clock";
import {
  computeLiveShiftStatus,
  formatPropertyDateGroup,
  formatPropertyTime,
  formatScheduleTime12h,
  getPropertyDateKey,
  parseLegacyShiftReminderMessage,
  PROPERTY_TIME_ZONE,
} from "@/lib/property-schedule-clock";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

interface TopUpMetadata {
  auditId?: string;
  inventoryItemId?: string;
  itemName?: string;
  quantityAdded?: number;
  unit?: string;
  newBalance?: number | string;
  hasPriceChange?: boolean;
  purchasePackagingPrice?: number | null;
  previousPackagingPrice?: number | null;
  reason?: string | null;
  performedBy?: string;
  performedByName?: string;
  performedByRole?: string;
  evidencePathname?: string | null;
  status?: "pending_review" | "approved" | "disapproved";
}

interface NotificationMetadata extends TopUpMetadata {
  kind?: string;
  scheduleName?: string;
  jobClassification?: string;
  department?: string;
  startTime?: string;
  endTime?: string;
  reminderMinutes?: number;
  operationalDate?: string;
  timeZone?: string;
}

interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: string;
  read_at: string | null;
  opened_at: string | null;
  created_at: string;
  metadata?: NotificationMetadata | null;
}

const fetcher = (url: string) =>
  fetch(url).then((response) => {
    if (!response.ok) throw new Error("Unable to load notifications");
    return response.json();
  });

const NotificationPropertyClockSubtitle = memo(function NotificationPropertyClockSubtitle() {
  const { clockTime, clockPeriod } = usePropertyTime();
  if (clockTime === "—") return null;
  return (
    <p className="text-[11px] font-normal text-muted-foreground">
      Property Clock: {clockTime} {clockPeriod} ({PROPERTY_TIME_ZONE})
    </p>
  );
});

const NotificationShiftReminderDetails = memo(function NotificationShiftReminderDetails({
  shiftName,
  shiftStartTime,
  shiftEndTime,
  shiftZone,
  shiftDate,
  fallbackMessage,
}: {
  shiftName?: string;
  shiftStartTime: string;
  shiftEndTime?: string;
  shiftZone: string;
  shiftDate: string;
  fallbackMessage: string;
}) {
  const { currentTime } = usePropertyTime();
  const liveShiftStatus = computeLiveShiftStatus({
    currentTime,
    startTime: shiftStartTime,
    endTime: shiftEndTime,
    operationalDate: shiftDate,
    timeZone: shiftZone,
  });

  if (!liveShiftStatus) {
    return (
      <p className="mt-1 text-xs text-muted-foreground leading-relaxed pl-8">
        {fallbackMessage}
      </p>
    );
  }

  return (
    <div className="mt-1 space-y-1 pl-8">
      <p className="text-xs font-medium text-foreground">
        {shiftName || "Scheduled shift"} · {formatScheduleTime12h(shiftStartTime)}
        {shiftEndTime ? ` – ${formatScheduleTime12h(shiftEndTime)}` : ""} ({shiftZone})
      </p>
      <p className="text-xs text-muted-foreground">
        <span className="font-semibold text-amber-700 dark:text-amber-300">
          {liveShiftStatus.label}
        </span>
        {" · "}
        {liveShiftStatus.detail}
      </p>
    </div>
  );
});

export function NotificationBell() {
  const { toast } = useToast();
  const { data, error, isLoading, mutate } = useSWR<{
    notifications: NotificationItem[];
    unreadCount?: number;
  }>(
    "/api/notifications",
    fetcher,
    { refreshInterval: 45000, refreshWhenHidden: false, revalidateOnFocus: true, shouldRetryOnError: false },
  );

  const notifications = useMemo(() => data?.notifications ?? [], [data?.notifications]);
  const unreadCount = useMemo(() => {
    if (typeof data?.unreadCount === "number") return data.unreadCount;
    return notifications.filter((item) => !item.read_at).length;
  }, [data?.unreadCount, notifications]);

  const [filter, setFilter] = useState<"all" | "topup" | "attendance">("all");
  const [permissionNeeded, setPermissionNeeded] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [evidenceModalUrl, setEvidenceModalUrl] = useState<string | null>(null);
  const [disapproveModalItem, setDisapproveModalItem] = useState<NotificationItem | null>(null);
  const [disapproveReason, setDisapproveReason] = useState("");
  const [isSubmittingDisapproval, setIsSubmittingDisapproval] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && "Notification" in window) {
      setPermissionNeeded(Notification.permission === "default");
    }
  }, []);

  const topUpCount = useMemo(
    () => notifications.filter((n) => n.type === "inventory_topup").length,
    [notifications]
  );

  const pendingTopUpCount = useMemo(
    () =>
      notifications.filter(
        (n) => n.type === "inventory_topup" && (!n.metadata?.status || n.metadata.status === "pending_review")
      ).length,
    [notifications]
  );

  const attendanceCount = useMemo(
    () =>
      notifications.filter(
        (n) =>
          n.type.startsWith("attendance_") ||
          n.type.startsWith("leave_") ||
          n.type.startsWith("permission_")
      ).length,
    [notifications]
  );

  const displayedNotifications = useMemo(() => {
    if (filter === "topup") {
      return notifications.filter((n) => n.type === "inventory_topup");
    }
    if (filter === "attendance") {
      return notifications.filter(
        (n) =>
          n.type.startsWith("attendance_") ||
          n.type.startsWith("leave_") ||
          n.type.startsWith("permission_")
      );
    }
    return notifications;
  }, [notifications, filter]);

  async function markRead(id?: string) {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(id ? { id } : { markAllRead: true }),
    });
    await mutate();
  }

  async function handleTopUpAction(item: NotificationItem, action: "approve" | "disapprove", reason?: string) {
    const auditId = item.metadata?.auditId || item.id;
    setActionLoadingId(item.id);
    try {
      const res = await fetch(`/api/inventory/top-up/${auditId}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notes: reason || "" }),
      });
      const resData = await res.json();
      if (!res.ok) {
        throw new Error(resData.error || `Failed to ${action} stock top-up`);
      }

      toast({
        title: action === "approve" ? "Top-Up Approved" : "Top-Up Disapproved & Reverted",
        description:
          action === "approve"
            ? `Stock top-up for ${item.metadata?.itemName || "item"} was verified.`
            : `Stock top-up was rejected and quantity was reverted.`,
      });

      setDisapproveModalItem(null);
      setDisapproveReason("");
      await mutate();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to process review action";
      toast({
        title: "Action Failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setActionLoadingId(null);
      setIsSubmittingDisapproval(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative h-10 w-10 rounded-full"
            aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
            title={`Notifications (${unreadCount} unread)`}
          >
            {isLoading ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Bell className="h-5 w-5" aria-hidden="true" />}
            {unreadCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="w-[min(26rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] p-0 rounded-2xl shadow-xl"
        >
          <div className="flex max-h-[min(34rem,75vh)] flex-col overflow-hidden">
            {/* Header */}
            <DropdownMenuLabel className="flex items-center justify-between gap-2 pb-2 pt-3 px-4">
              <div>
                <span className="font-semibold text-base">Notifications</span>
                <NotificationPropertyClockSubtitle />
              </div>
              {unreadCount > 0 ? (
                <button
                  type="button"
                  className="text-xs text-primary font-medium hover:underline"
                  onClick={() => markRead()}
                >
                  Mark all read
                </button>
              ) : null}
            </DropdownMenuLabel>

            {/* Optional Device Alert / App Badge Banner */}
            {permissionNeeded && (
              <div className="flex items-center justify-between gap-2 border-b bg-primary/10 px-4 py-2 text-xs">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <BellRing className="h-3.5 w-3.5 text-primary" />
                  Enable device alerts & badge?
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const granted = await requestDeviceNotificationPermissionAndSubscribe();
                    if (granted) {
                      setPermissionNeeded(false);
                      toast({
                        title: "Device Alerts Enabled",
                        description: "You will receive real-time notifications and app icon badges on this device.",
                      });
                    }
                  }}
                  className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors"
                >
                  Enable
                </button>
              </div>
            )}

            {/* Filter Tabs */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 border-b bg-muted/40 text-xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setFilter("all")}
                className={cn(
                  "rounded-full px-3 py-1 font-medium transition-colors shrink-0",
                  filter === "all"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-muted"
                )}
              >
                All ({notifications.length})
              </button>
              <button
                type="button"
                onClick={() => setFilter("attendance")}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors shrink-0",
                  filter === "attendance"
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-muted"
                )}
              >
                <UserCheck className="h-3.5 w-3.5" />
                Attendance ({attendanceCount})
              </button>
              <button
                type="button"
                onClick={() => setFilter("topup")}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition-colors shrink-0",
                  filter === "topup"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-muted"
                )}
              >
                <PackagePlus className="h-3.5 w-3.5" />
                Stock Top-Ups ({topUpCount})
                {pendingTopUpCount > 0 && (
                  <span className={cn(
                    "ml-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold",
                    filter === "topup" ? "bg-white text-emerald-700" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                  )}>
                    {pendingTopUpCount}
                  </span>
                )}
              </button>
            </div>

            <DropdownMenuSeparator className="m-0" />

            {/* List */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain divide-y divide-border/60">
              {error ? (
                <div
                  className="flex items-center gap-2 p-4 text-sm text-destructive cursor-pointer hover:bg-muted/50"
                  onClick={() => void mutate()}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Unable to load notifications. Retry
                </div>
              ) : displayedNotifications.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  {filter === "topup"
                    ? "No stock top-up notifications found."
                    : filter === "attendance"
                    ? "No attendance notifications found."
                    : "No notifications right now."}
                </div>
              ) : (
                displayedNotifications.map((item, index) => {
                  const group = formatPropertyDateGroup(item.created_at);
                  const previousGroup = index > 0 ? formatPropertyDateGroup(displayedNotifications[index - 1].created_at) : null;

                  const isTopUp = item.type === "inventory_topup";
                  const isCheckIn = item.type === "attendance_check_in";
                  const isCheckOut = item.type === "attendance_check_out";
                  const isShiftReminder = item.type === "shift_reminder";
                  const legacySchedule = isShiftReminder ? parseLegacyShiftReminderMessage(item.message) : {};
                  const shiftStartTime = item.metadata?.startTime ?? legacySchedule.startTime;
                  const shiftEndTime = item.metadata?.endTime;
                  const shiftName = item.metadata?.scheduleName ?? legacySchedule.scheduleName;
                  const shiftZone = item.metadata?.timeZone ?? PROPERTY_TIME_ZONE;
                  const shiftDate = item.metadata?.operationalDate ?? getPropertyDateKey(item.created_at, shiftZone);
                  const status = item.metadata?.status ?? "pending_review";
                  const hasEvidence = Boolean(item.metadata?.evidencePathname);

                  return (
                    <div key={item.id}>
                      {group !== previousGroup && (
                        <div className="sticky top-0 z-10 border-b bg-muted/90 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                          {group}
                        </div>
                      )}

                      <div
                        onClick={() => {
                          if (!item.read_at) markRead(item.id);
                        }}
                        className={cn(
                          "relative p-3.5 transition-colors text-sm hover:bg-muted/40",
                          !item.read_at && "bg-muted/15 font-normal",
                          isTopUp && "border-l-4 border-l-emerald-500",
                          isCheckIn && "border-l-4 border-l-emerald-500",
                          isCheckOut && "border-l-4 border-l-blue-500"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {isTopUp ? (
                              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                <Package className="h-3.5 w-3.5" />
                              </div>
                            ) : isCheckIn ? (
                              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                <LogIn className="h-3.5 w-3.5" />
                              </div>
                            ) : isCheckOut ? (
                              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                <LogOut className="h-3.5 w-3.5" />
                              </div>
                            ) : (
                              <span
                                className={cn(
                                  "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                                  item.read_at ? "bg-muted" : "bg-primary"
                                )}
                                aria-hidden="true"
                              />
                            )}
                            <span className="font-semibold text-foreground text-sm leading-tight">
                              {item.title}
                            </span>
                          </div>

                          {/* Status Badge for Top-Ups and Attendance */}
                          {isTopUp ? (
                            <div>
                              {status === "approved" ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                                  <Check className="h-3 w-3" /> Approved
                                </span>
                              ) : status === "disapproved" ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                                  <X className="h-3 w-3" /> Reverted
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                                  <Clock className="h-3 w-3" /> Pending Review
                                </span>
                              )}
                            </div>
                          ) : isCheckIn ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                              <LogIn className="h-3 w-3" /> Check-In
                            </span>
                          ) : isCheckOut ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
                              <LogOut className="h-3 w-3" /> Check-Out
                            </span>
                          ) : null}
                        </div>

                        {/* Message */}
                        {isShiftReminder && shiftStartTime ? (
                          <NotificationShiftReminderDetails
                            shiftName={shiftName}
                            shiftStartTime={shiftStartTime}
                            shiftEndTime={shiftEndTime}
                            shiftZone={shiftZone}
                            shiftDate={shiftDate}
                            fallbackMessage={item.message}
                          />
                        ) : (
                          <p className="mt-1 text-xs text-muted-foreground leading-relaxed pl-8">
                            {item.message}
                          </p>
                        )}

                        {/* Evidence preview button */}
                        {isTopUp && hasEvidence && (
                          <div className="mt-2 pl-8">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEvidenceModalUrl(`/api/inventory/evidence?pathname=${encodeURIComponent(item.metadata!.evidencePathname!)}`);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/80 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 transition-colors"
                            >
                              <ImageIcon className="h-3.5 w-3.5" />
                              View Delivery / Receipt Evidence
                            </button>
                          </div>
                        )}

                        {/* Action buttons for pending top-ups */}
                        {isTopUp && status === "pending_review" && (
                          <div
                            className="mt-2.5 flex items-center gap-2 border-t pt-2.5 pl-8"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={Boolean(actionLoadingId)}
                              onClick={() => handleTopUpAction(item, "approve")}
                              className="h-7 rounded-xl border-emerald-300 bg-emerald-50/60 px-3 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200"
                            >
                              {actionLoadingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                              ) : (
                                <Check className="h-3.5 w-3.5 mr-1" />
                              )}
                              Approve
                            </Button>

                            <Button
                              size="sm"
                              variant="outline"
                              disabled={Boolean(actionLoadingId)}
                              onClick={() => {
                                setDisapproveModalItem(item);
                                setDisapproveReason("");
                              }}
                              className="h-7 rounded-xl border-rose-300 bg-rose-50/60 px-3 text-xs font-medium text-rose-800 hover:bg-rose-100 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200"
                            >
                              <X className="h-3.5 w-3.5 mr-1" />
                              Disapprove
                            </Button>
                          </div>
                        )}

                        {/* Timestamp */}
                        <div className="mt-1.5 pl-8 text-[11px] text-muted-foreground/75">
                          <time dateTime={item.created_at}>
                            {formatPropertyTime(item.created_at)} · {PROPERTY_TIME_ZONE}
                          </time>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            {unreadCount === 0 && displayedNotifications.length > 0 ? (
              <div className="flex items-center gap-2 px-4 py-2 border-t text-xs text-muted-foreground bg-muted/20">
                <CheckCheck className="h-4 w-4" aria-hidden="true" /> All caught up
              </div>
            ) : null}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Full Evidence Image Modal */}
      <Dialog
        open={Boolean(evidenceModalUrl)}
        onOpenChange={(open) => !open && setEvidenceModalUrl(null)}
      >
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-xl rounded-2xl sm:rounded-3xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Stock Replenishment Evidence</DialogTitle>
            <DialogDescription>
              Attached photo of delivery invoice, receipt, or received goods.
            </DialogDescription>
          </DialogHeader>

          {evidenceModalUrl && (
            <div className="mt-2 flex max-h-[65vh] items-center justify-center overflow-auto rounded-2xl border bg-muted/30 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={evidenceModalUrl}
                alt="Delivery / Receipt Evidence"
                className="max-h-[60vh] w-auto rounded-xl object-contain shadow-md"
              />
            </div>
          )}

          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setEvidenceModalUrl(null)}
              className="rounded-2xl"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disapproval Reason Modal */}
      <Dialog
        open={Boolean(disapproveModalItem)}
        onOpenChange={(open) => !open && !isSubmittingDisapproval && setDisapproveModalItem(null)}
      >
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-md rounded-2xl sm:rounded-3xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-rose-600 dark:text-rose-400">
              Disapprove Stock Top-Up
            </DialogTitle>
            <DialogDescription>
              Disapproving this top-up will immediately revert the added stock balance and restore previous packaging prices.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 py-2">
            <div className="rounded-2xl bg-rose-50 p-3 text-xs text-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
              <p className="font-semibold">{disapproveModalItem?.title}</p>
              <p className="mt-0.5">{disapproveModalItem?.message}</p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="disapprove-reason" className="text-xs font-semibold">
                Reason for Disapproval <span className="text-destructive">*</span>
              </Label>
              <Input
                id="disapprove-reason"
                placeholder="e.g. Quantity overcounted, wrong item delivered, unapproved price"
                value={disapproveReason}
                onChange={(e) => setDisapproveReason(e.target.value)}
                autoFocus
                className="rounded-2xl"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              disabled={isSubmittingDisapproval}
              onClick={() => setDisapproveModalItem(null)}
              className="rounded-2xl"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!disapproveReason.trim() || isSubmittingDisapproval}
              onClick={() => {
                if (disapproveModalItem) {
                  setIsSubmittingDisapproval(true);
                  handleTopUpAction(disapproveModalItem, "disapprove", disapproveReason.trim());
                }
              }}
              className="rounded-2xl bg-rose-600 hover:bg-rose-700"
            >
              {isSubmittingDisapproval ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Reverting...
                </>
              ) : (
                "Disapprove & Revert Stock"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
