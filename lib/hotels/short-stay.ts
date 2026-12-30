export const SHORT_STAY_DURATION_MINUTES = 130;
export const SHORT_STAY_WARNING_AFTER_MINUTES = 120;
export const SHORT_STAY_REMINDER_MINUTES = 10;

export const SHORT_STAY_ROOM_NUMBERS = new Set(["19", "20"]);

export type ShortStayAlertPhase = "active" | "warning" | "overstay";

export function isShortStayRoomNumber(roomNumber: string | number | null | undefined) {
  return SHORT_STAY_ROOM_NUMBERS.has(String(roomNumber ?? "").trim());
}

export function isShortStayRoom(roomNumber: string | number | null | undefined, roomTypeName: string | null | undefined) {
  return isShortStayRoomNumber(roomNumber) && /short time|short stay/i.test(roomTypeName ?? "");
}

export function isShortStayRoomType(name: string | null | undefined) {
  return /short time|short stay/i.test(name ?? "");
}

export function addShortStayDuration(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid short-stay check-in time");
  return new Date(date.getTime() + SHORT_STAY_DURATION_MINUTES * 60_000);
}

export function shortStayReminderAt(checkoutDueAt: Date | string) {
  const date = checkoutDueAt instanceof Date ? checkoutDueAt : new Date(checkoutDueAt);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid short-stay checkout time");
  return new Date(date.getTime() - SHORT_STAY_REMINDER_MINUTES * 60_000);
}

export function formatCountdown(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return hours > 0
    ? `${hours}h ${String(minutes).padStart(2, "0")}m`
    : `${minutes}m ${String(remainingSeconds).padStart(2, "0")}s`;
}

export function getShortStayAlertStatus(params: {
  checkInAt?: Date | string | null;
  checkoutDueAt?: Date | string | null;
  stayType?: string | null;
  roomNumber?: string | number | null;
  roomTypeName?: string | null;
  now: Date | string;
}): {
  phase: ShortStayAlertPhase;
  checkInAt: Date;
  warningAt: Date;
  dueAt: Date;
  elapsedMs: number;
  remainingMs: number;
  overstayMs: number;
} | null {
  const isShortStay =
    params.stayType === "short_stay" ||
    isShortStayRoom(params.roomNumber, params.roomTypeName);
  if (!isShortStay || !params.checkInAt) return null;

  const checkInDate =
    params.checkInAt instanceof Date ? params.checkInAt : new Date(params.checkInAt);
  if (Number.isNaN(checkInDate.getTime())) return null;

  const parsedDue =
    params.checkoutDueAt instanceof Date
      ? params.checkoutDueAt
      : params.checkoutDueAt
        ? new Date(params.checkoutDueAt)
        : null;
  const dueAt =
    parsedDue && !Number.isNaN(parsedDue.getTime())
      ? parsedDue
      : addShortStayDuration(checkInDate);
  const warningAt = shortStayReminderAt(dueAt);

  const nowDate = params.now instanceof Date ? params.now : new Date(params.now);
  if (Number.isNaN(nowDate.getTime())) return null;

  const nowMs = nowDate.getTime();
  const elapsedMs = Math.max(0, nowMs - checkInDate.getTime());
  const remainingMs = Math.max(0, dueAt.getTime() - nowMs);
  const overstayMs = Math.max(0, nowMs - dueAt.getTime());
  const phase: ShortStayAlertPhase =
    nowMs >= dueAt.getTime()
      ? "overstay"
      : nowMs >= warningAt.getTime()
        ? "warning"
        : "active";

  return {
    phase,
    checkInAt: checkInDate,
    warningAt,
    dueAt,
    elapsedMs,
    remainingMs,
    overstayMs,
  };
}
