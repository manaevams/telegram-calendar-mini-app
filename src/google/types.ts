import type { UtcInterval } from "../scheduling/types.js";

export interface CalendarGateway {
  cancelEvent(eventId: string): Promise<"already_absent" | "cancelled">;
  createEvent(input: CreateCalendarEventInput): Promise<CalendarEventResult>;
  getBusyIntervals(range: UtcInterval): Promise<UtcInterval[]>;
  getEvent(eventId: string): Promise<CalendarEventResult | null>;
  verifyAccess(): Promise<void>;
}

export interface CreateCalendarEventInput extends UtcInterval {
  description?: string;
  guestEmail: string;
  requestId: number;
  subject: string;
  timeZone: string;
}

export type MeetCreationStatus = "FAILED" | "NOT_REQUESTED" | "PENDING" | "SUCCESS";

export interface CalendarEventResult extends UtcInterval {
  eventId: string;
  meetStatus: MeetCreationStatus;
  meetUrl?: string;
  status: "cancelled" | "confirmed" | "tentative" | "unknown";
}
