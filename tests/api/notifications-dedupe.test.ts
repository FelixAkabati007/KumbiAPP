import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import {
  DEFAULT_ADMIN_USER_ID,
  DEFAULT_GENERAL_MANAGER_USER_ID,
  deduplicateNotificationsForUser,
  ensureNotificationsSchema,
  insertNotificationWithDedupe,
  notifyAdminsAndGeneralManagers,
  pushRecentUnreadNotifications,
  resolveNotificationRecipientIds,
  type NotificationListRow,
} from "@/lib/server-notifications";
import { saveWebPushSubscription } from "@/lib/web-push";

describe("Notification scoping, deduplication, and push-once guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not merge DEFAULT_ADMIN_USER_ID or DEFAULT_GENERAL_MANAGER_USER_ID into personal admin/manager sessions", async () => {
    const mockExec = vi.fn(async () => ({ rows: [], rowCount: 0 }));

    const personalAdminIds = await resolveNotificationRecipientIds(
      { id: "2e2b8821-1111-4000-8000-000000000099", role: "admin", email: "felix@kumbisaly.com" },
      mockExec as never,
    );
    expect(personalAdminIds).toEqual(["2e2b8821-1111-4000-8000-000000000099"]);
    expect(personalAdminIds).not.toContain(DEFAULT_ADMIN_USER_ID);

    const personalGmIds = await resolveNotificationRecipientIds(
      { id: "6540741c-2222-4000-8000-000000000088", role: "manager", email: "gm.custom@kumbisaly.com" },
      mockExec as never,
    );
    expect(personalGmIds).toEqual(["6540741c-2222-4000-8000-000000000088"]);
    expect(personalGmIds).not.toContain(DEFAULT_GENERAL_MANAGER_USER_ID);

    const canonicalAdminIds = await resolveNotificationRecipientIds(
      { id: DEFAULT_ADMIN_USER_ID, role: "admin", email: "admin@kumbisaly.com" },
      mockExec as never,
    );
    expect(canonicalAdminIds).toContain(DEFAULT_ADMIN_USER_ID);
  });

  it("deduplicates notification rows by dedupeKey and prefers the primary session user_id", () => {
    const primaryUserId = "u-staff-1";
    const rows: NotificationListRow[] = [
      {
        id: "n-sp",
        recipient_user_id: "sp-staff-1",
        title: "Leave request approved",
        message: "Approved",
        type: "leave_decision",
        read_at: null,
        opened_at: null,
        created_at: "2026-12-12T10:00:00.000Z",
        metadata: { dedupeKey: "leave_decision:lr-1" },
      },
      {
        id: "n-user",
        recipient_user_id: primaryUserId,
        title: "Leave request approved",
        message: "Approved",
        type: "leave_decision",
        read_at: null,
        opened_at: null,
        created_at: "2026-12-12T10:00:00.000Z",
        metadata: { dedupeKey: "leave_decision:lr-1" },
      },
      {
        id: "n-other",
        recipient_user_id: primaryUserId,
        title: "Shift reminder",
        message: "Starts in 20m",
        type: "shift_reminder",
        read_at: null,
        opened_at: null,
        created_at: "2026-12-12T08:00:00.000Z",
        metadata: null,
      },
    ];

    const deduped = deduplicateNotificationsForUser(rows, primaryUserId);
    expect(deduped).toHaveLength(2);
    expect(deduped.find((r) => r.type === "leave_decision")?.id).toBe("n-user");
  });

  it("inserts once per recipient with dedupeKey and prevents duplicate Web Push within 60 seconds in PostgreSQL", async () => {
    const db = new PGlite();
    await db.exec(`
      CREATE TABLE users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        name VARCHAR(255),
        role VARCHAR(50) DEFAULT 'staff',
        is_active BOOLEAN DEFAULT true
      );
      CREATE TABLE staff_profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID,
        business_email VARCHAR(255)
      );
    `);

    const executor = async <R = Record<string, unknown>>(text: string, params?: unknown[]) => {
      const r = await db.query(text, params as unknown[]);
      return { rows: r.rows as R[], rowCount: r.affectedRows || r.rows.length };
    };

    await ensureNotificationsSchema(executor as never);

    const personalAdmin = (
      await executor<{ id: string }>(
        "INSERT INTO users (email, name, role) VALUES ('felix@kumbisaly.com', 'Felix', 'admin') RETURNING id::text AS id",
      )
    ).rows[0].id;
    await executor(
      "INSERT INTO users (id, email, name, role) VALUES ($1::uuid, 'admin@kumbisaly.com', 'Default Admin', 'admin')",
      [DEFAULT_ADMIN_USER_ID],
    );

    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    await saveWebPushSubscription(
      {
        userId: personalAdmin,
        userRole: "admin",
        subscription: {
          endpoint: "https://push.example/felix-device",
          keys: {
            p256dh: ecdh.getPublicKey().toString("base64url"),
            auth: crypto.randomBytes(16).toString("base64url"),
          },
        },
      },
      executor as never,
    );

    // 1. notifyAdminsAndGeneralManagers marks push_sent_at on insert so later sweep does not re-push
    await notifyAdminsAndGeneralManagers(
      {
        title: "Staff Check-In: Grace Koomson",
        message: "Grace Koomson checked in at 04:27 AM.",
        type: "attendance_check_in",
        dedupeKey: "att:grace:1",
        fetchImpl: fetchMock as never,
      },
      executor as never,
    );

    // Calling resolveNotificationRecipientIds for Felix must return ONLY Felix's row (1 notification, not 2!)
    const felixCandidateIds = await resolveNotificationRecipientIds(
      { id: personalAdmin, role: "admin", email: "felix@kumbisaly.com" },
      executor as never,
    );
    const felixRows = await executor<NotificationListRow>(
      `SELECT id::text AS id, recipient_user_id::text AS recipient_user_id, title, message, type, read_at, opened_at, created_at, metadata
       FROM notifications WHERE recipient_user_id::text = ANY($1::text[]) AND archived_at IS NULL`,
      [felixCandidateIds],
    );
    expect(felixRows.rows).toHaveLength(1);

    // 2. Direct insert without push_sent_at gets pushed once by pushRecentUnreadNotifications, never twice
    const insertedId = await insertNotificationWithDedupe(
      {
        recipientUserId: personalAdmin,
        title: "Stock Topped Up",
        message: "Rice +5 bag",
        type: "inventory_topup",
        dedupeKey: "topup:1",
      },
      executor as never,
    );
    expect(insertedId).toBeTruthy();

    // Duplicate dedupeKey insert is rejected
    const duplicateId = await insertNotificationWithDedupe(
      {
        recipientUserId: personalAdmin,
        title: "Stock Topped Up",
        message: "Rice +5 bag",
        type: "inventory_topup",
        dedupeKey: "topup:1",
      },
      executor as never,
    );
    expect(duplicateId).toBeNull();

    const firstPush = await pushRecentUnreadNotifications("topup:1", executor as never, fetchMock as never);
    expect(firstPush.attempted).toBe(1);

    // Re-running pushRecentUnreadNotifications within 60s must NOT re-send already-claimed notifications
    const secondPush = await pushRecentUnreadNotifications("topup:1", executor as never, fetchMock as never);
    expect(secondPush.attempted).toBe(0);
    expect(secondPush.delivered).toBe(0);
  });

  it("targets frontDesk instead of nonexistent reception role in outbox short-stay reminders", () => {
    const outboxSrc = readFileSync(join(process.cwd(), "app/api/system/outbox/route.ts"), "utf8");
    expect(outboxSrc).toContain("u.role::text = 'frontDesk'");
    expect(outboxSrc).not.toContain("u.role::text = 'reception'");
  });
});
