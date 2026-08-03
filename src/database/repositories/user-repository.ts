import type { User } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../observability/logger.js";
import type { DatabaseClient } from "../client.js";
import { executeDatabaseOperation } from "./support.js";

export interface TelegramUserProfile {
  firstName?: string;
  lastName?: string;
  telegramId: string;
  username?: string;
}

export class UserRepository {
  public constructor(
    private readonly client: DatabaseClient,
    private readonly logger: AppLogger,
  ) {}

  public findByTelegramId(telegramId: string): Promise<User | null> {
    return executeDatabaseOperation(this.logger, "database.user.find.failed", () =>
      this.client.user.findUnique({ where: { telegramId } }),
    );
  }

  public findById(userId: string): Promise<User | null> {
    return executeDatabaseOperation(this.logger, "database.user.find-by-id.failed", () =>
      this.client.user.findUnique({ where: { id: userId } }),
    );
  }

  public upsertTelegramProfile(profile: TelegramUserProfile, now = new Date()): Promise<User> {
    return executeDatabaseOperation(this.logger, "database.user.upsert.failed", async () => {
      const user = await this.client.user.upsert({
        create: {
          firstName: profile.firstName ?? null,
          lastActivityAt: now,
          lastName: profile.lastName ?? null,
          telegramId: profile.telegramId,
          username: profile.username ?? null,
        },
        update: {
          ...(profile.firstName === undefined ? {} : { firstName: profile.firstName }),
          ...(profile.lastName === undefined ? {} : { lastName: profile.lastName }),
          lastActivityAt: now,
          ...(profile.username === undefined ? {} : { username: profile.username }),
        },
        where: { telegramId: profile.telegramId },
      });
      this.logger.info({
        event: "database.user.upserted",
        module: "database",
        result: "success",
        userId: user.id,
      });
      return user;
    });
  }

  public updateLastEmail(userId: string, email: string, now = new Date()): Promise<User> {
    return executeDatabaseOperation(this.logger, "database.user.email.failed", async () => {
      const user = await this.client.user.update({
        data: { lastActivityAt: now, lastEmail: email },
        where: { id: userId },
      });
      this.logger.info({
        event: "database.user.email.updated",
        module: "database",
        result: "success",
        userId,
      });
      return user;
    });
  }
}
