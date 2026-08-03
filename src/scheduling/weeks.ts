import { DateTime } from "luxon";

import type { BookingWeek, ScheduleRules } from "./types.js";
import { parseLocalDate, toIsoDate, validateRules, validateUtcDate } from "./validation.js";

export function getBookingDateRange(
  nowUtc: Date,
  rules: ScheduleRules,
): { earliestDate: string; latestDate: string } {
  validateRules(rules);
  validateUtcDate(nowUtc);
  const localToday = DateTime.fromJSDate(nowUtc, { zone: "utc" })
    .setZone(rules.timeZone)
    .startOf("day");

  return {
    earliestDate: toIsoDate(localToday),
    latestDate: toIsoDate(localToday.plus({ days: rules.bookingHorizonDays })),
  };
}

export function getBookingWeek(
  anchorLocalDate: string,
  nowUtc: Date,
  rules: ScheduleRules,
): BookingWeek {
  validateRules(rules);
  const anchor = parseLocalDate(anchorLocalDate, rules.timeZone);
  const weekStart = anchor.startOf("week");
  const weekEnd = weekStart.plus({ days: 6 });
  const range = getBookingDateRange(nowUtc, rules);
  const dates = Array.from({ length: 7 }, (_, index) => {
    const localDate = toIsoDate(weekStart.plus({ days: index }));
    return {
      inBookingHorizon: localDate >= range.earliestDate && localDate <= range.latestDate,
      localDate,
    };
  });

  return {
    dates,
    hasNext: toIsoDate(weekStart.plus({ days: 7 })) <= range.latestDate,
    hasPrevious: toIsoDate(weekStart.minus({ days: 1 })) >= range.earliestDate,
    weekEndDate: toIsoDate(weekEnd),
    weekStartDate: toIsoDate(weekStart),
  };
}
