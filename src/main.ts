import type { Application } from "./application.js";
import { createApplication } from "./application.js";
import { MeetingService } from "./application/meeting-service.js";
import { ConfigurationError, loadConfig } from "./config/config.js";
import { loadLocalEnvironmentFile } from "./config/env-file.js";
import { createDatabaseClient } from "./database/client.js";
import { createRepositories } from "./database/repositories/index.js";
import { createDatabaseRuntime } from "./database/runtime.js";
import { createGoogleCalendarGateway } from "./google/calendar-gateway.js";
import { loadGoogleCalendarConfig } from "./google/config.js";
import { createLogger, type AppLogger } from "./observability/logger.js";
import { ERROR_CODES, toSafeError } from "./shared/errors.js";
import { createTelegramBot, createTelegramRuntime } from "./telegram/bot.js";

let application: Application | undefined;
let logger: AppLogger = createLogger("info");
let shutdownPromise: Promise<void> | undefined;

async function shutdown(reason: string, exitCode: number, error?: unknown): Promise<void> {
  if (shutdownPromise !== undefined) {
    return shutdownPromise;
  }

  shutdownPromise = (async () => {
    if (error !== undefined) {
      logger.error({
        error: toSafeError(error),
        event: "application.fatal",
        module: "application",
        reason,
        result: "failed",
      });
    } else {
      logger.info({
        event: "application.shutdown.requested",
        module: "application",
        reason,
        result: "received",
      });
    }

    try {
      await application?.stop();
    } catch (stopError) {
      exitCode = 1;
      logger.error({
        error: toSafeError(stopError, ERROR_CODES.applicationStopFailed),
        event: "application.shutdown.failed",
        module: "application",
        result: "failed",
      });
    } finally {
      process.exitCode = exitCode;
    }
  })();

  return shutdownPromise;
}

async function bootstrap(): Promise<void> {
  loadLocalEnvironmentFile();
  const config = loadConfig();
  const googleConfig = loadGoogleCalendarConfig();
  logger = createLogger(config.logLevel);

  logger.info({
    adminTelegramIdConfigured: true,
    appTimeZone: config.appTimeZone,
    databaseConfigured: true,
    event: "configuration.validated",
    host: config.host,
    logLevel: config.logLevel,
    module: "configuration",
    nodeEnvironment: config.nodeEnv,
    port: config.port,
    result: "success",
    telegramBotTokenConfigured: true,
    googleCalendarConfigured: true,
  });

  const databaseClient = createDatabaseClient(config.databaseUrl);
  const repositories = createRepositories(databaseClient, logger);
  const calendar = createGoogleCalendarGateway(googleConfig, logger);
  const meetingService = new MeetingService({
    adminTelegramId: config.telegramAdminId,
    calendar,
    logger,
    repositories,
  });
  const bot = createTelegramBot({
    adminTelegramId: config.telegramAdminId,
    calendar,
    logger,
    meetingService,
    repositories,
    token: config.telegramBotToken,
  });
  const database = createDatabaseRuntime({
    client: databaseClient,
    databaseUrl: config.databaseUrl,
    logger,
  });
  const telegram = createTelegramRuntime({
    bot,
    logger,
    onFatalError: (error) => {
      void shutdown("telegram_polling_failed", 1, error);
    },
  });

  application = createApplication({
    config,
    database,
    logger,
    miniAppApi: {
      botToken: config.telegramBotToken,
      meetingService,
      notifier: {
        async adminNewRequest(request) {
          await bot.api.sendMessage(
            config.telegramAdminId,
            `Новая заявка №${request.id}\n\n📌 ${request.subject}\nОткройте Mini App или бот для обработки.`,
          );
        },
        async requestApproved(request, userTelegramId) {
          await bot.api.sendMessage(
            userTelegramId,
            `Встреча согласована 🎉\n\n📌 ${request.subject}${request.googleMeetUrl === null ? "" : `\n🎥 ${request.googleMeetUrl}`}`,
          );
        },
        async requestRejected(request, userTelegramId) {
          await bot.api.sendMessage(
            userTelegramId,
            `Заявка №${request.id} отклонена.${request.rejectionReason === null ? "" : `\nПричина: ${request.rejectionReason}`}`,
          );
        },
      },
    },
    telegram,
  });
  await application.start();
}

process.once("SIGINT", () => {
  void shutdown("SIGINT", 0);
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM", 0);
});

process.on("uncaughtException", (error) => {
  void shutdown("uncaught_exception", 1, error);
});

process.on("unhandledRejection", (error) => {
  void shutdown("unhandled_rejection", 1, error);
});

try {
  await bootstrap();
} catch (error) {
  const configurationIssues = error instanceof ConfigurationError ? error.issues : undefined;

  logger.error({
    configurationIssues,
    error: toSafeError(error, ERROR_CODES.applicationStartFailed),
    event: "application.bootstrap.failed",
    module: "application",
    result: "failed",
  });
  process.exitCode = 1;
}
