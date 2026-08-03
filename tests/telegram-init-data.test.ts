import { createHmac } from "node:crypto";

import { verifyTelegramInitData } from "../src/http/telegram-init-data.js";
import { ERROR_CODES } from "../src/shared/errors.js";

const BOT_TOKEN = "123456:test-token";
const NOW = new Date("2026-08-03T12:00:00.000Z");

function signedInitData(authDate: number): string {
  const fields = new URLSearchParams({
    auth_date: authDate.toString(),
    query_id: "AAEAAAE",
    user: JSON.stringify({ first_name: "Мария", id: 123456, username: "maria" }),
  });
  const checkString = [...fields.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  fields.set("hash", createHmac("sha256", secret).update(checkString).digest("hex"));
  return fields.toString();
}

describe("Telegram Mini App init data", () => {
  it("verifies a current signed Telegram user", () => {
    const result = verifyTelegramInitData(signedInitData(NOW.getTime() / 1_000), {
      botToken: BOT_TOKEN,
      now: NOW,
    });

    expect(result.actor).toEqual({
      firstName: "Мария",
      telegramId: "123456",
      username: "maria",
    });
    expect(result.queryId).toBe("AAEAAAE");
  });

  it("rejects a changed payload", () => {
    const input = signedInitData(NOW.getTime() / 1_000).replace(
      "%D0%9C%D0%B0%D1%80%D0%B8%D1%8F",
      "Анна",
    );

    expect(() => verifyTelegramInitData(input, { botToken: BOT_TOKEN, now: NOW })).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.telegramInitDataInvalid }),
    );
  });

  it("rejects expired init data", () => {
    const input = signedInitData(NOW.getTime() / 1_000 - 601);

    expect(() => verifyTelegramInitData(input, { botToken: BOT_TOKEN, now: NOW })).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.telegramInitDataExpired }),
    );
  });
});
