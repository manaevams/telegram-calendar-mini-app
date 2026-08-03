import { DateTime } from "luxon";

import { createGoogleCalendarGateway } from "../src/google/calendar-gateway.js";
import { loadGoogleCalendarConfig } from "../src/google/config.js";
import type { CalendarEventResult } from "../src/google/types.js";
import { createLogger } from "../src/observability/logger.js";
import { AppError, ERROR_CODES, toSafeError } from "../src/shared/errors.js";

const TIME_ZONE = "Asia/Yekaterinburg";
const SLOT_MINUTES = 30;
const logger = createLogger(process.env["LOG_LEVEL"] ?? "info");
const config = loadGoogleCalendarConfig();
const guestEmail = process.env["GOOGLE_DEMO_GUEST_EMAIL"]?.trim() ?? "";

if (!guestEmail.includes("@")) {
  throw new AppError("Demo guest e-mail is missing", ERROR_CODES.googleConfigurationInvalid);
}

const calendar = createGoogleCalendarGateway(config, logger);

function overlaps(
  startUtc: Date,
  endUtc: Date,
  busy: ReadonlyArray<{ startUtc: Date; endUtc: Date }>,
): boolean {
  return busy.some((interval) => startUtc < interval.endUtc && interval.startUtc < endUtc);
}

function findFreeSlots(
  rangeStart: DateTime,
  busy: ReadonlyArray<{ startUtc: Date; endUtc: Date }>,
  count: number,
): DateTime[] {
  const slots: DateTime[] = [];
  for (let dayOffset = 0; dayOffset < 14 && slots.length < count; dayOffset += 1) {
    const day = rangeStart.plus({ days: dayOffset }).startOf("day");
    if (day.weekday > 5) continue;

    for (let hour = 10; hour < 18 && slots.length < count; hour += 1) {
      for (const minute of [0, 30]) {
        const start = day.set({ hour, minute });
        const end = start.plus({ minutes: SLOT_MINUTES });
        if (end.hour > 18 || (end.hour === 18 && end.minute > 0)) continue;
        if (!overlaps(start.toUTC().toJSDate(), end.toUTC().toJSDate(), busy)) {
          slots.push(start);
          if (slots.length === count) break;
        }
      }
    }
  }
  return slots;
}

async function waitForMeet(
  eventId: string,
  initial: CalendarEventResult,
): Promise<CalendarEventResult> {
  let event = initial;
  for (let attempt = 0; attempt < 5 && event.meetStatus === "PENDING"; attempt += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    event = (await calendar.getEvent(eventId)) ?? event;
  }
  return event;
}

async function run(): Promise<void> {
  await calendar.verifyAccess();

  const firstBookableDay = DateTime.now().setZone(TIME_ZONE).plus({ days: 1 }).startOf("day");
  const rangeEnd = firstBookableDay.plus({ days: 14 });
  const initialBusy = await calendar.getBusyIntervals({
    startUtc: firstBookableDay.toUTC().toJSDate(),
    endUtc: rangeEnd.toUTC().toJSDate(),
  });
  const [demoStart, cancellationStart] = findFreeSlots(firstBookableDay, initialBusy, 2);
  if (demoStart === undefined || cancellationStart === undefined) {
    throw new AppError("No two demo slots are available", ERROR_CODES.googleConflict);
  }

  const demoInput = {
    description: [
      "Демонстрация учебного проекта «Агент по календарю».",
      "",
      "Автоматически выполнено:",
      "• проверена занятость календаря;",
      "• выбран свободный слот;",
      "• добавлен гость;",
      "• создана Google Meet-ссылка;",
      "• установлено напоминание за 1 час.",
      "",
      "Telegram: @testcalendar626_bot",
      "Заявка: #DEMO-001",
      `Часовой пояс: ${TIME_ZONE} (МСК+2)`,
    ].join("\n"),
    startUtc: demoStart.toUTC().toJSDate(),
    endUtc: demoStart.plus({ minutes: SLOT_MINUTES }).toUTC().toJSDate(),
    guestEmail,
    requestId: 2_026_080_300_1,
    subject: "✨ Демо-встреча — Агент по календарю",
    timeZone: TIME_ZONE,
  };
  const createdDemo = await calendar.createEvent(demoInput);
  const idempotentDemo = await calendar.createEvent(demoInput);
  if (createdDemo.eventId !== idempotentDemo.eventId) {
    throw new AppError("Idempotent event creation failed", ERROR_CODES.googleConflict);
  }
  const demo = await waitForMeet(createdDemo.eventId, createdDemo);

  const cancellationEvent = await calendar.createEvent({
    description: "Временное событие для проверки безопасной повторной отмены.",
    startUtc: cancellationStart.toUTC().toJSDate(),
    endUtc: cancellationStart.plus({ minutes: SLOT_MINUTES }).toUTC().toJSDate(),
    guestEmail,
    requestId: Math.floor(Date.now() / 1000),
    subject: "Техническая проверка отмены — Агент по календарю",
    timeZone: TIME_ZONE,
  });
  const fetchedCancellationEvent = await calendar.getEvent(cancellationEvent.eventId);
  if (fetchedCancellationEvent === null) {
    throw new AppError(
      "Created cancellation event was not found",
      ERROR_CODES.googleOperationFailed,
    );
  }
  const firstCancellation = await calendar.cancelEvent(cancellationEvent.eventId);
  const repeatedCancellation = await calendar.cancelEvent(cancellationEvent.eventId);

  const finalBusy = await calendar.getBusyIntervals({
    startUtc: demo.startUtc,
    endUtc: demo.endUtc,
  });
  if (finalBusy.length === 0) {
    throw new AppError(
      "Created demo event is absent from FreeBusy",
      ERROR_CODES.googleOperationFailed,
    );
  }

  process.stdout.write(
    `${JSON.stringify({
      access: "ok",
      cancellation: [firstCancellation, repeatedCancellation],
      demoEventId: demo.eventId,
      endLocal: demoStart.plus({ minutes: SLOT_MINUTES }).toFormat("dd.LL.yyyy HH:mm"),
      freeBusy: "ok",
      idempotency: "ok",
      meetStatus: demo.meetStatus,
      meetUrl: demo.meetUrl ?? null,
      startLocal: demoStart.toFormat("dd.LL.yyyy HH:mm"),
      timeZone: TIME_ZONE,
    })}\n`,
  );
}

try {
  await run();
} catch (error) {
  logger.error({ error: toSafeError(error), event: "google.demo.failed", result: "failed" });
  process.exitCode = 1;
}
