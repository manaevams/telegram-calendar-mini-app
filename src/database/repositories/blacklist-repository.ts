import type { BlacklistEntry } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../observability/logger.js";
import type { DatabaseClient } from "../client.js";
import { executeDatabaseOperation } from "./support.js";

export class BlacklistRepository {
  public constructor(
    private readonly client: DatabaseClient,
    private readonly logger: AppLogger,
  ) {}

  public findActive(userId: string): Promise<BlacklistEntry | null> {
    return executeDatabaseOperation(this.logger, "database.blacklist.find.failed", () =>
      this.client.blacklistEntry.findFirst({ where: { unblockedAt: null, userId } }),
    );
  }

  public block(userId: string, reason?: string, now = new Date()): Promise<BlacklistEntry> {
    return executeDatabaseOperation(this.logger, "database.blacklist.block.failed", async () => {
      const entry = await this.client.blacklistEntry.upsert({
        create: { blockedAt: now, reason: reason ?? null, userId },
        update: { blockedAt: now, reason: reason ?? null, unblockedAt: null },
        where: { userId },
      });
      this.logger.info({
        event: "database.blacklist.blocked",
        module: "database",
        result: "success",
        userId,
      });
      return entry;
    });
  }

  public unblock(userId: string, now = new Date()): Promise<BlacklistEntry> {
    return executeDatabaseOperation(this.logger, "database.blacklist.unblock.failed", async () => {
      const entry = await this.client.blacklistEntry.update({
        data: { unblockedAt: now },
        where: { userId },
      });
      this.logger.info({
        event: "database.blacklist.unblocked",
        module: "database",
        result: "success",
        userId,
      });
      return entry;
    });
  }
}
