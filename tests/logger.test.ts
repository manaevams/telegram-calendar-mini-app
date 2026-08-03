import { ERROR_CODES, sanitizeText, toSafeError } from "../src/shared/errors.js";
import { createMemoryLogger, TEST_BOT_TOKEN } from "./helpers.js";

describe("safe logging", () => {
  it("redacts configured secret fields", () => {
    const { lines, logger } = createMemoryLogger();

    logger.info(
      {
        event: "test.secret.redaction",
        module: "test",
        result: "success",
        token: TEST_BOT_TOKEN,
      },
      "redaction test",
    );

    const output = lines.join("");
    expect(output).not.toContain(TEST_BOT_TOKEN);
    expect(output).toContain("[REDACTED]");
  });

  it("removes secrets from error messages", () => {
    const safeError = toSafeError(
      new Error(`Telegram request failed with ${TEST_BOT_TOKEN}`),
      ERROR_CODES.telegramHandlerFailed,
    );

    expect(safeError.message).not.toContain(TEST_BOT_TOKEN);
    expect(safeError.message).toContain("[REDACTED]");
  });

  it("removes authorization headers from plain text", () => {
    expect(sanitizeText("Authorization: Bearer abc.def-123")).toBe("Authorization: [REDACTED]");
  });
});
