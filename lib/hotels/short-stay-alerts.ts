import { query, transaction } from "@/lib/db";
import { activeFlagExpr } from "@/lib/db/user-sql";
import { logAudit } from "@/lib/audit";
import { publishRealtime } from "@/lib/realtime";
import { getCanonicalTransactionTimestamp } from "@/lib/property-time";
import { syncShortStayRoomCharges } from "@/lib/services/hotel-folio";
import { formatCountdown, getShortStayAlertStatus } from "@/lib/hotels/short-stay";

interface CheckedInShortStayRow {
  id: string;
  reservation_number: string | null;
  stay_type: string | null;
  check_in_at: string | null;
  checkout_due_at: string | null;
  reminder_sent_at: string | null;
  overstay_started_at: string | null;
  room_id: string | null;
  room_number: string | null;
  room_type_name: string | null;
  guest_name: string | null;
}

const FRONT_DESK_ALERT_ROLES = `('frontDesk', 'hotelManager', 'manager', 'admin')`;

let lastShortStayAlertSweepMs = 0;

export async function dispatchShortStayAlerts(options?: {
  referenceTimestamp?: string | Date;
}): Promise<{ warningsCreated: number; overstaysCreated: number; evaluated: number }> {
  const refIso = options?.referenceTimestamp
    ? typeof options.referenceTimestamp === "string"
      ? options.referenceTimestamp
      : options.referenceTimestamp.toISOString()
    : await getCanonicalTransactionTimestamp();
  const refDate = new Date(refIso);
  if (Number.isNaN(refDate.getTime())) {
    return { warningsCreated: 0, overstaysCreated: 0, evaluated: 0 };
  }

  const activeShortStays = await query<CheckedInShortStayRow>(
    `SELECT r.id, r.reservation_number, r.stay_type, r.check_in_at, r.checkout_due_at,
            r.reminder_sent_at, r.overstay_started_at, r.room_id,
            rm.room_number, rt.name AS room_type_name,
            NULLIF(TRIM(concat_ws(' ', g.first_name, g.last_name)), '') AS guest_name
     FROM public.reservations r
     JOIN public.guests g ON g.id = r.guest_id
     LEFT JOIN public.rooms rm ON rm.id = r.room_id
     LEFT JOIN public.room_types rt ON rt.id = COALESCE(rm.room_type_id, r.room_type_id)
     WHERE r.status = 'checked_in'
       AND r.check_in_at IS NOT NULL
       AND (
         r.stay_type = 'short_stay'
         OR (rm.room_number IN ('19', '20') AND COALESCE(rt.name, '') ~* '(short time|short stay)')
       )`,
  );

  let warningsCreated = 0;
  let overstaysCreated = 0;

  for (const stay of activeShortStays.rows) {
    const status = getShortStayAlertStatus({
      checkInAt: stay.check_in_at,
      checkoutDueAt: stay.checkout_due_at,
      stayType: stay.stay_type,
      roomNumber: stay.room_number,
      roomTypeName: stay.room_type_name,
      now: refDate,
    });
    if (!status) continue;

    const roomLabel = stay.room_number ? `Room ${stay.room_number}` : "Short-Stay Room";
    const guestLabel = stay.guest_name || "Guest";
    const resLabel = stay.reservation_number || stay.id.slice(0, 8);

    // Stage 1: Trigger at/after 2 hours elapsed (10m remaining before 2h 10m ceiling)
    if ((status.phase === "warning" || status.phase === "overstay") && !stay.reminder_sent_at) {
      const claimWarning = await query<{ id: string }>(
        `UPDATE public.reservations
         SET reminder_sent_at = $2::timestamptz,
             checkout_due_at = COALESCE(checkout_due_at, $3::timestamptz),
             updated_at = $2::timestamptz
         WHERE id = $1::uuid
           AND status = 'checked_in'
           AND reminder_sent_at IS NULL
         RETURNING id`,
        [stay.id, refDate.toISOString(), status.dueAt.toISOString()],
      );

      if ((claimWarning.rowCount ?? 0) > 0) {
        const dedupeKey = `short-stay-2h-warning:${stay.id}`;
        const title = `Short-Stay 2h Alert: ${roomLabel}`;
        const message =
          status.phase === "overstay"
            ? `${guestLabel} (${resLabel}) reached 2 hours and exceeded the 2h 10m max limit in ${roomLabel}. Prepare check-out or verify additional block charge.`
            : `${guestLabel} (${resLabel}) reached 2 hours in ${roomLabel}. ${formatCountdown(status.remainingMs)} remaining before the 2h 10m max limit.`;

        const insertedNotif = await query<{ id: string }>(
          `INSERT INTO public.notifications (recipient_user_id, title, message, type, metadata)
           SELECT u.id, $1::varchar, $2::text, 'short_stay_warning', $3::jsonb
           FROM public.users u
           WHERE u.role::text IN ${FRONT_DESK_ALERT_ROLES}
             AND ${activeFlagExpr("u")}
             AND NOT EXISTS (
               SELECT 1 FROM public.notifications n
               WHERE n.recipient_user_id::text = u.id::text
                 AND n.type = 'short_stay_warning'
                 AND n.metadata->>'dedupeKey' = $4::text
             )
           RETURNING id`,
          [
            title,
            message,
            JSON.stringify({
              dedupeKey,
              kind: "short_stay_warning",
              reservationId: stay.id,
              reservationNumber: resLabel,
              roomNumber: stay.room_number,
              guestName: guestLabel,
              checkInAt: status.checkInAt.toISOString(),
              checkoutDueAt: status.dueAt.toISOString(),
              warningAt: status.warningAt.toISOString(),
              phase: status.phase,
            }),
            dedupeKey,
          ],
        );

        await logAudit({
          action: "SHORT_STAY_TWO_HOUR_ALERT",
          entityType: "RESERVATION",
          entityId: stay.id,
          details: {
            reservationNumber: resLabel,
            roomNumber: stay.room_number,
            guestName: guestLabel,
            checkInAt: status.checkInAt.toISOString(),
            checkoutDueAt: status.dueAt.toISOString(),
            authoritativeNow: refDate.toISOString(),
            notificationsCreated: insertedNotif.rowCount ?? 0,
          },
          occurredAt: refDate.toISOString(),
        });

        warningsCreated += insertedNotif.rowCount ?? 0;
      }
    }

    // Stage 2: Trigger when 2h 10m (130m) maximum limit expires
    if (status.phase === "overstay" && !stay.overstay_started_at) {
      await transaction(async (client) => {
        await syncShortStayRoomCharges(client, stay.id, refDate);
      }).catch((err) => {
        console.warn("[short-stay-alerts] syncShortStayRoomCharges warning:", err);
      });

      const claimOverstay = await query<{ id: string }>(
        `UPDATE public.reservations
         SET overstay_started_at = $2::timestamptz,
             reminder_sent_at = COALESCE(reminder_sent_at, $2::timestamptz),
             checkout_due_at = COALESCE(checkout_due_at, $3::timestamptz),
             updated_at = $2::timestamptz
         WHERE id = $1::uuid
           AND status = 'checked_in'
           AND overstay_started_at IS NULL
         RETURNING id`,
        [stay.id, refDate.toISOString(), status.dueAt.toISOString()],
      );

      if ((claimOverstay.rowCount ?? 0) > 0) {
        const dedupeKey = `short-stay-overstay:${stay.id}`;
        const title = `Short-Stay Limit Exceeded: ${roomLabel}`;
        const message = `${guestLabel} (${resLabel}) exceeded the 2h 10m max limit in ${roomLabel}. Another short-stay room-rate block applies on folio.`;

        const insertedNotif = await query<{ id: string }>(
          `INSERT INTO public.notifications (recipient_user_id, title, message, type, metadata)
           SELECT u.id, $1::varchar, $2::text, 'short_stay_overstay', $3::jsonb
           FROM public.users u
           WHERE u.role::text IN ${FRONT_DESK_ALERT_ROLES}
             AND ${activeFlagExpr("u")}
             AND NOT EXISTS (
               SELECT 1 FROM public.notifications n
               WHERE n.recipient_user_id::text = u.id::text
                 AND n.type = 'short_stay_overstay'
                 AND n.metadata->>'dedupeKey' = $4::text
             )
           RETURNING id`,
          [
            title,
            message,
            JSON.stringify({
              dedupeKey,
              kind: "short_stay_overstay",
              reservationId: stay.id,
              reservationNumber: resLabel,
              roomNumber: stay.room_number,
              guestName: guestLabel,
              checkInAt: status.checkInAt.toISOString(),
              checkoutDueAt: status.dueAt.toISOString(),
              overstayStartedAt: refDate.toISOString(),
            }),
            dedupeKey,
          ],
        );

        await logAudit({
          action: "SHORT_STAY_OVERSTAY_ALERT",
          entityType: "RESERVATION",
          entityId: stay.id,
          details: {
            reservationNumber: resLabel,
            roomNumber: stay.room_number,
            guestName: guestLabel,
            checkInAt: status.checkInAt.toISOString(),
            checkoutDueAt: status.dueAt.toISOString(),
            authoritativeNow: refDate.toISOString(),
            notificationsCreated: insertedNotif.rowCount ?? 0,
          },
          occurredAt: refDate.toISOString(),
        });

        overstaysCreated += insertedNotif.rowCount ?? 0;
      }
    }
  }

  if (warningsCreated > 0 || overstaysCreated > 0) {
    await publishRealtime("notifications.updated", "short-stay").catch(() => undefined);
  }

  return {
    warningsCreated,
    overstaysCreated,
    evaluated: activeShortStays.rows.length,
  };
}

export async function maybeDispatchDueShortStayAlerts(
  referenceTimestamp?: string | Date,
): Promise<{ warningsCreated: number; overstaysCreated: number }> {
  const nowMs = Date.now();
  if (nowMs - lastShortStayAlertSweepMs < 30_000) {
    return { warningsCreated: 0, overstaysCreated: 0 };
  }
  lastShortStayAlertSweepMs = nowMs;
  try {
    const res = await dispatchShortStayAlerts({ referenceTimestamp });
    return {
      warningsCreated: res.warningsCreated,
      overstaysCreated: res.overstaysCreated,
    };
  } catch (err) {
    console.warn("[short-stay-alerts] Background sweep warning:", err);
    return { warningsCreated: 0, overstaysCreated: 0 };
  }
}
