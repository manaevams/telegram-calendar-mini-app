import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import type { TelegramActor } from "../application/meeting-service.js";
import { AppError, ERROR_CODES } from "../shared/errors.js";

const telegramUserSchema = z.object({
  first_name: z.string().trim().min(1).max(128),
  id: z.number().int().positive().safe(),
  last_name: z.string().trim().max(128).optional(),
  username: z.string().trim().max(64).optional(),
});

export interface VerifyTelegramInitDataOptions {
  botToken: string;
  maxAgeSeconds?: number;
  now?: Date;
}

export interface VerifiedTelegramInitData {
  actor: TelegramActor;
  authDate: Date;
  queryId?: string;
}

export function verifyTelegramInitData(
  rawInitData: string,
  options: VerifyTelegramInitDataOptions,
): VerifiedTelegramInitData {
  if (rawInitData.length === 0) {
    throw new AppError("Telegram init data is required", ERROR_CODES.telegramInitDataRequired);
  }
  if (rawInitData.length > 8_192) {
    throw new AppError("Telegram init data is too large", ERROR_CODES.telegramInitDataInvalid);
  }

  const parameters = new URLSearchParams(rawInitData);
  const entries = [...parameters.entries()];
  const keys = new Set<string>();
  for (const [key] of entries) {
    if (keys.has(key)) {
      throw new AppError(
        "Telegram init data contains duplicate fields",
        ERROR_CODES.telegramInitDataInvalid,
      );
    }
    keys.add(key);
  }

  const receivedHash = parameters.get("hash");
  if (receivedHash === null || !/^[a-f0-9]{64}$/u.test(receivedHash)) {
    throw new AppError("Telegram init data hash is invalid", ERROR_CODES.telegramInitDataInvalid);
  }

  const dataCheckString = entries
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(options.botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const receivedHashBytes = Buffer.from(receivedHash, "hex");
  if (
    receivedHashBytes.length !== expectedHash.length ||
    !timingSafeEqual(receivedHashBytes, expectedHash)
  ) {
    throw new AppError(
      "Telegram init data signature is invalid",
      ERROR_CODES.telegramInitDataInvalid,
    );
  }

  const authDateValue = parameters.get("auth_date");
  const authDateSeconds = Number(authDateValue);
  if (!Number.isSafeInteger(authDateSeconds) || authDateSeconds <= 0) {
    throw new AppError(
      "Telegram init data auth date is invalid",
      ERROR_CODES.telegramInitDataInvalid,
    );
  }
  const now = options.now ?? new Date();
  const ageSeconds = Math.floor(now.getTime() / 1_000) - authDateSeconds;
  const maxAgeSeconds = options.maxAgeSeconds ?? 600;
  if (ageSeconds < -60 || ageSeconds > maxAgeSeconds) {
    throw new AppError("Telegram init data has expired", ERROR_CODES.telegramInitDataExpired);
  }

  const rawUser = parameters.get("user");
  if (rawUser === null) {
    throw new AppError("Telegram user is missing", ERROR_CODES.telegramInitDataInvalid);
  }

  let parsedUser: unknown;
  try {
    parsedUser = JSON.parse(rawUser);
  } catch {
    throw new AppError("Telegram user is invalid", ERROR_CODES.telegramInitDataInvalid);
  }
  const user = telegramUserSchema.safeParse(parsedUser);
  if (!user.success) {
    throw new AppError("Telegram user is invalid", ERROR_CODES.telegramInitDataInvalid);
  }

  const queryId = parameters.get("query_id");
  return {
    actor: {
      firstName: user.data.first_name,
      telegramId: user.data.id.toString(),
      ...(user.data.last_name === undefined ? {} : { lastName: user.data.last_name }),
      ...(user.data.username === undefined ? {} : { username: user.data.username }),
    },
    authDate: new Date(authDateSeconds * 1_000),
    ...(queryId === null ? {} : { queryId }),
  };
}
