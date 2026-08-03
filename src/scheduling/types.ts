import type { AppLogger } from "../observability/logger.js";

export const MEETING_DURATIONS = [15, 30, 45, 60, 90] as const;
export type MeetingDurationMinutes = (typeof MEETING_DURATIONS)[number];

export interface UtcInterval {
  endUtc: Date;
  startUtc: Date;
}

export interface LocalMeetingBlock extends UtcInterval {
  expiresAtUtc?: Date;
  status: "APPROVED" | "PENDING";
}

export type ScheduleExceptionRule =
  | {
      isUnavailable: true;
      localDate: string;
    }
  | {
      endMinute: number;
      isUnavailable: false;
      localDate: string;
      startMinute: number;
    };

export interface ScheduleRules {
  bookingHorizonDays: number;
  bufferAfterMinutes: number;
  bufferBeforeMinutes: number;
  dailyMeetingLimit: number;
  minimumLeadMinutes: number;
  slotStepMinutes: number;
  timeZone: string;
  workDays: number[];
  workEndMinute: number;
  workStartMinute: number;
}

export interface AvailabilityInput {
  busyIntervals: UtcInterval[];
  correlationId?: string;
  durationMinutes: MeetingDurationMinutes;
  exceptions: ScheduleExceptionRule[];
  localDate: string;
  localMeetings: LocalMeetingBlock[];
  logger?: AppLogger;
  nowUtc: Date;
  rules: ScheduleRules;
}

export interface AvailableSlot extends UtcInterval {
  localDate: string;
  localEndTime: string;
  localStartTime: string;
  timeZone: string;
  timeZoneLabel: string;
}

export type EmptyAvailabilityReason =
  | "CLOSED_DATE"
  | "DAILY_LIMIT_REACHED"
  | "NO_MATCHING_SLOTS"
  | "NON_WORKING_DAY"
  | "OUTSIDE_BOOKING_HORIZON";

export interface AvailabilityResult {
  reason?: EmptyAvailabilityReason;
  slots: AvailableSlot[];
}

export interface WeekDate {
  inBookingHorizon: boolean;
  localDate: string;
}

export interface BookingWeek {
  dates: WeekDate[];
  hasNext: boolean;
  hasPrevious: boolean;
  weekEndDate: string;
  weekStartDate: string;
}
