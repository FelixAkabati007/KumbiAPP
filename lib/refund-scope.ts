export type RefundDepartment = "hotel" | "restaurant" | "event" | "gym";

export interface RefundScopeInput {
  orderNumber?: string | null;
  transactionId?: string | null;
  additionalNotes?: string | null;
  source?: string | null;
  reservationId?: string | null;
}

/**
 * Classifies a refund request or payload into its owning operational department.
 * Checks explicit folio/source tags before order-number prefixes to avoid substring collisions
 * (such as "hotel_folio_restaurant" or "restaurant" matching "hotel" / "res").
 */
export function classifyRefundDepartment(input: RefundScopeInput): RefundDepartment {
  const source = String(input.source ?? "").trim().toLowerCase();
  const orderNumber = String(input.orderNumber ?? "").trim().toUpperCase();
  const transactionId = String(input.transactionId ?? "").trim().toUpperCase();
  const notes = String(input.additionalNotes ?? "").toLowerCase();
  const hasReservation = typeof input.reservationId === "string" && input.reservationId.trim().length > 0;

  if (
    source === "hotel_folio_restaurant" ||
    notes.includes("[foliosource:hotel_folio_restaurant]")
  ) {
    return "restaurant";
  }

  if (
    source === "event" ||
    orderNumber.startsWith("EVENT-") ||
    transactionId.startsWith("EVT-REF:")
  ) {
    return "event";
  }

  if (
    source === "gym" ||
    orderNumber.startsWith("GYM-") ||
    transactionId.startsWith("GYM-REF:")
  ) {
    return "gym";
  }

  if (
    source === "hotel" ||
    source === "hotel_folio" ||
    notes.includes("[foliosource:hotel_folio]") ||
    orderNumber.startsWith("RES-") ||
    orderNumber.startsWith("RES") ||
    orderNumber.startsWith("HOTEL-") ||
    orderNumber.startsWith("FOLIO-") ||
    (hasReservation && source !== "restaurant")
  ) {
    return "hotel";
  }

  return "restaurant";
}

export function isHotelRefundAllowedForRole(
  role: string | null | undefined,
  input: RefundScopeInput,
  options: { allowFolioRestaurantSubmission?: boolean } = {},
): boolean {
  const normalizedSource = String(input.source ?? "").trim().toLowerCase();
  const department = classifyRefundDepartment(input);
  if (role === "hotelManager" || role === "frontDesk") {
    if (
      options.allowFolioRestaurantSubmission &&
      normalizedSource === "hotel_folio_restaurant"
    ) {
      return true;
    }
    return department === "hotel";
  }
  if (role === "restaurantManager" || role === "staff") {
    return department === "restaurant";
  }
  return true;
}
