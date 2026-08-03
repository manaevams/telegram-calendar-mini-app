import { copyFile, mkdir, open, stat } from "node:fs/promises";
import path from "node:path";

import { AppError, ERROR_CODES } from "../shared/errors.js";

export function resolveSqliteFilePath(databaseUrl: string, baseDirectory = process.cwd()): string {
  if (!databaseUrl.startsWith("file:")) {
    throw new AppError("Only SQLite file URLs are supported", ERROR_CODES.invalidDatabaseUrl);
  }

  const configuredPath = databaseUrl.slice("file:".length);

  if (configuredPath.length === 0 || configuredPath.includes("\0")) {
    throw new AppError("SQLite database path is invalid", ERROR_CODES.invalidDatabaseUrl);
  }

  return path.resolve(baseDirectory, configuredPath);
}

export async function ensureSqliteFile(databaseUrl: string): Promise<string> {
  const databasePath = resolveSqliteFilePath(databaseUrl);
  await mkdir(path.dirname(databasePath), { recursive: true });
  const handle = await open(databasePath, "a");
  await handle.close();
  return databasePath;
}

export async function createSqliteBackup(
  databaseUrl: string,
  backupDirectory = path.resolve(process.cwd(), "data", "backups"),
  now = new Date(),
): Promise<string> {
  const databasePath = resolveSqliteFilePath(databaseUrl);

  try {
    await stat(databasePath);
    await mkdir(backupDirectory, { recursive: true });
    const timestamp = now.toISOString().replaceAll(":", "-").replaceAll(".", "-");
    const backupPath = path.join(backupDirectory, `app-${timestamp}.db`);
    await copyFile(databasePath, backupPath);
    return backupPath;
  } catch (error) {
    throw new AppError("SQLite backup failed", ERROR_CODES.databaseBackupFailed, { cause: error });
  }
}

export async function restoreSqliteBackup(
  databaseUrl: string,
  backupPath: string,
): Promise<string> {
  const databasePath = resolveSqliteFilePath(databaseUrl);

  try {
    await stat(backupPath);
    await mkdir(path.dirname(databasePath), { recursive: true });
    await copyFile(backupPath, databasePath);
    return databasePath;
  } catch (error) {
    throw new AppError("SQLite restore failed", ERROR_CODES.databaseRestoreFailed, {
      cause: error,
    });
  }
}
