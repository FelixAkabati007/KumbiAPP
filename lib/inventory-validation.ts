import {
  ALL_CANONICAL_UNIT_VALUES,
  isInventoryUnit as isKnownInventoryUnit,
} from "./inventory-units";

export const INVENTORY_UNITS = ALL_CANONICAL_UNIT_VALUES;

export function validateInventoryNumber(value: unknown, field: string) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0
    ? null
    : `${field} must be a non-negative number`;
}

// Accepts anything recognized by either list, so real-world unit strings already stored
// in the database (e.g. "litres", "bags", "boxes", "rolls", "trays") validate consistently
// with the alias-aware conversion system used for recipe/inventory unit syncing.
export function isInventoryUnit(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if ((INVENTORY_UNITS as readonly string[]).includes(value)) return true;
  return isKnownInventoryUnit(value);
}
