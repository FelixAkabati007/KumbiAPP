import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { ensureTopUpReviewSchema } from "@/lib/db/ensure-topup-schema";
import {
  deduplicateNotificationsForUser,
  dispatchNotificationsRealtimeAndPush,
  ensureNotificationsSchema,
  resolveNotificationRecipientIds,
  type NotificationListRow,
} from "@/lib/server-notifications";
import { maybeDispatchDueWorkforceReminders } from "@/lib/workforce-schedule";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { propertyDayExpression } from "@/lib/operational-day";

export const dynamic = "force-dynamic";

const MAINTENANCE_INTERVAL_MS = 180_000;
let lastMaintenanceAt = 0;

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureNotificationsSchema();
  const candidateIds = await resolveNotificationRecipientIds(session);

  const nowMs = Date.now();
  const shouldRunMaintenance =
    process.env.NODE_ENV === "test" || nowMs - lastMaintenanceAt >= MAINTENANCE_INTERVAL_MS;

  if (shouldRunMaintenance) {
    lastMaintenanceAt = nowMs;
    const canonicalNow = await getCanonicalTransactionTimestamp();

    await Promise.all([
      ensureTopUpReviewSchema(),
      maybeDispatchDueWorkforceReminders(canonicalNow),
    ]);

    await query(
      `INSERT INTO notification_logs (notification_id, recipient_user_id, title, message, type, created_at, opened_at, archived_at, archived_reason)
       SELECT id, recipient_user_id, title, message, type, created_at, opened_at, CURRENT_TIMESTAMP,
         CASE WHEN type = 'shift_reminder' THEN 'shift_day_ended' ELSE 'opened_notification_expired' END
       FROM notifications n
       WHERE n.recipient_user_id::text = ANY($1::text[])
         AND n.archived_at IS NULL
         AND (
           (n.expires_at IS NOT NULL AND n.expires_at <= CURRENT_TIMESTAMP)
           OR (n.type = 'shift_reminder' AND ${propertyDayExpression("n.created_at")} < ${propertyDayExpression("$2::timestamptz")})
         )
         AND NOT EXISTS (SELECT 1 FROM notification_logs l WHERE l.notification_id = n.id)`,
      [candidateIds, canonicalNow],
    ).catch(() => null);

    await query(
      `UPDATE notifications
       SET archived_at = CURRENT_TIMESTAMP,
           archived_reason = CASE WHEN type = 'shift_reminder' THEN 'shift_day_ended' ELSE 'opened_notification_expired' END
       WHERE recipient_user_id::text = ANY($1::text[])
         AND archived_at IS NULL
         AND (
           (expires_at IS NOT NULL AND expires_at <= CURRENT_TIMESTAMP)
           OR (type = 'shift_reminder' AND ${propertyDayExpression("created_at")} < ${propertyDayExpression("$2::timestamptz")})
         )`,
      [candidateIds, canonicalNow],
    ).catch(() => null);
  }

  const result = await query<NotificationListRow>(
    `SELECT id::text AS id, recipient_user_id::text AS recipient_user_id, title, message, type, read_at, opened_at, created_at, metadata
     FROM notifications
     WHERE recipient_user_id::text = ANY($1::text[])
       AND archived_at IS NULL
     ORDER BY created_at DESC
     LIMIT 150`,
    [candidateIds],
  ).catch(async () =>
    query<NotificationListRow>(
      `SELECT id::text AS id, recipient_user_id::text AS recipient_user_id, title, message, type, read_at, opened_at, created_at
       FROM notifications
       WHERE recipient_user_id::text = ANY($1::text[])
         AND archived_at IS NULL
       ORDER BY created_at DESC
       LIMIT 150`,
      [candidateIds],
    ),
  );

  const notifications = deduplicateNotificationsForUser(result.rows, String(session.id)).slice(0, 100);
  const unreadCount = notifications.filter((r) => !r.read_at).length;

  return NextResponse.json(
    { notifications, unreadCount },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureNotificationsSchema();
  const candidateIds = await resolveNotificationRecipientIds(session);

  const body = (await request.json().catch(() => null)) as {
    id?: string;
    markAllRead?: boolean;
    opened?: boolean;
  } | null;

  if (body?.markAllRead) {
    await query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP),
           read = true
       WHERE recipient_user_id::text = ANY($1::text[])
         AND archived_at IS NULL`,
      [candidateIds],
    );
  } else if (body?.id) {
    const updated = await query<{ dedupe_key: string | null; notif_type: string | null }>(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP),
           read = true,
           opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP),
           expires_at = COALESCE(expires_at, CURRENT_TIMESTAMP + INTERVAL '30 days')
       WHERE id::text = $1::text
         AND recipient_user_id::text = ANY($2::text[])
         AND archived_at IS NULL
       RETURNING metadata->>'dedupeKey' AS dedupe_key, type AS notif_type`,
      [body.id, candidateIds],
    );

    const dedupeKey = updated.rows[0]?.dedupe_key;
    const notifType = updated.rows[0]?.notif_type;
    if (dedupeKey && notifType) {
      await query(
        `UPDATE notifications
         SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP),
             read = true,
             opened_at = COALESCE(opened_at, CURRENT_TIMESTAMP),
             expires_at = COALESCE(expires_at, CURRENT_TIMESTAMP + INTERVAL '30 days')
         WHERE recipient_user_id::text = ANY($1::text[])
           AND type = $2::varchar
           AND metadata->>'dedupeKey' = $3::text
           AND archived_at IS NULL`,
        [candidateIds, notifType, dedupeKey],
      ).catch(() => null);
    }
  } else {
    return NextResponse.json({ error: "Provide id or markAllRead" }, { status: 400 });
  }

  await dispatchNotificationsRealtimeAndPush({
    recipientUserIds: [session.id],
    includeAdminAndGmRoles: false,
    silent: true,
    type: "badge_sync",
    resourceId: body?.id || session.id,
  }).catch(() => undefined);

  return NextResponse.json({ ok: true });
}

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  await ensureNotificationsSchema();

  const body = (await request.json().catch(() => null)) as {
    title?: string;
    message?: string;
    type?: string;
    notifyManagement?: boolean;
  } | null;
  const title = body?.title?.trim();
  const message = body?.message?.trim();
  if (!title || !message || title.length > 160 || message.length > 5000) {
    return NextResponse.json({ error: "Invalid notification payload" }, { status: 400 });
  }

  const notifType = body?.type?.trim().slice(0, 40) || "info";
  const result = await query<{
    id: string;
    title: string;
    message: string;
    type: string;
    read_at: string | null;
    opened_at: string | null;
    created_at: string;
  }>(
    `INSERT INTO notifications (recipient_user_id, title, message, type, push_sent_at)
     VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
     RETURNING id, title, message, type, read_at, opened_at, created_at`,
    [session.id, title, message, notifType],
  );

  const created = result.rows[0];
  await dispatchNotificationsRealtimeAndPush({
    recipientUserIds: [session.id],
    notificationId: created?.id ? String(created.id) : undefined,
    title,
    message,
    type: notifType,
    url: "/",
  }).catch(() => undefined);

  return NextResponse.json({ notification: created }, { status: 201 });
}
