import { open, rm } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";

import { createDatabaseClient, type DatabaseClient } from "../../src/database/client.js";

export interface TestDatabase {
  client: DatabaseClient;
  databasePath: string;
  databaseUrl: string;
  migrationOutputs: string[];
}

export async function createMigratedTestDatabase(): Promise<TestDatabase> {
  const fileName = `test-${randomUUID()}.db`;
  const databasePath = path.resolve("data", fileName);
  const databaseUrl = `file:./data/${fileName}`;
  const handle = await open(databasePath, "a");
  await handle.close();

  const prismaCliPath = path.resolve("node_modules", "prisma", "build", "index.js");
  const migrationOutputs: string[] = [];

  for (let index = 0; index < 2; index += 1) {
    const result = spawnSync(process.execPath, [prismaCliPath, "migrate", "deploy"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    const output = `${result.stdout}${result.stderr}`;
    migrationOutputs.push(output);

    if (result.status !== 0) {
      throw new Error(`Test migration failed: ${output}`);
    }
  }

  const client = createDatabaseClient(databaseUrl);
  await client.$connect();
  return { client, databasePath, databaseUrl, migrationOutputs };
}

export async function removeTestDatabase(databasePath: string): Promise<void> {
  await Promise.all(
    [databasePath, `${databasePath}-shm`, `${databasePath}-wal`].map((filePath) =>
      rm(filePath, { force: true }),
    ),
  );
}
