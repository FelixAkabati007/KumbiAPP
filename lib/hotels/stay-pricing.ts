import type { TaxConfiguration } from "@/lib/settings";
import {
  calculateTaxes,
  defaultTaxConfiguration,
  roundMoney,
  type TaxCalculationResult,
} from "@/lib/tax-calc";

export interface StayPricingInput {
  basePricePerNight: number;
  checkInDate?: string | Date | null;
  checkOutDate?: string | Date | null;
  stayType?: string | null;
  discountPercent?: number | null;
  roomsCount?: number | null;
  taxConfig?: Partial<TaxConfiguration>;
  /** Untaxed room total already stored on legacy reservations (prior to GRA tax persistence). */
  existingUntaxedSubtotal?: number | null;
  /** Stored snapshot columns from reservations/booking_groups when already persisted. */
  storedBaseSubtotal?: number | null;
  storedDiscountAmount?: number | null;
  storedTaxAmount?: number | null;
  storedTotalPrice?: number | null;
}

export interface StayPricingBreakdown {
  nights: number;
  roomsCount: number;
  grossSubtotal: number;
  discountAmount: number;
  taxableSubtotal: number;
  taxAmount: number;
  totalPayable: number;
  taxResult: TaxCalculationResult;
  taxConfig: TaxConfiguration;
}

function toUtcDayTimestamp(value?: string | Date | null): number | null {
  if (!value) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate());
  }
  const isoDay = String(value).trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay);
  if (match) {
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
}

export function calculateStayNights(
  checkInDate?: string | Date | null,
  checkOutDate?: string | Date | null,
  stayType?: string | null,
): number {
  if (stayType === "short_stay") return 1;
  const start = toUtcDayTimestamp(checkInDate);
  const end = toUtcDayTimestamp(checkOutDate);
  if (start === null || end === null) return 1;
  return Math.max(1, Math.round((end - start) / 86_400_000));
}

/**
 * Computes consistent Ghana GRA statutory taxes and totals for hotel bookings and pre-check-in settlement.
 */
export function calculateHotelStayPricing(input: StayPricingInput): StayPricingBreakdown {
  const nights = calculateStayNights(input.checkInDate, input.checkOutDate, input.stayType);
  const roomsCount = Math.max(1, Number(input.roomsCount) || 1);
  const ratePerNight = Math.max(0, Number(input.basePricePerNight) || 0);
  const discountPct = Math.max(0, Math.min(100, Number(input.discountPercent) || 0));
  const mergedConfig: TaxConfiguration = {
    ...defaultTaxConfiguration,
    ...(input.taxConfig || {}),
  };

  if (
    input.storedTaxAmount != null &&
    Number.isFinite(Number(input.storedTaxAmount)) &&
    input.storedBaseSubtotal != null &&
    Number.isFinite(Number(input.storedBaseSubtotal)) &&
    input.storedTotalPrice != null &&
    Number.isFinite(Number(input.storedTotalPrice))
  ) {
    const storedDiscount = roundMoney(Math.max(0, Number(input.storedDiscountAmount) || 0));
    const storedBase = roundMoney(Math.max(0, Number(input.storedBaseSubtotal)));
    const taxableSubtotal = roundMoney(Math.max(0, storedBase - storedDiscount));
    const computed = calculateTaxes(taxableSubtotal, mergedConfig, "rooms");
    const taxAmount = roundMoney(Math.max(0, Number(input.storedTaxAmount)));
    const totalPayable = roundMoney(Math.max(0, Number(input.storedTotalPrice)));
    return {
      nights,
      roomsCount,
      grossSubtotal: storedBase,
      discountAmount: storedDiscount,
      taxableSubtotal: computed.subtotal,
      taxAmount,
      totalPayable,
      taxResult: {
        ...computed,
        tax: taxAmount,
        total: totalPayable,
      },
      taxConfig: mergedConfig,
    };
  }

  const computedGross = roundMoney(ratePerNight * nights * roomsCount);
  const untaxedOverride =
    input.existingUntaxedSubtotal != null &&
    Number.isFinite(Number(input.existingUntaxedSubtotal))
      ? roundMoney(Math.max(0, Number(input.existingUntaxedSubtotal)))
      : null;

  const grossSubtotal =
    computedGross > 0
      ? computedGross
      : untaxedOverride ?? 0;

  const taxableSubtotal =
    untaxedOverride != null
      ? untaxedOverride
      : roundMoney(grossSubtotal * (1 - discountPct / 100));

  const discountAmount = roundMoney(Math.max(0, grossSubtotal - taxableSubtotal));
  const taxResult = calculateTaxes(taxableSubtotal, mergedConfig, "rooms");

  return {
    nights,
    roomsCount,
    grossSubtotal,
    discountAmount,
    taxableSubtotal: taxResult.subtotal,
    taxAmount: taxResult.tax,
    totalPayable: taxResult.total,
    taxResult,
    taxConfig: mergedConfig,
  };
}
