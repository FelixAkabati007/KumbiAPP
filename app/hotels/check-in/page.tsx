"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DoorOpen,
  DoorClosed,
  Search,
  ArrowLeft,
  Receipt,
  XCircle,
  Printer,
  Utensils,
  Minus,
  Plus,
  ShieldCheck,
  Home,
  SprayCan,
  CreditCard,
  RotateCcw,
  Clock,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { hasPermission, type UserRole } from "@/lib/roles";
import { RoleGuard } from "@/components/role-guard";
import { LogoDisplay } from "@/components/logo-display";
import { PropertyClock } from "@/components/property-clock";
import { getShortStayAlertStatus, formatCountdown } from "@/lib/hotels/short-stay";
import { playNotificationSound } from "@/lib/notifications";
import { printHotelReceipt, type HotelReceiptItem } from "@/lib/hotel-receipt-print";
import { useReceiptSettings } from "@/components/receipt-settings-provider";
import { useSettings } from "@/components/settings-provider";
import { calculateHotelStayPricing } from "@/lib/hotels/stay-pricing";
import { calculateTaxes } from "@/lib/tax-calc";
import { StatutoryLevyTotalsSection } from "@/components/receipt/statutory-levy-totals-section";
import {
  LiveSyncToolbar,
  useHotelLiveSync,
} from "@/components/hotels/live-sync";

const ComplimentaryAuthorizationsPanel = dynamic(
  () =>
    import("@/components/admin/complimentary-authorizations-panel").then(
      (mod) => mod.ComplimentaryAuthorizationsPanel,
    ),
  { ssr: false },
);

interface CheckInData {
  id: string;
  reservation_number: string;
  first_name: string;
  last_name: string;
  check_in_date: string;
  check_out_date: string;
  room_type_id: string;
  room_type_name: string;
  room_id?: string | null;
  assigned_room_number?: string | null;
  assigned_room_floor?: number | null;
  source?: string | null;
  is_vip?: boolean;
  vip_authorization_id?: string | null;
  vip_scope?: string | null;
  vip_reason?: string | null;
  vip_ceo_reference?: string | null;
  vip_valid_until?: string | null;
  unlinked_vip_authorization_id?: string | null;
  unlinked_vip_scope?: string | null;
  unlinked_vip_reason?: string | null;
  unlinked_vip_ceo_reference?: string | null;
  unlinked_vip_valid_until?: string | null;
  number_of_guests: number;
  special_requests?: string;
  stay_type?: "overnight" | "short_stay";
  discount_percent?: number | string | null;
  discount_amount?: number | string | null;
  total_price?: number | string | null;
  paid_amount?: number | string | null;
  base_price?: number | string | null;
  base_subtotal?: number | string | null;
  tax_amount?: number | string | null;
  precheckin_paid?: boolean;
  precheckin_payment_method?: string | null;
}

interface AvailableRoom {
  id: string;
  room_number: string;
  floor?: number;
  room_type_id: string;
}

interface CheckedInGuest {
  id: string;
  reservation_number: string;
  room_id: string | null;
  room_number: string | null;
  room_type_name: string;
  stay_type?: string | null;
  first_name: string;
  last_name: string;
  check_in_date: string;
  check_in_at?: string | null;
  checkout_due_at?: string | null;
  reminder_sent_at?: string | null;
  overstay_started_at?: string | null;
  check_out_date: string;
  total_charges: string | null;
  paid_amount: string | null;
  balance: string | null;
  extras_outstanding: string | null;
}

interface MenuItem {
  id: string;
  isAvailable: boolean;
  name: string;
  description?: string;
  price: number;
  inStock: boolean;
  category: string;
}

interface FolioSupplyItem {
  id: string;
  name: string;
  sku: string;
  category: string;
  departmentScope: string;
  quantity: number;
  unit: string;
  sellingPrice: number | null;
}

interface GuestFolio {
  id: string;
  reservation_id: string;
  room_charge: string;
  service_charges: string;
  food_charges: string;
  other_charges: string;
  total_charges: string;
  paid_amount: string;
  balance: string;
  reservation_number: string;
  first_name: string;
  last_name: string;
  room_number: string | null;
  items?: Array<{
    id: string;
    description: string;
    quantity?: string | number;
    unit_amount?: string | number;
    total_amount: string;
    net_amount?: string | number | null;
    tax_amount?: string | number | null;
    category?: string;
    source_type?: string;
    source_id?: string | null;
    performed_by_name?: string | null;
    performed_by_email?: string | null;
  }>;
  restaurantOrders?: Array<{
    id?: string;
    ordernumber: string;
    transaction_reference?: string | null;
    total: string | number;
    paymentmethod?: string;
    status?: string;
    created_at?: string;
    items?: Array<{ name?: string; quantity?: number; price?: number }>;
  }>;
  refundRequests?: Array<{
    id: string;
    ordernumber: string;
    refundamount: string | number;
    reason?: string;
    status: string;
    requestedat?: string;
  }>;
}

function CheckInPage() {
  const router = useRouter();
  const { user } = useAuth();
  const canAccessRooms = Boolean(user && hasPermission(user.role as UserRole, "rooms"));
  const canAccessHousekeeping = Boolean(user && hasPermission(user.role as UserRole, "housekeeping"));
  const canAccessPayments = Boolean(user && hasPermission(user.role as UserRole, "payments"));
  const canAccessRefunds = Boolean(user && hasPermission(user.role as UserRole, "refunds"));
  const [reservations, setReservations] = useState<CheckInData[]>([]);
  const [filteredReservations, setFilteredReservations] = useState<
    CheckInData[]
  >([]);
  const [checkedInGuests, setCheckedInGuests] = useState<CheckedInGuest[]>([]);
  const [activeTab, setActiveTab] = useState<"check-in" | "check-out">("check-in");
  const [searchTerm, setSearchTerm] = useState("");
  const [checkoutSearchTerm, setCheckoutSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingCheckedIn, setLoadingCheckedIn] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [cancellingReservationId, setCancellingReservationId] = useState<
    string | null
  >(null);
  const { toast } = useToast();
  const [authoritativeTime, setAuthoritativeTime] = useState<Date>(() => new Date());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setAuthoritativeTime(new Date());
    };
    const timer = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const shortStaySyncKeysRef = useRef<Set<string>>(new Set());

  // Room selection dialog state for check-in
  const [selectedReservation, setSelectedReservation] =
    useState<CheckInData | null>(null);
  const [availableRooms, setAvailableRooms] = useState<AvailableRoom[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState("");
  const [preCheckInPaymentMethod, setPreCheckInPaymentMethod] = useState<
    "cash" | "card" | "mobile" | "complimentary" | ""
  >("");
  const [recordedPayments, setRecordedPayments] = useState<
    Record<string, { method: string; amount: number }>
  >({});
  const [loadingRooms, setLoadingRooms] = useState(false);

  // Checkout dialog state
  const [checkoutGuest, setCheckoutGuest] = useState<CheckedInGuest | null>(
    null,
  );
  const [checkoutFolio, setCheckoutFolio] = useState<GuestFolio | null>(null);
  const [loadingCheckoutFolio, setLoadingCheckoutFolio] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [checkoutPaymentMethod, setCheckoutPaymentMethod] = useState<"cash" | "card" | "mobile">("cash");
  const [checkoutDisclosure, setCheckoutDisclosure] = useState<{
    grossSpent: number;
    complimentaryAmount: number;
    netSpent: number;
    guestName?: string;
    roomNumber?: string;
    orderNumber?: string;
    items: Array<{
      category: string;
      description: string;
      quantity: number;
      total_amount: number;
    }>;
  } | null>(null);

  // Guest folio panel state
  const [folioGuest, setFolioGuest] = useState<CheckedInGuest | null>(null);
  const [folio, setFolio] = useState<GuestFolio | null>(null);
  const [loadingFolio, setLoadingFolio] = useState(false);
  const [chargeType, setChargeType] = useState<"service" | "food" | "other">(
    "service",
  );
  const [chargeAmount, setChargeAmount] = useState("");
  const [chargeDescription, setChargeDescription] = useState("");
  const [chargeQuantity, setChargeQuantity] = useState("1");
  const [folioSupplies, setFolioSupplies] = useState<FolioSupplyItem[]>([]);
  const [loadingFolioSupplies, setLoadingFolioSupplies] = useState(false);
  const [supplySearch, setSupplySearch] = useState("");
  const [selectedSupplyId, setSelectedSupplyId] = useState<string>("custom");
  const [instantPayMethod, setInstantPayMethod] = useState<"cash" | "card" | "mobile">("cash");
  const [addingCharge, setAddingCharge] = useState(false);
  const [folioRefundTarget, setFolioRefundTarget] = useState<{
    orderId?: string;
    transactionId?: string;
    label: string;
    reference: string;
    maxAmount: number;
    source: "hotel_folio" | "hotel_folio_restaurant";
  } | null>(null);
  const [folioRefundAmount, setFolioRefundAmount] = useState("");
  const [folioRefundMethod, setFolioRefundMethod] = useState<"cash" | "card" | "mobile">("cash");
  const [folioRefundReason, setFolioRefundReason] = useState("");
  const [submittingFolioRefund, setSubmittingFolioRefund] = useState(false);
  const [latestReceiptId, setLatestReceiptId] = useState<string | null>(null);
  const [latestHotelReceipt, setLatestHotelReceipt] = useState<{
    orderNumber: string;
    guestName: string;
    roomNumber: string;
    items: Array<{
      description: string;
      quantity: number;
      totalAmount: number;
    }>;
    subtotal?: number;
    tax?: number;
    taxInclusive?: boolean;
    total: number;
    balance: number;
  } | null>(null);
  const { settings: receiptSettings } = useReceiptSettings();
  const { settings: appSettings } = useSettings();
  const hotelReceiptIdentity = {
    name: appSettings.account.restaurantName || "Hotel",
    email: appSettings.account.email,
    phone: appSettings.account.phone,
    address: appSettings.account.address,
    logo: appSettings.account.logo,
  };
  const [restaurantMenu, setRestaurantMenu] = useState<MenuItem[]>([]);
  const [restaurantSearch, setRestaurantSearch] = useState("");
  const [restaurantCart, setRestaurantCart] = useState<Record<string, number>>(
    {},
  );
  const [loadingRestaurantMenu, setLoadingRestaurantMenu] = useState(false);
  const [sendingRestaurantOrder, setSendingRestaurantOrder] = useState(false);
  const [latestRestaurantOrder, setLatestRestaurantOrder] = useState<{
    orderNumber: string;
    total: number;
    printRequested?: boolean;
  } | null>(null);

  const fetchReservations = async () => {
    try {
      const response = await fetch(
        "/api/hotels/reservations?status=confirmed",
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error("Failed to fetch reservations");
      const data = await response.json();
      setReservations(data);
      setFilteredReservations(data);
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

  const fetchCheckedInGuests = async (): Promise<CheckedInGuest[]> => {
    try {
      const response = await fetch(`/api/hotels/checked-in?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Failed to fetch checked-in guests");
      const data = await response.json();
      setCheckedInGuests(data);
      return data;
    } catch (error) {
      console.error("Error fetching checked-in guests:", error);
      toast({
        title: "Error",
        description: "Failed to load checked-in guests",
        variant: "destructive",
      });
      throw error;
    } finally {
      setLoadingCheckedIn(false);
    }
  };

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const requestedTab = query.get("tab");
    const requestedSearch = query.get("search") || "";
    if (requestedTab === "check-out" || requestedTab === "check-in") {
      setActiveTab(requestedTab);
    }
    if (requestedSearch) {
      if (requestedTab === "check-out") {
        setCheckoutSearchTerm(requestedSearch);
      } else {
        setSearchTerm(requestedSearch);
      }
    }
    fetchReservations();
    fetchCheckedInGuests();
    const handleRefresh = () => {
      void fetchReservations();
      void fetchCheckedInGuests();
    };
    window.addEventListener("reservationUpdated", handleRefresh);
    window.addEventListener("complimentaryAuthorizationUpdated", handleRefresh);
    return () => {
      window.removeEventListener("reservationUpdated", handleRefresh);
      window.removeEventListener("complimentaryAuthorizationUpdated", handleRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) {
      setFilteredReservations(reservations);
      return;
    }
    setFilteredReservations(
      reservations.filter(
        (res) =>
          res.reservation_number.toLowerCase().includes(q) ||
          res.first_name.toLowerCase().includes(q) ||
          res.last_name.toLowerCase().includes(q),
      ),
    );
  }, [reservations, searchTerm]);

  useEffect(() => {
    if (!selectedReservation) return;
    const latest = reservations.find((r) => r.id === selectedReservation.id);
    if (!latest) return;
    setSelectedReservation(latest);
    if (latest.room_id && !selectedRoomId) {
      setSelectedRoomId(latest.room_id);
    }
    if ((latest.is_vip || latest.unlinked_vip_authorization_id) && !preCheckInPaymentMethod) {
      setPreCheckInPaymentMethod("complimentary");
    }
  }, [reservations, selectedReservation?.id]);

  const handleSearch = (value: string) => {
    setSearchTerm(value);
    const filtered = reservations.filter(
      (res) =>
        res.reservation_number.toLowerCase().includes(value.toLowerCase()) ||
        res.first_name.toLowerCase().includes(value.toLowerCase()) ||
        res.last_name.toLowerCase().includes(value.toLowerCase()),
    );
    setFilteredReservations(filtered);
  };

  const openRoomSelection = async (reservation: CheckInData) => {
    const hasPreassignedRoom = Boolean(reservation.room_id);
    const hasVipExemption = Boolean(
      reservation.is_vip || reservation.unlinked_vip_authorization_id,
    );
    const alreadyPaidMethod = reservation.precheckin_paid
      ? (reservation.precheckin_payment_method as "cash" | "card" | "mobile" | "complimentary" | null) || "cash"
      : "";
    setSelectedReservation(reservation);
    setSelectedRoomId(reservation.room_id || "");
    setPreCheckInPaymentMethod(hasVipExemption ? "complimentary" : alreadyPaidMethod);
    if (reservation.precheckin_paid) {
      setRecordedPayments((prev) => ({
        ...prev,
        [reservation.id]: {
          method: alreadyPaidMethod || "cash",
          amount: Number(reservation.paid_amount || reservation.total_price || 0),
        },
      }));
    }
    if (hasPreassignedRoom && reservation.is_vip) {
      setAvailableRooms(
        reservation.room_id
          ? [
              {
                id: reservation.room_id,
                room_number: reservation.assigned_room_number || "Assigned",
                floor: reservation.assigned_room_floor ?? undefined,
                room_type_id: reservation.room_type_id,
              },
            ]
          : [],
      );
      setLoadingRooms(false);
      return;
    }
    setLoadingRooms(true);
    try {
      const response = await fetch(
        `/api/hotels/rooms?status=available&roomTypeId=${reservation.room_type_id}&reservationId=${reservation.id}`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error("Failed to fetch available rooms");
      const data = await response.json();
      setAvailableRooms(data);
    } catch (error) {
      console.error("Error fetching available rooms:", error);
      toast({
        title: "Error",
        description: "Failed to load available rooms",
        variant: "destructive",
      });
    } finally {
      setLoadingRooms(false);
    }
  };

  const handleCancelReservation = async (reservation: CheckInData) => {
    if (processing || cancellingReservationId) return;
    if (
      !window.confirm(
        `Cancel reservation ${reservation.reservation_number} for ${reservation.first_name} ${reservation.last_name}?`,
      )
    )
      return;
    setCancellingReservationId(reservation.id);
    try {
      const response = await fetch(
        `/api/hotels/reservations/${reservation.id}`,
        { method: "DELETE" },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(payload?.error || "Failed to cancel reservation");
      window.dispatchEvent(new Event("reservationUpdated"));
      await fetchReservations();
      toast({
        title: "Reservation cancelled",
        description: `${reservation.reservation_number} is no longer awaiting check-in.`,
      });
    } catch (error) {
      toast({
        title: "Cancellation failed",
        description:
          error instanceof Error
            ? error.message
            : "Failed to cancel reservation",
        variant: "destructive",
      });
    } finally {
      setCancellingReservationId(null);
    }
  };

  const handlePreCheckInPayment = async (
    overrideMethod?: "cash" | "card" | "mobile" | "complimentary",
    authorizationId?: string | null,
  ) => {
    const methodToRecord = overrideMethod || preCheckInPaymentMethod;
    if (!selectedReservation || processing || !methodToRecord) return;
    setProcessing(true);
    try {
      const response = await fetch(
        `/api/hotels/reservations/${selectedReservation.id}/payment`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            method: methodToRecord,
            authorizationId:
              authorizationId ||
              selectedReservation.vip_authorization_id ||
              selectedReservation.unlinked_vip_authorization_id ||
              undefined,
          }),
        },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(payload?.error || "Unable to record payment");
      if (methodToRecord === "complimentary") {
        setPreCheckInPaymentMethod("complimentary");
        setSelectedReservation((prev) =>
          prev
            ? {
                ...prev,
                is_vip: true,
                vip_authorization_id:
                  prev.vip_authorization_id || prev.unlinked_vip_authorization_id || null,
                unlinked_vip_authorization_id: null,
              }
            : prev,
        );
        await fetchReservations();
      } else {
        const settledAmount = Number(payload?.amount || 0);
        setRecordedPayments((prev) => ({
          ...prev,
          [selectedReservation.id]: {
            method: methodToRecord,
            amount: settledAmount,
          },
        }));
        setSelectedReservation((prev) =>
          prev
            ? {
                ...prev,
                precheckin_paid: true,
                precheckin_payment_method: methodToRecord,
                paid_amount: settledAmount,
                total_price: settledAmount,
                tax_amount: payload?.taxAmount ?? prev.tax_amount,
                base_subtotal: payload?.subtotal ?? prev.base_subtotal,
              }
            : prev,
        );
        await fetchReservations();
      }
      toast({
        title:
          methodToRecord === "complimentary"
            ? "VIP Exemption Applied"
            : "Payment recorded",
        description:
          methodToRecord === "complimentary"
            ? "Room accommodation is exempted (GHS 0.00 due before check-in)."
            : `GHS ${Number(payload.amount || 0).toFixed(2)} is settled before check-in.`,
      });
    } catch (error) {
      toast({
        title:
          methodToRecord === "complimentary"
            ? "Exemption failed"
            : "Payment failed",
        description:
          error instanceof Error ? error.message : "Unable to record payment",
        variant: "destructive",
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleCheckIn = async () => {
    if (processing) return;
    if (!selectedReservation || !selectedRoomId) {
      toast({
        title: "Select a room",
        description: "Please choose an available room before checking in.",
        variant: "destructive",
      });
      return;
    }

    setProcessing(true);
    try {
      if (
        preCheckInPaymentMethod === "complimentary" &&
        !selectedReservation.is_vip &&
        selectedReservation.unlinked_vip_authorization_id
      ) {
        const linkRes = await fetch(
          `/api/hotels/reservations/${selectedReservation.id}/payment`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              method: "complimentary",
              authorizationId: selectedReservation.unlinked_vip_authorization_id,
            }),
          },
        );
        const linkPayload = await linkRes.json().catch(() => null);
        if (!linkRes.ok) {
          throw new Error(linkPayload?.error || "Unable to apply VIP exemption");
        }
      }
      const response = await fetch("/api/hotels/check-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservationId: selectedReservation.id,
          roomId: selectedRoomId,
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to check in guest");
      }

      const persistedItems = Array.isArray(payload?.receipt?.items)
        ? payload.receipt.items
        : [];
      const checkInItems =
        persistedItems.length > 0
          ? persistedItems.map(
              (item: {
                description?: string;
                quantity?: number;
                total_amount?: number;
                totalAmount?: number;
              }) => ({
                description: item.description || "Hotel charge",
                quantity: Number(item.quantity || 1),
                totalAmount: Number(item.total_amount ?? item.totalAmount ?? 0),
              }),
            )
          : [
              {
                description: "Room accommodation",
                quantity: 1,
                totalAmount: Number(payload?.roomCharge || 0),
              },
            ];
      const checkInReceipt = {
        orderNumber:
          payload?.orderNumber || selectedReservation.reservation_number,
        guestName:
          payload?.receipt?.guestName ||
          `${selectedReservation.first_name} ${selectedReservation.last_name}`,
        roomNumber:
          payload?.receipt?.roomNumber || payload?.roomNumber || selectedRoomId,
        items: checkInItems,
        subtotal:
          payload?.receipt?.subtotal != null
            ? Number(payload.receipt.subtotal)
            : undefined,
        tax:
          payload?.receipt?.tax != null
            ? Number(payload.receipt.tax)
            : undefined,
        taxInclusive: Boolean(payload?.receipt?.taxInclusive),
        total: Number(payload?.receipt?.total ?? payload?.totalCharges ?? 0),
        balance: 0,
        bookedBy: payload?.receipt?.bookedBy,
        checkedInBy: payload?.receipt?.checkedInBy,
        checkedInAt: payload?.receipt?.checkedInAt || new Date().toISOString(),
        checkedOutBy: payload?.receipt?.checkedOutBy,
        checkedOutAt: payload?.receipt?.checkedOutAt,
      };
      setLatestReceiptId(payload?.receiptId || null);
      setLatestHotelReceipt(checkInReceipt);
      setSelectedReservation(null);
      setSelectedRoomId("");
      // Do not open a popup after the async check-in request. Browsers block that popup
      // because it is no longer directly tied to the user's click. The receipt card below
      // provides a direct user-initiated Print receipt action that can open the dialog.
      toast({
        title: "Success",
        description: payload?.receiptId
          ? `Guest checked in. Order ${payload.orderNumber} is ready.`
          : "Guest checked in successfully",
      });

      window.dispatchEvent(new Event("roomStatusUpdated"));
      window.dispatchEvent(new Event("reservationUpdated"));
      await Promise.all([fetchReservations(), fetchCheckedInGuests()]);
    } catch (error) {
      console.error("Error checking in guest:", error);
      toast({
        title: "Check-in failed",
        description:
          error instanceof Error
            ? error.message
            : "The guest could not be checked in. Please verify the reservation and room, then try again.",
        variant: "destructive",
      });
    } finally {
      setProcessing(false);
    }
  };

  const openCheckout = async (guest: CheckedInGuest) => {
    if (loadingCheckoutFolio || processing) return;
    setLoadingCheckoutFolio(true);
    setCheckoutFolio(null);
    setCheckoutGuest(guest);
    setPaymentAmount("");
    setCheckoutPaymentMethod("cash");

    try {
      const response = await fetch(`/api/hotels/folios/${guest.id}`, {
        cache: "no-store",
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Failed to calculate checkout amount");
      }

      const outstanding = Number(data.balance ?? 0);
      setCheckoutFolio(data);
      setCheckoutGuest((current) =>
        current?.id === guest.id
          ? {
              ...current,
              balance: String(outstanding),
              extras_outstanding: String(outstanding),
            }
          : current,
      );
      if (outstanding > 0) {
        setPaymentAmount(outstanding.toFixed(2));
      }
    } catch (error) {
      setCheckoutGuest(null);
      toast({
        title: "Unable to prepare checkout",
        description:
          error instanceof Error
            ? error.message
            : "The current checkout amount could not be calculated.",
        variant: "destructive",
      });
    } finally {
      setLoadingCheckoutFolio(false);
    }
  };

  const handleCheckOut = async () => {
    if (processing) return;
    if (!checkoutGuest || !checkoutGuest.room_id) {
      toast({
        title: "Error",
        description: "This reservation has no assigned room to check out from.",
        variant: "destructive",
      });
      return;
    }

    const rawPaid = paymentAmount.trim();
    const balance = Number(
      checkoutGuest.extras_outstanding ?? checkoutGuest.balance ?? 0,
    );
    const paid = rawPaid === "" ? balance : Number(rawPaid);
    if (!Number.isFinite(paid) || paid < 0) {
      toast({
        title: "Invalid payment",
        description: `Enter a valid payment amount.`,
        variant: "destructive",
      });
      return;
    }
    if (paid < balance && Math.round(paid * 100) < Math.round(balance * 100)) {
      toast({
        title: "Full payment required",
        description: `Full payment of GHS ${balance.toFixed(2)} is required before checkout.`,
        variant: "destructive",
      });
      return;
    }
    if (paid > balance && Math.round(paid * 100) > Math.round(balance * 100)) {
      toast({
        title: "Invalid payment",
        description: `Payment cannot exceed the outstanding balance of GHS ${balance.toFixed(2)}.`,
        variant: "destructive",
      });
      return;
    }

    setProcessing(true);
    try {
      const response = await fetch("/api/hotels/check-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reservationId: checkoutGuest.id,
          roomId: checkoutGuest.room_id,
          balancePaid: paid,
          paymentMethod: checkoutPaymentMethod,
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to check out guest");
      }
      if (payload?.persisted !== true) {
        throw new Error(
          "Checkout was not confirmed by the server. Please try again.",
        );
      }
      const checkedOutGuestRef = checkoutGuest;
      setCheckoutDisclosure(
        payload.folioDisclosure
          ? {
              ...payload.folioDisclosure,
              guestName: checkedOutGuestRef
                ? `${checkedOutGuestRef.first_name} ${checkedOutGuestRef.last_name}`
                : "Guest",
              roomNumber: checkedOutGuestRef?.room_number || undefined,
              orderNumber:
                checkedOutGuestRef?.reservation_number || "FOLIO-OUT",
            }
          : null,
      );

      setCheckoutGuest(null);
      setCheckoutFolio(null);
      setPaymentAmount("");

      toast({
        title: "Success",
        description: payload?.vipSessionEnded
          ? "VIP guest checked out and complimentary session ended immediately. Admin can audit spendings under Authorized exceptions."
          : paid > 0
            ? "Guest checked out early or on schedule and incidental payment was recorded. No accommodation refund applies."
            : "Guest checked out early or on schedule. Accommodation was already settled at check-in and is non-refundable.",
      });

      // The checkout endpoint is transactional and is the source of truth.
      // Refresh the list in the background; non-fatal if replica lag occurs.
      try {
        await fetchCheckedInGuests();
      } catch (refreshErr) {
        console.warn("Non-fatal: could not refresh checked-in guests list:", refreshErr);
      }

      window.dispatchEvent(new Event("roomStatusUpdated"));
      window.dispatchEvent(new Event("housekeepingUpdated"));
      window.dispatchEvent(new Event("reservationUpdated"));
      window.dispatchEvent(new Event("complimentaryAuthorizationUpdated"));
    } catch (error) {
      console.error("Error checking out guest:", error);
      toast({
        title: "Check-out failed",
        description:
          error instanceof Error ? error.message : "Failed to check out guest",
        variant: "destructive",
      });
    } finally {
      setProcessing(false);
    }
  };

  const openFolio = async (guest: CheckedInGuest) => {
    setFolioGuest(guest);
    setRestaurantCart({});
    setLatestRestaurantOrder(null);
    setLoadingRestaurantMenu(true);
    fetch("/api/v2/hotels/folios/menu", { cache: "no-store" })
      .then((response) =>
        response.ok
          ? response.json()
          : Promise.reject(new Error("Failed to load menu")),
      )
      .then((items: MenuItem[]) =>
        setRestaurantMenu(
          items.filter((item) => item.isAvailable && item.inStock),
        ),
      )
      .catch(() =>
        toast({
          title: "Menu unavailable",
          description: "Active food and beverage items could not be loaded.",
          variant: "destructive",
        }),
      )
      .finally(() => setLoadingRestaurantMenu(false));
    setFolio(null);
    setChargeType("service");
    setChargeAmount("");
    setChargeDescription("");
    setChargeQuantity("1");
    setSelectedSupplyId("custom");
    setSupplySearch("");
    setLoadingFolioSupplies(true);
    fetch("/api/hotels/folios/supplies", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setFolioSupplies(Array.isArray(data?.supplies) ? data.supplies : []);
      })
      .catch(() => setFolioSupplies([]))
      .finally(() => setLoadingFolioSupplies(false));
    setLoadingFolio(true);
    try {
      const response = await fetch(`/api/hotels/folios/${guest.id}`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Failed to fetch folio");
      const data = await response.json();
      setFolio(data);
    } catch (error) {
      console.error("Error fetching folio:", error);
      toast({
        title: "Error",
        description: "Failed to load guest folio",
        variant: "destructive",
      });
    } finally {
      setLoadingFolio(false);
    }
  };

  const filteredRestaurantMenu = restaurantMenu.filter((item) => {
    const search = restaurantSearch.trim().toLowerCase();
    return !search || `${item.name} ${item.category}`.toLowerCase().includes(search);
  });

  const restaurantTotal = restaurantMenu.reduce(
    (total, item) => total + item.price * (restaurantCart[item.id] || 0),
    0,
  );

  const updateRestaurantQuantity = (itemId: string, delta: number) => {
    setRestaurantCart((current) => {
      const nextQuantity = Math.max(0, (current[itemId] || 0) + delta);
      const next = { ...current };
      if (nextQuantity === 0) delete next[itemId];
      else next[itemId] = nextQuantity;
      return next;
    });
  };

  const handleRestaurantOrder = async (print = false) => {
    if (!folioGuest || restaurantTotal <= 0 || sendingRestaurantOrder) return;
    setSendingRestaurantOrder(true);
    try {
      const requestId = `FO-${crypto.randomUUID()}`;
      const response = await fetch(
        `/api/hotels/folios/${folioGuest.id}/restaurant-order`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId,
            items: Object.entries(restaurantCart).map(
              ([menuItemId, quantity]) => ({ menuItemId, quantity }),
            ),
          }),
        },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(payload?.error || "Failed to send restaurant order");
      // Room-service orders are paid at order time and never touch the room folio,
      // so refresh the full folio instead of replacing it with the partial payload.
      const folioResponse = await fetch(`/api/hotels/folios/${folioGuest.id}`, { cache: "no-store" });
      if (folioResponse.ok) setFolio(await folioResponse.json());
      setLatestRestaurantOrder({
        orderNumber: payload.orderNumber,
        total: payload.total,
        printRequested: print,
      });
      setRestaurantCart({});
      await fetchCheckedInGuests();
      window.dispatchEvent(new Event("ordersUpdated"));
      toast({
        title: "Order sent to restaurant",
        description: `${payload.orderNumber} sent to the kitchen (paid at order; room folio unchanged).`,
      });
      // The receipt dialog owns printing after the receipt data has rendered. Printing here
      // raced the state update and could open a blank browser print surface.
    } catch (error) {
      toast({
        title: "Restaurant order failed",
        description:
          error instanceof Error
            ? error.message
            : "Could not create restaurant order",
        variant: "destructive",
      });
    } finally {
      setSendingRestaurantOrder(false);
    }
  };

  const handleAddCharge = async (payNow = false) => {
    if (!folioGuest) return;
    const selectedSupply =
      chargeType === "other" && selectedSupplyId !== "custom"
        ? folioSupplies.find((s) => s.id === selectedSupplyId) ?? null
        : null;
    const parsedQty = Math.max(1, Number(chargeQuantity || 1));
    const unitAmount = Number(chargeAmount);
    if (!chargeAmount || !Number.isFinite(unitAmount) || unitAmount <= 0) {
      toast({
        title: "Invalid amount",
        description: "Enter a unit price greater than zero.",
        variant: "destructive",
      });
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      toast({
        title: "Invalid quantity",
        description: "Quantity must be at least 1.",
        variant: "destructive",
      });
      return;
    }
    if (selectedSupply && parsedQty > selectedSupply.quantity) {
      toast({
        title: "Insufficient stock",
        description: `Only ${selectedSupply.quantity} ${selectedSupply.unit} of ${selectedSupply.name} available in stock.`,
        variant: "destructive",
      });
      return;
    }

    const lineNetAmount = Math.round(unitAmount * parsedQty * 100) / 100;
    const effectiveDescription =
      chargeDescription.trim() ||
      (selectedSupply ? `${selectedSupply.name}${parsedQty > 1 ? ` (${parsedQty} ${selectedSupply.unit})` : ""}` : "");

    setAddingCharge(true);
    try {
      const response = await fetch(`/api/hotels/folios/${folioGuest.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chargeType,
          amount: lineNetAmount,
          unitAmount,
          quantity: parsedQty,
          inventoryItemId: selectedSupply?.id,
          description: effectiveDescription || undefined,
          payNow,
          paymentMethod: payNow ? instantPayMethod : undefined,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(payload?.error || "Failed to add charge");
      setFolio((prev) => ({
        ...payload,
        restaurantOrders: prev?.restaurantOrders ?? payload.restaurantOrders,
        refundRequests: prev?.refundRequests ?? payload.refundRequests,
      }));
      setChargeAmount("");
      setChargeDescription("");
      setChargeQuantity("1");
      setSelectedSupplyId("custom");
      setSupplySearch("");
      if (selectedSupply) {
        fetch("/api/hotels/folios/supplies", { cache: "no-store" })
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (Array.isArray(data?.supplies)) setFolioSupplies(data.supplies);
          })
          .catch(() => undefined);
      }
      const taxedChargedTotal = Number(payload?.addedCharge?.total ?? lineNetAmount);
      toast({
        title: payNow ? "Instant payment confirmed" : "Charge added to folio",
        description: payNow
          ? `GHS ${taxedChargedTotal.toFixed(2)} (incl. GRA levies) paid immediately (${instantPayMethod}). Outstanding folio balance remains clear for checkout.`
          : `GHS ${taxedChargedTotal.toFixed(2)} (incl. GRA levies) added to guest folio balance for payment at checkout.`,
      });
      await fetchCheckedInGuests();
    } catch (error) {
      console.error("Error adding charge:", error);
      toast({
        title: "Error",
        description:
          error instanceof Error ? error.message : "Failed to add charge",
        variant: "destructive",
      });
    } finally {
      setAddingCharge(false);
    }
  };

  const handleRequestFolioRefund = async () => {
    if (!folioGuest || !folioRefundTarget) return;
    const refundAmt = Number(folioRefundAmount);
    if (!Number.isFinite(refundAmt) || refundAmt <= 0 || refundAmt > folioRefundTarget.maxAmount + 0.005) {
      toast({
        title: "Invalid refund amount",
        description: `Enter an amount between GHS 0.01 and GHS ${folioRefundTarget.maxAmount.toFixed(2)}.`,
        variant: "destructive",
      });
      return;
    }
    if (!folioRefundReason.trim()) {
      toast({
        title: "Reason required",
        description: "Please provide a reason for this folio refund.",
        variant: "destructive",
      });
      return;
    }
    setSubmittingFolioRefund(true);
    try {
      const res = await fetch("/api/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: folioRefundTarget.orderId || folioGuest.id,
          orderNumber: folioRefundTarget.reference,
          reservationId: folioGuest.id,
          transactionId: folioRefundTarget.transactionId || undefined,
          source: folioRefundTarget.source,
          customerName: `${folioGuest.first_name} ${folioGuest.last_name}`,
          originalAmount: folioRefundTarget.maxAmount,
          refundAmount: refundAmt,
          paymentMethod: folioRefundMethod,
          reason: folioRefundReason.trim(),
          additionalNotes: `[FolioSource:${folioRefundTarget.source}] [Reservation:${folioGuest.id}] Item: ${folioRefundTarget.label}`,
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(payload?.error || "Unable to submit folio refund request");
      }
      toast({
        title: "Refund request submitted",
        description: "Sent to Refund Management (/refunds) for Admin / GM / Hotel or Restaurant Manager confirmation.",
      });
      setFolioRefundTarget(null);
      setFolioRefundReason("");
      const refreshed = await fetch(`/api/hotels/folios/${folioGuest.id}`, { cache: "no-store" });
      if (refreshed.ok) setFolio(await refreshed.json());
    } catch (error) {
      toast({
        title: "Refund request failed",
        description: error instanceof Error ? error.message : "Could not request refund",
        variant: "destructive",
      });
    } finally {
      setSubmittingFolioRefund(false);
    }
  };

  const liveSync = useHotelLiveSync(async () => {
    await Promise.all([fetchReservations(), fetchCheckedInGuests()]);
  });

  const shortStayStatuses = useMemo(() => {
    const map = new Map<
      string,
      NonNullable<ReturnType<typeof getShortStayAlertStatus>>
    >();
    if (!authoritativeTime) return map;
    for (const guest of checkedInGuests) {
      const status = getShortStayAlertStatus({
        checkInAt: guest.check_in_at,
        checkoutDueAt: guest.checkout_due_at,
        stayType: guest.stay_type,
        roomNumber: guest.room_number,
        roomTypeName: guest.room_type_name,
        now: authoritativeTime,
      });
      if (status) map.set(guest.id, status);
    }
    return map;
  }, [checkedInGuests, authoritativeTime]);

  const urgentShortStayGuests = useMemo(
    () =>
      checkedInGuests
        .map((guest) => {
          const status = shortStayStatuses.get(guest.id);
          if (!status || status.phase === "active") return null;
          return { guest, status };
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    [checkedInGuests, shortStayStatuses],
  );

  useEffect(() => {
    if (!authoritativeTime || urgentShortStayGuests.length === 0) return;
    let shouldDispatchServer = false;

    for (const { guest, status } of urgentShortStayGuests) {
      const phaseKey = `${guest.id}:${status.phase}`;
      if (shortStaySyncKeysRef.current.has(phaseKey)) continue;
      shortStaySyncKeysRef.current.add(phaseKey);

      const needsServerPersist =
        (status.phase === "warning" && !guest.reminder_sent_at) ||
        (status.phase === "overstay" && !guest.overstay_started_at);
      if (needsServerPersist) {
        shouldDispatchServer = true;
      }

      playNotificationSound();
      toast({
        title:
          status.phase === "overstay"
            ? `Short-Stay Exceeded: Room ${guest.room_number || "N/A"}`
            : `Short-Stay 2h Alert: Room ${guest.room_number || "N/A"}`,
        description:
          status.phase === "overstay"
            ? `${guest.first_name} ${guest.last_name} exceeded the 2h 10m maximum short stay.`
            : `${guest.first_name} ${guest.last_name} has reached 2 hours (${formatCountdown(status.remainingMs)} remaining before 2h 10m limit).`,
        variant: status.phase === "overstay" ? "destructive" : "default",
      });
    }

    if (shouldDispatchServer) {
      fetch("/api/hotels/short-stay/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload) => {
          if (payload && (payload.warningsCreated > 0 || payload.overstaysCreated > 0)) {
            void fetchCheckedInGuests();
          }
        })
        .catch(() => undefined);
    }
  }, [authoritativeTime, urgentShortStayGuests, toast]);
  const normalizedCheckoutQuery = checkoutSearchTerm.trim().toLowerCase();
  const filteredCheckedInGuests = normalizedCheckoutQuery
    ? checkedInGuests.filter(
        (guest) =>
          guest.reservation_number.toLowerCase().includes(normalizedCheckoutQuery) ||
          guest.first_name.toLowerCase().includes(normalizedCheckoutQuery) ||
          guest.last_name.toLowerCase().includes(normalizedCheckoutQuery) ||
          (guest.room_number || "").toLowerCase().includes(normalizedCheckoutQuery),
      )
    : checkedInGuests;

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
                Front Desk Operations
              </p>
              <h2 className="truncate text-base font-bold tracking-tight sm:text-xl md:text-2xl">
                Check-In / Check-Out
              </h2>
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
            {canAccessHousekeeping && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => router.push("/hotels/housekeeping")}
                className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
              >
                <SprayCan className="mr-1.5 h-4 w-4" />
                Housekeeping
              </Button>
            )}
            {canAccessPayments && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => router.push("/payments")}
                className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
              >
                <CreditCard className="mr-1.5 h-4 w-4" />
                Payments
              </Button>
            )}
            {canAccessRefunds && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => router.push("/refunds")}
                className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
              >
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Refunds
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => router.push("/hotels/reservations")}
              className="h-9 rounded-full border-orange-200 bg-white/80 text-orange-800 hover:bg-orange-100 dark:border-orange-700 dark:bg-gray-800/80 dark:text-orange-200"
            >
              <Plus className="mr-1.5 h-4 w-4" />
              New Walk-In
            </Button>
            <LiveSyncToolbar
              connected={liveSync.connected}
              refreshing={liveSync.refreshing}
              onRefresh={() => void liveSync.refresh()}
            />
          </div>
        </div>
      </header>

      <div className="min-w-0 flex-1 space-y-4 p-3 pt-4 sm:p-4 md:p-8 md:pt-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-orange-200 bg-white/80 p-3 shadow-sm dark:border-orange-800 dark:bg-gray-900/70">
            <p className="text-xs text-muted-foreground">Arrivals Pending Check-In</p>
            <p className="mt-1 text-2xl font-bold text-orange-700 dark:text-orange-300">{reservations.length}</p>
          </div>
          <div className="rounded-2xl border border-orange-200 bg-white/80 p-3 shadow-sm dark:border-orange-800 dark:bg-gray-900/70">
            <p className="text-xs text-muted-foreground">Checked-In Guests</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700 dark:text-emerald-300">{checkedInGuests.length}</p>
          </div>
          <div className="rounded-2xl border border-orange-200 bg-white/80 p-3 shadow-sm dark:border-orange-800 dark:bg-gray-900/70">
            <p className="text-xs text-muted-foreground">Departures Due / Overdue</p>
            <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-300">
              {checkedInGuests.filter((g) => new Date(g.check_out_date).toISOString().slice(0, 10) <= new Date().toISOString().slice(0, 10)).length}
            </p>
          </div>
          <div className="rounded-2xl border border-orange-200 bg-white/80 p-3 shadow-sm dark:border-orange-800 dark:bg-gray-900/70">
            <p className="text-xs text-muted-foreground">Folio Extras Due</p>
            <p className="mt-1 text-2xl font-bold text-rose-700 dark:text-rose-300">
              GHS {checkedInGuests.reduce((sum, g) => sum + Number(g.extras_outstanding ?? g.balance ?? 0), 0).toFixed(2)}
            </p>
          </div>
        </div>

      <Dialog
        open={Boolean(latestRestaurantOrder?.printRequested)}
        onOpenChange={(open) => {
          if (!open) setLatestRestaurantOrder(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Restaurant receipt</DialogTitle>
            <DialogDescription>
              Order {latestRestaurantOrder?.orderNumber} has been charged to the
              guest folio.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 rounded-lg border p-4 text-sm">
            <div className="flex justify-between">
              <span>Order</span>
              <span className="font-medium">
                {latestRestaurantOrder?.orderNumber}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Total purchased</span>
              <span className="font-semibold">
                GHS {Number(latestRestaurantOrder?.total || 0).toFixed(2)}
              </span>
            </div>
            <div className="border-t pt-3 text-muted-foreground">
              This amount is recorded in the guest folio and will be included in
              the checkout balance.
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void printHotelReceipt({
                  title: "Guest folio receipt",
                  hotel: hotelReceiptIdentity,
                  orderNumber: latestRestaurantOrder?.orderNumber || "FOLIO",
                  guestName: folioGuest
                    ? `${folioGuest.first_name} ${folioGuest.last_name}`
                    : "Guest",
                  roomNumber: folioGuest?.room_number || undefined,
                  items: [
                    {
                      description: "Restaurant purchase",
                      quantity: 1,
                      totalAmount: Number(latestRestaurantOrder?.total || 0),
                    },
                  ],
                  total: Number(latestRestaurantOrder?.total || 0),
                  taxInclusive: true,
                  taxConfig: appSettings.system.taxConfiguration,
                  module: "pos",
                  paperSize: receiptSettings.paperSize || "80mm",
                  footer: receiptSettings.includeFooter
                    ? "Charged to guest folio"
                    : "",
                })
              }
            >
              <Printer className="mr-2 h-4 w-4" /> Print receipt
            </Button>
            <Button
              type="button"
              onClick={() => setLatestRestaurantOrder(null)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {urgentShortStayGuests.length > 0 && (
        <Card
          data-testid="short-stay-alert-banner"
          className="border-red-300 bg-gradient-to-r from-red-50 via-amber-50 to-orange-50 shadow-sm dark:border-red-800 dark:from-red-950/50 dark:via-amber-950/40 dark:to-orange-950/40"
        >
          <CardContent className="space-y-2.5 p-4">
            <div className="flex items-center gap-2 text-red-800 dark:text-red-200">
              <AlertTriangle className="h-5 w-5 shrink-0 animate-pulse" />
              <p className="font-semibold">
                Short-Stay 2-Hour Front Desk Alert ({urgentShortStayGuests.length})
              </p>
            </div>
            <div className="space-y-2">
              {urgentShortStayGuests.map(({ guest, status }) => (
                <div
                  key={`urgent-${guest.id}`}
                  className="flex flex-col gap-2 rounded-xl border border-red-200/80 bg-white/90 p-3 text-sm dark:border-red-900/60 dark:bg-gray-900/80 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 dark:text-gray-100">
                      Room {guest.room_number || "N/A"} · {guest.first_name} {guest.last_name}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ({guest.reservation_number})
                      </span>
                    </p>
                    <p
                      className={`text-xs font-medium ${
                        status.phase === "overstay"
                          ? "text-red-700 dark:text-red-300"
                          : "text-amber-800 dark:text-amber-300"
                      }`}
                    >
                      {status.phase === "overstay"
                        ? `Max 2h 10m exceeded by ${formatCountdown(status.overstayMs)} — additional short-stay room block applies.`
                        : `2h reached — ${formatCountdown(status.remainingMs)} remaining before 2h 10m limit.`}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setActiveTab("check-out");
                        void openFolio(guest);
                      }}
                    >
                      Folio
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="bg-red-600 text-white hover:bg-red-700"
                      onClick={() => {
                        setActiveTab("check-out");
                        void openCheckout(guest);
                      }}
                    >
                      Check Out
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {latestReceiptId && (
        <Card className="border-emerald-200 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/20">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                Check-in receipt created
              </p>
              <p className="text-sm text-emerald-800 dark:text-emerald-300">
                The receipt is saved and can be downloaded if the printer is
                unavailable.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSelectedReservation(null);
                  setSelectedRoomId("");
                  if (latestHotelReceipt)
                    void printHotelReceipt({
                      title: "Hotel check-in receipt",
                      ...latestHotelReceipt,
                      hotel: hotelReceiptIdentity,
                      taxConfig: appSettings.system.taxConfiguration,
                      module: "rooms",
                      paperSize: receiptSettings.paperSize || "80mm",
                      footer: receiptSettings.includeFooter
                        ? "Accommodation settled at check-in"
                        : "",
                    });
                }}
              >
                <Printer className="mr-2 h-4 w-4" /> Print receipt
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  window.open(
                    `/api/hotels/receipts/${latestReceiptId}`,
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
              >
                <Receipt className="mr-2 h-4 w-4" /> Download receipt
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setLatestReceiptId(null)}
              >
                Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs
        value={activeTab}
        onValueChange={(value) => setActiveTab(value as "check-in" | "check-out")}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="check-in">
            <DoorOpen className="h-4 w-4 mr-2" />
            Check-In
          </TabsTrigger>
          <TabsTrigger value="check-out">
            <DoorClosed className="h-4 w-4 mr-2" />
            Check-Out
          </TabsTrigger>
        </TabsList>

        <TabsContent value="check-in">
          <Card className="bg-white/70 dark:bg-gray-800/70 backdrop-blur-sm border-orange-200 dark:border-orange-700 rounded-3xl">
            <CardHeader className="space-y-1 px-4 py-5 sm:px-6 sm:py-6">
              <CardTitle className="text-xl sm:text-2xl">
                Check-In Management
              </CardTitle>
              <CardDescription className="text-sm sm:text-base">
                Process guest check-ins for reservations
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 px-4 pb-5 sm:px-6 sm:pb-6">
              <div className="flex w-full">
                <div className="relative w-full">
                  <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search by reservation number, guest name..."
                    value={searchTerm}
                    onChange={(e) => handleSearch(e.target.value)}
                    className="pl-10 rounded-2xl border-orange-200 dark:border-orange-700"
                  />
                </div>
              </div>

              {loading ? (
                <div className="space-y-4">
                  {[...Array(5)].map((_, i) => (
                    <Skeleton key={i} className="h-24 w-full" />
                  ))}
                </div>
              ) : filteredReservations.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <DoorOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  {searchTerm
                    ? "No reservations match your search"
                    : "No pending reservations"}
                </div>
              ) : (
                <div
                  className="vertical-scroll-panel grid max-h-[min(62dvh,40rem)] gap-4 pr-1.5"
                  aria-label="Pending check-in reservations list"
                >
                  {filteredReservations.map((res) => (
                    <Card
                      key={res.id}
                      className="bg-gradient-to-r from-orange-50/50 via-amber-50/50 to-yellow-50/50 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20 border-orange-200 dark:border-orange-700 rounded-2xl"
                    >
                      <CardContent className="p-4 sm:p-5 lg:p-6">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[1.25fr_1.25fr_1fr_1.25fr_0.55fr_auto] lg:items-center lg:gap-6">
                          <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">
                              Reservation
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="font-semibold">
                                {res.reservation_number}
                              </p>
                              {(res.is_vip || res.unlinked_vip_authorization_id) && (
                                <Badge className="bg-emerald-600 text-white hover:bg-emerald-700">
                                  VIP Exempt
                                </Badge>
                              )}
                            </div>
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">
                              Guest
                            </p>
                            <p className="truncate font-semibold">
                              {res.first_name} {res.last_name}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">
                              Check-In
                            </p>
                            <p className="font-semibold">
                              {new Date(res.check_in_date).toLocaleDateString()}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">
                              Room Type
                            </p>
                            <p className="font-semibold">
                              {res.room_type_name}
                              {res.assigned_room_number
                                ? ` · Room ${res.assigned_room_number}`
                                : ""}
                            </p>
                          </div>
                          <div>
                            <p className="text-xs text-muted-foreground">
                              Guests
                            </p>
                            <p className="font-semibold">
                              {res.number_of_guests}
                            </p>
                          </div>
                          <div className="flex min-w-0 flex-col gap-2 sm:col-span-2 sm:flex-row lg:col-span-1 lg:min-w-[220px]">
                            <Button
                              onClick={() => openRoomSelection(res)}
                              disabled={processing || !!cancellingReservationId}
                              className="flex-1 rounded-lg bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg"
                            >
                              <DoorOpen className="h-4 w-4 mr-2" />
                              Check In
                            </Button>
                            <Button
                              onClick={() => handleCancelReservation(res)}
                              disabled={processing || !!cancellingReservationId}
                              variant="outline"
                              className="flex-1 rounded-lg border-red-200 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/30"
                            >
                              <XCircle className="h-4 w-4 mr-2" />
                              {cancellingReservationId === res.id
                                ? "Cancelling…"
                                : "Cancel"}
                            </Button>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

  <TabsContent value="check-out" className="min-w-0">
  <Card className="min-w-0 overflow-hidden rounded-2xl border-orange-200 bg-white/70 backdrop-blur-sm dark:border-orange-700 dark:bg-gray-800/70 sm:rounded-3xl">
  <CardHeader className="space-y-2 p-4 sm:p-6">
  <CardTitle className="text-lg sm:text-xl">Check-Out Management</CardTitle>
  <CardDescription className="text-sm leading-relaxed">
                Guests may check out any time after check-in. Accommodation
                payments are non-refundable; collect only services, damage, or
                other extras at check-out.
              </CardDescription>
            </CardHeader>
  <CardContent className="space-y-4 p-3 sm:p-6">
              <div className="relative w-full">
                <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search checked-in guests by room, reservation number, or name..."
                  value={checkoutSearchTerm}
                  onChange={(e) => setCheckoutSearchTerm(e.target.value)}
                  className="pl-10 rounded-2xl border-orange-200 dark:border-orange-700"
                />
              </div>
  {loadingCheckedIn ? (
                <div className="space-y-4">
                  {[...Array(3)].map((_, i) => (
                    <Skeleton key={i} className="h-24 w-full" />
                  ))}
                </div>
              ) : filteredCheckedInGuests.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <DoorClosed className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  {checkoutSearchTerm.trim()
                    ? "No checked-in guests match that search"
                    : "No guests currently checked in"}
                </div>
              ) : (
                <div
                  className="vertical-scroll-panel grid max-h-[min(62dvh,40rem)] gap-4 pr-1.5"
                  aria-label="Checked-in guests list"
                >
                  {filteredCheckedInGuests.map((guest) => {
                    const balance = Number(guest.balance || 0);
                    const shortStayStatus = shortStayStatuses.get(guest.id);
                    return (
                      <Card
                        key={guest.id}
                        className="bg-gradient-to-r from-orange-50/50 via-amber-50/50 to-yellow-50/50 dark:from-orange-900/20 dark:via-amber-900/20 dark:to-yellow-900/20 border-orange-200 dark:border-orange-700 rounded-2xl"
                      >
                        <CardContent className="p-4 sm:pt-6">
                          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(72px,0.7fr)_minmax(140px,1.5fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(90px,0.8fr)_minmax(190px,auto)] lg:items-center lg:gap-4">
                            <div>
                              <p className="text-xs text-muted-foreground">
                                Room
                              </p>
                              <p className="font-semibold">
                                {guest.room_number || "Unassigned"}
                              </p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs text-muted-foreground">
                                Guest
                              </p>
                              <p
                                className="truncate font-semibold"
                                title={`${guest.first_name} ${guest.last_name}`}
                              >
                                {guest.first_name} {guest.last_name}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-muted-foreground">
                                Check-In / Check-Out
                              </p>
                              <p className="font-semibold">
                                {guest.check_in_at
                                  ? new Date(guest.check_in_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })
                                  : new Date(guest.check_in_date).toLocaleDateString()}
                                <span className="text-muted-foreground"> → </span>
                                {new Date(guest.check_out_date).toLocaleDateString()}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-muted-foreground">
                                Room Type
                              </p>
                              <p className="font-semibold">
                                {guest.room_type_name}
                              </p>
                              {shortStayStatus && (
                                <Badge
                                  data-testid={`short-stay-badge-${guest.id}`}
                                  variant="outline"
                                  className={`mt-1 inline-flex items-center gap-1 text-[11px] ${
                                    shortStayStatus.phase === "overstay"
                                      ? "border-red-500 bg-red-100 text-red-900 dark:border-red-700 dark:bg-red-950/60 dark:text-red-200"
                                      : shortStayStatus.phase === "warning"
                                        ? "animate-pulse border-amber-500 bg-amber-100 text-amber-950 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-200"
                                        : "border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-200"
                                  }`}
                                >
                                  <Clock className="h-3 w-3" />
                                  {shortStayStatus.phase === "overstay"
                                    ? `Overstay +${formatCountdown(shortStayStatus.overstayMs)}`
                                    : shortStayStatus.phase === "warning"
                                      ? `2h Alert · ${formatCountdown(shortStayStatus.remainingMs)} left`
                                      : `Short Stay · ${formatCountdown(shortStayStatus.remainingMs)} left`}
                                </Badge>
                              )}
                            </div>
                            <div>
                              <p className="text-xs text-muted-foreground">
                                Balance
                              </p>
                              <Badge
                                className={
                                  balance > 0
                                    ? "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300"
                                    : "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300"
                                }
                              >
                                GHS {balance.toFixed(2)}
                              </Badge>
                            </div>
                            <div className="flex min-w-0 flex-col gap-2 sm:col-span-2 sm:flex-row lg:col-span-1">
                              <Button
                                onClick={() => openFolio(guest)}
                                disabled={processing}
                                variant="outline"
                                className="flex-1 rounded-lg border-orange-200 dark:border-orange-700"
                              >
                                <Receipt className="h-4 w-4 mr-2" />
                                Folio
                              </Button>
                              <Button
                                onClick={() => openCheckout(guest)}
                                disabled={processing || loadingCheckoutFolio}
                                className="flex-1 rounded-lg bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white shadow-lg"
                              >
                                <DoorClosed className="h-4 w-4 mr-2" />
                                {loadingCheckoutFolio ? "Calculating…" : "Check Out"}
                              </Button>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Room selection dialog for check-in */}
      <Dialog
        open={!!selectedReservation}
        onOpenChange={(open) => !open && setSelectedReservation(null)}
      >
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>
              {selectedReservation?.is_vip && selectedReservation?.room_id
                ? "Confirm VIP Check-In"
                : "Select a Room"}
            </DialogTitle>
            <DialogDescription>
              {selectedReservation &&
                (selectedReservation.is_vip && selectedReservation.room_id
                  ? `Pre-assigned ${selectedReservation.room_type_name} (Room ${selectedReservation.assigned_room_number || "Assigned"}) for VIP guest ${selectedReservation.first_name} ${selectedReservation.last_name}.`
                  : `Assign an available ${selectedReservation.room_type_name} room to ${selectedReservation.first_name} ${selectedReservation.last_name}`)}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-white p-3 text-emerald-950 shadow-sm">
            <div className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold">
                  Manager approval protects room changes
                </p>
                <p className="mt-1 text-xs leading-5 text-emerald-800">
                  Standard room assignments can be completed here. Any room-type
                  upgrade, downgrade, or rate adjustment must be reviewed and
                  approved by a Manager before completion.
                </p>
              </div>
            </div>
          </div>

          {selectedReservation?.is_vip && selectedReservation?.room_id ? (
            <div
              className="rounded-xl border border-emerald-300 bg-emerald-50/70 p-3 text-sm text-emerald-950"
              data-testid="vip-preassigned-room"
            >
              <p className="text-xs font-medium uppercase tracking-wide text-emerald-700">
                VIP Pre-Selected Room
              </p>
              <p className="mt-1 font-semibold">
                Room {selectedReservation.assigned_room_number || "Assigned"}
                {selectedReservation.assigned_room_floor
                  ? ` (Floor ${selectedReservation.assigned_room_floor})`
                  : ""}{" "}
                · {selectedReservation.room_type_name}
              </p>
              <p className="mt-0.5 text-xs text-emerald-800">
                Room was already assigned during VIP authorization — no need to select a room again.
              </p>
            </div>
          ) : loadingRooms ? (
            <Skeleton className="h-10 w-full" />
          ) : availableRooms.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4">
              No available rooms of this type right now.
            </p>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="room-select">Available Rooms</Label>
              <Select value={selectedRoomId} onValueChange={setSelectedRoomId}>
                <SelectTrigger id="room-select" className="rounded-lg">
                  <SelectValue placeholder="Choose a room" />
                </SelectTrigger>
                <SelectContent>
                  {availableRooms.map((room) => (
                    <SelectItem key={room.id} value={room.id}>
                      Room {room.room_number}
                      {room.floor ? ` (Floor ${room.floor})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="pre-checkin-payment-method">Payment method</Label>
              {(selectedReservation?.is_vip ||
                selectedReservation?.unlinked_vip_authorization_id) && (
                <Button
                  type="button"
                  size="sm"
                  variant={
                    preCheckInPaymentMethod === "complimentary"
                      ? "default"
                      : "outline"
                  }
                  onClick={() => {
                    setPreCheckInPaymentMethod("complimentary");
                    if (
                      !selectedReservation?.is_vip &&
                      selectedReservation?.unlinked_vip_authorization_id
                    ) {
                      void handlePreCheckInPayment(
                        "complimentary",
                        selectedReservation.unlinked_vip_authorization_id,
                      );
                    }
                  }}
                  disabled={processing}
                  className={
                    preCheckInPaymentMethod === "complimentary"
                      ? "h-7 rounded-full bg-emerald-600 px-3 text-xs text-white hover:bg-emerald-700"
                      : "h-7 rounded-full border-emerald-400 px-3 text-xs text-emerald-700 hover:bg-emerald-50"
                  }
                >
                  {selectedReservation?.is_vip
                    ? "VIP Exemption Applied"
                    : "Apply VIP Exemption"}
                </Button>
              )}
            </div>
            <Select
              value={preCheckInPaymentMethod}
              onValueChange={(value) =>
                setPreCheckInPaymentMethod(
                  value as "cash" | "card" | "mobile" | "complimentary",
                )
              }
            >
              <SelectTrigger id="pre-checkin-payment-method" className="rounded-lg">
                <SelectValue placeholder="Choose a payment method" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="card">Card</SelectItem>
                <SelectItem value="mobile">Mobile money</SelectItem>
                {(selectedReservation?.is_vip ||
                  selectedReservation?.unlinked_vip_authorization_id) && (
                  <SelectItem value="complimentary">
                    VIP / Complimentary Exemption
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            {preCheckInPaymentMethod === "complimentary" &&
            (selectedReservation?.is_vip ||
              selectedReservation?.unlinked_vip_authorization_id) ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900">
                <p className="font-semibold">
                  VIP / Complimentary Exemption (GHS 0.00 due before check-in)
                </p>
                <p className="mt-0.5 text-emerald-800">
                  Reason:{" "}
                  {selectedReservation.vip_reason ||
                    selectedReservation.unlinked_vip_reason ||
                    "Approved VIP exception"}
                  {(selectedReservation.vip_ceo_reference ||
                    selectedReservation.unlinked_vip_ceo_reference) &&
                    ` · Ref: ${
                      selectedReservation.vip_ceo_reference ||
                      selectedReservation.unlinked_vip_ceo_reference
                    }`}
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Select a room and payment method below to preview the GRA tax-inclusive total before recording payment.
              </p>
            )}
          </div>

          {(() => {
            if (!selectedReservation || !selectedRoomId || !preCheckInPaymentMethod) {
              return null;
            }
            const isVip = preCheckInPaymentMethod === "complimentary";
            const hasPersistedTax =
              selectedReservation.tax_amount != null &&
              selectedReservation.base_subtotal != null &&
              selectedReservation.total_price != null;
            const checkInPricing = calculateHotelStayPricing({
              basePricePerNight: Number(selectedReservation.base_price || 0),
              checkInDate: selectedReservation.check_in_date,
              checkOutDate: selectedReservation.check_out_date,
              stayType: selectedReservation.stay_type,
              discountPercent:
                selectedReservation.discount_percent != null
                  ? Number(selectedReservation.discount_percent)
                  : undefined,
              roomsCount: 1,
              taxConfig: appSettings.system.taxConfiguration,
              existingUntaxedSubtotal:
                !hasPersistedTax &&
                selectedReservation.total_price != null &&
                Number.isFinite(Number(selectedReservation.total_price))
                  ? Number(selectedReservation.total_price)
                  : null,
              storedBaseSubtotal: hasPersistedTax
                ? Number(selectedReservation.base_subtotal)
                : null,
              storedDiscountAmount: hasPersistedTax
                ? Number(selectedReservation.discount_amount || 0)
                : null,
              storedTaxAmount: hasPersistedTax
                ? Number(selectedReservation.tax_amount)
                : null,
              storedTotalPrice: hasPersistedTax
                ? Number(selectedReservation.total_price)
                : null,
            });
            const chosenRoom = availableRooms.find((r) => r.id === selectedRoomId);
            const paymentRecord = recordedPayments[selectedReservation.id];
            const isPaid = Boolean(selectedReservation.precheckin_paid || paymentRecord);
            const displayMethod =
              preCheckInPaymentMethod === "mobile"
                ? "Mobile Money"
                : preCheckInPaymentMethod === "card"
                  ? "Card"
                  : preCheckInPaymentMethod === "cash"
                    ? "Cash"
                    : "VIP Exemption";

            if (isVip) return null;

            return (
              <div
                className="rounded-2xl border border-orange-200 bg-gradient-to-r from-orange-50 via-amber-50 to-yellow-50 p-3.5 text-xs dark:border-orange-700 dark:from-orange-950/30 dark:via-amber-950/30 dark:to-yellow-950/30"
                data-testid="checkin-tax-preview"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-orange-950 dark:text-orange-100">
                    {selectedReservation.room_type_name}
                    {chosenRoom ? ` · Room ${chosenRoom.room_number}` : ""}
                    {` (${checkInPricing.nights} ${selectedReservation.stay_type === "short_stay" ? "block" : checkInPricing.nights === 1 ? "night" : "nights"})`}
                  </span>
                  {isPaid && (
                    <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
                      Payment Recorded
                    </Badge>
                  )}
                </div>
                <StatutoryLevyTotalsSection
                  grossSubtotal={checkInPricing.grossSubtotal}
                  discountTotal={checkInPricing.discountAmount}
                  subtotal={checkInPricing.taxableSubtotal}
                  taxResult={checkInPricing.taxResult}
                  total={checkInPricing.totalPayable}
                  config={appSettings.system.taxConfiguration}
                  currencyPrefix="GHS "
                  paymentMethod={displayMethod}
                  module="rooms"
                  totalLabel="Total Payable:"
                />
              </div>
            );
          })()}

          {(() => {
            const isPaidForCheckIn = Boolean(
              selectedReservation &&
                (selectedReservation.precheckin_paid ||
                  recordedPayments[selectedReservation.id] ||
                  preCheckInPaymentMethod === "complimentary"),
            );
            return (
              <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button
                  variant="outline"
                  onClick={() => setSelectedReservation(null)}
                  className="rounded-lg"
                >
                  Cancel
                </Button>
                {preCheckInPaymentMethod !== "complimentary" && (
                  <Button
                    variant="secondary"
                    onClick={() => void handlePreCheckInPayment()}
                    disabled={
                      processing ||
                      !selectedRoomId ||
                      !preCheckInPaymentMethod ||
                      isPaidForCheckIn
                    }
                    className="rounded-2xl"
                  >
                    {isPaidForCheckIn ? "Payment Recorded" : "Record payment"}
                  </Button>
                )}
                <Button
                  onClick={handleCheckIn}
                  disabled={processing || !selectedRoomId || !isPaidForCheckIn}
                  className="rounded-2xl bg-gradient-to-r from-emerald-500 via-emerald-400 to-white text-emerald-950 shadow-sm hover:from-emerald-600 hover:via-emerald-500 hover:to-emerald-50 disabled:opacity-50"
                >
                  {processing
                    ? "Processing…"
                    : preCheckInPaymentMethod === "complimentary"
                      ? "Confirm VIP Check-In"
                      : "Confirm Check-In"}
                </Button>
              </DialogFooter>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Checkout payment dialog */}
      <Dialog
        open={!!checkoutGuest}
        onOpenChange={(open) => {
          if (!open && !processing) {
            setCheckoutGuest(null);
            setCheckoutFolio(null);
            setPaymentAmount("");
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-2xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>Confirm Check-Out</DialogTitle>
            <DialogDescription>
              {checkoutGuest &&
                `${checkoutGuest.first_name} ${checkoutGuest.last_name} — Room ${checkoutGuest.room_number || "N/A"}`}
            </DialogDescription>
          </DialogHeader>

          {checkoutGuest && (
            <div className="space-y-4">
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
                <p className="font-semibold">
                  Minimum short-stay period: 2 hours
                </p>
                <p className="mt-1 text-blue-800">
A short-stay booking includes two hours. Guests may check out at any time after check-in; each additional 2 hours 10 minutes adds one room-rate block to the bill.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-muted-foreground">Accommodation payment</p>
                  <p className="font-semibold">Paid at check-in · No refund</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Extras Outstanding</p>
                  <p className="font-semibold">
                    GHS{" "}
                    {Number(checkoutGuest.extras_outstanding ?? 0).toFixed(2)}
                  </p>
                </div>
              </div>
              {loadingCheckoutFolio ? (
                <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900">
                  Calculating every accumulated room, service, food, and other charge before confirmation…
                </div>
              ) : checkoutFolio ? (
                (() => {
                  const accumulatedItems =
                    checkoutFolio.items?.filter(
                      (item) =>
                        item.source_type !== "check_in" &&
                        item.description !== "Room accommodation",
                    ) || [];
                  const accumulatedTotal = accumulatedItems.reduce(
                    (sum, item) => sum + Number(item.total_amount || 0),
                    0,
                  );

                  return (
                    <div className="space-y-2 rounded-xl border border-orange-200 bg-orange-50/60 p-3">
                      <div className="flex items-center justify-between gap-3 text-sm font-semibold">
                        <span>Accumulated checkout charges</span>
                        <span>GHS {accumulatedTotal.toFixed(2)}</span>
                      </div>
                      {accumulatedItems.length ? (
                        <div className="divide-y divide-orange-200 rounded-lg border border-orange-200 bg-background">
                          {accumulatedItems.map((item) => (
                            <div
                              key={item.id || item.description}
                              className="flex items-start justify-between gap-4 px-3 py-2 text-sm"
                            >
                              <span>{item.description}</span>
                              <span className="shrink-0 font-medium">
                                GHS {Number(item.total_amount).toFixed(2)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          No accumulated charges are due.
                        </p>
                      )}
                      <p className="text-xs text-orange-900">
                        Paid at check-in: GHS{" "}
                        {Number(checkoutFolio.paid_amount).toFixed(2)} · Outstanding:
                        GHS {Number(checkoutFolio.balance).toFixed(2)}
                      </p>
                    </div>
                  );
                })()
              ) : null}
              <div className="space-y-2">
                <Label htmlFor="payment-amount">
                  Incidentals Payment at Check-Out
                </Label>
                <Input
                  id="payment-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(e.target.value)}
                  className="rounded-lg"
                  placeholder="0.00"
                  aria-describedby="payment-amount-help"
                  inputMode="decimal"
                  max={
                    checkoutGuest?.extras_outstanding
                      ? Number(checkoutGuest.extras_outstanding)
                      : undefined
                  }
                />
                <p
                  id="payment-amount-help"
                  className="text-xs text-muted-foreground"
                >
                  Leave blank or enter 0 when no extra charges are due. Maximum:
                  GHS {Number(checkoutGuest.extras_outstanding ?? 0).toFixed(2)}
                  .
                </p>
              </div>
              {Number(checkoutGuest.extras_outstanding ?? 0) > 0 && (
                <div className="space-y-2">
                  <Label htmlFor="checkout-payment-method">Payment Method</Label>
                  <Select
                    value={checkoutPaymentMethod}
                    onValueChange={(value) =>
                      setCheckoutPaymentMethod(value as "cash" | "card" | "mobile")
                    }
                  >
                    <SelectTrigger id="checkout-payment-method" className="rounded-lg">
                      <SelectValue placeholder="Choose checkout payment method" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="card">Card</SelectItem>
                      <SelectItem value="mobile">Mobile Money</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row">
            <Button
              variant="outline"
              onClick={() => {
                setCheckoutGuest(null);
                setPaymentAmount("");
              }}
              disabled={processing}
              className="rounded-lg"
            >
              Cancel
            </Button>
            <Button
              onClick={handleCheckOut}
              disabled={
                processing ||
                loadingCheckoutFolio ||
                !checkoutFolio ||
                !checkoutGuest ||
                (paymentAmount.trim() !== "" &&
                  (!Number.isFinite(Number(paymentAmount)) ||
                    Number(paymentAmount) < 0 ||
                    Math.round(Number(paymentAmount) * 100) >
                      Math.round(Number(checkoutGuest?.extras_outstanding ?? checkoutGuest?.balance ?? 0) * 100)))
              }
              className="rounded-2xl bg-gradient-to-r from-orange-500 via-amber-500 to-yellow-500 hover:from-orange-600 hover:via-amber-600 hover:to-yellow-600 text-white"
            >
              {processing ? "Processing…" : "Confirm Check-Out"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {checkoutDisclosure && (
        <Dialog
          open={Boolean(checkoutDisclosure)}
          onOpenChange={(open) => !open && setCheckoutDisclosure(null)}
        >
<DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] max-w-lg overflow-y-auto rounded-2xl p-3 sm:w-[calc(100%-2rem)] sm:p-6">
            <DialogHeader>
              <DialogTitle>Checkout amount disclosed</DialogTitle>
              <DialogDescription>
                Final server-calculated spending summary for Admin and Hotel
                Reception.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:grid-cols-3">
              <div>
                <p className="text-xs text-emerald-800">
                  Services, food & beverages
                </p>
                <p className="text-lg font-bold text-emerald-950">
                  GHS {checkoutDisclosure.grossSpent.toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-xs text-emerald-800">Complimentary</p>
                <p className="text-lg font-bold text-emerald-950">
                  GHS {checkoutDisclosure.complimentaryAmount.toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-xs text-emerald-800">Net collected</p>
                <p className="text-lg font-bold text-emerald-950">
                  GHS {checkoutDisclosure.netSpent.toFixed(2)}
                </p>
              </div>
            </div>
            <div className="space-y-2">
              {checkoutDisclosure.items.map((item, index) => (
                <div
                  key={`${item.description}-${index}`}
                  className="flex justify-between gap-3 border-b py-2 text-sm"
                >
                  <span>
                    {item.description} · {item.quantity} × {item.category}
                  </span>
                  <span className="font-medium">
                    GHS {Number(item.total_amount).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                onClick={() => {
                  void printHotelReceipt({
                    title: "Checkout Folio Receipt",
                    hotel: hotelReceiptIdentity,
                    orderNumber: checkoutDisclosure.orderNumber || "FOLIO-OUT",
                    guestName: checkoutDisclosure.guestName || "Guest",
                    roomNumber: checkoutDisclosure.roomNumber,
                    items: checkoutDisclosure.items.length
                      ? checkoutDisclosure.items.map((item) => ({
                          description: `${item.description} (${item.category})`,
                          quantity: item.quantity,
                          totalAmount: Number(item.total_amount),
                        }))
                      : [
                          {
                            description: "Accommodation & Incidental Charges",
                            quantity: 1,
                            totalAmount: checkoutDisclosure.netSpent,
                          },
                        ],
                    subtotal: checkoutDisclosure.netSpent,
                    total: checkoutDisclosure.netSpent,
                    taxInclusive: true,
                    taxConfig: appSettings.system.taxConfiguration,
                    module: "rooms",
                    paperSize: receiptSettings.paperSize || "80mm",
                    footer: receiptSettings.includeFooter
                      ? "Thank you for staying at Kumbisaly Heritage. Checkout folio settled."
                      : "",
                  });
                }}
              >
                <Printer className="h-4 w-4" />
                Print Folio Receipt
              </Button>
              <Button onClick={() => setCheckoutDisclosure(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Guest folio dialog */}
      <Dialog
        open={!!folioGuest}
        onOpenChange={(open) => !open && setFolioGuest(null)}
      >
        <DialogContent className="vertical-scroll-panel max-w-lg max-h-[90dvh]">
          <DialogHeader>
            <DialogTitle>Guest Folio</DialogTitle>
            <DialogDescription>
              {folioGuest &&
                `${folioGuest.first_name} ${folioGuest.last_name} — Room ${folioGuest.room_number || "N/A"} — ${folioGuest.reservation_number}`}
            </DialogDescription>
          </DialogHeader>

          {loadingFolio ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-full" />
              <Skeleton className="h-6 w-full" />
            </div>
          ) : folio ? (
            <div className="space-y-4">
              <div className="min-w-0 rounded-lg border border-orange-100 bg-orange-50/40 p-3 text-sm dark:border-orange-900/40 dark:bg-orange-950/20">
                <p className="text-muted-foreground">Account</p>
                <p className="font-semibold">
                  {folio.items?.find(
                    (item) => item.performed_by_name || item.performed_by_email,
                  )?.performed_by_name ||
                    folio.items?.find((item) => item.performed_by_email)
                      ?.performed_by_email ||
                    "Unknown account"}
                </p>
              </div>
              <div className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-orange-100 p-3 text-sm dark:border-orange-900/40">
                <div>
                  <p className="text-muted-foreground">Room Charges</p>
                  <p className="break-words font-semibold">
                    GHS {Number(folio.room_charge).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Service Charges</p>
                  <p className="font-semibold">
                    GHS {Number(folio.service_charges).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Food & Beverage</p>
                  <p className="font-semibold">
                    GHS {Number(folio.food_charges).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Other Charges</p>
                  <p className="font-semibold">
                    GHS {Number(folio.other_charges).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Total Charges</p>
                  <p className="font-semibold">
                    GHS {Number(folio.total_charges).toFixed(2)}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Paid</p>
                  <p className="font-semibold">
                    GHS {Number(folio.paid_amount).toFixed(2)}
                  </p>
                </div>
                <div className="border-t border-orange-100 pt-2 dark:border-orange-900/40">
                  <p className="text-muted-foreground">Outstanding Balance</p>
                  <p className="text-lg font-bold text-orange-600 dark:text-orange-400">
                    GHS {Number(folio.balance).toFixed(2)}
                  </p>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-orange-200 bg-orange-50/40 p-3 dark:border-orange-900/50 dark:bg-orange-950/20">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="flex items-center gap-2 text-sm font-semibold">
                      <Utensils className="h-4 w-4 text-orange-600" /> Add Food
                      & Beverage Order
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
Select active menu items, take payment immediately, and send the
  order to the restaurant. Food and beverage never enters the room folio.
                    </p>
                  </div>
                  <Badge variant="outline" className="shrink-0">
                    GHS {(restaurantTotal > 0 ? calculateTaxes(restaurantTotal, appSettings.system.taxConfiguration, "pos").total : 0).toFixed(2)}
                  </Badge>
                </div>
                {loadingRestaurantMenu ? (
                  <div className="space-y-2">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                  </div>
                ) : restaurantMenu.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                    No active menu items are available.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <Input
                      value={restaurantSearch}
                      onChange={(event) => setRestaurantSearch(event.target.value)}
                      placeholder="Search food and beverage items..."
                      aria-label="Search food and beverage items"
                      className="h-9 rounded-lg bg-background"
                    />
                    <div className="max-h-52 min-w-0 space-y-2 overflow-y-auto pr-1">
                    {filteredRestaurantMenu.map((item) => {
                      const quantity = restaurantCart[item.id] || 0;
                      return (
                        <div
                          key={item.id}
                          className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-lg border bg-background p-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {item.name}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              GHS {item.price.toFixed(2)} · {item.category}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-8 w-8"
                              onClick={() =>
                                updateRestaurantQuantity(item.id, -1)
                              }
                              disabled={quantity === 0}
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="w-6 text-center text-sm font-semibold">
                              {quantity}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-8 w-8"
                              onClick={() =>
                                updateRestaurantQuantity(item.id, 1)
                              }
                              disabled={!item.inStock}
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                    {filteredRestaurantMenu.length === 0 && (
                      <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
                        No menu items match that search.
                      </p>
                    )}
                    </div>
                  </div>
                )}
                {restaurantTotal > 0 && (() => {
                  const posTaxes = calculateTaxes(
                    restaurantTotal,
                    appSettings.system.taxConfiguration,
                    "pos",
                  );
                  return (
                    <div
                      data-testid="folio-fb-tax-preview"
                      className="rounded-lg border border-orange-200 bg-background/90 p-2.5 text-xs dark:border-orange-800"
                    >
                      <StatutoryLevyTotalsSection
                        grossSubtotal={restaurantTotal}
                        subtotal={posTaxes.subtotal}
                        taxResult={posTaxes}
                        total={posTaxes.total}
                        config={appSettings.system.taxConfiguration}
                        currencyPrefix="GHS "
                        module="pos"
                        totalLabel="Total Payable (Incl. GRA Tax):"
                      />
                    </div>
                  );
                })()}
                {latestRestaurantOrder && (
                  <p className="rounded-lg bg-emerald-50 p-2 text-xs text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
                    {latestRestaurantOrder.orderNumber} sent to restaurant and
                    paid at order time; the room folio is unchanged.
                  </p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="button"
                    className="flex-1 rounded-lg bg-orange-600 text-white hover:bg-orange-700"
                    onClick={() => handleRestaurantOrder(false)}
                    disabled={sendingRestaurantOrder || restaurantTotal <= 0}
                  >
                    {sendingRestaurantOrder ? "Sending…" : "Charge & Send"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1 rounded-lg"
                    onClick={() => handleRestaurantOrder(true)}
                    disabled={sendingRestaurantOrder || restaurantTotal <= 0}
                  >
                    <Printer className="mr-2 h-4 w-4" /> Charge, Send & Print
                  </Button>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">Add a Charge (Service / Food / Other)</p>
                  <Badge variant="outline" className="text-[11px]">
                    Instant pay keeps checkout balance at GHS 0.00
                  </Badge>
                </div>
                {(() => {
                  const selectedSupply =
                    chargeType === "other" && selectedSupplyId !== "custom"
                      ? folioSupplies.find((s) => s.id === selectedSupplyId) ?? null
                      : null;
                  const supplyFilter = supplySearch.trim().toLowerCase();
                  const filteredSupplies = folioSupplies.filter(
                    (s) =>
                      !supplyFilter ||
                      `${s.name} ${s.sku} ${s.departmentScope}`.toLowerCase().includes(supplyFilter),
                  );
                  const unitPriceNum = Number(chargeAmount || 0);
                  const qtyNum = Math.max(1, Number(chargeQuantity || 1));
                  const lineNet = Number.isFinite(unitPriceNum) && unitPriceNum > 0
                    ? Math.round(unitPriceNum * qtyNum * 100) / 100
                    : 0;
                  const chargeTaxModule = chargeType === "food" ? "pos" : "rooms";
                  const chargeTaxPreview =
                    lineNet > 0
                      ? calculateTaxes(lineNet, appSettings.system.taxConfiguration, chargeTaxModule)
                      : null;

                  return (
                    <>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <Select
                          value={chargeType}
                          onValueChange={(v) => {
                            const nextType = v as typeof chargeType;
                            setChargeType(nextType);
                            if (nextType !== "other") {
                              setSelectedSupplyId("custom");
                              setChargeQuantity("1");
                            }
                          }}
                        >
                          <SelectTrigger className="rounded-lg" aria-label="Charge category">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="service">Service</SelectItem>
                            <SelectItem value="food">Food &amp; Beverage</SelectItem>
                            <SelectItem value="other">Other</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          type="number"
                          min={1}
                          step={1}
                          max={selectedSupply ? selectedSupply.quantity : undefined}
                          placeholder="Qty"
                          aria-label="Quantity"
                          value={chargeQuantity}
                          onChange={(e) => setChargeQuantity(e.target.value)}
                          className="rounded-lg"
                        />
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder={qtyNum > 1 ? "Unit Price (GHS)" : "Amount (GHS)"}
                          aria-label="Unit price (GHS)"
                          value={chargeAmount}
                          onChange={(e) => setChargeAmount(e.target.value)}
                          className="rounded-lg"
                        />
                      </div>

                      {chargeType === "other" && (
                        <div
                          data-testid="folio-other-supplies-picker"
                          className="space-y-2 rounded-lg border border-orange-200 bg-orange-50/40 p-2.5 dark:border-orange-900/50 dark:bg-orange-950/20"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-orange-900 dark:text-orange-100">
                              Guest Retail Amenities (Bulbs, Cleaning &amp; Kitchen Excluded)
                            </p>
                            <Badge variant="outline" className="text-[10px]">
                              {folioSupplies.length} retail items
                            </Badge>
                          </div>
                          <Input
                            value={supplySearch}
                            onChange={(e) => setSupplySearch(e.target.value)}
                            placeholder="Search Toothbrush, Pepsodent, Deodorant, Spray..."
                            aria-label="Search hotel supplies"
                            className="h-8 rounded-lg bg-background text-xs"
                          />
                          {loadingFolioSupplies ? (
                            <Skeleton className="h-16 w-full" />
                          ) : (
                            <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSupplyId("custom");
                                  setChargeDescription("");
                                  setChargeAmount("");
                                  setChargeQuantity("1");
                                }}
                                className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs transition ${
                                  selectedSupplyId === "custom"
                                    ? "border-orange-500 bg-orange-100/70 font-semibold text-orange-950 dark:bg-orange-950/60 dark:text-orange-100"
                                    : "bg-background hover:bg-muted/60"
                                }`}
                              >
                                <span>Custom / Service Item (e.g. Laundry, Keycard)</span>
                                <span className="text-[10px] text-muted-foreground">Manual price</span>
                              </button>
                              {filteredSupplies.map((supply) => {
                                const isSelected = selectedSupplyId === supply.id;
                                const isOutOfStock = supply.quantity <= 0;
                                const hasGuestPrice =
                                  supply.sellingPrice !== null && supply.sellingPrice > 0;
                                return (
                                  <button
                                    key={supply.id}
                                    type="button"
                                    disabled={isOutOfStock}
                                    onClick={() => {
                                      setSelectedSupplyId(supply.id);
                                      setChargeDescription(supply.name);
                                      setChargeQuantity("1");
                                      setChargeAmount(
                                        hasGuestPrice ? Number(supply.sellingPrice).toFixed(2) : "",
                                      );
                                    }}
                                    className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                      isSelected
                                        ? "border-orange-500 bg-orange-100/80 text-orange-950 dark:bg-orange-950/60 dark:text-orange-100"
                                        : "bg-background hover:bg-muted/60"
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <p className="truncate font-medium">{supply.name}</p>
                                      <p className="text-[11px] text-muted-foreground capitalize">
                                        {supply.departmentScope} · {supply.quantity} {supply.unit} left
                                      </p>
                                    </div>
                                    <Badge
                                      variant={hasGuestPrice ? "secondary" : "outline"}
                                      className={
                                        hasGuestPrice
                                          ? "shrink-0 bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                                          : "shrink-0 text-[10px]"
                                      }
                                    >
                                      {hasGuestPrice
                                        ? `GHS ${Number(supply.sellingPrice).toFixed(2)}`
                                        : "Enter price"}
                                    </Badge>
                                  </button>
                                );
                              })}
                              {filteredSupplies.length === 0 && (
                                <p className="rounded-lg border border-dashed p-2 text-center text-xs text-muted-foreground">
                                  {folioSupplies.length === 0
                                    ? "No guest retail amenities are enabled yet. In Inventory, edit a Hotel/Shared supply (e.g. Toothbrush, Pepsodent) and enable 'Sell to Guests on Folio'."
                                    : "No guest retail amenities match that search."}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      <Input
                        placeholder={
                          chargeType === "other"
                            ? "Selected item or custom description (e.g. Toothbrush, Laundry)"
                            : "Item or service description (e.g. Laundry, Pressing, Room Service)"
                        }
                        value={chargeDescription}
                        onChange={(e) => setChargeDescription(e.target.value)}
                        className="rounded-lg"
                      />

                      {chargeTaxPreview && (
                        <div
                          data-testid="folio-charge-tax-preview"
                          className="rounded-lg border border-orange-200 bg-orange-50/60 p-2.5 text-xs dark:border-orange-900/50 dark:bg-orange-950/20"
                        >
                          <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-orange-950 dark:text-orange-100">
                            <span>
                              {chargeDescription.trim() || selectedSupply?.name || "Folio Charge"} × {qtyNum}
                            </span>
                            <span>Net: GHS {lineNet.toFixed(2)}</span>
                          </div>
                          <StatutoryLevyTotalsSection
                            grossSubtotal={lineNet}
                            subtotal={chargeTaxPreview.subtotal}
                            taxResult={chargeTaxPreview}
                            total={chargeTaxPreview.total}
                            config={appSettings.system.taxConfiguration}
                            currencyPrefix="GHS "
                            paymentMethod={instantPayMethod}
                            module={chargeTaxModule}
                            totalLabel="Total Payable:"
                          />
                        </div>
                      )}
                    </>
                  );
                })()}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
                  <Select
                    value={instantPayMethod}
                    onValueChange={(v) => setInstantPayMethod(v as typeof instantPayMethod)}
                  >
                    <SelectTrigger className="rounded-lg" aria-label="Instant payment method">
                      <SelectValue placeholder="Instant pay method" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="cash">Instant Pay: Cash</SelectItem>
                      <SelectItem value="card">Instant Pay: Card</SelectItem>
                      <SelectItem value="mobile">Instant Pay: Mobile Money</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    onClick={() => void handleAddCharge(true)}
                    disabled={addingCharge || !chargeAmount}
                    className="rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    {addingCharge ? "Saving…" : "Confirm Instant Payment"}
                  </Button>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleAddCharge(false)}
                  disabled={addingCharge || !chargeAmount}
                  className="w-full rounded-lg"
                >
                  Add to Folio Balance (Pay at Checkout)
                </Button>
              </div>

              {(Boolean(folio.items?.length) || Boolean(folio.restaurantOrders?.length)) && (
                <div className="space-y-2 rounded-lg border p-3">
                  <p className="text-sm font-medium">Folio Items &amp; Refunds</p>
                  <p className="text-xs text-muted-foreground">
                    Request a refund on any paid item or room-service order; Admin, GM, Hotel or Restaurant Manager confirms in Refund Management.
                  </p>
                  <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                    {(folio.items ?? [])
                      .filter((it) => Number(it.total_amount) > 0)
                      .map((item) => {
                        const isPaidInstant = item.source_type === "folio_instant" || Number(folio.paid_amount) > 0;
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-2 rounded-lg border bg-background p-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-medium">{item.description}</p>
                              <p className="text-muted-foreground capitalize">
                                {item.category || "charge"} · GHS {Number(item.total_amount).toFixed(2)}
                              </p>
                            </div>
                            {isPaidInstant && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 shrink-0 text-xs"
                                onClick={() => {
                                  const maxAmt = Math.min(Number(item.total_amount), Number(folio.paid_amount || 0)) || Number(item.total_amount);
                                  setFolioRefundTarget({
                                    orderId:
                                      item.category === "food"
                                        ? item.source_id || item.id
                                        : folioGuest?.id || folio.reservation_id,
                                    label: item.description,
                                    reference: folio.reservation_number || folioGuest?.reservation_number || `FOLIO-${folio.reservation_id.slice(0, 8)}`,
                                    maxAmount: maxAmt,
                                    source: item.category === "food" ? "hotel_folio_restaurant" : "hotel_folio",
                                  });
                                  setFolioRefundAmount(maxAmt.toFixed(2));
                                  setFolioRefundMethod("cash");
                                  setFolioRefundReason("");
                                }}
                              >
                                Refund
                              </Button>
                            )}
                          </div>
                        );
                      })}
                    {(folio.restaurantOrders ?? []).map((ord) => {
                      const itemNames = Array.isArray(ord.items)
                        ? ord.items.map((x) => `${x.quantity ?? 1}x ${x.name ?? "Item"}`).join(", ")
                        : ord.ordernumber;
                      return (
                        <div
                          key={ord.ordernumber}
                          className="flex items-center justify-between gap-2 rounded-lg border bg-background p-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium">{itemNames}</p>
                            <p className="text-muted-foreground">
                              Room Service ({ord.ordernumber}) · Paid GHS {Number(ord.total).toFixed(2)}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 text-xs"
                            onClick={() => {
                              const maxAmt = Number(ord.total || 0);
                              setFolioRefundTarget({
                                orderId: ord.id || ord.ordernumber,
                                transactionId: ord.transaction_reference || ord.ordernumber,
                                label: itemNames,
                                reference: ord.ordernumber,
                                maxAmount: maxAmt,
                                source: "hotel_folio_restaurant",
                              });
                              setFolioRefundAmount(maxAmt.toFixed(2));
                              setFolioRefundMethod("cash");
                              setFolioRefundReason("");
                            }}
                          >
                            Refund
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                  {(folio.refundRequests?.length ?? 0) > 0 && (
                    <div className="space-y-1 border-t pt-2">
                      <p className="text-xs font-medium text-muted-foreground">Recent Folio Refund Requests</p>
                      {folio.refundRequests?.map((rf) => (
                        <div key={rf.id} className="flex items-center justify-between text-xs">
                          <span className="truncate">{rf.ordernumber} · {rf.reason}</span>
                          <Badge variant="secondary" className="capitalize">
                            GHS {Number(rf.refundamount).toFixed(2)} ({rf.status})
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground py-4">
              No folio data available.
            </p>
          )}

          <DialogFooter className="flex-col sm:flex-row gap-2">
            {folio && (
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                onClick={() => {
                  const rawFolioItems = (folio.items ?? []).filter(
                    (it) => Number(it.total_amount) > 0,
                  );
                  const folioItems: HotelReceiptItem[] = rawFolioItems.length
                    ? rawFolioItems.map((it) => ({
                        description: `${it.description}${it.category ? ` (${it.category})` : ""}`,
                        quantity: Number(it.quantity || 1),
                        totalAmount: Number(it.total_amount),
                      }))
                    : [
                        ...(Number(folio.room_charge || 0) > 0
                          ? [{ description: "Room Accommodation Charges", quantity: 1, totalAmount: Number(folio.room_charge) }]
                          : []),
                        ...(Number(folio.service_charges || 0) > 0
                          ? [{ description: "Incidental Service Charges", quantity: 1, totalAmount: Number(folio.service_charges) }]
                          : []),
                        ...(Number(folio.food_charges || 0) > 0
                          ? [{ description: "Food & Beverage Charges", quantity: 1, totalAmount: Number(folio.food_charges) }]
                          : []),
                        ...(Number(folio.other_charges || 0) > 0
                          ? [{ description: "Other Miscellaneous Charges", quantity: 1, totalAmount: Number(folio.other_charges) }]
                          : []),
                      ];
                  const explicitTaxSum = rawFolioItems.reduce(
                    (sum, it) => sum + Number(it.tax_amount || 0),
                    0,
                  );
                  const explicitNetSum = rawFolioItems.reduce(
                    (sum, it) => sum + Number(it.net_amount || 0),
                    0,
                  );
                  void printHotelReceipt({
                    title: "Guest Folio Statement",
                    hotel: hotelReceiptIdentity,
                    orderNumber: folioGuest?.reservation_number || "FOLIO",
                    guestName: folioGuest
                      ? `${folioGuest.first_name} ${folioGuest.last_name}`
                      : "Guest",
                    roomNumber: folioGuest?.room_number || undefined,
                    items: folioItems.length
                      ? folioItems
                      : [
                          {
                            description: "Total Folio Charges",
                            quantity: 1,
                            totalAmount: Number(folio.total_charges || 0),
                          },
                        ],
                    subtotal:
                      explicitNetSum > 0 && explicitTaxSum > 0
                        ? explicitNetSum
                        : undefined,
                    tax: explicitTaxSum > 0 ? explicitTaxSum : undefined,
                    total: Number(folio.total_charges || 0),
                    taxInclusive: true,
                    balance: Number(folio.balance || 0),
                    taxConfig: appSettings.system.taxConfiguration,
                    module: "rooms",
                    paperSize: receiptSettings.paperSize || "80mm",
                    footer: receiptSettings.includeFooter
                      ? "Thank you for staying at Kumbisaly Heritage. Guest Folio Statement."
                      : "",
                  });
                }}
              >
                <Printer className="h-4 w-4" />
                Print Folio Statement
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => setFolioGuest(null)}
              className="rounded-lg"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(folioRefundTarget)}
        onOpenChange={(open) => !open && !submittingFolioRefund && setFolioRefundTarget(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Request Folio Refund</DialogTitle>
            <DialogDescription>
              Submit a refund request for <strong>{folioRefundTarget?.label}</strong> ({folioRefundTarget?.reference}). Only Admin, GM, Hotel Manager, or Restaurant Manager can confirm it in Refund Management.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="folio-refund-amt">Amount (Max GHS {folioRefundTarget?.maxAmount.toFixed(2)})</Label>
                <Input
                  id="folio-refund-amt"
                  type="number"
                  min="0.01"
                  max={folioRefundTarget?.maxAmount.toFixed(2)}
                  step="0.01"
                  value={folioRefundAmount}
                  onChange={(e) => setFolioRefundAmount(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="folio-refund-method">Method</Label>
                <Select
                  value={folioRefundMethod}
                  onValueChange={(v) => setFolioRefundMethod(v as typeof folioRefundMethod)}
                >
                  <SelectTrigger id="folio-refund-method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="card">Card</SelectItem>
                    <SelectItem value="mobile">Mobile Money</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="folio-refund-reason">Reason</Label>
              <Input
                id="folio-refund-reason"
                placeholder="e.g. Unopened item returned / billing correction"
                value={folioRefundReason}
                onChange={(e) => setFolioRefundReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setFolioRefundTarget(null)}
              disabled={submittingFolioRefund}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleRequestFolioRefund()}
              disabled={submittingFolioRefund}
            >
              {submittingFolioRefund ? "Submitting…" : "Submit Refund Request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ComplimentaryAuthorizationsPanel />
      </div>
    </div>
  );
}

export default function CheckInPageGuarded() {
  return (
    <RoleGuard section="checkIn">
      <CheckInPage />
    </RoleGuard>
  );
}
