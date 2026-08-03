import type { calendar_v3 } from "googleapis";

export interface GoogleCalendarApiPort {
  events: {
    delete(parameters: {
      calendarId: string;
      eventId: string;
      sendUpdates: "all";
    }): Promise<unknown>;
    get(parameters: {
      calendarId: string;
      eventId: string;
    }): Promise<{ data: calendar_v3.Schema$Event }>;
    insert(parameters: {
      calendarId: string;
      conferenceDataVersion: 1;
      requestBody: calendar_v3.Schema$Event;
      sendUpdates: "all";
    }): Promise<{ data: calendar_v3.Schema$Event }>;
  };
  freebusy: {
    query(parameters: {
      requestBody: calendar_v3.Schema$FreeBusyRequest;
    }): Promise<{ data: calendar_v3.Schema$FreeBusyResponse }>;
  };
}
