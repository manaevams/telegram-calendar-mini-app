import { createApplication } from "../src/application.js";
import type { DatabaseRuntime } from "../src/database/runtime.js";
import type { TelegramRuntime } from "../src/telegram/bot.js";
import { createSilentLogger, TEST_CONFIG } from "./helpers.js";

describe("application lifecycle", () => {
  it("starts HTTP and Telegram components and stops them cleanly", async () => {
    const start = vi.fn(() => Promise.resolve());
    const stop = vi.fn(() => Promise.resolve());
    const telegram: TelegramRuntime = {
      start,
      stop,
    };
    const databaseStart = vi.fn(() => Promise.resolve());
    const databaseStop = vi.fn(() => Promise.resolve());
    const database: DatabaseRuntime = { start: databaseStart, stop: databaseStop };
    const application = createApplication({
      config: TEST_CONFIG,
      database,
      logger: createSilentLogger(),
      telegram,
    });

    const address = await application.start();
    const health = await application.server.inject({ method: "GET", url: "/health" });

    expect(address).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u);
    expect(health.statusCode).toBe(200);
    expect(start).toHaveBeenCalledOnce();
    expect(databaseStart).toHaveBeenCalledOnce();

    await application.stop();

    expect(stop).toHaveBeenCalledOnce();
    expect(databaseStop).toHaveBeenCalledOnce();
    expect(application.server.server.listening).toBe(false);
  });

  it("rolls back Telegram when HTTP startup fails", async () => {
    const start = vi.fn(() => Promise.resolve());
    const stop = vi.fn(() => Promise.resolve());
    const telegram: TelegramRuntime = {
      start,
      stop,
    };
    const databaseStop = vi.fn(() => Promise.resolve());
    const database: DatabaseRuntime = {
      start: vi.fn(() => Promise.resolve()),
      stop: databaseStop,
    };
    const application = createApplication({
      config: { ...TEST_CONFIG, host: "256.256.256.256" },
      database,
      logger: createSilentLogger(),
      telegram,
    });

    await expect(application.start()).rejects.toThrow("Application failed to start");
    expect(stop).toHaveBeenCalledOnce();
    expect(databaseStop).toHaveBeenCalledOnce();
  });
});
