-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "telegramId" TEXT NOT NULL CHECK (length("telegramId") BETWEEN 5 AND 20 AND "telegramId" NOT GLOB '*[^0-9]*'),
    "username" TEXT,
    "firstName" TEXT,
    "lastName" TEXT,
    "lastEmail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "MeetingRequest" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("status" IN ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'SLOT_CONFLICT', 'RESCHEDULED')),
    "startsAt" DATETIME NOT NULL,
    "endsAt" DATETIME NOT NULL,
    "timeZone" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL CHECK ("durationMinutes" > 0),
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "guestEmail" TEXT NOT NULL,
    "expiresAt" DATETIME,
    "statusChangedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rejectionReason" TEXT,
    "googleEventId" TEXT,
    "googleMeetUrl" TEXT,
    "reservationActive" BOOLEAN NOT NULL DEFAULT false CHECK ("reservationActive" IN (0, 1)),
    "rescheduledFromId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingRequest_time_range_check" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "MeetingRequest_pending_expiry_check" CHECK ("status" <> 'PENDING' OR "expiresAt" IS NOT NULL),
    CONSTRAINT "MeetingRequest_reservation_status_check" CHECK ("reservationActive" = 0 OR "status" = 'PENDING'),
    CONSTRAINT "MeetingRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "MeetingRequest_rescheduledFromId_fkey" FOREIGN KEY ("rescheduledFromId") REFERENCES "MeetingRequest" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ScheduleSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1 CHECK ("id" = 1),
    "timeZone" TEXT NOT NULL DEFAULT 'Asia/Yekaterinburg',
    "workDays" JSONB NOT NULL DEFAULT [1,2,3,4,5],
    "workStartMinute" INTEGER NOT NULL DEFAULT 600 CHECK ("workStartMinute" BETWEEN 0 AND 1439),
    "workEndMinute" INTEGER NOT NULL DEFAULT 1080 CHECK ("workEndMinute" BETWEEN 1 AND 1440),
    "minimumLeadMinutes" INTEGER NOT NULL DEFAULT 120 CHECK ("minimumLeadMinutes" >= 0),
    "bufferBeforeMinutes" INTEGER NOT NULL DEFAULT 0 CHECK ("bufferBeforeMinutes" >= 0),
    "bufferAfterMinutes" INTEGER NOT NULL DEFAULT 0 CHECK ("bufferAfterMinutes" >= 0),
    "dailyMeetingLimit" INTEGER NOT NULL DEFAULT 4 CHECK ("dailyMeetingLimit" > 0),
    "bookingHorizonDays" INTEGER NOT NULL DEFAULT 30 CHECK ("bookingHorizonDays" > 0),
    "approvalTtlHours" INTEGER NOT NULL DEFAULT 48 CHECK ("approvalTtlHours" > 0),
    "slotStepMinutes" INTEGER NOT NULL DEFAULT 30 CHECK ("slotStepMinutes" > 0),
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ScheduleSettings_work_range_check" CHECK ("workEndMinute" > "workStartMinute")
);

INSERT INTO "ScheduleSettings" ("id", "updatedAt") VALUES (1, CURRENT_TIMESTAMP);

-- CreateTable
CREATE TABLE "ScheduleException" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "localDate" TEXT NOT NULL CHECK ("localDate" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    "isUnavailable" BOOLEAN NOT NULL DEFAULT false CHECK ("isUnavailable" IN (0, 1)),
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "comment" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ScheduleException_range_check" CHECK (
        ("isUnavailable" = 1 AND "startMinute" IS NULL AND "endMinute" IS NULL)
        OR
        ("isUnavailable" = 0 AND "startMinute" BETWEEN 0 AND 1439 AND "endMinute" BETWEEN 1 AND 1440 AND "endMinute" > "startMinute")
    )
);

-- CreateTable
CREATE TABLE "BlacklistEntry" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" TEXT NOT NULL,
    "reason" TEXT,
    "blockedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unblockedAt" DATETIME,
    CONSTRAINT "BlacklistEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "level" TEXT NOT NULL DEFAULT 'INFO' CHECK ("level" IN ('INFO', 'WARN', 'ERROR')),
    "actionType" TEXT NOT NULL,
    "requestId" INTEGER,
    "correlationId" TEXT,
    "result" TEXT NOT NULL,
    "safeErrorCode" TEXT,
    "safeErrorMessage" TEXT,
    CONSTRAINT "AuditLog_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "MeetingRequest" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "User_telegramId_key" ON "User"("telegramId");
CREATE INDEX "User_lastActivityAt_idx" ON "User"("lastActivityAt");
CREATE UNIQUE INDEX "MeetingRequest_googleEventId_key" ON "MeetingRequest"("googleEventId");
CREATE UNIQUE INDEX "MeetingRequest_rescheduledFromId_key" ON "MeetingRequest"("rescheduledFromId");
CREATE INDEX "MeetingRequest_status_expiresAt_idx" ON "MeetingRequest"("status", "expiresAt");
CREATE INDEX "MeetingRequest_reservationActive_startsAt_endsAt_idx" ON "MeetingRequest"("reservationActive", "startsAt", "endsAt");
CREATE INDEX "MeetingRequest_userId_createdAt_idx" ON "MeetingRequest"("userId", "createdAt");
CREATE INDEX "ScheduleException_localDate_idx" ON "ScheduleException"("localDate");
CREATE UNIQUE INDEX "BlacklistEntry_userId_key" ON "BlacklistEntry"("userId");
CREATE INDEX "BlacklistEntry_unblockedAt_idx" ON "BlacklistEntry"("unblockedAt");
CREATE INDEX "AuditLog_occurredAt_idx" ON "AuditLog"("occurredAt");
CREATE INDEX "AuditLog_actionType_occurredAt_idx" ON "AuditLog"("actionType", "occurredAt");
CREATE INDEX "AuditLog_requestId_occurredAt_idx" ON "AuditLog"("requestId", "occurredAt");
