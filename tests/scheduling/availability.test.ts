import { calculateAvailability } from "../../src/scheduling/availability.js";
import type {
  AvailabilityInput,
  MeetingDurationMinutes,
  ScheduleRules,
  UtcInterval,
} from "../../src/scheduling/types.js";
import { createMemoryLogger } from "../helpers.js";

const DEFAULT_RULES: ScheduleRules = {
  bookingHorizonDays: 30,
  bufferAfterMinutes: 0,
  bufferBeforeMinutes: 0,
  dailyMeetingLimit: 4,
  minimumLeadMinutes: 120,
  slotStepMinutes: 30,
  timeZone: "Asia/Yekaterinburg",
  workDays: [1, 2, 3, 4, 5],
  workEndMinute: 1_080,
  workStartMinute: 600,
};

function interval(startUtc: string, endUtc: string): UtcInterval {
  return { endUtc: new Date(endUtc), startUtc: new Date(startUtc) };
}

function input(
  overrides: Partial<AvailabilityInput> = {},
  ruleOverrides: Partial<ScheduleRules> = {},
): AvailabilityInput {
  return {
    busyIntervals: [],
    durationMinutes: 30,
    exceptions: [],
    localDate: "2026-08-03",
    localMeetings: [],
    nowUtc: new Date("2026-08-02T00:00:00.000Z"),
    rules: { ...DEFAULT_RULES, ...ruleOverrides },
    ...overrides,
  };
}

describe("calculateAvailability", () => {
  it.each([
    [15, 16],
    [30, 16],
    [45, 15],
    [60, 15],
    [90, 14],
  ] satisfies Array<[MeetingDurationMinutes, number]>)(
    "generates the 30-minute grid for a %i-minute meeting",
    (durationMinutes, expectedCount) => {
      const result = calculateAvailability(input({ durationMinutes }));

      expect(result.reason).toBeUndefined();
      expect(result.slots).toHaveLength(expectedCount);
      expect(result.slots[0]).toMatchObject({
        localStartTime: "10:00",
        timeZone: "Asia/Yekaterinburg",
        timeZoneLabel: "Asia/Yekaterinburg (МСК+2)",
      });
      expect(result.slots.at(-1)?.localStartTime).toBe(
        durationMinutes <= 30 ? "17:30" : durationMinutes <= 60 ? "17:00" : "16:30",
      );
      expect(result.slots[0]?.startUtc.toISOString()).toBe("2026-08-03T05:00:00.000Z");
    },
  );

  it("includes an exact end boundary and rejects a meeting that exceeds it", () => {
    const thirtyMinutes = calculateAvailability(input({ durationMinutes: 30 }));
    const fortyFiveMinutes = calculateAvailability(input({ durationMinutes: 45 }));

    expect(thirtyMinutes.slots.map((slot) => slot.localStartTime)).toContain("17:30");
    expect(fortyFiveMinutes.slots.map((slot) => slot.localStartTime)).not.toContain("17:30");
  });

  it("uses half-open interval boundaries for external busy time", () => {
    const result = calculateAvailability(
      input({
        busyIntervals: [interval("2026-08-03T05:30:00.000Z", "2026-08-03T06:00:00.000Z")],
      }),
    );
    const starts = result.slots.map((slot) => slot.localStartTime);

    expect(starts).toContain("10:00");
    expect(starts).not.toContain("10:30");
    expect(starts).toContain("11:00");
  });

  it("applies independent buffers before and after a candidate", () => {
    const busyAfter = [interval("2026-08-03T06:00:00.000Z", "2026-08-03T06:15:00.000Z")];
    const noBuffer = calculateAvailability(input({ busyIntervals: busyAfter }));
    const afterBuffer = calculateAvailability(
      input({ busyIntervals: busyAfter }, { bufferAfterMinutes: 15 }),
    );
    const beforeBuffer = calculateAvailability(
      input(
        {
          busyIntervals: [interval("2026-08-03T05:00:00.000Z", "2026-08-03T05:30:00.000Z")],
        },
        { bufferBeforeMinutes: 15 },
      ),
    );

    expect(noBuffer.slots.map((slot) => slot.localStartTime)).toContain("10:30");
    expect(afterBuffer.slots.map((slot) => slot.localStartTime)).not.toContain("10:30");
    expect(beforeBuffer.slots.map((slot) => slot.localStartTime)).not.toContain("10:30");
  });

  it("handles a closed day and a closed interval", () => {
    const closedDay = calculateAvailability(
      input({ exceptions: [{ isUnavailable: true, localDate: "2026-08-03" }] }),
    );
    const closedInterval = calculateAvailability(
      input({
        exceptions: [
          {
            endMinute: 780,
            isUnavailable: false,
            localDate: "2026-08-03",
            startMinute: 720,
          },
        ],
      }),
    );
    const starts = closedInterval.slots.map((slot) => slot.localStartTime);

    expect(closedDay).toEqual({ reason: "CLOSED_DATE", slots: [] });
    expect(starts).toContain("11:30");
    expect(starts).not.toContain("12:00");
    expect(starts).not.toContain("12:30");
    expect(starts).toContain("13:00");
  });

  it("enforces lead time and the booking horizon", () => {
    const leadTime = calculateAvailability(input({ nowUtc: new Date("2026-08-03T05:15:00.000Z") }));
    const outsideHorizon = calculateAvailability(input({ localDate: "2026-09-02" }));

    expect(leadTime.slots[0]?.localStartTime).toBe("12:30");
    expect(outsideHorizon).toEqual({ reason: "OUTSIDE_BOOKING_HORIZON", slots: [] });
  });

  it("counts approved and active pending meetings but ignores an expired reserve", () => {
    const expiredReserve = calculateAvailability(
      input(
        {
          localMeetings: [
            {
              ...interval("2026-08-03T05:00:00.000Z", "2026-08-03T05:30:00.000Z"),
              expiresAtUtc: new Date("2026-08-01T00:00:00.000Z"),
              status: "PENDING",
            },
          ],
        },
        { dailyMeetingLimit: 1 },
      ),
    );
    const approvedLimit = calculateAvailability(
      input(
        {
          localMeetings: [
            {
              ...interval("2026-08-03T05:00:00.000Z", "2026-08-03T05:30:00.000Z"),
              status: "APPROVED",
            },
          ],
        },
        { dailyMeetingLimit: 1 },
      ),
    );

    expect(expiredReserve.slots.map((slot) => slot.localStartTime)).toContain("10:00");
    expect(approvedLimit).toEqual({ reason: "DAILY_LIMIT_REACHED", slots: [] });
  });

  it("blocks an active pending local reservation and releases it after expiry", () => {
    const reservation = {
      ...interval("2026-08-03T05:00:00.000Z", "2026-08-03T05:30:00.000Z"),
      expiresAtUtc: new Date("2026-08-04T00:00:00.000Z"),
      status: "PENDING" as const,
    };
    const active = calculateAvailability(input({ localMeetings: [reservation] }));
    const expired = calculateAvailability(
      input({
        localMeetings: [{ ...reservation, expiresAtUtc: new Date("2026-08-01T00:00:00.000Z") }],
      }),
    );

    expect(active.slots.map((slot) => slot.localStartTime)).not.toContain("10:00");
    expect(active.slots.map((slot) => slot.localStartTime)).toContain("10:30");
    expect(expired.slots.map((slot) => slot.localStartTime)).toContain("10:00");
  });

  it("rejects a non-working day and a meeting crossing midnight", () => {
    const weekend = calculateAvailability(input({ localDate: "2026-08-02" }));
    const crossesMidnight = calculateAvailability(
      input(
        { durationMinutes: 90, localDate: "2026-08-03" },
        { workEndMinute: 1_440, workStartMinute: 1_380 },
      ),
    );

    expect(weekend.reason).toBe("NON_WORKING_DAY");
    expect(crossesMidnight).toEqual({ reason: "NO_MATCHING_SLOTS", slots: [] });
  });

  it("skips nonexistent local times during a daylight-saving transition", () => {
    const result = calculateAvailability(
      input(
        {
          durationMinutes: 30,
          localDate: "2027-03-28",
          nowUtc: new Date("2027-03-27T00:00:00.000Z"),
        },
        {
          bookingHorizonDays: 2,
          minimumLeadMinutes: 0,
          timeZone: "Europe/Berlin",
          workDays: [7],
          workEndMinute: 240,
          workStartMinute: 60,
        },
      ),
    );

    expect(result.slots.map((slot) => slot.localStartTime)).toEqual([
      "01:00",
      "01:30",
      "03:00",
      "03:30",
    ]);
    expect(new Set(result.slots.map((slot) => slot.startUtc.toISOString())).size).toBe(4);
  });

  it("is deterministic and never returns a slot overlapping generated busy intervals", () => {
    let state = 17;
    const random = (): number => {
      state = (state * 48_271) % 2_147_483_647;
      return state / 2_147_483_647;
    };
    const busyIntervals = Array.from({ length: 25 }, () => {
      const startMinute = Math.floor(random() * 16) * 30;
      const duration = random() > 0.5 ? 30 : 60;
      const start = new Date("2026-08-03T05:00:00.000Z");
      start.setUTCMinutes(start.getUTCMinutes() + startMinute);
      const end = new Date(start);
      end.setUTCMinutes(end.getUTCMinutes() + duration);
      return { endUtc: end, startUtc: start };
    });
    const first = calculateAvailability(input({ busyIntervals }));
    const second = calculateAvailability(input({ busyIntervals }));

    expect(second).toEqual(first);
    for (const slot of first.slots) {
      expect(
        busyIntervals.some((busy) => slot.startUtc < busy.endUtc && slot.endUtc > busy.startUtc),
      ).toBe(false);
    }
  });

  it("logs only aggregate calculation data", () => {
    const memory = createMemoryLogger();
    const busyWithPrivateMetadata = {
      ...interval("2026-08-03T05:30:00.000Z", "2026-08-03T06:00:00.000Z"),
      privateTitle: "Secret customer meeting",
    };

    calculateAvailability(
      input({
        busyIntervals: [busyWithPrivateMetadata],
        correlationId: "test-correlation",
        logger: memory.logger,
      }),
    );

    const logs = memory.lines.join("\n");
    expect(logs).toContain('"busyIntervalCount":1');
    expect(logs).toContain('"correlationId":"test-correlation"');
    expect(logs).not.toContain("Secret customer meeting");
  });
});
