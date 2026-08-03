import type { AppLogger } from "../observability/logger.js";
import { AppError, ERROR_CODES, toSafeError } from "../shared/errors.js";

function getStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }

  if ("response" in error && typeof error.response === "object" && error.response !== null) {
    const response = error.response as { status?: unknown };
    if (typeof response.status === "number") {
      return response.status;
    }
  }

  if ("code" in error && typeof error.code === "number") {
    return error.code;
  }

  return undefined;
}

function getReason(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("response" in error)) {
    return undefined;
  }

  const response = error.response as {
    data?: { error?: { errors?: Array<{ reason?: unknown }> } };
  };
  const reason = response.data?.error?.errors?.[0]?.reason;
  return typeof reason === "string" ? reason : undefined;
}

export function mapGoogleError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const status = getStatus(error);
  const reason = getReason(error);
  if (
    status === 429 ||
    ["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded"].includes(reason ?? "")
  ) {
    return new AppError("Google API rate limit reached", ERROR_CODES.googleRateLimited, {
      cause: error,
    });
  }
  if (status === 401 || status === 403) {
    return new AppError("Google authorization is invalid", ERROR_CODES.googleAuthenticationFailed, {
      cause: error,
    });
  }
  if (status === 404 || status === 410) {
    return new AppError(
      "Google calendar resource was not found",
      ERROR_CODES.googleCalendarNotFound,
      {
        cause: error,
      },
    );
  }
  if (status === 409) {
    return new AppError("Google calendar operation conflicts", ERROR_CODES.googleConflict, {
      cause: error,
    });
  }
  if (status === 400 || status === 422) {
    return new AppError("Google calendar request is invalid", ERROR_CODES.googleValidationFailed, {
      cause: error,
    });
  }
  if (status === undefined || status >= 500) {
    return new AppError(
      "Google Calendar is temporarily unavailable",
      ERROR_CODES.googleNetworkFailed,
      {
        cause: error,
      },
    );
  }
  return new AppError("Google Calendar operation failed", ERROR_CODES.googleOperationFailed, {
    cause: error,
  });
}

export interface ExecuteGoogleOperationOptions<T> {
  logger: AppLogger;
  operation: string;
  task: () => Promise<T>;
  waitBeforeRetry?: (() => Promise<void>) | undefined;
}

export async function executeGoogleOperation<T>(
  options: ExecuteGoogleOperationOptions<T>,
): Promise<T> {
  const waitBeforeRetry =
    options.waitBeforeRetry ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 250)));

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      return await options.task();
    } catch (error) {
      const mappedError = mapGoogleError(error);
      const retryable =
        mappedError.code === ERROR_CODES.googleNetworkFailed ||
        mappedError.code === ERROR_CODES.googleRateLimited;

      if (retryable && attempt === 1) {
        options.logger.warn({
          attempt,
          error: toSafeError(mappedError),
          event: "google.calendar.request.retrying",
          module: "google-calendar",
          operation: options.operation,
          result: "retrying",
        });
        await waitBeforeRetry();
        continue;
      }

      options.logger.error({
        attempt,
        error: toSafeError(mappedError),
        event: "google.calendar.request.failed",
        module: "google-calendar",
        operation: options.operation,
        result: "failed",
      });
      throw mappedError;
    }
  }

  throw new AppError("Google Calendar operation failed", ERROR_CODES.googleOperationFailed);
}
