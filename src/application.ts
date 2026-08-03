import type { AppConfig } from "./config/config.js";
import type { DatabaseRuntime } from "./database/runtime.js";
import { buildHttpServer, type HttpServer } from "./http/server.js";
import type { AppLogger } from "./observability/logger.js";
import { AppError, ERROR_CODES, toSafeError } from "./shared/errors.js";
import type { TelegramRuntime } from "./telegram/bot.js";
import type { RegisterMiniAppApiOptions } from "./http/mini-app-api.js";

export interface Application {
  readonly server: HttpServer;
  start(): Promise<string>;
  stop(): Promise<void>;
}

export interface CreateApplicationOptions {
  config: Readonly<AppConfig>;
  database: DatabaseRuntime;
  logger: AppLogger;
  miniAppApi?: RegisterMiniAppApiOptions;
  telegram: TelegramRuntime;
}

export function createApplication(options: CreateApplicationOptions): Application {
  const server = buildHttpServer({
    logger: options.logger,
    ...(options.miniAppApi === undefined ? {} : { miniAppApi: options.miniAppApi }),
  });
  let started = false;
  let stoppingPromise: Promise<void> | undefined;

  const stop = async (): Promise<void> => {
    if (stoppingPromise !== undefined) {
      return stoppingPromise;
    }

    stoppingPromise = (async () => {
      const failures: unknown[] = [];

      try {
        await options.telegram.stop();
      } catch (error) {
        failures.push(error);
      }

      if (server.server.listening) {
        try {
          await server.close();
        } catch (error) {
          failures.push(error);
        }
      }

      try {
        await options.database.stop();
      } catch (error) {
        failures.push(error);
      }

      started = false;

      if (failures.length > 0) {
        throw new AppError("Application stopped with errors", ERROR_CODES.applicationStopFailed, {
          cause: failures[0],
        });
      }

      options.logger.info({
        event: "application.stopped",
        module: "application",
        result: "stopped",
      });
    })();

    return stoppingPromise;
  };

  return {
    server,

    async start(): Promise<string> {
      if (started) {
        return server.listeningOrigin;
      }

      options.logger.info({
        event: "application.starting",
        module: "application",
        nodeVersion: process.version,
        result: "starting",
      });

      try {
        await options.database.start();
        await options.telegram.start();
        const address = await server.listen({
          host: options.config.host,
          port: options.config.port,
        });
        started = true;

        options.logger.info({
          address,
          event: "application.ready",
          module: "application",
          result: "ready",
        });

        return address;
      } catch (error) {
        options.logger.error({
          error: toSafeError(error, ERROR_CODES.applicationStartFailed),
          event: "application.start.failed",
          module: "application",
          result: "failed",
        });

        await stop().catch((stopError: unknown) => {
          options.logger.error({
            error: toSafeError(stopError, ERROR_CODES.applicationStopFailed),
            event: "application.rollback.failed",
            module: "application",
            result: "failed",
          });
        });

        if (error instanceof AppError) {
          throw error;
        }

        throw new AppError("Application failed to start", ERROR_CODES.applicationStartFailed, {
          cause: error,
        });
      }
    },

    stop,
  };
}
