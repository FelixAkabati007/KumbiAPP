import { activeFlagExpr } from "@/lib/db/user-sql";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { query, transaction } from "@/lib/db";
import {
  ALL_RESETTABLE_TABLES,
  CORE_PRESERVED_TABLES,
  DATA_RESET_GROUPS,
  DATA_RESET_PRESETS,
  ONE_TIME_REFUNDREQUESTS_SETTING_KEY,
  type DataResetGroupId,
} from "@/lib/data-reset-config";

const LEGACY_PRESERVED_WITH_REFUND_AUDIT = [
  ...CORE_PRESERVED_TABLES.slice(0, CORE_PRESERVED_TABLES.indexOf("audit_logs")),
  "audit_logs", "staff_audit_logs", "refund_audit_logs",
  ...CORE_PRESERVED_TABLES.slice(CORE_PRESERVED_TABLES.indexOf("refund_audit_logs") + 1),
];

const DEFAULT_GROUP_IDS = new Set<DataResetGroupId>(
  DATA_RESET_GROUPS.filter((g) => g.recommendedInGoLive).map((g) => g.id),
);

const GROUP_MAP = new Map(DATA_RESET_GROUPS.map((g) => [g.id, g]));

async function requireAdmin() {
  const session = await getSession();
  if (!session) throw new Error("Unauthorized");
  const result = await query<{ role: string }>(
    `SELECT u.role::text AS role FROM users u WHERE u.id = $1 AND ${activeFlagExpr("u")}`,
    [session.id],
  );
  if (result.rows[0]?.role !== "admin") throw new Error("Admin access required");
  return session.id;
}

async function isOneTimeRefundRequestsConsumed(): Promise<boolean> {
  try {
    const res = await query<{ consumed: boolean }>(
      `SELECT COALESCE((value->>'consumed')::boolean, false) AS consumed
       FROM system_settings
       WHERE key = $1
       LIMIT 1`,
      [ONE_TIME_REFUNDREQUESTS_SETTING_KEY],
    );
    return res.rows[0]?.consumed === true;
  } catch {
    return false;
  }
}

async function getExistingTables(candidates: readonly string[]): Promise<Set<string>> {
  const res = await query<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = ANY($1::text[])`,
    [Array.from(candidates)],
  );
  return new Set(res.rows.map((r) => r.table_name));
}

async function getResetOrder(targetTables: string[]) {
  if (targetTables.length === 0) return [];
  const dependencies = await query<{ child: string; parent: string }>(
    `SELECT child.relname AS child, parent.relname AS parent
     FROM pg_constraint constraint_row
     JOIN pg_class child ON child.oid = constraint_row.conrelid
     JOIN pg_class parent ON parent.oid = constraint_row.confrelid
     WHERE constraint_row.contype = 'f'
       AND child.relname = ANY($1::text[])
       AND parent.relname = ANY($1::text[])`,
    [targetTables],
  );
  const childrenByParent = new Map<string, string[]>();
  for (const { child, parent } of dependencies.rows) {
    childrenByParent.set(parent, [...(childrenByParent.get(parent) ?? []), child]);
  }
  const ordered: string[] = [];
  const visited = new Set<string>();
  const visit = (table: string) => {
    if (visited.has(table)) return;
    visited.add(table);
    for (const child of childrenByParent.get(table) ?? []) visit(child);
    ordered.push(table);
  };
  for (const table of targetTables) visit(table);
  return ordered;
}

async function getTableCounts(tables: readonly string[]) {
  const existing = await getExistingTables(tables);
  const presentTables = tables.filter((t) => existing.has(t));
  const entries = await Promise.all(
    presentTables.map(async (table) => {
      const result = await query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM "${table}"`);
      return { table, count: Number(result.rows[0]?.count ?? 0) };
    }),
  );
  return entries;
}

function buildGroupTableList(
  selectedGroups: DataResetGroupId[],
  includeOneTimeRefundRequests: boolean,
): { targetTables: string[]; dynamicPreserved: string[] } {
  const selectedSet = new Set<DataResetGroupId>(selectedGroups);
  const selectedTables = new Set<string>();
  const unselectedTables = new Set<string>();

  for (const group of DATA_RESET_GROUPS) {
    for (const table of group.tables) {
      if (selectedSet.has(group.id)) {
        selectedTables.add(table);
      } else {
        unselectedTables.add(table);
      }
    }
  }

  if (includeOneTimeRefundRequests) {
    selectedTables.add("refundrequests");
  } else {
    unselectedTables.add("refundrequests");
  }

  const dynamicPreserved = [
    ...LEGACY_PRESERVED_WITH_REFUND_AUDIT,
    ...Array.from(unselectedTables).filter((t) => !selectedTables.has(t)),
  ];

  return {
    targetTables: Array.from(selectedTables),
    dynamicPreserved,
  };
}

export async function GET(request: Request) {
  try {
    await requireAdmin();
    const url = new URL(request.url);
    const rawGroups = url.searchParams.get("groups");
    const requestedGroups: DataResetGroupId[] = rawGroups
      ? rawGroups
          .split(",")
          .map((s) => s.trim())
          .filter((s): s is DataResetGroupId => GROUP_MAP.has(s as DataResetGroupId))
      : Array.from(DEFAULT_GROUP_IDS);

    const oneTimeConsumed = await isOneTimeRefundRequestsConsumed();
    const includeOneTimeRefundRequests =
      !oneTimeConsumed && url.searchParams.get("includeOneTimeRefundRequests") !== "false";

    const allCandidateTables = [...ALL_RESETTABLE_TABLES, "refundrequests"];
    const tableCounts = await getTableCounts(allCandidateTables);
    const countMap = new Map(tableCounts.map((c) => [c.table, c.count]));

    const { targetTables, dynamicPreserved } = buildGroupTableList(
      requestedGroups,
      includeOneTimeRefundRequests,
    );

    const groupSummaries = DATA_RESET_GROUPS.map((group) => {
      const tablesWithCounts = group.tables
        .filter((t) => countMap.has(t))
        .map((t) => ({ table: t, count: countMap.get(t) ?? 0 }));
      return {
        id: group.id,
        label: group.label,
        description: group.description,
        recommendedInGoLive: group.recommendedInGoLive,
        selected: requestedGroups.includes(group.id),
        totalRecords: tablesWithCounts.reduce((s, r) => s + r.count, 0),
        tables: tablesWithCounts,
      };
    });

    const refundrequestsCount = countMap.get("refundrequests") ?? 0;
    const [occupiedRoomsRes, inventoryUnitsRes] = await Promise.all([
      query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM rooms WHERE is_active = true AND status <> 'available'`,
      ).catch(() => ({ rows: [{ count: "0" }] })),
      query<{ total_qty: string; item_count: string }>(
        `SELECT COALESCE(SUM(quantity), 0)::text AS total_qty, COUNT(*)::text AS item_count FROM inventory WHERE COALESCE(quantity, 0) > 0`,
      ).catch(() => ({ rows: [{ total_qty: "0", item_count: "0" }] })),
    ]);

    return NextResponse.json({
      resetTables: targetTables
        .filter((t) => countMap.has(t))
        .map((t) => ({ table: t, count: countMap.get(t) ?? 0 })),
      preservedTables: dynamicPreserved,
      alwaysPreservedTables: LEGACY_PRESERVED_WITH_REFUND_AUDIT,
      groups: groupSummaries,
      presets: DATA_RESET_PRESETS,
      accountsPreserved: true,
      oneTimeRefundRequestsAvailable: !oneTimeConsumed,
      oneTimeRefundRequestsCount: refundrequestsCount,
      nonAvailableRoomsCount: Number(occupiedRoomsRes.rows[0]?.count ?? 0),
      stockedInventoryItemsCount: Number(inventoryUnitsRes.rows[0]?.item_count ?? 0),
      hasCanonicalLedger: targetTables.includes("canonical_financial_ledger"),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to prepare reset preview";
    return NextResponse.json(
      { error: message },
      { status: message === "Unauthorized" ? 401 : 403 },
    );
  }
}

export async function POST(request: Request) {
  if (process.env.ALLOW_PRODUCTION_DATA_RESET === "false") {
    return NextResponse.json(
      { error: "Operational data reset is explicitly disabled by system configuration" },
      { status: 403 },
    );
  }
  try {
    const actorId = await requireAdmin();
    const body = (await request.json().catch(() => null)) as {
      confirmation?: string;
      selectedGroups?: string[];
      resetRoomsToAvailable?: boolean;
      zeroInventoryQuantities?: boolean;
      includeOneTimeRefundRequests?: boolean;
    } | null;

    if (body?.confirmation !== "RESET OPERATIONAL DATA") {
      return NextResponse.json(
        { error: "Type RESET OPERATIONAL DATA to confirm" },
        { status: 400 },
      );
    }

    const selectedGroups: DataResetGroupId[] = Array.isArray(body?.selectedGroups)
      ? body.selectedGroups.filter((id): id is DataResetGroupId =>
          GROUP_MAP.has(id as DataResetGroupId),
        )
      : Array.from(DEFAULT_GROUP_IDS);

    const resetRoomsToAvailable =
      body?.resetRoomsToAvailable ?? selectedGroups.includes("hotel_reservations");
    const zeroInventoryQuantities = body?.zeroInventoryQuantities === true;

    const alreadyConsumed = await isOneTimeRefundRequestsConsumed();
    const requestedOneTimeRefundRequests = body?.includeOneTimeRefundRequests === true;
    if (requestedOneTimeRefundRequests && alreadyConsumed) {
      return NextResponse.json(
        {
          error:
            "The one-time reset for legacy refundrequests has already been executed. refundrequests is now permanently preserved to protect refund audit logs.",
        },
        { status: 409 },
      );
    }
    const includeOneTimeRefundRequests = !alreadyConsumed && requestedOneTimeRefundRequests;

    if (
      selectedGroups.length === 0 &&
      !includeOneTimeRefundRequests &&
      !resetRoomsToAvailable &&
      !zeroInventoryQuantities
    ) {
      return NextResponse.json(
        { error: "Select at least one operational group or reset option to execute." },
        { status: 400 },
      );
    }

    const { targetTables, dynamicPreserved } = buildGroupTableList(
      selectedGroups,
      includeOneTimeRefundRequests,
    );
    const existingSet = await getExistingTables(targetTables);
    const runnableTables = targetTables.filter((t) => existingSet.has(t));
    const orderedTables = await getResetOrder(runnableTables);

    const result = await transaction(async (client) => {
      const cleared: { table: string; count: number }[] = [];
      for (const table of orderedTables) {
        const deleted = await client.query(`DELETE FROM "${table}"`);
        cleared.push({ table, count: deleted.rowCount ?? 0 });
      }

      let roomsResetCount = 0;
      if (resetRoomsToAvailable && selectedGroups.includes("hotel_reservations")) {
        const roomUpd = await client.query(
          `UPDATE rooms
           SET status = 'available', current_guest_id = NULL, updated_at = NOW()
           WHERE is_active = true AND (status <> 'available' OR current_guest_id IS NOT NULL)`,
        );
        roomsResetCount = roomUpd.rowCount ?? 0;
      }

      let inventoryZeroedCount = 0;
      if (zeroInventoryQuantities) {
        const invUpd = await client.query(
          `UPDATE inventory SET quantity = 0, last_updated = NOW() WHERE COALESCE(quantity, 0) <> 0`,
        );
        inventoryZeroedCount = invUpd.rowCount ?? 0;
      }

      if (includeOneTimeRefundRequests) {
        await client.query(
          `INSERT INTO system_settings (key, value, description, updated_at)
           VALUES ($1, $2::jsonb, $3, NOW())
           ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, description = EXCLUDED.description, updated_at = NOW()`,
          [
            ONE_TIME_REFUNDREQUESTS_SETTING_KEY,
            JSON.stringify({
              consumed: true,
              consumedAt: new Date().toISOString(),
              consumedBy: actorId,
            }),
            "Marks that the one-time legacy refundrequests reset was executed and future resets must preserve refundrequests.",
          ],
        );
      }

      await client.query(
        `INSERT INTO audit_logs (user_id, action, entity_type, details) VALUES ($1, $2, $3, $4)`,
        [
          actorId,
          "operational_data_reset",
          "system",
          JSON.stringify({
            selectedGroups,
            includeOneTimeRefundRequests,
            roomsResetCount,
            inventoryZeroedCount,
            preservedCount: dynamicPreserved.length,
            cleared,
          }),
        ],
      );

      return { cleared, roomsResetCount, inventoryZeroedCount, includeOneTimeRefundRequests };
    });

    return NextResponse.json({
      success: true,
      cleared: result.cleared,
      roomsResetCount: result.roomsResetCount,
      inventoryZeroedCount: result.inventoryZeroedCount,
      oneTimeRefundRequestsConsumedNow: result.includeOneTimeRefundRequests,
      preservedTables: dynamicPreserved,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to reset operational data";
    return NextResponse.json(
      { error: message },
      { status: message === "Unauthorized" ? 401 : 403 },
    );
  }
}

export const dynamic = "force-dynamic";
