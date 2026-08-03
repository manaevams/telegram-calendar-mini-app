import type { DestinationStream } from "pino";

import type { AppConfig } from "../src/config/config.js";
import { createLogger, type AppLogger } from "../src/observability/logger.js";

export const TEST_BOT_TOKEN = ["123456789", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij_1234"].join(":");

export const TEST_CONFIG: Readonly<AppConfig> = Object.freeze({
  appTimeZone: "Asia/Yekaterinburg",
  databaseUrl: "file:./data/test.db",
  host: "127.0.0.1",
  logLevel: "silent",
  nodeEnv: "test",
  port: 0,
  telegramAdminId: "1234567890",
  telegramBotToken: TEST_BOT_TOKEN,
});

export function createSilentLogger(): AppLogger {
  return createLogger("silent");
}

export function createMemoryLogger(): { lines: string[]; logger: AppLogger } {
  const lines: string[] = [];
  const destination: DestinationStream = {
    write(message: string): void {
      lines.push(message);
    },
  };

  return {
    lines,
    logger: createLogger("trace", destination),
  };
}
