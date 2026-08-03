-- Prisma's generated SQLite default is parsed as an identifier by SQLite.
-- Normalize the singleton value after the initial row is created.
UPDATE "ScheduleSettings"
SET "workDays" = '[1,2,3,4,5]'
WHERE json_valid("workDays") = 0;
