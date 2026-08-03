import type { AppLogger } from "../observability/logger.js";
import { AppError, ERROR_CODES } from "../shared/errors.js";
import type { DatabaseClient } from "./client.js";
import { ensureSqliteFile } from "./file-storage.js";

export interface DatabaseRuntime {
  start(): Promise<void>;
  stop(): Promise<void>;
}

interface CreateDatabaseRuntimeOptions {
  client: DatabaseClient;
  databaseUrl: string;
  logger: AppLogger;
}

export function createDatabaseRuntime(options: CreateDatabaseRuntimeOptions): DatabaseRuntime {
  let connected = false;

  return {
    async start(): Promise<void> {
      try {
        await ensureSqliteFile(options.databaseUrl);
        await options.client.$connect();
        connected = true;
        await options.client.scheduleSettings.upsert({
          create: { id: 1 },
          update: {},
          where: { id: 1 },
        });
        options.logger.info({
          event: "database.ready",
          module: "database",
          result: "ready",
        });
      } catch (error) {
        throw new AppError("Database connection failed", ERROR_CODES.databaseConnectionFailed, {
          cause: error,
        });
      }
    },

    async stop(): Promise<void> {
      if (!connected) {
        return;
      }

      try {
        await options.client.$disconnect();
        connected = false;
        options.logger.info({
          event: "database.stopped",
          module: "database",
          result: "stopped",
        });
      } catch (error) {
        throw new AppError("Database disconnect failed", ERROR_CODES.databaseConnectionFailed, {
          cause: error,
        });
      }
    },
  };
}
