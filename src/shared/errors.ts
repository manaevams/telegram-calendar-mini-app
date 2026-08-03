export const ERROR_CODES = {
  applicationStartFailed: "APPLICATION_START_FAILED",
  applicationStopFailed: "APPLICATION_STOP_FAILED",
  authorizationFailed: "AUTHORIZATION_FAILED",
  configurationInvalid: "CONFIGURATION_INVALID",
  databaseBackupFailed: "DATABASE_BACKUP_FAILED",
  databaseConnectionFailed: "DATABASE_CONNECTION_FAILED",
  databaseConstraintViolation: "DATABASE_CONSTRAINT_VIOLATION",
  databaseOperationFailed: "DATABASE_OPERATION_FAILED",
  databaseRestoreFailed: "DATABASE_RESTORE_FAILED",
  entityNotFound: "ENTITY_NOT_FOUND",
  googleAuthenticationFailed: "GOOGLE_AUTHENTICATION_FAILED",
  googleCalendarNotFound: "GOOGLE_CALENDAR_NOT_FOUND",
  googleConflict: "GOOGLE_CONFLICT",
  googleNetworkFailed: "GOOGLE_NETWORK_FAILED",
  googleOperationFailed: "GOOGLE_OPERATION_FAILED",
  googleRateLimited: "GOOGLE_RATE_LIMITED",
  googleValidationFailed: "GOOGLE_VALIDATION_FAILED",
  httpRequestFailed: "HTTP_REQUEST_FAILED",
  googleConfigurationInvalid: "GOOGLE_CONFIGURATION_INVALID",
  invalidDatabaseUrl: "INVALID_DATABASE_URL",
  idempotencyConflict: "IDEMPOTENCY_CONFLICT",
  invalidStatusTransition: "INVALID_STATUS_TRANSITION",
  routeNotFound: "ROUTE_NOT_FOUND",
  requestStateConflict: "REQUEST_STATE_CONFLICT",
  scheduleConfigurationInvalid: "SCHEDULE_CONFIGURATION_INVALID",
  scheduleInputInvalid: "SCHEDULE_INPUT_INVALID",
  slotReservationConflict: "SLOT_RESERVATION_CONFLICT",
  telegramHandlerFailed: "TELEGRAM_HANDLER_FAILED",
  telegramInitDataExpired: "TELEGRAM_INIT_DATA_EXPIRED",
  telegramInitDataInvalid: "TELEGRAM_INIT_DATA_INVALID",
  telegramInitDataRequired: "TELEGRAM_INIT_DATA_REQUIRED",
  telegramStartFailed: "TELEGRAM_START_FAILED",
  unexpectedError: "UNEXPECTED_ERROR",
  validationFailed: "VALIDATION_FAILED",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export class AppError extends Error {
  public readonly code: ErrorCode;

  public constructor(message: string, code: ErrorCode, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export interface SafeError {
  code: ErrorCode;
  message: string;
  name: string;
}

const SECRET_PATTERNS: ReadonlyArray<RegExp> = [
  /\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/gu,
  /\bBearer\s+[A-Za-z0-9._~-]+\b/giu,
  /\b(client_secret|refresh_token|bot_token|password)\s*[:=]\s*[^\s,;]+/giu,
];

export function sanitizeText(value: string): string {
  let sanitized = value;

  for (const pattern of SECRET_PATTERNS) {
    sanitized = sanitized.replace(pattern, "[REDACTED]");
  }

  return sanitized.slice(0, 500);
}

export function toSafeError(
  error: unknown,
  fallbackCode: ErrorCode = ERROR_CODES.unexpectedError,
): SafeError {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: sanitizeText(error.message),
      name: error.name,
    };
  }

  if (error instanceof Error) {
    return {
      code: fallbackCode,
      message: sanitizeText(error.message),
      name: error.name,
    };
  }

  return {
    code: fallbackCode,
    message: "Unexpected non-error value",
    name: "UnknownError",
  };
}
