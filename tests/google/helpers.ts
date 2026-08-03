import type { calendar_v3 } from "googleapis";

import type { GoogleCalendarApiPort } from "../../src/google/api-port.js";

export interface FakeGoogleCalendarApi {
  api: GoogleCalendarApiPort;
  deleteEvent: ReturnType<typeof vi.fn<GoogleCalendarApiPort["events"]["delete"]>>;
  getEvent: ReturnType<typeof vi.fn<GoogleCalendarApiPort["events"]["get"]>>;
  insertEvent: ReturnType<typeof vi.fn<GoogleCalendarApiPort["events"]["insert"]>>;
  queryFreeBusy: ReturnType<typeof vi.fn<GoogleCalendarApiPort["freebusy"]["query"]>>;
}

export function createFakeGoogleCalendarApi(): FakeGoogleCalendarApi {
  const deleteEvent = vi.fn<GoogleCalendarApiPort["events"]["delete"]>();
  const getEvent = vi.fn<GoogleCalendarApiPort["events"]["get"]>();
  const insertEvent = vi.fn<GoogleCalendarApiPort["events"]["insert"]>();
  const queryFreeBusy = vi.fn<GoogleCalendarApiPort["freebusy"]["query"]>();
  return {
    api: {
      events: { delete: deleteEvent, get: getEvent, insert: insertEvent },
      freebusy: { query: queryFreeBusy },
    },
    deleteEvent,
    getEvent,
    insertEvent,
    queryFreeBusy,
  };
}

export function fakeGoogleError(status: number, reason?: string): unknown {
  return {
    response: {
      data: {
        error: {
          errors: reason === undefined ? [] : [{ reason }],
        },
      },
      status,
    },
  };
}

export function calendarEvent(
  overrides: Partial<calendar_v3.Schema$Event> = {},
): calendar_v3.Schema$Event {
  return {
    conferenceData: { createRequest: { status: { statusCode: "success" } } },
    end: { dateTime: "2027-02-01T09:00:00.000Z" },
    hangoutLink: "https://meet.google.com/test-meet",
    id: "calendarbot7",
    start: { dateTime: "2027-02-01T08:30:00.000Z" },
    status: "confirmed",
    ...overrides,
  };
}
