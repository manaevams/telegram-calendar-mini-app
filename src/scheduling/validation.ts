import { DateTime, IANAZone } from "luxon";

import { AppError, ERROR_CODES } from "../shared/errors.js";
import { MEETING_DURATIONS, type ScheduleRules, type UtcInterval } from "./types.js";

export function parseLocalDate(localDate: string, timeZone: string): DateTime<true> {
  const parsed = DateTime.fromISO(localDate, { zone: timeZone }).startOf("day");

  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(localDate) ||
    !parsed.isValid ||
    parsed.toISODate() !== localDate
  ) {
    throw new AppError("Local schedule date is invalid", ERROR_CODES.scheduleInputInvalid);
  }

  return parsed;
}

export function toIsoDate(dateTime: DateTime<boolean>): string {
  const localDate = dateTime.toISODate();
  if (!dateTime.isValid || localDate === null) {
    throw new AppError("Local schedule date is invalid", ERROR_CODES.scheduleInputInvalid);
  }
  return localDate;
}

export function validateRules(rules: ScheduleRules): void {
  const uniqueWorkDays = new Set(rules.workDays);
  const nonNegativeIntegers = [
    rules.bookingHorizonDays,
    rules.bufferAfterMinutes,
    rules.bufferBeforeMinutes,
    rules.minimumLeadMinutes,
  ];
  const positiveIntegers = [rules.dailyMeetingLimit, rules.slotStepMinutes];

  if (
    !IANAZone.isValidZone(rules.timeZone) ||
    rules.workDays.length === 0 ||
    uniqueWorkDays.size !== rules.workDays.length ||
    rules.workDays.some((day) => !Number.isInteger(day) || day < 1 || day > 7) ||
    !Number.isInteger(rules.workStartMinute) ||
    !Number.isInteger(rules.workEndMinute) ||
    rules.workStartMinute < 0 ||
    rules.workEndMinute > 1_440 ||
    rules.workEndMinute <= rules.workStartMinute ||
    nonNegativeIntegers.some((value) => !Number.isInteger(value) || value < 0) ||
    positiveIntegers.some((value) => !Number.isInteger(value) || value <= 0)
  ) {
    throw new AppError(
      "Schedule configuration is invalid",
      ERROR_CODES.scheduleConfigurationInvalid,
    );
  }
}

export function validateDuration(durationMinutes: number): void {
  if (!MEETING_DURATIONS.some((duration) => duration === durationMinutes)) {
    throw new AppError("Meeting duration is not supported", ERROR_CODES.scheduleInputInvalid);
  }
}

export function validateUtcDate(value: Date): void {
  if (Number.isNaN(value.getTime())) {
    throw new AppError("UTC date is invalid", ERROR_CODES.scheduleInputInvalid);
  }
}

export function validateInterval(interval: UtcInterval): void {
  validateUtcDate(interval.startUtc);
  validateUtcDate(interval.endUtc);

  if (interval.endUtc <= interval.startUtc) {
    throw new AppError("UTC interval is invalid", ERROR_CODES.scheduleInputInvalid);
  }
}
