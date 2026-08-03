import { GoogleCalendarGateway } from "../../src/google/calendar-gateway.js";
import { ERROR_CODES } from "../../src/shared/errors.js";
import { createMemoryLogger, createSilentLogger } from "../helpers.js";
import { calendarEvent, createFakeGoogleCalendarApi, fakeGoogleError } from "./helpers.js";

const CALENDAR_ID = "private-test-calendar@example.test";
const CREATE_INPUT = {
  description: "Private description",
  endUtc: new Date("2027-02-01T09:00:00.000Z"),
  guestEmail: "private-guest@example.test",
  requestId: 7,
  startUtc: new Date("2027-02-01T08:30:00.000Z"),
  subject: "Private subject",
  timeZone: "Asia/Yekaterinburg",
};

function gateway(
  fake: ReturnType<typeof createFakeGoogleCalendarApi>,
  logger = createSilentLogger(),
  waitBeforeRetry: () => Promise<void> = () => Promise.resolve(),
): GoogleCalendarGateway {
  return new GoogleCalendarGateway({
    api: fake.api,
    calendarId: CALENDAR_ID,
    logger,
    now: () => new Date("2027-02-01T00:00:00.000Z"),
    nowMilliseconds: (() => {
      let value = 0;
      return () => (value += 5);
    })(),
    waitBeforeRetry,
  });
}

describe("GoogleCalendarGateway", () => {
  it("returns only FreeBusy UTC intervals and verifies access", async () => {
    const fake = createFakeGoogleCalendarApi();
    fake.queryFreeBusy.mockResolvedValue({
      data: {
        calendars: {
          [CALENDAR_ID]: {
            busy: [{ end: "2027-02-01T09:00:00.000Z", start: "2027-02-01T08:30:00.000Z" }],
          },
        },
      },
    });
    const calendar = gateway(fake);

    await expect(
      calendar.getBusyIntervals({
        endUtc: new Date("2027-02-02T00:00:00.000Z"),
        startUtc: new Date("2027-02-01T00:00:00.000Z"),
      }),
    ).resolves.toEqual([
      {
        endUtc: new Date("2027-02-01T09:00:00.000Z"),
        startUtc: new Date("2027-02-01T08:30:00.000Z"),
      },
    ]);
    await expect(calendar.verifyAccess()).resolves.toBeUndefined();
    expect(fake.queryFreeBusy).toHaveBeenCalledTimes(2);
    expect(fake.queryFreeBusy.mock.calls[0]?.[0].requestBody).toMatchObject({
      items: [{ id: CALENDAR_ID }],
      timeZone: "UTC",
    });
  });

  it("creates an event with a stable ID, guest, Meet and one-hour reminder", async () => {
    const fake = createFakeGoogleCalendarApi();
    fake.getEvent.mockRejectedValue(fakeGoogleError(404));
    fake.insertEvent.mockResolvedValue({ data: calendarEvent() });

    const result = await gateway(fake).createEvent(CREATE_INPUT);

    expect(result).toMatchObject({
      eventId: "calendarbot7",
      meetStatus: "SUCCESS",
      meetUrl: "https://meet.google.com/test-meet",
      status: "confirmed",
    });
    expect(fake.insertEvent).toHaveBeenCalledOnce();
    const parameters = fake.insertEvent.mock.calls[0]?.[0];
    expect(parameters).toMatchObject({
      calendarId: CALENDAR_ID,
      conferenceDataVersion: 1,
      requestBody: {
        attendees: [{ email: "private-guest@example.test" }],
        conferenceData: {
          createRequest: {
            conferenceSolutionKey: { type: "hangoutsMeet" },
            requestId: "meet7",
          },
        },
        id: "calendarbot7",
        reminders: { overrides: [{ method: "popup", minutes: 60 }], useDefault: false },
      },
      sendUpdates: "all",
    });
  });

  it("returns an existing event without creating a duplicate", async () => {
    const fake = createFakeGoogleCalendarApi();
    fake.getEvent.mockResolvedValue({ data: calendarEvent() });

    await expect(gateway(fake).createEvent(CREATE_INPUT)).resolves.toMatchObject({
      eventId: "calendarbot7",
    });
    expect(fake.insertEvent).not.toHaveBeenCalled();
  });

  it("recovers an event created by a competing idempotent request", async () => {
    const fake = createFakeGoogleCalendarApi();
    fake.getEvent
      .mockRejectedValueOnce(fakeGoogleError(404))
      .mockResolvedValueOnce({ data: calendarEvent() });
    fake.insertEvent.mockRejectedValue(fakeGoogleError(409));

    await expect(gateway(fake).createEvent(CREATE_INPUT)).resolves.toMatchObject({
      eventId: "calendarbot7",
    });
    expect(fake.insertEvent).toHaveBeenCalledOnce();
    expect(fake.getEvent).toHaveBeenCalledTimes(2);
  });

  it("returns pending Meet state when Google has not finished conference creation", async () => {
    const fake = createFakeGoogleCalendarApi();
    fake.getEvent.mockResolvedValue({
      data: calendarEvent({
        conferenceData: { createRequest: { status: { statusCode: "pending" } } },
        hangoutLink: null,
      }),
    });

    await expect(gateway(fake).getEvent("calendarbot7")).resolves.toMatchObject({
      meetStatus: "PENDING",
    });
  });

  it("makes cancellation safely repeatable", async () => {
    const fake = createFakeGoogleCalendarApi();
    fake.deleteEvent.mockResolvedValueOnce({}).mockRejectedValueOnce(fakeGoogleError(404));
    const calendar = gateway(fake);

    await expect(calendar.cancelEvent("calendarbot7")).resolves.toBe("cancelled");
    await expect(calendar.cancelEvent("calendarbot7")).resolves.toBe("already_absent");
  });

  it("retries a temporary failure once and classifies final errors", async () => {
    const fake = createFakeGoogleCalendarApi();
    const waitBeforeRetry = vi.fn(() => Promise.resolve());
    fake.queryFreeBusy
      .mockRejectedValueOnce(fakeGoogleError(503))
      .mockResolvedValueOnce({ data: { calendars: { [CALENDAR_ID]: { busy: [] } } } });
    const calendar = gateway(fake, createSilentLogger(), waitBeforeRetry);

    await expect(
      calendar.getBusyIntervals({
        endUtc: new Date("2027-02-02T00:00:00.000Z"),
        startUtc: new Date("2027-02-01T00:00:00.000Z"),
      }),
    ).resolves.toEqual([]);
    expect(waitBeforeRetry).toHaveBeenCalledOnce();

    fake.queryFreeBusy.mockReset();
    fake.queryFreeBusy.mockRejectedValue(fakeGoogleError(401));
    await expect(
      calendar.getBusyIntervals({
        endUtc: new Date("2027-02-02T00:00:00.000Z"),
        startUtc: new Date("2027-02-01T00:00:00.000Z"),
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.googleAuthenticationFailed });
  });

  it("does not log calendar ID, guest, event content or raw API errors", async () => {
    const fake = createFakeGoogleCalendarApi();
    const memory = createMemoryLogger();
    fake.getEvent.mockRejectedValue(fakeGoogleError(404));
    fake.insertEvent.mockResolvedValue({ data: calendarEvent() });

    await gateway(fake, memory.logger).createEvent(CREATE_INPUT);
    const logs = memory.lines.join("\n");
    expect(logs).toContain('"calendarRef"');
    expect(logs).toContain('"googleEventId":"calendarbot7"');
    expect(logs).not.toContain(CALENDAR_ID);
    expect(logs).not.toContain(CREATE_INPUT.guestEmail);
    expect(logs).not.toContain(CREATE_INPUT.subject);
    expect(logs).not.toContain(CREATE_INPUT.description);
  });
});
