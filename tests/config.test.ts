import { ConfigurationError, loadConfig } from "../src/config/config.js";
import { ERROR_CODES } from "../src/shared/errors.js";
import { TEST_BOT_TOKEN } from "./helpers.js";

describe("loadConfig", () => {
  it("loads valid values and applies safe defaults", () => {
    const config = loadConfig({
      TELEGRAM_ADMIN_ID: "1234567890",
      TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
    });

    expect(config).toEqual({
      appTimeZone: "Asia/Yekaterinburg",
      databaseUrl: "file:./data/app.db",
      host: "127.0.0.1",
      logLevel: "info",
      nodeEnv: "development",
      port: 3_000,
      telegramAdminId: "1234567890",
      telegramBotToken: TEST_BOT_TOKEN,
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("rejects missing required values without exposing values", () => {
    const invalidToken = "do-not-print-this-invalid-token";

    expect.assertions(4);

    try {
      loadConfig({
        TELEGRAM_ADMIN_ID: "bot-id-is-not-an-admin-id",
        TELEGRAM_BOT_TOKEN: invalidToken,
      });
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect((error as ConfigurationError).code).toBe(ERROR_CODES.configurationInvalid);
      expect((error as ConfigurationError).issues.map((issue) => issue.path)).toEqual([
        "TELEGRAM_ADMIN_ID",
        "TELEGRAM_BOT_TOKEN",
      ]);
      expect(JSON.stringify(error)).not.toContain(invalidToken);
    }
  });

  it("rejects an invalid time zone and port", () => {
    expect(() =>
      loadConfig({
        APP_TIMEZONE: "Mars/Olympus",
        PORT: "70000",
        TELEGRAM_ADMIN_ID: "1234567890",
        TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
      }),
    ).toThrow(ConfigurationError);
  });
});
