import { AuditLevel, type AuditLog } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../observability/logger.js";
import { sanitizeText } from "../../shared/errors.js";
import type { DatabaseClient } from "../client.js";
import { executeDatabaseOperation } from "./support.js";

export interface AuditLogInput {
  actionType: string;
  correlationId?: string;
  level?: AuditLevel;
  requestId?: number;
  result: string;
  safeErrorCode?: string;
  safeErrorMessage?: string;
}

export class AuditLogRepository {
  public constructor(
    private readonly client: DatabaseClient,
    private readonly logger: AppLogger,
  ) {}

  public record(input: AuditLogInput): Promise<AuditLog> {
    return executeDatabaseOperation(this.logger, "database.audit.create.failed", () =>
      this.client.auditLog.create({
        data: {
          actionType: sanitizeText(input.actionType),
          correlationId: input.correlationId ?? null,
          level: input.level ?? AuditLevel.INFO,
          requestId: input.requestId ?? null,
          result: sanitizeText(input.result),
          safeErrorCode:
            input.safeErrorCode === undefined ? null : sanitizeText(input.safeErrorCode),
          safeErrorMessage:
            input.safeErrorMessage === undefined ? null : sanitizeText(input.safeErrorMessage),
        },
      }),
    );
  }
}
