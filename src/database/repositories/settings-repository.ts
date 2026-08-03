import type { Prisma, ScheduleSettings } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../observability/logger.js";
import { AppError, ERROR_CODES } from "../../shared/errors.js";
import type { DatabaseClient } from "../client.js";
import { executeDatabaseOperation } from "./support.js";

export interface ScheduleSettingsUpdate {
  approvalTtlHours?: number;
  bookingHorizonDays?: number;
  bufferAfterMinutes?: number;
  bufferBeforeMinutes?: number;
  dailyMeetingLimit?: number;
  minimumLeadMinutes?: number;
  slotStepMinutes?: number;
  timeZone?: string;
  workDays?: number[];
  workEndMinute?: number;
  workStartMinute?: number;
}

function validateSettings(input: ScheduleSettingsUpdate): void {
  if (
    input.workDays !== undefined &&
    (input.workDays.length === 0 ||
      new Set(input.workDays).size !== input.workDays.length ||
      input.workDays.some((day) => !Number.isInteger(day) || day < 1 || day > 7))
  ) {
    throw new AppError("Work days are invalid", ERROR_CODES.databaseConstraintViolation);
  }

  if (input.timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timeZone }).format();
    } catch {
      throw new AppError("Schedule time zone is invalid", ERROR_CODES.databaseConstraintViolation);
    }
  }
}

export class SettingsRepository {
  public constructor(
    private readonly client: DatabaseClient,
    private readonly logger: AppLogger,
  ) {}

  public getOrCreate(): Promise<ScheduleSettings> {
    return executeDatabaseOperation(this.logger, "database.settings.read.failed", () =>
      this.client.scheduleSettings.upsert({
        create: { id: 1 },
        update: {},
        where: { id: 1 },
      }),
    );
  }

  public update(input: ScheduleSettingsUpdate): Promise<ScheduleSettings> {
    validateSettings(input);
    const data: Prisma.ScheduleSettingsUpdateInput = {
      ...input,
      ...(input.workDays === undefined ? {} : { workDays: input.workDays }),
    };

    return executeDatabaseOperation(this.logger, "database.settings.update.failed", async () => {
      const settings = await this.client.scheduleSettings.update({ data, where: { id: 1 } });
      this.logger.info({
        event: "database.settings.updated",
        module: "database",
        result: "success",
        settingsId: settings.id,
      });
      return settings;
    });
  }
}
