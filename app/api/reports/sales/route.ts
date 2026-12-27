import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireFinanceAccess } from "@/lib/api-auth";
import { SALES_SUCCESS_STATUSES } from "@/lib/sales-report";
import {
  fetchCanonicalSalesRows,
  type SalesReportQueryExecutor,
} from "@/lib/server/sales-report-query";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const auth = await requireFinanceAccess({
      allowManagerReadOnly: true,
      allowDepartmentReadOnly: ["restaurantManager", "hotelManager"],
    });
    if (auth.error) return auth.error;

    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const source = auth.departmentScope ?? searchParams.get("source");
    const search = searchParams.get("search");

    const rows = await fetchCanonicalSalesRows({ query } as SalesReportQueryExecutor, {
      startDate,
      endDate,
      source,
      search,
    });

    return NextResponse.json({
      rows,
      generatedAt: new Date().toISOString(),
      sourceOfTruth: "canonical_financial_ledger + enriched sales read model",
      statusScope: [...SALES_SUCCESS_STATUSES],
    });
  } catch (error) {
    console.error("Failed to build canonical sales report:", error);
    return NextResponse.json({ error: "Failed to build sales report" }, { status: 500 });
  }
}
