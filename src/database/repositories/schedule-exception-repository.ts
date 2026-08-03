import type { ScheduleException } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../observability/logger.js";
import { AppError, ERROR_CODES } from "../../shared/errors.js";
import type { DatabaseClient } from "../client.js";
import { executeDatabaseOperation } from "./support.js";

export type ScheduleExceptionInput =
  | {
      comment?: string;
      isUnavailable: true;
      localDate: string;
    }
  | {
      comment?: string;
      endMinute: number;
      isUnavailable: false;
      localDate: string;
      startMinute: number;
    };

function isValidLocalDate(localDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(localDate)) {
    return false;
  }

  const date = new Date(`${localDate}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(localDate);
}

function validateException(input: ScheduleExceptionInput): void {
  if (!isValidLocalDate(input.localDate)) {
    throw new AppError(
      "Schedule exception date is invalid",
      ERROR_CODES.databaseConstraintViolation,
    );
  }

  if (
    !input.isUnavailable &&
    (input.startMinute < 0 || input.endMinute > 1_440 || input.endMinute <= input.startMinute)
  ) {
    throw new AppError(
      "Schedule exception range is invalid",
      ERROR_CODES.databaseConstraintViolation,
    );
  }
}

export class ScheduleExceptionRepository {
  public constructor(
    private readonly client: DatabaseClient,
    private readonly logger: AppLogger,
  ) {}

  public create(input: ScheduleExceptionInput): Promise<ScheduleException> {
    validateException(input);
    return executeDatabaseOperation(this.logger, "database.exception.create.failed", async () => {
      const exception = await this.client.scheduleException.create({
        data: input.isUnavailable
          ? {
              comment: input.comment ?? null,
              isUnavailable: true,
              localDate: input.localDate,
            }
          : {
              comment: input.comment ?? null,
              endMinute: input.endMinute,
              isUnavailable: false,
              localDate: input.localDate,
              startMinute: input.startMinute,
            },
      });
      this.logger.info({
        event: "database.exception.created",
        exceptionId: exception.id,
        module: "database",
        result: "success",
      });
      return exception;
    });
  }

  public listForDate(localDate: string): Promise<ScheduleException[]> {
    if (!isValidLocalDate(localDate)) {
      throw new AppError(
        "Schedule exception date is invalid",
        ERROR_CODES.databaseConstraintViolation,
      );
    }

    return executeDatabaseOperation(this.logger, "database.exception.list.failed", () =>
      this.client.scheduleException.findMany({
        orderBy: [{ isUnavailable: "desc" }, { startMinute: "asc" }],
        where: { localDate },
      }),
    );
  }

  public delete(exceptionId: number): Promise<ScheduleException> {
    return executeDatabaseOperation(this.logger, "database.exception.delete.failed", () =>
      this.client.scheduleException.delete({ where: { id: exceptionId } }),
    );
  }
}
