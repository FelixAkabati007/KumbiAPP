"use client";

import { useEffect, useState } from "react";
import { Download, Eye } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/currency";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface FolioSummary {
  gross_amount: number | string;
  complimentary_amount: number | string;
  paid_amount: number | string;
  balance: number | string;
}
interface Authorization {
  id: string;
  guest_name: string;
  scope: string;
  approved_amount: string;
  valid_until: string;
  reason: string;
  ceo_reference: string | null;
  status: string;
  created_at: string;
  used_amount: string;
  remaining_amount: string | null;
  hotel_waived?: string | number;
  restaurant_waived?: string | number;
  folio_waived?: boolean;
  room_id?: string | null;
  stay_nights?: number | null;
  room_waived?: boolean;
  folio_id?: string | null;
  folio_state?: "linked" | "pending_link";
  reservation_number?: string | null;
  reservation_status?: string | null;
  check_in_date?: string | null;
  check_out_date?: string | null;
  room_number?: string | null;
  room_type_name?: string | null;
  checked_out_at?: string | null;
}

function formatAuthorizationStatus(status: string): string {
  if (status === "used") return "Checked out";
  if (status === "active") return "Active";
  if (status === "revoked") return "Revoked";
  if (status === "expired") return "Expired";
  return status;
}

export function ComplimentaryAuthorizationsPanel() {
  const { user } = useAuth();
  const isAdminUser = user?.role === "admin";
  const [items, setItems] = useState<Authorization[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [guestName, setGuestName] = useState("");
  const [validUntil, setValidUntil] = useState(() => {
    const expiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const local = new Date(
      expiry.getTime() - expiry.getTimezoneOffset() * 60000,
    );
    return local.toISOString().slice(0, 16);
  });
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [scope, setScope] = useState("both");
  const [rooms, setRooms] = useState<
    Array<{
      id: string;
      room_number: string;
      room_type_id?: string;
      room_type_name: string;
      status: string;
      price: number;
    }>
  >([]);
  const [pendingReservations, setPendingReservations] = useState<
    Array<{
      id: string;
      reservation_number: string;
      first_name: string;
      last_name: string;
      room_type_id: string;
      room_type_name: string;
      room_id?: string | null;
      assigned_room_number?: string | null;
      is_vip?: boolean;
    }>
  >([]);
  const [linkedReservationId, setLinkedReservationId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [stayNights, setStayNights] = useState("1");
  const [activateStay, setActivateStay] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "used" | "revoked">("all");
  const [selected, setSelected] = useState<
    | (Authorization & {
        usage?: Array<{
          id: string;
          amount_used: string;
          transaction_type?: string;
          transaction_id?: string;
          applied_by?: string;
          applied_by_name?: string | null;
          applied_at?: string | null;
          note?: string | null;
          order_number?: string | null;
          order_status?: string | null;
          order_items?: Array<{
            name: string;
            quantity: number;
            price: number | string;
            category?: string | null;
          }>;
        }>;
        audit_log?: Array<{
          id: string;
          action: string;
          actor_id?: string;
          actor_name?: string | null;
          details?: { reason?: string; roomId?: string; checkedOutAt?: string; complimentaryAmount?: number };
          created_at: string;
        }>;
        folio_items?: Array<{
          id: string;
          category: string;
          description: string;
          quantity: number;
          total_amount: number | string;
          created_at: string;
        }>;
        folio_summary?: FolioSummary;
      })
    | null
  >(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = async () => {
    try {
      const response = await fetch("/api/admin/complimentary-authorizations");
      if (response.ok) {
        const rows = (await response.json()) as Authorization[];
        setItems(Array.isArray(rows) ? rows : []);
        setListError(null);
      } else {
        const err = (await response.json().catch(() => ({}))) as { error?: string };
        setListError(err.error || `Unable to load authorizations (${response.status}).`);
      }
    } catch {
      setListError("Unable to load authorizations.");
    }
  };

  const loadOptions = () => {
    void fetch("/api/hotels/rooms?status=available,dirty,cleaning")
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => setRooms(Array.isArray(data) ? data : []));
    void fetch("/api/hotels/reservations?status=confirmed")
      .then((response) => (response.ok ? response.json() : []))
      .then((data) =>
        setPendingReservations(
          Array.isArray(data) ? data.filter((r) => !r.is_vip) : [],
        ),
      );
  };

  useEffect(() => {
    void load();
    loadOptions();
    const refresh = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    const handleReservationRefresh = () => loadOptions();
    const handleAuthorizationRefresh = () => {
      void load();
      loadOptions();
    };
    window.addEventListener("reservationUpdated", handleReservationRefresh);
    window.addEventListener("complimentaryAuthorizationUpdated", handleAuthorizationRefresh);
    window.addEventListener("hotelDataUpdated", handleAuthorizationRefresh);
    return () => {
      window.clearInterval(refresh);
      window.removeEventListener("reservationUpdated", handleReservationRefresh);
      window.removeEventListener("complimentaryAuthorizationUpdated", handleAuthorizationRefresh);
      window.removeEventListener("hotelDataUpdated", handleAuthorizationRefresh);
    };
  }, []);

  const viewAuthorization = async (id: string) => {
    setDetailLoading(true);
    const response = await fetch(
      `/api/admin/complimentary-authorizations/${id}`,
    );
    if (response.ok) setSelected(await response.json());
    else setMessage("Unable to load authorization details.");
    setDetailLoading(false);
  };

  const downloadAuthorizations = () => {
    window.location.assign("/api/admin/complimentary-authorizations/export");
  };

  const revokeAuthorization = async (id: string) => {
    const response = await fetch("/api/admin/complimentary-authorizations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setMessage(
      response.ok
        ? "Authorization revoked."
        : data.error || "Unable to revoke authorization",
    );
    if (response.ok) await load();
  };

  const createAuthorization = async () => {
    if (!guestName.trim() || !reason.trim()) {
      setMessage("Guest and a business reason are required.");
      return;
    }
    const expiry = new Date(validUntil);
    if (!validUntil || Number.isNaN(expiry.getTime()) || expiry <= new Date()) {
      setMessage("Valid until must be a future date and time.");
      return;
    }
    setSaving(true);
    setMessage("");
    const response = await fetch("/api/admin/complimentary-authorizations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        guestName,
        scope,
        validUntil,
        reason,
        ceoReference: reference,
        reservationId: linkedReservationId || undefined,
        roomId: roomId || undefined,
        stayNights: roomId && !linkedReservationId ? Number(stayNights) : undefined,
        activateStay: Boolean(roomId && !linkedReservationId && activateStay),
      }),
    });
    const data = (await response.json().catch(() => ({}))) as Authorization & { error?: string };
    if (!response.ok)
      setMessage(data.error || "Unable to create authorization");
    else {
      const createdWithRoom = Boolean(roomId);
      const checkedInNow = Boolean(roomId && !linkedReservationId && activateStay);
      const wasLinkedExisting = Boolean(linkedReservationId);
      setGuestName("");
      setLinkedReservationId("");
      setRoomId("");
      setStayNights("1");
      setActivateStay(false);
      setValidUntil(() => {
        const expiry = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const local = new Date(
          expiry.getTime() - expiry.getTimezoneOffset() * 60000,
        );
        return local.toISOString().slice(0, 16);
      });
      setReason("");
      setReference("");
      setMessage(
        checkedInNow
          ? "VIP authorization created and guest checked into the assigned room with accommodation exempted."
          : wasLinkedExisting
            ? "VIP authorization linked to the existing reservation with Exemption payment method ready in Check-In."
            : createdWithRoom
              ? "VIP authorization created. The assigned room and VIP / Complimentary Exemption payment option are ready in Check-In."
              : "Authorization created and available for VIP / Complimentary Exemption in Check-In.",
      );
      window.dispatchEvent(new Event("reservationUpdated"));
      window.dispatchEvent(new CustomEvent("complimentaryAuthorizationUpdated", { detail: data }));
      await load();
    }
    setSaving(false);
  };

  return (
    <Card className="border-emerald-200 bg-white/80">
      <CardHeader className="space-y-2 p-4 sm:p-6">
        <CardTitle className="text-lg text-emerald-900 sm:text-xl">
          VIP / Complimentary Exceptions
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Reception can create and operate approved stays. Admin can review the
          audit log, extend, or revoke any exception.
        </p>
      </CardHeader>
      <CardContent className="space-y-5 p-4 sm:p-6">
        <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-white via-emerald-50 to-emerald-100 p-4 text-emerald-950 shadow-sm">
          <p className="text-sm font-semibold">
            How complimentary usage affects finance and stock
          </p>
          <p className="mt-1 text-sm leading-6 text-emerald-900/80">
            Gross Value is the normal selling price before an exception.
            Complimentary is the amount waived for the guest. Net Collected is
            what the guest actually pays. Cost is the real food, beverage,
            room-service, event, or operating cost consumed. Net Impact is Net
            Collected minus Cost.
          </p>
          <p className="mt-2 text-sm leading-6 text-emerald-900/80">
            <span className="font-semibold">Stock rule:</span> approvals only
            waive charges. The fulfilled restaurant, hotel, or event order still
            deducts its normal recipe or inventory quantities, exactly once.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Input
            aria-label="Guest name"
            placeholder="Guest name"
            value={guestName}
            onChange={(event) => setGuestName(event.target.value)}
          />
          <Input
            aria-label="Valid until"
            type="datetime-local"
            className="[color-scheme:light]"
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
          <select
            aria-label="Scope"
            className="h-10 rounded-md border bg-background px-3 text-sm"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            <option value="both">Hotel and restaurant</option>
            <option value="hotel">Hotel</option>
            <option value="restaurant">Restaurant</option>
            <option value="event">Event Organization</option>
          </select>
          <select
            aria-label="Link existing confirmed reservation"
            className="h-10 min-w-0 rounded-md border bg-background px-3 text-sm"
            value={linkedReservationId}
            onChange={(event) => {
              const nextResId = event.target.value;
              setLinkedReservationId(nextResId);
              const matched = pendingReservations.find((r) => r.id === nextResId);
              if (matched) {
                setGuestName(`${matched.first_name} ${matched.last_name}`.trim());
                setRoomId(matched.room_id || "");
                setActivateStay(false);
              } else {
                setRoomId("");
              }
            }}
          >
            <option value="">New / unlinked VIP guest</option>
            {pendingReservations.map((res) => (
              <option key={res.id} value={res.id}>
                {res.reservation_number} · {res.first_name} {res.last_name} · {res.room_type_name}
                {res.assigned_room_number ? ` (Room ${res.assigned_room_number})` : ""}
              </option>
            ))}
          </select>
          <select
            aria-label="VIP room"
            className="h-10 min-w-0 rounded-md border bg-background px-3 text-sm"
            value={roomId}
            onChange={(event) => setRoomId(event.target.value)}
            disabled={Boolean(
              linkedReservationId &&
                pendingReservations.find((r) => r.id === linkedReservationId)?.room_id,
            )}
          >
            <option value="">
              {linkedReservationId
                ? "Assign room at check-in (or pick matching room)"
                : "No room stay / link later"}
            </option>
            {rooms
              .filter((room) => {
                if (!linkedReservationId) return true;
                const linkedRes = pendingReservations.find((r) => r.id === linkedReservationId);
                return !linkedRes || !room.room_type_id || room.room_type_id === linkedRes.room_type_id;
              })
              .map((room) => (
                <option key={room.id} value={room.id}>
                  Room {room.room_number} · {room.room_type_name} · {room.status}
                </option>
              ))}
          </select>
          {roomId && !linkedReservationId && (
            <Input
              aria-label="Stay nights"
              type="number"
              min="1"
              max="90"
              value={stayNights}
              onChange={(event) => setStayNights(event.target.value)}
              placeholder="Number of nights"
            />
          )}
          {roomId && !linkedReservationId && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={activateStay}
                onChange={(event) => setActivateStay(event.target.checked)}
              />{" "}
              Check guest in immediately
            </label>
          )}
          <Input
            aria-label="CEO reference"
            placeholder="CEO reference (optional)"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          <Textarea
            aria-label="Business reason"
            className="sm:col-span-2 lg:col-span-3"
            placeholder="Business reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button
            className="w-full sm:w-auto"
            onClick={() => void createAuthorization()}
            disabled={saving || !guestName || !validUntil || !reason}
          >
            {saving ? "Creating..." : "Create authorization"}
          </Button>
          {message && (
            <p className="text-sm text-muted-foreground" role="status">
              {message}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">Authorized exceptions</p>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Filter exceptions by status">
              {(
                [
                  { id: "all", label: "All" },
                  { id: "active", label: "Active" },
                  { id: "used", label: "Checked out" },
                  { id: "revoked", label: "Revoked" },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.id}
                  type="button"
                  size="sm"
                  variant={statusFilter === tab.id ? "default" : "outline"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setStatusFilter(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={downloadAuthorizations}
            disabled={!items.length}
          >
            <Download className="mr-2 h-4 w-4" /> Download CSV
          </Button>
        </div>
        <div
          className="vertical-scroll-panel max-h-80 space-y-2 rounded-lg border border-border/60 bg-muted/10 p-2 pr-1.5"
          aria-label="Authorized exceptions list"
        >
          {listError ? (
            <p className="p-2 text-sm text-destructive" role="alert">
              {listError}
            </p>
          ) : items.filter((item) => statusFilter === "all" || item.status === statusFilter).length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {items.length === 0
                ? "No complimentary authorizations recorded."
                : "No authorizations match the selected status filter."}
            </p>
          ) : (
            items
              .filter((item) => statusFilter === "all" || item.status === statusFilter)
              .map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-medium">
                    {item.guest_name} · {item.scope}
                    {item.room_number ? ` · Room ${item.room_number}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {item.reason} ·{" "}
                    {item.status === "used" && item.checked_out_at
                      ? `Ended at checkout ${new Date(item.checked_out_at).toLocaleString()}`
                      : `Expires ${new Date(item.valid_until).toLocaleString()}`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Used complimentary value {formatCurrency(item.used_amount)}
                    {item.reservation_number ? ` · ${item.reservation_number}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={item.status === "active" ? "default" : "secondary"}
                  >
                    {formatAuthorizationStatus(item.status)}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void viewAuthorization(item.id)}
                    disabled={detailLoading}
                  >
                    <Eye className="mr-1 h-4 w-4" /> View
                  </Button>
                  {isAdminUser && item.status === "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void revokeAuthorization(item.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </CardContent>
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Complimentary authorization details</DialogTitle>
            <DialogDescription>
              Audit view and ledger usage for this authorized exception.
            </DialogDescription>
          </DialogHeader>
          {selected && (
            <div className="space-y-4 text-sm">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground">Guest</p>
                  <p className="font-medium">{selected.guest_name}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Scope</p>
                  <p className="font-medium capitalize">{selected.scope}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Used</p>
                  <p className="font-medium">
                    {formatCurrency(selected.used_amount)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Remaining</p>
                  <p className="font-medium">
                    {selected.remaining_amount === null ||
                    selected.remaining_amount === undefined ||
                    Number(selected.approved_amount) <= 0
                      ? "Uncapped"
                      : formatCurrency(selected.remaining_amount)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Status</p>
                  <Badge
                    variant={
                      selected.status === "active" ? "default" : "secondary"
                    }
                  >
                    {formatAuthorizationStatus(selected.status)}
                  </Badge>
                </div>
              </div>
              <div>
                <p className="text-muted-foreground">Business reason</p>
                <p className="mt-1 leading-6">{selected.reason}</p>
              </div>
              <div className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-3">
                <div>
                  <p className="text-xs text-muted-foreground">Room / Stay Waived</p>
                  <p className="font-semibold">
                    {formatCurrency(selected.hotel_waived ?? 0)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Restaurant &amp; Drinks Waived</p>
                  <p className="font-semibold">
                    {formatCurrency(selected.restaurant_waived ?? 0)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Total Complimentary Used</p>
                  <p className="font-semibold">
                    {formatCurrency(selected.used_amount)}
                  </p>
                </div>
              </div>
              {(selected.room_id || selected.stay_nights || selected.reservation_number) && (
                <div className="rounded-md border bg-muted/30 p-3 space-y-1">
                  <p className="font-medium">VIP stay controls</p>
                  <p className="text-muted-foreground">
                    {selected.reservation_number ? `${selected.reservation_number} · ` : ""}
                    Room: {selected.room_number ? `Room ${selected.room_number}` : selected.room_id || "Booking pending"}
                    {selected.room_type_name ? ` (${selected.room_type_name})` : ""}
                    {selected.stay_nights ? ` · ${selected.stay_nights} night(s)` : ""}
                  </p>
                  <p className="text-muted-foreground">
                    Room waiver:{" "}
                    {selected.room_waived ? "Automatic" : "Not enabled"} · Folio
                    waiver:{" "}
                    {selected.folio_waived ? "Automatic" : "Not enabled"}
                    {selected.reservation_status ? ` · Stay status: ${selected.reservation_status}` : ""}
                  </p>
                  {selected.checked_out_at && (
                    <p className="text-xs font-medium text-muted-foreground">
                      Session ended at check-out: {new Date(selected.checked_out_at).toLocaleString()}
                    </p>
                  )}
                </div>
              )}
              <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">
                <div>
                  <p className="text-muted-foreground">Valid until</p>
                  <p>{new Date(selected.valid_until).toLocaleString()}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Created</p>
                  <p>{new Date(selected.created_at).toLocaleString()}</p>
                </div>
              </div>
              <div>
                <p className="mb-2 font-medium">Admin activity log</p>
                {selected.audit_log?.length ? (
                  <div className="space-y-2">
                    {selected.audit_log.map((entry) => (
                      <div key={entry.id} className="rounded-md border p-2">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium">
                            {entry.action}
                            {entry.actor_name ? ` · ${entry.actor_name}` : ""}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {new Date(entry.created_at).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {entry.details?.reason ||
                            entry.details?.roomId ||
                            "Activity recorded"}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    No audit activity recorded.
                  </p>
                )}
              </div>
              {selected.folio_summary && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                  <p className="font-semibold text-emerald-950">
                    Default guest folio
                  </p>
                  {selected.folio_state === "pending_link" ? (
                    <p className="mt-2 text-sm text-emerald-800">
                      Folio pending — link or activate a stay to use the
                      app&apos;s default folio.
                    </p>
                  ) : (
                    <>
                      <p className="mt-1 text-xs text-emerald-800">
                        Folio ID: {selected.folio_id}
                      </p>
                      <div className="mt-3 grid gap-3 sm:grid-cols-4">
                        <div>
                          <p className="text-xs text-emerald-800">
                            Gross charges
                          </p>
                          <p className="text-lg font-bold text-emerald-950">
                            {formatCurrency(
                              selected.folio_summary.gross_amount,
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-emerald-800">
                            Complimentary used
                          </p>
                          <p className="text-lg font-bold text-emerald-950">
                            {formatCurrency(
                              selected.folio_summary.complimentary_amount,
                            )}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-emerald-800">Paid</p>
                          <p className="text-lg font-bold text-emerald-950">
                            {formatCurrency(selected.folio_summary.paid_amount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-emerald-800">
                            Outstanding balance
                          </p>
                          <p className="text-lg font-bold text-emerald-950">
                            {formatCurrency(selected.folio_summary.balance)}
                          </p>
                        </div>
                      </div>
                      {selected.folio_items?.length ? (
                        <div className="mt-4 space-y-2 border-t border-emerald-200 pt-3">
                          {selected.folio_items.map((item) => (
                            <div
                              key={item.id}
                              className="flex justify-between gap-3 text-sm"
                            >
                              <span>
                                {item.description} · {item.quantity} ×{" "}
                                {item.category}
                              </span>
                              <span className="font-medium">
                                {formatCurrency(item.total_amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-3 text-sm text-emerald-800">
                          No services, food, or beverage charges have been
                          posted.
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
              <div>
                <p className="mb-2 font-medium">Usage history (VIP spendings)</p>
                {selected.usage?.length ? (
                  <div className="space-y-2">
                    {selected.usage.map((usage) => (
                      <div
                        key={usage.id}
                        className="space-y-1.5 rounded-md border p-2.5"
                      >
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <span className="font-medium capitalize">
                              {usage.transaction_type || "Usage"}
                            </span>
                            {usage.order_number ? ` · ${usage.order_number}` : ""}
                            {usage.applied_by_name ? ` · by ${usage.applied_by_name}` : ""}
                            {usage.applied_at && (
                              <span className="ml-2 text-xs text-muted-foreground">
                                {new Date(usage.applied_at).toLocaleString()}
                              </span>
                            )}
                          </div>
                          <span className="font-semibold">
                            {formatCurrency(usage.amount_used)}
                          </span>
                        </div>
                        {usage.note && (
                          <p className="text-xs text-muted-foreground">{usage.note}</p>
                        )}
                        {usage.order_items && usage.order_items.length > 0 && (
                          <div className="space-y-1 border-t pt-1.5 text-xs text-muted-foreground">
                            {usage.order_items.map((item, idx) => (
                              <div key={`${usage.id}-item-${idx}`} className="flex justify-between gap-2">
                                <span>
                                  {item.quantity} × {item.name}
                                </span>
                                <span>
                                  {formatCurrency(Number(item.price) * Number(item.quantity))}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground">No usage recorded.</p>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
