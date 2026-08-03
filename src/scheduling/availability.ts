import { DateTime } from "luxon";

import { AppError, ERROR_CODES } from "../shared/errors.js";
import { intervalsOverlap, localMinuteToDateTime, toUtcInterval } from "./intervals.js";
import { formatTimeZoneLabel } from "./time-zone-label.js";
import type {
  AvailabilityInput,
  AvailabilityResult,
  AvailableSlot,
  EmptyAvailabilityReason,
  LocalMeetingBlock,
  ScheduleExceptionRule,
  UtcInterval,
} from "./types.js";
import {
  parseLocalDate,
  toIsoDate,
  validateDuration,
  validateInterval,
  validateRules,
  validateUtcDate,
} from "./validation.js";
import { getBookingDateRange } from "./weeks.js";

function isActiveLocalMeeting(meeting: LocalMeetingBlock, nowUtc: Date): boolean {
  if (meeting.status === "APPROVED") {
    return true;
  }

  if (meeting.expiresAtUtc === undefined) {
    throw new AppError(
      "Pending local reservation requires expiration",
      ERROR_CODES.scheduleInputInvalid,
    );
  }

  validateUtcDate(meeting.expiresAtUtc);
  return meeting.expiresAtUtc > nowUtc;
}

function buildExceptionIntervals(
  localDay: DateTime<true>,
  exceptions: ScheduleExceptionRule[],
): { closedDate: boolean; intervals: UtcInterval[] } {
  const relevant = exceptions.filter((exception) => exception.localDate === toIsoDate(localDay));

  if (relevant.some((exception) => exception.isUnavailable)) {
    return { closedDate: true, intervals: [] };
  }

  return {
    closedDate: false,
    intervals: relevant.map((exception) => {
      if (exception.isUnavailable) {
        throw new AppError(
          "Closed date cannot be converted to an interval",
          ERROR_CODES.scheduleInputInvalid,
        );
      }

      const start = localMinuteToDateTime(localDay, exception.startMinute);
      const end = localMinuteToDateTime(localDay, exception.endMinute);
      const interval = toUtcInterval(start, end);
      validateInterval(interval);
      return interval;
    }),
  };
}

function localDateOf(date: Date, timeZone: string): string {
  const localDateTime = DateTime.fromJSDate(date, { zone: "utc" }).setZone(timeZone);
  if (!localDateTime.isValid) {
    throw new AppError("UTC date is invalid", ERROR_CODES.scheduleInputInvalid);
  }
  return toIsoDate(localDateTime);
}

function resultWithoutSlots(
  input: AvailabilityInput,
  reason: EmptyAvailabilityReason,
): AvailabilityResult {
  input.logger?.info({
    ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
    availableSlotCount: 0,
    emptyReason: reason,
    event: "availability.calculation.completed",
    module: "availability",
    result: "empty",
  });
  return { reason, slots: [] };
}

function tryCreateCandidateStart(
  localDay: DateTime<true>,
  minuteOfDay: number,
): DateTime<true> | null {
  try {
    return localMinuteToDateTime(localDay, minuteOfDay);
  } catch (error) {
    if (error instanceof AppError && error.code === ERROR_CODES.scheduleInputInvalid) {
      return null;
    }
    throw error;
  }
}

export function calculateAvailability(input: AvailabilityInput): AvailabilityResult {
  validateRules(input.rules);
  validateDuration(input.durationMinutes);
  validateUtcDate(input.nowUtc);
  input.busyIntervals.forEach(validateInterval);
  input.localMeetings.forEach(validateInterval);

  const localDay = parseLocalDate(input.localDate, input.rules.timeZone);
  const activeLocalMeetings = input.localMeetings.filter((meeting) =>
    isActiveLocalMeeting(meeting, input.nowUtc),
  );

  input.logger?.info({
    ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
    activeLocalMeetingCount: activeLocalMeetings.length,
    busyIntervalCount: input.busyIntervals.length,
    durationMinutes: input.durationMinutes,
    event: "availability.calculation.started",
    localDate: input.localDate,
    module: "availability",
    result: "started",
    timeZone: input.rules.timeZone,
  });

  const bookingRange = getBookingDateRange(input.nowUtc, input.rules);
  if (input.localDate < bookingRange.earliestDate || input.localDate > bookingRange.latestDate) {
    return resultWithoutSlots(input, "OUTSIDE_BOOKING_HORIZON");
  }

  if (!input.rules.workDays.includes(localDay.weekday)) {
    return resultWithoutSlots(input, "NON_WORKING_DAY");
  }

  const exceptionState = buildExceptionIntervals(localDay, input.exceptions);
  if (exceptionState.closedDate) {
    return resultWithoutSlots(input, "CLOSED_DATE");
  }

  const countedMeetingCount = activeLocalMeetings.filter(
    (meeting) => localDateOf(meeting.startUtc, input.rules.timeZone) === input.localDate,
  ).length;
  if (countedMeetingCount >= input.rules.dailyMeetingLimit) {
    return resultWithoutSlots(input, "DAILY_LIMIT_REACHED");
  }

  const workStart = localMinuteToDateTime(localDay, input.rules.workStartMinute);
  const workEnd = localMinuteToDateTime(localDay, input.rules.workEndMinute);
  const earliestAllowedStart = input.nowUtc.getTime() + input.rules.minimumLeadMinutes * 60_000;
  const blockedIntervals: UtcInterval[] = [
    ...input.busyIntervals,
    ...activeLocalMeetings.map((meeting) => ({
      endUtc: meeting.endUtc,
      startUtc: meeting.startUtc,
    })),
  ];
  const firstGridMinute =
    Math.ceil(input.rules.workStartMinute / input.rules.slotStepMinutes) *
    input.rules.slotStepMinutes;
  const slots: AvailableSlot[] = [];

  for (
    let candidateMinute = firstGridMinute;
    candidateMinute < input.rules.workEndMinute;
    candidateMinute += input.rules.slotStepMinutes
  ) {
    const candidateStart = tryCreateCandidateStart(localDay, candidateMinute);
    if (candidateStart === null) {
      continue;
    }

    const candidateEnd = candidateStart.plus({ minutes: input.durationMinutes });
    const bufferedStart = candidateStart.minus({ minutes: input.rules.bufferBeforeMinutes });
    const bufferedEnd = candidateEnd.plus({ minutes: input.rules.bufferAfterMinutes });
    const candidateInterval = toUtcInterval(candidateStart, candidateEnd);
    const bufferedInterval = toUtcInterval(bufferedStart, bufferedEnd);

    if (
      bufferedStart < workStart ||
      bufferedEnd > workEnd ||
      candidateInterval.startUtc.getTime() < earliestAllowedStart ||
      exceptionState.intervals.some((interval) => intervalsOverlap(bufferedInterval, interval)) ||
      blockedIntervals.some((interval) => intervalsOverlap(bufferedInterval, interval))
    ) {
      continue;
    }

    const localEnd = candidateEnd.setZone(input.rules.timeZone);
    slots.push({
      ...candidateInterval,
      localDate: input.localDate,
      localEndTime: localEnd.toFormat("HH:mm"),
      localStartTime: candidateStart.toFormat("HH:mm"),
      timeZone: input.rules.timeZone,
      timeZoneLabel: formatTimeZoneLabel(candidateStart),
    });
  }

  input.logger?.info({
    ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
    availableSlotCount: slots.length,
    event: "availability.calculation.completed",
    module: "availability",
    result: slots.length === 0 ? "empty" : "success",
    ...(slots.length === 0 ? { emptyReason: "NO_MATCHING_SLOTS" } : {}),
  });

  return slots.length === 0 ? { reason: "NO_MATCHING_SLOTS", slots } : { slots };
}
