import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

describe("hotel folio restaurant payment contract", () => {
  it("records restaurant payment at order time without charging the room folio", async () => {
    const testDirectory = path.dirname(fileURLToPath(import.meta.url));
    const [routeSource, schemaSource] = await Promise.all([
      readFile(path.resolve(testDirectory, "../../app/api/hotels/folios/[reservationId]/restaurant-order/route.ts"), "utf8"),
      readFile(path.resolve(testDirectory, "../../database/schema.sql"), "utf8"),
    ]);

    expect(routeSource).toContain("paymentmethod, priority, estimatedtime");
    expect(routeSource).toContain("method, status, metadata, performed_by");
    expect(routeSource).toContain("ca.valid_from <= NOW()");
    expect(routeSource).toContain("ca.valid_until > NOW()");
    expect(routeSource).toContain("ca.scope IN ('restaurant', 'both')");
    expect(routeSource).toContain("valid_from, valid_until, folio_waived");
    expect(routeSource).toContain('businessUnit: "restaurant"');
    expect(routeSource).toContain('grossAmount: total');
    expect(routeSource).toContain("'paid-at-order'");
    expect(routeSource).toContain('paidAtOrder: true');
    expect(routeSource).not.toContain("INSERT INTO guest_folio_items");
    expect(routeSource).not.toContain("SET food_charges =");
    expect(schemaSource).toContain("'paid-at-order'");
    expect(schemaSource).toContain("'guest-folio'");

    const folioServiceSource = await readFile(path.resolve(testDirectory, "../../lib/services/hotel-folio.ts"), "utf8");
    expect(folioServiceSource).toContain("item.source_type = 'restaurant_order'");
    expect(folioServiceSource).toContain("ca.valid_from <= NOW()");
    expect(folioServiceSource).toContain("ca.valid_until > NOW()");
    expect(folioServiceSource).toContain("total_amount = 0");
  });
});
