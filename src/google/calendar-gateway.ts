import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

import { google, type calendar_v3 } from "googleapis";

import type { AppLogger } from "../observability/logger.js";
import type { UtcInterval } from "../scheduling/types.js";
import { AppError, ERROR_CODES } from "../shared/errors.js";
import type { GoogleCalendarApiPort } from "./api-port.js";
import type { GoogleCalendarConfig } from "./config.js";
import { executeGoogleOperation, mapGoogleError } from "./errors.js";
import { configureGoogleRefreshToken, createGoogleOAuthClient } from "./oauth.js";
import type {
  CalendarEventResult,
  CalendarGateway,
  CreateCalendarEventInput,
  MeetCreationStatus,
} from "./types.js";

interface GoogleCalendarGatewayOptions {
  api: GoogleCalendarApiPort;
  calendarId: string;
  logger: AppLogger;
  now?: () => Date;
  nowMilliseconds?: () => number;
  waitBeforeRetry?: () => Promise<void>;
}

function stableEventId(requestId: number): string {
  if (!Number.isSafeInteger(requestId) || requestId <= 0) {
    throw new AppError("Request ID is invalid", ERROR_CODES.googleValidationFailed);
  }
  return `calendarbot${requestId.toString(32)}`;
}

function validateEventInput(input: CreateCalendarEventInput): void {
  if (
    Number.isNaN(input.startUtc.getTime()) ||
    Number.isNaN(input.endUtc.getTime()) ||
    input.endUtc <= input.startUtc ||
    input.subject.trim().length === 0 ||
    !input.guestEmail.includes("@")
  ) {
    throw new AppError("Calendar event input is invalid", ERROR_CODES.googleValidationFailed);
  }

  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timeZone }).format();
  } catch {
    throw new AppError("Calendar event time zone is invalid", ERROR_CODES.googleValidationFailed);
  }
}

function meetStatus(event: calendar_v3.Schema$Event): MeetCreationStatus {
  const status = event.conferenceData?.createRequest?.status?.statusCode;
  if (status === "success") return "SUCCESS";
  if (status === "pending") return "PENDING";
  if (status === "failure") return "FAILED";
  return event.hangoutLink === null || event.hangoutLink === undefined
    ? "NOT_REQUESTED"
    : "SUCCESS";
}

function meetUrl(event: calendar_v3.Schema$Event): string | undefined {
  const url =
    event.hangoutLink ??
    event.conferenceData?.entryPoints?.find((entry) => entry.entryPointType === "video")?.uri;
  return url === null || url === undefined ? undefined : url;
}

function eventStatus(event: calendar_v3.Schema$Event): CalendarEventResult["status"] {
  return ["cancelled", "confirmed", "tentative"].includes(event.status ?? "")
    ? (event.status as CalendarEventResult["status"])
    : "unknown";
}

function mapEvent(event: calendar_v3.Schema$Event): CalendarEventResult {
  const eventId = event.id;
  const startUtc = event.start?.dateTime;
  const endUtc = event.end?.dateTime;
  if (
    eventId === null ||
    eventId === undefined ||
    startUtc === null ||
    startUtc === undefined ||
    endUtc === null ||
    endUtc === undefined
  ) {
    throw new AppError("Google event response is incomplete", ERROR_CODES.googleValidationFailed);
  }

  const startDate = new Date(startUtc);
  const endDate = new Date(endUtc);
  if (
    Number.isNaN(startDate.getTime()) ||
    Number.isNaN(endDate.getTime()) ||
    endDate <= startDate
  ) {
    throw new AppError("Google event time is invalid", ERROR_CODES.googleValidationFailed);
  }

  const url = meetUrl(event);
  return {
    endUtc: endDate,
    eventId,
    meetStatus: meetStatus(event),
    ...(url === undefined ? {} : { meetUrl: url }),
    startUtc: startDate,
    status: eventStatus(event),
  };
}

function calendarReference(calendarId: string): string {
  return createHash("sha256").update(calendarId).digest("hex").slice(0, 12);
}

export class GoogleCalendarGateway implements CalendarGateway {
  private readonly calendarRef: string;
  private readonly now: () => Date;
  private readonly nowMilliseconds: () => number;

  public constructor(private readonly options: GoogleCalendarGatewayOptions) {
    this.calendarRef = calendarReference(options.calendarId);
    this.now = options.now ?? (() => new Date());
    this.nowMilliseconds = options.nowMilliseconds ?? (() => performance.now());
  }

  public async verifyAccess(): Promise<void> {
    const start = this.now();
    const end = new Date(start.getTime() + 60_000);
    await this.queryBusy({ endUtc: end, startUtc: start }, "verify-access");
  }

  public getBusyIntervals(range: UtcInterval): Promise<UtcInterval[]> {
    if (
      Number.isNaN(range.startUtc.getTime()) ||
      Number.isNaN(range.endUtc.getTime()) ||
      range.endUtc <= range.startUtc
    ) {
      throw new AppError("FreeBusy range is invalid", ERROR_CODES.googleValidationFailed);
    }
    return this.queryBusy(range, "freebusy");
  }

  public async createEvent(input: CreateCalendarEventInput): Promise<CalendarEventResult> {
    validateEventInput(input);
    const eventId = stableEventId(input.requestId);
    const existing = await this.fetchEventOrNull(eventId, "event-create-precheck");
    if (existing !== null) {
      return existing;
    }

    const startedAt = this.logStarted("event-create", {
      googleEventId: eventId,
      requestId: input.requestId,
    });
    const requestBody: calendar_v3.Schema$Event = {
      attendees: [{ email: input.guestEmail }],
      conferenceData: {
        createRequest: {
          conferenceSolutionKey: { type: "hangoutsMeet" },
          requestId: `meet${input.requestId.toString(32)}`,
        },
      },
      ...(input.description === undefined ? {} : { description: input.description }),
      end: { dateTime: input.endUtc.toISOString(), timeZone: input.timeZone },
      id: eventId,
      reminders: { overrides: [{ method: "popup", minutes: 60 }], useDefault: false },
      start: { dateTime: input.startUtc.toISOString(), timeZone: input.timeZone },
      summary: input.subject,
    };

    try {
      const response = await executeGoogleOperation({
        logger: this.options.logger,
        operation: "event-create",
        task: () =>
          this.options.api.events.insert({
            calendarId: this.options.calendarId,
            conferenceDataVersion: 1,
            requestBody,
            sendUpdates: "all",
          }),
        waitBeforeRetry: this.options.waitBeforeRetry,
      });
      const result = mapEvent(response.data);
      this.logCompleted("event-create", startedAt, {
        googleEventId: result.eventId,
        meetStatus: result.meetStatus,
        requestId: input.requestId,
      });
      return result;
    } catch (error) {
      if (mapGoogleError(error).code === ERROR_CODES.googleConflict) {
        const racedEvent = await this.fetchEventOrNull(eventId, "event-create-conflict");
        if (racedEvent !== null) {
          return racedEvent;
        }
      }
      throw error;
    }
  }

  public getEvent(eventId: string): Promise<CalendarEventResult | null> {
    return this.fetchEventOrNull(eventId, "event-get");
  }

  public async cancelEvent(eventId: string): Promise<"already_absent" | "cancelled"> {
    const startedAt = this.logStarted("event-cancel", { googleEventId: eventId });
    try {
      await executeGoogleOperation({
        logger: this.options.logger,
        operation: "event-cancel",
        task: () =>
          this.options.api.events.delete({
            calendarId: this.options.calendarId,
            eventId,
            sendUpdates: "all",
          }),
        waitBeforeRetry: this.options.waitBeforeRetry,
      });
      this.logCompleted("event-cancel", startedAt, { googleEventId: eventId });
      return "cancelled";
    } catch (error) {
      if (mapGoogleError(error).code === ERROR_CODES.googleCalendarNotFound) {
        this.logCompleted("event-cancel", startedAt, {
          googleEventId: eventId,
          idempotentResult: "already_absent",
        });
        return "already_absent";
      }
      throw error;
    }
  }

  private async queryBusy(range: UtcInterval, operation: string): Promise<UtcInterval[]> {
    const startedAt = this.logStarted(operation, {
      rangeEndUtc: range.endUtc.toISOString(),
      rangeStartUtc: range.startUtc.toISOString(),
    });
    const response = await executeGoogleOperation({
      logger: this.options.logger,
      operation,
      task: () =>
        this.options.api.freebusy.query({
          requestBody: {
            items: [{ id: this.options.calendarId }],
            timeMax: range.endUtc.toISOString(),
            timeMin: range.startUtc.toISOString(),
            timeZone: "UTC",
          },
        }),
      waitBeforeRetry: this.options.waitBeforeRetry,
    });
    const calendar = response.data.calendars?.[this.options.calendarId];
    if (calendar === undefined) {
      throw new AppError("Test calendar was not found", ERROR_CODES.googleCalendarNotFound);
    }
    if ((calendar.errors?.length ?? 0) > 0) {
      const notFound = calendar.errors?.some((error) => error.reason === "notFound") ?? false;
      throw new AppError(
        notFound ? "Test calendar was not found" : "FreeBusy returned a calendar error",
        notFound ? ERROR_CODES.googleCalendarNotFound : ERROR_CODES.googleOperationFailed,
      );
    }

    const intervals = (calendar.busy ?? []).map((busy) => {
      const startUtc = new Date(busy.start ?? "");
      const endUtc = new Date(busy.end ?? "");
      if (
        Number.isNaN(startUtc.getTime()) ||
        Number.isNaN(endUtc.getTime()) ||
        endUtc <= startUtc
      ) {
        throw new AppError("FreeBusy response is invalid", ERROR_CODES.googleValidationFailed);
      }
      return { endUtc, startUtc };
    });
    this.logCompleted(operation, startedAt, { busyIntervalCount: intervals.length });
    return intervals;
  }

  private async fetchEventOrNull(
    eventId: string,
    operation: string,
  ): Promise<CalendarEventResult | null> {
    const startedAt = this.logStarted(operation, { googleEventId: eventId });
    try {
      const response = await executeGoogleOperation({
        logger: this.options.logger,
        operation,
        task: () =>
          this.options.api.events.get({
            calendarId: this.options.calendarId,
            eventId,
          }),
        waitBeforeRetry: this.options.waitBeforeRetry,
      });
      const result = mapEvent(response.data);
      this.logCompleted(operation, startedAt, {
        googleEventId: result.eventId,
        meetStatus: result.meetStatus,
      });
      return result;
    } catch (error) {
      if (mapGoogleError(error).code === ERROR_CODES.googleCalendarNotFound) {
        this.logCompleted(operation, startedAt, {
          googleEventId: eventId,
          idempotentResult: "not_found",
        });
        return null;
      }
      throw error;
    }
  }

  private logStarted(operation: string, fields: Record<string, unknown>): number {
    this.options.logger.info({
      calendarRef: this.calendarRef,
      event: "google.calendar.request.started",
      module: "google-calendar",
      operation,
      result: "started",
      ...fields,
    });
    return this.nowMilliseconds();
  }

  private logCompleted(
    operation: string,
    startedAt: number,
    fields: Record<string, unknown>,
  ): void {
    this.options.logger.info({
      calendarRef: this.calendarRef,
      durationMs: Math.max(0, this.nowMilliseconds() - startedAt),
      event: "google.calendar.request.completed",
      module: "google-calendar",
      operation,
      result: "success",
      ...fields,
    });
  }
}

export function createGoogleCalendarGateway(
  config: GoogleCalendarConfig,
  logger: AppLogger,
): CalendarGateway {
  const auth = createGoogleOAuthClient(config);
  configureGoogleRefreshToken(auth, config.refreshToken);
  const api = google.calendar({ auth, version: "v3" });
  return new GoogleCalendarGateway({ api, calendarId: config.calendarId, logger });
}
