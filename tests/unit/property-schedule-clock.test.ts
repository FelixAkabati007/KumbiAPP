import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  computeLiveShiftStatus,
  formatPropertyDateGroup,
  formatPropertyTime,
  formatScheduleTime12h,
  parseLegacyShiftReminderMessage,
} from "@/lib/property-schedule-clock";

describe("property schedule clock & notification timezone alignment", () => {
  it("formats notification dates and timestamps strictly in Africa/Accra regardless of client OS timezone", () => {
    // 2026-12-17T05:40:34.431Z is 05:40 AM in Africa/Accra (never 16 Dec / 17:40 in UTC-12)
    const sample = "2026-12-17T05:40:34.431Z";
    const timeText = formatPropertyTime(sample);
    const dateGroup = formatPropertyDateGroup(sample);

    expect(timeText.toLowerCase()).toContain("05:40");
    expect(timeText.toLowerCase()).toContain("am");
    expect(dateGroup).toContain("17");
    expect(dateGroup).toContain("December");
    expect(dateGroup).toContain("2026");
  });

  it("computes live shift status against the dashboard PropertyClock rather than frozen reminder minutes", () => {
    expect(
      computeLiveShiftStatus({
        currentTime: "2026-12-17T05:40:00.000Z",
        startTime: "06:00",
        endTime: "23:00",
        operationalDate: "2026-12-17",
      }),
    ).toMatchObject({
      phase: "upcoming",
      label: "Starts in 20 min",
    });

    expect(
      computeLiveShiftStatus({
        currentTime: "2026-12-17T05:53:00.000Z",
        startTime: "06:00",
        endTime: "23:00",
        operationalDate: "2026-12-17",
      }),
    ).toMatchObject({
      phase: "upcoming",
      label: "Starts in 7 min",
    });

    expect(
      computeLiveShiftStatus({
        currentTime: "2026-12-17T06:15:00.000Z",
        startTime: "06:00",
        endTime: "23:00",
        operationalDate: "2026-12-17",
      }),
    ).toMatchObject({
      phase: "active",
      label: "Shift started 15 min ago",
    });

    expect(
      computeLiveShiftStatus({
        currentTime: "2026-12-17T08:00:00.000Z",
        startTime: "06:00",
        endTime: "23:00",
        operationalDate: "2026-12-17",
        checkedInAt: "2026-12-17T05:52:00.000Z",
      }),
    ).toMatchObject({
      phase: "in_shift",
    });

    expect(
      computeLiveShiftStatus({
        currentTime: "2026-12-19T05:40:00.000Z",
        startTime: "06:00",
        endTime: "23:00",
        operationalDate: "2026-12-17",
      }),
    ).toMatchObject({
      phase: "past",
      label: "Past shift",
    });
  });

  it("parses legacy shift reminder text and formats 24h times into 12h clock strings", () => {
    expect(formatScheduleTime12h("06:00")).toBe("06:00 AM");
    expect(formatScheduleTime12h("23:00")).toBe("11:00 PM");
    expect(
      parseLegacyShiftReminderMessage(
        "Reception (Hotel) Schedule starts in 20 minutes. Reporting time is 06:00 AM.",
      ),
    ).toEqual({
      scheduleName: "Reception (Hotel) Schedule",
      startTime: "06:00",
    });
  });

  it("wires canonical property clock across notifications, schedule API, and dashboard views", () => {
    const bell = readFileSync(path.join(process.cwd(), "components/notification-bell.tsx"), "utf8");
    const notifApi = readFileSync(path.join(process.cwd(), "app/api/notifications/route.ts"), "utf8");
    const schedApi = readFileSync(path.join(process.cwd(), "app/api/workforce/schedule/route.ts"), "utf8");
    const dash = readFileSync(path.join(process.cwd(), "app/page.tsx"), "utf8");

    expect(bell).toContain("formatPropertyTime");
    expect(bell).toContain("formatPropertyDateGroup");
    expect(bell).toContain("computeLiveShiftStatus");
    expect(notifApi).toContain("maybeDispatchDueWorkforceReminders(canonicalNow)");
    expect(notifApi).toContain("shift_day_ended");
    expect(schedApi).toContain("getCanonicalTransactionTimestamp");
    expect(dash).toContain("/api/workforce/schedule");
    expect(dash).toContain("computeLiveShiftStatus");
  });
});
