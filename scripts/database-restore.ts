import path from "node:path";

import { loadLocalEnvironmentFile } from "../src/config/env-file.js";
import { restoreSqliteBackup } from "../src/database/file-storage.js";
import { AppError, ERROR_CODES } from "../src/shared/errors.js";

loadLocalEnvironmentFile();
const backupArgument = process.argv[2];

if (backupArgument === undefined) {
  throw new AppError("Backup path argument is required", ERROR_CODES.databaseRestoreFailed);
}

const databaseUrl = process.env["DATABASE_URL"] ?? "file:./data/app.db";
const databasePath = await restoreSqliteBackup(databaseUrl, path.resolve(backupArgument));
process.stdout.write(`SQLite database restored: ${databasePath}\n`);
