import { z } from "zod";

import { AppError, ERROR_CODES } from "../shared/errors.js";

const telegramTokenPattern = /^\d{6,12}:[A-Za-z0-9_-]{30,}$/u;
const telegramIdPattern = /^[1-9]\d{4,19}$/u;

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("ru-RU", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

const configSchema = z.object({
  APP_TIMEZONE: z
    .string()
    .trim()
    .min(1)
    .refine(isValidTimeZone, "Invalid IANA time zone")
    .default("Asia/Yekaterinburg"),
  DATABASE_URL: z
    .string()
    .trim()
    .startsWith("file:", "Only SQLite file URLs are supported")
    .default("file:./data/app.db"),
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3_000),
  TELEGRAM_ADMIN_ID: z.string().trim().regex(telegramIdPattern, "Invalid Telegram user ID"),
  TELEGRAM_BOT_TOKEN: z.string().trim().regex(telegramTokenPattern, "Invalid Telegram bot token"),
});

type ParsedConfig = z.infer<typeof configSchema>;

export interface AppConfig {
  appTimeZone: ParsedConfig["APP_TIMEZONE"];
  databaseUrl: ParsedConfig["DATABASE_URL"];
  host: ParsedConfig["HOST"];
  logLevel: ParsedConfig["LOG_LEVEL"];
  nodeEnv: ParsedConfig["NODE_ENV"];
  port: ParsedConfig["PORT"];
  telegramAdminId: ParsedConfig["TELEGRAM_ADMIN_ID"];
  telegramBotToken: ParsedConfig["TELEGRAM_BOT_TOKEN"];
}

export interface ConfigurationIssue {
  code: string;
  message: string;
  path: string;
}

export class ConfigurationError extends AppError {
  public readonly issues: ReadonlyArray<ConfigurationIssue>;

  public constructor(issues: ReadonlyArray<ConfigurationIssue>) {
    super("Application configuration is invalid", ERROR_CODES.configurationInvalid);
    this.issues = issues;
  }
}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): Readonly<AppConfig> {
  const result = configSchema.safeParse(environment);

  if (!result.success) {
    throw new ConfigurationError(
      result.error.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
        path: issue.path.join("."),
      })),
    );
  }

  return Object.freeze({
    appTimeZone: result.data.APP_TIMEZONE,
    databaseUrl: result.data.DATABASE_URL,
    host: result.data.HOST,
    logLevel: result.data.LOG_LEVEL,
    nodeEnv: result.data.NODE_ENV,
    port: result.data.PORT,
    telegramAdminId: result.data.TELEGRAM_ADMIN_ID,
    telegramBotToken: result.data.TELEGRAM_BOT_TOKEN,
  });
}
