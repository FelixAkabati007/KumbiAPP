import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PGlite } from "@electric-sql/pglite";

const dbHolder = vi.hoisted(() => ({
  db: null as PGlite | null,
  sessionRole: "restaurantFrontDesk" as string,
  sessionId: "11111111-1111-4111-8111-111111111111",
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(async () => ({
    id: dbHolder.sessionId,
    email: "chef@kumbiapp.com",
    name: "Executive Chef",
    role: dbHolder.sessionRole,
  })),
}));

vi.mock("@/lib/realtime", () => ({
  publishRealtime: vi.fn(async () => undefined),
}));

vi.mock("@/lib/audit", () => ({
  logAudit: vi.fn(async () => undefined),
}));

vi.mock("@/lib/performance-service", () => ({
  recordWorkforcePerformanceEvent: vi.fn(async () => undefined),
}));

vi.mock("@/lib/attendance-server", () => ({
  isAttendanceRequiredForRole: vi.fn(async () => false),
  getTodayAttendanceStatus: vi.fn(async () => ({ checkedIn: true, approved: true })),
}));

vi.mock("@/lib/db", () => ({
  query: vi.fn(async (text: string, params?: unknown[]) => {
    const res = await dbHolder.db!.query(text, params);
    return { rows: res.rows, rowCount: res.rows.length || (res.affectedRows ?? 0) };
  }),
  transaction: vi.fn(
    async <T>(
      fn: (client: {
        query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number }>;
      }) => Promise<T>,
    ) => {
      return fn({
        query: async (text: string, params?: unknown[]) => {
          const res = await dbHolder.db!.query(text, params);
          return {
            rows: res.rows as Record<string, unknown>[],
            rowCount: res.rows.length || (res.affectedRows ?? 0),
          };
        },
      });
    },
  ),
}));

import { GET as ordersGet, POST as ordersPost } from "@/app/api/orders/route";
import { GET as prepSheetGet } from "@/app/api/orders/[id]/prep-sheet/route";
import { PATCH as orderPatch } from "@/app/api/orders/[id]/route";
import { PATCH as orderItemPatch } from "@/app/api/orders/items/[id]/route";
import { PUT as menuItemPut, DELETE as menuItemDelete } from "@/app/api/menu/[id]/route";
import { canEditRecipes, canPerformAction } from "@/lib/roles";
import { resetPosOrderSchemaCacheForTests } from "@/lib/pos-order-inventory";

const TILAPIA_DISH_ID = "b3559f65-b9fd-4bd0-ad2f-069ec27eafba";
const RICE_INV_ID = "aaaa1111-1111-4111-8111-111111111111";
const TILAPIA_INV_ID = "1823e6ec-2c21-4392-afac-4649c3245e43";
const SODA_MENU_ID = "cccc1111-1111-4111-8111-111111111111";
const SODA_INV_ID = "dddd1111-1111-4111-8111-111111111111";

describe("Chef workflow, scaled order prep sheet, and RBAC guards (PGlite)", () => {
  beforeEach(async () => {
    resetPosOrderSchemaCacheForTests();
    dbHolder.sessionRole = "restaurantFrontDesk";
    dbHolder.sessionId = "11111111-1111-4111-8111-111111111111";
    const db = new PGlite();
    dbHolder.db = db;

    await db.exec(`
      CREATE TABLE users (
        id UUID PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255),
        role VARCHAR(50) NOT NULL,
        is_active BOOLEAN DEFAULT true
      );
      CREATE TABLE staff_profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id),
        employment_status VARCHAR(50) DEFAULT 'active',
        is_active BOOLEAN DEFAULT true
      );
      CREATE TABLE attendance_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID,
        staff_id UUID,
        verification_status VARCHAR(50) DEFAULT 'verified',
        check_in_at TIMESTAMPTZ DEFAULT NOW(),
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE categories (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(100),
        slug VARCHAR(100)
      );
      CREATE TABLE inventory (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(255) NOT NULL,
        sku VARCHAR(100),
        category VARCHAR(100),
        quantity DECIMAL(12, 4) NOT NULL DEFAULT 0,
        unit VARCHAR(50) NOT NULL,
        base_unit VARCHAR(50),
        recipe_unit VARCHAR(50),
        conversion_ratio DECIMAL(12, 6) DEFAULT 1,
        chef_yield_per_stock_unit DECIMAL(12, 4),
        container_unit VARCHAR(50),
        quantity_per_container DECIMAL(12, 4),
        container_count DECIMAL(12, 4) DEFAULT 0,
        cost_price DECIMAL(12, 2) DEFAULT 0,
        cost_per_item DECIMAL(12, 4) DEFAULT 0,
        cost_per_container DECIMAL(12, 2) DEFAULT 0,
        conversion_type VARCHAR(50),
        density_g_per_ml DECIMAL(12, 4),
        menu_item_id UUID,
        last_updated TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE menu_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(255) NOT NULL,
        description TEXT,
        price NUMERIC(12, 2) NOT NULL DEFAULT 0,
        category_id UUID REFERENCES categories(id),
        barcode VARCHAR(100),
        is_available BOOLEAN DEFAULT true,
        availability_mode VARCHAR(50) DEFAULT 'manual',
        image_url TEXT,
        inventory_mode VARCHAR(50) DEFAULT 'recipe',
        direct_inventory_id UUID,
        direct_units_per_sale DECIMAL(12, 4) DEFAULT 1,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE recipe_ingredients (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
        inventory_item_id UUID NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
        quantity DECIMAL(12, 4) NOT NULL,
        unit VARCHAR(50) NOT NULL
      );
      CREATE TABLE recipe_steps (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
        step_number INT NOT NULL,
        instruction TEXT NOT NULL,
        duration_minutes INT
      );
      CREATE TABLE inventory_item_uoms (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        inventory_id UUID NOT NULL,
        purchase_unit VARCHAR(50) NOT NULL,
        base_unit VARCHAR(50) NOT NULL,
        conversion_factor_to_base DECIMAL(12, 4) DEFAULT 1,
        density_g_per_ml DECIMAL(12, 4),
        yield_factor DECIMAL(12, 4) DEFAULT 1,
        is_active BOOLEAN DEFAULT true,
        effective_from TIMESTAMPTZ DEFAULT NOW(),
        effective_to TIMESTAMPTZ
      );
      CREATE TABLE inventory_movements (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        inventory_id UUID NOT NULL,
        menu_item_id UUID,
        quantity_delta DECIMAL(12, 4) NOT NULL,
        movement_type VARCHAR(50) NOT NULL,
        source_type VARCHAR(50) NOT NULL,
        source_id VARCHAR(255),
        order_id VARCHAR(255),
        reason TEXT,
        actor_id UUID,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE kitchenorders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ordernumber VARCHAR(120) UNIQUE NOT NULL,
        total NUMERIC(12, 2) NOT NULL DEFAULT 0,
        ordertype VARCHAR(50) NOT NULL DEFAULT 'dine-in',
        tablenumber VARCHAR(50),
        customername VARCHAR(255),
        paymentmethod VARCHAR(50) DEFAULT 'cash',
        status VARCHAR(50) DEFAULT 'pending',
        priority VARCHAR(50) DEFAULT 'normal',
        estimatedtime INT,
        notes TEXT,
        chefnotes TEXT,
        items JSONB DEFAULT '[]'::jsonb,
        performed_by UUID,
        kitchen_closed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE TABLE kitchen_orderitems (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        kitchenorderid UUID NOT NULL REFERENCES kitchenorders(id) ON DELETE CASCADE,
        menuitemid UUID,
        name VARCHAR(255) NOT NULL,
        price NUMERIC(12, 2) NOT NULL DEFAULT 0,
        category VARCHAR(100),
        quantity INT NOT NULL DEFAULT 1,
        status VARCHAR(50) NOT NULL DEFAULT 'pending',
        preptime INT DEFAULT 0,
        notes TEXT
      );
    `);

    await db.query(
      `INSERT INTO users (id, email, name, role) VALUES
       ('11111111-1111-4111-8111-111111111111', 'chef@kumbiapp.com', 'Executive Chef', 'kitchen')`,
    );
    await db.query(
      `INSERT INTO attendance_records (user_id, verification_status, check_in_at) VALUES
       ('11111111-1111-4111-8111-111111111111', 'verified', NOW())`,
    );
    await db.query(
      `INSERT INTO categories (id, name, slug) VALUES
       ('2370c959-15ec-4b9d-8e63-0cd33a1266d2', 'Continental', 'continental'),
       ('622a0d0e-5f5a-4352-ae03-d410787bddc2', 'Beverages', 'beverages')`,
    );
    await db.query(
      `INSERT INTO inventory (id, name, category, quantity, unit, base_unit, conversion_ratio, chef_yield_per_stock_unit, cost_price, cost_per_item) VALUES
       ('${RICE_INV_ID}', 'Rice', 'ingredient', 10, 'kg', 'kg', 1000, NULL, 200, 20),
       ('${TILAPIA_INV_ID}', 'Fresh tilapia', 'ingredient', 30, 'unit', 'unit', 1, 0.35, 600, 20),
       ('${SODA_INV_ID}', 'Coca Cola (Can) 33cl', 'beverage', 24, 'unit', 'unit', 1, NULL, 120, 5)`,
    );
    await db.query(
      `INSERT INTO menu_items (id, name, description, price, category_id, inventory_mode, direct_inventory_id) VALUES
       ('${TILAPIA_DISH_ID}', 'Plain Rice With Grilled Tilapia', 'Grilled tilapia with rice', 85, '2370c959-15ec-4b9d-8e63-0cd33a1266d2', 'recipe', NULL),
       ('${SODA_MENU_ID}', 'Coca Cola (Can) 33cl', 'Chilled soda', 12, '622a0d0e-5f5a-4352-ae03-d410787bddc2', 'direct', '${SODA_INV_ID}')`,
    );
    await db.query(
      `INSERT INTO recipe_ingredients (menu_item_id, inventory_item_id, quantity, unit) VALUES
       ('${TILAPIA_DISH_ID}', '${RICE_INV_ID}', 250, 'g'),
       ('${TILAPIA_DISH_ID}', '${TILAPIA_INV_ID}', 0.35, 'kg')`,
    );
    await db.query(
      `INSERT INTO recipe_steps (menu_item_id, step_number, instruction, duration_minutes) VALUES
       ('${TILAPIA_DISH_ID}', 1, 'Season and grill tilapia over charcoal until crisp.', 15),
       ('${TILAPIA_DISH_ID}', 2, 'Steam rice and plate hot with pepper sauce.', 10)`,
    );
  });

  it("links menuitemId on POST /api/orders and returns scaled multi-person recipe & deducted stock in prep-sheet", async () => {
    const postRes = await ordersPost(
      new NextRequest("http://localhost/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-CHEF-3X",
          orderType: "dine-in",
          tableNumber: "5",
          customerName: "Mensah Party (3)",
          paymentMethod: "cash",
          total: 279,
          items: [
            { id: TILAPIA_DISH_ID, name: "Plain Rice With Grilled Tilapia", price: 85, quantity: 3, category: "continental" },
            { id: SODA_MENU_ID, name: "Coca Cola (Can) 33cl", price: 12, quantity: 2, category: "beverages" },
          ],
        }),
      }),
    );

    expect(postRes.status).toBe(200);
    const { id: orderId } = await postRes.json();

    dbHolder.sessionRole = "kitchen";

    const listRes = await ordersGet();
    expect(listRes.status).toBe(200);
    const orders = await listRes.json();
    expect(orders).toHaveLength(1);
    expect(orders[0].items.find((i: { name: string }) => i.name.includes("Tilapia"))).toMatchObject({
      menuItemId: TILAPIA_DISH_ID,
      recipeIngredientCount: 2,
      hasRecipeSteps: true,
    });

    const sheetRes = await prepSheetGet(
      new NextRequest(`http://localhost/api/orders/${orderId}/prep-sheet`),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(sheetRes.status).toBe(200);
    const sheet = await sheetRes.json();

    expect(sheet.foodPortions).toBe(3);
    expect(sheet.totalPortions).toBe(5);
    expect(sheet.missingRecipeDishes).toBe(0);
    expect(sheet.unitMismatchDishes).toBe(0);

    const tilapiaDish = sheet.items.find((i: { menuItemId: string }) => i.menuItemId === TILAPIA_DISH_ID);
    expect(tilapiaDish.steps).toHaveLength(2);

    const tilapiaIng = tilapiaDish.ingredients.find((i: { name: string }) => i.name === "Fresh tilapia");
    expect(tilapiaIng).toMatchObject({
      perPortionQuantity: 0.35,
      orderedPortions: 3,
      totalRecipeQuantity: 1.05,
      stockDeductionPerPortion: 1,
      totalStockDeduction: 3,
      inventoryUnit: "unit",
      isUnitMismatch: false,
    });

    const riceIng = tilapiaDish.ingredients.find((i: { name: string }) => i.name === "Rice");
    expect(riceIng).toMatchObject({
      perPortionQuantity: 250,
      orderedPortions: 3,
      totalRecipeQuantity: 750,
      stockDeductionPerPortion: 0.25,
      totalStockDeduction: 0.75,
      inventoryUnit: "kg",
    });

    // Verify aggregated ledger deductions reflect actual DB decrements
    const tilapiaDed = sheet.aggregatedDeductions.find((d: { name: string }) => d.name === "Fresh tilapia");
    expect(tilapiaDed.totalDeducted).toBe(3);
    expect(tilapiaDed.availableStock).toBe(27);

    const riceDed = sheet.aggregatedDeductions.find((d: { name: string }) => d.name === "Rice");
    expect(riceDed.totalDeducted).toBe(0.75);
    expect(riceDed.availableStock).toBe(9.25);
  });

  it("synchronizes parent order status atomically via item and batch updates", async () => {
    const postRes = await ordersPost(
      new NextRequest("http://localhost/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderNumber: "ORD-BATCH-1",
          orderType: "takeout",
          customerName: "Kojo",
          paymentMethod: "cash",
          total: 170,
          items: [
            { id: TILAPIA_DISH_ID, name: "Plain Rice With Grilled Tilapia", price: 85, quantity: 2, category: "continental" },
          ],
        }),
      }),
    );
    const { id: orderId } = await postRes.json();

    dbHolder.sessionRole = "kitchen";

    const prepRes = await orderPatch(
      new NextRequest(`http://localhost/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchItemStatus: "preparing", chefNotes: "Extra charcoal crust" }),
      }),
      { params: Promise.resolve({ id: orderId }) },
    );
    expect(prepRes.status).toBe(200);
    const prepBody = await prepRes.json();
    expect(prepBody.order.status).toBe("in-progress");
    expect(prepBody.order.chefnotes).toBe("Extra charcoal crust");

    const listAfterBatch = await (await ordersGet()).json();
    const itemId = listAfterBatch[0].items[0].id;
    const itemReadyRes = await orderItemPatch(
      new NextRequest(`http://localhost/api/orders/items/${itemId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ready" }),
      }),
      { params: Promise.resolve({ id: itemId }) },
    );
    expect(itemReadyRes.status).toBe(200);
    const itemReadyBody = await itemReadyRes.json();
    expect(itemReadyBody.orderStatus).toBe("ready");
  });

  it("forbids kitchen role from editing/deleting menu items while preserving recipe editing permission", async () => {
    dbHolder.sessionRole = "kitchen";
    expect(canEditRecipes("kitchen")).toBe(true);
    expect(canPerformAction("kitchen", "menu", "edit")).toBe(false);
    expect(canPerformAction("kitchen", "menu", "delete")).toBe(false);

    const putRes = await menuItemPut(
      new NextRequest(`http://localhost/api/menu/${TILAPIA_DISH_ID}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: 1 }),
      }),
      { params: Promise.resolve({ id: TILAPIA_DISH_ID }) },
    );
    expect(putRes.status).toBe(403);

    const delRes = await menuItemDelete(
      new NextRequest(`http://localhost/api/menu/${TILAPIA_DISH_ID}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: TILAPIA_DISH_ID }) },
    );
    expect(delRes.status).toBe(403);
  });

  it("keeps unclosed pending/in-progress orders visible after midnight in GET /api/orders", async () => {
    await dbHolder.db!.query(
      `INSERT INTO kitchenorders (id, ordernumber, total, ordertype, customername, status, created_at)
       VALUES
         ('11111111-2222-4333-8444-555555555555', 'ORD-LATE-OPEN', 85, 'dine-in', 'Late Guest', 'pending', NOW() - INTERVAL '2 days'),
         ('22222222-2222-4333-8444-555555555555', 'ORD-OLD-DONE', 85, 'dine-in', 'Old Guest', 'completed', NOW() - INTERVAL '2 days')`,
    );
    await dbHolder.db!.query(
      `INSERT INTO kitchen_orderitems (kitchenorderid, menuitemid, name, price, category, quantity, status)
       VALUES ('11111111-2222-4333-8444-555555555555', '${TILAPIA_DISH_ID}', 'Plain Rice With Grilled Tilapia', 85, 'continental', 2, 'pending')`,
    );

    dbHolder.sessionRole = "kitchen";
    const res = await ordersGet();
    expect(res.status).toBe(200);
    const rows = (await res.json()) as Array<{ orderNumber: string; items: Array<{ name: string; quantity: number }> }>;

    expect(rows.some((r) => r.orderNumber === "ORD-LATE-OPEN")).toBe(true);
    expect(rows.some((r) => r.orderNumber === "ORD-OLD-DONE")).toBe(false);
    const late = rows.find((r) => r.orderNumber === "ORD-LATE-OPEN");
    expect(late?.items[0]).toMatchObject({
      name: "Plain Rice With Grilled Tilapia",
      quantity: 2,
    });
  });
});
