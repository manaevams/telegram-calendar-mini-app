import { DateTime } from "luxon";

import { AppError, ERROR_CODES } from "../shared/errors.js";
import type { UtcInterval } from "./types.js";

export function intervalsOverlap(first: UtcInterval, second: UtcInterval): boolean {
  return first.startUtc < second.endUtc && first.endUtc > second.startUtc;
}

export function localMinuteToDateTime(
  localDay: DateTime<true>,
  minuteOfDay: number,
): DateTime<true> {
  if (!Number.isInteger(minuteOfDay) || minuteOfDay < 0 || minuteOfDay > 1_440) {
    throw new AppError("Local minute is invalid", ERROR_CODES.scheduleInputInvalid);
  }

  if (minuteOfDay === 1_440) {
    return localDay.plus({ days: 1 }).startOf("day");
  }

  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const dateTime = DateTime.fromObject(
    {
      day: localDay.day,
      hour,
      minute,
      month: localDay.month,
      year: localDay.year,
    },
    { zone: localDay.zoneName },
  );

  if (
    !dateTime.isValid ||
    dateTime.day !== localDay.day ||
    dateTime.hour !== hour ||
    dateTime.minute !== minute ||
    dateTime.month !== localDay.month ||
    dateTime.year !== localDay.year
  ) {
    throw new AppError(
      "Local time does not exist in the configured time zone",
      ERROR_CODES.scheduleInputInvalid,
    );
  }

  return dateTime;
}

export function toUtcInterval(start: DateTime<true>, end: DateTime<true>): UtcInterval {
  return {
    endUtc: end.toUTC().toJSDate(),
    startUtc: start.toUTC().toJSDate(),
  };
}
