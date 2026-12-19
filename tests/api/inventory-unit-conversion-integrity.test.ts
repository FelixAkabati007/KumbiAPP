import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPurchaseToStockQuantity,
  getRecipeDeductionQuantity,
  normalizeCountLabel,
} from "@/lib/inventory-units";
import { calculateInventoryLineCost } from "@/lib/inventory-cost";
import { calculateMenuAvailability } from "@/lib/menu-availability";

const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockRequirePermission = vi.fn();
const mockRequireRole = vi.fn();

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/api-auth", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
  requireRole: (...args: unknown[]) => mockRequireRole(...args),
}));

vi.mock("@/lib/property-time", () => ({
  getCanonicalTransactionTimestamp: vi.fn().mockResolvedValue("2026-12-19T12:00:00.000Z"),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/roles", async () => {
  const actual = await vi.importActual<typeof import("@/lib/roles")>("@/lib/roles");
  return {
    ...actual,
    canTopUpInventory: vi.fn(() => true),
  };
});

vi.mock("@/lib/db/ensure-topup-schema", () => ({
  ensureTopUpReviewSchema: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/menu-change-events", () => ({
  recordMenuChange: vi.fn().mockResolvedValue(undefined),
}));

describe("Inventory Unit Conversion Integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    mockRequirePermission.mockResolvedValue({
      session: { id: "u-1", name: "Admin", email: "admin@test.com", role: "admin" },
      error: null,
    });
    mockRequireRole.mockResolvedValue({
      session: { id: "u-1", name: "Admin", email: "admin@test.com", role: "admin" },
      error: null,
    });
  });

  it("keeps distinct discrete container labels and computes purchase-to-stock quantities accurately", () => {
    expect(normalizeCountLabel("crates")).toBe("crate");
    expect(normalizeCountLabel("Bottles")).toBe("bottle");

    // 2 crates @ 24 units/crate => 48 units
    expect(
      getPurchaseToStockQuantity(2, "crate", "units", {
        containerUnit: "crate",
        quantityPerContainer: 24,
      }),
    ).toBe(48);

    // 3 bottles @ 750 ml/bottle => 2250 ml
    expect(
      getPurchaseToStockQuantity(3, "bottle", "ml", {
        containerUnit: "bottle",
        quantityPerContainer: 750,
      }),
    ).toBe(2250);

    // 2 lb => 0.90718474 kg (physical mass conversion, NOT 2000)
    expect(
      getPurchaseToStockQuantity(2, "lb", "kg", {
        containerUnit: "lb",
        quantityPerContainer: 1,
      }),
    ).toBeCloseTo(0.90718474, 6);

    // Reject incompatible purchase unit when no conversion or packaging exists
    expect(getPurchaseToStockQuantity(1, "bag", "ml", {})).toBeNull();
  });

  it("deducts recipes with yield_factor, chef_yield_per_stock_unit, spoon yields, density, and containers without clobbering factors", () => {
    // Yield factor loss: 100 g edible onion peeled at 80% yield from kg stock => 0.1 / 0.8 = 0.125 kg
    expect(
      getRecipeDeductionQuantity(100, "g", "kg", {
        conversionRatio: 1000,
        yieldFactor: 0.8,
      }),
    ).toBeCloseTo(0.125, 6);

    // Spoon measure with chef yield overrides ml expansion when stocked by mass
    expect(
      getRecipeDeductionQuantity(2, "tsp", "kg", {
        chefYieldPerStockUnit: 200,
      }),
    ).toBeCloseTo(0.01, 6);

    // Adonko Bitters: 1.5 shots (1.5 * 44.3602943 ml US shot) from 750ml bottle (ml stock)
    expect(
      getRecipeDeductionQuantity(1.5, "shot", "ml", {
        containerUnit: "bottle",
        quantityPerContainer: 750,
      }),
    ).toBeCloseTo(66.540441, 4);

    // Carrots stocked in units inside crate (24/crate): recipe "1 unit" => 1 unit, recipe "1 crate" => 24 units
    expect(
      getRecipeDeductionQuantity(1, "unit", "units", {
        containerUnit: "crate",
        quantityPerContainer: 24,
      }),
    ).toBe(1);
    expect(
      getRecipeDeductionQuantity(1, "crate", "units", {
        containerUnit: "crate",
        quantityPerContainer: 24,
      }),
    ).toBe(24);

    // Cross-dimension mass/volume with density
    expect(
      getRecipeDeductionQuantity(100, "ml", "kg", {
        densityGPerMl: 0.92,
      }),
    ).toBeCloseTo(0.092, 6);
  });

  it("computes recipe line cost and menu availability cleanly with separated conversion options", () => {
    const lineCost = calculateInventoryLineCost({
      recipeQuantity: 100,
      recipeUnit: "g",
      inventoryUnit: "kg",
      conversionRatio: 1000,
      yieldFactor: 0.8,
      costPerInventoryUnit: 20,
    });
    expect(lineCost.status).toBe("priced");
    expect(lineCost.lineCost).toBeCloseTo(2.5, 4); // 0.125 kg * ₵20

    const avail = calculateMenuAvailability({
      inventoryMode: "recipe",
      availabilityMode: "automatic",
      isAvailable: true,
      ingredients: [
        {
          name: "Adonko Bitters",
          requiredQuantity: 1.5,
          recipeUnit: "shot",
          availableQuantity: 3750,
          stockUnit: "ml",
          containerUnit: "bottle",
          quantityPerContainer: 750,
        },
      ],
    });
    expect(avail.inStock).toBe(true);
    expect(avail.availableUnits).toBe(56);
  });

  it("rejects incompatible units atomically in PUT /api/menu/[id]/recipe before modifying rows", async () => {
    mockTransaction.mockImplementation(async (cb) => {
      const client = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("FROM recipe_ingredients WHERE menu_item_id")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM recipe_steps WHERE menu_item_id")) {
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes("FROM inventory i")) {
            return {
              rows: [
                {
                  id: "inv-oil",
                  name: "Vegetable Oil",
                  category: "ingredient",
                  recipe_unit: "ml",
                  unit: "kg",
                  conversion_ratio: 1,
                  chef_yield_per_stock_unit: null,
                  container_unit: null,
                  quantity_per_container: 1,
                  density_g_per_ml: null,
                  yield_factor: 1,
                },
              ],
              rowCount: 1,
            };
          }
          if (sql.includes("DELETE FROM recipe_ingredients")) {
            throw new Error("SHOULD_NOT_DELETE_BEFORE_VALIDATION");
          }
          return { rows: [], rowCount: 0 };
        }),
      };
      return cb(client);
    });

    const { PUT } = await import("@/app/api/menu/[id]/recipe/route");
    const req = new Request("http://localhost/api/menu/menu-1/recipe", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ingredients: [{ inventory_item_id: "inv-oil", quantity: 50, unit: "ml" }],
        steps: [],
      }),
    });

    const res = await PUT(req, { params: Promise.resolve({ id: "menu-1" }) });
    expect(res.status).toBe(400);
  });

  it("converts purchaseUnit crates into stock units during POST /api/inventory/[id]/top-up", async () => {
    let updatedParams: unknown[] = [];
    mockTransaction.mockImplementation(async (cb) => {
      const client = {
        query: vi.fn().mockImplementation(async (sql: string, params: unknown[] = []) => {
          if (sql.includes("FROM inventory_top_up_audit")) {
            return { rowCount: 0, rows: [] };
          }
          if (sql.includes("SELECT id, quantity, name, unit") && sql.includes("FROM inventory")) {
            return {
              rowCount: 1,
              rows: [
                {
                  id: "inv-coke",
                  quantity: "12.00",
                  name: "Coca-Cola (Plastic Bottle)",
                  unit: "units",
                  category: "beverage",
                  cost_per_container: "120.00",
                  quantity_per_container: "24",
                  cost_per_item: "5.00",
                  container_unit: "crate",
                  density_g_per_ml: null,
                },
              ],
            };
          }
          if (sql.includes("FROM inventory_item_uoms")) {
            return {
              rowCount: 1,
              rows: [
                {
                  purchase_unit: "crate",
                  base_unit: "unit",
                  conversion_factor_to_base: "24.00000000",
                  yield_factor: "1.000000",
                },
              ],
            };
          }
          if (sql.includes("UPDATE inventory")) {
            updatedParams = params;
            return {
              rowCount: 1,
              rows: [
                {
                  id: "inv-coke",
                  name: "Coca-Cola (Plastic Bottle)",
                  quantity: "60.0000",
                  unit: "units",
                  cost_per_container: "120.00",
                  cost_per_item: "5.0000",
                  container_count: "2.5000",
                  cost_price: "300.00",
                },
              ],
            };
          }
          if (sql.includes("INSERT INTO inventory_top_up_audit")) {
            return { rowCount: 1, rows: [{ id: "audit-1", quantity_added: 48 }] };
          }
          return { rowCount: 1, rows: [] };
        }),
      };
      return cb(client);
    });

    const { POST } = await import("@/app/api/inventory/[id]/top-up/route");
    const req = new Request("http://localhost/api/inventory/inv-coke/top-up", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "crate-topup-1",
      },
      body: JSON.stringify({
        quantityAdded: 2,
        purchaseUnit: "crate",
        reason: "Restock 2 crates",
      }),
    });

    const res = await POST(req, { params: Promise.resolve({ id: "inv-coke" }) });
    expect(res.status).toBe(201);
    expect(updatedParams[0]).toBe(48);
  });
});
