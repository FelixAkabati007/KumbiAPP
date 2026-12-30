import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mockGetSession = vi.fn();
const mockQuery = vi.fn();
const mockTransaction = vi.fn();
const mockLogAudit = vi.fn().mockResolvedValue(undefined);
const mockUpdateSystemState = vi.fn().mockResolvedValue(undefined);
const mockPublishRealtime = vi.fn().mockResolvedValue(undefined);

vi.mock("@/lib/auth", () => ({
  getSession: (...args: unknown[]) => mockGetSession(...args),
}));

vi.mock("@/lib/db", () => ({
  query: (...args: unknown[]) => mockQuery(...args),
  transaction: (cb: (client: { query: typeof mockQuery }) => Promise<unknown>) =>
    mockTransaction(cb),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: (...args: unknown[]) => mockLogAudit(...args),
}));

vi.mock("@/lib/system-sync", () => ({
  updateSystemState: (...args: unknown[]) => mockUpdateSystemState(...args),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: (...args: unknown[]) => mockPublishRealtime(...args),
}));

vi.mock("@/lib/canonical-menu-ledger", () => ({
  getCanonicalInventoryMenuLedger: vi.fn().mockResolvedValue([]),
}));

import { POST as resetInventoryPost } from "@/app/api/inventory/reset/route";
import { GET as inventoryGet } from "@/app/api/inventory/route";
import { PUT as inventoryPut } from "@/app/api/inventory/[id]/route";

describe("Inventory Reset Prices and Units", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockTransaction.mockReset();
  });

  it("blocks unauthenticated and non-admin users from POST /api/inventory/reset", async () => {
    mockGetSession.mockResolvedValueOnce(null);
    const unauthRes = await resetInventoryPost(
      new NextRequest("http://localhost/api/inventory/reset", { method: "POST" }),
    );
    expect(unauthRes.status).toBe(401);

    for (const role of ["manager", "restaurantManager", "kitchen", "frontDesk", "finance"]) {
      mockGetSession.mockResolvedValueOnce({ id: `u-${role}`, role, email: `${role}@kumbiapp.com` });
      const res = await resetInventoryPost(
        new NextRequest("http://localhost/api/inventory/reset", { method: "POST" }),
      );
      expect(res.status).toBe(403);
    }
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it("resets prices and stock/container unit counts to 0 for admin and records audit + sync", async () => {
    mockGetSession.mockResolvedValueOnce({
      id: "admin-1",
      role: "admin",
      email: "admin@kumbiapp.com",
    });

    const executedSql: string[] = [];
    mockTransaction.mockImplementationOnce(async (cb) => {
      const client = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          executedSql.push(sql);
          if (sql.includes("SUM(quantity)")) {
            return {
              rows: [
                {
                  total_items: "14",
                  previous_total_quantity: "320",
                  previous_total_cost: "4850.50",
                },
              ],
            };
          }
          if (sql.includes("UPDATE inventory")) {
            return {
              rowCount: 14,
              rows: Array.from({ length: 14 }, (_, i) => ({ id: `inv-${i + 1}` })),
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      };
      return cb(client as unknown as { query: typeof mockQuery });
    });

    const res = await resetInventoryPost(
      new NextRequest("http://localhost/api/inventory/reset", { method: "POST" }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, resetCount: 14 });

    const updateSql = executedSql.find((s) => s.includes("UPDATE inventory")) ?? "";
    expect(updateSql).toContain("quantity = 0");
    expect(updateSql).toContain("container_count = 0");
    expect(updateSql).toContain("cost_price = 0");
    expect(updateSql).toContain("cost_per_container = 0");
    expect(updateSql).toContain("cost_per_item = 0");
    expect(updateSql).toContain("selling_price = CASE WHEN selling_price IS NOT NULL THEN 0 ELSE NULL END");

    expect(mockUpdateSystemState).toHaveBeenCalledWith("menu");
    expect(mockPublishRealtime).toHaveBeenCalledWith("inventory.updated", "bulk-reset");
    expect(mockLogAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "RESET_INVENTORY_PRICES_AND_UNITS",
        entityType: "INVENTORY",
        performedBy: "admin-1",
      }),
    );
  });

  it("keeps reset inventory items at 0 in GET /api/inventory and allows individual edits via PUT /api/inventory/[id]", async () => {
    mockGetSession.mockResolvedValueOnce({ id: "admin-1", role: "admin", email: "admin@kumbiapp.com" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "inv-zero-1",
          name: "Can Malt",
          sku: "BEV-MALT-01",
          category: "beverage",
          department_scope: "restaurant",
          quantity: "0",
          unit: "unit",
          container_unit: "carton",
          quantity_per_container: "24",
          container_count: "0",
          cost_per_container: "0",
          cost_per_item: "0",
          selling_price: "0",
          is_guest_folio_item: false,
          reorder_level: "5",
          cost_price: "0",
          supplier: "Accra Brewery",
          last_updated: "2026-12-30T10:00:00Z",
          menu_item_id: null,
          base_unit: "unit",
          recipe_unit: "unit",
          conversion_ratio: "1",
          conversion_type: "standard",
          conversion_rule_missing: false,
          has_movements: false,
        },
      ],
    });

    const getRes = await inventoryGet();
    expect(getRes.status).toBe(200);
    const items = await getRes.json();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "inv-zero-1",
      quantity: "0",
      containerCount: "0",
      cost: "0",
      costPerContainer: "0",
      costPerItem: "0",
      sellingPrice: "0",
    });

    // Individual edit after reset restores custom unit stock & price
    mockGetSession.mockResolvedValueOnce({ id: "admin-1", role: "admin", email: "admin@kumbiapp.com" });
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "inv-zero-1",
          name: "Can Malt",
          sku: "BEV-MALT-01",
          category: "beverage",
          department_scope: "restaurant",
          is_guest_folio_item: false,
          selling_price: "0",
          quantity: "0",
          unit: "unit",
          base_unit: "unit",
          container_unit: "carton",
          container_count: "0",
          supplier: "Accra Brewery",
          cost_price: "0",
          cost_per_container: "0",
          quantity_per_container: "24",
          cost_per_item: "0",
          recipe_unit: "unit",
          conversion_ratio: "1",
          conversion_type: "standard",
          density_g_per_ml: null,
          chef_yield_per_stock_unit: null,
        },
      ],
    });

    mockTransaction.mockImplementationOnce(async (cb) => {
      const client = {
        query: vi.fn().mockImplementation(async (sql: string) => {
          if (sql.includes("UPDATE inventory SET")) {
            return {
              rowCount: 1,
              rows: [
                {
                  id: "inv-zero-1",
                  name: "Can Malt",
                  sku: "BEV-MALT-01",
                  category: "beverage",
                  department_scope: "restaurant",
                  quantity: "24",
                  unit: "unit",
                  container_unit: "",
                  quantity_per_container: "1",
                  container_count: "24",
                  cost_per_container: "7.50",
                  cost_per_item: "7.50",
                  selling_price: "0",
                  is_guest_folio_item: false,
                  reorder_level: "5",
                  cost_price: "180.00",
                  supplier: "Accra Brewery",
                  last_updated: "2026-12-30T10:15:00Z",
                  base_unit: "unit",
                  recipe_unit: "unit",
                  conversion_ratio: "1",
                  conversion_type: "standard",
                },
              ],
            };
          }
          return { rows: [], rowCount: 0 };
        }),
      };
      return cb(client as unknown as { query: typeof mockQuery });
    });

    const putRes = await inventoryPut(
      new Request("http://localhost/api/inventory/inv-zero-1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Can Malt",
          sku: "BEV-MALT-01",
          category: "beverage",
          quantity: "24",
          unit: "unit",
          cost: "180",
          costPerContainer: "7.50",
          costPerItem: "7.50",
          quantityPerContainer: "1",
          containerCount: "24",
        }),
      }),
      { params: Promise.resolve({ id: "inv-zero-1" }) },
    );

    expect(putRes.status).toBe(200);
    const putData = await putRes.json();
    expect(putData.success).toBe(true);
    expect(putData.item).toMatchObject({
      quantity: "24",
      cost: "180.00",
      costPerItem: "7.50",
    });
  });

  it("exposes Reset Inventory Prices and Units button inside the Inventory Items container in the UI", () => {
    const pageSrc = readFileSync(join(process.cwd(), "app/inventory/page.tsx"), "utf8");
    const itemsCardStart = pageSrc.indexOf("Inventory Items");
    const buttonIndex = pageSrc.indexOf("Reset Inventory Prices and Units");
    expect(itemsCardStart).toBeGreaterThan(-1);
    expect(buttonIndex).toBeGreaterThan(itemsCardStart);
    expect(pageSrc).toContain('/api/inventory/reset');
  });
});
