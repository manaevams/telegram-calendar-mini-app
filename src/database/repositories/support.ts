import type { AppLogger } from "../../observability/logger.js";
import { AppError, ERROR_CODES, toSafeError } from "../../shared/errors.js";

function isPrismaErrorWithCode(error: unknown): error is { code: string } {
  return (
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
  );
}

export function mapDatabaseError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (isPrismaErrorWithCode(error) && ["P2002", "P2003", "P2004"].includes(error.code)) {
    return new AppError(
      "Database constraint was violated",
      ERROR_CODES.databaseConstraintViolation,
      { cause: error },
    );
  }

  return new AppError("Database operation failed", ERROR_CODES.databaseOperationFailed, {
    cause: error,
  });
}

export async function executeDatabaseOperation<T>(
  logger: AppLogger,
  event: string,
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const mappedError = mapDatabaseError(error);
    logger.error({
      error: toSafeError(mappedError, ERROR_CODES.databaseOperationFailed),
      event,
      module: "database",
      result: "failed",
    });
    throw mappedError;
  }
}
