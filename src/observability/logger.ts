import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";

import { APP_NAME, APP_VERSION } from "../app-info.js";

const REDACTED = "[REDACTED]";

const REDACTION_PATHS = [
  "authorization",
  "botToken",
  "clientSecret",
  "headers.authorization",
  "password",
  "refreshToken",
  "req.headers.authorization",
  "telegramBotToken",
  "token",
  "*.authorization",
  "*.botToken",
  "*.clientSecret",
  "*.password",
  "*.refreshToken",
  "*.telegramBotToken",
  "*.token",
];

export type AppLogger = Logger;

export function createLogger(level: string, destination?: DestinationStream): AppLogger {
  const options: LoggerOptions = {
    base: {
      service: APP_NAME,
      version: APP_VERSION,
    },
    formatters: {
      level: (label) => ({ level: label }),
    },
    level,
    redact: {
      censor: REDACTED,
      paths: REDACTION_PATHS,
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return destination === undefined ? pino(options) : pino(options, destination);
}
