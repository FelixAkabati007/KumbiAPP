"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Plus, ArrowLeft, DoorOpen, DoorClosed, Users, XCircle, Home, Edit2 } from "lucide-react";
import { RoleGuard } from "@/components/role-guard";
import { useAuth } from "@/components/auth-provider";
import { hasPermission, type UserRole } from "@/lib/roles";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import { LiveSyncToolbar, useHotelLiveSync } from "@/components/hotels/live-sync";
import { isShortStayRoomType } from "@/lib/hotels/short-stay";
import { calculateHotelStayPricing } from "@/lib/hotels/stay-pricing";
import { useSettings } from "@/components/settings-provider";
import { StatutoryLevyTotalsSection } from "@/components/receipt/statutory-levy-totals-section";

interface Reservation {
  id: string;
  reservation_number: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  check_in_date: string;
  check_out_date: string;
  number_of_guests: number;
  status: string;
  total_price: number;
  base_subtotal?: number | null;
  tax_amount?: number | null;
  room_type_name: string;
  group_booking_reference?: string | null;
  stay_type?: "overnight" | "short_stay";
  checkout_due_at?: string | null;
}

interface RoomType {
  id: string;
  name: string;
  base_price: number;
}

interface GuestProfile {
  id: string;
  first_name: string;
  last_name: string;
  email?: string | null;
  phone?: string | null;
  id_type?: string | null;
  id_number?: string | null;
  country?: string | null;
  address?: string | null;
  emergency_contact?: string | null;
}

function ReservationsPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { settings: appSettings } = useSettings();
  const canManageCheckIn = Boolean(user && hasPermission(user.role as UserRole, "checkIn"));
  const canManageCheckOut = Boolean(user && hasPermission(user.role as UserRole, "checkOut"));
  const canAccessRooms = Boolean(user && hasPermission(user.role as UserRole, "rooms"));
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [roomTypes, setRoomTypes] = useState<RoomType[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showNewReservationDialog, setShowNewReservationDialog] = useState(false);
  const [isReviewingReservation, setIsReviewingReservation] = useState(false);
  const [showGuestDirectory, setShowGuestDirectory] = useState(false);
  const [guestSearch, setGuestSearch] = useState("");
  const [guests, setGuests] = useState<GuestProfile[]>([]);
  const [loadingGuests, setLoadingGuests] = useState(false);
  const [editingGuest, setEditingGuest] = useState<GuestProfile | null>(null);
  const [selectedExistingGuestId, setSelectedExistingGuestId] = useState<string | null>(null);
  const [savingGuest, setSavingGuest] = useState(false);
  const [cancellingTarget, setCancellingTarget] = useState<Reservation | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [isCancellingReservation, setIsCancellingReservation] = useState(false);
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    emergencyContact: "",
    checkInDate: "",
    checkOutDate: "",
    numberOfGuests: 1,
    roomCount: 1,
    roomTypeId: "",
  });
  const { toast } = useToast();

  const fetchReservations = async () => {
    try {
      const response = await fetch("/api/hotels/reservations", { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch reservations");
      const data = await response.json();
      setReservations(data);
    } catch (error) {
      console.error("Error fetching reservations:", error);
      toast({
        title: "Error",
        description: "Failed to load reservations",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReservations();

    const fetchRoomTypes = async () => {
      try {
        const response = await fetch("/api/hotels/room-types", { cache: "no-store" });
        if (!response.ok) throw new Error("Failed to fetch room types");
        const data = await response.json();
        setRoomTypes(data);
      } catch (error) {
        console.error("Error fetching room types:", error);
      }
    };

    fetchRoomTypes();

    const handleReservationUpdate = () => { void fetchReservations(); };
    window.addEventListener("reservationUpdated", handleReservationUpdate);
    window.addEventListener("hotelDataUpdated", handleReservationUpdate);
    return () => {
      window.removeEventListener("reservationUpdated", handleReservationUpdate);
      window.removeEventListener("hotelDataUpdated", handleReservationUpdate);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateReservation = async () => {
    if (!formData.firstName || !formData.phone || !formData.checkInDate || !formData.checkOutDate || !formData.roomTypeId || !formData.numberOfGuests || formData.numberOfGuests < 1) {
      toast({
        title: "Error",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }

    const checkIn = new Date(`${formData.checkInDate}T00:00:00`);
    const checkOut = new Date(`${formData.checkOutDate}T00:00:00`);
    const selectedRoomType = roomTypes.find((roomType) => roomType.id === formData.roomTypeId);
    const isShortStay = isShortStayRoomType(selectedRoomType?.name);
    if (isShortStay && formData.checkInDate !== formData.checkOutDate) {
  toast({
  title: "Short stay booking rule",
  description: "Short-stay bookings include two hours. Guests may check out anytime after check-in; each additional 2 hours 10 minutes adds another room-rate block.",
  variant: "destructive",
  });
  return;
  }
  if (!isShortStay && checkOut <= checkIn) {
  toast({
        title: "Error",
        description: "Check-out date must be after check-in date",
        variant: "destructive",
      });
      return;
    }

    if (!isReviewingReservation) {
      setIsReviewingReservation(true);
      return;
    }

    setSubmitting(true);
    try {
      let guestId = selectedExistingGuestId;
      if (!guestId) {
        const guestResponse = await fetch("/api/hotels/guests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            firstName: formData.firstName,
            lastName: formData.lastName,
            email: formData.email,
            phone: formData.phone,
            emergencyContact: formData.emergencyContact,
          }),
        });

        if (!guestResponse.ok) {
          const payload = await guestResponse.json().catch(() => null);
          throw new Error(payload?.error || "Failed to create guest");
        }
        const guest = await guestResponse.json();
        guestId = guest.id;
      }

      const roomType = roomTypes.find((rt) => rt.id === formData.roomTypeId);
      const reservationPricing = roomType
        ? calculateHotelStayPricing({
            basePricePerNight: Number(roomType.base_price),
            checkInDate: formData.checkInDate,
            checkOutDate: formData.checkOutDate,
            stayType: isShortStay ? "short_stay" : "overnight",
            roomsCount: formData.roomCount,
            taxConfig: appSettings.system.taxConfiguration,
          })
        : null;

      const isGroupBooking = formData.roomCount > 1;
      const reservationResponse = await fetch(isGroupBooking ? "/api/hotels/reservations/group" : "/api/hotels/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guestId,
          roomTypeId: formData.roomTypeId,
          checkInDate: formData.checkInDate,
          checkOutDate: formData.checkOutDate,
          numberOfGuests: formData.numberOfGuests,
          roomCount: formData.roomCount,
          totalPrice: reservationPricing?.totalPayable ?? 0,
          source: "walk_in",
          stayType: isShortStay ? "short_stay" : "overnight",
        }),
      });

      if (!reservationResponse.ok) {
        const payload = await reservationResponse.json().catch(() => null);
        throw new Error(payload?.error || "Failed to create reservation");
      }
      const reservation = await reservationResponse.json();
      const createdRef =
        reservation?.group?.booking_reference ||
        reservation?.reservation_number ||
        "Booking";

      toast({
        title: "Success",
        description: isGroupBooking
          ? `Group booking ${createdRef} (${formData.roomCount} rooms) created for ${formData.firstName} ${formData.lastName}`
          : `Reservation ${createdRef} created for ${formData.firstName} ${formData.lastName}`,
      });
      window.dispatchEvent(new Event("reservationUpdated"));
      setShowNewReservationDialog(false);
      setIsReviewingReservation(false);
      setSelectedExistingGuestId(null);
      setFormData({
        firstName: "",
        lastName: "",
        email: "",
        phone: "",
        emergencyContact: "",
        checkInDate: "",
        checkOutDate: "",
        numberOfGuests: 1,
        roomCount: 1,
        roomTypeId: "",
      });
      await fetchReservations();
    } catch (error) {
      console.error("[v0] Error creating reservation:", error);
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Failed to create reservation. Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const fetchGuestDirectory = async (searchText = guestSearch) => {
    setLoadingGuests(true);
    try {
      const qs = searchText.trim() ? `?search=${encodeURIComponent(searchText.trim())}` : "";
      const response = await fetch(`/api/hotels/guests${qs}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Failed to fetch guest directory");
      setGuests(await response.json());
    } catch (error) {
      toast({
        title: "Error",
        description: error instanceof Error ? error.message : "Could not load guest directory.",
        variant: "destructive",
      });
    } finally {
      setLoadingGuests(false);
    }
  };

  const handleSaveGuestProfile = async () => {
    if (!editingGuest || !editingGuest.first_name?.trim()) return;
    setSavingGuest(true);
    try {
      const response = await fetch(`/api/hotels/guests/${editingGuest.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: editingGuest.first_name,
          lastName: editingGuest.last_name ?? "",
          email: editingGuest.email ?? "",
          phone: editingGuest.phone ?? "",
          idType: editingGuest.id_type ?? "",
          idNumber: editingGuest.id_number ?? "",
          country: editingGuest.country ?? "",
          address: editingGuest.address ?? "",
          emergencyContact: editingGuest.emergency_contact ?? "",
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Failed to update guest profile");
      toast({ title: "Guest updated", description: `${payload.first_name} ${payload.last_name || ""} saved.` });
      setEditingGuest(null);
      await Promise.all([fetchGuestDirectory(), fetchReservations()]);
    } catch (error) {
      toast({
        title: "Update failed",
        description: error instanceof Error ? error.message : "Unable to update guest profile",
        variant: "destructive",
      });
    } finally {
      setSavingGuest(false);
    }
  };

  const handleConfirmCancelReservation = async () => {
    if (!cancellingTarget || !cancelReason.trim()) return;
    setIsCancellingReservation(true);
    try {
      const response = await fetch(`/api/hotels/reservations/${cancellingTarget.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Cancellation failed");
      toast({
        title: "Reservation Cancelled",
        description: `Booking ${cancellingTarget.reservation_number} has been cancelled.`,
      });
      setCancellingTarget(null);
      setCancelReason("");
      window.dispatchEvent(new Event("reservationUpdated"));
      await fetchReservations();
    } catch (error) {
      toast({
        title: "Unable to cancel reservation",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsCancellingReservation(false);
    }
  };

  const liveSync = useHotelLiveSync(fetchReservations);
  const pendingArrivalCount = reservations.filter(
    (res) => res.status === "confirmed" || res.status === "pending",
  ).length;
  const checkedInCount = reservations.filter((res) => res.status === "checked_in").length;

  return (
    <div className="flex min-h-screen w-full flex-col bg-gradient-to-br from-orange-50 via-amber-50 to-yellow-100 dark:from-orange-950 dark:via-amber-950 dark:to-yellow-950">
      <header className="workspace-navbar border-orange-200 bg-white/90 dark:border-orange-700 dark:bg-gray-900/90">
        <div className="workspace-navbar-inner">
          <div className="workspace-navbar-brand">
            <Button
              onClick={() => router.back()}
              variant="outline"
              size="icon"
              aria-label="Back to dashboard"
              className="h-10 w-10 shrink-0 rounded-full border-orange-200 hover:bg-orange-100 dark:border-orange-700 dark:hover:bg-orange-900/30"
            >
              <ArrowLeft className="h-4 w-4 text-orange-600 dark:text-orange-400" />
            </Button>
            <LogoDisplay size="sm" />
            <div className="min-w-0">
              <p className="hidden truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-orange-700 dark:text-orange-300 sm:block">
                Hotel Booking &amp; Reservations
              </p>
              <h2 className="min-w-0 truncate text-base font-bold tracking-tight sm:text-xl md:text-2xl">Reservations</h2>
            </div>
          </div>
          <div className="workspace-navbar-actions">
            <PropertyClock compact />
            {canAccessRooms && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => router.push("/hotels/rooms")}
                className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
              >
                <Home className="mr-1.5 h-4 w-4" />
                Rooms
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setShowGuestDirectory(true);
                void fetchGuestDirectory("");
              }}
              className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
            >
              <Users className="mr-1.5 h-4 w-4" />
              Guests
            </Button>
            {(canManageCheckIn || canManageCheckOut) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  router.push(
                    pendingArrivalCount === 0 && checkedInCount > 0 && canManageCheckOut
                      ? "/hotels/check-in?tab=check-out"
                      : "/hotels/check-in",
                  )
                }
                className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
              >
                <DoorOpen className="mr-1.5 h-4 w-4" />
                <span>Check-In / Out</span>
                {(pendingArrivalCount > 0 || checkedInCount > 0) && (
                  <span className="ml-1.5 inline-flex items-center rounded-full bg-orange-100 px-1.5 py-0.5 text-[11px] font-semibold text-orange-900 dark:bg-orange-900/50 dark:text-orange-200">
                    {pendingArrivalCount}/{checkedInCount}
                  </span>
                )}
              </Button>
            )}
            <LiveSyncToolbar connected={liveSync.connected} refreshing={liveSync.refreshing} onRefresh={() => void liveSync.refresh()} />
            <Button
              size="sm"
              onClick={() => {
                setSelectedExistingGuestId(null);
                setIsReviewingReservation(false);
                setShowNewReservationDialog(true);
              }}
              className="h-9 rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 text-white shadow-md hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              New Reservation
            </Button>
          </div>
        </div>
      </header>

      <div className="workspace-page-container flex-1 space-y-4 p-3 pt-4 sm:p-4 md:p-8 md:pt-6">

      <section
        aria-label="No-show and refund policy"
        className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-green-50 px-4 py-3 text-emerald-950 shadow-sm sm:px-5 sm:py-4"
      >
        <p className="text-sm font-semibold sm:text-base">No-show and refund policy</p>
        <p className="mt-1 text-xs leading-relaxed text-emerald-900 sm:text-sm">
          After making a reservation, guests are expected to arrive within a reasonable period of the confirmed booking time. Failure to arrive within this grace period will result in the booking being classified as a no-show, and the payment will be deemed non-refundable.
        </p>
      </section>

      <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border-orange-200 dark:border-orange-700 rounded-3xl">
        <CardHeader>
          <CardTitle>Reservation List</CardTitle>
          <CardDescription>Manage all guest reservations</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-4">
              {[...Array(5)].map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : reservations.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              No reservations found
            </div>
          ) : (
            <div
              className="vertical-scroll-panel max-h-[min(65dvh,42rem)] rounded-xl border border-orange-100 dark:border-orange-800"
              aria-label="Reservation list"
            >
              <table className="w-full min-w-[760px] text-sm">
                <thead className="sticky top-0 z-10 border-b bg-white dark:bg-gray-800">
                  <tr>
                    <th className="text-left py-2 px-4">Reservation #</th>
                    <th className="text-left py-2 px-4">Guest Name</th>
                    <th className="text-left py-2 px-4">Check-in</th>
                    <th className="text-left py-2 px-4">Check-out</th>
                    <th className="text-left py-2 px-4">Guests</th>
                    <th className="text-left py-2 px-4">Room Type</th>
                    <th className="text-left py-2 px-4">Status</th>
                    <th className="text-left py-2 px-4">Price</th>
                    {(canManageCheckIn || canManageCheckOut) && (
                      <th className="text-right py-2 px-4">Front Desk</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {reservations.map((res) => (
                    <tr key={res.id} className="hover:bg-orange-50/50 dark:hover:bg-orange-900/20">
                      <td className="py-2 px-4 font-medium"><div>{res.reservation_number}</div>{res.group_booking_reference && <div className="text-xs text-orange-700">Group {res.group_booking_reference}</div>}</td>
                      <td className="py-2 px-4">{res.first_name} {res.last_name}</td>
                      <td className="py-2 px-4">{new Date(res.check_in_date).toLocaleDateString()}</td>
                      <td className="py-2 px-4">{new Date(res.check_out_date).toLocaleDateString()}</td>
                      <td className="py-2 px-4">{res.number_of_guests}</td>
                      <td className="py-2 px-4">{res.room_type_name}</td>
                      <td className="py-2 px-4">
                        <span className="inline-block px-3 py-1 rounded-full text-xs font-medium bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300">
                          {res.status}
                        </span>
                      </td>
                      <td className="py-2 px-4 font-medium">
                        <div>GHS {Number(res.total_price || 0).toFixed(2)}</div>
                        {Number(res.tax_amount || 0) > 0 && (
                          <div className="text-[11px] font-normal text-muted-foreground">
                            Incl. GRA tax GHS {Number(res.tax_amount).toFixed(2)}
                          </div>
                        )}
                      </td>
                      {(canManageCheckIn || canManageCheckOut) && (
                        <td className="py-2 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {(res.status === "confirmed" || res.status === "pending") && canManageCheckIn ? (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() =>
                                    router.push(
                                      `/hotels/check-in?tab=check-in&search=${encodeURIComponent(res.reservation_number)}`,
                                    )
                                  }
                                  className="h-8 rounded-2xl border-0 bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-md"
                                >
                                  <DoorOpen className="mr-1 h-3.5 w-3.5" />
                                  Check In
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => {
                                    setCancellingTarget(res);
                                    setCancelReason("");
                                  }}
                                  className="h-8 rounded-2xl border-0 bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-md"
                                >
                                  <XCircle className="mr-1 h-3.5 w-3.5" />
                                  Cancel
                                </Button>
                              </>
                            ) : res.status === "checked_in" && canManageCheckOut ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  router.push(
                                    `/hotels/check-in?tab=check-out&search=${encodeURIComponent(res.reservation_number)}`,
                                  )
                                }
                                className="h-8 rounded-full border-amber-200 text-amber-900 hover:bg-amber-100"
                              >
                                <DoorClosed className="mr-1 h-3.5 w-3.5" />
                                Check Out
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* New Reservation Dialog */}
      <Dialog open={showNewReservationDialog} onOpenChange={setShowNewReservationDialog}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-2xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>{isReviewingReservation ? "Verify Reservation Details" : "Create New Reservation"}</DialogTitle>
            <DialogDescription>
              {isReviewingReservation
                ? "Review the details below, then select Proceed to Book to finalize."
                : "Enter guest details to create a new reservation"}
            </DialogDescription>
          </DialogHeader>
          {isReviewingReservation && (
            <div className="rounded-lg border border-orange-200 bg-orange-50 p-3 text-sm dark:border-orange-700 dark:bg-orange-950/30">
              <p className="font-medium">{formData.firstName} {formData.lastName}</p>
              <p>{formData.checkInDate} to {formData.checkOutDate} · {formData.numberOfGuests} guest(s)</p>
              <p>{roomTypes.find((rt) => rt.id === formData.roomTypeId)?.name ?? "Room type not selected"}</p>
            </div>
          )}
          
          <div className="grid gap-3 sm:gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <Label htmlFor="firstName">First Name <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Input
                  id="firstName"
                  placeholder="John"
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
              <div>
                <Label htmlFor="lastName">Surname <span className="text-muted-foreground">(optional)</span></Label>
                <Input
                  id="lastName"
                  placeholder="Doe"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="john@example.com"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
              <div>
                <Label htmlFor="phone">Phone <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Input
                  id="phone"
                  placeholder="+233501234567"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
            </div>

            <div>
              <Label htmlFor="emergencyContact">Emergency Contact <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="emergencyContact" placeholder="Name and phone number" value={formData.emergencyContact} onChange={(e) => setFormData({ ...formData, emergencyContact: e.target.value })} className="rounded-lg" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <Label htmlFor="checkInDate">Check-in Date <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Input
                  id="checkInDate"
                  type="date"
                  value={formData.checkInDate}
                  onChange={(e) => setFormData({ ...formData, checkInDate: e.target.value })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
              <div>
                <Label htmlFor="checkOutDate">Check-out Date <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Input
                  id="checkOutDate"
                  type="date"
                  value={formData.checkOutDate}
                  onChange={(e) => setFormData({ ...formData, checkOutDate: e.target.value })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              <div>
                <Label htmlFor="guests">Number of Guests <span className="text-destructive" aria-hidden="true">*</span></Label>
                <Input
                  id="guests"
                  type="number"
                  min="1"
                  value={formData.numberOfGuests}
                  onChange={(e) => setFormData({ ...formData, numberOfGuests: parseInt(e.target.value) })}
className="rounded-lg appearance-auto [color-scheme:light]"
  />
              </div>
              <div>
                <Label htmlFor="roomCount">Rooms to reserve</Label>
                <Input id="roomCount" type="number" min="1" max="20" value={formData.roomCount} onChange={(e) => setFormData({ ...formData, roomCount: Math.max(1, Math.min(20, parseInt(e.target.value) || 1)) })} className="rounded-lg" />
                <p className="mt-1 text-xs text-muted-foreground">Use 2 or more for one group booking; each room is tracked separately.</p>
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="roomType">Room Type <span className="text-destructive" aria-hidden="true">*</span></Label>
                <select
                  id="roomType"
                  value={formData.roomTypeId}
                  onChange={(e) => setFormData({ ...formData, roomTypeId: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 placeholder:text-gray-500 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-200"
                >
                  <option value="">Select Room Type</option>
                  {roomTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {(rt.name.trim().toLowerCase() === "short time" ? "Short stay" : rt.name)} - GHS {Number(rt.base_price).toFixed(0)}
                    </option>
                  ))}
                </select>
                {isShortStayRoomType(roomTypes.find((roomType) => roomType.id === formData.roomTypeId)?.name) && (
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Includes 2 hours. Check out anytime after check-in; each additional 2 hours 10 minutes adds another room-rate block.
                  </p>
                )}
              </div>
            </div>
            {(() => {
              const selectedRoomType = roomTypes.find((rt) => rt.id === formData.roomTypeId);
              if (!selectedRoomType) return null;
              const isShortStaySelected = isShortStayRoomType(selectedRoomType.name);
              const stayPreview = calculateHotelStayPricing({
                basePricePerNight: Number(selectedRoomType.base_price),
                checkInDate: formData.checkInDate,
                checkOutDate: formData.checkOutDate,
                stayType: isShortStaySelected ? "short_stay" : "overnight",
                roomsCount: formData.roomCount,
                taxConfig: appSettings.system.taxConfiguration,
              });
              return (
                <div className="rounded-2xl border border-orange-200 bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 p-3.5 text-xs dark:border-orange-700 dark:from-orange-950/30 dark:via-amber-950/30 dark:to-yellow-950/30">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {selectedRoomType.name} ({stayPreview.nights} {isShortStaySelected ? "block" : stayPreview.nights === 1 ? "night" : "nights"}
                      {stayPreview.roomsCount > 1 ? ` × ${stayPreview.roomsCount} rooms` : ""})
                    </span>
                    <span className="font-mono">GHS {Number(selectedRoomType.base_price).toFixed(2)} / unit</span>
                  </div>
                  <StatutoryLevyTotalsSection
                    grossSubtotal={stayPreview.grossSubtotal}
                    discountTotal={stayPreview.discountAmount}
                    subtotal={stayPreview.taxableSubtotal}
                    taxResult={stayPreview.taxResult}
                    total={stayPreview.totalPayable}
                    config={appSettings.system.taxConfiguration}
                    currencyPrefix="GHS "
                    module="rooms"
                    totalLabel="Total Payable:"
                  />
                </div>
              );
            })()}
          </div>

          <div className="flex flex-col-reverse sm:flex-row gap-2 sm:gap-3 justify-end pt-4">
            <Button
              variant="outline"
              onClick={() => {
                setIsReviewingReservation(false);
                setShowNewReservationDialog(false);
              }}
              className="rounded-lg w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              onClick={handleCreateReservation}
              disabled={submitting}
              className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white"
            >
              {submitting
                ? "Creating..."
                : isReviewingReservation
                  ? "Proceed to Book"
                  : "Review Reservation"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Cancel Reservation Dialog */}
      <Dialog open={Boolean(cancellingTarget)} onOpenChange={(open) => !open && setCancellingTarget(null)}>
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Cancel Reservation</DialogTitle>
            <DialogDescription>
              Cancel {cancellingTarget?.reservation_number} for {cancellingTarget?.first_name} {cancellingTarget?.last_name}. Management is automatically notified.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="cancel-res-reason">Cancellation Reason *</Label>
            <Input
              id="cancel-res-reason"
              placeholder="e.g. Guest rescheduled dates or no-show..."
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCancellingTarget(null)} disabled={isCancellingReservation}>
              Keep Booking
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleConfirmCancelReservation()}
              disabled={isCancellingReservation || !cancelReason.trim()}
            >
              {isCancellingReservation ? "Cancelling..." : "Confirm Cancellation"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Guest Directory & Profile Editor Dialog */}
      <Dialog open={showGuestDirectory} onOpenChange={(open) => { setShowGuestDirectory(open); if (!open) setEditingGuest(null); }}>
        <DialogContent className="w-[calc(100vw-1.25rem)] sm:w-full sm:max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>{editingGuest ? "Edit Guest Profile" : "Guest Directory"}</DialogTitle>
            <DialogDescription>
              {editingGuest
                ? "Update contact or identification records for this guest."
                : "Search returning guests, update contact details, or pre-fill a new reservation."}
            </DialogDescription>
          </DialogHeader>
          {editingGuest ? (
            <div className="grid gap-3 py-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>First Name *</Label>
                  <Input value={editingGuest.first_name || ""} onChange={(e) => setEditingGuest({ ...editingGuest, first_name: e.target.value })} />
                </div>
                <div>
                  <Label>Surname</Label>
                  <Input value={editingGuest.last_name || ""} onChange={(e) => setEditingGuest({ ...editingGuest, last_name: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>Phone</Label>
                  <Input value={editingGuest.phone || ""} onChange={(e) => setEditingGuest({ ...editingGuest, phone: e.target.value })} />
                </div>
                <div>
                  <Label>Email</Label>
                  <Input type="email" value={editingGuest.email || ""} onChange={(e) => setEditingGuest({ ...editingGuest, email: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label>ID Type</Label>
                  <Input placeholder="Ghana Card, Passport..." value={editingGuest.id_type || ""} onChange={(e) => setEditingGuest({ ...editingGuest, id_type: e.target.value })} />
                </div>
                <div>
                  <Label>ID Number</Label>
                  <Input value={editingGuest.id_number || ""} onChange={(e) => setEditingGuest({ ...editingGuest, id_number: e.target.value })} />
                </div>
              </div>
              <div>
                <Label>Emergency Contact</Label>
                <Input value={editingGuest.emergency_contact || ""} onChange={(e) => setEditingGuest({ ...editingGuest, emergency_contact: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setEditingGuest(null)} disabled={savingGuest}>Back</Button>
                <Button onClick={() => void handleSaveGuestProfile()} disabled={savingGuest || !editingGuest.first_name?.trim()}>
                  {savingGuest ? "Saving..." : "Save Profile"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 py-2">
              <div className="flex gap-2">
                <Input
                  placeholder="Search by guest name, phone, or email..."
                  value={guestSearch}
                  onChange={(e) => {
                    setGuestSearch(e.target.value);
                    void fetchGuestDirectory(e.target.value);
                  }}
                />
              </div>
              {loadingGuests ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : guests.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No matching guests found.</p>
              ) : (
                <div className="vertical-scroll-panel max-h-80 divide-y rounded-xl border">
                  {guests.map((g) => (
                    <div key={g.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold">{g.first_name} {g.last_name}</p>
                        <p className="text-xs text-muted-foreground">
                          {g.phone || "No phone"} {g.email ? `· ${g.email}` : ""} {g.id_number ? `· ID: ${g.id_number}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditingGuest(g)}
                        >
                          <Edit2 className="mr-1 h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedExistingGuestId(g.id);
                            setFormData((prev) => ({
                              ...prev,
                              firstName: g.first_name || "",
                              lastName: g.last_name || "",
                              email: g.email || "",
                              phone: g.phone || "",
                              emergencyContact: g.emergency_contact || "",
                            }));
                            setShowGuestDirectory(false);
                            setShowNewReservationDialog(true);
                          }}
                        >
                          Book Stay
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}

export default function ReservationsPageGuarded() {
  return (
    <RoleGuard section="reservations">
      <ReservationsPage />
    </RoleGuard>
  );
}
