export const PROPERTY_TIME_ZONE = "Africa/Accra";

function toValidDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatPropertyTime(
  value: Date | string | null | undefined,
  timeZone = PROPERTY_TIME_ZONE,
): string {
  const date = toValidDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-GH", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatPropertyDateGroup(
  value: Date | string | null | undefined,
  timeZone = PROPERTY_TIME_ZONE,
): string {
  const date = toValidDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("en-GH", {
    timeZone,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function getPropertyDateKey(
  value: Date | string | null | undefined,
  timeZone = PROPERTY_TIME_ZONE,
): string {
  const date = toValidDate(value) ?? new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function getPropertyClockSecondsOfDay(
  value: Date | string | null | undefined,
  timeZone = PROPERTY_TIME_ZONE,
): number {
  const date = toValidDate(value) ?? new Date();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return get("hour") * 3600 + get("minute") * 60 + get("second");
}

export function parseClockTimeToSeconds(hhmm?: string | null): number | null {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(hhmm ?? "").trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3] ?? 0);
  if (h < 0 || h > 23 || m < 0 || m > 59 || s < 0 || s > 59) return null;
  return h * 3600 + m * 60 + s;
}

export function formatScheduleTime12h(hhmm?: string | null): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? "").trim());
  if (!match) return String(hhmm ?? "—");
  const h24 = Number(match[1]);
  const mins = match[2];
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mins} ${suffix}`;
}

export function convert12hTo24h(time12h?: string | null): string | null {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(String(time12h ?? "").trim());
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2];
  const period = match[3].toUpperCase();
  if (hour < 1 || hour > 12) return null;
  if (period === "AM") {
    hour = hour === 12 ? 0 : hour;
  } else {
    hour = hour === 12 ? 12 : hour + 12;
  }
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

export function parseLegacyShiftReminderMessage(message: string): {
  scheduleName?: string;
  startTime?: string;
} {
  const match = /^(.+?)\s+starts in\s+\d+\s+minutes?\.\s*Reporting time is\s+([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))\.?$/i.exec(
    message.trim(),
  );
  if (!match) return {};
  return {
    scheduleName: match[1].trim(),
    startTime: convert12hTo24h(match[2]) ?? undefined,
  };
}

function formatDurationMinutes(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${hours} hr` : `${hours} hr ${rem} min`;
}

export interface LiveShiftStatus {
  phase: "upcoming" | "active" | "in_shift" | "completed" | "ended" | "past";
  label: string;
  detail: string;
}

export function computeLiveShiftStatus(input: {
  currentTime: Date | string | null | undefined;
  startTime?: string | null;
  endTime?: string | null;
  operationalDate?: string | null;
  checkedInAt?: string | null;
  checkedOutAt?: string | null;
  timeZone?: string;
}): LiveShiftStatus | null {
  const nowDate = toValidDate(input.currentTime);
  const startSec = parseClockTimeToSeconds(input.startTime);
  if (!nowDate || startSec === null) return null;

  const timeZone = input.timeZone || PROPERTY_TIME_ZONE;
  const todayKey = getPropertyDateKey(nowDate, timeZone);

  if (input.operationalDate && input.operationalDate < todayKey) {
    return {
      phase: "past",
      label: "Past shift",
      detail: `Scheduled for ${input.operationalDate} (${formatScheduleTime12h(input.startTime)} · ${timeZone})`,
    };
  }

  if (input.checkedOutAt) {
    return {
      phase: "completed",
      label: `Completed at ${formatPropertyTime(input.checkedOutAt, timeZone)}`,
      detail: `Shift window ${formatScheduleTime12h(input.startTime)}${input.endTime ? ` – ${formatScheduleTime12h(input.endTime)}` : ""} (${timeZone})`,
    };
  }

  let nowSec = getPropertyClockSecondsOfDay(nowDate, timeZone);
  const rawEndSec = parseClockTimeToSeconds(input.endTime);
  let effectiveEndSec = rawEndSec;
  if (rawEndSec !== null && rawEndSec <= startSec) {
    effectiveEndSec = rawEndSec + 86400;
    if (nowSec < rawEndSec) {
      nowSec += 86400;
    }
  }

  if (nowSec < startSec) {
    const minsRemaining = Math.max(1, Math.ceil((startSec - nowSec) / 60));
    return {
      phase: "upcoming",
      label: `Starts in ${formatDurationMinutes(minsRemaining)}`,
      detail: `Reporting time ${formatScheduleTime12h(input.startTime)}${input.endTime ? ` – ${formatScheduleTime12h(input.endTime)}` : ""} (${timeZone})`,
    };
  }

  if (effectiveEndSec === null || nowSec < effectiveEndSec) {
    if (input.checkedInAt) {
      return {
        phase: "in_shift",
        label: `In shift · Checked in ${formatPropertyTime(input.checkedInAt, timeZone)}`,
        detail: input.endTime
          ? `Closes at ${formatScheduleTime12h(input.endTime)} (${timeZone})`
          : `Started ${formatScheduleTime12h(input.startTime)} (${timeZone})`,
      };
    }

    const minsElapsed = Math.floor((nowSec - startSec) / 60);
    return {
      phase: "active",
      label:
        minsElapsed <= 0
          ? "Shift starting now"
          : `Shift started ${formatDurationMinutes(minsElapsed)} ago`,
      detail: `Reporting time ${formatScheduleTime12h(input.startTime)}${input.endTime ? ` – ${formatScheduleTime12h(input.endTime)}` : ""} (${timeZone})`,
    };
  }

  return {
    phase: "ended",
    label: input.endTime
      ? `Shift window ended (${formatScheduleTime12h(input.endTime)})`
      : "Shift window ended",
    detail: `Reporting was ${formatScheduleTime12h(input.startTime)} (${timeZone})`,
  };
}
