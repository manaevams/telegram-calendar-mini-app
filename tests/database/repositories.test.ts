import { rm } from "node:fs/promises";
import path from "node:path";

import { createSqliteBackup, restoreSqliteBackup } from "../../src/database/file-storage.js";
import { createRepositories, type Repositories } from "../../src/database/repositories/index.js";
import { RequestStatus } from "../../src/generated/prisma/client.js";
import { AppError, ERROR_CODES } from "../../src/shared/errors.js";
import { createMemoryLogger } from "../helpers.js";
import { createMigratedTestDatabase, removeTestDatabase, type TestDatabase } from "./helpers.js";

const TEST_START = new Date("2027-02-01T08:00:00.000Z");
const TEST_END = new Date("2027-02-01T08:30:00.000Z");
const TEST_EXPIRY = new Date("2027-01-31T08:00:00.000Z");

describe.sequential("Prisma SQLite repositories", () => {
  let database: TestDatabase;
  let repositories: Repositories;
  const memory = createMemoryLogger();

  beforeAll(async () => {
    database = await createMigratedTestDatabase();
    repositories = createRepositories(database.client, memory.logger);
  }, 30_000);

  afterEach(async () => {
    await database.client.auditLog.deleteMany();
    await database.client.meetingRequest.deleteMany();
    await database.client.blacklistEntry.deleteMany();
    await database.client.scheduleException.deleteMany();
    await database.client.user.deleteMany();
    memory.lines.length = 0;
  });

  afterAll(async () => {
    await database.client.$disconnect();
    await removeTestDatabase(database.databasePath);
  });

  it("applies the first migration twice and creates the required defaults", async () => {
    expect(database.migrationOutputs[0]).toContain("successfully applied");
    expect(database.migrationOutputs[1]).toContain("No pending migrations");

    const settings = await repositories.settings.getOrCreate();
    expect(settings).toMatchObject({
      approvalTtlHours: 48,
      bookingHorizonDays: 30,
      dailyMeetingLimit: 4,
      minimumLeadMinutes: 120,
      slotStepMinutes: 30,
      timeZone: "Asia/Yekaterinburg",
      workEndMinute: 1_080,
      workStartMinute: 600,
    });
    expect(settings.workDays).toEqual([1, 2, 3, 4, 5]);

    await expect(
      database.client.$executeRawUnsafe(
        'UPDATE "ScheduleSettings" SET "dailyMeetingLimit" = 0 WHERE "id" = 1',
      ),
    ).rejects.toThrow();
  });

  it("performs CRUD for user, exception, blacklist and audit without PII in logs", async () => {
    const user = await repositories.users.upsertTelegramProfile({
      firstName: "Maria",
      telegramId: "500014902",
      username: "private_username",
    });
    await repositories.users.updateLastEmail(user.id, "private@example.test");

    const exception = await repositories.scheduleExceptions.create({
      comment: "private comment",
      endMinute: 900,
      isUnavailable: false,
      localDate: "2027-02-02",
      startMinute: 600,
    });
    expect(await repositories.scheduleExceptions.listForDate("2027-02-02")).toHaveLength(1);
    await repositories.scheduleExceptions.delete(exception.id);

    await repositories.blacklist.block(user.id, "private reason");
    expect(await repositories.blacklist.findActive(user.id)).not.toBeNull();
    await repositories.blacklist.unblock(user.id);
    expect(await repositories.blacklist.findActive(user.id)).toBeNull();

    const audit = await repositories.auditLogs.record({
      actionType: "request.failure",
      result: "failed",
      safeErrorMessage: "token 123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij_1234 was rejected",
    });
    expect(audit.safeErrorMessage).toContain("[REDACTED]");

    const logs = memory.lines.join("\n");
    expect(logs).not.toContain("500014902");
    expect(logs).not.toContain("private@example.test");
    expect(logs).not.toContain("private_username");
    expect(logs).not.toContain("private comment");
    expect(logs).not.toContain("private reason");
  });

  it("reserves non-overlapping slots and blocks concurrent overlap", async () => {
    const firstUser = await repositories.users.upsertTelegramProfile({ telegramId: "500014902" });
    const secondUser = await repositories.users.upsertTelegramProfile({ telegramId: "500014903" });
    const first = await repositories.requests.reservePending(
      {
        durationMinutes: 30,
        endsAt: TEST_END,
        guestEmail: "first@example.test",
        startsAt: TEST_START,
        subject: "Private first subject",
        timeZone: "Asia/Yekaterinburg",
        userId: firstUser.id,
      },
      TEST_EXPIRY,
    );

    await expect(
      repositories.requests.reservePending(
        {
          durationMinutes: 30,
          endsAt: new Date("2027-02-01T08:45:00.000Z"),
          guestEmail: "second@example.test",
          startsAt: new Date("2027-02-01T08:15:00.000Z"),
          subject: "Private overlapping subject",
          timeZone: "Asia/Yekaterinburg",
          userId: secondUser.id,
        },
        TEST_EXPIRY,
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.slotReservationConflict });

    const adjacent = await repositories.requests.reservePending(
      {
        durationMinutes: 30,
        endsAt: new Date("2027-02-01T09:00:00.000Z"),
        guestEmail: "second@example.test",
        startsAt: TEST_END,
        subject: "Private adjacent subject",
        timeZone: "Asia/Yekaterinburg",
        userId: secondUser.id,
      },
      TEST_EXPIRY,
    );
    expect(first.reservationActive).toBe(true);
    expect(adjacent.reservationActive).toBe(true);
  });

  it("allows only safe status transitions and enforces unique Google event IDs", async () => {
    const user = await repositories.users.upsertTelegramProfile({ telegramId: "500014902" });
    const request = await repositories.requests.reservePending(
      {
        durationMinutes: 30,
        endsAt: TEST_END,
        guestEmail: "private@example.test",
        startsAt: TEST_START,
        subject: "Private subject",
        timeZone: "Asia/Yekaterinburg",
        userId: user.id,
      },
      TEST_EXPIRY,
    );
    const approved = await repositories.requests.transitionStatus(
      request.id,
      RequestStatus.PENDING,
      RequestStatus.APPROVED,
      { googleEventId: "google-event-1" },
    );
    expect(approved.reservationActive).toBe(false);

    await expect(
      repositories.requests.transitionStatus(
        request.id,
        RequestStatus.PENDING,
        RequestStatus.REJECTED,
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.invalidStatusTransition });
    expect(() =>
      repositories.requests.transitionStatus(
        request.id,
        RequestStatus.REJECTED,
        RequestStatus.PENDING,
      ),
    ).toThrow(AppError);

    const second = await repositories.requests.reservePending(
      {
        durationMinutes: 30,
        endsAt: new Date("2027-02-01T09:00:00.000Z"),
        guestEmail: "private@example.test",
        startsAt: TEST_END,
        subject: "Another private subject",
        timeZone: "Asia/Yekaterinburg",
        userId: user.id,
      },
      TEST_EXPIRY,
    );
    await expect(
      repositories.requests.transitionStatus(
        second.id,
        RequestStatus.PENDING,
        RequestStatus.APPROVED,
        { googleEventId: "google-event-1" },
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.databaseConstraintViolation });
  });

  it("keeps data after reconnect and supports manual backup and restore", async () => {
    const user = await repositories.users.upsertTelegramProfile({ telegramId: "500014902" });
    const backupDirectory = path.resolve("data", "backups", `test-${user.id}`);

    await database.client.$disconnect();
    const backupPath = await createSqliteBackup(
      database.databaseUrl,
      backupDirectory,
      new Date("2027-02-01T00:00:00.000Z"),
    );
    await rm(database.databasePath, { force: true });
    await restoreSqliteBackup(database.databaseUrl, backupPath);
    await database.client.$connect();

    expect(await repositories.users.findByTelegramId("500014902")).toMatchObject({ id: user.id });
    await rm(backupDirectory, { force: true, recursive: true });
  });
});
