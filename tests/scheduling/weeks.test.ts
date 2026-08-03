import { getBookingDateRange, getBookingWeek } from "../../src/scheduling/weeks.js";
import type { ScheduleRules } from "../../src/scheduling/types.js";

const RULES: ScheduleRules = {
  bookingHorizonDays: 30,
  bufferAfterMinutes: 0,
  bufferBeforeMinutes: 0,
  dailyMeetingLimit: 4,
  minimumLeadMinutes: 120,
  slotStepMinutes: 30,
  timeZone: "Asia/Yekaterinburg",
  workDays: [1, 2, 3, 4, 5],
  workEndMinute: 1_080,
  workStartMinute: 600,
};

describe("weekly booking navigation", () => {
  it("returns Monday through Sunday and horizon flags", () => {
    const nowUtc = new Date("2026-08-05T05:00:00.000Z");
    const week = getBookingWeek("2026-08-05", nowUtc, RULES);

    expect(week.weekStartDate).toBe("2026-08-03");
    expect(week.weekEndDate).toBe("2026-08-09");
    expect(week.dates.map((date) => date.localDate)).toEqual([
      "2026-08-03",
      "2026-08-04",
      "2026-08-05",
      "2026-08-06",
      "2026-08-07",
      "2026-08-08",
      "2026-08-09",
    ]);
    expect(week.dates.map((date) => date.inBookingHorizon)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(week.hasPrevious).toBe(false);
    expect(week.hasNext).toBe(true);
  });

  it("allows previous navigation only when the previous week intersects the range", () => {
    const nowUtc = new Date("2026-08-05T05:00:00.000Z");
    const nextWeek = getBookingWeek("2026-08-12", nowUtc, RULES);
    const lastRange = getBookingDateRange(nowUtc, RULES);
    const lastWeek = getBookingWeek(lastRange.latestDate, nowUtc, RULES);

    expect(nextWeek.hasPrevious).toBe(true);
    expect(lastWeek.hasNext).toBe(false);
  });
});
